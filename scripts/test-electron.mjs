import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
const require=createRequire(import.meta.url);const root=path.resolve('.');const dir=path.join(root,'test-results/electron-'+Date.now());await fs.mkdir(dir,{recursive:true});
const fixture=await fs.readFile('tests/fixture.html'),xhsFixture=await fs.readFile('tests/xhs-dom-fixture.html'),dyFixture=await fs.readFile('tests/douyin-dom-fixture.html');const fixtureServer=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html; charset=utf-8');r.end(q.url==='/xhs-structure'?xhsFixture:['/dy-structure','/user/self'].includes(q.url)?dyFixture:q.url==='/ai-reply'?fixture.toString().replaceAll('/user/profile/','/user/').replaceAll('fixture-self','fixture-agent-author'):q.url==='/dy-post'?fixture.toString().replaceAll('/user/profile/','/user/'):fixture);});await new Promise(r=>fixtureServer.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${fixtureServer.address().port}`;
const paths=prepareStorage(storagePaths({root,env:{...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir}}));
for(const key of ['TEMP','TMP','TMPDIR'])process.env[key]=paths.temp;
const keyFile=path.join(dir,'apikey.txt');
const env={...storageEnvironment(paths),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin,RPA_PORT:'0',RPA_AI_KEY_FILE:keyFile};
delete env.ELECTRON_RUN_AS_NODE;
const modelCalls={route:0,write:0};
const draftedText='具体从哪开始还得看业务情况，现在的信息还不足以确定。';
const gateway=http.createServer(async(q,r)=>{
 let raw='';for await(const chunk of q)raw+=chunk;
 const body=JSON.parse(raw),toolResult=body.messages.some(m=>m.role==='tool');
 const toolCall=body.tools?.some(t=>t.function.name==='reply_comment');
 let message={role:'assistant',content:'OK'};
 if(body.tools&&!toolResult){
  message={role:'assistant',content:null,tool_calls:[{id:'fixture-scroll',type:'function',function:toolCall?
   {name:'reply_comment',arguments:JSON.stringify({commentId:'fixture-parent',text:'先梳理主要角色和场景，再确认需求。'})}:
   {name:'scroll',arguments:'{}'}}]};
 }else if(body.tools)message.content='已向下浏览并读取测试页面。';
 else if(body.response_format?.type==='json_object'){modelCalls.route++;message.content=JSON.stringify({category:'direct'});}
 else if(body.messages[1]?.content.startsWith('{') && JSON.parse(body.messages[1].content).类别){modelCalls.write++;message.content=draftedText;}
 r.setHeader('Content-Type','application/json');r.end(JSON.stringify({model:'fixture-model',choices:[{message}]}));
});
await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
await fs.writeFile(keyFile,'fixture-secret-first-line\nignored-second-line');
await fs.writeFile(path.join(dir,'config.json'),JSON.stringify({ai:{baseUrl:'http://127.0.0.1:'+gateway.address().port,model:'fixture-model',keyFile}}));
let app;const results=[];const mark=name=>{results.push({name,status:'passed'});console.log('PASS',name);};
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.getByRole('heading',{name:'获客主题',exact:true}).waitFor();await page.getByRole('button',{name:'内置浏览器',exact:true}).click();await page.locator('.browser-panel:visible').waitFor();mark('desktop UI starts');
 const conn=JSON.parse(await fs.readFile(path.join(dir,'connection.json')));const call=async(name,args={})=>{const r=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});const v=await r.json();assert.equal(v.ok,true,JSON.stringify(v));return v.result;};
 let p=await call('profile_create',{name:'本地测试账号',platform:'xhs',temporary:false});await call('browse_open',{profileId:p.id,url:origin+'/post'});const read=await call('comments_read',{profileId:p.id,expand:true});assert.equal(read.comments[0].id,'fixture-parent');assert.equal(read.accountId,'fixture-self');mark('Luz-Crawl reads real Electron DOM and comment');
 const accountDetection=await app.evaluate(async({},pid)=>{
  const r=globalThis.rpaTest,profile=r.service.profile(pid);
  const inspect=async()=> (await r.browser.read(profile)).accountId;
  await r.browser.evaluate(profile,()=>{delete document.body.dataset.rpaFixture;const header=document.createElement('header');header.id='identity-probe-author';header.innerHTML='<a href="/user/profile/post-author">我</a>';document.body.append(header);});
  const authorOnly=await inspect();
  await r.browser.evaluate(profile,()=>{const menu=document.createElement('ul');menu.id='identity-probe-nav';menu.style.display='none';menu.innerHTML='<li><a href="/explore">首页</a></li><li><a href="/notification">通知</a></li><li><a href="/user/profile/current-account">我</a></li>';document.body.append(menu);});
  const hiddenSidebar=await inspect();
  await r.browser.evaluate(profile,()=>{const link=document.createElement('a');link.href='/user/profile/conflicting-account';link.textContent='我';document.querySelector('#identity-probe-nav').append(link);});
  const conflicting=await inspect();
  await r.browser.evaluate(profile,()=>{document.querySelector('#identity-probe-author').remove();document.querySelector('#identity-probe-nav').remove();document.body.dataset.rpaFixture='yes';});
  return {authorOnly,hiddenSidebar,conflicting};
 },p.id);assert.equal(accountDetection.authorOnly,null);assert.equal(accountDetection.hiddenSidebar,'current-account');assert.equal(accountDetection.conflicting,null);mark('self identity uses XHS navigation, survives hidden sidebar and rejects author or ambiguous accounts');
 await call('browse_open',{profileId:p.id,url:origin+'/xhs-structure'});
 const relationships=await call('comments_read',{profileId:p.id,expand:false});
 assert.equal(relationships.comments.find(c=>c.id==='direct-child').parent_id,'root-comment');
 assert.equal(relationships.comments.find(c=>c.id==='nested-child').parent_id,null);
 assert.equal(relationships.comments.find(c=>c.id==='nested-child').thread_id,'root-comment');
 mark('XHS sibling containers preserve thread identity without inventing nested reply parents');
 const targeting=await app.evaluate(async({},pid)=>{
  const r=globalThis.rpaTest,p=r.service.profile(pid),snapshot=await r.browser.read(p),target=snapshot.comments.find(c=>c.id==='root-comment'),original=r.browser.testOrigin;const result={};
  r.browser.testOrigin=null;
  try{
   result.valid=(await r.browser.focusReply(p,target)).ok;
   await r.browser.evaluate(p,()=>{document.querySelector('.reply-content .reply').textContent='回复 另一位读者';});
   try{await r.browser.focusReply(p,target);}catch(e){result.wrongAuthor=e.code;}
   await r.browser.evaluate(p,()=>{document.querySelector('.reply-content .reply').textContent='回复 王汪汪';document.querySelector('.reply-content .content').textContent='同作者的另一条评论';});
   try{await r.browser.focusReply(p,target);}catch(e){result.wrongBody=e.code;}
   // Changing the reply target after focus must also fail before entering text.
   try{await r.browser.fill(p,'不应被填入',target);}catch(e){result.changedBeforeFill=e.code;}
   result.editorText=await r.browser.evaluate(p,()=>document.querySelector('#content-textarea').innerText);
  }finally{r.browser.testOrigin=original;}
  return result;
 },p.id);
 assert.equal(targeting.valid,true);assert.equal(targeting.wrongAuthor,'reply_target_unverified');assert.equal(targeting.wrongBody,'reply_target_unverified');assert.equal(targeting.changedBeforeFill,'reply_target_unverified');assert.equal(targeting.editorText,'');
 mark('composer requires exact target author and body and revalidates before fill');
 await call('browse_open',{profileId:p.id,url:origin+'/post'});await call('comments_read',{profileId:p.id,expand:false});
 await page.getByRole('button',{name:'评论处理',exact:true}).click();
 await page.getByRole('button',{name:/测试读者/}).click();
 assert.ok(await page.getByRole('button',{name:'平台只读',exact:true}).isDisabled());
 assert.equal(await page.getByRole('button',{name:'确认发送',exact:true}).count(),0);
 mark('XHS desktop permits comment reads and offers local drafts with the send control disabled');
 await page.getByRole('button',{name:'网页浏览',exact:true}).click();await page.locator('#browser-host:visible').waitFor();
 p=await call('profile_create',{name:'抖音手工回复夹具',platform:'douyin',temporary:false});
 await call('browse_open',{profileId:p.id,url:origin+'/dy-post'});await call('comments_read',{profileId:p.id,expand:false});
 await page.getByRole('button',{name:'评论处理',exact:true}).click();await page.getByRole('button',{name:/测试读者/}).click();await page.getByRole('textbox',{name:'回复内容'}).fill('建议先梳理主要角色和使用场景。');await page.getByRole('button',{name:'准备回复',exact:true}).click();await page.getByRole('button',{name:'确认发送',exact:true}).click();await page.getByText('已核实新回复及其所属评论',{exact:true}).waitFor({timeout:15000});const state=await call('app_state');assert.equal(state.drafts[0].status,'confirmed');mark('UI prepare -> send -> verified new child reply');
 await page.screenshot({path:path.join(dir,'desktop.png')});
 const active=await app.evaluate(async({})=>{const r=globalThis.rpaTest;const profile=r.store.data.profiles[0];const {wc,ses}=await r.browser.get(profile);return {remoteNode:await wc.executeJavaScript('typeof process'),cookies:(await ses.cookies.get({})).map(c=>c.name)};});assert.equal(active.remoteNode,'undefined');assert.ok(active.cookies.includes('fixture-cookie'));mark('remote page has no Node access');
 await page.getByRole('button',{name:'网页浏览',exact:true}).click();
 const temp=await call('profile_create',{name:'临时隔离',platform:'douyin',temporary:true});const isolated=await app.evaluate(async({},pid)=>{const r=globalThis.rpaTest;return (await (await r.browser.get(r.service.profile(pid))).ses.cookies.get({})).length;},temp.id);assert.equal(isolated,0);await call('browse_open',{profileId:temp.id,url:origin+'/douyin'});assert.equal((await call('comments_read',{profileId:temp.id})).comments.length,1);
 await call('browse_open',{profileId:temp.id,url:origin+'/dy-structure'});const dy=await call('comments_read',{profileId:temp.id,expand:false});assert.equal(dy.comments[0].text,'应该从哪里开始？');assert.equal(dy.comments[0].author,'读者');assert.equal(dy.comments[0].time,'1小时前·广东');assert.equal(dy.comments[1].parent_id,'dy-parent');assert.equal(dy.accountId,null);
 const dyEditor=await app.evaluate(async({},pid)=>{const r=globalThis.rpaTest,p=r.service.profile(pid),original=r.browser.testOrigin;try{r.browser.testOrigin=null;return await r.browser.replyEditor(p,{id:'dy-parent',author:'读者',text:'应该从哪里开始？'});}finally{r.browser.testOrigin=original;}},temp.id);assert.equal(dyEditor.replyContext.commentId,'dy-parent');
 const nativeFill=await app.evaluate(async({},pid)=>{const r=globalThis.rpaTest,p=r.service.profile(pid);let button;try{button=await r.browser.fill(p,'先明确需求和使用场景。',{id:'dy-parent',author:'读者',text:'应该从哪里开始？'});}catch(e){const geom=await r.browser.evaluate(p,()=>{const n=document.querySelector('[contenteditable]'),b=n.getBoundingClientRect();return {viewport:[innerWidth,innerHeight],target:[b.x,b.y,b.width,b.height],hit:document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.outerHTML.slice(0,140)};});throw Error(e.message+JSON.stringify({geom,visible:r.browser.views.get(pid).view.getVisible(),active:r.browser.active===pid}));}return {button,input:await r.browser.evaluate(p,()=>({text:document.querySelector('[contenteditable]').innerText,native:document.querySelector('[contenteditable]').dataset.nativeInput}))};},temp.id);assert.equal(nativeFill.input.text,'先明确需求和使用场景。');assert.equal(nativeFill.input.native,'yes');assert.equal(nativeFill.button.method,'douyin_composer_arrow');mark('Draft.js receives trusted input and selects only the enabled scoped send arrow');
 const uncoveredSend=await app.evaluate(async({},pid)=>{const r=globalThis.rpaTest,p=r.service.profile(pid);await r.browser.evaluate(p,()=>{document.body.style.paddingBottom='1500px';const button=document.querySelector('#fixture-send');button.style.cssText='display:block;margin-top:900px;width:36px;height:36px';button.onclick=()=>{document.body.dataset.sendCount=String(Number(document.body.dataset.sendCount||0)+1);};const mini=document.createElement('div');mini.id='mini-player';mini.style.cssText='position:fixed;left:0;right:0;top:30%;height:40%;z-index:999';document.body.append(mini);});await r.browser.submit(p,{selector:'[data-rpa-send="current"]',method:'douyin_composer_arrow'},{id:'dy-parent',author:'读者',text:'应该从哪里开始？'});return r.browser.evaluate(p,()=>({clicks:Number(document.body.dataset.sendCount),overlayPresent:!!document.querySelector('#mini-player')}));},temp.id);assert.equal(uncoveredSend.clicks,1);assert.equal(uncoveredSend.overlayPresent,true);mark('Douyin send scrolls clear of the floating player and dispatches exactly one click');
 await call('browse_open',{profileId:temp.id,url:origin+'/user/self'});assert.equal((await call('browse_read',{profileId:temp.id})).accountId,'MS4fixtureSelf');mark('Douyin separates body/author/time and binds nested editor; self identity only on own canonical profile');
 await call('profile_close',{profileId:temp.id});mark('separate account cookies and temporary close');
 await call('profile_select',{profileId:p.id});await call('browse_scroll',{profileId:p.id,steps:1});mark('bounded browser scroll');
 await page.getByRole('button',{name:'评论处理',exact:true}).click();await page.getByRole('button',{name:'AI 浏览',exact:true}).click();await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByText(/连接成功 · fixture-model/).waitFor();mark('UI reads external key and checks compatible AI gateway');
 await page.getByRole('textbox',{name:'浏览任务',exact:true}).fill('向下浏览一次并总结');await page.getByRole('button',{name:'运行任务',exact:true}).click();await page.getByText('已向下浏览并读取测试页面。',{exact:true}).waitFor({timeout:30000});const agentState=await call('app_state');assert.equal(agentState.runs[0].status,'completed');assert.equal(agentState.runs[0].steps[1].action,'scroll');assert.ok(agentState.runs[0].pages[1].text.includes('测试读者'));assert.ok(!JSON.stringify(agentState).includes('fixture-secret-first-line'));await page.screenshot({path:path.join(dir,'ai-task.png')});mark('AI tools drive Electron DOM with observable steps and no key exposure');
 const replay=await call('ai_browse',{profileId:p.id,task:'向下浏览一次并总结',requestId:agentState.runs[0].requestId});assert.equal(replay.id,agentState.runs[0].id);assert.equal((await call('app_state')).runs.length,1);mark('AI request ID prevents duplicate execution');
 await page.getByRole('button',{name:'网页数据',exact:true}).click();await page.getByRole('button',{name:'导出评论表格',exact:true}).click();await page.getByText(/已保存：/).waitFor();const exports=await fs.readdir(path.join(dir,'exports'));const exported=await fs.readFile(path.join(dir,'exports',exports[0]),'utf8');assert.ok(exports[0].endsWith('.csv'));assert.ok(exported.includes('测试读者'));assert.ok(exported.includes('评论原文'));await page.getByRole('button',{name:'评论',exact:true}).click();mark('UI exports actual loaded comments as readable CSV');
 await page.getByRole('button',{name:'网页浏览',exact:true}).click();await page.locator('#browser-host:visible').waitFor();
 p=await call('profile_create',{name:'抖音独立测试作者',platform:'douyin',temporary:false});
 await call('browse_open',{profileId:p.id,url:origin+'/ai-reply'});await page.getByRole('button',{name:'评论处理',exact:true}).click();await page.getByRole('button',{name:'AI 浏览',exact:true}).click();await page.getByText('允许 AI 发送 1 条回复',{exact:true}).click();assert.equal(await page.getByRole('checkbox',{name:'允许 AI 发送 1 条回复',exact:true}).isChecked(),true);await page.getByRole('textbox',{name:'浏览任务',exact:true}).fill('对测试读者的评论给出一条实用回复并发送');await page.getByRole('button',{name:'运行任务',exact:true}).click();await page.getByText('AI 已生成并发送一条回复，程序已回查核实父评论、发送账号和新增回复。',{exact:true}).waitFor({timeout:30000});const replyRun=(await call('app_state')).runs.at(-1);assert.equal(replyRun.reply.status,'confirmed');assert.equal(replyRun.reply.commentId,'fixture-parent');assert.deepEqual(modelCalls,{route:1,write:1});assert.ok((await call('app_state')).drafts.some(d=>d.text===draftedText&&d.status==='confirmed'));assert.ok(replyRun.steps.some(s=>s.action==='reply_comment'));await page.screenshot({path:path.join(dir,'ai-reply.png')});await page.getByRole('button',{name:'评论',exact:true}).click();mark('AI autonomously drafts and drives one verified reply when explicitly enabled');
 const illegal=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name:'browse_open',arguments:{profileId:p.id,url:'file:///C:/Windows/'}})});assert.equal(illegal.status,400);mark('disallowed navigation rejected');
 await page.getByRole('button',{name:'操作记录',exact:true}).click();await page.getByRole('button',{name:'回复与核实',exact:true}).click();await page.locator('.draft-history:visible').first().waitFor();assert.equal(await page.locator('.operation-page .el-table:visible').count(),0);mark('records UI works');
 const newWindow=app.waitForEvent('window');await app.evaluate(async({BrowserWindow},url)=>{const w=new BrowserWindow({width:390,height:884,webPreferences:{partition:'rpa-workbench-ui',contextIsolation:true,nodeIntegration:false,sandbox:true}});w.setMenu(null);await w.loadURL(url+'/#comments');},conn.url);const narrow=await newWindow;await narrow.locator('.comments-heading').waitFor();assert.ok(await narrow.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await narrow.getByRole('textbox',{name:'筛选已加载评论'}).fill('新项目');await narrow.getByRole('button',{name:/测试读者/}).waitFor();await narrow.screenshot({path:path.join(dir,'mobile.png')});await narrow.close();mark('390px UI displays and filters comments without overflow');
 assert.deepEqual(errors,[]);mark('no frontend runtime exceptions');
 await app.close();app=null;
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});await (await app.firstWindow()).getByRole('heading',{name:'获客主题',exact:true}).waitFor();const persisted=await app.evaluate(async({})=>{for(let i=0;!globalThis.rpaTest&&i<200;i++)await new Promise(r=>setTimeout(r,25));const r=globalThis.rpaTest;return {profiles:r.store.data.profiles.length,cookies:(await (await r.browser.get(r.store.data.profiles[0])).ses.cookies.get({})).map(c=>c.name),status:r.store.data.drafts[0].status};});assert.equal(persisted.profiles,3);assert.ok(persisted.cookies.includes('fixture-cookie'));assert.equal(persisted.status,'confirmed');mark('restart retains persistent login and reply ledger');
}catch(e){results.push({name:'execution',status:'failed',error:e.stack});console.error(e);if(app){const w=await app.firstWindow();console.log('UI diagnostic',await w.locator('.assistant-panel').innerText().catch(()=>''));await w.screenshot({path:path.join(dir,'failure.png'),timeout:4000}).catch(()=>{});}process.exitCode=1;}finally{if(app)await app.close();await new Promise(r=>fixtureServer.close(r));await new Promise(r=>gateway.close(r));await fs.writeFile(path.join(dir,'results.json'),JSON.stringify({at:new Date().toISOString(),fixture:true,results},null,2));console.log('Evidence:',dir);}

