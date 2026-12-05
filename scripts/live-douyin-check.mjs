import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url),dir=path.resolve(process.env.RPA_DATA_DIR||'data');
const env={...process.env,RPA_DATA_DIR:dir};delete env.ELECTRON_RUN_AS_NODE;delete env.RPA_TEST_MODE;delete env.RPA_TEST_ORIGIN;
const report={at:new Date().toISOString(),platform:'douyin',realPlatform:true,steps:[],replySent:false};let app;
try{
 app=await electron.launch({executablePath:require('electron'),args:[path.resolve('.')],env,timeout:60000});const ui=await app.firstWindow();await ui.getByRole('heading',{name:'小红书工作账号',exact:true}).waitFor();
 const conn=JSON.parse(await fs.readFile(path.join(dir,'connection.json'),'utf8'));
 const call=async(name,args={})=>{const r=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});const v=await r.json();if(!v.ok)throw Object.assign(Error(v.error.message),{code:v.error.code});return v.result;};
 const state=await call('app_state'),p=state.profiles.find(p=>p.platform==='douyin'&&!p.temporary);if(!p)throw Error('Persistent Douyin profile unavailable');
 for(const [name,args] of [['browse_open',{url:'https://www.douyin.com/jingxuan'}],['comments_read',{expand:false}],['browse_capture',{}]]){
  try{const v=await call(name,{profileId:p.id,...args});const row={name,ok:true,url:v.url,title:v.title,gate:v.gate,gateText:v.gate_text,loginNotice:v.login_notice,comments:v.comments?.length,accountRecognized:!!v.accountId,text:v.text?.slice(0,2500),path:v.path};report.steps.push(row);console.log(JSON.stringify(row));}
  catch(e){const row={name,ok:false,code:e.code,error:e.message};report.steps.push(row);console.log(JSON.stringify(row));}
 }
 const comments=report.steps.find(s=>s.name==='comments_read');report.status=comments?.gate?'blocked':comments?.ok&&comments.comments?'comments_read':'unverified';
 await call('profile_select',{profileId:state.profiles.find(p=>p.platform==='xhs').id});
}catch(e){report.error=e.message;report.status='failed';console.error(e.message);process.exitCode=1;}finally{if(app)await app.close();await fs.writeFile('docs/04-工程记录/live-douyin-0.1.1.json',JSON.stringify(report,null,2));}
