import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test,{before,after} from 'node:test';
import {chromium} from 'playwright';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import {advanceSearchResults,releaseSearchResults,searchPlatformPage} from '../src/search-browser.mjs';

let chrome;
before(async()=>{
 const installed=await fs.access(chromium.executablePath()).then(()=>true,()=>false);
 chrome=await chromium.launch({channel:installed?'chromium':'msedge'});
});
after(async()=>{await chrome?.close();});
const query='酒店客房保洁',origin='https://www.douyin.com';
const card=(id,title)=>'<li><a href="/video/'+id+'"><span class="title">'+title+'</span></a></li>';
const first=card(7731,query+'清洁检查'),other=card(7732,'周末去海边'),later=card(7733,query+'布草交接');
async function fixture(t,{interrupted=false,limit=false,unreadable=false,irrelevant=false,videoTab=false,loading='immediate',timeout=1400}={}){
 const page=await chrome.newPage({serviceWorkers:'block'}),requests=[];
 t.after(()=>page.close());
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());assert.equal(u.origin,origin);requests.push(u.pathname);
  const home='<form onsubmit="event.preventDefault(); location.href=\'/search/\'+encodeURIComponent(this.q.value)"><input name=q type=search data-e2e="searchbar-input"><button data-e2e="searchbar-button">搜索</button></form>';
  const firstCard=irrelevant?card(7731,'酒店客房换床采购'):first;
  const initial=unreadable?(firstCard+other).replaceAll('class="title"','class="plain"'):firstCard+other;
  const list='<style>#works{height:160px;overflow:auto}li{height:120px}li a{display:block;height:100%}</style><main><ul id="works" data-e2e="search-result-list">'+initial+'</ul></main><aside style="height:3000px">'+card(7799,query)+'</aside>';
  const tabs=videoTab?'<div role="tablist"><button role="tab" aria-selected="true">综合</button>'+
   '<button role="tab" id="videos">视频</button><button role="tab">用户</button></div>':'';
  const switchVideo=videoTab?'videos.onclick=()=>{document.body.dataset.video="yes";history.replaceState({}, "", location.pathname+"?type=video");works.innerHTML='+JSON.stringify(later)+'};':'';
  const showLoading='works.setAttribute("aria-busy","true");';
  const append='setTimeout(()=>{works.insertAdjacentHTML("beforeend",'+JSON.stringify(firstCard+later)+');works.removeAttribute("aria-busy")},290)';
  const verify='document.body.insertAdjacentHTML("afterbegin",\'<div role="alert">请完成安全验证</div>\')';
  const onScroll=interrupted?(loading==='delayed'?`setTimeout(()=>{${verify}},235)`:verify):{
   immediate:showLoading+append,delayed:`setTimeout(()=>{${showLoading}${append}},235)`,silent:append,afterSample:'',end:''
  }[loading];
  await route.fulfill({contentType:'text/html; charset=utf-8',body:u.pathname==='/'?home:tabs+list+
   '<script>'+switchVideo+'works.addEventListener("scroll",()=>{document.body.dataset.scrolled="yes";'+onScroll+'},{once:true})</script>'});
 });
 await page.goto(origin);
 const config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
 if(loading!=='afterSample')config.browseDelayMs=65;
 config.acquisition.searchReadyTimeoutMs=timeout;
 const cache=fileURLToPath(new URL('../.cache/',import.meta.url)),dir=await fs.mkdtemp(path.join(cache,'search-window-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=await Store.open(dir),profile={id:'video',platform:'douyin',temporary:false};
 store.data.profiles.push(profile);store.data.activeProfileId='video';
 store.data.acquisition.campaigns.push({id:'campaign',keywords:[{query}],searches:[]});
 let appendPending=loading==='afterSample';
 const wc={getURL:()=>page.url(),getTitle:()=>'',insertText:s=>page.keyboard.insertText(s),async executeJavaScript(code){
  const sample=await page.evaluate(code);
  if(appendPending&&sample?.window?.canMove===false&&sample.window.posts?.length){
   appendPending=false;
   await page.evaluate(html=>{setTimeout(()=>document.querySelector('#works').insertAdjacentHTML('beforeend',html),130);},first+later);
  }
  return sample;
 }};
 let advances=0;
 const browser={config,get:async()=>({wc}),verifySearchSession:async()=>({status:'ready'}),
  searchPlatformPage:(p,q,signal,opts,onActivity)=>searchPlatformPage(browser,p,q,signal,{...opts,query:q,popup:'none',onActivity}),
  advanceSearchResults:async(p,previous,q,signal)=>{
   advances++;
   const persisted=JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8'));
   if(!unreadable&&!irrelevant)assert.ok(persisted.acquisition.posts.some(post=>post.url.endsWith('/7731')),'first post saved before scroll');
   return advanceSearchResults(browser,p,previous,q,signal);
  },releaseSearchResults};
 const service=new RpaService(store,browser,config);
 const run=()=>service.call('campaign_search',{profileId:'video',campaignId:'campaign',scope:'account',query,...(limit?{maxPosts:1}:{})});
 return {page,run,requests,store,dir,advances:()=>advances};
}
test('抖音关键词结果触底后延迟出现第二批，跨屏去重并保存，排除侧边栏',async t=>{
 const f=await fixture(t),result=await f.run();
 assert.deepEqual(result.platforms.map(p=>p.status),['completed']);assert.equal(result.posts,2);
 const persisted=await Store.open(f.dir),data=persisted.data.acquisition;
 assert.deepEqual(data.posts.map(p=>p.url.split('/').at(-1)).sort(),['7731','7733']);
 const sample=data.campaigns[0].searches.at(-1);
 assert.deepEqual([sample.observedPosts,sample.observedMatched],[3,2]);assert.ok(f.advances()>1);
 assert.equal(await f.page.evaluate(()=>scrollY),0);assert.equal(f.requests.length,2);
});
test('抖音触底后加载提示较晚或缺失时仍收录第二批',async t=>{
 for(const loading of ['delayed','silent']){
  const f=await fixture(t,{loading}),result=await f.run();
  const data=(await Store.open(f.dir)).data.acquisition,sample=data.campaigns[0].searches.at(-1);
  assert.equal(result.status,'completed',loading);
  assert.deepEqual(data.posts.map(p=>p.url.split('/').at(-1)).sort(),['7731','7733'],loading);
  assert.deepEqual([sample.observedPosts,sample.observedMatched,f.requests.length],[3,2,2],loading);
  await f.page.close();
 }
});
test('抖音使用桌面默认停顿时也会检查第一次触底探测后才出现的卡片',async t=>{
 const f=await fixture(t,{loading:'afterSample',timeout:4000}),result=await f.run();
 assert.equal(result.status,'completed');assert.equal(result.posts,2);
 assert.deepEqual((await Store.open(f.dir)).data.acquisition.posts.map(p=>p.url.split('/').at(-1)).sort(),['7731','7733']);
 assert.equal(f.requests.length,2);
});
test('抖音触底复核期间遵守稍后出现的验证，并可结束真正没有新结果的末屏',async t=>{
 const gated=await fixture(t,{interrupted:true,loading:'delayed'}),stopped=await gated.run();
 assert.equal(stopped.status,'blocked');assert.equal(stopped.posts,1);assert.equal(gated.advances(),1);
 assert.equal((await Store.open(gated.dir)).data.acquisition.campaigns[0].searches.at(-1).reason,'verification_required');
 await gated.page.close();
 const end=await fixture(t,{loading:'end'}),done=await end.run();
 assert.equal(done.status,'completed');assert.equal(done.posts,1);assert.equal(end.advances(),2);assert.equal(end.requests.length,2);
});
test('抖音普通首屏可滚动但存在已核实的视频分栏时，保留原有分栏路径',async t=>{
 const f=await fixture(t,{irrelevant:true,videoTab:true,timeout:3900});
 const result=await f.run();
 assert.equal(result.posts,1);
 assert.deepEqual(await f.page.locator('body').evaluate(n=>[n.dataset.video,n.dataset.scrolled||null]),['yes',null]);
 assert.deepEqual((await Store.open(f.dir)).data.acquisition.posts.map(p=>p.url.split('/').at(-1)),['7733']);
});
test('首屏标题已就绪但都不相关时，及时续读抖音普通结果并持久化下一屏',async t=>{
 const f=await fixture(t,{irrelevant:true,timeout:4200}),started=performance.now();
 const result=await f.run(),elapsed=performance.now()-started;
 t.diagnostic('douyin-batch-ms='+Math.round(elapsed));
 assert.equal(result.posts,1);
 const persisted=await Store.open(f.dir),data=persisted.data.acquisition;
 assert.deepEqual(data.posts.map(p=>p.url.split('/').at(-1)),['7733']);
 const sample=data.campaigns[0].searches.at(-1);
 assert.deepEqual([sample.observedPosts,sample.observedMatched],[3,1]);
 assert.ok(elapsed<3000,'候选已就绪时不应等待整个结果页超时：'+Math.round(elapsed)+'ms');
 assert.equal(f.requests.length,2);
});
test('抖音滚动遇验证仍保存第一批，指定读取一篇时不滚动',async t=>{
 const f=await fixture(t,{interrupted:true});
 const result=await f.run();assert.equal(result.status,'blocked');
 assert.equal(f.advances(),1);assert.equal(f.store.data.acquisition.posts.length,1);
 const interrupted=f.store.data.acquisition.campaigns[0].searches.at(-1);
 assert.deepEqual([interrupted.status,interrupted.reason],['partial','verification_required']);
 await f.page.close();
 const limited=await fixture(t,{limit:true});
 assert.equal((await limited.run()).posts,1);assert.equal(limited.advances(),0);
});
test('首屏链接只有未核实的文字时仍可从后续作品标题判断相关性',async t=>{
 const f=await fixture(t,{unreadable:true});
 const result=await f.run();assert.equal(result.posts,2);
 const sample=f.store.data.acquisition.campaigns[0].searches.at(-1);
 assert.deepEqual([sample.observedPosts,sample.observedMatched,sample.observedUnreadable],[3,2,1]);
});
