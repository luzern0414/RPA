// Exercise one existing Dealer topic using its signed-in desktop and the normal acquisition service.
// This creates a read-only platform batch and keeps only non-account statistics in the receipt.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {_electron as electron} from 'playwright';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
import {callTool} from '../src/client.mjs';
import {publicPostId} from '../src/post-identity.mjs';
import {inspectPostLinks} from '../src/social-dom.mjs';
import {searchControls} from '../src/search-browser.mjs';
import {titleMatcher} from '../src/search-experience.mjs';
if(!process.argv.includes('--run-live'))throw Error('请显式选择 --run-live。');
const root=path.resolve('.');
const env={...storageEnvironment(prepareStorage(storagePaths({root})))};delete env.ELECTRON_RUN_AS_NODE;
const sources=[process.argv.includes('--partner-only')?'douyin-partner':'douyin'];
if(process.argv.includes('--with-partner'))sources.push('douyin-partner');
if(process.argv.includes('--with-author'))sources.push('xhs-author');
const query=process.argv.find(arg=>arg.startsWith('--query='))?.slice(8)||'美容院预约总冲突';
let app;const report={at:new Date().toISOString(),runs:[]};
const evidenceName=()=>`precision-${report.version}-${sources.join('_')}-${report.at.replace(/[:.]/gu,'-')}`;
// Keep structural observations, not account identifiers or full pages.
function readResultShape(query,posts){
  const shown=n=>n.getClientRects().length>0&&getComputedStyle(n).visibility==='visible';
  const inputs=Array.from(document.querySelectorAll('input[data-e2e="searchbar-input"],input[placeholder*="搜"]')).filter(shown);
  const labels=inputs.map(n=>n.value===query?'match':n.value?'different':'empty');
  const sections=[...document.querySelectorAll('.search-result-card')].filter(shown);
  const ancestry=[];
  for(let n=sections[0];n&&ancestry.length<10;n=n.parentElement){
    const semantic=[...n.classList,n.id,n.getAttribute('data-e2e')||''].filter(v=>/^[\w-]*(?:search|result|recommend|feed|scroll|list|panel)[\w-]*$/iu.test(v));
    if(semantic.length)ancestry.push([n.localName,n.id&&'#'+n.id,n.getAttribute('data-e2e'),...n.classList].filter(Boolean).join('.'));
  }
  const markers=(document.body?.innerText||'').split(/\n/u).map(t=>t.trim()).filter(t=>/^(?:搜索结果|相关搜索|为你推荐|猜你喜欢|推荐搜索|没有更多了|暂无搜索结果|换个关键词试试|没有找到相关内容|大家都在搜)$/u.test(t));
  const type=new URLSearchParams(location.search).get('type');
  const player=document.querySelector('.modalPlayer.searchModal');
  const playerDetails=player?{
    video:!!player.querySelector('video'),rendered:shown(player),
    workCaption:player.closest('.sliderVideo')?.querySelector('[data-e2e="video-desc"]')?.innerText?.trim()?.length||0
  }:null;
  return {labels,type,sections:sections.length,ancestry,player:playerDetails,markers:[...new Set(markers)],regions:[...new Set(posts.map(p=>p.resultRegion))],count:posts.length};
}
try{
  const fromSource=process.argv.includes('--source');
  const executablePath=fromSource?path.join(root,'node_modules','electron','dist','electron.exe'):path.join(root,'release','win-unpacked','Dealer.exe');
  app=await electron.launch({executablePath,args:fromSource?[root]:[],cwd:root,env,timeout:22000});
  const page=await app.firstWindow();page.setDefaultTimeout(10000);
  const login=page.getByRole('button',{name:'登录',exact:true});const topicCard=page.locator('.journey-theme-entry').filter({hasText:'美容院'});
  await login.or(topicCard.first()).waitFor();
  if(await login.isVisible())await login.click();
  await topicCard.click();
  const state=await callTool('app_state');report.version=state.version;
  if(process.argv.includes('--review-history')){
    const historical=state.acquisition.posts.filter(p=>p.platform==='douyin'&&p.keywords?.includes(query));
    console.log('历史已收录标题',JSON.stringify(historical.map(p=>(p.title||p.summary||'').slice(0,160))));
  }
  let showing='美容院',priorCards=null;
  assert.ok(!state.acquisition.jobs.some(j=>['running','queued'].includes(j.status)),'工作台正在执行其他任务');
  const health=()=>app.evaluate(({app,BrowserWindow})=>({mib:Math.round(app.getAppMetrics().reduce((n,p)=>n+(p.memory?.workingSetSize||0),0)/1024),readers:BrowserWindow.getAllWindows().filter(w=>!w.isVisible()&&/^https:\/\/(?:www\.)?(?:xiaohongshu|douyin)\.com\//u.test(w.webContents.getURL())).length}));
  for(const source of sources){
    const author=source==='xhs-author',platform=author?'xhs':'douyin';
    const name=source==='douyin-partner'?'创业合伙人':'美容院';
    const topic=state.acquisition.campaigns.find(t=>t.name===name||t.industry===name);assert.ok(topic);
    if(showing!==name){await page.getByRole('button',{name:'全部主题',exact:true}).click();await page.locator('.journey-theme-entry').filter({hasText:name}).first().click();showing=name;}
    const profile=state.profiles.find(p=>p.platform===platform&&!p.temporary&&!p.archived);assert.ok(profile);
    const seedId=author&&topic.searches.findLast(s=>s.source==='public_author_notes'&&s.sourcePostId)?.sourcePostId;
    if(author)assert.ok(seedId);
    const term=author?'美容院':source==='douyin-partner'?'技术合伙人':query;
    const requestId=randomUUID(),start=performance.now();
    let peakMiB=0,maxReaders=0,screen=null,finished=false;
    const seenTitles=new Map(),shapes=new Set(),matches=titleMatcher(term);
    const work=callTool('campaign_search',{campaignId:topic.id,profileId:profile.id,scope:'account',query:term,requestId,serial:true,background:true,engine:'browser',collect:false,...(author?{authorSourcePostId:seedId}:{})}).then(r=>r.status,e=>e.code||'error').finally(()=>{finished=true;});
    while(!finished){
      const m=await health();peakMiB=Math.max(peakMiB,m.mib);maxReaders=Math.max(maxReaders,m.readers);
      if(!author&&process.argv.includes('--review-cards')){
        const observed=await app.evaluate(async({BrowserWindow},{term,script})=>{
          const wc=BrowserWindow.getAllWindows().map(w=>w.webContents).find(w=>{
            try {const u=new URL(w.getURL());return u.origin==='https://www.douyin.com'&&decodeURIComponent(u.pathname).endsWith('/search/'+term)&&!u.searchParams.has('modal_id');}catch{return false;}
          });
          if(!wc)return null;
          try{return await wc.executeJavaScript(script);}catch{return null;}
        },{term,script:`(()=>{const p=(${inspectPostLinks.toString()})(${JSON.stringify({platform:'douyin',searchOnly:true,expectedQuery:term})});const covers=(${searchControls.toString()})({platform:'douyin',query:${JSON.stringify(term)},coverAction:'check',expectedURL:location.href}).captions||[];return {covers,shape:(${readResultShape.toString()})(${JSON.stringify(term)},p),texts:p.map(({id,title})=>[id,title.split(/\\n@/u)[0].slice(0,140)])};})()`});
        if(observed){
          shapes.add(JSON.stringify({...observed.shape,coverTitles:observed.covers.length,coverMatches:observed.covers.filter(matches).length}));
          for(const [id,text] of observed.texts)if(text)seenTitles.set(id,text);
        }
      }
      const learned=await page.locator('.acquisition-progress[data-status="running"]').evaluateAll(panels=>{
        const panel=panels[0],counts=panel?.querySelector('.ap-quality');
        return counts?{counts:counts.textContent,heading:panel.querySelector('.ap-line strong')?.textContent,rows:panel.querySelectorAll('.ap-feed li').length}:null;
      });
      if(learned&&(!screen||learned.rows>screen.rows)){
        const first=!screen;screen=learned;
        if((first||author&&learned.rows>=12&&learned.rows<22)&&process.argv.includes('--screenshot'))await page.locator('.acquisition-progress[data-status="running"]').first().screenshot({path:path.join(root,'.cache',`precision-${state.version}-${source}.png`),timeout:800}).catch(()=>{});
      }
      if(!finished)await new Promise(r=>setTimeout(r,750));
    }
    const returned=await work,ms=Math.round(performance.now()-start);const end=await callTool('app_state');
    const job=end.acquisition.jobs.find(j=>j.requestId===requestId);assert.ok(job);
    const record=end.acquisition.history.find(r=>r.id===job.id),sample=end.acquisition.campaigns.find(c=>c.id===topic.id).searches.findLast(s=>s.batchId===job.id);
    const inventory=new Map(end.acquisition.posts.map(p=>[p.id,p]));const rows=(record?.postIds||[]).map(id=>inventory.get(id));
    assert.ok(rows.every(p=>p&&publicPostId(platform,p.url)));assert.equal(new Set(record?.postIds).size,rows.length);
    const item={source,query:term,status:job.status??returned,reason:job.platforms?.[0]?.failureCode||job.platforms?.[0]?.notice||null,coverStage:job.platforms?.[0]?.searchDiagnostics?.coverStage,queryMs:sample?.elapsedMs,batchMs:ms,candidates:sample?.observedPosts??job.platforms?.[0]?.searchCounts?.candidates??null,matched:sample?.observedMatched??job.platforms?.[0]?.searchCounts?.matched??null,stored:rows.length,added:record?.added??0,verifiedLinks:rows.length,screen,peakMiB,maxReaders,after:await health()};
    item.message=job.message?.split('https://')[0];
    if(shapes.size){
      item.surfaces=[...shapes].map(s=>JSON.parse(s));
      item.overlapWithPrevious=priorCards?[...seenTitles.keys()].filter(id=>priorCards.has(id)).length:null;
      priorCards=new Set(seenTitles.keys());
    }
    report.runs.push(item);console.log(JSON.stringify(item));
    if(seenTitles.size&&process.argv.includes('--review-titles'))console.log('公开结果卡',JSON.stringify([...seenTitles.values()]));
    if(process.argv.includes('--review-titles')&&!author)console.log(JSON.stringify(rows.map(p=>[p.title,p.summary!==p.title?p.summary:''].filter(Boolean).join(' ').slice(0,230))));
  }
} finally {
  if(app)await app.close();
  if(report.version)await fs.writeFile(path.join(root,'.cache',evidenceName()+'.json'),JSON.stringify(report));
}
