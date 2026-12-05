import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {access} from 'node:fs/promises';
import test,{after,before} from 'node:test';
import {chromium} from 'playwright';
import {advanceSearchResults,searchPlatformPage,verifySearchSession} from '../src/search-browser.mjs';
import {searchURL} from '../src/policy.mjs';
import {publicSearchQuery} from '../src/post-identity.mjs';

const home='https://www.xiaohongshu.com/explore',post='abcdef012345678900000001';
const note='<section class="note-item"><a class="title" href="/explore/'+post+'">本机示例笔记</a></section>';
const identity='<nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/fixture-owner">我</a></nav>';
const combo='<div class="wendian-wrapper search-input"><div class="xhs-single-line-row-with-reference"><textarea class="textarea" aria-label="向 AI 提问"></textarea></div><button class="wendian-btn" onclick="alert(1)">问点点</button></div>';
const noteSearchURL=(term)=>new URL('/search_result?'+new URLSearchParams({keyword:encodeURIComponent(term),type:'54',source:'web_note_detail_r10'}),home).href;
let chromiumBrowser;
before(async()=>{const installed=await access(chromium.executablePath()).then(()=>true,()=>false);chromiumBrowser=await chromium.launch({channel:installed?'chromium':'msedge'});});
after(async()=>{await chromiumBrowser?.close();});

async function fixture(t,{entry=identity+combo,noteEntry='',results=note,move='',start=home,mainFailure=false,stayHome=false,dropInput=false,ordinaryKeys=false,viewportSwitch=false,resumable=false,legacyRedirect=false,timeout=1200}={}){
 const page=await chromiumBrowser.newPage({serviceWorkers:'block'});
 t.after(()=>page.close());
 const destinations=[],referrers=[],browserLoads=[],inputs=[],clicks=[],writes=[],viewports=[];
 let size=[1360,960];
 const worker=viewportSwitch?{
  getContentSize:()=>size,
  setContentSize:async(width,height)=>{size=[width,height];viewports.push(size);await page.setViewportSize({width,height});}
 }:null;
 if(worker)await page.setViewportSize({width:size[0],height:size[1]});
 await page.exposeFunction('recordClick',name=>clicks.push(name));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==new URL(home).origin||request.method()!=='GET'){writes.push([request.method(),url.origin]);return route.abort();}
  if(legacyRedirect&&url.pathname==='/search_result'){
   url.pathname+='/';url.protocol='http:';
   return route.fulfill({status:301,headers:{location:url.href}});
  }
  const isResults=/^\/search_result\/?$/u.test(url.pathname);
  if(isResults){destinations.push(url.href);referrers.push(request.headers().referer||'');}
  const isNote=url.pathname.startsWith('/explore/');
  const body='<!doctype html><meta charset="utf-8"><script>document.addEventListener("click",event=>recordClick(event.target.textContent.trim()),true)</script>'
   +(isResults?'<main>'+results+'</main>'+move:isNote&&noteEntry?noteEntry:entry+'<main>'+note+'</main>');
  await route.fulfill({contentType:'text/html; charset=utf-8',body});
 });
 await page.goto(start);
 const wc=new EventEmitter();
 let failed=false;
 wc.getURL=()=>failed?'about:blank':page.url();wc.getTitle=()=>'';wc.executeJavaScript=code=>failed?new Promise(()=>{}):page.evaluate(code);
 wc.isLoadingMainFrame=()=>false;
 wc.insertText=value=>{inputs.push(value);return dropInput?Promise.resolve():page.keyboard.insertText(value);};
 wc.sendInputEvent=async e=>{if(!ordinaryKeys)throw Error('此页面不应触发按键');if(e.type==='keyDown')await page.keyboard.down(e.keyCode);if(e.type==='keyUp')await page.keyboard.up(e.keyCode);};
 wc.loadURL=async value=>{
  browserLoads.push(value);
  if(mainFailure){failed=true;queueMicrotask(()=>wc.emit('did-fail-load',{},-2,'ERR_FAILED',value,true));return new Promise(()=>{});}
  if(stayHome)return;
  wc.emit('did-start-navigation',{url:value,isMainFrame:true,isInPlace:false});
  await page.goto(value,{waitUntil:'domcontentloaded'});wc.emit('did-navigate',{},page.url(),200,'OK');wc.emit('dom-ready');
 };
 const browser={get:async()=>({wc,worker}),bounds:{width:750},config:{browseDelayMs:110,acquisition:{searchReadyTimeoutMs:timeout}}};
 if(resumable)browser.advanceSearchResults=(profile,previous,query,signal)=>advanceSearchResults(browser,profile,previous,query,signal);
 const search=(query='茶店选址',publicId='fixture-owner',sourceNoteURL,options={})=>searchPlatformPage(browser,{platform:'xhs',publicId},query,new AbortController().signal,{query,sourceNoteURL,popup:'none',...options});
 t.after(()=>{assert.deepEqual(writes,[]);assert.ok(clicks.every(label=>label!=='问点点'));});
 const verify=(publicId='fixture-owner')=>verifySearchSession(browser,{platform:'xhs',publicId},new AbortController().signal);
 const next=(previous,signal=new AbortController().signal)=>advanceSearchResults(browser,{platform:'xhs',publicId:'fixture-owner'},previous,'茶店选址',signal);
 return {page,wc,search,next,verify,destinations,referrers,browserLoads,inputs,clicks,viewports};
}

const scrollList='<div id="works" style="height:160px;overflow-y:auto"><style>#works .note-item{height:128px}</style>'+
 note+note.replaceAll(post,'abcdef012345678900000002')+'</div>';
