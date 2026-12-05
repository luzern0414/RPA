import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
const config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
async function fixture(t){
 const root=path.resolve('.cache');await fs.mkdir(root,{recursive:true});
 const dir=await fs.mkdtemp(path.join(root,'workbench-'));
 t.after(async()=>{assert.ok(dir.startsWith(root+path.sep));await fs.rm(dir,{recursive:true,force:true});});
 const store=await Store.open(dir);
 store.data.profiles=[{id:'dy',name:'抖音一',platform:'douyin',temporary:false},{id:'xhs',name:'红书一',platform:'xhs',temporary:false}];
 store.data.acquisition.campaigns=[{id:'c',keywords:[{query:'创业合伙人'}],searches:[]}];
 const page={url:'https://www.douyin.com/video/123456789',posts:[],comments:[{id:'comment',text:'请问怎么加入',author:'用户',author_id:'other',replySelector:'#reply'}],accountId:'owner'};
 const browser={verifySearchSession:async()=>({status:'ready'}),select:async()=>{},close:async()=>{},read:async()=>structuredClone(page),open:async(p,url)=>({...structuredClone(page),url}),scroll:async()=>structuredClone(page)};
 const service=new RpaService(store,browser,{...config,acquisition:{...config.acquisition,searchScrolls:1,keywordsPerRun:1}});
 service.collector={status:()=>({available:false})};service.acquisition.categories.schedule=()=>{};
 return {dir,store,service,browser};
}
test('legacy state migrates once, preserves business rows and saves a pre-migration copy',async t=>{
 const x=await fixture(t);await x.store.save();const old=JSON.parse(await fs.readFile(x.store.file));delete old.schemaVersion;delete old.replyStyles;
 await fs.writeFile(x.store.file,JSON.stringify(old));const migrated=await Store.open(x.dir);
 assert.ok(migrated.data.schemaVersion>=1);assert.ok(migrated.data.replyStyles.length>=4);
 assert.deepEqual(migrated.data.acquisition.campaigns,old.acquisition.campaigns);
 const names=await fs.readdir(x.dir);assert.ok(names.some(n=>n.startsWith('state.pre-v')));
 const reopened=await Store.open(x.dir);assert.equal(reopened.data.replyStyles.length,migrated.data.replyStyles.length);
});
test('account rename and archive retain identity, existing data and other accounts',async t=>{
 const {service,store}=await fixture(t);
 await service.call('profile_update',{profileId:'dy',name:'业务账号',archived:true});
 assert.equal(store.data.profiles[0].id,'dy');assert.equal(store.data.profiles[0].archived,true);assert.equal(store.data.profiles[1].name,'红书一');
 await assert.rejects(service.call('profile_update',{profileId:'dy',name:' '}),/名称/);
 await service.call('profile_update',{profileId:'dy',archived:false});assert.equal(store.data.profiles[0].archived,false);
});
test('archiving cancels pending publications and automatic replies without deleting history',async t=>{
 const {service,store}=await fixture(t);store.data.creator.accounts.dy={settings:{sync:true,reply:true},plans:[{id:'plan',status:'queued'}]};
 store.data.creator.drafts=[{id:'draft',profileId:'dy',status:'scheduled',scheduleAt:'2030-01-01T00:00:00Z'}];
 await service.call('profile_update',{profileId:'dy',archived:true});
 assert.equal(store.data.creator.accounts.dy.settings.reply,false);assert.equal(store.data.creator.accounts.dy.plans[0].status,'cancelled');assert.equal(store.data.creator.drafts[0].status,'draft');
 await assert.rejects(service.call('browse_read',{profileId:'dy'}),/恢复/);
 await assert.rejects(service.call('campaign_search',{campaignId:'c',profileId:'xhs',parallelProfileId:'dy'}),/恢复/);
});
test('failed style save does not leave an invisible persisted change through error logging',async t=>{
 const {service,store}=await fixture(t);const before=structuredClone(store.data.replyStyles),save=store.save;
 store.save=async function(){store.save=save;throw Error('fixture disk error');};
 await assert.rejects(service.call('reply_style_save',{name:'测试风格',instruction:'简短回应',category:'auto'}),/disk/);
 assert.deepEqual(store.data.replyStyles,before);assert.deepEqual(JSON.parse(await fs.readFile(store.file)).replyStyles,before);
});
test('style binding is account scoped and prepared replies retain a style snapshot',async t=>{
 const {service,store}=await fixture(t);
 const style=await service.call('reply_style_save',{name:'轻松友好',instruction:'自然友好，直接回应',category:'casual'});
 await service.call('reply_style_bind',{profileId:'dy',styleId:style.id});
 const draft=await service.call('reply_prepare',{profileId:'dy',commentId:'comment',text:'这次还在准备中。'});
 assert.equal(draft.styleId,style.id);assert.equal(draft.styleSnapshot.name,'轻松友好');assert.equal(store.data.profiles[1].replyStyleId,undefined);
 await service.call('reply_style_save',{styleId:style.id,name:'新版',instruction:'保持简短',category:'direct'});
 assert.equal(draft.styleSnapshot.name,'轻松友好');
 await assert.rejects(service.call('reply_style_bind',{profileId:'dy',styleId:'missing'}),/风格/);
});
test('抖音可恢复普通页面故障，小红书在原网页加载失败时停止并保留其他平台的结果',async t=>{
 const {service,browser,store}=await fixture(t);const calls=[];
 browser.open=async()=>{throw Object.assign(Error('ERR_FAILED at https://example.invalid/?secret=signed'),{code:'ERR_FAILED',errno:-2});};
 service.collector={status:()=>({available:true}),search:async p=>{calls.push(p.id);return {posts:[{url:p.platform==='douyin'?'https://www.douyin.com/video/123456789':'https://www.xiaohongshu.com/explore/123456789012345678901234',title:'真实返回的作品'}]};}};
 const result=await service.call('campaign_search',{campaignId:'c',profileId:'dy',parallelProfileId:'xhs'});
 assert.equal(result.posts,1);assert.deepEqual(calls,['dy']);assert.ok(store.data.acquisition.posts.every(p=>p.campaignIds.includes('c')));
 const video=result.platforms.find(p=>p.platform==='douyin'),red=result.platforms.find(p=>p.platform==='xhs');
 assert.ok(video.engine==='MediaCrawler'&&video.navigationError);assert.equal(red.status,'failed');assert.equal(red.engine,'网页读取');
 assert.ok(!red.message.includes('secret='));
});
test('a successful request with no extracted works is empty and can be distinguished in logs',async t=>{
 const {service,store}=await fixture(t);
 const result=await service.call('campaign_search',{campaignId:'c',profileId:'dy',scope:'account'});
 assert.equal(result.status,'empty');assert.equal(store.data.acquisition.campaigns[0].searches[0].status,'empty');
 assert.equal(store.data.logs[0].status,'empty');assert.equal(store.data.logs[0].category,'query');
});
test('plan keyword fallback follows the requested domain rather than software sales',async t=>{
 const {service}=await fixture(t);Object.defineProperty(service,'ai',{value:{status:()=>({configured:false})}});
 const plan=await service.call('campaign_plan',{industry:'创业',goal:'寻找餐饮创业合伙人',name:'合伙人'});
 assert.ok(plan.keywords.some(k=>k.query.includes('合伙人')));assert.ok(!plan.keywords.some(k=>/会员系统|库存系统|小程序开发/.test(k.query)));
});
test('Douyin account sync verifies ownership, keeps missing metrics null and never mixes profiles',async t=>{
 const {service,browser,store}=await fixture(t);
 browser.resolveAccount=async()=> 'owner';
 service.collector={status:()=>({available:true}),ownPosts:async()=>({notes:[{id:'123456789',title:'本人作品',authorId:'owner',metrics:{reads:null,likes:8,comments:2,favorites:null}}],complete:true,total:1})};
 const result=await service.call('operations_sync',{profileId:'dy'});
 assert.equal(result.read,1);assert.equal(store.data.creator.accounts.dy.notes[0].metrics.reads,null);
 assert.equal(store.data.creator.accounts.xhs,undefined);
 browser.resolveAccount=async()=> 'changed';
 await assert.rejects(service.call('operations_sync',{profileId:'dy'}),/账号/);
 assert.equal(store.data.creator.accounts.dy.notes[0].title,'本人作品');
});

