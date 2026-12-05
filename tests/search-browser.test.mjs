import test from 'node:test';
import assert from 'node:assert/strict';
import {searchPlatformPage,verifySearchSession,searchPopup,captureWorkPopup} from '../src/search-browser.mjs';

function fixture(evaluate) {
 const wc={
  executeJavaScript(source){
   const name=/^\(function (\w+)/.exec(source)?.[1];
   const arg=JSON.parse(source.slice(source.lastIndexOf(')(')+2,-1));
   return Promise.resolve(evaluate(name,arg));
  },
  insertText:async()=>{},getURL:()=>'https://www.douyin.com/search/second',getTitle:()=>'第二个关键词'
 };
 return {config:{acquisition:{searchReadyTimeoutMs:2400}},get:async()=>({wc})};
}

test('取消会立即结束还在等待网页响应的搜索',async()=>{
 const browser=fixture(()=>new Promise(()=>{})), controller=new AbortController();
 const timeout=AbortSignal.timeout(700);
 const pending=searchPlatformPage(browser,{platform:'douyin'},'word',controller.signal);
 const abortTimer=setTimeout(()=>controller.abort(),20);
 try{
  await assert.rejects(Promise.race([pending,new Promise((_,reject)=>timeout.addEventListener('abort',()=>reject(new Error('等待取消超时')),{once:true}))]),{name:'AbortError'});
 }finally{clearTimeout(abortTimer);}
});

test('同一搜索页换词只收本次词新出现的卡片',async()=>{
 let submitted=false;
 const prior={id:'1',title:'原搜索词的结果'}, latest={id:'2',title:'本次关键词'};
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return submitted?[prior,latest]:[prior];
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true};}
  return {ready:true,matches:submitted,documentTime:100};
 });
 const result=await searchPlatformPage(browser,{platform:'douyin'},'second',new AbortController().signal);
 assert.deepEqual(result.posts,[latest]);
});

test('抖音核验账号留在本人主页时，从平台首页提交关键词',async()=>{
 const home='https://www.douyin.com/',query='客房保洁';
 for(const [ownerRoute,documentRoute] of [['/user/self','user/self'],['/user/MS4fixture-owner','other']]){
  let url=new URL(ownerRoute,home).href,submissions=0;
  const browser=fixture((name,args)=>{
   if(name==='inspectPostLinks')return submissions?[{id:'12345678',title:'酒店客房保洁'}]:[];
   if(args.focus)return {focused:true};
   if(args.fill)return {filled:true};
   if(args.submit){
    assert.equal(url,home,'本人主页的搜索控件可能属于当前作者');
    submissions++;
    url=home+'search/'+encodeURIComponent(query);
    return {submitted:true};
   }
   return {ready:true,route:submissions?'search':url===home?'home':documentRoute,matches:submissions>0};
  });
  const {wc}=await browser.get();
  Object.assign(wc,{getURL:()=>url,once(){},removeListener(){},async loadURL(target){url=target;}});
  const result=await searchPlatformPage(browser,{platform:'douyin'},query);
  assert.equal(result.posts.length,1);
  assert.equal(submissions,1);
 }
});

test('获客搜索等待与本次关键词相关的卡片，并保留偏题样本数量',async()=>{
 let submitted=false,reads=0,coverClicks=0;
 const query='技术合伙人';
 const unrelated={id:'201',title:'免费的救援模组 #我的世界模组推荐'};
 const relevant={id:'202',title:'招募技术合伙人一起做项目'};
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks'){
   if(!submitted){assert.equal(arg.expectedQuery,undefined);return [];}
   assert.equal(arg.expectedQuery,query);
   return ++reads===1?[unrelated]:[unrelated,relevant];
  }
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true};}
  if(arg.coverAction==='open')coverClicks++;
  return {ready:true,matches:submitted,documentTime:submitted?200:100};
 });
 const result=await searchPlatformPage(browser,{platform:'douyin'},query,undefined,{query,popup:'none',requireRelevant:true});
 assert.deepEqual(result.posts,[relevant]);
 assert.deepEqual(result.quality,{observedPosts:2,observedMatched:1});
 assert.equal(coverClicks,0);
});