const ordinarySearchForm=identity+'<div role="search"><input id="search-input" placeholder="搜索"><button type="button" aria-label="搜索笔记" onclick="location.href=\'/search_result?keyword=\'+encodeURIComponent(document.querySelector(\'input\').value)">搜索</button></div>';
test('同一窗口滚动小红书实际结果区，后续出现的相关笔记会被读取',async t=>{
 const id='abcdef012345678900000003',later=note.replaceAll(post,id).replace('本机示例笔记','茶店选址经验');
 const move='<script>works.onscroll=()=>{if(!works.dataset.more){works.dataset.more=1;works.insertAdjacentHTML("beforeend",'+JSON.stringify(later)+');}}</script>';
 const f=await fixture(t,{results:scrollList+'<aside style="height:6000px">推荐区</aside>',move,resumable:true,timeout:4200});
 const started=performance.now();
 let page=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 const handoffMs=Math.round(performance.now()-started);
 t.diagnostic('public-first-window-ms='+handoffMs);
 assert.ok(handoffMs<3000,'首屏可以继续滚动时，不应等待整个结果页超时');
 assert.equal(page.searchState,'unmatched');const first=page;
 let ids=new Set(),last=page,rounds=0;
 while(page=await f.next(page)){
  assert.ok(++rounds<10);for(const p of page.posts)ids.add(p.id);last=page;
 }
 assert.deepEqual([...ids],[id]);assert.deepEqual(last.quality,{observedPosts:3,observedMatched:1});
 assert.equal(await f.next(first),null);
 assert.equal(await f.page.evaluate(()=>scrollY),0);assert.deepEqual(f.browserLoads,f.destinations);assert.equal(f.destinations.length,1);
});
test('小红书触底后无加载提示的延迟笔记仍属于本次搜索',async t=>{
 const work='abcdef012345678900000003',later=note.replaceAll(post,work).replace('本机示例笔记','茶店选址经验');
 const move='<script>works.addEventListener("scroll",()=>setTimeout(()=>works.insertAdjacentHTML("beforeend",'+JSON.stringify(later)+'),290),{once:true})</script>';
 const f=await fixture(t,{results:scrollList,move,resumable:true,timeout:1400});
 const initial=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true}),ids=new Set();
 for(let page=initial;page;page=await f.next(page))for(const item of page.posts)ids.add(item.id);
 assert.deepEqual([...ids],[work]);assert.equal(f.destinations.length,1);
});
test('滚动后暂时空白且无加载标记，留在当前搜索页直到卡片恢复',async t=>{
 const work='abcdef012345678900000003',later=note.replaceAll(post,work).replace('本机示例笔记','茶店选址经验');
 const move='<script>works.addEventListener("scroll",()=>{works.style.visibility="hidden";'+
  'setTimeout(()=>{works.insertAdjacentHTML("beforeend",'+JSON.stringify(later)+');works.style.visibility=""},390)},{once:true})</script>';
 const f=await fixture(t,{results:scrollList.replaceAll('本机示例笔记','茶店选址指南'),move,resumable:true,timeout:1300});
 const initial=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true}),ids=new Set();
 let screens=0,last;
 for(let page=initial;page;page=await f.next(page)){
  assert.ok(++screens<10);for(const item of page.posts)ids.add(item.id);last=page;
 }
 assert.ok(ids.has(work));assert.deepEqual(last.quality,{observedPosts:3,observedMatched:3});
 assert.equal(f.destinations.length,1);
});
test('开始滚动前结果区短暂不可见时，恢复后继续读取当前页',async t=>{
 const f=await fixture(t,{results:scrollList.replaceAll('本机示例笔记','茶店选址指南'),resumable:true,timeout:1400});
 const initial=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 await f.page.evaluate(()=>{const works=document.querySelector('#works');works.style.visibility='hidden';
  setTimeout(()=>{works.style.visibility='';},300);});
 assert.ok(await f.next(initial));
 assert.ok(await f.page.locator('#works').evaluate(n=>n.scrollTop)>0);
 assert.equal(f.destinations.length,1);
});
test('等待暂时空白的结果区时遇到验证提示，保留此前卡片并立即停止',async t=>{
 const gate='<div role="alert">请完成安全验证</div>';
 const move='<script>works.addEventListener("scroll",()=>{works.style.visibility="hidden";'+
  'setTimeout(()=>document.body.insertAdjacentHTML("afterbegin",'+JSON.stringify(gate)+'),310)},{once:true})</script>';
 const f=await fixture(t,{results:scrollList.replaceAll('本机示例笔记','茶店选址指南'),move,resumable:true,timeout:1300});
 const initial=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 assert.ok(initial.posts.length);
 await assert.rejects(f.next(initial),{code:'verification_required'});
 assert.equal(f.destinations.length,1);
});
test('小红书全屏验证组件出现后立即停止，透明占位不阻断普通搜索',async t=>{
 const veil='<div id="mask" class="portal xhsCaptcha_captcha-modal_ChangedBuild" '+
  'style="position:fixed;inset:0;z-index:30;opacity:0;pointer-events:none"><button>安全验证</button></div>';
 const move='<script>works.addEventListener("scroll",()=>{mask.style.opacity="1";mask.style.pointerEvents="auto"},{once:true})</script>';
 const f=await fixture(t,{results:scrollList.replaceAll('本机示例笔记','茶店选址指南')+veil,move,resumable:true,timeout:1300});
 const initial=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 assert.ok(initial.posts.length);
 await assert.rejects(f.next(initial),{code:'verification_required'});
 assert.equal(f.destinations.length,1);
});
test('普通按钮提交后保留首屏候选并尽快交接给下一屏',async t=>{
 const later=note.replaceAll(post,'abcdef012345678900000003').replace('本机示例笔记','茶店选址经验');
 const move='<script>works.addEventListener("scroll",()=>works.insertAdjacentHTML("beforeend",'+JSON.stringify(later)+'),{once:true})</script>';
 const f=await fixture(t,{entry:ordinarySearchForm,results:scrollList,move,resumable:true,timeout:4200});
 const started=performance.now(),first=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 const handoffMs=Math.round(performance.now()-started);
 t.diagnostic('form-first-window-ms='+handoffMs);
 assert.ok(handoffMs<3000);
 assert.deepEqual(first.quality,{observedPosts:2,observedMatched:0});
 const saved=[];
 let pages=0;
 for(let page=first;page;page=await f.next(page)){
  assert.ok(++pages<10);
  saved.push(...page.posts.map(p=>p.id));
 }
 assert.ok(saved.includes('abcdef012345678900000003'));
 assert.equal(f.destinations.length,1);
});
test('仍在加载的普通搜索列表先等当前屏补齐标题',async t=>{
 const results=scrollList.replace('id="works"','id="works" aria-busy="true"');
 const move='<script>setTimeout(()=>{works.querySelector("a").textContent="茶店选址经验";works.removeAttribute("aria-busy")},700)</script>';
 const f=await fixture(t,{entry:ordinarySearchForm,results,move,resumable:true,timeout:3500});
 const page=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 assert.equal(page.searchState,'results');assert.deepEqual(page.posts.map(p=>p.id),[post]);
 assert.equal(await f.page.locator('#works').evaluate(n=>n.scrollTop),0);
 assert.equal(f.destinations.length,1);
});
test('小红书下一屏出现验证或同地址新文档时停止，不提交下一批',async t=>{
 const term='茶店选址',results=scrollList.replaceAll('本机示例笔记','茶店选址');
 const f=await fixture(t,{results,move:'<script>works.onscroll=()=>document.body.insertAdjacentHTML("afterbegin",\'<div role="alert">请完成安全验证</div>\')</script>'});
 const page=await f.search(term,'fixture-owner',undefined,{requireRelevant:true});assert.ok(page.posts.length);
 await assert.rejects(f.next(page),{code:'verification_required'});
 await f.page.close();
 const g=await fixture(t,{results});const initial=await g.search(term,'fixture-owner',undefined,{requireRelevant:true});
 await g.page.reload();await assert.rejects(g.next(initial),{code:'page_changed'});
 assert.equal(await g.page.locator('#works').evaluate(n=>n.scrollTop),0);
});
test('下一屏卡片读回后出现访问限制，不把这批数据交付给采集器',async t=>{
 const f=await fixture(t,{results:scrollList.replaceAll('本机示例笔记','茶店选址')});
 const page=await f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true});
 const read=f.wc.executeJavaScript;let limited=false;
 f.wc.executeJavaScript=async script=>{
  const value=await read(script);
  if(!limited&&value?.window?.posts?.length){
   limited=true;await f.page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div role="alert">访问频繁，请稍后再试</div>'));
  }
  return value;
 };
 await assert.rejects(f.next(page),{code:'rate_limited'});
 assert.equal(limited,true);
});