test('search batches persist membership, preserve repeated results and retain failed attempts',async t=>{
 const {service,store}=await fixture(t);service.collector={status:()=>({available:true}),search:async()=>({posts:[{url:'https://www.douyin.com/video/123456789',title:'合作',author:'真实作者',publishedAt:'2026-11-29T08:00:00Z',metrics:{likes:12}}]})};
 await service.call('campaign_search',{campaignId:'c',profileId:'dy',scope:'account'});await service.call('campaign_search',{campaignId:'c',profileId:'dy',scope:'account'});
 assert.equal(store.data.acquisition.posts.length,1);const [latest,first]=service.state().acquisition.history;
 assert.equal(first.added,1);assert.equal(latest.added,0);assert.deepEqual(latest.postIds,first.postIds);assert.equal(latest.posts,1);
 assert.equal(store.data.acquisition.posts[0].author,'真实作者');assert.equal(store.data.acquisition.posts[0].metrics.likes,12);
 service.collector.search=async()=>{throw Object.assign(Error('请登录'),{code:'platform_gate'});};
 await service.call('campaign_search',{campaignId:'c',profileId:'dy',scope:'account'});assert.equal(service.state().acquisition.history[0].status,'blocked');
 assert.deepEqual(service.state().acquisition.history[0].postIds,[]);
});