test('获客只在确认本次搜索结果后报告偏题，未点击偏题封面',async()=>{
 let submitted=false,coverClicks=0;
 const query='技术合伙人';
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return submitted?[{id:'201',title:'我的世界模组'}]:[];
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true};}
  if(arg.coverAction==='check')return {eligible:true,captions:['我的世界模组']};
  if(arg.coverAction==='open')coverClicks++;
  return {ready:true,matches:submitted,documentTime:submitted?200:100};
 });
 browser.config.acquisition.searchReadyTimeoutMs=620;
 const result=await searchPlatformPage(browser,{platform:'douyin'},query,undefined,{query,popup:'none',requireRelevant:true});
 assert.equal(result.searchState,'unmatched');
 assert.deepEqual(result.posts,[]);
 assert.deepEqual(result.quality,{observedPosts:1,observedMatched:0});
 assert.equal(coverClicks,0);
});

test('同一编号从整卡标签更新为作品正文后重新判断，未显示正文时报告未知',async()=>{
 const q='印刷品色差检测',meta={id:'901',title:q+' 收藏 88',titleSource:'搜索卡片',summary:q};
 for(const hydrate of [false,true]){
  let submitted=false,reads=0;
  const b=fixture((name,arg)=>{
   if(name==='inspectPostLinks')return !submitted?[]:[++reads>1&&hydrate?{...meta,description:q}:meta];
   if(name==='inspectSearchSurface')return {renderedCards:1};
   if(arg.focus)return {focused:true};if(arg.fill)return {filled:true};
   if(arg.submit){submitted=true;return {submitted:true};}
   return {ready:true,matches:submitted,documentTime:submitted?200:100};
  });
  b.config.acquisition.searchReadyTimeoutMs=680;
  const req=searchPlatformPage(b,{platform:'douyin'},q,undefined,{query:q,requireRelevant:true});
  if(hydrate)assert.deepEqual((await req).quality,{observedPosts:1,observedMatched:1});
  else await assert.rejects(req,e=>e.code==='search_not_ready'&&e.searchDiagnostics.observedUnreadable===1);
 }
});

test('新文档返回同一帖子时两个主题均可命中，由业务层去重',async()=>{
 let submitted=false;
 const repeated={id:'1',title:'同时符合两个关键词'};
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return [repeated];
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true};}
  return {ready:true,matches:submitted,documentTime:submitted?200:100};
 });
 const result=await searchPlatformPage(browser,{platform:'douyin'},'second',new AbortController().signal);
 assert.deepEqual(result.posts,[repeated]);
});

test('结果页显示卡片但没有可核实链接时，保留卡片与链接的独立计数',async()=>{
 let submitted=false;
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return [];
  if(name==='inspectSearchSurface')return {renderedCards:2,visibleMedia:2,visibleFrames:0,selectors:{},hits:[]};
  if(arg.focus)return {focused:true};if(arg.fill)return {filled:true};if(arg.submit){submitted=true;return {submitted:true,method:'button'};}
  return {ready:true,matches:submitted,documentTime:100,empty:submitted};
 });
 browser.config.acquisition.searchReadyTimeoutMs=180;
 await assert.rejects(searchPlatformPage(browser,{platform:'douyin'},'second',new AbortController().signal),error=>{
  assert.match(error.message,/作品|卡片/u);assert.equal(error.searchDiagnostics.visibleCards,2);
  assert.equal(error.searchDiagnostics.verifiedLinks,0);assert.equal(error.searchDiagnostics.surface.renderedCards,2);return true;
 });
});

