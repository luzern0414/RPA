import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),root=path.resolve('.'),dir=path.join(root,'test-results/live-reply-'+Date.now());await fs.mkdir(dir,{recursive:true});
const fixture=await fs.readFile('tests/fixture.html');const server=http.createServer((_q,r)=>{r.setHeader('Content-Type','text/html; charset=utf-8');r.end(fixture);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
await fs.writeFile(path.join(dir,'config.json'),JSON.stringify({ai:{model:'deepseek-v4.1-flash',timeoutMs:90000}}));const env={...process.env,RPA_DATA_DIR:dir,RPA_PORT:'0',RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin};delete env.ELECTRON_RUN_AS_NODE;
let app;const evidence={at:new Date().toISOString(),modelReal:true,replyTarget:'local_fixture',socialReplyVerified:false};
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});const ui=await app.firstWindow();await ui.getByRole('heading',{name:'浏览器工作台'}).waitFor();const conn=JSON.parse(await fs.readFile(path.join(dir,'connection.json')));const call=async(name,args={})=>{const r=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});const v=await r.json();if(!v.ok)throw Object.assign(Error(v.error.message),{code:v.error.code});return v.result;};
 const p=await call('profile_create',{name:'真实 DeepSeek 回复测试',platform:'xhs',temporary:false});await call('browse_open',{profileId:p.id,url:origin+'/real-model-reply'});
 evidence.reply=await call('ai_browse',{profileId:p.id,task:'这是我自己的测试页面。请读取测试读者的评论，针对如何梳理新项目需求，生成一条 60 字以内有用的中文回复，并使用 reply_comment 发送。一次只调用一个工具，不需要额外读取或滚动。',allowReply:true,maxSteps:3,requestId:'real-deepseek-one-reply'});
 assert.equal(evidence.reply.reply?.status,'confirmed',evidence.reply.error);assert.equal(evidence.reply.steps.at(-1).action,'reply_comment');console.log(JSON.stringify({name:'DeepSeek -> RPA reply',target:'local_fixture',status:evidence.reply.reply.status,text:evidence.reply.reply.text,model:evidence.reply.model}));await ui.getByRole('button',{name:'AI 浏览',exact:true}).click();await ui.screenshot({path:path.join(dir,'ai-reply.png')});evidence.screenshot=await call('browse_capture',{profileId:p.id});
 const douyin=await call('profile_create',{name:'抖音页面诊断',platform:'douyin',temporary:true});let navError;try{await call('browse_open',{profileId:douyin.id,url:'https://www.douyin.com/'});}catch(e){navError={code:e.code,message:e.message};}
 const observed=await call('browse_read',{profileId:douyin.id});evidence.douyin={navigationError:navError,url:observed.url,title:observed.title,gate:observed.gate,chars:observed.text.length,comments:observed.comments.length};console.log(JSON.stringify(evidence.douyin));await call('profile_close',{profileId:douyin.id});evidence.ok=true;
}catch(e){evidence.error=e.message;evidence.ok=false;console.error(e.message);process.exitCode=1;}finally{if(app)await app.close();await new Promise(r=>server.close(r));await fs.writeFile(path.join(dir,'results.json'),JSON.stringify(evidence,null,2));await fs.writeFile('docs/04-工程记录/live-deepseek-reply.json',JSON.stringify(evidence,null,2));console.log('Evidence:',dir);}
