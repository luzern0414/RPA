import test from 'node:test';
import assert from 'node:assert/strict';
import {ReplyLimits} from '../src/reply-limits.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {executeWorkbench} from '../src/workbench-data.mjs';

const profile={id:'profile-a',platform:'douyin',publicId:'owner-a'};
const alias={id:'profile-copy',platform:'douyin'};
const stranger={id:'profile-b',platform:'douyin',publicId:'owner-b'};
function setup(at='2026-12-01T08:00:00+08:00'){
  const store={data:{profiles:[profile,alias,stranger],drafts:[],messages:{attempts:[],items:[]}},save:async()=>{}};
  let time=Date.parse(at);
  return {store,clock:()=>time,limits:new ReplyLimits(store,()=>time),advance:milliseconds=>{time+=milliseconds;}};
}

test('account limits reject invalid values and simultaneous workers cannot reserve both a comment and a message',async()=>{
  const f=setup(),otherWorker=new ReplyLimits(f.store,f.clock);
  assert.deepEqual(f.limits.publicState().defaults,{minIntervalMinutes:30,dailyMax:10});
  for(const [interval,max] of [[0,1],[1,0],[1441,1],[1,101],[1.5,10]])await assert.rejects(f.limits.configure(profile,interval,max),{code:'reply_limits_invalid'});
  await f.limits.configure(profile,5,2);
  const results=await Promise.allSettled([f.limits.reserve(profile,'owner-a','comment','d1'),otherWorker.reserve(alias,'owner-a','message','m1')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const error=results.find(r=>r.status==='rejected').reason;
  assert.deepEqual([error.code,error.retryAfterSeconds],['reply_rate_limited',300]);
  assert.match(error.message,/北京时间/);
  await otherWorker.reserve(stranger,'owner-b','comment','d2');
  f.advance(300000);
  await otherWorker.reserve(alias,'owner-a','message','m2');
  const visible=otherWorker.publicState();assert.deepEqual(visible.settings[alias.id],{minIntervalMinutes:5,dailyMax:2});
  assert.equal(visible.usage[alias.id].todayAttempts,2);assert.equal(visible.usage[profile.id].remainingToday,0);
  assert.ok(!JSON.stringify(visible).includes('owner-a'));
});

test('confirmed and unknown legacy sends count across channels, a missed receipt survives restart and the day resets at Beijing midnight',async()=>{
  const f=setup('2026-12-01T23:59:30+08:00');
  f.store.data.drafts=[{id:'before',accountId:'owner-a',profileId:profile.id,status:'unknown',sentAt:new Date(f.clock()-180000).toISOString()}];
  f.store.data.messages.items=[{id:'inbox',ownerId:'owner-a',profileId:profile.id,platform:'douyin'}];
  f.store.data.messages.attempts=[{id:'delivered',profileId:profile.id,messageId:'inbox',at:new Date(f.clock()-120000).toISOString(),status:'confirmed'}];
  await f.limits.configure(profile,1,3);
  await f.limits.reserve(alias,'owner-a','comment','uncertain');
  const restarted=new ReplyLimits({data:structuredClone(f.store.data),save:async()=>{}},f.clock);
  await assert.rejects(restarted.reserve(profile,'owner-a','message','next'),e=>e.code==='reply_rate_limited'&&e.retryAfterSeconds===60);
  f.advance(30000);
  assert.equal(restarted.publicState().usage[profile.id].remainingToday,3);
  await assert.rejects(restarted.reserve(profile,'owner-a','message','next'),e=>e.retryAfterSeconds===30);
  f.advance(30000);await restarted.reserve(profile,'owner-a','message','next');
});

test('old attempts lacking an owner count conservatively and a failed durable reservation permits a safe next attempt',async()=>{
  const f=setup();
  f.store.data.messages.attempts=[{id:'unbound',profileId:alias.id,status:'unknown',at:new Date(f.clock()).toISOString()}];
  await assert.rejects(f.limits.reserve(profile,'owner-a','message','next'),{code:'reply_rate_limited'});
  f.advance(31*60000);
  await assert.rejects(f.limits.reserve(alias,'','comment','x'),{code:'reply_identity_required'});
  f.store.save=async()=>{throw Error('disk full');};
  await assert.rejects(f.limits.reserve(profile,'owner-a','comment','x'),/disk full/);
  f.store.save=async()=>{};
  const ticket=await f.limits.reserve(profile,'owner-a','comment','x');await f.limits.release(ticket);
  assert.equal(f.limits.publicState().usage[profile.id].todayAttempts,1);
});
test('legacy pending attempts from removed profiles with no platform or retained URL still count conservatively',async()=>{
 const f=setup();
 f.store.data.drafts=[{id:'old',profileId:'removed',accountId:'old-owner',url:'',status:'sending',sentAt:new Date(f.clock()).toISOString()}];
 await assert.rejects(f.limits.reserve(stranger,'owner-b','comment','other'),{code:'reply_rate_limited'});
});

test('300 simultaneous reservations for a recreated account commit once to disk and stay counted after reopening',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dealer-quota-'));t.after(()=>fs.rm(dir,{force:true,recursive:true}));
 const store=await Store.open(dir),at=Date.parse('2026-11-27T18:12:00+08:00');
 store.data.profiles=[profile,alias];await store.save();
 const workers=Array.from({length:6},()=>new ReplyLimits(store,()=>at));
 const results=await Promise.allSettled(Array.from({length:300},(_,i)=>workers[i%workers.length].reserve(i%2?alias:profile,'owner-a',i%2?'message':'comment','attempt-'+i)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='reply_rate_limited').length,299);
 const copy=await Store.open(dir),restarted=new ReplyLimits(copy,()=>at+1000);
 const replacement={id:'new-local-profile',platform:'douyin'};
 await restarted.configure(replacement,1,100);
 await assert.rejects(restarted.reserve(replacement,'owner-a','message','new'),e=>e.code==='reply_rate_limited'&&e.retryAfterSeconds===1799);
 assert.equal(copy.data.replyLimits.attempts.length,1);
});

test('generic writes are restricted to observed ordinary website origins, including web profiles visiting a supported platform',async()=>{
 const calls=[];let current='https://docs.example.org/queue';
 const normal={id:'site',platform:'web',homeUrl:'https://docs.example.org'};
 const s={store:{data:{}},profile:()=>normal,clearGate(){},snapshot:async()=>{},
  browser:{read:async()=>({url:current}),dom:async(_p,step,options)=>{calls.push([step,options]);return {ok:true};}}};
 for(const action of ['click','type','select']){
  const a={profileId:'site',action,selector:'input',text:'local'};
  for(const host of ['www.douyin.com','WWW.DOUYIN.COM.','m.iesdouyin.com','www.xiaohongshu.com','xhslink.com']){
   current='https://'+host+'/page';await assert.rejects(executeWorkbench(s,'browse_action',a),{code:'social_manual_action'});
  }
  for(const platform of ['douyin','xhs']){
   current='https://docs.example.org';s.profile=()=>({id:'platform',platform});await assert.rejects(executeWorkbench(s,'browse_action',a),{code:'social_manual_action'});
  }
  current='https://docs.example.org/queue';s.profile=()=>normal;
  await executeWorkbench(s,'browse_action',a);assert.equal(calls.at(-1)[1].requireOrigin,'https://docs.example.org');
 }
 assert.equal(calls.length,3);
});
