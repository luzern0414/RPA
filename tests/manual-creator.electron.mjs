import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {_electron} from 'playwright';
import {prepareStorage,storageEnvironment,storagePaths} from '../src/storage.mjs';

const root=path.resolve(import.meta.dirname,'..');
await fs.mkdir(path.join(root,'.cache'),{recursive:true});
const dir=await fs.mkdtemp(path.join(root,'.cache','manual-editor-'));
const paths=prepareStorage(storagePaths({root,env:{RPA_HOME:dir,RPA_DATA_DIR:path.join(dir,'data')}}));
const env={...storageEnvironment(paths),RPA_PORT:'0',RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:'http://127.0.0.1:1'};
delete env.ELECTRON_RUN_AS_NODE;
let app;
try{
 app=await _electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env,timeout:30000});
 await app.firstWindow();
 const result=await app.evaluate(async({BrowserWindow},creatorModule)=>{
  for(let i=0;i<250&&!globalThis.rpaTest;i++)await new Promise(r=>setTimeout(r,25));
  const {browser:appBrowser,store,service}=globalThis.rpaTest;
  // A dedicated local host has no renderer reporting unrelated workspace
  // bounds while the test switches between its native views.
  const host=new BrowserWindow({show:false,width:980,height:720,webPreferences:{sandbox:true,contextIsolation:true}});
  await host.loadURL('data:text/html,<title>Dealer local editor fixture</title>');host.showInactive();
  const browser=new appBrowser.constructor(host,appBrowser.config,()=>{},{testOrigin:appBrowser.testOrigin});
  browser.setManualPublishPolicy(appBrowser.manualPublishPolicy);
  const requireModule=process.getBuiltinModule('node:module').createRequire(creatorModule);
  const {fillCreatorDraft}=requireModule('./creator-editor.mjs');
  const fixtureService=Object.create(service);fixtureService.browser=browser;
  const xhs='https://creator.xiaohongshu.com/publish/publish?target=image';
  const douyin='https://creator.douyin.com/creator-micro/content/upload?default-tab=3';
  const profiles=[{id:'manual-red-a',platform:'xhs'},{id:'manual-red-b',platform:'xhs'},{id:'manual-video',platform:'douyin',publicHandle:'video-fixture'}];
  store.data.profiles.push(...profiles);
  const html='<!doctype html><meta charset=utf-8><form><input id="title" placeholder="添加作品标题"><textarea id="body" placeholder="正文"></textarea><input id="tag" placeholder="话题">'
   +'<div id="zone" class="zone-container editor-kit-container editor editor-comp-publish" contenteditable="true"></div><input id="asset" type="file" accept="image/*"><button id="preview" type="button">预览</button><button id="final" type="submit">发布</button></form>'
   +'<button id="dm">发送</button><button id="unknown">未知动作</button><script>window.actions=[];window.inputEvents=[];'
   +'for(const name of ["keydown","beforeinput","input","keyup"])document.addEventListener(name,e=>window.inputEvents.push([e.type,e.target.id]));'
   +'for(const n of document.querySelectorAll("button,input[type=file]"))n.onclick=e=>{if(n.id!=="final")e.preventDefault();window.actions.push(n.id)};'
   +'document.querySelector("form").onsubmit=e=>{e.preventDefault();window.actions.push("form-submit")};</script>';
  for(const p of profiles){
   // All requested pages in these private test partitions are generated here.
   const {ses}=await browser.get(p);
   ses.protocol.handle('https',()=>new Response(html,{headers:{'Content-Type':'text/html;charset=UTF-8'}}));
  }
  const attempts=async fn=>{try{await fn();return 'allowed';}catch(error){return error.code;}};
  const invalid=[
   await attempts(()=>browser.openCreatorEditor(profiles[0],douyin)),
   await attempts(()=>browser.openCreatorEditor(profiles[0],xhs+'&redirect=https://example.invalid')),
   await attempts(()=>browser.newTab(profiles[0],xhs)),
   await attempts(()=>browser.newTab(profiles[2],douyin))
  ];
  const open=async(p,url)=>{
   const result=await browser.openCreatorEditor(p,url),entry=browser.tabs.get(result.tabId);
   await entry.load;
   return {result,entry};
  };
  const {result:first,entry:a}=await open(profiles[0],xhs);
  const {result:second,entry:b}=await open(profiles[0],xhs+'&from=menu');
  const {result:other,entry:c}=await open(profiles[1],xhs);
  const {result:video,entry:d}=await open(profiles[2],douyin);
  browser.views.set(profiles[0].id,a);browser.active=profiles[0].id;
  browser.layout({visible:true,x:10,y:10,width:920,height:630});
  const edit=async(entry,p)=>{
   browser.views.set(p.id,entry);browser.active=p.id;browser.layout();entry.wc.focus();
   // Target the specific intercepted fixture renderer. The desktop shell can
   // keep OS focus while a WebContentsView fixture still receives browser input.
   const driver=entry.wc.debugger;driver.attach('1.3');const focused=[];
   try{
    await driver.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
    const {root:{nodeId}}=await driver.sendCommand('DOM.getDocument');
    for(const [selector,letter] of [['#title','T'],['#body','B'],['#tag','Q']]){
     const field=await driver.sendCommand('DOM.querySelector',{nodeId,selector});
     await driver.sendCommand('DOM.focus',field);
     focused.push(await entry.wc.executeJavaScript('(()=>{const n=document.activeElement;return {id:n.id,focused:document.hasFocus(),state:document.visibilityState,placeholder:n.placeholder,keyboard:n.dispatchEvent(new KeyboardEvent("keydown",{key:"a",bubbles:true,cancelable:true,composed:true})),input:n.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:"a",bubbles:true,cancelable:true,composed:true}))}})()'));
     await driver.sendCommand('Input.dispatchKeyEvent',{type:'rawKeyDown',key:letter,code:'Key'+letter,windowsVirtualKeyCode:letter.charCodeAt(0)});
     await driver.sendCommand('Input.insertText',{text:letter});
     await driver.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:letter,code:'Key'+letter,windowsVirtualKeyCode:letter.charCodeAt(0)});
    }
   }finally{driver.detach();}
   // Exercise the real preload with local controls; the file button fixture
   // cancels its picker and the form never submits a network request.
   await entry.wc.executeJavaScript('for(const id of ["asset","preview","final","dm","unknown"])document.getElementById(id).click();document.querySelector("form").requestSubmit();');
   const evidence=await entry.wc.executeJavaScript('({values:[title.value,document.getElementById("body").value,tag.value],actions:window.actions,events:window.inputEvents})');
   if(evidence.values.some(value=>!value))throw Error('Fixture input '+JSON.stringify({focused,view:entry.view.getVisible(),...evidence}));
   return {values:evidence.values,actions:evidence.actions};
  };
  const red=await edit(a,profiles[0]),blue=await edit(d,profiles[2]);
  const pasted=async entry=>entry.wc.executeJavaScript('document.getElementById("zone").dispatchEvent(new Event("paste",{bubbles:true,cancelable:true,composed:true}))');
  const zone=[await pasted(a),await pasted(d)];
  const clickPublish=async(entry,p,expectAllowed=false)=>{
   browser.views.set(p.id,entry);browser.active=p.id;store.data.activeProfileId=p.id;browser.layout();entry.wc.focus();
   const {x,y,hit}=await entry.wc.executeJavaScript('(()=>{const n=document.getElementById("final");n.scrollIntoView({block:"center"});const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:document.elementFromPoint(x,y)?.id}})()');
   const checks=[];const permission=event=>checks.push({frame:event.senderFrame===entry.wc.mainFrame,origin:event.senderFrame.url,access:browser.manualPublishPolicy(p),front:entry.view.getVisible()});
   entry.wc.ipc.on('dealer-manual-publish-permission',permission);
   const driver=entry.wc.debugger;driver.attach('1.3');
   try{
    await driver.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
    await driver.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
    await driver.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
    await driver.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
   }finally{driver.detach();entry.wc.ipc.removeListener('dealer-manual-publish-permission',permission);}
   const actions=await entry.wc.executeJavaScript('window.actions.slice()');
   if(expectAllowed&&!actions.includes('final'))throw Error('Local native publish control '+JSON.stringify({x,y,hit,checks}));
   return actions;
  };
  const redClick=await clickPublish(a,profiles[0]),blueClick=await clickPublish(d,profiles[2],true);
  await d.wc.executeJavaScript('document.body.insertAdjacentHTML("afterbegin","<header>抖音号：other-fixture</header>")');
  const fill=()=>fillCreatorDraft(fixtureService,{profileId:profiles[2].id,tabId:d.id,title:'T',body:'fixture body'});
  const fillConflict=await attempts(fill);const conflictFromFill=d.ownerConflict;
  const conflictClick=await clickPublish(d,profiles[2]);
  await d.wc.executeJavaScript('document.querySelector("header").remove()');
  const hiddenConflict=await clickPublish(d,profiles[2]);
  await d.wc.executeJavaScript('document.body.insertAdjacentHTML("afterbegin","<header>抖音号：video-fixture</header>")');
  await d.wc.executeJavaScript('document.getElementById("zone").textContent="fixture body"');
  const fillVerified=(await fill()).status;
  const restoredClick=await clickPublish(d,profiles[2],true);
  await d.wc.executeJavaScript('document.body.insertAdjacentHTML("afterbegin","<div role=alert>安全验证</div>")');
  const verifyClick=await clickPublish(d,profiles[2]);
  await d.wc.executeJavaScript('document.querySelector("[role=alert]").remove()');
  await service.pausePlatform('douyin','本地合成账号限制');
  const pausedClick=await clickPublish(d,profiles[2]);
  const buffer=await b.wc.executeJavaScript('document.getElementById("title").value');
  const account=await c.wc.executeJavaScript('document.getElementById("title").value');
  const privateRead=await browser.read(profiles[2]);
  const injected=await attempts(()=>browser.evaluate(profiles[2],()=>true));
  const outcome={red,blue,zone,redClick,blueClick,fillConflict,conflictFromFill,fillVerified,conflictClick,hiddenConflict,restoredClick,verifyClick,pausedClick,buffer,account,invalid,injected,savedText:privateRead.text,distinct:new Set([first.tabId,second.tabId,other.tabId,video.tabId]).size,
   firstURL:first.url,videoURL:video.url,partitionIsolation:a.ses!==c.ses&&a.ses===b.ses,
   labels:browser.tabState().filter(t=>t.manualEditor).length};
  for(const p of profiles)await browser.close(p);host.destroy();return outcome;
 },new URL('../src/creator-editor.mjs',import.meta.url).href);
 assert.deepEqual(result.invalid,['creator_editor_url','creator_editor_url','platform_read_only','creator_editor_manual']);
 assert.equal(result.distinct,4);assert.equal(result.labels,4);assert.ok(result.partitionIsolation);
 assert.deepEqual(result.red,{values:['T','B','Q'],actions:['asset','preview']});
 assert.deepEqual(result.blue,result.red);assert.equal(result.buffer,'');assert.equal(result.account,'');
 assert.deepEqual(result.zone,[false,true]);assert.deepEqual(result.redClick,['asset','preview']);
 assert.deepEqual(result.blueClick,['asset','preview','final','form-submit']);assert.deepEqual(result.conflictClick,result.blueClick);assert.deepEqual(result.hiddenConflict,result.blueClick);
 assert.equal(result.fillConflict,'creator_fill_incomplete');assert.equal(result.conflictFromFill,true);assert.equal(result.fillVerified,'already');
 assert.deepEqual(result.restoredClick,[...result.blueClick,'final','form-submit']);assert.deepEqual(result.verifyClick,result.restoredClick);assert.deepEqual(result.pausedClick,result.restoredClick);
 assert.equal(result.injected,'creator_editor_manual');assert.equal(result.savedText,'');
 console.log(JSON.stringify({checks:'official routes, separate drafts and accounts, native input, media and preview, Douyin human submit, immediate revocation, blocked script submission and private editor contents',...result}));
}finally{if(app)await app.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
