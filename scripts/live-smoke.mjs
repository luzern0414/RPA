import fs from 'node:fs/promises';
import {callTool} from '../src/client.mjs';
const evidence=[];
for(const platform of ['xhs','douyin']){
 let state=await callTool('app_state');let p=state.profiles.find(p=>p.platform===platform&&!p.temporary);
 if(!p)p=await callTool('profile_create',{name:platform==='xhs'?'小红书工作账号':'抖音工作账号',platform,temporary:false});await callTool('profile_select',{profileId:p.id});
 const row={platform,profileId:p.id,at:new Date().toISOString(),steps:[]};
 for(const [name,args] of [['browse_search',{query:'软件 需求分析'}],['browse_read',{}],['comments_read',{expand:true}],['browse_scroll',{steps:1}],['browse_capture',{}]]){
  try{const r=await callTool(name,{profileId:p.id,...args});row.steps.push({tool:name,ok:true,url:r.url,title:r.title,gate:r.gate,login_notice:r.login_notice,comments:r.comments?.length,items:r.items?.length,accountRecognized:!!r.accountId,browse:r.browse,path:r.path});if(r.items?.length)row.items=r.items.slice(0,8);console.log(JSON.stringify(row.steps.at(-1)));}catch(e){row.steps.push({tool:name,ok:false,error:e.message});console.log(platform,name,e.message);}
 }
 evidence.push(row);
}
await fs.mkdir('docs/04-工程记录',{recursive:true});await fs.writeFile('docs/04-工程记录/live-smoke.json',JSON.stringify(evidence,null,2));
