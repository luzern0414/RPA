import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
const root=path.resolve('.'),dir=await fs.mkdtemp(path.join(root,'.cache/browser-initialization-'));
const paths=prepareStorage(storagePaths({root,env:{...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir}}));
const local=http.createServer((req,res)=>{
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
 if(req.url==='/comments'){
  res.end('<!doctype html><title>本地作品</title><main id="noteContainer"><div class="note-content"><button class="expand" onclick="document.body.dataset.bodyClick=1">展开全文</button></div><button aria-controls="list" onclick="this.dataset.visits=Number(this.dataset.visits||0)+1; document.querySelector(\'#list\').hidden=false">查看评论</button><div class="comments-container" id="list" hidden><div class="comment-item" id="comment-local"><span class="content">本地读者留言</span></div></div></main>');
  return;
 }
 res.end('<!doctype html><title>隔离站点</title><input id="draft"><button id="send" onclick="this.value=1">提交</button>');
});
await new Promise(resolve=>local.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+local.address().port;
const env={...storageEnvironment(paths),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin,RPA_PORT:'0'};delete env.ELECTRON_RUN_AS_NODE;
let app;const report={scope:'isolated Electron with no platform requests',at:new Date().toISOString()};
try{
 app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env});
 await (await app.firstWindow()).getByRole('heading',{name:'获客主题',exact:true}).waitFor();
 report.result=await app.evaluate(async()=>{
  const b=globalThis.rpaTest.browser,p={id:'never-navigated',platform:'xhs',temporary:true};b.config.actionTimeoutMs=1500;
  const {wc}=await b.get(p),before=wc.getURL();let value,error;
  try{value=await b.evaluate(p,()=>({ready:document.readyState,storage:(()=>{try{return localStorage.length;}catch{return null;}})()}));}catch(e){error={code:e.code,message:e.message};}
  await b.close(p);return {before,value,error};
 });
 assert.equal(report.result.error,undefined,JSON.stringify(report.result));assert.equal(report.result.value.ready,'complete');
 report.genericOrigin=await app.evaluate(async(_app,origin)=>{
  const b=globalThis.rpaTest.browser,p={id:'verified-web-origin',platform:'web',homeUrl:'https://example.org',temporary:true};
  await b.open(p,origin,{activate:false});
  let code;
  try{await b.dom(p,{action:'type',selector:'#draft',text:'stale-write'},{requireOrigin:'https://example.org'});}catch(e){code=e.code;}
  const previous=await b.evaluate(p,()=>document.querySelector('#draft').value);
  await b.dom(p,{action:'type',selector:'#draft',text:'allowed'},{requireOrigin:origin});
  const next=await b.evaluate(p,()=>document.querySelector('#draft').value);
  const pending=Object.create(b);let permitted=true,dispatchCode;
  pending.prepareSubmit=async()=>{await Promise.resolve();permitted=false;};
  try{await pending.submit(p,{selector:'#send'},{},()=>{if(!permitted)throw Object.assign(Error('授权变化'),{code:'revoked'});});}catch(error){dispatchCode=error.code;}
  const clickValue=await b.evaluate(p,()=>document.querySelector('#send').value);
  await b.close(p);return {code,previous,next,dispatchCode,clickValue};
 },origin);
 assert.deepEqual(report.genericOrigin,{code:'page_changed',previous:'',next:'allowed',dispatchCode:'revoked',clickValue:''});
 report.commentPanel=await app.evaluate(async(_app,origin)=>{
  const browser=globalThis.rpaTest.browser,profile={id:'visible-comment-reader',platform:'xhs',temporary:true};
  await browser.open(profile,origin+'/comments',{activate:false});
  const before=await browser.comments(profile,false),opened=await browser.comments(profile,true);
  await browser.comments(profile,true);
  const clicks=await browser.evaluate(profile,()=>({entry:Number(document.querySelector('[aria-controls="list"]').dataset.visits),body:Number(document.body.dataset.bodyClick||0)}));
  await browser.close(profile);return {before:before.comments.length,after:opened.comments.map(c=>c.id),...clicks};
 },origin);
 assert.deepEqual(report.commentPanel,{before:0,after:['comment-local'],entry:1,body:0});
 report.lifecycle=await app.evaluate(async()=>{
  const b=globalThis.rpaTest.browser,profile={id:'fixture-close-race',temporary:true,platform:'xhs'};
  const pending=b.get(profile);const close=b.closeAll();await Promise.all([pending,close]);
  const afterClose=b.tabState().length;
  await b.get(profile);await b.close(profile);
  return {afterClose,afterReuse:b.tabState().length};
 });
 assert.deepEqual(report.lifecycle,{afterClose:0,afterReuse:0});report.ok=true;
}catch(e){report.ok=false;report.error=e.message;process.exitCode=1;}
finally{await app?.close();local.closeAllConnections();await new Promise(resolve=>local.close(resolve));await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,evidence:dir},null,2));}
