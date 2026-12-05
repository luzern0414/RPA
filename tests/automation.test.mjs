import test from 'node:test';
import assert from 'node:assert/strict';
import {Automation, matchesAudience, nextOccurrence} from '../src/automation.mjs';

test('500 overlapping continuous-task ticks start one collection and disabling it prevents later runs',async()=>{
 const {a,s,data}=fixture(),started=Promise.withResolvers(),release=Promise.withResolvers();
 const calls=[];s.call=async name=>{calls.push(name);started.resolve();await release.promise;return {status:'completed',posts:1,comments:2};};
 const task=await a.saveTask({name:'隔离调度压力',profileId:'p',campaignId:'t',mode:'continuous',search:true,enabled:true,query:'排班'});
 task.nextRun=0;
 const ticks=Promise.all(Array.from({length:500},()=>a.tick()));await started.promise;
 assert.deepEqual(calls,['campaign_search']);await a.execute('automation_toggle',{taskId:task.id,enabled:false});
 release.resolve();await ticks;await a.tick();
 assert.deepEqual(calls,['campaign_search']);assert.equal(data.automation.runs.length,1);
 assert.equal(data.automation.runs[0].status,'cancelled');assert.equal(task.enabled,false);
});
function fixture(platform='xhs'){const data={profiles:[{id:'p',platform}],replyStyles:[{id:'natural',enabled:true}],drafts:[],acquisition:{campaigns:[{id:'t'}],posts:[],leads:[]}};const calls=[];const s={store:{data,save:async()=>{}},changed(){},profile:id=>data.profiles.find(p=>p.id===id),queue:{items:[]},acquisition:{running:null,cancel(){}},ai:{status:()=>({configured:true})},call:async(n,a)=>{calls.push([n,a]);return {status:'completed'};}};s.automation=new Automation(s);return {s,data,calls,a:s.automation};}
test('audience selects inquiry and known intent without replying to opt-out',()=>{assert.equal(matchesAudience('inquiry',{text:'多少钱？'}),true);assert.equal(matchesAudience('intent',{text:'需要一套'}, {intent:'明确需求'}),true);assert.equal(matchesAudience('all',{text:'不要回复我'}),false);assert.equal(matchesAudience('inquiry',{text:'不错'}),false);});
test('daily schedule uses Shanghai time and skips missed occurrences',()=>{const at=Date.parse('2026-12-01T01:00:00Z');assert.equal(nextOccurrence({mode:'daily',time:'08:30'},at),Date.parse('2026-12-02T00:30:00Z'));});
test('tasks default off, validate references and reject zero interval',async()=>{const {a}=fixture();const task=await a.saveTask({name:'测试',profileId:'p',campaignId:'t',search:true});assert.equal(task.enabled,false);await assert.rejects(()=>a.saveTask({...task,mode:'continuous',intervalSeconds:0}),/间隔/);await assert.rejects(()=>a.saveTask({...task,profileId:'missing'}),/账号/);});
test('restart interrupts running entries and schedules a future tick',()=>{const {s,data}=fixture();data.automation.tasks=[{id:'x',enabled:true,mode:'continuous',intervalSeconds:15,nextRun:0}];data.automation.runs=[{status:'running'}];new Automation(s);assert.equal(data.automation.runs[0].status,'interrupted');assert.ok(data.automation.tasks[0].nextRun>Date.now()-100);});
test('search task collects comments and does not send by default',async()=>{const {a,calls}=fixture();const task=await a.saveTask({name:'搜索',profileId:'p',campaignId:'t',search:true});await a.run(task.id);assert.equal(calls[0][0],'campaign_search');assert.equal(calls[0][1].collect,true);assert.equal(calls.some(([n])=>n==='post_reply_send'),false);});
test('skipped account search ends its scheduled round before analysis, drafting or sending against historical leads',async()=>{
 const {a,s,data}=fixture('douyin'),calls=[];
 data.acquisition.posts=[{id:'douyin:70001',platform:'douyin',campaignIds:['t'],url:'https://www.douyin.com/video/70001',comments:[{id:'c',author_id:'buyer',text:'价格多少？'}]}];
 data.acquisition.leads=[{postId:'douyin:70001',commentId:'c',intent:'明确需求'}];
 const task=await a.saveTask({name:'获客',profileId:'p',campaignId:'t',search:true,reply:true,send:true,audience:'intent'});
 s.call=async(name,args)=>{calls.push(name);assert.equal(args.scope,'account');return {status:'skipped',message:'未登录',batchId:'skipped'};};
 const run=await a.run(task.id);
 assert.deepEqual(calls,['campaign_search']);assert.equal(run.batchId,'skipped');assert.equal(run.status,'skipped');
 assert.deepEqual([run.posts,run.comments,run.drafts,run.replies],[0,0,0,0]);assert.equal(data.drafts.length,0);
});
test('stop after generation prevents send and repeat draft generation',async()=>{const {a,s,data}=fixture('douyin');data.acquisition.posts=[{id:'douyin:1',platform:'douyin',campaignIds:['t'],comments:[{id:'c',text:'多少钱？',author_id:'u'}]}];const task=await a.saveTask({name:'回复',profileId:'p',campaignId:'t',search:false,reply:true,send:true,audience:'inquiry'});s.call=async n=>{if(n==='post_reply_draft'){a.cancel(task.id);return {text:'暂未确定价格。'};}throw Error('unexpected send');};await a.run(task.id);assert.equal(data.automation.runs[0].status,'cancelled');assert.equal(data.automation.runs[0].replies,0);});
test('an exhausted account quota skips one round without queuing the blocked comment for a future round',async()=>{
 const {a,s,data}=fixture('douyin'),calls=[];
 data.profiles[0].publicId='self';data.creator={accounts:{p:{key:'self',notes:[{id:'70001',listed:true,authorId:'self'}]}}};
 data.acquisition.posts=[{id:'douyin:70001',url:'https://www.douyin.com/video/70001',platform:'douyin',campaignIds:['t'],comments:[{id:'c',text:'多少钱？',author_id:'buyer'}]}];
 const t=await a.saveTask({name:'询价回复',profileId:'p',campaignId:'t',search:false,reply:true,send:true,enabled:true,audience:'inquiry'});
 s.call=async name=>{calls.push(name);if(name==='post_reply_draft')return {text:'请问您需要什么规格？'};throw Object.assign(Error('等待账号回复间隔'),{code:'reply_rate_limited'});};
 assert.equal((await a.run(t.id)).status,'skipped');assert.equal(t.enabled,true);assert.equal(t.failures,0);
 assert.equal(data.automation.drafts[0].status,'limited');assert.equal((await a.run(t.id)).replies,0);
 assert.deepEqual(calls,['post_reply_draft','post_reply_send']);
});
