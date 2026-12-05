import {app,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {partitionFor} from '../src/policy.mjs';
const dir=process.env.RPA_NAV_FIXTURE;
if(!dir||!path.isAbsolute(dir))throw Error('缺少隔离测试目录');
app.setPath('userData',dir);app.setPath('sessionData',dir);app.setPath('temp',dir);
app.on('window-all-closed',()=>{});
const trace=[];
app.whenReady().then(async()=>{
try{
 await fs.writeFile(path.join(dir,'stage.txt'),'ready');
 const browser=new EmbeddedBrowser(null,{navigationTimeoutMs:15000,actionTimeoutMs:5000,maxCommentCount:30,maxBrowseSteps:5},()=>{},{background:true});
 const p={id:'navigation-probe',platform:'xhs',temporary:true,publicId:'111111111111111111111111'};
  const ses=session.fromPartition(partitionFor(p)),id='abc123abc123abc123abc123',base='https://www.xiaohongshu.com/explore/';
  const delay=ms=>new Promise(r=>setTimeout(r,ms)),rows={};
  let mode,requestCount;
  const completedImages=new Set();
  ses.protocol.handle('https',async req=>{
   const u=new URL(req.url);
   trace.push('fixture:'+u.pathname);
   if(u.pathname==='/late.png'){await delay(4100);completedImages.add(u.search.slice(1));return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7CYAAAAASUVORK5CYII=','base64'),{headers:{'content-type':'image/png'}});}
   if(u.pathname!=='/explore/'+id)return new Response('',{status:404});
   requestCount++;
   if(mode==='cancel')await delay(1000);
   let content=mode==='empty'?'':`<main id="noteContainer"><div id="detail-desc">已核对的原帖正文</div></main>`;
   if(mode!=='unsigned')content+='<nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+(mode==='switched'?'222222222222222222222222':p.publicId)+'">我</a></nav>';
   if(mode==='gate')content+='<div role="dialog">请完成安全验证</div>';
   if(mode==='ready')content+='<div class="comments-container"><div class="comment-item" data-comment-id="fixture-row"><div class="content">收到</div></div></div>';
   return new Response('<!doctype html><meta charset="utf-8">'+content+'<img src="/late.png?'+mode+'">',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
  });
  const {wc}=await browser.get(p);
  for(const ev of ['dom-ready','did-finish-load','did-stop-loading','did-fail-load','did-navigate'])wc.on(ev,()=>trace.push(ev));
  try{
   for(mode of ['ready','empty','gate','unsigned','switched']){
    await fs.writeFile(path.join(dir,'stage.txt'),'open '+mode);
    const start=performance.now(),timing={};requestCount=0;
    const finished=new Promise(resolve=>wc.once('did-finish-load',resolve));
    wc.once('dom-ready',()=>{
     timing.domMs=Math.round(performance.now()-start);
     wc.mainFrame.executeJavaScript('document.readyState').then(()=>{timing.frameMs=Math.round(performance.now()-start);}).catch(()=>{});
     wc.executeJavaScript('document.readyState').then(()=>{timing.evaluateMs=Math.round(performance.now()-start);}).catch(()=>{});
    });
    const page=await browser.open(p,base+id+'?'+mode,{activate:false,expectedPostId:'xhs:'+id});
    rows[mode]={...timing,openMs:Math.round(performance.now()-start),imageCompleted:completedImages.has(mode),requestCount,
     original:page.originalContent?.postId||null,gate:page.gate||null};
    if(mode==='ready'){
     const controls=await browser.collectionControls(p,'inspect',page.url);
     const next=await browser.read(p);
     rows.ready.liveComments=next.comments.length;rows.ready.controlsReady=controls.visible&&!completedImages.has(mode);
     await wc.mainFrame.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<div role=dialog>请完成安全验证</div>')");
     const gate=await browser.scroll(p,1,undefined,{commentURL:next.url,expectedDocumentTime:next.commentDocumentTime});
     rows.ready.lateGate=gate.gate;rows.ready.afterGateComments=gate.comments.length;
    }
    await finished;
    if(!completedImages.has(mode))throw Error('测试资源未返回 '+mode);
   }
   mode='cancel';const controller=new AbortController(),start=performance.now();
   const timer=setTimeout(()=>controller.abort(),120);
   try{await browser.open(p,base+id+'?cancel',{activate:false,expectedPostId:'xhs:'+id,signal:controller.signal});}
   catch(error){rows.cancel={error:error.name,ms:Math.round(performance.now()-start)};}
   finally{clearTimeout(timer);}
  }finally{ses.protocol.unhandle('https');await browser.closeProfileTabs(p);}
 await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(rows));
 app.exit(0);
}catch(e){await fs.writeFile(path.join(dir,'error.txt'),[String(e.stack),trace.join(' ')].join('\n'));app.exit(1);}
});
