// Exercise the normal planner, search form, result reader and save path locally.
// Every attempted HTTPS request in the test account partition is answered here.
import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {partitionFor} from '../src/policy.mjs';
import {Store} from '../src/store.mjs';
import {journeyFixture} from '../scripts/journey-fixture.mjs';
import {pinnedClient} from '../scripts/active-search-check.mjs';
import {topicLanguageCases} from './topic-language-cases.fixture.mjs';
import {industries,cards,scores,cleanPhrase} from './topic-language-audit.mjs';
import topicFields from '../docs/04-工程记录/自定义主题测试词.json' with {type:'json'};

const fixtureParams=new URL(import.meta.url).searchParams;
const diagnostic=fixtureParams.get('diagnostic');
const expanded=fixtureParams.get('extended')||diagnostic,fresh=fixtureParams.get('fresh')||expanded;
const platform=fixtureParams.get('platform')||'xhs',red=platform==='xhs';
assert.ok(red||platform==='douyin');
const dataset=diagnostic?'新增主题检索诊断样本.json':expanded?'跨平台长目标检索样本.json':'新增主题检索样本.json';
const datasets=fresh?JSON.parse(await fs.readFile(new URL('../docs/04-工程记录/'+dataset,import.meta.url),'utf8')):topicLanguageCases;
const dir=process.env.RPA_NAV_FIXTURE,topic=datasets.find(t=>(diagnostic?t.name:t.key)===(fresh||process.env.DEALER_FIXTURE_TOPIC));
assert.ok(dir&&path.isAbsolute(dir)&&topic);
if(diagnostic)Object.assign(topic,{key:topic.name,holdout:[topic.related,topic.unrelated]});
for(const key of ['userData','sessionData','temp'])app.setPath(key,dir);
app.on('window-all-closed',()=>{});await app.whenReady();
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const makeCards=partition=>cards(topic,partition).map((row,index)=>red?row:{...row,id:String(7500000000000000000n+BigInt(index))});
let items=makeCards('holdout');
const form=red?'<div role="search"><input id="search-input" placeholder="搜索"><svg aria-label="搜索笔记" class="search-icon" width="24" height="24"><circle r="7"></circle></svg></div><script>document.querySelector("svg").onclick=()=>location.href="/search_result?keyword="+encodeURIComponent(document.querySelector("input").value)</script>':
 '<form onsubmit="event.preventDefault();location.href=\'/search/\'+encodeURIComponent(this.q.value)"><input name="q" type="search" data-e2e="searchbar-input"><button data-e2e="searchbar-button">搜索</button></form>';
