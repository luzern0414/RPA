import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),root=path.resolve('.'),dir=path.join(root,'test-results/live-deepseek-'+Date.now());await fs.mkdir(dir,{recursive:true});
await fs.writeFile(path.join(dir,'config.json'),JSON.stringify({ai:{model:'deepseek-v4.1-flash',timeoutMs:90000}}));
const env={...process.env,RPA_DATA_DIR:dir,RPA_PORT:'0'};delete env.ELECTRON_RUN_AS_NODE;delete env.RPA_TEST_MODE;delete env.RPA_TEST_ORIGIN;
let app;const evidence={at:new Date().toISOString(),fixture:false,results:[]};
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});const ui=await app.firstWindow();await ui.getByRole('heading',{name:'浏览器工作台'}).waitFor();const conn=JSON.parse(await fs.readFile(path.join(dir,'connection.json')));
 const call=async(name,args={})=>{const r=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});const v=await r.json();assert.equal(v.ok,true,JSON.stringify(v));return v.result;};
 const p=await call('profile_create',{name:'真实网页验证',platform:'web',homeUrl:'https://api-docs.deepseek.com/',temporary:false});const opened=await call('browse_open',{profileId:p.id,url:p.homeUrl});assert.equal(opened.gate,null);assert.ok(opened.text.includes('DeepSeek'));assert.ok(opened.text.length>500);evidence.results.push({name:'real-page',url:opened.url,title:opened.title,chars:opened.text.length,links:opened.links.length,source:opened.source});console.log(JSON.stringify(evidence.results.at(-1)));
 await ui.getByRole('button',{name:'AI 浏览',exact:true}).click();await ui.getByRole('textbox',{name:'浏览任务',exact:true}).fill('请先使用 scroll 工具向下浏览一步，再根据实际页面提取 API 地址和推荐模型名，附来源网址。一次只调用一个工具。');await ui.getByRole('button',{name:'运行任务',exact:true}).click();
 let state;const deadline=Date.now()+210000;while(Date.now()<deadline){state=await call('app_state');if(state.runs.length&&state.runs.at(-1).status!=='running')break;await new Promise(r=>setTimeout(r,1500));}
 const run=state.runs.at(-1);evidence.run=run;assert.ok(run);assert.equal(run.status,'completed',run.error||run.status);assert.ok(run.steps.some(s=>s.action==='scroll'));assert.ok(run.summary);console.log(JSON.stringify({name:'real-model-browser',status:run.status,model:run.model,actions:run.steps.map(s=>s.action),summary:run.summary}));
 const exported=await call('browse_export',{profileId:p.id});evidence.export=exported;await ui.screenshot({path:path.join(dir,'workbench.png')});evidence.screenshot=await call('browse_capture',{profileId:p.id});
 const extracted=JSON.parse(await fs.readFile(exported.path));assert.equal(extracted.source,'live_browser_dom');assert.ok(extracted.text.includes('DeepSeek'));evidence.results.push({name:'export',status:'passed',chars:extracted.text.length});
 for(const platform of ['xhs','douyin']){const profile=await call('profile_create',{name:platform+'公开浏览验证',platform,temporary:true});const s=await call('browse_open',{profileId:profile.id,url:platform==='xhs'?'https://www.xiaohongshu.com/explore':'https://www.douyin.com/'});evidence.results.push({name:platform,url:s.url,title:s.title,gate:s.gate||null,comments:s.comments.length,accountRecognized:!!s.accountId,chars:s.text.length});console.log(JSON.stringify(evidence.results.at(-1)));await call('profile_close',{profileId:profile.id});}
 evidence.ok=true;
}catch(e){evidence.ok=false;evidence.error=e.message;console.error(e.message);process.exitCode=1;}finally{if(app)await app.close();await fs.writeFile(path.join(dir,'results.json'),JSON.stringify(evidence,null,2));await fs.writeFile('docs/04-工程记录/live-deepseek-browser.json',JSON.stringify(evidence,null,2));console.log('Evidence:',dir);}