test('selected collected comments can be drafted without inventing an intent lead',async t=>{
 const {service,store}=await fixture(t);store.data.acquisition.posts=[{id:'douyin:123456789',platform:'douyin',url:'https://www.douyin.com/video/123456789',title:'创业合作',campaignIds:['c'],comments:[{id:'c1',author:'读者',author_id:'a1',text:'讲得很清楚'}]}];
 service.composeReply=async(p,a)=>({text:'谢谢你的认真阅读。',styleId:a.styleId,comment:a.comment});
 const result=await service.call('post_reply_draft',{postId:'douyin:123456789',commentId:'c1',profileId:'dy',styleId:'natural'});
 assert.equal(result.comment,'讲得很清楚');assert.equal(store.data.acquisition.leads.length,0);
 await assert.rejects(service.call('post_reply_draft',{postId:'douyin:123456789',commentId:'missing',profileId:'dy'}),/评论/);
 await assert.rejects(service.call('post_reply_draft',{postId:'douyin:123456789',commentId:'c1',profileId:'xhs'}),/平台/);
 await assert.rejects(service.call('post_reply_send',{postId:'douyin:123456789',commentId:'c1',profileId:'dy',text:'谢谢',confirm:false}),/确认/);
 store.data.drafts.push({profileId:'dy',commentId:'c1',url:'https://www.douyin.com/video/123456789',status:'unknown'});
 await assert.rejects(service.call('post_reply_send',{postId:'douyin:123456789',commentId:'c1',profileId:'dy',text:'谢谢',confirm:true}),/回查/);
});

test('本人页面提供公开号而缺少内部编号，核对零作品并阻止混入另一个账号',async t=>{
 const {service,browser,store}=await fixture(t);
 let handle='store_owner';
 browser.readDouyinSelf=async()=>({profile:{nickname:'门店店主',publicId:null,publicHandle:handle,followers:8,following:5,works:0},inventory:{complete:true,notes:[],total:0}});
 const synced=await service.call('operations_sync',{profileId:'dy'});assert.equal(synced.total,0);assert.equal(synced.complete,true);
 const p=store.data.profiles.find(p=>p.id==='dy');assert.equal(p.followers,8);assert.equal(p.publicId,null);assert.equal(p.publicHandle,handle);
 handle='another_owner';await assert.rejects(service.call('operations_sync',{profileId:'dy'}),/账号/);assert.equal(p.publicHandle,'store_owner');
});
