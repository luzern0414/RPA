import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {prepareStorage, storageEnvironment, storagePaths} from '../src/storage.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const cache = path.join(root, '.cache');
const matrixMode = process.argv.includes('--matrix');
await fs.mkdir(cache, {recursive:true});
if (matrixMode) {
 const {searchGroups,summarizeGroups}=await import('./search-matrix.fixture.mjs');
 const rounds=Number(process.argv.find(arg=>arg.startsWith('--rounds='))?.slice(9)||1);
 assert.ok(Number.isSafeInteger(rounds)&&rounds>0,'--rounds 应为正整数');
 const output=path.join(cache,'dealer-search-matrix-summary.json');
 for(let round=1;round<=rounds;round++){
  const groups=[];
  for(const scenarios of searchGroups()) groups.push(await verifyNative(scenarios));
  const matrix=summarizeGroups(groups);
  await fs.writeFile(output,JSON.stringify({round,...matrix},null,2));
  console.log(JSON.stringify({...matrix.summary,round,report:output}));
  assert.deepEqual(matrix.failures,[],'多主题搜索回归，证据 '+output);
 }
} else await verifyNative();

async function verifyNative(scenarios) {
const fixture = await fs.mkdtemp(path.join(cache, 'search-electron-'));
const paths = prepareStorage(storagePaths({root, env:{RPA_HOME:fixture, RPA_DATA_DIR:path.join(fixture,'data')}}));
const env = {
 ...storageEnvironment(paths), RPA_PORT:'0', RPA_TEST_MODE:'1', RPA_TEST_HIDE_WINDOW:matrixMode?'1':'0', RPA_TEST_ORIGIN:'http://127.0.0.1:1',
 RPA_AI_KEY_FILE:path.join(fixture,'unused-fixture-key.txt')
};
delete env.ELECTRON_RUN_AS_NODE;
// Playwright caches the parent temp path on first import. The Electron child still gets its own temp directory.
if (!matrixMode) for (const key of ['TMP','TEMP','TMPDIR']) process.env[key] = env[key];
const {_electron} = await import('playwright');
const require = createRequire(import.meta.url);
let app;
try {
 app = await _electron.launch({executablePath:require('electron'), args:[root], env, timeout:20000});
 const page = await app.firstWindow();
 await app.evaluate(async () => {
  for (let i=0; !globalThis.rpaTest && i<400; i++) await new Promise(r=>setTimeout(r,25));
  if (!globalThis.rpaTest) throw new Error('隔离测试服务未就绪');
 });
 const result = await app.evaluate(async (_electron, matrixMode) => {
  for (let i = 0; !globalThis.rpaTest && i < 200; i++) await new Promise(resolve => setTimeout(resolve,25));
  const {browser, service, store} = globalThis.rpaTest;
  service.config.acquisition.searchScrolls = 1;
  const selected = {id:'prior', platform:'web', name:'原先的浏览器', homeUrl:'https://example.org', temporary:false};
  const accounts = [{id:'local-red',platform:'xhs'}, {id:'local-video',platform:'douyin'}];
  store.data.profiles.push(selected, ...accounts);
  store.data.activeProfileId = selected.id;
  store.data.acquisition.campaigns.push({id:'fixture', keywords:[{query:'库存'}], searches:[]});
  if (!matrixMode) await browser.select(selected);
  service.changed();
  browser.layout({x:0,y:0,width:0,height:0,visible:false});
  const both = Promise.withResolvers();
  let activeRequests = 0, peak = 0;
  const requests = [];
  const modes={loggedOut:false,questionOnly:false,questions:0};
  globalThis.rpaTest.nativeSearchFixture={requests,modes};
  for (const account of accounts) {
   const {ses} = await browser.get(account);
   const isRed = account.platform === 'xhs';
   const header = '<nav><a href="/explore">发现</a> <a href="/notification">通知</a> '
     + '<a href="/user/profile/own-red">我</a></nav><div role="search">'
     + '<input id="search-input" placeholder="搜索" aria-label="搜索关键词">'
     + (isRed?'<svg class="search-icon" aria-label="搜索笔记" width="24" height="24"><circle r="7"/></svg>':'<button>搜索</button>')
     + '</div><script>document.querySelector("'+(isRed?'svg':'button')+'").onclick=()=>{'
     + 'const word=encodeURIComponent(document.querySelector("input").value);'
     + (isRed?'location.href=(decodeURIComponent(word)==="AI误跳"?"/search_result_ai":"/search_result")+"?keyword="+word;':'window.open("/jingxuan/search/"+word,"_blank");')+'}</script>';
   const respond = body => new Response('<!doctype html><meta charset=utf-8>'+body,
     {headers:{'Content-Type':'text/html;charset=UTF-8'}});
   const fixtureResults=(scenario,query)=>{
    const text=query.replaceAll('&','&amp;').replaceAll('<','&lt;');
    const card=(offset,title,{alternate=false,hidden=false}={})=>{
     const key=String(scenario.id*100+offset);
     const id=isRed?'a913'+key.padStart(20,'0'):'8520'+key.padStart(15,'0');
     const url=(isRed?'/explore/':'/video/')+id+(alternate?'?from=related':'');
     return `<section class="${isRed?'note-item':'search-result-card'}"${hidden?' hidden':''}><a class="title" href="${url}">${title}</a></section>`;
    };
    const recommended='<aside aria-label="推荐">'+card(90,text+' 推荐')+'</aside>';
    if(scenario.kind==='pending')return respond(header+'<main aria-busy="true"><p>搜索结果正在加载</p></main>');
    if(scenario.kind==='empty')return respond(header+recommended+'<main><p class="no-results">没有找到你想要的内容</p></main>');
    const unrelated=card(80,'银杏落叶摄影与海边云彩图集');
    if(scenario.kind==='unmatched')return respond(header+recommended+`<main>${unrelated}</main>`);
    const results=[card(1,text+' 实施清单'),card(1,text+' 同一帖',{alternate:true}),card(2,text+' 成本案例'),
     card(3,text+' 使用经验'),card(4,text+' 常见问题'),card(5,text+' 实际反馈'),unrelated,card(91,text+' 隐藏推荐',{hidden:true})].join('');
    const render=JSON.stringify(results).replaceAll('<','\\u003c');
    return respond(header+recommended+`<main></main><script>setTimeout(()=>document.querySelector('main').innerHTML=${render},${scenario.delay});</script>`);
   };
   // Each isolated test partition serves its entire HTTPS traffic from memory.
   ses.protocol.handle('https', async request => {
    const u=new URL(request.url),pathname=u.pathname;
    if(modes.loggedOut&&['/user/self','/','/explore'].includes(pathname))
     return respond('<nav><button>登录</button></nav><div role="dialog">登录抖音，扫码登录</div>');
    if(['/unintended-question','/search_result_ai'].includes(pathname)){modes.questions++;return respond('测试问答入口');}
    if(isRed&&modes.questionOnly&&pathname==='/explore')return respond('<div class="side-bar side-bar-ai"><ul><li class="user side-bar-component"><a class="link-wrapper" href="/user/profile/own-red">我</a></li></ul></div>'
     +'<div><textarea placeholder="搜索"></textarea><button class="wendian-btn" onclick="location.href=\'/unintended-question\'">问点</button></div>'
     +'<script>document.querySelector("textarea").onkeydown=e=>{if(e.key==="Enter")location.href="/unintended-question"}</script>');
    if(isRed&&pathname==='/explore/abcdef1234567890abcdef12'){
     const link='/search_result?keyword='+encodeURIComponent(encodeURIComponent('库存'))+'&amp;type=54&amp;source=web_note_detail_r10';
     return respond(header+`<main id="noteContainer"><p>当前原帖</p><a href="${link}" target="_blank">库存</a></main>`);
    }
    if(pathname==='/user/self') return respond('<div data-e2e="user-detail"><div data-e2e="user-info"><h1>视频样本账号</h1><p>抖音号：sample_video</p></div></div>');
    if(pathname==='/'||pathname==='/explore') return respond(header+'<main>平台首页</main>');
    if (pathname.startsWith('/video/')) {
     const page = '<!doctype html><meta charset=utf-8><title>本地视频</title><body data-rpa-fixture="yes">'
       + '<main data-e2e="video-detail" style="height:1200px"><section data-e2e="comment-panel">'
       + '<div id="comment-scroller" data-e2e="comment-list" style="height:240px;overflow-y:auto">'
       + '<div data-e2e="comment-item" data-comment-id="fixture-comment" style="height:760px">'
       + '<a class="user-name" href="/user/sample">样本用户</a><span data-e2e="comment-text">可否记录库存？</span></div></div></section></main>'
       + '<script>const scroller=document.querySelector("#comment-scroller");'
       + 'scroller.addEventListener("scroll",()=>{const item=scroller.firstElementChild;'
       + 'item.dataset.commentId="next-fixture-comment";item.querySelector("span").textContent="第二屏的真实 DOM 评论";},{once:true});</script>';
     return new Response(page, {headers:{'Content-Type':'text/html;charset=UTF-8'}});
    }
    if (!(pathname.startsWith('/search')||pathname.startsWith('/jingxuan/search/'))) return new Response('', {status:404});
    if(isRed&&u.searchParams.get('source')==='web_note_detail_r10'){
     modes.noteReferrer=request.headers.get('referer')||request.referrer;
     return respond(header+'<main><section class="note-item"><a href="/explore/123456789012345678901234">库存管理的普通笔记</a></section></main>');
    }
    const query=isRed?u.searchParams.get('keyword'):decodeURIComponent(pathname.split('/search/')[1]);
    const scenario=modes.matrix?.get(query);
    if(scenario){modes.matrixRequests.push([query,account.platform]);return fixtureResults(scenario,query);}
    if(query==='空白词')return respond(header+'<main>请求处理中</main>');
    if(query==='空结果')return respond(header+'<main><p class="no-results">没有找到你想要的内容</p></main>');
    if(query==='登录已过期')return respond(header+'<div role="dialog">请扫码登录</div>');
    if(query==='已受限')return respond(header+'<div role="dialog">请完成安全验证</div>');
    if(query==='账户提示')return respond(header+'<div role="alert">你的账号因违规，已被限制使用</div>');
    if(query==='频次提示')return respond(header+'<div role="status">访问频繁，请稍后再试</div>');
    if(query==='搜索提示')return respond(header+'<main><p>暂时无法搜索，请稍后再试</p></main>');
    requests.push(account.id);
    peak = Math.max(peak, ++activeRequests);
    if (activeRequests === 2) both.resolve();
    const timer = setTimeout(both.resolve, 2000);
    try { await both.promise; } finally { clearTimeout(timer); activeRequests--; }
    const href = isRed?'/explore/123456789012345678901234':'/video/1234567890123456789';
    const unrelated = isRed?'/explore/aaaaaaaaaaaaaaaaaaaaaaaa':'/video/9876543210987654321';
    const card = '<section class="'+(isRed?'note-item':'search-result-card')+'"><a href="'+href+'">库存管理作品 '+account.id+'</a></section>';
    return respond('<title>本地搜索样本</title>'+header+'<aside><a href="'+unrelated+'">非搜索区推荐</a></aside>'
     +'<main><a style="visibility:hidden" href="'+unrelated+'">尚未渲染</a></main>'
     +'<script>setTimeout(()=>document.querySelector("main").innerHTML='+JSON.stringify(card)+',1250)</script>');
   });
  }
  if (matrixMode) {
   if (globalThis.rpaTest.window.isVisible()) throw new Error('串行搜索测试窗口出现在前台');
   return;
  }
  const summary = await service.call('campaign_search', {
   campaignId:'fixture', profileId:'local-red', parallelProfileId:'local-video'
  });
  const frameSize='({width:innerWidth,height:innerHeight,hit:!!document.elementFromPoint(16,20)})';
  const nativeWorker=await service.automationExecutor.browser.get(accounts[1]);
  return {
   peak, requests, status:summary.status, posts:summary.posts, platforms:summary.platforms,
   active:browser.active, savedActive:store.data.activeProfileId,
   views:await Promise.all([...browser.views.entries()].map(async([id,{view,wc}]) => ({
    id, shown:view.getVisible(), width:view.getBounds().width, url:wc.getURL(),
    frame:await wc.executeJavaScript(frameSize)
   }))),
   background:{shown:nativeWorker.worker.isVisible(),frame:await nativeWorker.wc.executeJavaScript(frameSize)},
   works:store.data.acquisition.posts.map(p => [p.platform,p.title]).sort()
  };
 }, matrixMode);
 if (matrixMode){
  const {runSearchMatrix}=await import('./search-matrix.fixture.mjs');
  return await runSearchMatrix(app, paths.data, scenarios);
 } else {
  await verifyParallelFlow(app, page, result);
 }
} finally {
 if (app) await app.close();
 if (path.dirname(fixture) !== cache || !path.basename(fixture).startsWith('search-electron-')) throw new Error('无效测试目录');
 await fs.rm(fixture, {recursive:true, force:true, maxRetries:5, retryDelay:200});
}

}

