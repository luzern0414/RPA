import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import * as asar from '@electron/asar';

const root=path.resolve('.');
const {version}=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const staged=process.argv.includes('--stage');
const app=path.join(root,staged?'.cache/dealer-stage-'+version:'','release/win-unpacked');
const cache=await fs.realpath(path.join(root,'.cache'));
const dir=await fs.mkdtemp(path.join(cache,'dealer-packaged-'));
const report={at:new Date().toISOString(),version,checks:[]},children=[];
const delay=ms=>new Promise(r=>setTimeout(r,ms)),exec=promisify(execFile);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function ready(file,child){for(let i=0;i<150;i++){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{}if(child.exitCode!==null)throw Error('Packaged process exited before ready');await delay(200);}throw Error('Packaged process timed out');}
function launch(exe,args,env){const child=spawn(exe,args,{cwd:app,windowsHide:true,stdio:'ignore',env});children.push(child);return child;}
let upstream;
try{
 const archive=path.join(app,'resources/app.asar');
 const files=asar.listPackage(archive);assert.ok(!files.some(f=>/\/(apikey\.txt|\.env(?:\..*)?|access\.json|keys\.json|master\.key|state\.json|connection\.json)$/i.test(f.replaceAll('\\','/'))));
 for(const member of ['ui/vendor/three/three.module.js','ui/vendor/three/three.core.js','ui/dashboard.js','ui/resources.js','ui/motion.js','src/managed-client.mjs','src/resource-library.mjs','src/access.mjs','src/key-code.mjs','src/main.mjs','src/runtime-output.mjs','src/browser.mjs','src/acquisition-history.mjs','src/acquisition-activity.mjs','src/acquisition.mjs','src/campaign-comments.mjs','src/acquisition-intent.mjs','src/search-browser.mjs','src/xhs-public-search.mjs','src/xhs-author-notes.mjs','src/search-experience.mjs','src/post-identity.mjs','src/social-dom.mjs','src/collection.mjs','src/comment-location.mjs','src/readonly-web-preload.cjs','src/service.mjs','ui/acquisition-progress.js','src/post-reply.mjs','ui/access.js','ui/dealer.css','ui/index.html','ui/app.js','ui/journey.js','ui/journey.css','ui/workbench.js','config/key-service.json'])assert.equal(sha(asar.extractFile(archive,path.normalize(member))),sha(await fs.readFile(path.join(root,member))),member);
 for(const member of ['src/key-server.mjs','src/key-vault.mjs','src/key-service-main.mjs','src/managed-accounts.mjs','src/token-usage.mjs','ui/key-admin-accounts.js','ui/key-admin.html','ui/key-admin.js'])assert.equal(sha(await fs.readFile(path.join(app,'resources/key-service',member))),sha(await fs.readFile(path.join(root,member))),member);
 report.checks.push('packaged source bytes match current source; no private configuration files in app archive');
 const management=launch(path.join(app,'resources/collector/.runtime/node/node.exe'),[path.join(app,'resources/key-service/src/key-service-main.mjs')],{...process.env,DEALER_KEY_DATA:path.join(dir,'manager'),DEALER_KEY_PORT:'0'});
 const service=await ready(path.join(dir,'manager/service.json'),management);
 const env={...process.env,DEALER_MANAGER_URL:service.origin,RPA_HOME:dir,RPA_DATA_DIR:path.join(dir,'client'),RPA_PORT:'0'};delete env.ELECTRON_RUN_AS_NODE;delete env.RPA_TEST_MODE;delete env.RPA_TEST_ORIGIN;
 const desktop=launch(path.join(app,'Dealer.exe'),[],env),connection=await ready(path.join(dir,'client/connection.json'),desktop);
 let cookie='rpa_session='+connection.token;
 async function client(route,input){const r=await fetch(connection.url+route,{method:input===undefined?'GET':'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},...(input===undefined?{}:{body:JSON.stringify(input)})});if(r.headers.get('set-cookie'))cookie='rpa_session='+connection.token+'; '+r.headers.get('set-cookie').split(';')[0];return {status:r.status,data:await r.json()};}
 const machineTool=name=>fetch(connection.url+'/api/tool',{method:'POST',headers:{Authorization:'Bearer '+connection.token,'Content-Type':'application/json'},body:JSON.stringify({name})});
 assert.equal((await client('/api/state')).status,401);
 const beforeLogin=await machineTool('campaign_search');
 assert.equal(beforeLogin.status,401);assert.equal((await beforeLogin.json()).error,'login_required');
 assert.equal((await client('/api/access/setup',{username:'package-test',password:randomBytes(24).toString('base64url')})).status,200);
 const state=(await client('/api/state')).data;assert.equal(state.version,version);assert.equal(state.collector.available,true);report.checks.push('real packaged Dealer starts, enforces local login and loads bundled collector');
 assert.equal((await machineTool('app_state')).status,200);
 const localTool=async(name,args)=>{
  const response=await client('/api/tool',{name,arguments:args});
  assert.equal(response.status,200,name);return response.data.result;
 };
 const fixtureProfile=await localTool('profile_create',{name:'规则验收',platform:'douyin'});
 const rule=await localTool('auto_reply_rule_save',{profileId:fixtureProfile.id,keyword:'预约',text:'请告诉我希望预约的时段。',enabled:true});
 const preview=text=>localTool('auto_reply_preview',{profileId:fixtureProfile.id,text});
 assert.equal((await preview('周末可以预约吗？')).reply,'请告诉我希望预约的时段。');
 assert.equal((await preview('请勿联系，取消预约')).matched,false);
 await localTool('auto_reply_rule_remove',{profileId:fixtureProfile.id,ruleId:rule.id});
 assert.equal((await preview('预约')).matched,false);
 assert.equal(state.platformAccess.xhs.writeAllowed,false);
 report.checks.push('packaged RiveScript matches Chinese, honors opt-out and applies rule removal offline');
 let adminCookie='';async function manager(route,input){const r=await fetch(service.origin+'/api/'+route,{method:'POST',headers:{Cookie:adminCookie,'Content-Type':'application/json'},body:JSON.stringify(input)});if(r.headers.get('set-cookie'))adminCookie=r.headers.get('set-cookie').split(';')[0];assert.equal(r.status,200);return r.json();}
 await manager('access/setup',{username:'key-admin-test',password:randomBytes(24).toString('base64url')});
 let calls=0;upstream=http.createServer(async(req,res)=>{let raw='';for await(const p of req)raw+=p;const data=JSON.parse(raw);calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({usage:{prompt_tokens:9,completion_tokens:2,total_tokens:11},model:data.model,choices:[{message:{role:'assistant',content:'OK'},finish_reason:'stop'}]}));});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 const baseUrl='http://127.0.0.1:'+upstream.address().port;
 const {record}=await manager('keys/save',{name:'package-only-fixture',baseUrl,model:'packaged-model',apiKey:'disposable-package-test-key'});
 const {code}=await manager('keys/issue',{id:record.id});
 assert.equal((await client('/api/access/code_save',{code})).status,200);
 const check=()=>client('/api/tool',{name:'ai_check',arguments:{}});
 let result=await check();assert.equal(result.status,200);assert.equal(result.data.result.model,'packaged-model');assert.equal(calls,1);
 await manager('keys/save',{id:record.id,name:'updated-package-fixture',baseUrl,model:'updated-packaged-model'});
 result=await check();assert.equal(result.data.result.model,'updated-packaged-model');assert.equal(calls,2);
 await manager('keys/toggle',{id:record.id,enabled:false});result=await check();assert.equal(result.status,400);assert.equal(result.data.error.code,'key_disabled');assert.equal(calls,2);
 report.checks.push('packaged Node management and real Electron safeStorage: import, call, update and disable verified with local upstream');
 const saved=await fs.readFile(path.join(dir,'client/access.json'),'utf8');assert.ok(!saved.includes(code)&&!saved.includes('disposable-package-test-key'));report.checks.push('packaged client persists encrypted configuration code');
 await manager('keys/toggle',{id:record.id,enabled:true});
 const newPassword=randomBytes(20).toString('base64url');
 const {account}=await manager('keys/account_save',{username:'package-member',password:newPassword,limit:5000,configId:record.id});
 assert.equal((await client('/api/access/logout',{})).status,200);
 assert.equal((await machineTool('app_state')).status,401);
 const managed=await client('/api/access/login',{username:'package-member',password:newPassword});assert.equal(managed.status,200);assert.equal(managed.data.user.ai.mode,'account');
 const managedState=await client('/api/state');assert.equal(managedState.data.ai.source,'account');assert.equal(managedState.data.profiles.length,0);
 assert.equal((await check()).status,200);assert.equal(calls,3);assert.equal((await manager('keys/accounts',{})).accounts[0].used,11);
 await manager('keys/account_save',{id:account.id,enabled:false});assert.equal((await client('/api/state')).status,401);
 report.checks.push('packaged managed account signs in directly, uses its assigned gateway, settles exact usage and loses access on disable');
 report.ok=true;
}catch(e){report.ok=false;report.error=e.message;process.exitCode=1;}
finally{
 if(upstream)await new Promise(r=>upstream.close(r));
 for(const child of children.reverse())if(child.exitCode===null)await exec('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true}).catch(()=>{});
 try{
  const target=await fs.realpath(dir);
  assert.equal(path.dirname(target),cache);assert.ok(path.basename(target).startsWith('dealer-packaged-'));
  await fs.rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  report.tempRemoved=true;
 }catch(error){report.tempRemoved=false;report.ok=false;report.cleanupError=error.code||error.message;process.exitCode=1;}
 await fs.writeFile(path.join(root,staged?'.cache/dealer-staged-result.json':'.cache/dealer-packaged-result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}