test('页面明确显示无搜索结果且没有卡片时结束等待',async()=>{
 let submitted=false,reads=0;
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return [];
  if(name==='inspectSearchSurface'){reads++;return {renderedCards:0};}
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true,method:'button'};}
  return {ready:true,matches:submitted,empty:submitted,documentTime:100};
 });
 const result=await searchPlatformPage(browser,{platform:'douyin'},'second',new AbortController().signal);
 assert.equal(result.searchState,'empty');
 assert.deepEqual(result.posts,[]);
 assert.equal(reads,1);
});

test('综合页等待后仅切换一次，确认视频分栏选中才返回其作品',async()=>{
 let submitted=false,switches=0,focusChecks=0,reads=0;
 const post={id:'200',url:'https://www.douyin.com/video/200',title:'视频分栏的预约作品'};
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks'){reads++;return focusChecks>1?[post]:[];}
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true,method:'button'};}
  if(arg.videoResults){switches++;return {switched:true};}
  if(arg.verifyVideo)focusChecks++;
  return {ready:true,matches:submitted,videoActive:focusChecks>1,documentTime:100};
 });
 browser.config.acquisition.searchReadyTimeoutMs=1200;
 const result=await searchPlatformPage(browser,{platform:'douyin'},'second',new AbortController().signal);
 assert.deepEqual(result.posts,[post]);
 assert.equal(switches,1);
 assert.equal(focusChecks,2);
 assert.ok(reads>=2);
});

test('综合页出现无链接封面时仍优先尝试视频分栏，并返回可核实的原帖',async()=>{
 let submitted=false,switched=false,switches=0,coverClicks=0;
 const post={id:'202',url:'https://www.douyin.com/video/202',title:'咖啡店选址'};
 const query='咖啡店选址';
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return switched?[post]:[];
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;return {submitted:true};}
  if(arg.videoResults){switched=true;switches++;return {switched:true};}
  if(arg.coverAction==='check')return {eligible:true,captions:[query]};
  if(arg.coverAction==='open'){coverClicks++;return {clicked:false};}
  return {ready:true,matches:submitted,videoActive:switched,documentTime:100};
 });
 browser.config.acquisition.searchReadyTimeoutMs=1800;
 const result=await searchPlatformPage(browser,{platform:'douyin'},query,undefined,{query,requireRelevant:true,popup:'none'});
 assert.equal(result.searchState,'results');assert.deepEqual(result.posts,[post]);
 assert.equal(switches,1);assert.equal(coverClicks,0);
});

async function runCover(mode){
 const origin='https://www.douyin.com/video/7001/search/second?type=general';
 const target=mode==='popup'?'https://www.douyin.com/note/8002':origin+'&modal_id=8002';
 const step={query:'second',popup:'none'},controller=new AbortController();
 const calls={clicks:0,forwards:[],backs:0};
 let clickedAt=0;
 let current='https://www.douyin.com/jingxuan',submitted=false,requestedVideo=false;
 const browser=fixture((name,arg)=>{
  if(name==='inspectPostLinks')return [];
  if(name==='inspectResultPermalink'){
   if(!mode.startsWith('dialog'))return {views:0,links:[]};
   const playerReady=mode!=='dialog-late'||Date.now()-clickedAt>=1160;
   const links=(calls.clicks&&playerReady)||mode==='dialog-prior'?[target]:[];
   if(calls.clicks&&mode==='dialog-ambiguous')links.push('https://www.douyin.com/video/8003');
   return {views:links.length?1:0,links};
  }
  if(arg.focus)return {focused:true};
  if(arg.fill)return {filled:true};
  if(arg.submit){submitted=true;current=origin;return {submitted:true,method:'button'};}
  if(arg.videoResults&&mode==='tab-not-ready'){
   assert.equal(requestedVideo,false);requestedVideo=true;return {switched:true};
  }
  if(arg.coverAction==='check')return {eligible:true};
  if(arg.coverAction==='open'){
   calls.clicks++;
   clickedAt=Date.now();
   if(mode==='popup'||mode==='cancel'){
    assert.equal(captureWorkPopup(step,target,'douyin'),true);
    if(mode==='cancel')controller.abort();
   }else if(!mode.startsWith('dialog'))current=target;
   return {clicked:true,title:'预约排班'};
  }
  if(arg.gateOnly)return {gate:null,route:current===origin?'search':'other'};
  if(arg.workDetail)return mode==='limited'?{gate:'rate_limited'}:{url:current,title:'官网作品详情',ready:true};
  return {ready:true,matches:submitted,documentTime:100};
 });
 const {wc}=await browser.get();
 wc.getURL=()=>current;
 wc.loadURL=async url=>{calls.forwards.push(url);current=url;};
 wc.navigationHistory={getActiveIndex:()=>1,getEntryAtIndex:()=>({url:mode==='replace'?'https://www.douyin.com/jingxuan':origin}),goBack(){calls.backs++;current=origin;}};
 browser.config.acquisition.searchReadyTimeoutMs=1500;
 const promise=searchPlatformPage(browser,{platform:'douyin'},'second',controller.signal,step);
 return {promise,origin,target,calls,step};
}

