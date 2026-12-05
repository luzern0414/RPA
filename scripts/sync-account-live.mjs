import fs from 'node:fs/promises';
// Read-only platform actions through the already running, user-owned desktop session.
const connection=JSON.parse(await fs.readFile('data/connection.json','utf8'));
const call=async(name,args={})=>{
 const response=await fetch(connection.url+'/api/tool',{method:'POST',headers:{Authorization:'Bearer '+connection.token,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args}),signal:AbortSignal.timeout(90000)});
 const value=await response.json();if(!value.ok)throw Object.assign(Error(value.error?.message),{code:value.error?.code});return value.result;
};
const state=await call('app_state'),results=[];
for(const p of state.profiles.filter(p=>!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform))){
 try{const r=await call('profile_sync',{profileId:p.id});results.push({platform:p.platform,status:'passed',nickname:r.nickname,publicHandle:r.publicHandle,followers:r.followers,following:r.following,works:r.works});}
 catch(e){results.push({platform:p.platform,status:'blocked',code:e.code,message:e.message?.replace(/https?:\/\/\S+/g,'[平台页面]')});}
 console.log(JSON.stringify(results.at(-1)));
}
await fs.writeFile('.cache/journey-account-sync.json',JSON.stringify({at:new Date().toISOString(),results},null,2));
