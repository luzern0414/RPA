import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {_electron as electron} from 'playwright';
import {partitionFor} from '../src/policy.mjs';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';

// All HTTPS requests from the test accounts are fulfilled inside their isolated
// Electron sessions. Keep the user's Windows clipboard in memory during the test.
if(process.platform==='win32'&&!process.env.DEALER_EDITOR_TEST_CHILD){
 const guard=`
 $ProgressPreference='SilentlyContinue'
 Add-Type -AssemblyName System.Windows.Forms
 $saved = [System.Windows.Forms.DataObject]::new()
 $old = [System.Windows.Forms.Clipboard]::GetDataObject()
 if ($null -ne $old) {
   foreach ($format in $old.GetFormats($false)) {
     $value = $old.GetData($format, $false)
     if ($null -ne $value) { $saved.SetData($format,$false,$value) }
   }
 }
 try { & $env:DEALER_EDITOR_TEST_NODE $env:DEALER_EDITOR_TEST_FILE; $code=$LASTEXITCODE }
 finally {
   $current=[System.Windows.Forms.Clipboard]::GetText()
   if ($current.StartsWith('本地验收') -or $current -eq '#茶饮 #咖啡 #小店') {
     if ($null -eq $old) { [System.Windows.Forms.Clipboard]::Clear() }
     else { [System.Windows.Forms.Clipboard]::SetDataObject($saved,$true,5,100) }
   }
 }
 exit $code`;
 const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Sta','-EncodedCommand',Buffer.from(guard,'utf16le').toString('base64')],{stdio:'inherit',windowsHide:true,env:{...process.env,DEALER_EDITOR_TEST_CHILD:'1',DEALER_EDITOR_TEST_NODE:process.execPath,DEALER_EDITOR_TEST_FILE:fileURLToPath(import.meta.url)}});
 process.exit(run.status??1);
}
const root=path.resolve('.'),dir=await fs.mkdtemp(path.resolve('.cache/creator-editor-ui-'));
const env={...storageEnvironment(prepareStorage(storagePaths({root,env:{...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir}}))),RPA_PORT:'0',RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:'http://127.0.0.1:1'};
delete env.ELECTRON_RUN_AS_NODE;
const profiles=['xhs','douyin'].map(platform=>({id:'manual-'+platform,platform,name:'本地验收'+platform,nickname:platform==='xhs'?'样例小红书':'样例抖音',publicHandle:platform==='douyin'?'dealer_dy_fixture':'',profileSyncedAt:new Date().toISOString(),temporary:false,extensions:[]}));
const dest={xhs:'https://creator.xiaohongshu.com/publish/publish?target=image',douyin:'https://creator.douyin.com/creator-micro/content/upload?default-tab=3'};
const html=`<!doctype html><meta charset="utf-8"><title>本机图文编辑夹具</title>
 <form><input name="title" placeholder="添加作品标题">
 <div name="body" aria-label="正文" contenteditable="true" class="zone-container editor-kit-container editor editor-comp-publish"></div>
 <input name="tags" placeholder="话题"><button>发布</button></form>
 <script>window.pastes=[];document.addEventListener('paste',e=>{
  pastes.push({field:e.target.getAttribute('name'),trusted:e.isTrusted});
  if(!e.isTrusted&&e.target.isContentEditable&&e.clipboardData){e.preventDefault();e.target.innerText=e.clipboardData.getData('text/plain');}
 });document.forms[0].onsubmit=e=>{e.preventDefault();fetch('/fixture-publish',{method:'POST'})};</script>`;