test('已打开的小红书普通页等待账号入口就绪，避免整页重载',async t=>{
 const f=await fixture(t,{entry:combo});
 await f.page.evaluate(html=>setTimeout(()=>document.body.insertAdjacentHTML('afterbegin',html),180),identity);
 assert.equal((await f.verify()).status,'ready');
 assert.deepEqual(f.browserLoads,[]);
 assert.equal((await f.verify('other-owner')).status,'changed');
 assert.deepEqual(f.browserLoads,[]);
});

test('小红书笔记的双层编码只在相符的官方搜索链接上还原',()=>{
 const term='茶店选址',url=noteSearchURL(term);
 assert.equal(publicSearchQuery('xhs',url),term);
 assert.equal(publicSearchQuery('xhs',url.replace('type=54','type=1')),encodeURIComponent(term));
 assert.equal(publicSearchQuery('xhs',url+'&keyword=不相关'),null);
 assert.equal(publicSearchQuery('xhs',url.replace('/search_result?','/search_result_ai?')),null);
});

test('从已收录原帖点击本次关键词的官方链接时保留网页原始跳转',async t=>{
 const query='茶店选址',target=noteSearchURL(query),sourceId='abcdef012345678900000099';
 const source=new URL('/explore/'+sourceId,home).href;
 const wrong=noteSearchURL('贷款优惠');
 const f=await fixture(t,{noteEntry:identity+'<main id="noteContainer"><a href="'+wrong+'">其他词</a><a href="'+target+'">'+query+'</a></main>'});
 assert.equal((await f.verify()).status,'ready');
 const result=await f.search(query,'fixture-owner',source);
 assert.deepEqual(result.posts.map(row=>row.id),[post]);
 assert.equal(result.searchAction,'public_note_link');
 assert.deepEqual(f.browserLoads,[source]);assert.deepEqual(f.destinations,[target]);assert.deepEqual(f.referrers,[source]);
 assert.deepEqual(f.inputs,[]);assert.deepEqual(f.clicks,[query]);
 const unrelated=await fixture(t,{noteEntry:identity+'<main><a href="'+wrong+'">其他</a><a href="'+target.replace('/search_result?','/search_result_ai?')+'">'+query+'</a></main>'});
 await assert.rejects(unrelated.search(query,'fixture-owner',source),error=>error.code==='search_submit_unavailable');
 assert.deepEqual(unrelated.browserLoads,[source]);assert.deepEqual(unrelated.destinations,[]);assert.deepEqual(unrelated.clicks,[]);
});

test('已登录的探索页复合栏只进行一次普通网页 GET，只返回可见笔记卡内原帖',async t=>{
 const extra='<a href="/explore/abcdef012345678900000002">无关边栏链接</a><a href="/explore/'+post+'?other=1">同编号的卡外文字</a><section class="note-item" hidden><a href="/explore/abcdef012345678900000003">隐藏笔记</a></section>';
 const f=await fixture(t,{results:extra+note});
 const result=await f.search();
 assert.deepEqual(f.browserLoads,[searchURL('xhs','茶店选址')]);assert.deepEqual(f.destinations,f.browserLoads);
 assert.deepEqual(f.inputs,[]);assert.deepEqual(f.clicks,[]);assert.equal(result.searchState,'results');
 assert.deepEqual(result.posts.map(p=>[p.id,p.title]),[[post,'本机示例笔记']]);assert.equal(result.url,f.destinations[0]);
 assert.equal(new URL(result.posts[0].url).search,'');
 const again=await f.search();
 assert.deepEqual(again.posts.map(p=>p.id),[post]);assert.deepEqual(f.browserLoads,[result.url,home,result.url]);
});

test('普通搜索直接使用官网 HTTPS 规范路径，不触发旧地址的 HTTP 301',async t=>{
 const f=await fixture(t,{legacyRedirect:true,timeout:2500});
 const result=await f.search('餐饮员工排班');
 const target=new URL(result.url);
 assert.equal(target.protocol,'https:');
 assert.equal(target.pathname,'/search_result/');
 assert.equal(target.searchParams.get('keyword'),'餐饮员工排班');
 assert.equal(target.searchParams.get('source'),'web_explore_feed');
 assert.deepEqual(f.browserLoads,[result.url]);
 assert.deepEqual(result.posts.map(row=>row.id),[post]);
});

test('已核实的普通搜索按钮优先，复合问答无需点击',async t=>{
 const normal='<form role="search" id="normal"><input type="search" id="search-input" placeholder="搜索"><button>搜索笔记</button></form><script>normal.onsubmit=e=>{e.preventDefault();location.href="/search_result?keyword="+encodeURIComponent(normal.querySelector("input").value)}</script>';
 const f=await fixture(t,{entry:identity+normal+combo});
 assert.equal((await f.search()).posts[0].id,post);
 assert.equal(f.destinations.length,1);assert.deepEqual(f.browserLoads,[]);assert.deepEqual(f.clicks,['搜索笔记']);
});

