import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {RpaError,searchURL} from '../src/policy.mjs';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';
import {runElectronFixture} from './reader-electron.fixture-runner.mjs';

const root=fileURLToPath(new URL('../.cache/',import.meta.url));
const base=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
const request=(profileId,extra={})=>({profileId,campaignId:'first',scope:'account',...extra});

async function fixture(t,overrides={}){
 await fs.mkdir(root,{recursive:true});
 const dir=await fs.mkdtemp(path.join(root,'platform-pause-fixture-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const config={...base,acquisition:{...base.acquisition,keywordsPerRun:3,searchScrolls:1,searchFailureCooldownMs:60000}};
 const controls={...overrides},checks=[],searches=[],external=[];
 const forbidden=name=>async()=>{external.push(name);throw new Error('Unexpected external operation '+name);};
 const browser={
  async verifySearchSession(profile){checks.push(profile.id);return controls.verify?.(profile)??{status:'ready'};},
  async searchPlatformPage(profile,query){
   searches.push({account:profile.id,query});
   if(controls.search)await controls.search(profile,query);
   const url=profile.platform==='xhs'?'https://www.xiaohongshu.com/explore/123456789012345678901234':'https://www.douyin.com/video/1234567890123456789';
   return {url:searchURL(profile.platform,query),title:'本地结果',posts:[{url,title:query}],comments:[],gate:null};
  }
 };
 for(const name of ['read','open','dom','evaluate','comments','get','scroll','resolveAccount','activate','screenshot'])browser[name]=forbidden('browser.'+name);
 const driver=Object.fromEntries(['identity','inventory','publish','cover','open','comments'].map(name=>[name,forbidden('publisher.'+name)]));
 async function open(){
  const store=await Store.open(dir);
  const service=new RpaService(store,browser,config,{creatorDriver:driver});
  service.collector={status:()=>({available:false}),search:forbidden('collector.search'),comments:forbidden('collector.comments')};
  Object.defineProperty(service,'ai',{value:{status:()=>({configured:true}),chat:forbidden('model.chat')}});
  return {service,store};
 }
 const first=await open();
 first.store.data.profiles.push(...[['red','xhs'],['red-2','xhs'],['video','douyin']].map(([id,platform])=>({id,platform,temporary:false})));
 first.store.data.activeProfileId='red';
 for(const id of ['first','next'])first.store.data.acquisition.campaigns.push({id,keywords:['选址','租金','选品'].map(query=>({query})),searches:[]});
 await first.store.save();
 return {...first,open,controls,checks,searches,external};
}

test('全新小红书账号可采集和编辑本地材料，全部外部写入口默认只读',async t=>{
 const f=await fixture(t),p={profileId:'red'},confirmed={...p,confirm:true};
 assert.deepEqual([f.service.state().platformAccess.xhs.readAllowed,f.service.state().platformAccess.xhs.writeAllowed],[true,false]);
 assert.deepEqual([f.service.state().platformAccess.douyin.readAllowed,f.service.state().platformAccess.douyin.writeAllowed],[true,true]);
 const read=await f.service.call('campaign_search',request('red',{query:'选址'}));assert.equal(read.posts,1);
 f.store.data.messages.items.push({id:'inbox',profileId:'red',text:'测试留言'});
 f.store.data.drafts.push({id:'pending-reply',profileId:'red',status:'prepared'});
 for(const [name,args] of [
  ['creator_publish',{...confirmed,draftId:'x'}],['creator_self_check',confirmed],
  ['creator_schedule',{...p,draftId:'x',at:new Date(Date.now()+600000).toISOString()}],
  ['creator_plan',{...p,topic:'主题',at:new Date(Date.now()+600000).toISOString(),requestId:'next'}],
  ['creator_reply',{...confirmed,noteId:'x',commentId:'y'}],['message_send',{messageId:'inbox',text:'内容',confirm:true}],
  ['reply_send',{draftId:'pending-reply',confirm:true}],['social_like',{...confirmed,postId:'x'}],
  ['social_follow',{...confirmed,postId:'x'}],['ai_browse',{...p,task:'打开页面',allowReply:false}],
  ['browse_action',{...p,action:'click',selector:'button'}]
 ])await assert.rejects(f.service.call(name,args),{code:'platform_read_only'},name);
 f.store.data.profiles.push({id:'plain-xhs',platform:'web',homeUrl:'https://www.xiaohongshu.com/explore'});
 await assert.rejects(f.service.call('ai_browse',{profileId:'plain-xhs',task:'打开网页',allowReply:false}),{code:'platform_read_only'});
 assert.deepEqual(f.external,[]);
});

test('历史特定互动提示保留原文时间，后续明确限流仍会跨重启停止读取',async t=>{
 const f=await fixture(t),original={reason:'小红书提示多次 AI 发文或互动',at:'2026-12-01T12:49:37.210Z'};
 f.store.data.platformPauses={xhs:{...original}};await f.store.save();
 const {service}=await f.open();
 assert.equal(service.state().platformAccess.xhs.readAllowed,true);
 assert.equal(service.state().platformAccess.xhs.writeAllowed,false);
 assert.equal((await service.call('campaign_search',request('red',{query:'选址'}))).posts,1);
 f.controls.verify=()=>({status:'rate_limited',reason:'rate_limited'});
 await service.call('campaign_search',request('red',{query:'库存'}));
 const after=await f.open(),raw=after.store.data.platformPauses.xhs;
 assert.equal(raw.reason,original.reason);assert.equal(raw.at,original.at);
 assert.equal(after.service.state().platformAccess.xhs.readAllowed,false);
 f.checks.length=0;f.searches.length=0;
 const retry=await after.service.call('campaign_search',request('red-2',{query:'新词'}));
 assert.equal(retry.platforms[0].session,'paused');assert.deepEqual(f.checks,[]);assert.deepEqual(f.searches,[]);
});

test('人工验证恢复需要明确确认和同一账号，保留小红书只读及原有暂停的自动任务',async t=>{
 const f=await fixture(t),data=f.store.data,p=f.service.profile('red');
 p.publicHandle='saved_account';
 const writeNotice={reason:'小红书提示多次 AI 发文或互动',at:'2026-12-01T12:49:37.210Z'};
 data.platformPauses={xhs:{...writeNotice}};
 await f.service.call('platform_pause',{platform:'xhs',reason:'平台要求完成安全验证'});
 const task=await f.service.call('automation_save',{task:JSON.stringify({profileId:'red',campaignId:'first',mode:'continuous',search:true,enabled:false})});
 let observed={publicId:'0123456789abcdef01234567',publicHandle:'saved_account'},calls=0;
 f.service.browser.readVerificationProfile=async()=>{calls++;if(observed instanceof Error)throw observed;return observed;};
 const recover=(confirm=true)=>f.service.call('platform_resume',{profileId:'red',confirm});
 await assert.rejects(recover(false),{code:'verification_confirmation'});
 await assert.rejects(recover(),{code:'verification_profile'});
 assert.equal(calls,0);
 f.service.profile('red-2').archived=true;
 observed=new RpaError('verification_required','平台仍要求手动验证');
 await assert.rejects(recover(),{code:'verification_required'});
 observed={publicId:'0123456789abcdef01234567',publicHandle:'different_account'};
 await assert.rejects(recover(),{code:'profile_changed'});
 assert.equal(f.service.state().platformAccess.xhs.readAllowed,false);
 observed.publicHandle='saved_account';
 const result=await recover();
 assert.equal(result.readAllowed,true);assert.equal(result.writeAllowed,false);
 const {store,service}=await f.open();
 assert.deepEqual(store.data.platformPauses.xhs,writeNotice);
 assert.equal(service.state().platformAccess.xhs.readAllowed,true);
 assert.equal(store.data.automation.tasks.find(x=>x.id===task.id).enabled,false);
 assert.deepEqual(f.searches,[]);assert.deepEqual(f.external,[]);
});

test('人工验证入口无法解除限流或其他账号限制',async t=>{
 const f=await fixture(t);
 await f.service.call('platform_pause',{platform:'douyin',reason:'平台提示操作频繁'});
 f.service.browser.readVerificationProfile=async()=>assert.fail('限流状态不应执行页面核验');
 await assert.rejects(f.service.call('platform_resume',{profileId:'video',confirm:true}),{code:'verification_pause_required'});
 assert.equal(f.service.state().platformAccess.douyin.readAllowed,false);
});

test('暂停时内置浏览器可以人工导航，切换标签和历史不提取网页数据',async t=>{
 const f=await fixture(t),browser=f.service.browser,profileId='red',url='https://www.xiaohongshu.com/explore';
 await f.service.call('platform_pause',{platform:'xhs',reason:'平台要求完成安全验证'});
 browser.open=async(_p,target,options)=>{assert.equal(options.navigationOnly,true);return {url:target};};
 browser.selectTab=async(_p,_id,{canRead})=>{assert.equal(canRead(url),false);return {url,comments:[]};};
 browser.closeTab=browser.selectTab;
 browser.history=async()=>{};
 const page=await f.service.call('browse_open',{profileId,url});
 assert.deepEqual(page,{url,comments:[]});
 for(const name of ['browser_tab_select','browser_tab_close'])assert.deepEqual(await f.service.call(name,{profileId,tabId:'tab'}),page);
 assert.deepEqual(await f.service.call('browse_history',{profileId,direction:'back'}),{navigated:true});
 assert.deepEqual(f.external,[]);
});

test('内置浏览器在当前官方本人主页核验两个平台的已绑定账号',async()=>{
 await fs.mkdir(root,{recursive:true});
 const result=await runElectronFixture(new URL('./platform-recovery.fixture.mjs',import.meta.url));
 assert.deepEqual(result,{pausedGateRejected:true,visibleSelfRequired:true,xhsHandleMatched:true,douyinIdMatched:true,extraRequestsDuringVerification:0});
});

test('账号警告按平台持久化，换账号、换主题和重启都不再探测该平台',async t=>{
 const f=await fixture(t,{verify:profile=>profile.id==='red'?{status:'account_restricted',reason:'account_restricted'}:{status:'ready'}});
 const first=await f.service.call('campaign_search',request('video',{scope:'both',query:'选址'}));
 assert.equal(first.platforms.find(p=>p.platform==='xhs').session,'account_restricted');
 assert.deepEqual(f.checks.filter(account=>account!=='video'),['red']);
 assert.deepEqual(f.searches.map(s=>s.account),['video']);
 const hold=structuredClone(f.store.data.platformPauses.xhs);
 assert.ok(hold.reason&&Date.parse(hold.at));
 assert.equal(f.store.data.platformPauses.douyin,undefined);
 const {service,store}=await f.open();
 assert.deepEqual(store.data.platformPauses.xhs,hold);
 const retry=await service.call('campaign_search',request('red-2',{scope:'both',campaignId:'next',query:'租金'}));
 assert.equal(retry.platforms.find(p=>p.platform==='xhs').session,'paused');
 assert.equal(retry.platforms.find(p=>p.platform==='douyin').posts,1);
 assert.deepEqual(f.checks.filter(account=>account!=='video'),['red']);
 assert.deepEqual(f.searches,[{account:'video',query:'选址'},{account:'video',query:'租金'}]);
 assert.deepEqual(f.external,[]);
});

test('搜索进行中收到平台警告即停，剩余词、同平台其他账号和采集后备均不执行',async t=>{
 const f=await fixture(t,{search:()=>{throw new RpaError('rate_limited','访问频繁');}});
 const first=await f.service.call('campaign_search',request('red',{collect:true,identifyIntent:true}));
 assert.equal(first.platforms[0].status,'blocked');
 assert.equal(f.searches.length,1);
 assert.ok(f.store.data.platformPauses.xhs);
 const again=await f.service.call('campaign_search',request('red-2',{query:'新主题'}));
 assert.equal(again.platforms[0].session,'paused');
 assert.deepEqual(f.checks,['red']);
 assert.equal(f.searches.length,1);
 assert.deepEqual(f.external,[]);
});

test('暂停会冻结排期、自动任务和私信，操作入口无法触达浏览器，草稿仍可本地编辑',async t=>{
 const f=await fixture(t),d=f.store.data,id='red';
 const task=await f.service.call('automation_save',{task:JSON.stringify({profileId:'red-2',campaignId:'first',mode:'continuous',search:true,enabled:true})});
 d.creator.accounts[id]={key:'fixture-owner',notes:[],plans:[{id:'scheduled-topic',status:'queued',at:new Date().toISOString()}],settings:{sync:true,reply:true}};
 d.creator.drafts.push({id:'draft',profileId:id,status:'scheduled',scheduleAt:new Date().toISOString(),title:'原题',body:'原文',tags:['原话题'],media:[{id:'local-image'}]});
 d.messages.settings['red-2']={enabled:true,autoReply:true,seconds:30};
 d.messages.settings.video={enabled:true,autoReply:false,seconds:30,nextRun:Date.now()+3600000};
 d.messages.items.push({id:'dm',profileId:'red-2',text:'本地样本'});
 d.drafts.push({id:'reply',profileId:'red-2',status:'draft'});
 await f.store.save();
 await f.service.call('platform_pause',{platform:'xhs',reason:'平台账号提示'});
 const {service,store}=await f.open(),persisted=store.data;
 assert.equal(persisted.automation.tasks[0].enabled,false);
 assert.equal(persisted.creator.accounts[id].plans[0].status,'paused');
 assert.equal(persisted.creator.accounts[id].settings.sync,false);
 assert.equal(persisted.creator.accounts[id].settings.reply,false);
 assert.equal(persisted.creator.drafts[0].status,'draft');
 assert.equal(persisted.creator.drafts[0].scheduleAt,null);
 assert.equal(persisted.messages.settings['red-2'].enabled,false);
 assert.equal(persisted.messages.settings['red-2'].autoReply,false);
 assert.equal(persisted.messages.settings.video.enabled,true);
 const profile={profileId:'red-2'},confirmed={...profile,confirm:true};
 const blocked=[
  ['creator_publish',{profileId:id,draftId:'draft',confirm:true}],['creator_self_check',{profileId:id,confirm:true}],
  ['creator_schedule',{profileId:id,draftId:'draft',at:new Date(Date.now()+86400000).toISOString()}],
  ['creator_cycle',{profileId:id}],['creator_settings',{profileId:id,sync:true,reply:true,minutes:15}],
  ['ai_browse',{...profile,task:'处理回复',allowReply:true}],['ai_draft',{...profile,commentId:'comment'}],
  ['reply_send',{draftId:'reply',confirm:true}],
  ['post_reply_send',{...confirmed,postId:'note',commentId:'comment',text:'本地样本'}],
  ['message_sync',profile],['message_send',{messageId:'dm',text:'本地样本',confirm:true}],
  ['message_settings',{...profile,enabled:true,autoReply:true,seconds:30,styleId:'natural'}],
  ['social_like',{...confirmed,postId:'note'}],['social_follow',{...confirmed,postId:'note'}],
  ['automation_run',{taskId:task.id}],['automation_toggle',{taskId:task.id,enabled:true}],
  ['comments_read',profile],['post_collect',{...profile,postId:'note'}],['browse_search',{...profile,query:'预约'}],
  ['browse_export',profile]
 ];
 for(const [tool,args] of blocked)await assert.rejects(service.call(tool,args),{code:'platform_paused'},tool);
 await service.creator.tick();await service.messages.tick();await service.automation.tick();
 const edit=await service.call('creator_edit',{profileId:id,draftId:'draft',title:'新标题',body:'本地修改后的正文',tags:'主题'});
 assert.equal(edit.status,'draft');
 assert.equal((await f.open()).store.data.creator.drafts[0].body,'本地修改后的正文');
 assert.deepEqual(f.checks,[]);assert.deepEqual(f.searches,[]);assert.deepEqual(f.external,[]);
});

test('等待队列中的操作在平台暂停后不会迟到执行',async t=>{
 const f=await fixture(t),entered=Promise.withResolvers(),release=Promise.withResolvers();
 const hold=f.service.queue.run('fixture','local-hold',async()=>{entered.resolve();await release.promise;});
 await entered.promise;
 const queued=f.service.call('social_like',{profileId:'video',postId:'note',confirm:true});
 assert.ok(f.service.queue.items.some(entry=>entry.job.name==='social_like'),'操作确已排入队列');
 try{await f.service.call('platform_pause',{platform:'douyin',reason:'测试期间收到账号通知'});}
 finally{release.resolve();}
 await hold;
 await assert.rejects(queued,{code:'platform_paused'});
 assert.deepEqual(f.external,[]);
});

test('私信读写入口识别的账号限制会跨账号、跨重启暂停',async t=>{
 for(const [tool,args,profile,platform,other,url] of [
  ['message_sync',{profileId:'red'},'red','xhs','red-2','https://www.xiaohongshu.com/explore'],
  ['message_send',{messageId:'saved-message',text:'本地样本',confirm:true},'video','douyin','video-2','https://www.douyin.com/']]){
  const f=await fixture(t),reads=[];
  f.store.data.profiles.push({id:'video-2',platform:'douyin'});
  f.store.data.messages.items.push({id:'saved-message',profileId:profile,platform,ownerId:'fixture-owner',senderId:'fixture-sender',conversationId:'fixture-chat',nativeId:'fixture-event',text:'本地消息'});
  f.service.browser.read=async account=>{reads.push(account.id);return {url,gate:'account_restricted',comments:[]};};
  await assert.rejects(f.service.call(tool,args),error=>['account_restricted','platform_gate','platform_paused'].includes(error.code));
  assert.ok(f.store.data.platformPauses?.[platform],tool+' 应持久化账号限制');
  const resumed=await f.open();
  await assert.rejects(resumed.service.call('social_like',{profileId:other,postId:'note',confirm:true}),{code:'platform_paused'});
  assert.deepEqual(reads,[profile]);assert.deepEqual(f.external,[]);
 }
});

test('点赞在点击前的再次核对读到系统警告就停止，持久暂停该平台',async t=>{
 const f=await fixture(t),account=f.service.profile('video'),postId='douyin:1234567890123456789';
 const url='https://www.douyin.com/video/1234567890123456789';
 f.store.data.acquisition.posts.push({id:postId,url,platform:'douyin',comments:[]});
 account.publicId='fixture-owner';
 let reads=0;
 f.service.browser.open=async()=>{};
 f.service.browser.read=async()=>({url,accountId:account.publicId,gate:++reads===2?'account_restricted':null});
 f.service.browser.evaluate=async()=>({active:false,selector:'#like'});
 await f.service.call('social_like',{profileId:account.id,postId,confirm:true}).catch(error=>assert.ok(['account_restricted','platform_gate','platform_paused'].includes(error.code)));
 assert.equal(reads,2);
 assert.ok(f.store.data.platformPauses?.douyin,'再次核对发现的平台限制应持久化');
 assert.deepEqual(f.external,[]);
});

test('升级后历史小红书排期落回可编辑草稿，调度器不会恢复发布',async t=>{
 const f=await fixture(t);
 f.store.data.creator.accounts.red={key:'fixture-owner',notes:[],plans:[{id:'waiting',status:'queued',at:new Date().toISOString()}],settings:{sync:false,reply:true}};
 f.store.data.creator.drafts.push({id:'prepared',profileId:'red',ownerKey:'fixture-owner',status:'scheduled',scheduleAt:new Date().toISOString(),
  title:'草稿标题',body:'草稿正文',tags:['主题'],media:[{id:'local-file'}]});
 await f.store.save();const {service,store}=await f.open();
 await service.creator.tick();
 assert.equal(store.data.creator.accounts.red.plans[0].status,'paused');
 const draft=store.data.creator.drafts.find(d=>d.id==='prepared');
 assert.equal(draft.status,'draft');
 const edited=await service.call('creator_edit',{profileId:'red',draftId:'prepared',title:'本地新标题',body:'新正文',tags:'主题'});
 assert.equal(edited.body,'新正文');assert.deepEqual(f.external,[]);
});

test('未就绪的临时失败按平台冷却，到期前不核验或请求，到期后恢复并保留另一平台可用',async t=>{
 const now=Date.now();t.mock.timers.enable({apis:['Date'],now});
 const f=await fixture(t,{search:p=>{if(p.platform==='xhs')throw new RpaError('search_not_ready','结果未就绪');}});
 await assert.rejects(f.service.call('campaign_search',request('red',{query:'第一轮'})),{code:'search_not_ready'});
 const next=Date.parse(f.store.data.searchCooldowns.xhs);
 assert.equal(next-now,60000);
 assert.equal(f.store.data.platformPauses?.xhs,undefined);
 const {service}=await f.open();
 t.mock.timers.setTime(next-1);
 const early=await service.call('campaign_search',request('video',{scope:'both',query:'下一轮'}));
 assert.equal(early.platforms.find(p=>p.platform==='xhs').session,'cooldown');
 assert.deepEqual(f.checks,['red','video']);
 assert.deepEqual(f.searches.map(s=>s.account),['red','video']);
 delete f.controls.search;
 t.mock.timers.setTime(next);
 const resumed=await service.call('campaign_search',request('red-2',{query:'下一轮'}));
 assert.equal(resumed.posts,1);
 assert.deepEqual(f.checks,['red','video','red-2']);
 assert.deepEqual(f.searches.map(s=>s.account),['red','video','red-2']);
 assert.deepEqual(f.external,[]);
});
