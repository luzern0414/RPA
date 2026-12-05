import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
const root=path.resolve('.'),require=createRequire(import.meta.url),dir=path.join(root,'.cache/workbench-electron-'+Date.now());await fs.mkdir(dir,{recursive:true});
const html='<!doctype html><html lang="zh-CN"><title>本地表单验收</title><body><label>姓名<input id="name"></label><select id="choice"><option value="a">甲</option><option value="b">乙</option></select><button id="preview" onclick="document.querySelector(\'#result\').textContent=document.querySelector(\'#name\').value">预览</button><p id="result"></p></body></html>';
let releaseSlow;
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');if(req.url==='/slow'){releaseSlow=()=>res.end(html);}else res.end(html);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const paths=prepareStorage(storagePaths({root,env:{...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir}}));
const env={...process.env,...storageEnvironment(paths),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin,RPA_PORT:'0'};delete env.ELECTRON_RUN_AS_NODE;
const plugin=path.join(dir,'fixture-extension');await fs.mkdir(plugin);await fs.writeFile(path.join(plugin,'manifest.json'),JSON.stringify({manifest_version:3,name:'本地验收插件',version:'1.0',content_scripts:[{matches:[origin+'/*'],js:['content.js']}]}));await fs.writeFile(path.join(plugin,'content.js'),"document.documentElement.dataset.extensionFixture='loaded';");
let app;const checks=[];
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env});const page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');
 await page.getByRole('button',{name:'内置浏览器',exact:true}).click();
 const result=await app.evaluate(async({},args)=>{
  for(let i=0;!globalThis.rpaTest&&i<200;i++)await new Promise(resolve=>setTimeout(resolve,25));
  const {service,store,browser}=globalThis.rpaTest;service.acquisition.categories.schedule=()=>{};
  const withoutCallback=new browser.constructor(globalThis.rpaTest.window,service.config,undefined,{testOrigin:args.origin});
  if(typeof withoutCallback.onChange!=='function')throw Error('Optional browser callback is missing');
  await withoutCallback.open({id:'callback-probe',platform:'web',temporary:true,homeUrl:args.origin,extensions:[]},args.origin+'/callback');await withoutCallback.closeAll();
  const p={id:'fixture-web',name:'表单测试账号',platform:'web',temporary:false,homeUrl:args.origin,extensions:[]};store.data.profiles.push(p);store.data.activeProfileId=p.id;await store.save();service.changed();await browser.open(p,args.origin+'/form');
  browser.layout({x:250,y:300,width:850,height:500,visible:true});
  await service.call('browse_action',{profileId:p.id,action:'type',selector:'#name',text:'测试用户'});
  await service.call('browse_action',{profileId:p.id,action:'select',selector:'#choice',text:'b'});
  await service.call('browse_action',{profileId:p.id,action:'click',selector:'#preview'});
  const form=await browser.evaluate(p,()=>({name:document.querySelector('#name').value,choice:document.querySelector('#choice').value,result:document.querySelector('#result').textContent}));
  const extension=await service.call('browser_extension_load',{profileId:p.id,directory:args.plugin});await browser.open(p,args.origin+'/extension');
  const applied=await browser.evaluate(p,()=>document.documentElement.dataset.extensionFixture);
  await browser.close(p);await browser.open(p,args.origin+'/restored');
  const restored=await browser.evaluate(p,()=>document.documentElement.dataset.extensionFixture);
  const other={...p,id:'fixture-other',name:'另一个隔离账号',extensions:[]};store.data.profiles.push(other);await browser.open(other,args.origin+'/other');
  const isolated=await browser.evaluate(other,()=>document.documentElement.dataset.extensionFixture||null);
  await service.call('browser_extension_remove',{profileId:p.id,extensionId:extension.id});await browser.open(p,args.origin+'/removed');
  const removed=await browser.evaluate(p,()=>document.documentElement.dataset.extensionFixture||null);
  const noNode=await browser.evaluate(p,()=>typeof process);await store.save();return {form,applied,restored,isolated,removed,noNode,extensions:p.extensions};
 },{origin,plugin});
 assert.deepEqual(result.form,{name:'测试用户',choice:'b',result:'测试用户'});checks.push('type/select/click operate on a local form and observable values match');
 assert.equal(result.applied,'loaded');assert.equal(result.restored,'loaded');assert.equal(result.isolated,null);assert.equal(result.removed,null);checks.push('unpacked extension applies, restores, stays account isolated, and disables');assert.equal(result.noNode,'undefined');checks.push('remote page retains sandbox without Node access');
 const tabProbe=await app.evaluate(async({},origin)=>{
  const {service,browser,store}=globalThis.rpaTest,p=store.data.profiles.find(p=>p.id==='fixture-web');
  await browser.evaluate(p,()=>{localStorage.setItem('tab-sharing','same account');});const original=browser.views.get(p.id).id;
  const started=Date.now(),reply=await service.call('browse_link',{profileId:p.id,url:origin+'/slow'});
  return {elapsed:Date.now()-started,original,tabId:reply.tabId,pending:browser.tabState().find(t=>t.id===reply.tabId)?.loading};
 },origin);
 assert.equal(tabProbe.pending,true);assert.notEqual(tabProbe.tabId,tabProbe.original);assert.ok(tabProbe.elapsed<2000,'link waited for remote completion');
 for(let n=0;n<60&&!releaseSlow;n++)await new Promise(r=>setTimeout(r,25));assert.equal(typeof releaseSlow,'function');releaseSlow();
 const tabs=await app.evaluate(async({},input)=>{
  const {service,browser,store}=globalThis.rpaTest,p=store.data.profiles.find(p=>p.id==='fixture-web'),other=store.data.profiles.find(p=>p.id==='fixture-other');
  await browser.tabs.get(input.id).load;
  const shared=await browser.evaluate(p,()=>localStorage.getItem('tab-sharing'));
  const isolated=await browser.evaluate(other,()=>localStorage.getItem('tab-sharing'));
  const reuse=await service.call('browse_link',{profileId:p.id,url:input.origin+'/slow'});
  let cross=false;try{await browser.selectTab(other,input.id);}catch{cross=true;}
  await browser.selectTab(p,input.original);const restored=browser.views.get(p.id).wc.getURL();
  await browser.closeTab(p,input.id);return {shared,isolated,reused:reuse.tabId===input.id,cross,restored,closed:!browser.tabs.has(input.id)};
 },{origin,id:tabProbe.tabId,original:tabProbe.original});
 assert.deepEqual(tabs,{shared:'same account',isolated:null,reused:true,cross:true,restored:origin+'/removed',closed:true});
 checks.push('delayed website starts in independent tab in '+tabProbe.elapsed+' ms before any response; same destination reused, storage and tab ownership verified');
 await page.goto((await app.evaluate(()=>globalThis.rpaTest.server.origin))+'/#browser');await page.locator('.main-navigation button').last().waitFor();
 const nativeVisible=async()=>app.evaluate(()=>{const b=globalThis.rpaTest.browser;return b.views.get(b.active)?.view?.getVisible()===true;});
 const waitNative=async expected=>{for(let i=0;i<100;i++){if(await nativeVisible()===expected)return;await page.waitForTimeout(50);}assert.equal(await nativeVisible(),expected);};
 await waitNative(true);await page.screenshot({path:path.join(dir,'electron-browser.png')});
 await page.locator('.current-user-card').click();await page.getByRole('dialog',{name:'账号信息',exact:true}).waitFor();await waitNative(false);await page.screenshot({path:path.join(dir,'electron-settings.png')});
 await page.getByRole('dialog',{name:'账号信息',exact:true}).getByRole('button',{name:'关闭',exact:true}).click();await waitNative(true);
 checks.push('settings dialog hides the native browser view and closing restores it');
 const bursts=await app.evaluate(async({},origin)=>{
  const {browser:b}=globalThis.rpaTest,p={id:'load-tabs',temporary:true,platform:'web',homeUrl:origin};
  const same=await Promise.all(Array.from({length:40},()=>b.beginLink(p,origin+'/reused')));
  const distinct=await Promise.allSettled(Array.from({length:18},(_,i)=>b.newTab(p,origin+'/tab-'+i)));
  const peak=b.tabState().filter(t=>t.profileId===p.id).length;
  await b.close(p);
  return {same:new Set(same.map(t=>t.tabId)).size,peak,opened:distinct.filter(r=>r.status==='fulfilled').length,
   refusals:distinct.filter(r=>r.status==='rejected').map(r=>r.reason.code),left:b.tabState().filter(t=>t.profileId===p.id).length};
 },origin);
 assert.equal(bursts.same,1);assert.equal(bursts.peak,12);assert.equal(bursts.opened,11);assert.deepEqual(bursts.refusals,Array(7).fill('tab_limit'));assert.equal(bursts.left,0);
 checks.push('40 concurrent clicks reused one local tab; 18 further opens filled the 12-tab account limit, 7 returned tab_limit, closing released all 12');
 console.log(JSON.stringify({ok:true,checks,evidence:dir},null,2));await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({ok:true,checks,result},null,2));
}finally{await app?.close();await new Promise(resolve=>server.close(resolve));}
