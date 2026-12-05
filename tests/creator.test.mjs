import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import {analyzeNotes,parseCount,normalizeCopy} from '../src/creator-content.mjs';
import defaults from '../config/config.json' with {type:'json'};

const noteId='aaaaaaaaaaaaaaaaaaaaaaaa',secondId='bbbbbbbbbbbbbbbbbbbbbbbb';
const packet=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const formattedAt=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,16).replace('T',' ');
async function setup(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'luz-creator-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=await Store.open(dir);store.data.profiles=[{id:'x',name:'甲',platform:'xhs'},{id:'y',name:'乙',platform:'xhs'}];
  const rows=[{id:noteId,title:'旧笔记',published:'2026-01-01 10:30'}];
  const driver={owner:'owner-a',submissions:0,async identity(){return {key:this.owner,name:'作者'};},async inventory(){return {notes:rows.map(r=>({...r})),complete:true,total:rows.length};},
    async detail(){return {metrics:{reads:20,likes:0,comments:1,favorites:null},measuredAt:new Date().toISOString()};},
    async prepare(){},async submit(_p,_o,d){this.submissions++;rows.push({id:secondId,title:d.title,published:formattedAt()});return {success:true};},async cover(){return packet;}};
  const service=new RpaService(store,{},defaults,{creatorDriver:driver});const c=service.creator;
  Object.defineProperty(service,'ai',{value:{complete:async()=>({message:{content:JSON.stringify({title:'新笔记',body:'记录做法。',tags:['话题'],lines:['做法']})},model:'test'})}});
  const args={profileId:'x',topic:'选题',requestId:'topic-1'};
  return {service,c,store,driver,rows,dir,generate:()=>service.call('creator_generate',args)};
}
test('creator metrics preserve missing values, zero, ties and comparable denominators',()=>{
  assert.equal(parseCount('—'),null);assert.equal(parseCount('0'),0);assert.equal(parseCount('1.2万'),12000);
  const a=analyzeNotes([{id:'a',title:'甲',metrics:{reads:10,likes:1,comments:0,favorites:1}},{id:'b',title:'乙',metrics:{reads:10,likes:2,comments:null,favorites:0}}]);
  assert.equal(a.interactionRate,20);assert.equal(a.coverage.comments,1);assert.equal(a.totals.comments,0);assert.equal(a.leaders.reads.length,2);assert.equal(analyzeNotes([]).totals.likes,null);
});
test('小红书文案与图片可存为草稿，排期不会发起上传或提交',async t=>{
  const x=await setup(t),lib=x.service.library;
  const image=await lib.image(packet,'配图.png');
  assert.equal((await lib.image(packet,'相同图片.png')).id,image.id);
  const copy=await x.service.call('resource_save',{kind:'copy',title:'门店预约',body:'当日可线上预约。',tags:'预约',images:JSON.stringify([image.id])});
  const args={profileId:'x',resourceId:copy.id,requestId:'local-resource'};
  const draft=await x.service.call('resource_plan',args);
  assert.equal(draft.status,'draft');assert.equal((await x.service.call('resource_plan',args)).id,draft.id);
  await assert.rejects(x.service.call('resource_plan',{...args,requestId:'scheduled-resource',at:new Date(Date.now()+60000).toISOString()}),{code:'platform_read_only'});
  await x.service.call('resource_remove',{resourceId:image.id});await x.service.call('resource_remove',{resourceId:copy.id});
  assert.ok((await x.c.media.file(x.service.profile('x'),draft.media[0].id)).size>0);
  await x.c.tick();assert.equal(x.driver.submissions,0);assert.equal(draft.status,'draft');
});
test('重复生成沿用同一草稿，并行发布请求均在上传之前停止',async t=>{
  const x=await setup(t);const [d,repeat]=await Promise.all([x.generate(),x.generate()]);assert.equal(d.id,repeat.id);
  const args={profileId:'x',draftId:d.id,confirm:true};let uploads=0;
  x.driver.prepare=async()=>{uploads++;};
  await Promise.all(Array.from({length:10},()=>assert.rejects(x.service.call('creator_publish',args),{code:'platform_read_only'})));
  assert.equal(x.driver.submissions,0);assert.equal(uploads,0);assert.equal((await Store.open(x.dir)).data.creator.drafts[0].status,'draft');
});
test('历史提交在重启后只读回查，排除同名旧笔记与不唯一回执',async t=>{
  const x=await setup(t),d=await x.generate();x.rows[0].title=d.title;
  d.status='sending';d.attempt={at:new Date().toISOString(),beforeIds:[noteId]};await x.store.save();
  const reopened=await Store.open(x.dir);
  assert.equal(reopened.data.creator.drafts[0].status,'unknown');
  const service=new RpaService(reopened,{},defaults,{creatorDriver:x.driver});
  const args={profileId:'x',draftId:d.id};
  const first=await service.call('creator_reconcile',args);assert.equal(first.status,'unknown');
  x.rows.push({id:secondId,title:d.title,published:formattedAt()},{id:'cccccccccccccccccccccccc',title:d.title,published:formattedAt()});
  assert.equal((await service.call('creator_reconcile',args)).status,'unknown');
  x.rows.pop();
  const checked=await service.call('creator_reconcile',args);assert.equal(checked.noteId,secondId);assert.equal(checked.status,'published');
  await assert.rejects(service.call('creator_publish',{...args,confirm:true}),{code:'platform_read_only'});assert.equal(x.driver.submissions,0);
});
test('本地草稿与图片依然绑定原账号，账号变动后的只读同步也验证身份',async t=>{
  const x=await setup(t),d=await x.generate();
  const args={profileId:'y',draftId:d.id,title:d.title,body:'仅属原账号',tags:d.tags.join(' ')};
  await assert.rejects(x.service.call('creator_edit',args),{code:'creator_draft'});
  await assert.rejects(x.c.media.file(x.service.profile('y'),d.media[0].id));
  assert.throws(()=>normalizeCopy({title:'标题',body:'正文',tags:['a b']}));
  x.driver.owner='other';
  await assert.rejects(x.service.call('creator_sync',{profileId:'x'}),{code:'creator_account_changed'});
  assert.equal(x.driver.submissions,0);
});
test('empty and partial inventory preserve old records, label availability and rotate measurements',async t=>{
  const x=await setup(t);await x.service.call('creator_sync',{profileId:'x'});const a=x.c.data.accounts.x;
  x.driver.inventory=async()=>({notes:[],total:1,complete:false});await x.service.call('creator_sync',{profileId:'x'});assert.equal(a.notes[0].listed,true);assert.equal(a.coverage.complete,false);
  x.driver.inventory=async()=>({notes:[],total:0,complete:true});await x.service.call('creator_sync',{profileId:'x'});assert.equal(a.notes[0].listed,false);assert.equal(a.analysis.total,0);
});
test('旧排期到点或重启保留草稿，开启只读同步仍可获取运营数据',async t=>{
  const x=await setup(t),d=await x.generate();
  const at=new Date(Date.now()-60000).toISOString();d.status='scheduled';d.scheduleAt=at;
  const account=x.c.data.accounts.x;account.plans=[{id:'old',topic:'排期',at,status:'queued'}];account.settings.reply=true;
  await x.store.save();
  const reopened=await Store.open(x.dir),service=new RpaService(reopened,{},defaults,{creatorDriver:x.driver});
  await Promise.all([service.creator.tick(),service.creator.tick()]);
  const restored=service.creator.data.drafts[0];
  assert.equal(restored.status,'draft');assert.equal(restored.pausedScheduleAt,at);assert.equal(service.creator.data.accounts.x.plans[0].status,'paused');
  assert.equal(service.creator.data.accounts.x.settings.reply,false);
  await service.call('creator_edit',{profileId:'x',draftId:d.id,title:d.title,body:'排期取消后仍可修订。',tags:d.tags.join(' ')});
  const settings=await service.call('creator_settings',{profileId:'x',sync:true,reply:false,minutes:5});
  assert.ok(settings.sync);assert.equal(settings.reply,false);
  const result=await service.call('creator_cycle',{profileId:'x'});assert.equal(result.responses,0);assert.equal(x.driver.submissions,0);
});
test('新选题排期、私密自评与本人回复均在访问平台前拒绝',async t=>{
  const x=await setup(t);let identityReads=0;x.driver.identity=async()=>{identityReads++;throw Error('不应访问平台');};
  for(const [tool,args] of [
    ['creator_plan',{topic:'流程沟通',at:new Date(Date.now()+60000).toISOString(),requestId:'topic-plan'}],
    ['creator_self_check',{confirm:true}],['creator_reply',{noteId,commentId:'c',confirm:true}],
    ['creator_settings',{sync:true,reply:true,minutes:5}]
  ])await assert.rejects(x.service.call(tool,{profileId:'x',...args}),{code:'platform_read_only'},tool);
  assert.equal(identityReads,0);assert.equal(x.c.data.drafts.length,0);assert.equal(x.driver.submissions,0);
});
test('本人评论只读保留真实历史回复并区分尚未回复的读者',async t=>{
  const x=await setup(t);await x.service.call('creator_sync',{profileId:'x'});
  const url='https://www.xiaohongshu.com/explore/'+noteId;
  const row=(id,author_id,parent_id=null)=>({id,native_id:id,author_id,author:author_id,text:id,parent_id,replySelector:'[reply]'});
  x.service.browser.ownedComments=async()=>({url,accountId:'self',authorId:'self',comments:[row('reader','reader'),row('already','other'),row('prior','self','already'),row('mine','self')]});
  const result=await x.service.call('creator_comments',{profileId:'x',noteId});
  assert.equal(result.loaded,4);assert.deepEqual(result.items.map(c=>[c.id,c.status]),[['reader','pending'],['already','confirmed']]);
  assert.equal(x.store.data.drafts.length,0);assert.equal(x.driver.submissions,0);
  x.service.browser.ownedComments=async()=>({accountId:'self',authorId:'someone-else'});
  await assert.rejects(x.service.call('creator_comments',{profileId:'x',noteId}),{code:'creator_public_owner'});
});