async function verifyParallelFlow(app, page, result) {
 assert.equal(result.peak, 2);
 assert.deepEqual(result.requests.sort(), ['local-red','local-video']);
 assert.equal(result.status, 'completed', JSON.stringify({platforms:result.platforms,views:result.views}));
 assert.equal(result.posts, 2);
 assert.deepEqual(result.works, [['douyin','库存管理作品 local-video'],['xhs','库存管理作品 local-red']]);
 assert.equal(result.active,'prior');
 assert.equal(result.savedActive,'prior');
 assert.deepEqual(result.views.filter(v => v.shown).map(v => v.id), []);
 for (const v of result.views) {
  assert.ok(v.width>0&&v.frame.width>0&&v.frame.height>0&&v.frame.hit,'hidden tab renderer viewport: '+v.id);
 }
 assert.equal(result.background.shown,false);
 assert.ok(result.background.frame.width>0&&result.background.frame.height>0&&result.background.frame.hit,'campaign background renderer viewport');
 assert.match(result.views.find(v => v.id === 'local-red').url, /xiaohongshu\.com\/search_result/);
 assert.match(result.views.find(v => v.id === 'local-video').url, /douyin\.com\/jingxuan\/search\//);
 await page.getByRole('button', {name:'内置浏览器', exact:true}).click();
 await page.locator('.browser-panel').waitFor({state:'visible'});
 const foreground = await app.evaluate(async () => {
  const {browser, service, store} = globalThis.rpaTest;
  const shown = () => [...browser.views].filter(([,s]) => s.view.getVisible()).map(([id]) => id);
  for (let i = 0; !shown().length && i < 80; i++) await new Promise(resolve => setTimeout(resolve,25));
  const before = shown();
  const summary = await service.call('campaign_search',{
   campaignId:'fixture', profileId:'local-red', parallelProfileId:'local-video'
  });
  const post = store.data.acquisition.posts.find(p => p.profileId === 'local-video');
  const collected = await service.call('post_collect',{
   profileId:post.profileId,postId:post.id,engine:'browser',limit:2
  });
  const record=store.data.acquisition.history.find(row=>row.kind==='comments'&&row.postIds?.includes(post.id));
  return {before, after:shown(), active:browser.active, savedActive:store.data.activeProfileId,
   status:summary.status, comments:collected.comments.map(c => c.text), refs:record?.commentRefs?.length};
 });
 assert.deepEqual(foreground, {
  before:['prior'],after:['prior'],active:'prior',savedActive:'prior',status:'completed',comments:['可否记录库存？','第二屏的真实 DOM 评论'],refs:2
 });
 const edgeCases=await app.evaluate(async()=>{
  const {browser,store}=globalThis.rpaTest;
  const red=store.data.profiles.find(p=>p.id==='local-red');
  const signal=new AbortController().signal;
  const timed=async fn=>{
   const began=Date.now();
   try{const value=await fn();return {result:value.searchState??value.status,ms:Date.now()-began};}
   catch(error){
    const layout=await browser.evaluate(red,()=>({width:innerWidth,height:innerHeight,main:document.querySelector('main')?.innerText?.slice(0,70),dialog:document.querySelector('[role=dialog]')?.innerText?.slice(0,70)}));
    return {result:error.code,ms:Date.now()-began,diagnostics:error.searchDiagnostics,layout};
   }
  };
  browser.config.acquisition.searchReadyTimeoutMs=900;
  const empty=await timed(()=>browser.searchPlatformPage(red,'空结果',signal));
  const uncertain=await timed(()=>browser.searchPlatformPage(red,'空白词',signal));
  const expired=await timed(()=>browser.searchPlatformPage(red,'登录已过期',signal));
  const resetPage=async()=>{const {wc}=await browser.get(red);await wc.loadURL('https://www.xiaohongshu.com/explore');};
  await resetPage();
  const gate=await timed(()=>browser.searchPlatformPage(red,'已受限',signal));
  await resetPage();
  const restricted=await timed(()=>browser.searchPlatformPage(red,'账户提示',signal));
  const restrictedCheck=await timed(()=>browser.verifySearchSession(red,signal));
  await resetPage();
  const limited=await timed(()=>browser.searchPlatformPage(red,'频次提示',signal));
  await resetPage();
  const unavailable=await timed(()=>browser.searchPlatformPage(red,'搜索提示',signal));
  const hidden=browser.replyWorker();
  let background;
  try{
   hidden.config.acquisition.searchReadyTimeoutMs=4500;
   const session=await hidden.verifySearchSession(red,signal);
   const result=await hidden.searchPlatformPage(red,'库存',signal);
   background={session:session.status,found:result.posts.length,title:result.posts[0]?.title};
  }finally{await hidden.closeAll();}
  const fixture=globalThis.rpaTest.nativeSearchFixture;
  await resetPage();
  const aiRedirect=await timed(()=>browser.searchPlatformPage(red,'AI误跳',signal));
  fixture.modes.questionOnly=true;
  await resetPage();
  const revisedOwner=await browser.verifySearchSession(red,signal);
  const mixed=await timed(()=>browser.searchPlatformPage(red,'库存',signal));
  const sourceNoteURL='https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12';
  const note=await browser.searchPlatformPage(red,'库存',signal,{sourceNoteURL});
  const noteResult={title:note.posts[0]?.title,referrer:fixture.modes.noteReferrer};
  const questions=fixture.modes.questions;
  fixture.modes.loggedOut=true;
  const douyin=store.data.profiles.find(p=>p.id==='local-video');
  await Promise.all([resetPage(),browser.get(douyin).then(({wc})=>wc.loadURL('https://www.douyin.com/'))]);
  const before=fixture.requests.length, began=Date.now();
  const skipped=await globalThis.rpaTest.service.call('campaign_search',{campaignId:'fixture',profileId:red.id,scope:'both'});
  const logout={status:skipped.status,states:skipped.platforms.map(p=>p.session).sort(),issues:skipped.platforms.map(p=>({platform:p.platform,status:p.status,code:p.failureCode||p.searchIssue})),
   searches:fixture.requests.length-before,ms:Date.now()-began};
  return {empty,uncertain,expired,gate,restricted,restrictedCheck,limited,unavailable,background,aiRedirect,revisedOwner:revisedOwner.status,mixed,noteResult,questions,logout};
 });
 assert.equal(edgeCases.empty.result,'empty',JSON.stringify(edgeCases));
 assert.equal(edgeCases.uncertain.result,'search_not_ready',JSON.stringify(edgeCases));
 assert.equal(edgeCases.expired.result,'login_required',JSON.stringify(edgeCases));
 assert.equal(edgeCases.gate.result,'verification_required',JSON.stringify(edgeCases));
 assert.equal(edgeCases.restricted.result,'account_restricted',JSON.stringify(edgeCases));
 assert.equal(edgeCases.restrictedCheck.result,'account_restricted');
 assert.equal(edgeCases.limited.result,'rate_limited');
 assert.equal(edgeCases.unavailable.result,'access_denied');
 assert.deepEqual(edgeCases.background,{session:'ready',found:1,title:'库存管理作品 local-red'});
 assert.equal(edgeCases.aiRedirect.result,'search_submit_unavailable');
 assert.equal(edgeCases.aiRedirect.diagnostics.popup,'ai_search');
 assert.equal(edgeCases.revisedOwner,'ready');
 assert.equal(edgeCases.mixed.result,'search_submit_unavailable');
 assert.deepEqual(edgeCases.noteResult,{title:'库存管理的普通笔记',referrer:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12'});
 assert.equal(edgeCases.questions,0);
 assert.equal(edgeCases.logout.status,'skipped',JSON.stringify(edgeCases.logout));
 assert.deepEqual(edgeCases.logout.states,['logged_out','logged_out']);
 assert.equal(edgeCases.logout.searches,0);
 assert.ok(edgeCases.logout.ms<3000,'确认登录弹窗后应立即跳过：'+edgeCases.logout.ms);
 console.log(JSON.stringify({checks:'overlap, account partitions, background DOM, foreground visibility', ...result, foreground}));
 console.log(JSON.stringify(edgeCases));
}
