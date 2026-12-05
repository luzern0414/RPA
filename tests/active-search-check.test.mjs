import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {journeyFixture} from '../scripts/journey-fixture.mjs';
import {checkActive,pinnedClient,acceptancePassed} from '../scripts/active-search-check.mjs';
import pkg from '../package.json' with {type:'json'};
import {Store} from '../src/store.mjs';

test('已打开的桌面服务先核对登录，串行读取后按请求号和批次回读，重复运行新增为零',async t=>{
 const root=await fs.realpath('.cache'),dir=await fs.mkdtemp(path.join(root,'active-check-')),f=await journeyFixture(dir);
 t.after(async()=>{await f.close();const real=await fs.realpath(dir);assert.equal(path.dirname(real),root);assert.ok(path.basename(real).startsWith('active-check-'));await fs.rm(real,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
 const api=pinnedClient({url:f.api.origin,token:f.api.token}),options={topic:'salon',query:'美容院预约',platform:'xhs',run:true};
 const check=(changes={})=>checkActive({api,options:{...options,...changes},sampleMemory:async()=>240,interval:30});
 const closed=await check({expected:'0.0.0'});assert.deepEqual(closed.blockers,['version_mismatch','login_required']);assert.equal(closed.submitted,0);
 const signup=await fetch(f.api.origin+'/api/access/setup',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+f.api.token},body:JSON.stringify({username:'fixture-active',password:'local-fixture-32'})});
 assert.equal(signup.status,200);
 const dry=await check({run:false});assert.equal(dry.workspace,'ready');assert.equal(dry.submitted,0);assert.deepEqual(dry.blockers,[]);
 let searches=0;const id='c'.repeat(24),title='美容院预约怎么安排';
 f.service.browser.searchPlatformPage=async()=>{searches++;return {source:'live_browser_dom',url:'https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent(options.query),searchState:'results',searchAction:'button',posts:[1,2].map(()=>({id,title,titleSource:'作品卡正文',url:'https://www.xiaohongshu.com/explore/'+id}))};};
 for(let i=0;i<2;i++){
  const r=await check();assert.deepEqual(r.blockers,[],JSON.stringify(r));assert.equal(r.submitted,1);
  assert.ok(acceptancePassed(r,true));assert.equal(r.batch.textMatches,1);
  assert.deepEqual([r.batch?.status,r.batch?.session,r.batch?.candidates,r.batch?.matches,r.batch?.saved,r.batch?.added],['completed','ready',1,1,1,i?0:1],JSON.stringify(r));
  const db=await Store.open(dir);assert.equal(db.data.acquisition.posts.filter(p=>p.id==='xhs:'+id).length,1);
  const args=f.calls.findLast(c=>c.name==='campaign_search').args;assert.equal(args.collect,false);assert.equal(args.serial,true);assert.equal(args.maxPosts,undefined);
 }
 assert.equal(searches,2);
});

const base=()=>({version:pkg.version,platformAccess:{xhs:{readAllowed:true}},profiles:[{id:'p',platform:'xhs'}],acquisition:{campaigns:[{id:'c',name:'酒店客房保洁'}],jobs:[],posts:[],history:[]}});
test('账号已确认后结果页要求验证时，验收回执指出平台访问受阻并保留未知候选数',async()=>{
 const s=base();
 const api={health:async()=>({ok:true,version:s.version}),state:async()=>s,tool:async(name,args)=>{
  assert.equal(name,'campaign_search');
  s.acquisition.jobs.push({requestId:args.requestId,campaignId:'c',recordId:'b',status:'blocked',finishedAt:'now',
   progress:{postsFound:0},platforms:[{profileId:'p',platform:'xhs',session:'ready',posts:0,failureCode:'verification_required',searchDiagnostics:{route:'home'}}]});
  s.acquisition.history.push({id:'b',linked:true,kind:'search',status:'blocked',finishedAt:'now',campaignIds:['c'],profileIds:['p'],queries:[args.query],postIds:[],newPostIds:[],posts:0,added:0});
  return {batchId:'b',posts:0};
 }};
 const r=await checkActive({api,options:{run:true},sampleMemory:async()=>200});
 assert.deepEqual([r.batch?.stage,r.batch?.reason,r.batch?.candidates,r.batch?.added],['platform_access','verification_required',null,0]);
 assert.equal(acceptancePassed(r,true),false);
});
test('歧义账号、暂停、冷却、正在执行的任务、内存采样失败和超预算均不提交',async()=>{
 for(const [reason,change,mem] of [
  ['ambiguous_profile',s=>s.profiles.push({id:'other',platform:'xhs'})],
  ['ambiguous_topic',s=>s.acquisition.campaigns.push({id:'else',name:'酒店客房保洁'})],
  ['workspace_busy',s=>s.acquisition.jobs.push({status:'running'})],
  ['workspace_busy',s=>s.automation={runs:[{status:'running'}]}],
  ['platform_read_unavailable',s=>s.platformAccess.xhs.readAllowed=false],
  ['search_cooldown',s=>s.searchCooldowns={xhs:new Date(Date.now()+60000).toISOString()}],
  ['memory_unavailable',()=>{},null],['memory_budget',()=>{},3400]
 ]){
  const s=base();change(s);let calls=0;
  const r=await checkActive({api:{health:async()=>({ok:true,version:s.version}),state:async()=>s,tool:()=>{calls++;}},options:{run:true},sampleMemory:async()=>mem});
  assert.deepEqual(r.blockers,[reason]);assert.equal(calls,0);
 }
});
test('达到内存预算只取消自身请求；丢失回执或历史数不一致都不能当成零篇',async()=>{
 const s=base(),finish=Promise.withResolvers();let n=0,reads=0,submitted=0,cancels=[];
 const api={health:async()=>({ok:true,version:s.version}),state:async()=>{reads++;return s;},tool:async(name,args)=>{
  if(name==='campaign_search'){submitted++;s.acquisition.jobs.push({id:'unrelated',campaignId:'c',status:'running',requestId:'other'},
   {id:'our',requestId:args.requestId,campaignId:'c',status:'running'});return finish.promise;}
  cancels.push(args.jobId);const j=s.acquisition.jobs.find(j=>j.id==='our');Object.assign(j,{status:'cancelled',finishedAt:'now'});
  finish.reject(Error('transport'));return {requested:true};
 }};
 const r=await checkActive({api,options:{run:true},sampleMemory:async()=>++n===2?3500:300,interval:5});
 assert.equal(submitted,1);assert.deepEqual(cancels,['our']);assert.ok(reads>=3);assert.equal(r.peakMiB,3500);assert.equal(r.batch,undefined);assert.ok(r.blockers.includes('batch_identity_unconfirmed'));
 assert.equal(s.acquisition.jobs[0].status,'running');
});
test('响应中断后观察相同请求直到停止，不再次提交',async()=>{
 const s=base();let submits=0;
 const api={health:async()=>({ok:true,version:s.version}),state:async()=>s,tool:async(name,args)=>{
  submits++;assert.equal(name,'campaign_search');const job={id:'one',requestId:args.requestId,campaignId:'c',status:'running'};s.acquisition.jobs.push(job);
  setTimeout(()=>Object.assign(job,{status:'failed',finishedAt:'now'}),30);
  await delay(1);throw Error('transport');
 }};
 const r=await checkActive({api,options:{run:true},sampleMemory:async()=>240,interval:5});
 assert.equal(submits,1);assert.equal(r.actionError,'connection_uncertain');assert.deepEqual(r.blockers,['batch_identity_unconfirmed']);
});
test('空、未命中、部分完成和存储文本不符均不得标记实站读取验收通过',()=>{
 const out={blockers:[],batch:{status:'completed',batchVerified:true,saved:2,textMatches:2}};
 assert.ok(acceptancePassed(out,true));assert.ok(acceptancePassed({blockers:[]},false));
 for(const partial of [{status:'empty',saved:0,textMatches:0},{status:'unmatched',saved:0,textMatches:0},{status:'partial'},{textMatches:1},{saved:0,textMatches:0},{batchVerified:false}]){
  assert.equal(acceptancePassed({...out,batch:{...out.batch,...partial}},true),false);
 }
});
test('内存核对期间出现其他任务时，不排队启动竞争批次',async()=>{
 const s=base();let calls=0;
 const r=await checkActive({api:{health:async()=>({ok:true,version:s.version}),state:async()=>s,tool:async()=>{calls++;}},options:{run:true},
  sampleMemory:async()=>{s.acquisition.jobs.push({status:'running',id:'user'});return 200;}});
 assert.equal(calls,0);assert.deepEqual(r.blockers,['workspace_busy']);
});
