import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAccountProfile,syncProfile} from '../src/account-profile.mjs';
import {matchComment,locateComment} from '../src/comment-location.mjs';
test('account profile uses verified platform names and preserves unavailable metrics',()=>{
 assert.deepEqual(normalizeAccountProfile('douyin',{user:{sec_uid:'owner',nickname:'真实昵称',signature:'介绍',follower_count:123,aweme_count:8,unique_id:'public'}}),{publicId:'owner',nickname:'真实昵称',bio:'介绍',publicHandle:'public',followers:123,following:null,works:8,avatarURL:''});
 const x=normalizeAccountProfile('xhs',{basic_info:{user_id:'owner',nickname:'小红书昵称',desc:'简介'},interactions:[{type:'fans',count:'1.2万'}]});assert.equal(x.followers,12000);assert.equal(x.works,null);
 assert.throws(()=>normalizeAccountProfile('xhs',{nickname:'页面建议账号'}),/核实/);
});
test('changing platform identity cannot overwrite an existing profile',async()=>{
 const profile={platform:'douyin',id:'p',nickname:'之前昵称',publicId:'old'};
 await assert.rejects(syncProfile({browser:{resolveAccount:async()=> 'new'},collector:{request:async()=>({user:{sec_uid:'new',nickname:'别的账号'}})}},profile),/切换/);assert.equal(profile.nickname,'之前昵称');
});

test('XHS authenticated self response without an internal ID keeps public handle and actual metrics',async()=>{
 const payload={result:{success:true,code:0},posted:9,basic_info:{nickname:'本人昵称',red_id:'0012300'},interactions:[{type:'fans',count:'1.2万'},{type:'follows',count:'35'}]};
 const p={id:'p',platform:'xhs'};let saved=0;
 const service={collector:{request:async()=>payload},browser:{},store:{save:async()=>{saved++;}},changed:()=>{}};
 const result=await syncProfile(service,p);
 assert.equal(result.publicId,null);assert.equal(result.publicHandle,'0012300');assert.equal(result.nickname,'本人昵称');assert.equal(result.followers,12000);assert.equal(result.following,35);assert.equal(result.works,9);assert.equal(saved,1);
 payload.basic_info.red_id='different-owner';await assert.rejects(syncProfile(service,p),/账号/);assert.equal(p.publicHandle,'0012300');assert.equal(saved,1);
 assert.throws(()=>normalizeAccountProfile('xhs',{basic_info:{nickname:'旁人',red_id:'handle'}}),/核实/);
});
test('comment matching refuses duplicate text and conflicting native identities',()=>{
 const target={id:'comment-42',rawCommentId:'42',author:'a',text:'hi'};
 assert.equal(matchComment([{id:'other',native_id:'42',selector:'#one'}],target).selector,'#one');
 assert.equal(matchComment([{id:'3',native_id:'3',author:'a',text:'hi'}],target),null);
 assert.equal(matchComment([{author:'a',text:'hi'},{author:'a',text:'hi'}],{author:'a',text:'hi'}),null);
});
test('locating a comment highlights the verified row and never invokes a reply action',async()=>{
 const target={id:'42',author:'用户',text:'评论'},url='https://www.douyin.com/video/123456789';const p={id:'p',platform:'douyin'};let highlights=0;
 const page={url,comments:[{...target,selector:'#comment-42'}]};
 const service={profile:()=>p,store:{data:{acquisition:{posts:[{id:'post',platform:'douyin',url,comments:[target]}]}}},browser:{open:async()=>page,comments:async()=>page,evaluate:async(_p,_f,arg)=>{assert.equal(arg,'#comment-42');highlights++;return true;}},clearGate:page=>{if(page.gate)throw Error('gate');},snapshot:async()=>{}};
 assert.equal((await locateComment(service,{profileId:'p',postId:'post',commentId:'42'})).status,'located');assert.equal(highlights,1);
 service.browser.open=async()=>({...page,gate:'login'});await assert.rejects(locateComment(service,{profileId:'p',postId:'post',commentId:'42'}),/gate/);
 service.browser.open=async()=>({...page,url:'https://www.douyin.com/video/987654321'});await assert.rejects(locateComment(service,{profileId:'p',postId:'post',commentId:'42'}),/跳转/);
});