test('同页作品弹层和官网详情新窗都只打开一次，并用准确的历史记录回到本次搜索',async()=>{
 await Promise.all(['same','popup','replace'].map(async mode=>{
  const {promise,origin,target,calls,step}=await runCover(mode);
  const page=await promise;
  assert.equal(page.searchOriginURL,origin);assert.equal(page.searchState,'partial');
  assert.equal(page.url,mode==='replace'?target:origin);
  assert.deepEqual(page.posts.map(p=>[p.id,p.url,p.title]),[['8002',target,'预约排班']]);
  assert.equal(calls.clicks,1);assert.equal(calls.backs,mode==='replace'?0:1);
  assert.deepEqual(calls.forwards,mode==='popup'?[target]:[]);
  assert.equal(step.coverNavigation,undefined);
 }));
});

test('同网址新打开的详情只能采纳一个可见原作品链接，已有或冲突的链接不入库',async()=>{
 await Promise.all(['dialog','dialog-prior','dialog-ambiguous'].map(async mode=>{
  const {promise,origin,target,calls}=await runCover(mode);
  if(mode==='dialog'){
   const page=await promise;
   assert.equal(page.url,origin);assert.equal(page.posts[0].url,target);assert.equal(page.posts[0].id,'8002');
  }else await assert.rejects(promise,error=>{
   assert.equal(error.code,'search_not_ready');
   const stats=error.searchDiagnostics.surface.cover;
   assert.equal(stats.linksBefore,mode==='dialog-prior'?1:0);
   assert.equal(stats.freshWorkLinks,mode==='dialog-prior'?0:2);
   return true;
  });
  assert.equal(calls.clicks,1);assert.deepEqual(calls.forwards,[]);assert.equal(calls.backs,0);
 }));
});

test('播放器接近截止时间才出现作品链接时，仍会再核对一次相同作品',async()=>{
 const {promise,calls}=await runCover('dialog-late');
 assert.equal((await promise).posts[0].id,'8002');
 assert.equal(calls.clicks,1);
});

test('视频分栏未切换成功时，仍可从原本次搜索页核实一个封面',async()=>{
 const {promise,origin,calls}=await runCover('tab-not-ready');
 const page=await promise;
 assert.equal(page.searchOriginURL,origin);assert.equal(page.searchState,'partial');
 assert.equal(page.posts[0].id,'8002');assert.equal(calls.clicks,1);
});

test('封面访问遇到限流或取消就结束，不打开下一个封面或重试',async()=>{
 await Promise.all(['limited','cancel'].map(async mode=>{
  const {promise,calls,step}=await runCover(mode);
  await assert.rejects(promise,mode==='limited'?{code:'rate_limited'}:{name:'AbortError'});
  assert.deepEqual(calls,{clicks:1,forwards:[],backs:0});assert.equal(step.coverNavigation,undefined);
 }));
});

