import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url),root=path.resolve('.'),dir=path.resolve(process.env.RPA_DATA_DIR||'data');
const env={...process.env,RPA_DATA_DIR:dir};delete env.ELECTRON_RUN_AS_NODE;delete env.RPA_TEST_MODE;delete env.RPA_TEST_ORIGIN;
const report={at:new Date().toISOString(),platform:'xhs',realModel:true,realPlatform:true,maxReplyAttempts:1};let app;
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});const ui=await app.firstWindow();await ui.getByRole('heading',{name:'小红书工作账号',exact:true}).waitFor();
 const conn=JSON.parse(await fs.readFile(path.join(dir,'connection.json'),'utf8'));
 const call=async(name,args={})=>{const r=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});const v=await r.json();if(!v.ok)throw Object.assign(Error(v.error.message),{code:v.error.code});return v.result;};
 const state=await call('app_state'),p=state.profiles.find(p=>p.platform==='xhs'&&!p.temporary);if(!p)throw Error('Persistent XHS profile unavailable');
 await call('profile_select',{profileId:p.id});const before=await call('comments_read',{profileId:p.id,expand:false});
 const target=before.comments.find(c=>c.id==='comment-6af95d56000000003101d9dc'&&c.author==='王汪汪'&&c.text==='提问不专业，就不可能获得专业回答');
 if(!target||!before.accountId||before.gate)throw Error('Expected target/account not verified before task');
 report.before={url:before.url,title:before.title,loaded:before.comments.length,target,threaded:before.comments.filter(c=>c.thread_id).length};
 await ui.getByRole('button',{name:'AI 浏览',exact:true}).click();
 report.run=await call('ai_browse',{profileId:p.id,task:'请针对当前作品中王汪汪的评论“提问不专业，就不可能获得专业回答”（comment-6af95d56000000003101d9dc），围绕提问需要交代背景、目标和限制，生成一条60字以内自然有用的中文回复，并调用reply_comment发送一次。只回复这条已读取评论；不要广告、联系方式、夸大承诺。不要切换作品。一次只调用一个工具。',allowReply:true,maxSteps:3,requestId:'xhs-one-reply-composer-fix-011'});
 if(report.run.reply?.status==='unknown'){
  // A read-only verification is safe; never issue a second send.
  await new Promise(r=>setTimeout(r,4000));report.readback=await call('reply_verify',{draftId:report.run.reply.draftId});
 }
 const after=await call('comments_read',{profileId:p.id,expand:false});const outcome=report.readback||report.run.reply;
 report.after={url:after.url,loaded:after.comments.length,gate:after.gate,related:after.comments.filter(c=>c.id===target.id||c.parent_id===target.id||c.thread_id===target.id||c.id===outcome?.replyId)};
 report.screenshot=await call('browse_capture',{profileId:p.id});await ui.screenshot({path:'docs/04-工程记录/live-xhs-ai-ui.png'});
 report.status=outcome?.status||report.run.status;
 console.log(JSON.stringify({status:report.status,runStatus:report.run.status,text:outcome?.text,error:outcome?.error||report.run.error,related:report.after.related.map(c=>({id:c.id,parent_id:c.parent_id,thread_id:c.thread_id,text:c.text,author:c.author}))},null,2));
}catch(e){report.error=e.message;report.status='failed';process.exitCode=1;console.error(e.message);}finally{if(app)await app.close();await fs.writeFile('docs/04-工程记录/live-xhs-ai-reply-0.1.1.json',JSON.stringify(report,null,2));}
