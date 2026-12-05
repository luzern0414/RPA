import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
const base=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
async function fixture(t){
 const root=path.resolve('.cache');await fs.mkdir(root,{recursive:true});const dir=await fs.mkdtemp(path.join(root,'post-reply-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=await Store.open(dir),post={id:'douyin:123456789',platform:'douyin',profileId:'dy',url:'https://www.douyin.com/video/123456789',title:'合作分工',campaignIds:['topic'],comments:[{id:'c1',author:'读者',author_id:'reader',text:'想了解分工',replySelector:'#reply'}]};
 store.data.profiles=[{id:'dy',name:'本地测试',platform:'douyin',temporary:false}];store.data.acquisition.posts=[post];
 const page={url:post.url,text:'合作',accountId:'owner',comments:structuredClone(post.comments)};let sends=0;
 const browser={select:async()=>{},read:async()=>structuredClone(page),open:async()=>structuredClone(page),comments:async()=>structuredClone(page),preferLatest:async()=>({applied:false}),collectionControls:async()=>({end:true}),scroll:async()=>structuredClone(page),collectionPause:async()=>{},focusReply:async()=>{},fill:async()=>({selector:'#send'}),prepareSubmit:async()=>{},capture:async()=>Buffer.from('isolated-test-image'),submit:async()=>{sends++;page.comments.push({id:'sent',author:'本人',author_id:'owner',parent_id:'c1',thread_id:'c1',text:'可以先讨论各自擅长的工作。'});return structuredClone(page);}};
 const service=new RpaService(store,browser,{...base,acquisition:{...base.acquisition,collectionMaxRounds:3,collectionStallRounds:1}});service.acquisition.categories.schedule=()=>{};Object.defineProperty(service,'ai',{value:{status:()=>({configured:false})}});
 const args={postId:post.id,commentId:'c1',profileId:'dy',text:'可以先讨论各自擅长的工作。',confirm:true};return {service,store,browser,post,page,args,sends:()=>sends};
}
test('selected post reply uses actual prepare/send verification and persists audit without creating leads',async t=>{
 const x=await fixture(t);const d=await x.service.call('post_reply_send',x.args);assert.equal(d.status,'confirmed');assert.equal(d.acquisitionPostId,x.post.id);assert.equal(x.sends(),1);assert.equal(x.store.data.acquisition.leads.length,0);
 assert.equal(x.store.data.logs[0].postURL,x.post.url);assert.equal(x.store.data.logs[0].targetUserId,'reader');
 await assert.rejects(x.service.call('post_reply_send',x.args),/回查/);await x.service.call('reply_verify',{draftId:d.id});assert.equal(x.sends(),1);
});
test('changed target is blocked and failed post reply audit retains source and author',async t=>{
 const x=await fixture(t);x.page.comments[0].text='目标已改变';await assert.rejects(x.service.call('post_reply_send',x.args),/变化/);assert.equal(x.sends(),0);assert.equal(x.store.data.logs[0].postURL,x.post.url);assert.equal(x.store.data.logs[0].commentId,'c1');assert.equal(x.store.data.logs[0].targetUserId,'reader');
});
test('the normal comment tool and private inbox use the same limit, counting the confirmed comment once',async t=>{
 const x=await fixture(t),{service,store}=x;
 await assert.rejects(service.call('reply_limits_save',{profileId:'dy',minIntervalMinutes:0,dailyMax:1}),{code:'reply_limits_invalid'});
 await service.call('reply_limits_save',{profileId:'dy',minIntervalMinutes:2,dailyMax:1});
 const sent=await service.call('post_reply_send',x.args);assert.equal(sent.status,'confirmed');
 const inbound={id:'incoming',nativeId:'new',profileId:'dy',ownerId:'owner',senderId:'reader',conversationId:'test-chat',text:'追加问题'};
 store.data.messages.items=[inbound];let privateActions=0;
 service.messages.inspect=async()=>({owner:'owner',peerId:'reader',conversationId:'test-chat',messages:[{id:'new',senderId:'reader',text:inbound.text}],editor:'#edit',send:'#send'});
 x.browser.dom=async()=>{privateActions++;};
 await assert.rejects(service.call('message_send',{messageId:inbound.id,text:'请补充目标。',confirm:true}),e=>e.code==='reply_rate_limited'&&e.retryAfterSeconds>0&&/北京时间/.test(e.message));
 const view=await service.call('app_state');assert.equal(privateActions,0);assert.equal(x.sends(),1);
 assert.deepEqual(view.replyLimits.settings.dy,{minIntervalMinutes:2,dailyMax:1});
 assert.equal(view.replyLimits.usage.dy.todayAttempts,1);assert.equal(view.replyLimits.usage.dy.remainingToday,0);
 assert.equal(view.replyLimits.attempts,undefined);assert.equal(view.replyLimits.owners,undefined);
});
test('no-model keyword automation generates third-party suggestions and submits only verified first-party reader comments',async t=>{
 const x=await fixture(t),{service,store}=x,p=store.data.profiles[0];p.publicId='owner';x.post.authorId='owner';
 const other={...structuredClone(x.post),id:'douyin:87654321',url:'https://www.douyin.com/video/87654321',authorId:'unrelated'};
 store.data.acquisition.campaigns=[{id:'topic'}];store.data.acquisition.posts.push(other);
 const rule=await service.call('auto_reply_rule_save',{profileId:p.id,keyword:'分工',text:x.args.text,enabled:true});
 assert.equal((await service.call('post_reply_draft',{profileId:p.id,postId:other.id,commentId:'c1'})).ruleId,rule.id);
 await assert.rejects(service.call('post_reply_send',{...x.args,postId:other.id,ownOnly:true}),{code:'reply_own_required'});
 const task=await service.automation.saveTask({name:'规则评论',profileId:p.id,campaignId:'topic',search:false,reply:true,send:true,audience:'all',enabled:true});
 const initial=await service.automation.run(task.id);assert.equal(initial.drafts,2);assert.equal(initial.replies,0);assert.equal(x.sends(),0);
 store.data.creator.accounts[p.id]={key:'owner',notes:[{id:'123456789',url:x.post.url,authorId:'owner',listed:true}]};
 const verified=await service.automation.run(task.id);assert.equal(verified.replies,1);assert.equal(x.sends(),1);
 assert.equal(store.data.drafts[0].ruleId,rule.id);assert.equal(store.data.drafts[0].requireOwnPost,true);
 await service.automation.run(task.id);assert.equal(x.sends(),1);
});
test('last-moment change while preparing a comment submit never dispatches the cached text or consumes quota',async t=>{
 const x=await fixture(t),{service,store}=x,p=store.data.profiles[0];p.publicId='owner';x.post.authorId='owner';
 store.data.creator.accounts[p.id]={key:'owner',notes:[{id:'123456789',url:x.post.url,authorId:'owner',listed:true}]};
 await service.call('auto_reply_rule_save',{profileId:p.id,keyword:'分工',text:x.args.text,enabled:true});
 const draft=await service.call('post_reply_draft',{profileId:p.id,postId:x.post.id,commentId:'c1'});
 const original=x.browser.submit;x.browser.submit=async(p,button,c,beforeExecute)=>{
  await service.call('auto_reply_rule_save',{profileId:p.id,keyword:'了解分工',text:'更新后的回复',enabled:true});
  beforeExecute();return original(p,button,c);
 };
 await assert.rejects(service.call('post_reply_send',{...x.args,ownOnly:true,ruleId:draft.ruleId,ruleKeyword:draft.keyword,ruleVersion:draft.ruleVersion}),{code:'auto_reply_rule_changed'});
 assert.equal(x.sends(),0);assert.equal(store.data.drafts[0].status,'stale');assert.equal(store.data.replyLimits.attempts.length,0);
});
test('unknown post send is never repeated and read-only verification can later confirm it',async t=>{
 const x=await fixture(t);x.browser.submit=async()=>{throw Error('connection lost after submit');};const d=await x.service.call('post_reply_send',x.args);assert.equal(d.status,'unknown');await assert.rejects(x.service.call('post_reply_send',x.args),/回查/);assert.equal((await x.service.call('reply_verify',{draftId:d.id})).status,'unknown');
 x.page.comments.push({id:'later',author_id:'owner',parent_id:'c1',thread_id:'c1',text:x.args.text});assert.equal((await x.service.call('reply_verify',{draftId:d.id})).status,'confirmed');assert.equal(x.sends(),0);
});
test('cancelling during target preparation prevents any send',async t=>{
 const x=await fixture(t);const original=x.browser.preferLatest;x.browser.preferLatest=async()=>{x.service.acquisition.cancel();return original();};const result=await x.service.call('post_reply_send',x.args);assert.equal(result.status,'cancelled');assert.equal(x.sends(),0);assert.equal(x.store.data.drafts.length,0);
});
test('comment records preserve actual empty, limited and partial completion states',async t=>{
 const x=await fixture(t);x.service.collector={status:()=>({available:true}),collect:async o=>{const comments=[];await o.onProgress({comments,coverage:{reason:'end_observed',message:'已读到末页'}});return {comments,reason:'end_observed'};}};
 await x.service.call('post_collect',{postId:x.post.id,profileId:'dy'});assert.equal(x.service.state().acquisition.history[0].status,'empty');
 x.service.collector.collect=async o=>{const comments=structuredClone(x.page.comments);await o.onProgress({comments,coverage:{reason:'limit',message:'达到本次上限'}});return {comments,reason:'limit'};};await x.service.call('post_collect',{postId:x.post.id,profileId:'dy'});assert.equal(x.service.state().acquisition.history[0].status,'limited');
 x.service.collector.collect=async()=>({reason:'time_limit'});await x.service.call('post_collect',{postId:x.post.id,profileId:'dy'});assert.equal(x.service.state().acquisition.history[0].status,'partial');
});