const checks=[],errors=[];let app,page;
const mark=text=>{checks.push(text);console.log('PASS '+text);};
try{
 app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env,timeout:30000});
 page=await app.firstWindow({timeout:20000});page.setDefaultTimeout(11000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/SyntaxError|TypeError|ReferenceError/.test(m.text()))errors.push(m.text().slice(0,280));});
 await page.getByRole('heading',{name:'获客主题',exact:true}).waitFor();
 await app.evaluate(async({session},{profiles,parts,html})=>{
  const {store,service}=globalThis.rpaTest;
  globalThis.fixtureEditorRequests=[];
  for(const part of parts){
   await session.fromPartition(part).protocol.handle('https',req=>{
    const host=new URL(req.url).hostname;
    globalThis.fixtureEditorRequests.push({method:req.method,host});
    const accountHeader='<header><div data-e2e="creator-user-info"><span>抖音号：dealer_dy_fixture</span></div></header>';
    const document=host==='creator.douyin.com'?html.replace('<form>',accountHeader+'<form>').replace(' aria-label="正文"',''):html;
    return new Response(document,{headers:{'Content-Type':'text/html; charset=utf-8'}});
   });
  }
  store.data.profiles=profiles;store.data.activeProfileId=profiles[0].id;
  store.data.creator.drafts=[{id:'existing-note',profileId:profiles[0].id,ownerKey:'fixture',title:'已选运营草稿',body:'运营助手中的第二篇',tags:['选题'],media:[],status:'draft'}];
  await store.save();service.changed();
 },{profiles,parts:profiles.map(partitionFor),html});
 const button=(label,parent=page)=>parent.getByRole('button',{name:label,exact:true});
 const sidebar=page.locator('.main-navigation'),panel=page.getByRole('complementary',{name:'本标签的本地稿件'});
 async function open(button){
  const response=page.waitForResponse(r=>r.url().endsWith('/api/tool')&&r.request().postDataJSON()?.name==='creator_editor_open');
  await button.click();assert.equal(new URL(page.url()).hash,'#browser');
  const opened=await (await response).json();assert.equal(opened.ok,true,JSON.stringify(opened.error));
  await panel.waitFor();return opened.result;
 }
 async function paste(tabId,field){
  return app.evaluate(async(_,args)=>{
   const entry=globalThis.rpaTest.browser.tabs.get(args.tabId);
   const wc=entry.wc;
   if(!globalThis.fixtureEditorRequests.some(r=>r.host===new URL(wc.getURL()).hostname))throw Error('测试页面尚未载入');
   await wc.executeJavaScript('document.querySelector("[name='+args.field+']").focus()');
   wc.focus();wc.sendInputEvent({type:'keyDown',keyCode:'V',modifiers:['control']});
   wc.sendInputEvent({type:'keyUp',keyCode:'V',modifiers:['control']});
   for(let i=0;i<35;i++){
    const result=await wc.executeJavaScript('({value:document.querySelector("[name='+args.field+']").value??document.querySelector("[name='+args.field+']").innerText,seen:window.pastes?.some(e=>e.field==="'+args.field+'"&&e.trusted)})');
    if(result.seen)return result.value;
    await new Promise(resolve=>setTimeout(resolve,30));
   }
   throw Error('本机编辑器未收到可信键盘粘贴事件 '+args.field);
  },{tabId,field});
 }
 async function selectProfile(p){await page.locator('.sidebar-profile').filter({hasText:p.nickname}).click();await page.getByRole('heading',{name:p.nickname,exact:true}).waitFor();}
 const readEditor=id=>app.evaluate(async(_,tabId)=>{
  const wc=globalThis.rpaTest.browser.tabs.get(tabId).wc;
  return wc.executeJavaScript("({title:document.querySelector('[name=title]').value,body:document.querySelector('[name=body]').innerText,count:window.pastes.length})");
 },id);
 const changeDouyinPage=(id,handle,selectedTab,search)=>app.evaluate(async(_,{id,handle,selectedTab,search})=>{
  const wc=globalThis.rpaTest.browser.tabs.get(id).wc;
  const change=({handle,selectedTab,search})=>{
   document.querySelector('[data-e2e="creator-user-info"] span').textContent=handle?'抖音号：'+handle:'';
   document.querySelector('[role="tab"]')?.remove();
   if(selectedTab){
    const tab=document.createElement('div');tab.setAttribute('role','tab');tab.setAttribute('aria-selected','true');
    tab.textContent=selectedTab;document.body.prepend(tab);
   }
   history.replaceState(null,'',location.pathname+search);
  };
  await wc.executeJavaScript('('+change.toString()+')('+JSON.stringify({handle,selectedTab,search})+')');
 },{id,handle,selectedTab,search});
 const fields=[['title','标题'],['body','正文'],['tags','话题']];
 for(const p of profiles){
  const title='本地验收'+p.nickname,body='本地验收'+p.nickname+'正文',tags='#茶饮 #咖啡 #小店';
  await selectProfile(p);await button('资源库',sidebar).click();await button('运营文案').click();await button('新增文案').click();
  const dialog=page.getByRole('dialog',{name:'运营文案'});
  await dialog.getByLabel('资源标题').fill(title);await dialog.getByLabel('资源正文').fill(body);await dialog.getByLabel('资源标签').fill('茶饮，#咖啡 茶饮、＃小店 #咖啡');
  assert.equal(await dialog.getByRole('combobox',{name:'适用账号'}).count(),0);
  await button('保存资源',dialog).click();
  const card=page.locator('.resource-card').filter({has:page.getByRole('heading',{name:title,exact:true})});
  if(p.platform==='douyin'){await button('运营助手',sidebar).click();await button('创作').click();}
  const opened=await open(p.platform==='douyin'?button('打开创作页 · '+title):button('打开创作页',card));
  assert.equal(opened.platform,p.platform);assert.equal(opened.url,dest[p.platform]);
  await panel.getByText(p.nickname,{exact:true}).waitFor();
  if(p.platform==='xhs')assert.equal(await button('填入官网',panel).count(),0);
  for(const [i,[field,label]] of fields.entries()){
   const expected=[title,body,tags][i];
   assert.equal(await panel.getByLabel('本地稿件'+label,{exact:true}).inputValue(),expected);
   await button('复制'+label,panel).click();await panel.getByRole('status').filter({hasText:label+'已复制'}).waitFor();
   assert.equal(await paste(opened.tabId,field),expected);
  }
  const edited=body+'，已本地修改';
  await panel.getByLabel('本地稿件正文',{exact:true}).fill(edited);
  await button('保存到资源库',panel).click();await panel.getByText('已保存到本账号资源库',{exact:true}).waitFor();
  assert.equal(await app.evaluate((_,pid)=>globalThis.rpaTest.store.data.resources.find(r=>r.scope===pid).body,p.id),edited);
  await page.screenshot({path:path.join(dir,p.platform+'.png')});
  const preview=await app.evaluate(async(_,id)=>{const wc=globalThis.rpaTest.browser.tabs.get(id).wc;return (await wc.capturePage()).toPNG().toString('base64');},opened.tabId);
  await fs.writeFile(path.join(dir,p.platform+'-site.png'),Buffer.from(preview,'base64'));
  if(p.platform==='douyin'){
   const partial=await readEditor(opened.tabId);
   await button('填入官网',panel).click();await panel.getByRole('status').filter({hasText:'可逐项复制'}).waitFor();
   assert.deepEqual(await readEditor(opened.tabId),partial);
   await button('运营助手',sidebar).click();await button('创作').click();
   const empty=await open(button('打开创作页 · '+title));
   await panel.getByRole('button',{name:'填入官网',exact:true,disabled:false}).waitFor();
   const original=await readEditor(empty.tabId);
   await changeDouyinPage(empty.tabId,'other_fixture','','?default-tab=3');
   await button('填入官网',panel).click();await panel.getByRole('status').filter({hasText:'账号与当前档案不一致'}).waitFor();
   assert.deepEqual(await readEditor(empty.tabId),original);
   await button('复制标题',panel).click();await panel.getByRole('status').filter({hasText:'标题已复制'}).waitFor();
   assert.equal(await app.evaluate(({clipboard})=>clipboard.readText()),title);
   await changeDouyinPage(empty.tabId,'','','?default-tab=3');
   await button('填入官网',panel).click();await panel.getByRole('status').filter({hasText:'打开官网账号菜单'}).waitFor();
   assert.deepEqual(await readEditor(empty.tabId),original);
   mark('官网账号切换或未显示抖音号时保留全部官网内容，本地复制仍可用');
   for(const [tab,search] of [['',''],['发布视频','?default-tab=3'],['发布文章','?default-tab=3']]){
    await changeDouyinPage(empty.tabId,p.publicHandle,tab,search);
    await button('填入官网',panel).click();await panel.getByRole('status').filter({hasText:'请在当前抖音图文创作页填写'}).waitFor();
    assert.deepEqual(await readEditor(empty.tabId),original);
   }
   await changeDouyinPage(empty.tabId,p.publicHandle,'发布图文','');
   await button('填入官网',panel).click();await panel.getByText('已填入官网，请核对原文',{exact:true}).waitFor();
   const rendered=await readEditor(empty.tabId);
   assert.equal(rendered.title,title);assert.equal(rendered.body,edited+'\n'+tags);
   const filledSite=await app.evaluate(async(_,id)=>{
    const wc=globalThis.rpaTest.browser.tabs.get(id).wc;
    const labelled=await wc.executeJavaScript('document.querySelector("[name=body]").hasAttribute("aria-label")');
    if(labelled)throw Error('抖音正文夹具不应依赖额外标签');
    return (await wc.capturePage()).toPNG().toString('base64');
   },empty.tabId);
   await fs.writeFile(path.join(dir,'douyin-filled.png'),Buffer.from(filledSite,'base64'));
   await button('填入官网',panel).click();await panel.getByText('官网已有相同稿件',{exact:true}).waitFor();
   assert.deepEqual(await readEditor(empty.tabId),rendered);
   mark('缺失图文标志及选中视频、文章时拒绝填入，无参数但已选中图文时准确回读');
   mark('抖音填入按钮仅在本人点击后写入标题、正文和话题，重复点击零新增，已有其他内容保留');
   await page.setViewportSize({width:390,height:844});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await button('收起',panel).click();assert.ok(await panel.getByRole('button',{name:'展开'}).isVisible());
   assert.ok(await page.locator('#browser-host').evaluate(el=>el.clientWidth>0&&el.clientHeight>=240));
   await page.screenshot({path:path.join(dir,'editor-mobile.png')});
   await page.setViewportSize({width:1440,height:920});
  }
  mark(p.nickname+'使用固定图文页，三项真实键盘粘贴、话题去重和本账号保存通过');
  if(p.platform==='xhs'){
   await button('运营助手',sidebar).click();await button('创作').click();
   const next=await open(button('打开创作页',page.locator('.cr-editor')));
   assert.notEqual(next.tabId,opened.tabId);
   assert.equal(await panel.getByLabel('本地稿件标题',{exact:true}).inputValue(),'已选运营草稿');
   const tab=id=>page.locator('[data-tab-id="'+id+'"]');
   await tab(opened.tabId).getByRole('tab').click();await tab(opened.tabId).locator('[role=tab][aria-selected=true]').waitFor();
   assert.equal(await panel.getByLabel('本地稿件正文',{exact:true}).inputValue(),edited);
   await tab(next.tabId).getByRole('tab').click();await tab(next.tabId).getByRole('button',{name:/关闭标签/}).click();
   await tab(next.tabId).waitFor({state:'detached'});
   assert.equal(await panel.getByLabel('本地稿件正文',{exact:true}).inputValue(),edited);
   await button('新建浏览器标签').click();await panel.waitFor({state:'hidden'});
   mark('同账号两篇稿件跟随各自标签，关闭第二篇保留第一篇，普通网页隐藏稿件');
  }
 }
 const writes=await app.evaluate(()=>globalThis.fixtureEditorRequests.filter(r=>r.method!=='GET'&&r.method!=='HEAD').length);
 assert.equal(writes,0);assert.deepEqual(errors,[]);mark('两个平台的测试会话只访问隔离页面，零提交请求');
}catch(e){process.exitCode=1;errors.push(e.message);console.error(e);await page?.screenshot({path:path.join(dir,'failure.png'),timeout:3000}).catch(()=>{});}
finally{await app?.close();await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({checks,errors,ok:!process.exitCode},null,2));console.log(dir);}