test('封面弹窗只能接收普通官方作品导航，换词、外站及原背景作品均排除',()=>{
 const source='https://www.douyin.com/video/7001/search/second?type=general';
 for(const address of ['https://offsite.invalid/video/8002','https://www.douyin.com/video/7001','https://www.douyin.com/jingxuan/search/different?modal_id=8002']){
  const step={query:'second',coverNavigation:{source}};
  assert.equal(captureWorkPopup(step,address,'douyin'),true);
  assert.equal(step.coverNavigation.popupURL,undefined);
 }
 assert.equal(captureWorkPopup({query:'second'},'https://www.douyin.com/video/8002','douyin'),false);
});

test('已有绑定但当前本人页面无法提供可比字段时跳过',async()=>{
 const browser={get:async()=>({}),config:{},readDouyinSelf:async()=>({profile:{publicHandle:'public_sample'}})};
 const result=await verifySearchSession(browser,{platform:'douyin',publicId:'MS4fixture'},new AbortController().signal);
 assert.equal(result.status,'unverified');
});

test('只有本平台本次关键词的新窗口接回当前搜索视图',()=>{
 assert.equal(searchPopup('https://www.douyin.com/search/'+encodeURIComponent('奶茶'),'douyin','奶茶'),'target');
 assert.equal(searchPopup('https://www.douyin.com/jingxuan/search/'+encodeURIComponent('奶茶'),'douyin','奶茶'),'target');
 for(const kind of ['video','note']){
  const nested='https://www.douyin.com/'+kind+'/123456789/search/'+encodeURIComponent('奶茶');
  assert.equal(searchPopup(nested+'?type=general','douyin','奶茶'),'target');
  assert.equal(searchPopup(nested+'?type=video','douyin','咖啡'),'other');
  assert.equal(searchPopup(nested+'?modal_id=555','douyin','奶茶'),'other');
  assert.equal(searchPopup(nested+'/extra','douyin','奶茶'),'other');
 }
 assert.equal(searchPopup('https://www.douyin.com/video/abc/search/tea','douyin','tea'),'other');
 assert.equal(searchPopup('https://www.douyin.com/jingxuan/search/'+encodeURIComponent('其他')+'?x=奶茶','douyin','奶茶'),'other');
 assert.equal(searchPopup('https://www.douyin.com/search/'+encodeURIComponent('咖啡'),'douyin','奶茶'),'other');
 assert.equal(searchPopup('https://unrelated.example/search/'+encodeURIComponent('奶茶'),'douyin','奶茶'),'outside');
 assert.equal(searchPopup('about:blank','douyin','奶茶'),'blank');
 assert.equal(searchPopup('https://www.douyin.com/login','douyin','奶茶'),'login');
 assert.equal(searchPopup('https://www.douyin.com/security/verify','douyin','奶茶'),'verification');
});

test('按关键词搜索应等综合结果完成首屏加载，再决定是否切到视频栏',async()=>{
  let submittedAt=0,switched=false;
  const query='技术合伙人', relevant={id:'710',title:'给项目找技术合伙人'};
  const browser=fixture((name,arg)=>{
    if(name==='inspectPostLinks')return submittedAt&&!switched&&Date.now()-submittedAt>=950?[relevant]:[];
    if(arg.focus)return {focused:true};
    if(arg.fill)return {filled:true};
    if(arg.submit){submittedAt=Date.now();return {submitted:true};}
    if(arg.videoResults){switched=true;return {switched:true};}
    return {ready:true,matches:Boolean(submittedAt),videoActive:switched,documentTime:submittedAt?200:100};
  });
  const page=await searchPlatformPage(browser,{platform:'douyin'},query,undefined,{query,requireRelevant:true});
  assert.deepEqual(page.posts,[relevant]);assert.equal(switched,false);
});
