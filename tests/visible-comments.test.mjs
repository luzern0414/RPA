import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {chromium} from 'playwright';
import {collectComments} from '../src/collection.mjs';
import {inspectCollectionControls,inspectSocial} from '../src/social-dom.mjs';
import {MediaCrawler} from '../src/mediacrawler.mjs';
import {Acquisition} from '../src/acquisition.mjs';

const profile={id:'reader',platform:'xhs'};
const postId='xhs:1234567890abcdef12345678',url='https://www.xiaohongshu.com/explore/'+postId.split(':')[1];
const config={maxCollectedComments:100,collectionMaxRounds:4,collectionStallRounds:2,collectionTimeoutMs:10000,taskTimeoutMs:10000};

test('visible post controls open a unique comment entry and distinguish the empty state from text in a comment',async t=>{
 const chrom=await chromium.launch({channel:await access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 t.after(()=>chrom.close());
 const page=await chrom.newPage();
 await page.route('**/*',r=>r.abort());
 await page.setContent(`<aside><button onclick="document.body.dataset.other='clicked'">查看评论</button></aside>
   <main id="noteContainer"><div class="note-content"><button class="expand" onclick="document.body.dataset.body='clicked'">展开全文</button></div>
   <button aria-controls="list" onclick="document.querySelector('#list').hidden=false; document.body.dataset.open='yes'">查看评论</button>
   <button aria-label="发表评论" onclick="document.body.dataset.write='clicked'">发表评论</button>
   <section class="comments-container" id="list" hidden><div class="comment-item" data-comment-id="one"><span class="content">没有更多评论</span></div></section></main>`);
 const control=action=>page.evaluate(inspectCollectionControls,{platform:'xhs',action,expectedURL:page.url()});
 assert.equal((await control('open')).opened,true);
 assert.deepEqual(await page.locator('body').evaluate(n=>({...n.dataset})),{open:'yes'});
 assert.equal((await control('open')).opened,false);
 assert.deepEqual((await page.evaluate(inspectSocial,{platform:'xhs'})).comments.map(c=>c.id),['one']);
 assert.equal((await control('inspect')).end,false);
 await page.locator('aside').evaluate(n=>n.insertAdjacentHTML('beforeend','<section class="comments-container"><div class="comment-item" id="outside">其它作品评论</div></section>'));
 assert.deepEqual((await page.evaluate(inspectSocial,{platform:'xhs'})).comments.map(c=>c.id),['one']);
 await page.locator('#list').evaluate(n=>n.innerHTML='<p role="status">还没有评论，快来抢沙发吧</p>');
 assert.equal((await control('inspect')).empty,true);
 await page.locator('#list').evaluate(n=>n.setAttribute('aria-busy','true'));
 assert.equal((await control('inspect')).loading,true);
 await page.locator('#list').evaluate(n=>{n.removeAttribute('aria-busy');n.innerHTML='<p role="status">评论加载中…</p>';});
 assert.equal((await control('inspect')).loading,true);
 await page.setContent('<main data-e2e="video-detail"><button>查看评论</button><button>查看评论</button><button>发送评论</button></main>');
 assert.equal((await page.evaluate(inspectCollectionControls,{platform:'douyin',action:'open'})).opened,false);
});

test('comment pagination scrolls the nested visible list on the verified work before the outer page',async t=>{
 const chrom=await chromium.launch({channel:await access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 t.after(()=>chrom.close());
 const page=await chrom.newPage();
 await page.route('**/*',r=>r.abort());
 await page.setContent(`<aside hidden><section class="comments-container">其他作品</section></aside>
   <main id="noteContainer" style="height:1400px"><section class="comments-container">
   <div class="comments-list" id="active-list" style="height:240px;overflow-y:auto">
   <div class="comment-item" style="height:1000px">当前作品的评论</div></div></section></main>`);
 const scroll=expectedURL=>page.evaluate(inspectCollectionControls,{platform:'xhs',action:'scroll',expectedURL});
 assert.equal((await scroll(url)).changed,true);
 const positions=()=>page.locator('#active-list').evaluate(n=>[n.scrollTop,document.scrollingElement.scrollTop]);
 assert.deepEqual(await positions(),[0,0]);
 assert.equal((await scroll(page.url())).visible,true);
 const [comments,documentScroll]=await positions();
 assert.ok(comments>0);
 assert.equal(documentScroll,0);
});

test('失效的评论展开控件不挡住后续可读回复',async t=>{
 const chrom=await chromium.launch({channel:await access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 t.after(()=>chrom.close());const page=await chrom.newPage();
 await page.setContent('<main id="noteContainer"><section class="comments-container">'+
  '<div class="comment-item"><button disabled>展开全文</button></div>'+
  '<button aria-disabled="true" onclick="document.body.dataset.wrong=1">展开3条回复</button>'+
  '<button onclick="document.body.dataset.expanded=1">展开2条回复</button></section></main>');
 const state=await page.evaluate(inspectCollectionControls,{platform:'xhs',action:'expand',expectedURL:page.url()});
 assert.equal(state.expanded,true);
 assert.deepEqual(await page.locator('body').evaluate(n=>({...n.dataset})),{expanded:'1'});
});

test('抖音原帖在详情外层滚动时，推进包含该评论区的容器，并读到追加行',async t=>{
 const chrom=await chromium.launch({channel:await access(chromium.executablePath()).then(()=>'chromium',()=>'msedge')});
 t.after(()=>chrom.close());const page=await chrom.newPage();
 const target='https://www.douyin.com/video/7594828416658967861';
 await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<style>.pane{height:240px;overflow:auto}.item{height:135px}</style>
   <aside class="pane"><div style="height:900px">侧栏</div></aside>
   <div class="pane" id="work"><div><main data-e2e="video-detail"><div data-e2e="comment-list">
   <div data-e2e="comment-item" class="item">1</div><div data-e2e="comment-item" class="item">2</div></div></main></div></div>
   <script>work.onscroll=()=>{work.onscroll=null;work.querySelector('main div').insertAdjacentHTML('beforeend','<div data-e2e="comment-item" class="item">3</div>')}</script>`}));
 await page.goto(target);const scroll=url=>page.evaluate(inspectCollectionControls,{platform:'douyin',action:'scroll',expectedURL:url});
 await page.locator('[data-e2e="comment-list"]').evaluate(n=>n.setAttribute('aria-busy','true'));
 const before=await page.evaluate(inspectCollectionControls,{platform:'douyin',action:'inspect',expectedURL:target});
 assert.equal(before.loading,true);assert.equal(before.canScrollForward,true);
 assert.equal((await scroll(target+'?other')).changed,true);
 assert.ok((await scroll(target)).after>0);
 await page.waitForFunction(()=>document.querySelectorAll('[data-e2e="comment-item"]').length===3);
 assert.deepEqual(await page.evaluate(()=>[document.scrollingElement.scrollTop,document.querySelector('aside').scrollTop]),[0,0]);
 await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div data-e2e="video-detail">另一作品</div>'));
 assert.equal((await scroll(target)).ambiguous,true);
});

test('评论已出现且下方可滚动时，持续显示的加载提示不应一直阻止翻页',async()=>{
 let scrolled=false,pauses=0;
 const next=()=>({url,comments:[{id:'one',text:'第一条'},...(scrolled?[{id:'two',text:'第二条'}]:[])]});
 const browser={comments:async()=>next(),read:async()=>next(),preferLatest:async()=>({}),
  collectionControls:async()=>({visible:true,loading:true,canScrollForward:!scrolled}),
  collectionPause:async()=>{pauses++;},scroll:async()=>{scrolled=true;return next();}};
 const result=await collectComments({browser,profile,postId,config:{...config,collectionMaxRounds:14,collectionStallRounds:6},limit:2});
 assert.equal(result.reason,'limit');assert.deepEqual(result.observedIds,['one','two']);assert.ok(pauses<=3);
});

test('an unpopulated end marker is partial, explicit zero is empty, and only persisted valid records count',async()=>{
 const snapshot={url,comments:[],coverage:{displayed_total:3}};
 let controls={visible:true,end:true};
 const browser={comments:async()=>snapshot,read:async()=>snapshot,preferLatest:async()=>({}),collectionControls:async()=>controls,scroll:async()=>{},collectionPause:async()=>{}};
 const fetch=()=>collectComments({browser,profile,postId,config,limit:1});
 assert.equal((await fetch()).reason,'comments_unconfirmed');
 controls={visible:true,end:true,empty:true,loading:false};snapshot.coverage.displayed_total=0;
 assert.equal((await fetch()).reason,'empty_observed');
 for(const state of [{visible:false,empty:true},{visible:true,empty:true,loading:true}]){
  controls=state;const result=await collectComments({browser,profile,postId,config:{...config,collectionMaxRounds:12},limit:1});assert.ok(['panel_unavailable','comments_unconfirmed'].includes(result.reason),result.reason);
 }
 controls={visible:true};snapshot.comments=[{id:'no-text'},{id:'wrong',text:'别篇',postId:'xhs:other'},{id:'real',text:'请问营业时间'}];
 const fetched=await fetch();
 assert.deepEqual(fetched.observedIds,['real']);assert.deepEqual(fetched.comments.map(r=>r.id),['real']);
});

test('an ambiguous empty pagination response does not certify the end of comments',async()=>{
 const engine=new MediaCrawler({collectionPause:async()=>{}});
 const input={profile,post:{id:postId,url,comments:[]},config,limit:10,onProgress:async()=>{}};
 for(const invalid of [{comments:[]},{comments:[{id:'missing-text',content:''}],has_more:false}]){
  engine.request=async()=>invalid;
  await assert.rejects(engine.collect(input),{code:'collector_schema'});
 }
 engine.request=async()=>({comments:[],has_more:0});
 await assert.rejects(engine.collect({...input,post:{...input.post,reportedComments:8}}),{code:'collector_schema'});
 assert.equal((await engine.collect(input)).reason,'end_observed');
});

test('旧评论与本页空提示冲突时继续等待，当前计数明确为零才记为空',async()=>{
 const post={id:postId,url,platform:'xhs',title:'本地笔记',reportedComments:520,comments:[{id:'cached',text:'旧评论'}],campaignIds:[]};
 const store={data:{profiles:[profile],acquisition:{posts:[post],leads:[],history:[],jobs:[]}},save:async()=>{}};
 const snapshot={url,comments:[],capturedAt:new Date().toISOString()};
 let panel={visible:false};
 const read=async()=>snapshot;
 const browser={read,comments:read,preferLatest:async()=>({}),collectionControls:async()=>panel,scroll:async()=>{},collectionPause:async()=>{}};
 const acquisition=new Acquisition({store,browser,profile:()=>profile,snapshot:async()=>{},changed:()=>{},config:{acquisition:config}});
 const collect=()=>acquisition.collect({profileId:profile.id,postId,limit:5,engine:'browser'});
 await collect();assert.equal(store.data.acquisition.history[0].status,'partial');assert.equal(post.coverage.reason,'panel_unavailable');
 panel={visible:true,empty:true};await collect();
 assert.equal(store.data.acquisition.history[0].status,'partial');assert.equal(post.coverage.reason,'comments_unconfirmed');
 assert.deepEqual(post.comments.map(c=>c.id),['cached']);
 snapshot.coverage={displayed_total:0};await collect();
 assert.equal(store.data.acquisition.history[0].status,'empty');assert.equal(store.data.acquisition.history[0].comments,0);
 assert.deepEqual(post.comments.map(c=>c.id),['cached']);
});

test('只有历史平台计数也要等空提示稳定，之后加载的评论仍可入库',async()=>{
 let pauses=0;
 const read=async()=>({url,comments:pauses>=2?[{id:'late',text:'稍后载入的评论'}]:[]});
 const browser={comments:read,read,preferLatest:async()=>({}),collectionControls:async()=>({visible:true,empty:pauses<2}),
  collectionPause:async()=>{pauses++;},scroll:async()=>{throw Error('评论区显示空提示时不应滚动');}};
 const result=await collectComments({browser,profile,postId,config:{...config,collectionStallRounds:3},limit:1,reportedComments:520});
 assert.equal(result.reason,'limit');assert.deepEqual(result.observedIds,['late']);
});

test('when pagination stops after the first row, reading the visible original counts shared native IDs once toward the cap',async()=>{
 const dy={id:'dy',platform:'douyin'},url='https://www.douyin.com/video/12345678',postId='douyin:12345678';
 const post={id:postId,url,platform:'douyin',title:'本地作品',comments:[],campaignIds:[]};
 const store={data:{profiles:[dy],acquisition:{posts:[post],leads:[],history:[],jobs:[]}},save:async()=>{}};
 const snapshot={url,comments:[{id:'a',text:'先前读过'},{id:'b',text:'后续评论'}],capturedAt:new Date().toISOString()};
 const read=async()=>snapshot;
 const browser={read,comments:read,preferLatest:async()=>({}),collectionControls:async()=>({}),scroll:async()=>{},collectionPause:async()=>{}};
 const collector=new MediaCrawler(browser);collector.status=()=>({available:true});
 collector.request=async(_profile,_kind,{cursor})=>{
  if(!cursor)return {comments:[{cid:'a',text:'先前读过'}],has_more:true,cursor:1};
  throw Object.assign(Error('分页暂不可用'),{code:'collector_unavailable'});
 };
 const acquisition=new Acquisition({store,browser,collector,profile:()=>dy,snapshot:async()=>{},changed:()=>{},config:{acquisition:config}});
 await acquisition.collect({profileId:'dy',postId,limit:2});
 assert.deepEqual(store.data.acquisition.history[0].commentRefs.map(c=>c.commentId),['a','b']);
 assert.equal(store.data.acquisition.jobs[0].engine,'网页读取');assert.equal(store.data.acquisition.history[0].status,'limited');
 const sources=store.data.acquisition.jobs[0].progress.activity.filter(row=>row.type==='source').map(row=>row.detail);
 assert.equal(sources.length,2);
 assert.match(sources[0],/后台分页.*本轮首次读到 1 条.*组件不可用/u);
 assert.match(sources[1],/网页补读.*本轮首次读到 1 条/u);
});

test('读取异常按本次原帖和账号状态分开记录，不沿用上轮的轮次和耗时',async()=>{
 for(const [code,gate,issue,pattern] of [
  ['page_changed',undefined,'page_changed',/原帖.*变化/],
  ['platform_gate','verification_required','verification_required',/验证/],
  ['profile_changed',undefined,'profile_changed',/账号.*切换/]
 ]){
  const post={id:postId,url,platform:'xhs',title:'样例',comments:[{id:'cached',text:'旧评论'}],campaignIds:[],coverage:{reason:'end_observed',rounds:19,elapsedMs:94721}};
  const store={data:{profiles:[profile],acquisition:{posts:[post],leads:[],jobs:[],history:[]}},save:async()=>{}};
  const browser={read:async()=>({url,comments:[]}),comments:async()=>{throw Object.assign(Error('failed in reader'),{code,gate});}};
  const acq=new Acquisition({store,browser,profile:()=>profile,snapshot:async()=>{},changed:()=>{},config:{acquisition:config}});
  await acq.collect({profileId:profile.id,postId,limit:3,engine:'browser'});
  assert.equal(post.coverage.issueCode,issue);assert.match(post.coverage.message,pattern);assert.equal(post.coverage.rounds,0);assert.notEqual(post.coverage.elapsedMs,94721);
  assert.equal(store.data.acquisition.jobs[0].status,'blocked');assert.equal(store.data.acquisition.history[0].comments,0);assert.deepEqual(post.comments.map(c=>c.id),['cached']);
 }
});