test('未标明普通笔记搜索的图标不能触发 AI 搜索，完整的普通结果链接可以使用',async t=>{
 const ordinary=identity+'<div role="search"><input id="search-input" placeholder="搜索">'+
  '<div class="search-icon" onclick="location.href=\'/search_result_ai\'">搜索</div></div>';
 const unsafe=await fixture(t,{entry:ordinary});
 const ordinaryPage=await unsafe.search();assert.equal(ordinaryPage.posts[0].id,post);
 assert.deepEqual(unsafe.clicks,[]);assert.deepEqual(unsafe.browserLoads,[searchURL('xhs','茶店选址')]);
 const linked=await fixture(t,{entry:ordinary.replace('id="search-input"','id="search-input" aria-controls="ordinary-results"')+
  `<div role="listbox" id="ordinary-results"></div><script>document.querySelector('input').oninput=function(){
  const link=document.createElement('a');link.textContent=this.value;link.href='/search_result?keyword='+encodeURIComponent(this.value);
  document.getElementById('ordinary-results').appendChild(link);
 };</script>`});
 assert.equal((await linked.search()).searchAction,'link');assert.deepEqual(linked.clicks,['茶店选址']);
 const wrong=await fixture(t,{entry:ordinary.replace('class="search-icon"','class="search-icon" role="button" aria-label="搜索笔记"')});
 await assert.rejects(wrong.search(),error=>error.code==='search_submit_unavailable'&&error.message.includes('AI 搜索'));
 assert.notEqual(wrong.page.url(),home);assert.deepEqual(wrong.destinations,[]);
});

test('官网搜索联想只选同一关键词的明确普通链接，点击一次并保留官网生成的来源',async t=>{
 const suggestions=combo.replace('aria-label="向 AI 提问"','placeholder="搜索笔记" aria-controls="suggestions"')+
  '<div role="listbox" id="suggestions"></div><script>document.querySelector("textarea").oninput=function(){const q=this.value;const list=document.querySelector("#suggestions"); list.replaceChildren();for(const [url,text] of [["/ask",q],["/search_result?keyword=other",q],["/search_result?keyword="+encodeURIComponent(q)+"&source=fixture_suggestion",q]]){const a=document.createElement("a");a.href=url;a.textContent=text;list.appendChild(a);}}</script>';
 const f=await fixture(t,{entry:identity+suggestions});
 const result=await f.search();
 assert.equal(result.searchAction,'public_search_suggestion');assert.deepEqual(f.inputs,['茶店选址']);assert.deepEqual(f.clicks,['茶店选址']);
 assert.deepEqual(f.browserLoads,[]);assert.equal(f.destinations.length,1);assert.equal(new URL(result.url).searchParams.get('source'),'fixture_suggestion');
});

test('输入后才出现的普通搜索按钮可用，若平台同时提出验证则停止',async t=>{
 const entry=identity+combo.replace('aria-label="向 AI 提问"','placeholder="搜索"')+
  '<script>document.querySelector("textarea").oninput=function(){const field=this;const btn=document.createElement("button");btn.textContent="搜索笔记";btn.onclick=()=>location.href="/search_result?source=visible_button&keyword="+encodeURIComponent(field.value);this.parentElement.appendChild(btn);};</script>';
 const f=await fixture(t,{entry});
 const result=await f.search();
 assert.equal(result.searchAction,'public_search_button');assert.deepEqual(f.clicks,['搜索笔记']);assert.equal(f.browserLoads.length,0);assert.equal(f.destinations.length,1);
 const stopped=await fixture(t,{entry:entry+'<script>document.querySelector("textarea").addEventListener("input",()=>document.body.insertAdjacentHTML("beforeend",\'<div role="alert">请完成安全验证</div>\'));</script>'});
 await assert.rejects(stopped.search(),err=>err.code==='verification_required');
 assert.deepEqual(stopped.clicks,[]);assert.equal(stopped.browserLoads.length,0);assert.equal(stopped.destinations.length,0);
 const ask=await fixture(t,{entry:identity+combo.replace('aria-label="向 AI 提问"','role="combobox" aria-autocomplete="list" placeholder="向 AI 提问"')});
 assert.equal((await ask.search()).searchAction,'public_search_page');assert.deepEqual(ask.inputs,[]);assert.deepEqual(ask.clicks,[]);
});

test('用无障碍名称识别普通搜索框，跳过不可见的同名镜像控件',async t=>{
 const entry=identity+combo.replace('aria-label="向 AI 提问"','aria-label="搜索" id="site-search"').replace('</textarea>','</textarea><textarea class="textarea" aria-label="搜索" style="opacity:0;pointer-events:none"></textarea>')+
  '<script>document.querySelector("#site-search").oninput=function(){const field=this;const link=document.createElement("a");link.textContent=field.value;link.href="/search_result?keyword="+encodeURIComponent(field.value);field.parentElement.appendChild(link);}</script>';
 const f=await fixture(t,{entry});
 const result=await f.search();
 assert.equal(result.searchAction,'public_search_suggestion');
 assert.deepEqual(f.inputs,['茶店选址']);assert.deepEqual(f.clicks,['茶店选址']);assert.deepEqual(f.browserLoads,[]);
});

test('后台键盘文本未回显时只补填已经核对的普通搜索框',async t=>{
 const entry=identity+combo.replace('aria-label="向 AI 提问"','placeholder="搜索笔记"')+
  '<script>document.querySelector("textarea").oninput=function(){const q=this.value;const a=document.createElement("a");a.textContent=q;a.href="/search_result?keyword="+encodeURIComponent(q);this.parentElement.replaceChildren(this,a);}</script>';
 const f=await fixture(t,{entry,dropInput:true});
 const result=await f.search();
 assert.equal(result.searchAction,'public_search_suggestion');
 assert.deepEqual(f.inputs,['茶店选址']);assert.deepEqual(f.clicks,['茶店选址']);assert.deepEqual(f.browserLoads,[]);
});

test('首页话题占位词先聚焦，只有展示同栏搜索笔记入口才填写关键词',async t=>{
 const generic=combo.replace('aria-label="向 AI 提问"','placeholder="今日示例话题"');
 const withMode=generic+'<script>document.querySelector("textarea").addEventListener("focus",e=>{const field=e.target;const action=document.createElement("button");action.textContent="搜索笔记";action.onclick=()=>location.href="/search_result?keyword="+encodeURIComponent(field.value);field.parentElement.appendChild(action);},{once:true});</script>';
 const identified=await fixture(t,{entry:identity+withMode});
 assert.equal((await identified.search()).searchAction,'public_search_button');
 assert.deepEqual(identified.inputs,['茶店选址']);assert.deepEqual(identified.clicks,['搜索笔记']);assert.deepEqual(identified.browserLoads,[]);
 const noMode=await fixture(t,{entry:identity+generic});
 assert.equal((await noMode.search()).searchAction,'public_search_page');
 assert.deepEqual(noMode.inputs,[]);assert.deepEqual(noMode.clicks,[]);
});