const work=p=>'<section class="'+(red?'note-item':'search-result-card')+'"><a class="title" href="'+(red?'/explore/':'/video/')+p.id+'">'+esc(p.title)+'</a></section>';
try{
 const f=await journeyFixture(dir),p=f.store.data.profiles.find(x=>x.platform===platform);
 p.publicId=red?'1'.repeat(24):'MS4topic_fixture';
 if(!red)p.publicHandle='topic_fixture';
 await f.store.save();
 // The isolated pages commit immediately; bound the wait for an explicit empty outcome.
 Object.assign(f.service.config.acquisition,{searchReadyTimeoutMs:2200,searchSessionTimeoutMs:4500});
 const reader=new EmbeddedBrowser(null,f.service.config,()=>{},{background:true});f.service.browser=reader;
 const api=pinnedClient({url:f.api.origin,token:f.api.token}),ses=session.fromPartition(partitionFor(p));
 const nav=red?'<nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+p.publicId+'">我</a></nav>':'';
 const html=t=>new Response('<!doctype html><meta charset="utf-8">'+nav+t,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
 const navigations=[];let peakReaders=0,peakMiB=0;
 ses.protocol.handle('https',req=>{
  const u=new URL(req.url);
  if(u.origin!==(red?'https://www.xiaohongshu.com':'https://www.douyin.com'))return new Response('',{status:404});
  if(u.pathname===(red?'/explore':'/'))return html(form);
  if(!red&&u.pathname==='/user/self'){
   return html('<link rel="canonical" href="/user/'+p.publicId+'"><main data-e2e="user-detail"><section data-e2e="user-info"><h1>样本账号</h1><p>抖音号：'+p.publicHandle+'</p></section></main>');
  }
  if(red?/^\/search_result\/?$/u.test(u.pathname):u.pathname.startsWith('/search/')){
   navigations.push(red?u.searchParams.get('keyword'):decodeURIComponent(u.pathname.slice(8)));
   const resultScope=red?'class="search-result-container"':'data-e2e="search-result-list"';
   return html('<main '+resultScope+'>'+items.map(work).join('')+work(items[0])+'</main><p>没有更多了</p>');
  }
  return new Response('',{status:404});
 });
 const sample=()=>{peakReaders=Math.max(peakReaders,BrowserWindow.getAllWindows().length);peakMiB=Math.max(peakMiB,Math.ceil(app.getAppMetrics().reduce((s,p)=>s+(p.memory?.workingSetSize||0),0)/1024));};
 app.on('browser-window-created',sample);
 const timer=setInterval(sample,125);
 try{
  const signup=await fetch(f.api.origin+'/api/access/setup',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+f.api.token},body:JSON.stringify({username:'fixture-search',password:'fixture-local-only'})});
  assert.equal(signup.status,200);
  const runs=[];
  for(const mode of fresh?['unnamed','named']:['unnamed','named',...(cleanPhrase(topic)?['narrow']:[]),'separated']){
   const fields=fresh?topic:topicFields.find(t=>t.key===topic.key);
   if(!fresh)assert.equal(fields.industry,industries[topic.key]);assert.equal(fields.goal,topic.goal);
   const partition=mode==='separated'?'followup':'holdout';items=makeCards(partition);
   const name=mode==='unnamed'?'':mode==='named'?topic.name:mode==='separated'?fields.name:cleanPhrase(topic);
   const plan=await api.tool('campaign_plan',{industry:fields.industry,goal:topic.goal,name});
   const initial={name:plan.name,industry:plan.industry,goal:plan.goal,keywords:plan.keywords.map(({query})=>({query})),searches:[]};
   assert.ok(plan.id);const before=navigations.length,requestId=randomUUID();
   const t0=performance.now();
   let response;
   try{
    response=await api.tool('campaign_search',{campaignId:plan.id,profileId:p.id,scope:'account',engine:'browser',serial:true,background:true,collect:false,identifyIntent:false,requestId});
   }catch(error){
    if(!expanded||error.code!=='invalid_query')throw error;
    assert.equal(navigations.length,before);
    runs.push({mode,status:'no_query',query:null,candidates:null,saved:0,...scores(items,[]),elapsedMs:Math.round(performance.now()-t0)});
    continue;
   }
   const elapsedMs=Math.round(performance.now()-t0);
   const stored=(await Store.open(dir)).data.acquisition,rec=stored.history.find(h=>h.id===response.batchId),job=stored.jobs.find(j=>j.requestId===requestId);
   assert.ok(rec?.finishedAt&&job?.recordId===rec.id);assert.ok(rec.campaignIds.includes(plan.id));assert.deepEqual(navigations.slice(before),rec.queries);
   assert.equal(rec.queries.length,1);const c=stored.campaigns.find(x=>x.id===plan.id),stats=c.searches.find(x=>x.batchId===rec.id);
   assert.equal(stats?.observedPosts,items.length,JSON.stringify({status:rec.status,seen:stats?.observedPosts,why:stats?.reason}));
   const saved=stored.posts.filter(x=>x.campaignIds?.includes(c.id)).map(x=>x.id);
   assert.deepEqual(saved.toSorted(),rec.postIds.toSorted());assert.equal(new Set(saved).size,saved.length);assert.equal(stats.observedMatched,saved.length);
   assert.equal(response.posts,saved.length);assert.equal(job.progress.postsFound,saved.length);assert.equal(BrowserWindow.getAllWindows().length,0);
   const ids=saved.map(key=>{assert.match(key,red?/^xhs:[a-f0-9]{24}$/u:/^douyin:\d+$/u);return key.slice(platform.length+1);});
   const sem=scores(items,ids);
   runs.push({mode,initial,partition,query:rec.queries[0],inDropdown:c.keywords.some(w=>w.query===rec.queries[0]),status:rec.status,candidates:stats.observedPosts,saved:saved.length,...sem,
    wrongTitles:items.filter(x=>!x.yes&&ids.includes(x.id)).map(x=>x.title),
    ...(fresh?{elapsedMs,missed:items.filter(x=>x.yes&&!ids.includes(x.id)).map(x=>x.title)}:{})});
  }
  assert.equal(peakReaders,1);assert.ok(peakMiB>0);await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({topic:topic.name,runs,peakReaders,readersAfter:BrowserWindow.getAllWindows().length,peakMiB,...(expanded?{platform}:{})}));
 }finally{clearInterval(timer);app.off('browser-window-created',sample);ses.protocol.unhandle('https');await reader.closeProfileTabs(p);await f.close();}
 app.exit(0);
}catch(e){await fs.writeFile(path.join(dir,'error.txt'),String(e.stack));app.exit(1);}
