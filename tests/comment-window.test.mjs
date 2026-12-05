import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {chromium} from 'playwright';
import {collectComments,CommentObservations,resolveCommentObservations} from '../src/collection.mjs';
import {inspectSocial,inspectCollectionControls} from '../src/social-dom.mjs';

let browser;
before(async()=>{const installed=await access(chromium.executablePath()).then(()=>true,()=>false);browser=await chromium.launch({channel:installed?'chromium':'msedge'});});
after(async()=>{await browser?.close();});
const config={maxCollectedComments:3000,collectionMaxRounds:100,collectionStallRounds:2,collectionTimeoutMs:20000};
const profile={platform:'xhs',id:'reader'},id='abcdef012345678900000001',url='https://www.xiaohongshu.com/explore/'+id;
const sample=comments=>({url,capturedAt:new Date().toISOString(),comments});
test('存在未决评论时，不相关的原生编号新页无需遍历整篇旧评论',()=>{
 let scans=0;
 class AuditedRows extends Map{
  values(){scans++;return super.values();}
 }
 const postId='xhs:'+id,old={id:'dom:legacy',postId,author_id:'alice',text:'多少钱',parent_id:'p1'};
 const stored=new AuditedRows([[old.id,old],['r1',{id:'r1',postId,text:'已经保存'}]]);
 const observations=new CommentObservations(stored,postId);
 const before=scans,row={id:'r2',postId,text:'新页',author_id:'bob'};
 assert.deepEqual(observations.resolve([row]),{rows:[row],uncertain:false});
 assert.equal(scans,before);
 const native={...old,id:'r3',native_id:'r3'};
 const [linked]=observations.resolve([native]).rows;
 assert.equal(linked.id,old.id);
 observations.remember(linked);
 const after=scans;
 assert.equal(observations.resolve([native]).rows[0].id,old.id);
 assert.equal(scans,after);
});
test('补齐平台编号时保留旧引用，有多个可能的对应回复则不猜测',()=>{
 const old={id:'dom:legacy',postId:'xhs:'+id,author_id:'reader-1',text:'多少钱',parent_id:'p1'};
 const stored=new Map([[old.id,old]]);
 const unique={...old,id:'native-1',native_id:'native-1'};
 const read=rows=>resolveCommentObservations(stored,rows,old.postId);
 assert.equal(read([unique]).rows[0].id,old.id);
 assert.equal(read([unique]).rows[0].native_id,unique.native_id);
 const ambiguous=read([unique,{...unique,id:'native-2',native_id:'native-2'}]);
 assert.equal(ambiguous.uncertain,true);
 assert.deepEqual(ambiguous.rows.map(r=>r.id),['native-1','native-2']);
 const twoProvisional=read([old,{...old}]);
 assert.equal(twoProvisional.uncertain,true);
 assert.deepEqual(twoProvisional.rows,[]);
});
test('小红书保留正文结构变化与有编号的图片评论，跳过头像和空回复占位',async t=>{
 const page=await browser.newPage({serviceWorkers:'block'});t.after(()=>page.close());
 await page.setContent(`<main id="noteContainer"><section class="comments-container">
  <div class="comment-item" data-comment-id="body"><div class="content"><span class="note-text"></span><span>原帖评论正文</span></div></div>
  <div class="comment-item" data-comment-id="image"><div class="content"><span class="note-text"></span><img src="data:," width="80" height="80"></div></div>
  <div class="comment-item" data-comment-id="avatar"><div class="author-wrapper"><img src="data:," width="80" height="80"></div><div class="content"><span class="note-text"></span></div></div>
  <div class="comment-item" data-comment-id="prefix"><div class="content">回复 作者：</div></div>
  <div class="comment-item"><div class="content"><img src="data:," width="80" height="80"></div></div>
 </section></main>`);
 const {comments}=await page.evaluate(inspectSocial,{platform:'xhs'});
 assert.deepEqual(comments.map(row=>[row.id,row.text,row.attachmentOnly===true]),[
  ['body','原帖评论正文',false],['image','[图片评论]',true]
 ]);
});
test('抖音详情与推荐共用滚动容器时，读到评论末尾即停止移动',async t=>{
 const page=await browser.newPage({serviceWorkers:'block'});t.after(()=>page.close());
 const url='https://www.douyin.com/video/7612345678901234567';
 const rows='<div data-e2e="comment-item" style="height:50px">真实评论</div>'.repeat(5);
 await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<style>*{margin:0}#shared{height:200px;overflow:auto}</style><div id="shared"><main data-e2e="video-detail"><section data-e2e="comment-list">'+rows+'<p>没有更多评论了</p></section></main><aside style="height:2500px">推荐作品</aside></div>'}));
 await page.goto(url);
 const control=action=>page.evaluate(inspectCollectionControls,{platform:'douyin',expectedURL:url,action});
 const cap=await page.evaluate(()=>document.querySelector('section').offsetHeight-document.querySelector('#shared').clientHeight);
 await control('scroll');assert.equal(await page.locator('#shared').evaluate(n=>n.scrollTop),cap);
 assert.equal((await control('inspect')).end,true);
 const next=await control('scroll');assert.equal(next.before,next.after);
});
test('暂时显示零评论后同一评论区出现内容，不提交旧的零值',async()=>{
 let ready=false;const row={id:'late',text:'请问怎样预订'};
 const read=async()=>sample(ready?[row]:[]);
 const b={comments:read,read,preferLatest:async()=>({}),collectionControls:async()=>({visible:true,empty:!ready,end:ready}),
  collectionPause:async()=>{ready=true;},scroll:async()=>{throw Error('待确认空状态不应滚动');}};
 const r=await collectComments({browser:b,profile,postId:'xhs:'+id,config,limit:1});
 assert.deepEqual(r.observedIds,['late']);assert.equal(r.reason,'limit');
});
test('新评论刚读回时检查控件中断，调用方仍取得已核实的数据',async()=>{
 const pages=[],read=async()=>sample([{id:'saved',text:'已核实的内容'}]);
 const b={comments:read,read,preferLatest:async()=>({}),collectionControls:async()=>{throw Object.assign(Error('读取控件中断'),{code:'browser_timeout'});}};
 await assert.rejects(collectComments({browser:b,profile,postId:'xhs:'+id,config,onProgress:async p=>pages.push(p)}),{code:'browser_timeout'});
 assert.deepEqual(pages.map(p=>p.observedIds),[['saved']]);
});
test('达到读取数量时只保存一次终态及相应的评论',async()=>{
 const reasons=[],read=async()=>sample([{id:'same',text:'评论'},{id:'same',text:'评论'}]);
 const r=await collectComments({browser:{comments:read,preferLatest:async()=>({})},profile,postId:'xhs:'+id,config,limit:1,onProgress:async p=>reasons.push(p.coverage.reason)});
 assert.deepEqual(r.observedIds,['same']);assert.deepEqual(reasons,['limit']);
});
test('仍有待展开回复时也把已保存的连续编号交给浏览器核对',async()=>{
 const rows=[{id:'r1',native_id:'r1',text:'甲'},{id:'r2',native_id:'r2',text:'乙'}],documentTime=123;
 const first={...sample(rows),commentDocumentTime:documentTime,commentWindow:{start:0,count:2}};
 const b={comments:async()=>first,preferLatest:async()=>({}),collectionControls:async()=>({visible:true,canScrollForward:true,pendingReplies:1}),
  scroll:async(_profile,_steps,_callback,options)=>{
   assert.deepEqual(options.ack,{start:0,documentTime,ids:['r1','r2']});
   return sample([...rows,{id:'r3',text:'丙'}]);
  }};
 const result=await collectComments({browser:b,profile,postId:'xhs:'+id,config,limit:3});
 assert.deepEqual(result.observedIds,['r1','r2','r3']);
});
for(const platform of ['xhs','douyin']){
 test(platform+'主评论正文还没出现时不借用子回复或操作按钮，元数据只取本行',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  const red=platform==='xhs',row=red?'class="comment-item"':'data-e2e="comment-item"',body=red?'class="note-text"':'data-e2e="comment-text"';
  await page.setContent('<main><div '+row+' data-comment-id="parent"><button>回复</button><div '+row+' data-comment-id="child"><span '+body+'>怎么预约？</span><time datetime="2026-01-02">昨天</time><div class="ip-location">上海</div></div></div></main>');
  const read=async()=>(await page.evaluate(inspectSocial,{platform})).comments;
  assert.deepEqual((await read()).map(r=>[r.id,r.text]),[['child','怎么预约？']]);
  await page.locator('[data-comment-id=parent]').evaluate((p,attr)=>p.insertAdjacentHTML('afterbegin','<span '+attr+'>谢谢分享</span>'),body);
  const [p,c]=await read();assert.equal(p.text,'谢谢分享');assert.equal(p.time,null);assert.equal(p.publishedAt,null);assert.equal(p.ipLocation,'');
  assert.equal(c.parent_id,'parent');assert.equal(c.publishedAt,'2026-01-02');
  await page.setContent('<main><div class="comments-container"><div class="reply-container"><p>没有更多评论了</p></div></div></main>');
  assert.equal((await page.evaluate(inspectCollectionControls,{platform,action:'inspect'})).end,false,'单个回复串结束不能代表整个评论区结束');
 });
 test(platform+'长评论列表保留旧行时，单次读回有界、滚动能读到末条，页外末尾提示不能提前结束',async t=>{
  const page=await browser.newPage({serviceWorkers:'block'});t.after(()=>page.close());
  const red=platform==='xhs',id=red?'abcdef012345678900000001':'7612345678901234567',postId=platform+':'+id;
  const url=red?'https://www.xiaohongshu.com/explore/'+id:'https://www.douyin.com/video/'+id;
  const rows=Array.from({length:336},(_,i)=>'<div '+(red?'class="comment-item"':'data-e2e="comment-item"')+' data-comment-id="c'+i+'"><span '+(red?'class="note-text"':'data-e2e="comment-text"')+'>第 '+i+' 条</span></div>').join('');
  const html='<style>*{margin:0}#list{height:200px;overflow-y:auto}#list>div{height:20px}</style><main '+(red?'id="noteContainer"':'data-e2e="video-detail"')+'><div id="list" '+(red?'class="comments-container"':'data-e2e="comment-list"')+'>'+rows+'<p>没有更多评论了</p></div></main>';
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));await page.goto(url);
  const read=async()=>({url,...await page.evaluate(inspectSocial,{platform,limit:300}),capturedAt:new Date().toISOString()});
  const controls=(action,ack)=>page.evaluate(inspectCollectionControls,{platform,expectedURL:url,expectedDocumentTime:ack?.documentTime,action,ack});
  const initial=await read();assert.equal(initial.comments.length,300);
  assert.equal((await controls('inspect')).end,false,'末尾提示尚在列表视口外');
  const ack={start:initial.commentWindow.start,documentTime:initial.commentDocumentTime,ids:initial.comments.map(c=>c.id)};
  await page.locator('[data-comment-id="c77"]').evaluate(n=>n.dataset.commentId='replacement');
  const changed=await controls('scroll',ack);assert.ok(changed.after-changed.before>0&&changed.after-changed.before<200,'编号变化后应改为滚动一屏');
  await page.locator('[data-comment-id="replacement"]').evaluate(n=>n.dataset.commentId='c77');
  await page.locator('[data-comment-id="c77"]').evaluate(n=>n.insertAdjacentHTML('afterend','<button class=expand>展开2条回复</button>'));
  await page.locator('#list').evaluate(n=>n.scrollTop=0);
  const pending=await controls('scroll',ack);assert.ok(pending.after-pending.before>0&&pending.after-pending.before<200,'已核对区间内还有回复时不得跳页');
  await page.locator('#list').evaluate(n=>{n.append(n.querySelector('button.expand'));n.scrollTop=0;});
  const later=await controls('scroll',ack);
  assert.ok(later.after-later.before>5000,'只有区间外还待展开的回复时，应跳过已保存的连续行');
  assert.ok(await page.locator('button.expand').evaluate(n=>n.getBoundingClientRect().top>document.querySelector('#list').getBoundingClientRect().top),'区间外的回复不得被跨过');
  await page.locator('button.expand').evaluate(n=>n.remove());
  await page.locator('#list').evaluate(n=>n.scrollTop=n.scrollHeight);
  const tail=await read();assert.ok(tail.comments.length<=300);assert.equal(tail.comments.at(-1).id,'c335');
  assert.equal((await controls('inspect')).end,true);
  await page.locator('#list').evaluate(n=>n.scrollTop=0);
  let maxBatch=0;
  const result=await collectComments({profile:{id:'reader',platform},postId,config,limit:Infinity,browser:{
   comments:read,read,preferLatest:async()=>({}),collectionPause:async()=>{},collectionControls:(_p,action)=>controls(action),
   scroll:async(_p,_steps,_cb,{ack})=>{const movement=await controls('scroll',ack);return {...await read(),browse:{observations:[movement]}};}
  },onProgress:async({snapshot})=>{maxBatch=Math.max(maxBatch,snapshot?.comments.length||0);}});
  assert.equal(result.reason,'end_observed');assert.equal(result.observedIds.length,336);assert.equal(result.comments.length,336);
  assert.equal(maxBatch,300);assert.ok(result.rounds<=5,'已保存连续行应减少滚动轮数，实际 '+result.rounds);
  t.diagnostic(platform+' rounds='+result.rounds+' unique='+result.observedIds.length+' batchMax='+maxBatch);
 });
}