test('小红书切换搜索栏时，可使用替换问答按钮的普通搜索图标',async t=>{
 const entry=identity+combo.replace('aria-label="向 AI 提问"','aria-label="搜索笔记"')+
  `<script>document.querySelector('textarea').oninput=function(){
   const icon=document.createElement('span');icon.title='搜索笔记';icon.textContent='图标';
   icon.onclick=()=>location.href='/search_result?source=icon&keyword='+encodeURIComponent(this.value);
   document.querySelector('.wendian-btn').replaceWith(icon);
  };</script>`;
 const f=await fixture(t,{entry});
 const result=await f.search();
 assert.equal(result.searchAction,'public_search_button');assert.equal(result.posts[0].id,post);
 assert.deepEqual(f.inputs,['茶店选址']);assert.deepEqual(f.clicks,['图标']);
 assert.deepEqual(f.browserLoads,[]);assert.equal(f.destinations.length,1);
});

test('已确认的复合输入转入独立普通搜索框后继续提交一次，歧义时停止',async t=>{
 const field=combo.replace('aria-label="向 AI 提问"','aria-label="搜索笔记"');
 const switchMode=({extra='',initial="''"}={})=>identity+field+`<script>document.querySelector('textarea').oninput=function(){
  const value=this.value;const form=document.createElement('form');form.setAttribute('role','search');form.action='/search_result';
  form.innerHTML='<input type="search" id="search-input" name="keyword" aria-label="搜索">${extra}';
  const input=form.querySelector('input');input.value=${initial};
  form.onsubmit=e=>{e.preventDefault();location.href='/search_result?source=normal_form&keyword='+encodeURIComponent(input.value);};
  document.querySelector('.wendian-wrapper').replaceWith(form);
 };</script>`;
 const carried=await fixture(t,{entry:switchMode({initial:'value'})});
 assert.equal((await carried.search()).searchAction,'public_search_form');
 assert.deepEqual(carried.inputs,['茶店选址']);assert.deepEqual(carried.browserLoads,[]);assert.equal(carried.destinations.length,1);
 const empty=await fixture(t,{entry:switchMode()});
 assert.equal((await empty.search()).posts[0].id,post);
 assert.deepEqual(empty.inputs,['茶店选址','茶店选址']);assert.deepEqual(empty.browserLoads,[]);assert.equal(empty.destinations.length,1);
 const placeholderOnly=await fixture(t,{entry:identity+field+`<script>document.querySelector('textarea').oninput=function(){
  const area=document.createElement('div');area.innerHTML='<input placeholder="搜索笔记"><button>搜索笔记</button>';
  const input=area.querySelector('input');input.value=this.value;
  area.querySelector('button').onclick=()=>location.href='/search_result?keyword='+encodeURIComponent(input.value);
  document.querySelector('.wendian-wrapper').replaceWith(area);
 };</script>`});
 assert.equal((await placeholderOnly.search()).searchAction,'public_search_button');
 assert.deepEqual(placeholderOnly.clicks,['搜索笔记']);assert.equal(placeholderOnly.destinations.length,1);
 const ambiguous=await fixture(t,{entry:switchMode({extra:'<input type="search" aria-label="搜索">',initial:'value'})});
 await assert.rejects(ambiguous.search(),error=>error.code==='search_submit_unavailable');
 assert.deepEqual(ambiguous.inputs,['茶店选址']);assert.deepEqual(ambiguous.clicks,[]);assert.deepEqual(ambiguous.browserLoads,[]);assert.deepEqual(ambiguous.destinations,[]);
});

test('小红书后台同一页面先核对登录再使用工作台搜索布局，出现验证立即停止',async t=>{
 const plain='<form id="fixture-standard" role="search"><input type="search" id="search-input" placeholder="搜索"><button>搜索笔记</button></form>'+
  '<script>document.querySelector("form").onsubmit=function(e){e.preventDefault();location.href="/search_result?keyword="+encodeURIComponent(this.querySelector("input").value)}</script>';
 const layout='<style>#fixture-standard,.narrow-gate{display:none}@media(max-width:900px){#fixture-standard,.narrow-gate{display:block}nav,.wendian-wrapper{display:none}}</style>';
 const f=await fixture(t,{entry:identity+combo+plain+layout,viewportSwitch:true});
 assert.equal((await f.verify()).status,'ready');
 assert.equal((await f.search()).posts[0].id,post);
 assert.deepEqual(f.viewports,[[750,960],[1360,960]]);
 assert.deepEqual(f.inputs,['茶店选址']);assert.deepEqual(f.clicks,['搜索笔记']);
 assert.deepEqual(f.browserLoads,[]);assert.equal(f.destinations.length,1);
 const gated=await fixture(t,{entry:identity+combo+plain+layout+'<div class="narrow-gate" role="alert">请完成安全验证</div>',viewportSwitch:true});
 assert.equal((await gated.verify()).status,'ready');
 await assert.rejects(gated.search(),error=>error.code==='verification_required');
 assert.deepEqual(gated.viewports,[[750,960],[1360,960]]);
 assert.deepEqual(gated.inputs,[]);assert.deepEqual(gated.clicks,[]);assert.deepEqual(gated.destinations,[]);
 const switched=await fixture(t,{entry:identity+combo+plain+layout+
  '<script>document.querySelector("input").oninput=()=>document.querySelector("a[href*=fixture-owner]").href="/user/profile/another-owner"</script>',viewportSwitch:true});
 await assert.rejects(switched.search(),error=>error.code==='profile_changed');
 assert.deepEqual(switched.viewports,[[750,960],[1360,960]]);
 assert.deepEqual(switched.clicks,[]);assert.deepEqual(switched.destinations,[]);
});

