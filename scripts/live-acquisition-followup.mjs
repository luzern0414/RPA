import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';
const root=path.resolve('.'),require=createRequire(import.meta.url),paths=prepareStorage(storagePaths({root}));
const env={...storageEnvironment(paths),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:'http://127.0.0.1:1'};delete env.ELECTRON_RUN_AS_NODE;
let app;const report={at:new Date().toISOString(),version:'0.2.0',live:true,readOnly:true,platforms:[]};
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});await app.firstWindow();
 await app.evaluate(async()=>{for(let i=0;!globalThis.rpaTest&&i<200;i++)await new Promise(r=>setTimeout(r,25));globalThis.rpaTest.service.config.browseDelayMs=1800;});
 const conn=JSON.parse(await fs.readFile(path.join(paths.data,'connection.json')));const call=async(name,args={})=>{const response=await fetch(conn.url+'/api/tool',{method:'POST',headers:{Authorization:`Bearer ${conn.token}`,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args}),signal:AbortSignal.timeout(900000)});const result=await response.json();if(!result.ok)throw Error(result.error.message);return result.result;};
 report.collector=await app.evaluate(async()=>globalThis.rpaTest.service.collector.request(null,'doctor'));
 const c=(await call('app_state')).acquisition.campaigns[0];report.plan={keywords:c.keywords,method:c.method};console.log('DeepSeek plan:',c.keywords.length,'keywords');
 for(const p of (await call('app_state')).profiles.filter(p=>!p.temporary&&['xhs','douyin'].includes(p.platform))){
  const item={platform:p.platform};report.platforms.push(item);
  try{await call('profile_select',{profileId:p.id});item.search=await call('campaign_search',{campaignId:c.id,profileId:p.id,query:'美容院 会员系统 怎么选',collect:false});let state=await call('app_state');item.engine=state.acquisition.jobs[0]?.engine;item.notice=state.acquisition.jobs[0]?.notice;const posts=state.acquisition.posts.filter(v=>v.campaignIds.includes(c.id)&&v.platform===p.platform);item.posts=posts.map(v=>({id:v.id,title:v.title,url:v.url,source:v.source}));console.log(p.platform,JSON.stringify({posts:posts.length,engine:item.engine,blocked:item.search.blocked,notice:item.notice}));
   if(posts.length&&!item.search.blocked){const post=[...posts].sort((a,b)=>Number(b.reportedComments||0)-Number(a.reportedComments||0))[0];try{await call('post_collect',{postId:post.id,profileId:p.id,limit:100});}catch(e){item.collectionError=e.message;}
    state=await call('app_state');const loaded=state.acquisition.posts.find(v=>v.id===post.id);item.collection={postId:post.id,count:loaded.comments.length,coverage:loaded.coverage,analysisError:loaded.analysisError};const lead=state.acquisition.leads.find(l=>l.postId===post.id);item.leads=state.acquisition.leads.filter(l=>l.postId===post.id).length;if(lead){const r=await call('lead_draft',{leadId:lead.id});item.replyPreview={text:r.text,sent:false};}console.log(p.platform,'collection',JSON.stringify(item.collection));
   }
  }catch(e){item.error=e.message;console.log(p.platform,'stopped:',e.message);}
 }
 const state=await call('app_state');report.drafts=state.drafts.map(d=>({id:d.id,status:d.status,replyId:d.replyId}));report.paths=JSON.parse(await fs.readFile(path.join(paths.data,'storage-paths.json')));report.finishedAt=new Date().toISOString();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.loadURL(globalThis.rpaTest.server.origin+'/#acquisition'));
 await (await app.firstWindow()).screenshot({path:path.join(root,'docs/04-工程记录/acquisition-live-0.2.0.png')});
}catch(e){report.error=e.message;console.error(e.message);process.exitCode=1;}finally{await fs.writeFile('docs/04-工程记录/live-acquisition-followup-0.2.0.json',JSON.stringify(report,null,2));await app?.close();console.log('Evidence: docs/04-工程记录/live-acquisition-followup-0.2.0.json');}
