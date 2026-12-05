import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {partitionFor} from '../src/policy.mjs';
const dir=process.env.RPA_NAV_FIXTURE;
if(!dir||!path.isAbsolute(dir))throw Error('缺少隔离测试目录');
app.setPath('userData',dir);app.setPath('sessionData',dir);app.setPath('temp',dir);
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 const outcomes={};
 try{
  for(const mode of ['ordinary','gate','absent','cancel']){
   const browser=new EmbeddedBrowser(null,{actionTimeoutMs:4000,navigationTimeoutMs:8500,acquisition:{searchReadyTimeoutMs:1200}},()=>{},{background:true});
   const p={id:'form-'+mode,platform:'douyin',temporary:true},ses=session.fromPartition(partitionFor(p));
   const query='印刷订单报价',reply=html=>new Response('<!doctype html><meta charset="utf-8">'+html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
   const controller=new AbortController();let homes=0,submissions=0,lastQuery,slow=false,started=false;
   ses.protocol.handle('https',async request=>{
    const u=new URL(request.url);
    if(u.pathname==='/'){
     homes++;
     return reply((mode==='absent'?'':'<header role="search"><input id="search-input" placeholder="搜索"><button onclick="location.href=\'/search/\'+encodeURIComponent(document.querySelector(\'input\').value)">搜索</button></header>')+
      (mode==='gate'?'<script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend",\'<div role="dialog">请完成安全验证</div>\'),750)</script>':'')+(mode==='absent'?'':'<img src="/slow.png">'));
    }
    if(u.pathname==='/slow.png'){
     started=true;if(mode==='cancel')setTimeout(()=>controller.abort(),160);
     await new Promise(r=>setTimeout(r,2800));slow=true;
     return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7CYAAAAASUVORK5CYII=','base64'),{headers:{'content-type':'image/png'}});
    }
    if(u.pathname.startsWith('/search/')){
     submissions++;lastQuery=decodeURIComponent(u.pathname.slice(8));
     return reply('<main><section class="search-result-card"><a class="title" href="/video/12345678">印刷厂的订单如何报价</a></section></main>');
    }
    return new Response('',{status:404});
   });
   try{
    const start=performance.now();
    const row=outcomes[mode]={};
    try{const page=await browser.searchPlatformPage(p,query,controller.signal,{requireRelevant:true});
     row.posts=page.posts.length;row.quality=page.quality;}
    catch(error){row.error=error.name==='AbortError'?'aborted':error.code||error.message;row.diagnostics=error.searchDiagnostics;}
    Object.assign(row,{ms:Math.round(performance.now()-start),homes,submissions,lastQuery,slow,started});
    if(mode==='cancel'){await new Promise(r=>setTimeout(r,3100));row.submissionsAfterCancel=submissions;}
   }finally{await browser.closeProfileTabs(p);ses.protocol.unhandle('https');}
  }
  for(const mode of ['owner-ready','owner-changed','owner-gate','owner-late-gate','owner-missing','owner-cancel']){
   const browser=new EmbeddedBrowser(null,{actionTimeoutMs:3000,navigationTimeoutMs:9000,acquisition:{searchSessionTimeoutMs:1400}},()=>{},{background:true});
   const p={id:mode,platform:'douyin',temporary:true,publicId:'MS4fixture-owner'},ses=session.fromPartition(partitionFor(p));
   const controller=new AbortController();
   let self=0,otherRequests=0,peakReaders=0;
   const sample=()=>{peakReaders=Math.max(peakReaders,BrowserWindow.getAllWindows().length);};
   app.on('browser-window-created',sample);
   ses.protocol.handle('https',async req=>{
    if(new URL(req.url).pathname==='/user/self'){
     self++;const who=mode==='owner-changed'?'MS4another-owner':p.publicId;
     const owner=mode==='owner-missing'?'':'<link rel="canonical" href="https://www.douyin.com/user/'+who+'"><main data-e2e="user-detail"><section data-e2e="user-info"><h1>测试账号</h1><p>抖音号：fixture</p></section></main>';
     return new Response('<!doctype html><meta charset="utf-8">'+owner+(mode==='owner-gate'?'<div role="dialog">请完成安全验证</div>':mode==='owner-late-gate'?'<script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend",\'<div role="dialog">请完成安全验证</div>\'),850)</script>':'')+'<img src="/slow.png">',{headers:{'content-type':'text/html; charset=utf-8'}});
    }
    if(new URL(req.url).pathname!=='/slow.png')otherRequests++;
    if(mode==='owner-cancel')setTimeout(()=>controller.abort(),100);
    await new Promise(r=>setTimeout(r,2700));return new Response('');
   });
   const start=performance.now();
   let state;
   try{state=await browser.verifySearchSession(p,controller.signal);}
   catch(error){if(mode!=='owner-cancel'||error.name!=='AbortError')throw error;state={status:'cancelled'};}
   finally{
    await browser.closeProfileTabs(p);ses.protocol.unhandle('https');
    app.off('browser-window-created',sample);
   }
   outcomes[mode]={...state,ms:Math.round(performance.now()-start),self,otherRequests,peakReaders,readersAfter:BrowserWindow.getAllWindows().length};
  }
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(outcomes));app.exit(0);
 }catch(e){await fs.writeFile(path.join(dir,'error.txt'),String(e.stack));app.exit(1);}
});
