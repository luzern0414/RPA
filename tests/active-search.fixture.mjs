import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {journeyFixture} from '../scripts/journey-fixture.mjs';
import {checkActive,pinnedClient} from '../scripts/active-search-check.mjs';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {Store} from '../src/store.mjs';
import {partitionFor} from '../src/policy.mjs';
const dir=process.env.RPA_NAV_FIXTURE;
if(!dir||!path.isAbsolute(dir))throw Error('缺少隔离测试目录');
for(const k of ['userData','sessionData','temp'])app.setPath(k,dir);
app.on('window-all-closed',()=>{});await app.whenReady();
try{
 const f=await journeyFixture(dir),profile=f.store.data.profiles.find(p=>p.platform==='xhs'),a=f.store.data.acquisition;
 const owner='1'.repeat(24),id='f'.repeat(24),query='酒店客房保洁',title='酒店怎样安排客房保洁交接';
 profile.publicId=owner;a.campaigns.push({id:'hotel-check',name:query,keywords:[{query}],searches:[]});await f.store.save();
 const reader=new EmbeddedBrowser(null,f.service.config,()=>{},{background:true});f.service.browser=reader;
 Object.assign(f.service.config.acquisition,{searchReadyTimeoutMs:2200,searchSessionTimeoutMs:4500,searchFailureCooldownMs:5000});
 const ses=session.fromPartition(partitionFor(profile)),api=pinnedClient({url:f.api.origin,token:f.api.token});
 const nav='<nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+owner+'">我</a></nav>';
 const search='<div role="search"><input id="search-input" placeholder="搜索"><svg class="search-icon" aria-label="搜索笔记" width="24" height="24"><circle r="7"></circle></svg></div><script>document.querySelector("svg").onclick=()=>location.href="/search_result?keyword="+encodeURIComponent(document.querySelector("input").value)</script>';
 const compact='<header><div class="input-box"><input id="search-input" class="search-input" type="text" enterkeyhint="search"></div></header><script>document.querySelector("input").addEventListener("keypress",e=>{if(e.isTrusted&&e.key==="Enter")location.href="/search_result?fixture-key=1&keyword="+encodeURIComponent(e.target.value)});</script>';
 const card=(key,text)=>'<section class="note-item"><a class="title" href="/explore/'+key+'">'+text+'</a></section>';
 const html=body=>new Response('<!doctype html><meta charset=utf-8>'+body,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
 let round=0,requests=0,compactRequests=0,staleRequests=0,nestedRequests=0,platformResumes=0,peakReaders=0,peakMiB=0,expectedNavigation=false,observedReturn=false;
 // Independent measurement in the isolated desktop. No site bodies, URLs or identity leave it.
 const trace=(_e,wc)=>{
  if(wc.session!==ses)return;
  const observe=(url,main,canReturn)=>{
   if(!main)return;
   let u;try{u=new URL(url);}catch{return;}
   if(u.origin!=='https://www.xiaohongshu.com')return;
   if(/^\/search_result\/?$/u.test(u.pathname)&&u.searchParams.get('keyword')===query)expectedNavigation=true;
   if(canReturn&&expectedNavigation&&u.pathname==='/explore')observedReturn=true;
  };
  wc.on('did-start-navigation',(e,url,_same,main)=>observe(e.url??url,e.isMainFrame??main,false));
  wc.on('did-redirect-navigation',(e,url,_same,main)=>observe(e.url??url,e.isMainFrame??main,true));
  wc.on('did-navigate',(_e,url)=>observe(url,true,true));
 };
 app.on('web-contents-created',trace);
 ses.protocol.handle('https',req=>{
  const u=new URL(req.url);if(u.origin!=='https://www.xiaohongshu.com')return new Response('',{status:404});
  if(u.pathname==='/explore'&&u.searchParams.has('frame-end'))return html('<p>内嵌框架</p>');
  if(u.pathname==='/explore'&&u.searchParams.has('transition')){
   // The site resumes on its own, without another submit control on this page.
   const target='/search_result?fixture-resume=1&keyword='+encodeURIComponent(query);
   return html(nav+'<main>正在准备结果</main><script>setTimeout(()=>location.replace('+JSON.stringify(target)+'),400)</script>');
  }
  if(u.pathname==='/explore'&&u.searchParams.has('challenge'))return html(nav+'<div role="alert">请完成安全验证</div>'+card('d'.repeat(24),title));
  if(u.pathname==='/explore'){
   let page=round===2?compact:search;
   if(round===4)page=page.replace(/<script>[\s\S]*?<\/script>/u,'');
   if(round===5)page=page.replace('encodeURIComponent(document.querySelector("input").value)','"old-query"');
   if(round===6)page=page.replace('()=>location.href=', '()=>document.body.appendChild(document.createElement("iframe")).src=').replace('"/search_result?keyword="','"/search_result?nested=1&keyword="');
   return html(nav+page);
  }
  const results=/^\/search_result\/?$/u.test(u.pathname);
  if(results&&u.searchParams.get('keyword')==='old-query'){staleRequests++;return Response.redirect(u.origin+'/explore',302);}
  if(results&&u.searchParams.get('keyword')===query&&u.searchParams.has('nested')){nestedRequests++;return Response.redirect(u.origin+'/explore?frame-end=1',302);}
  if(results&&u.searchParams.get('keyword')===query){
   requests++;
   if(u.searchParams.has('fixture-key'))compactRequests++;
   if(round===7&&!u.searchParams.has('fixture-resume'))return Response.redirect(u.origin+'/explore?transition=1',302);
   if(round===8)return Response.redirect(u.origin+'/explore?challenge=1',302);
   if(u.searchParams.has('fixture-resume'))platformResumes++;
   return round===3?Response.redirect(u.origin+'/explore',302):html(nav+'<main class="search-result-container">'+card(id,title)+card(id,title)+card('e'.repeat(24),'客房装饰灯怎么选')+'</main>');
  }
  return new Response('',{status:404});
 });
 const sample=()=>{peakReaders=Math.max(peakReaders,BrowserWindow.getAllWindows().length);const mib=Math.ceil(app.getAppMetrics().reduce((s,p)=>s+(p.memory?.workingSetSize||0),0)/1024);peakMiB=Math.max(mib,peakMiB);return mib;};
 const timer=setInterval(sample,100),runs=[];
 try{
  const options={run:true,topic:query,query,platform:'xhs'};
  const check=()=>checkActive({api,options,sampleMemory:sample,interval:200});
  const before=await check();assert.deepEqual(before.blockers,['login_required']);assert.equal(before.submitted,0);assert.equal(requests,0);
  const normal=await fetch(f.api.origin+'/api/access/setup',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+f.api.token},body:JSON.stringify({username:'fixture-active',password:'local-fixture-32'})});
  assert.equal(normal.status,200);
  for(round=1;round<=8;round++){
   expectedNavigation=false;observedReturn=false;
   const seen=requests;
   if(round>=4&&round<=7){
    const retryAt=Date.parse(f.store.data.searchCooldowns?.xhs);
    assert.ok(retryAt>Date.now(),'应先持久化上轮失败的冷却截止时间');
    const wait=await checkActive({api,options:{...options,run:false}});
    assert.deepEqual(wait.blockers,['search_cooldown']);assert.equal(wait.submitted,0);
    await new Promise(r=>setTimeout(r,Math.max(0,retryAt-Date.now()+75)));
   }
   const res=await check();assert.deepEqual(res.blockers,[],JSON.stringify(res));assert.equal(res.submitted,1);
   const batch=res.batch;assert.ok(batch?.batchVerified,JSON.stringify(res));assert.equal(requests-seen,[1,1,1,0,0,0,2,1][round-1],JSON.stringify(res));
   if(round<=2||round===7){assert.deepEqual([batch.status,batch.candidates,batch.matches,batch.saved,batch.added],['completed',2,1,1,round===1?1:0]);}
   else if(round===8){assert.equal(batch.reason,'verification_required',JSON.stringify(res));assert.equal(batch.status,'blocked');assert.equal(batch.stage,'platform_access');assert.equal(batch.saved,0);assert.equal(batch.candidates,null);}
   else{assert.equal(batch.status,'failed',JSON.stringify(res));assert.ok(['search_not_ready','search_navigation_failed'].includes(batch.reason));assert.equal(batch.saved,0);assert.equal(batch.searchPage?.route,'home');
    if(round>=4){assert.notEqual(batch.searchPage.returnedHome,true,'无当前关键词主文档导航时不能报告回跳');assert.notEqual(batch.reason,'search_navigation_failed','其他词或子框架不能构成本次主文档回跳');}
    assert.equal(batch.candidates,null,'结果页未核实时不能填零');}
   const stored=(await Store.open(dir)).data.acquisition.posts.filter(p=>p.campaignIds?.includes('hotel-check'));assert.deepEqual(stored.map(p=>p.id),['xhs:'+id]);
   assert.equal(expectedNavigation,round<=3||round>=7);assert.equal(observedReturn,round===3||round>=7);
   assert.equal(staleRequests,round>=5?1:0);assert.equal(nestedRequests,round>=6?1:0);assert.equal(platformResumes,round>=7?1:0);
   assert.equal(compactRequests,0,'无可核实的普通提交控件时，不使用回车处理器');
   const readersAfter=BrowserWindow.getAllWindows().length;assert.equal(readersAfter,0);runs.push({...batch,resultRequests:requests-seen,observedReturn,readersAfter});
  }
  const distinguished=runs[2].reason==='search_navigation_failed'&&runs[2].searchPage.startedForTerm===true&&runs[2].searchPage.returnedHome===true;
  assert.equal(peakReaders,1);await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({runs,peakMiB,peakReaders,requests,staleRequests,nestedRequests,ordinaryRedirectDistinguished:distinguished}));
 }finally{clearInterval(timer);app.off('web-contents-created',trace);ses.protocol.unhandle('https');await reader.closeProfileTabs(profile);await f.close();}
 app.exit(0);
}catch(e){await fs.writeFile(path.join(dir,'error.txt'),String(e.stack));app.exit(1);}