test('普通搜索跳到其他站内页时记录公开路径形态，确定没有关键词就结束等待',async t=>{
 const form=(route)=>identity+'<form role="search" action="/search_result"><input id="search-input" name="keyword" placeholder="搜索"><button>搜索笔记</button></form>'+
  `<script>document.querySelector('form').onsubmit=function(e){e.preventDefault();location.href=${route};}</script>`;
 const redirected=await fixture(t,{entry:form("'/discovery/other-item?tracking=private-value'"),timeout:5000});
 const start=performance.now();
 await assert.rejects(redirected.search(),error=>{
  const details=error.searchDiagnostics;
  assert.equal(error.code,'search_navigation_failed');
  assert.equal(details.submitted,'button');assert.equal(details.route,'other');
  assert.deepEqual(details.surface.destination,{section:'discovery',depth:2,termMatched:false});
  assert.ok(!/other-item|private-value|茶店选址|https?:/u.test(JSON.stringify(details)));
  return true;
 });
 assert.ok(performance.now()-start<3500);
 assert.deepEqual(redirected.clicks,['搜索笔记']);assert.deepEqual(redirected.browserLoads,[]);
 const alternate=await fixture(t,{entry:form("'/search?query='+encodeURIComponent(this.querySelector('input').value)")});
 await assert.rejects(alternate.search(),error=>{
  assert.equal(error.code,'search_not_ready');
  assert.deepEqual(error.searchDiagnostics.surface.destination,{section:'search',depth:1,termMatched:true});
  return true;
 });
 assert.deepEqual(alternate.clicks,['搜索笔记']);
 const delayed=await fixture(t,{entry:form("'/discovery/wait'")+
  '<script>if(location.pathname==="/discovery/wait")setTimeout(()=>location.href="/search_result?keyword="+encodeURIComponent("茶店选址"),450)</script>',timeout:4000});
 assert.equal((await delayed.search()).posts[0].id,post);
 assert.deepEqual(delayed.clicks,['搜索笔记']);assert.equal(delayed.destinations.length,1);
 const decoy=await fixture(t,{entry:form("'/search_result?keyword='+encodeURIComponent(this.querySelector('input').value)")
  .replace('<button>搜索笔记</button>','<button type="button" class="search-icon ai-input-action-btn" onclick="alert(1)">搜索笔记</button>')});
 assert.equal((await decoy.search()).searchAction,'form');assert.deepEqual(decoy.clicks,[]);
});

test('普通搜索加载已结束却仍停在首页时及时说明导航结果',async t=>{
 const f=await fixture(t,{stayHome:true});const began=performance.now();
 await assert.rejects(f.search(),err=>{
  assert.equal(err.code,'search_navigation_failed');
  assert.match(err.message,/仍停在首页/u);
  assert.notEqual(err.searchDiagnostics.surface.returnedHome,true);
  assert.equal(err.searchDiagnostics.surface.loadOutcome,'finished');
  assert.equal(err.searchDiagnostics.route,'home');
  return true;
 });
 assert.ok(performance.now()-began<500);
 assert.equal(f.browserLoads.length,1);
});

test('读取首页状态期间已到正确结果页，不使用旧网址宣告搜索失败',async t=>{
 const f=await fixture(t,{stayHome:true}),read=f.wc.executeJavaScript;
 let moved=false;
 f.wc.executeJavaScript=async code=>{
  const snapshot=await read(code);
  if(!moved&&f.browserLoads.length&&code.includes('function searchControls(')){
   moved=true;await f.page.goto(f.browserLoads[0]);
  }
  return snapshot;
 };
 const result=await f.search();assert.equal(moved,true);
 assert.deepEqual(result.posts.map(p=>p.id),[post]);assert.deepEqual(f.inputs,[]);assert.deepEqual(f.clicks,[]);
 assert.equal(f.browserLoads.length,1);
});

test('公开搜索页短暂显示首页后完成同页渲染，只发起一次请求',async t=>{
 const f=await fixture(t,{stayHome:true,timeout:1600}),base=f.wc.loadURL;
 f.wc.loadURL=async url=>{
  await base(url);f.wc.emit('did-start-navigation',{url,isMainFrame:true,isInPlace:false});
  await f.page.evaluate(({url,html})=>{setTimeout(()=>{history.replaceState(null,'',url);document.querySelector('main').innerHTML=html;},280);},{url,html:note});
 };
 const result=await f.search();
 assert.deepEqual(result.posts.map(p=>p.id),[post]);assert.equal(f.browserLoads.length,1);
});

test('小红书搜索只读本词区域，推荐笔记及推荐区自己的空提示均不算结果',async t=>{
 const rec='<section aria-label="为你推荐">'+note+'</section>';
 const empty='<p role="status">暂无搜索结果</p>';
 const mixed=await fixture(t,{results:empty+rec});
 const r=await mixed.search();assert.equal(r.searchState,'empty');assert.deepEqual(r.posts,[]);
 await mixed.page.close();
 const only=await fixture(t,{results:'<section><h2>相关推荐</h2>'+empty+note+'</section>'});
 await assert.rejects(only.search(),err=>err.code==='search_not_ready');
 await only.page.close();
 const normal=await fixture(t,{results:rec+note.replaceAll(post,'abcdef012345678900000002')});
 assert.deepEqual((await normal.search()).posts.map(p=>p.id),['abcdef012345678900000002']);
});

const standardEntry=identity+'<form action="/search_result" role="search"><input id="search-input" name="keyword" placeholder="搜索笔记"><button>搜索笔记</button></form>';
for(const [mode,entry] of [['普通表单',standardEntry],['公开搜索页',identity+combo]]){
 test(mode+'的空提示移到推荐区后，重新读取实际出现的笔记',async t=>{
  const status='<p role="status">暂无搜索结果</p>';
  const f=await fixture(t,{entry,results:status}),read=f.wc.executeJavaScript;
  let moved=false;
  f.wc.executeJavaScript=async code=>{
   const value=await read(code);
   if(!moved&&value?.empty&&code.startsWith('(function inspectPostLinks(')){
    moved=true;await f.page.evaluate(html=>document.querySelector('main').innerHTML=html,note+'<section aria-label="相关推荐">'+status+'</section>');
   }
   return value;
  };
  assert.deepEqual((await f.search()).posts.map(p=>p.id),[post]);assert.equal(moved,true);assert.equal(f.destinations.length,1);
 });
 test(mode+'的不相关原帖消失后，仅剩推荐不能宣告本次无匹配',async t=>{
  const f=await fixture(t,{entry,timeout:1350}),read=f.wc.executeJavaScript;
  let scans=0;
  f.wc.executeJavaScript=async code=>{
   if(publicSearchQuery('xhs',f.page.url())==='茶店选址'&&code.startsWith('(function inspectPostLinks(')&&++scans===2){
    await f.page.evaluate(html=>document.querySelector('main').innerHTML='<section aria-label="相关推荐">'+html+'</section>',note);
   }
   return read(code);
  };
  await assert.rejects(f.search('茶店选址','fixture-owner',undefined,{requireRelevant:true}),err=>err.code==='search_not_ready');
  assert.ok(scans>=2);assert.equal(f.destinations.length,1);
 });
 test(mode+'读取卡片时出现验证提示，不交付已过时的卡片',async t=>{
  const f=await fixture(t,{entry}),read=f.wc.executeJavaScript;let changed=false;
  f.wc.executeJavaScript=async code=>{
   const v=await read(code);
   if(!changed&&publicSearchQuery('xhs',f.page.url())==='茶店选址'&&code.startsWith('(function inspectPostLinks(')){
    changed=true;await f.page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div role="alert">请完成安全验证</div>'));
   }
   return v;
  };
  await assert.rejects(f.search(),err=>err.code==='verification_required');
  assert.equal(changed,true);assert.equal(f.destinations.length,1);
 });
}

