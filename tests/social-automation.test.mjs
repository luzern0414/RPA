import test from 'node:test';
import assert from 'node:assert/strict';
import {deduplicateAcquisition} from '../src/acquisition-dedup.mjs';
import {executePeople,observeAuthorLink} from '../src/people.mjs';
import {Messages} from '../src/messages.mjs';
import {executeSocialAction} from '../src/social-actions.mjs';
import {historyView,finishRecord} from '../src/acquisition-history.mjs';
const url='https://www.xiaohongshu.com/explore/1234567890abcdef12345678',postId='xhs:1234567890abcdef12345678';
test('dedup canonical posts merges comments and maintains links and saved notes',()=>{
 const data={acquisition:{posts:[{id:'old',url,platform:'xhs',campaignIds:['a'],comments:[{id:'c',text:'问题',author_id:'reader'}]},{id:postId,url:url+'?token=two',platform:'xhs',campaignIds:['b'],comments:[{id:'c',text:'问题',author_id:'reader'},{id:'d',text:'另一条'}]}],leads:[{postId:'old'}],history:[{postIds:['old',postId]}]},drafts:[{acquisitionPostId:'old'}],people:{'xhs:reader':{note:'保持'}}};
 deduplicateAcquisition(data);assert.equal(data.acquisition.posts.length,1);assert.deepEqual(data.acquisition.posts[0].campaignIds,['a','b']);assert.equal(data.acquisition.posts[0].comments.length,2);assert.equal(data.drafts[0].acquisitionPostId,postId);assert.equal(data.acquisition.leads[0].postId,postId);assert.equal(data.people['xhs:reader'].note,'保持');
});
test('person marks follow stable identity after nickname changes and reject unknown identities',async()=>{
 const post={id:postId,platform:'xhs',comments:[{id:'c',author:'旧名',author_id:'reader'}]},data={};const s={acquisition:{post:()=>post},store:{data,save:async()=>{}},changed(){}};
 await executePeople(s,'person_mark',{postId,commentId:'c',favorite:true,note:'有意向'});post.comments[0].author='新名';const row=await executePeople(s,'person_mark',{postId,commentId:'c',note:'跟进中'});assert.equal(row.favorite,true);assert.equal(Object.keys(data.people).length,1);post.comments[0].author_identity_conflict=true;await assert.rejects(()=>executePeople(s,'person_mark',{postId,commentId:'c',favorite:true}),/身份/);
});
test('batch reply totals count confirmed targets only, not unknown sends or other comments',()=>{
 const a={posts:[{id:postId,url,comments:[{id:'a'},{id:'b'}]}],history:[{id:'batch',kind:'search',postIds:[postId],newPostIds:[postId],commentRefs:[{postId,commentId:'a'}],startedAt:'2026-12-01T01:00:00Z'}]};finishRecord(a,{id:'batch',status:'completed'});assert.equal(a.history[0].comments,1);
 const drafts=[{status:'confirmed',acquisitionPostId:postId,commentId:'a'},{status:'unknown',acquisitionPostId:postId,commentId:'b'},{status:'confirmed',acquisitionPostId:'other',commentId:'a'}];assert.equal(historyView(a,drafts)[0].replies,1);
});
test('opening a profile updates only that platform author and preserves saved notes',async()=>{
 const post={id:postId,platform:'xhs',authorId:'reader',comments:[{author_id:'reader'},{author_id:'other'}]};
 const data={acquisition:{posts:[post],leads:[{platform:'xhs',authorId:'reader'}]},people:{'xhs:reader':{favorite:true,note:'回访'}}};
 const s={store:{data,save:async()=>{}},changed(){}},profile={platform:'xhs'};
 const visit=observeAuthorLink(s,profile,'https://www.xiaohongshu.com/user/profile/reader');
 const b={evaluate:async()=>({status:'verified',platform:'xhs',authorId:'reader',account:'shop.26'})};
 await visit(b,()=>false);assert.equal(post.authorHandle,undefined);
 await visit(b,()=>true);assert.equal(post.authorHandle,'shop.26');assert.equal(post.comments[0].red_id,'shop.26');assert.equal(post.comments[1].red_id,undefined);
 assert.equal(data.people['xhs:reader'].note,'回访');assert.equal(data.people['xhs:reader'].favorite,true);
 assert.equal(observeAuthorLink(s,profile,url),undefined);
});
function messagesFixture(platform='douyin'){const p={id:'p',platform,publicId:'self'},data={replyStyles:[{id:'natural',enabled:true}]};let view={owner:'self',supported:true,conversationId:'conv',peerId:'reader',messages:[{id:'native1',conversationId:'conv',peerId:'reader',senderId:'reader',text:'多少钱'}],conversations:[],editor:'#editor',send:'#send'};let clicks=0;
 const browser={dom:async(_p,a)=>{if(a.action==='click'){clicks++;view.messages.push({id:'sent1',senderId:'self',text:'价格还未确定。'});}},collectionPause:async()=>{},read:async()=>({url,accountId:'self'}),evaluate:async()=>structuredClone(view)};
 const s={browser,profile:()=>p,store:{data,save:async()=>{},log:async()=>{}},changed(){},clearGate(){},composeReply:async()=>({text:'价格还未确定。'})};const m=new Messages(s);m.inspect=async()=>structuredClone(view);return {m,p,data,setView:v=>view=v,get view(){return view;},get clicks(){return clicks;}};
}
test('private inbox baselines old messages, deduplicates new arrivals and ignores own messages',async()=>{
 const f=messagesFixture('xhs');assert.equal((await f.m.merge(f.p,f.view)).length,0);assert.equal(f.data.messages.items[0].baseline,true);
 f.view.messages.push({id:'native2',conversationId:'conv',peerId:'reader',senderId:'reader',text:'需要了解'},{id:'sent0',senderId:'self',text:'旧回复'});
 assert.equal((await f.m.merge(f.p,f.view)).length,1);assert.equal((await f.m.merge(f.p,f.view)).length,0);assert.equal(f.data.messages.items.length,2);
});
test('private reply verifies destination and new outgoing receipt and cannot send twice',async()=>{
 const f=messagesFixture();await f.m.merge(f.p,f.view);const item=f.data.messages.items[0];const sent=await f.m.send(item,'价格还未确定。');assert.equal(sent.status,'confirmed');assert.equal(f.clicks,1);await assert.rejects(()=>f.m.send(item,'价格还未确定。'),/已经回复/);assert.equal(f.clicks,1);
});
test('private reply blocks changed conversation before typing or sending',async()=>{const f=messagesFixture();await f.m.merge(f.p,f.view);f.view.peerId='other';await assert.rejects(()=>f.m.send(f.data.messages.items[0],'价格还未确定。'),/发生变化/);assert.equal(f.clicks,0);});
test('cancelling a reserved private reply before clicking releases it and a later manual reply can proceed',async()=>{
 const f=messagesFixture();await f.m.merge(f.p,f.view);const item=f.data.messages.items[0];let checks=0;
 const stopped=await f.m.send(item,'价格还未确定。',()=>++checks===1);
 assert.equal(stopped.status,'cancelled');assert.equal(f.clicks,0);assert.equal(f.data.replyLimits.attempts.length,0);
 assert.equal((await f.m.send(item,'价格还未确定。')).status,'confirmed');assert.equal(f.clicks,1);assert.equal(f.data.replyLimits.attempts.length,1);
});
test('like action never toggles existing likes and unknown receipt blocks retry',async()=>{
 const url='https://www.douyin.com/video/7000001',postId='douyin:7000001',p={id:'p',platform:'douyin',publicId:'owner'},post={id:postId,url,platform:'douyin'},data={};let clicks=0,state=false;
 const browser={open:async()=>{},read:async()=>({url,accountId:'owner'}),evaluate:async()=>({active:state,selector:'#like'}),dom:async()=>{clicks++;},collectionPause:async()=>{}};
 const s={profile:()=>p,acquisition:{post:()=>post},store:{data,save:async()=>{}},clearGate(){},backgroundReplies:{browser},changed(){}};
 const args={profileId:'p',postId,confirm:true};assert.equal((await executeSocialAction(s,'social_like',args)).status,'unknown');await executeSocialAction(s,'social_like',args);assert.equal(clicks,1);
 data.socialActions=[];state=true;assert.equal((await executeSocialAction(s,'social_like',args)).status,'confirmed');assert.equal(clicks,1);
});