test('首页回跳与换词在匿名诊断中分别保留',async t=>{
 for(const [url,route,keyword] of [['/explore','home','absent'],['/search_result?keyword=other','search','different']]){
  const move='<script>history.replaceState(null,"",'+JSON.stringify(url)+')</script>';
  const f=await fixture(t,{move});
  await assert.rejects(f.search(),err=>{
   const d=err.searchDiagnostics;
   assert.equal(err.code,route==='home'?'search_navigation_failed':'search_not_ready');assert.equal(d.route,route);assert.equal(d.matchedRoute,false);
   assert.equal(d.surface.keyword,keyword);assert.equal(d.surface.documentReady,'complete');
   if(route==='home'){
    assert.match(err.message,/返回首页/u);
    assert.equal(d.surface.returnedHome,true);
   }else assert.notEqual(d.surface.returnedHome,true);
   assert.ok(!/茶店选址|fixture-owner|https?:|abcdef0123/u.test(JSON.stringify(d)));
   return true;
  });
 }
});

test('主框架 ERR_FAILED 且停在空白页时立即结束，能区分网络失败与空结果',async t=>{
 const f=await fixture(t,{mainFailure:true});const began=performance.now();
 await assert.rejects(f.search(),err=>{
  const d=err.searchDiagnostics;
  assert.equal(err.code,'search_navigation_failed');assert.equal(d.route,'blank');assert.equal(d.matchedRoute,false);
  assert.equal(d.surface.networkCode,-2);assert.equal(d.surface.networkError,'ERR_FAILED');assert.equal(d.surface.documentReady,'unobserved');
  return true;
 });
 assert.ok(performance.now()-began<475);assert.equal(f.browserLoads.length,1);
});

test('登录、验证、读取限制、身份缺失或切换时绝不导航搜索',async t=>{
 for(const [prefix,owner,expected] of [
  ['<div role="dialog">扫码登录</div>'+identity,'fixture-owner','login_required'],
  ['<div role="alert">请完成安全验证</div>'+identity,'fixture-owner','verification_required'],
  ['<div role="alert">访问受限</div>'+identity,'fixture-owner','access_denied'],
  ['<div role="alert">访问频繁，请稍后再试</div>'+identity,'fixture-owner','rate_limited'],
  ['','fixture-owner','search_identity_unverified'],[identity,'different-fixture','profile_changed']
 ]){
  const f=await fixture(t,{entry:prefix+combo});
  await assert.rejects(f.search('茶店选址',owner),e=>e.code===expected,expected);
  assert.deepEqual(f.browserLoads,[]);assert.deepEqual(f.inputs,[]);assert.deepEqual(f.clicks,[]);
 }
});

test('明确的普通搜索空状态正常完成并保留零条帖子',async t=>{
 const f=await fixture(t,{results:'<div class="empty" role="status">暂无搜索结果</div>'});
 const result=await f.search();
 assert.equal(result.searchState,'empty');assert.deepEqual(result.posts,[]);
 assert.equal(f.destinations.length,1);
});

test('目的页面的验证、错误关键词、用户正文中的空提示或非卡片链接均不计为结果',async t=>{
 for(const [results,move,expected] of [
  ['<div role="dialog">请完成安全验证</div>'+note,'','verification_required'],
  ['<div role="alert">当前无法使用搜索功能</div>'+note,'','access_denied'],
  [note,'<script>history.replaceState(null,"","/search_result?keyword=other")</script>','search_not_ready'],
  ['<article><p>暂无搜索结果</p></article>','','search_not_ready'],
  ['<a href="/explore/'+post+'">仅正文链接</a>','','search_not_ready']
 ]){
  const f=await fixture(t,{results,move});
  await assert.rejects(f.search(),e=>e.code===expected,expected);
  assert.equal(f.destinations.length,1);assert.equal(f.browserLoads.length,1);assert.deepEqual(f.clicks,[]);
 }
});

test('后台窄布局没有普通提交控件时在同一账号打开普通结果页一次',async t=>{
 const narrow='<div role="search" id="narrow"><input id="search-input" placeholder="搜索"><div class="search-icon" onclick="location.href=\'/search_result_ai\'">搜索</div></div>';
 const layout='<style>#narrow{display:none}@media(max-width:900px){#narrow{display:block}nav,.wendian-wrapper{display:none}}</style>';
 const f=await fixture(t,{entry:identity+combo+narrow+layout,viewportSwitch:true});
 assert.equal((await f.search()).posts[0].id,post);
 assert.deepEqual(f.browserLoads,[searchURL('xhs','茶店选址')]);assert.deepEqual(f.clicks,[]);
});

function delayedNarrowSearch(t, beforeSuggestion = '') {
 const input = '<div role="search" id="narrow"><input id="search-input" placeholder="搜索" aria-controls="suggestions"></div><div role="listbox" id="suggestions"></div>';
 const layout = '<style>#narrow{display:none}@media(max-width:900px){#narrow{display:block}nav,.wendian-wrapper{display:none}}</style>';
 const delayed = `<script>document.querySelector('#search-input').addEventListener('input',event=>{
  const term=event.target.value;
  setTimeout(()=>{
   ${beforeSuggestion}
   const link=document.createElement('a');
   link.href='/search_result?keyword='+encodeURIComponent(term)+'&source=fixture_suggestion';
   link.textContent='搜索：'+term;
   document.querySelector('#suggestions').append(link);
  },320);
 });</script>`;
 return fixture(t,{entry:identity+combo+input+layout+delayed,viewportSwitch:true,stayHome:true});
}

test('窄窗口等到普通笔记建议出现后，从网页上的准确关键词链接进入',async t=>{
 const f=await delayedNarrowSearch(t);
 const result=await f.search();
 assert.equal(result.posts[0].id,post);
 assert.equal(result.searchAction,'public_search_suggestion');
 assert.deepEqual(f.clicks,['搜索：茶店选址']);
 assert.deepEqual(f.browserLoads,[]);
 assert.equal(f.destinations.length,1);
});

test('窄窗口等待建议时出现验证或账号切换，保留当前页面',async t=>{
 for(const [change,code] of [
  [`document.body.insertAdjacentHTML('afterbegin','<div role="alert">请完成安全验证</div>');`,'verification_required'],
  [`document.querySelector('nav a:last-child').href='/user/profile/other-owner';`,'profile_changed']
 ]){
  const f=await delayedNarrowSearch(t,change);
  try{
   await assert.rejects(f.search(),error=>error.code===code);
   assert.deepEqual(f.clicks,[]);assert.deepEqual(f.browserLoads,[]);assert.deepEqual(f.destinations,[]);
  }finally{await f.page.close();}
 }
});

test('普通搜索框聚焦后收起占位文本，仍在同一搜索表单填词并只提交一次',async t=>{
 const q='酒店客房保洁';
 const entry=identity+'<form role="search" action="/search_result"><input name="keyword" placeholder="搜索" onfocus="this.removeAttribute(\'placeholder\')"><button>搜索笔记</button></form>';
 const f=await fixture(t,{entry});
 const result=await f.search(q);
 assert.equal(result.posts.length,1);assert.deepEqual(f.destinations,[home.replace('/explore','/search_result?')+new URLSearchParams({keyword:q})]);
 assert.deepEqual(f.clicks,['搜索笔记']);
});

test('普通表单延迟重建输入框时等待它就绪，其他编辑框保持空白',async t=>{
 const q='酒店保洁排班';
 const entry=identity+'<form role="search" action="/search_result"><input name="keyword" placeholder="搜索" oninput="this.remove();setTimeout(()=>document.forms[0].insertAdjacentHTML(\'afterbegin\',\'<input name=keyword type=search>\'),1500)"><button>搜索笔记</button></form><article><textarea placeholder="搜索" oninput="recordClick(&quot;误填正文&quot;)"></textarea></article>';
 const f=await fixture(t,{entry,timeout:3600});
 const result=await f.search(q);assert.equal(result.posts.length,1);assert.equal(f.destinations.length,1);
 assert.equal(new URL(f.destinations[0]).searchParams.get('keyword'),q);assert.deepEqual(f.clicks,['搜索笔记']);
});

test('获得焦点时官网换成新的搜索框，确认新框再键入，账号验证出现时不键入',async t=>{
 const header='<form role="search" action="/search_result"><input name="keyword" placeholder="搜索"><button>搜索笔记</button></form>';
 const swap='<script>document.querySelector("input").onfocus=function(){this.remove();setTimeout(()=>document.forms[0].insertAdjacentHTML("afterbegin","<input type=search name=keyword>"),250);};</script>';
 const f=await fixture(t,{entry:identity+header+swap,timeout:2200});
 const query='酒店客房清洁检查';await f.search(query);assert.deepEqual(f.inputs,[query]);assert.equal(f.destinations.length,1);assert.equal(new URL(f.destinations[0]).searchParams.get('keyword'),query);
 const gated=await fixture(t,{entry:identity+header+swap+'<script>setTimeout(()=>{document.querySelector("input")?.addEventListener("focus",()=>document.body.insertAdjacentHTML("beforeend",\'<div role="alert">请完成安全验证</div>\'))},0)</script>',timeout:2200});
 await assert.rejects(gated.search(query),{code:'verification_required'});assert.deepEqual(gated.inputs,[]);assert.deepEqual(gated.destinations,[]);
});

test('官网独立输入框有搜索提示但没有明确提交控件时，只打开普通笔记结果页',async t=>{
 const field='<header role="search"><input id="search-input" enterkeyhint="search" placeholder="搜索小红书"></header>';
 const entry=identity+field+'<script>document.querySelector("input").onkeydown=function(e){if(e.key==="Enter"){recordClick("普通回车");location.href="/search_result?source=field&keyword="+encodeURIComponent(this.value);}};</script>';
 const f=await fixture(t,{entry,ordinaryKeys:true});
 const query='酒店客房保洁',result=await f.search(query);
 assert.equal(result.searchAction,'public_search_page');assert.deepEqual(result.posts.map(p=>p.id),[post]);
 assert.deepEqual(f.clicks,[]);assert.deepEqual(f.browserLoads,[searchURL('xhs',query)]);assert.equal(f.destinations.length,1);
});

test('简版输入框没有普通搜索语义时只打开官方笔记结果页，回车不会触发 AI 搜索',async t=>{
 const field='<header><div class="input-box"><input id="search-input" class="search-input" type="text"></div></header>';
 const submit='<script>document.querySelector("input").onkeydown=function(e){if(e.key==="Enter"){recordClick("AI回车");location.href="/search_result_ai?keyword="+encodeURIComponent(this.value);}};</script>';
 const f=await fixture(t,{entry:identity+field+submit,ordinaryKeys:true,timeout:2200});
 const result=await f.search('餐饮门店排班');
 assert.equal(result.searchAction,'public_search_page');assert.deepEqual(result.posts.map(row=>row.id),[post]);
 assert.deepEqual(f.clicks,[]);assert.equal(f.browserLoads.length,1);assert.equal(f.destinations.length,1);
 await f.page.close();
 const mixed=await fixture(t,{entry:identity+field.replace('</header>','<button class="ai-input-action-btn" aria-label="提问">问点点</button></header>')+submit});
 assert.equal((await mixed.search()).searchAction,'public_search_page');
 assert.deepEqual(mixed.clicks,[]);assert.equal(mixed.browserLoads.length,1);
});

test('标着搜索的简版输入框回车实际打开 AI 时，直接加载同词普通笔记结果页',async t=>{
 const query='物业报修工单';
 const field='<header><div class="input-box"><input id="search-input" class="search-input" type="text" enterkeyhint="search"></div></header>';
 const key='<script>document.querySelector("input").onkeydown=e=>{if(e.key==="Enter"){recordClick("AI回车");history.replaceState(null,"","/search_result_ai?keyword="+encodeURIComponent(e.target.value));}};</script>';
 const f=await fixture(t,{entry:identity+field+key,ordinaryKeys:true,timeout:2400});
 const result=await f.search(query);
 assert.equal(result.searchAction,'public_search_page');assert.deepEqual(result.posts.map(row=>row.id),[post]);
 assert.deepEqual(f.inputs,[query]);assert.deepEqual(f.clicks,[]);assert.deepEqual(f.browserLoads,[searchURL('xhs',query)]);
 assert.equal(f.destinations.length,1);
});
