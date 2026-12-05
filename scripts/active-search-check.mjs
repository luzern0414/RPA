// Acceptance against one already-running Dealer. No launch, sign-in, settings changes or exit.
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import pkg from '../package.json' with {type:'json'};
import {connection} from '../src/client.mjs';
import {publicPostId} from '../src/post-identity.mjs';
import {compileSearchQuery} from '../src/search-query.mjs';

const exec=promisify(execFile),active=x=>['queued','running'].includes(x?.status);
const fail=code=>Object.assign(new Error(code),{code});
const errorCode=e=>/^[a-z][a-z0-9_]{0,63}$/u.test(e?.code||'')?e.code:'connection_uncertain';
const defaults={topic:'酒店客房保洁',query:'酒店客房保洁',platform:'xhs',expected:pkg.version};
const platformAccessStops=new Set(['account_restricted','platform_notice_review','rate_limited','access_denied','verification_required','login_required']);
export function pinnedClient(c){
 const base=new URL(c.url);
 if(base.origin!==c.url||base.protocol!=='http:'||base.hostname!=='127.0.0.1'||!c.token)throw fail('invalid_connection');
 async function read(route,body,timeoutMs=15000){
  const res=await fetch(base.origin+route,{method:body?'POST':'GET',redirect:'error',headers:{Authorization:'Bearer '+c.token,...(body?{'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});
  const chunks=[],limit=32*1024*1024;let size=0;
  for await(const chunk of res.body){size+=chunk.length;if(size>limit)throw fail('response_too_large');chunks.push(chunk);}
  const value=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
  if(!res.ok||value?.ok===false)throw fail(errorCode({code:typeof value.error==='string'?value.error:value.error?.code}));
  return value;
 }
 return {health:()=>read('/health'),state:()=>read('/api/state'),tool:async(name,args)=>(await read('/api/tool',{name,arguments:args},name==='campaign_search'?1260000:15000)).result};
}
export async function treeMemory(pid){
 if(process.platform!=='win32'||!Number.isSafeInteger(pid)||pid<=0)return null;
 const cmd='$ErrorActionPreference="Stop";$all=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize);'+
 '$front=@('+pid+');$seen=@{};$bytes=[double]0;while($front.Count){$next=@();foreach($id in $front){if($seen.ContainsKey($id)){continue};$seen[$id]=$true;'+
 '$p=$all|Where-Object ProcessId -eq $id;if(!$p){continue};$bytes+=$p.WorkingSetSize;$next+=@($all|Where-Object ParentProcessId -eq $id|ForEach-Object {$_.ProcessId})};$front=$next};[math]::Ceiling($bytes/1MB)';
 const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{windowsHide:true,timeout:8000,maxBuffer:4096});
 const n=Number(stdout.trim());return Number.isSafeInteger(n)&&n>0?n:null;
}
function intent(state,{topic,query,platform,profileId}){
 if(!query?.trim()||query.length>100||!['xhs','douyin'].includes(platform))throw fail('invalid_selection');
 const a=state.acquisition;
 if(a.jobs?.some(active)||state.automation?.runs?.some(active)||state.webResearch?.jobs?.some(active))throw fail('workspace_busy');
 const topics=a.campaigns.filter(c=>c.id===topic||c.name===topic);
 if(topics.length!==1)throw fail(topics.length?'ambiguous_topic':'topic_missing');
 const profiles=state.profiles.filter(p=>p.platform===platform&&!p.temporary&&!p.archived&&(!profileId||p.id===profileId));
 if(profiles.length!==1)throw fail(profiles.length?'ambiguous_profile':'profile_missing');
 if(state.platformAccess?.[platform]?.readAllowed!==true)throw fail('platform_read_unavailable');
 if(Date.parse(state.searchCooldowns?.[platform])>Date.now())throw fail('search_cooldown');
 return {campaignId:topics[0].id,profileId:profiles[0].id,scope:'account',engine:'browser',query,serial:true,background:true,collect:false,identifyIntent:false};
}
function saved(state,requestId,args,platform,result){
 const a=state.acquisition,job=a.jobs?.find(j=>j.requestId===requestId&&j.campaignId===args.campaignId);
 if(!job||active(job)||!job.finishedAt)throw fail(job?'job_not_finished':'job_not_observed');
 const rec=a.history?.find(h=>h.id===job.recordId&&h.linked&&h.kind==='search');
 const branch=job.platforms?.find(p=>p.profileId===args.profileId&&p.platform===platform);
 if(!rec||!branch||rec.status!==job.status||!rec.finishedAt||!rec.campaignIds?.includes(args.campaignId)||!rec.profileIds?.includes(args.profileId)||
  !rec.queries?.includes(args.query)||result?.batchId&&result.batchId!==rec.id)throw fail('batch_identity_unconfirmed');
 const sample=a.campaigns.find(c=>c.id===args.campaignId)?.searches?.find(s=>s.batchId===rec.id&&s.query===args.query&&s.platform===platform);
 const ids=new Set(rec.postIds),newIds=new Set(rec.newPostIds);
 const verified=a.posts.filter(p=>{if(!ids.has(p.id)||!p.campaignIds?.includes(args.campaignId)||p.platform!==platform)return false;
  const original=publicPostId(platform,p.url);return !!original&&platform+':'+original===p.id;});
 if(!Array.isArray(rec.postIds)||!Array.isArray(rec.newPostIds)||ids.size!==rec.postIds.length||newIds.size!==rec.newPostIds.length||
  [...newIds].some(id=>!ids.has(id))||verified.length!==ids.size||new Set(verified.map(p=>p.id)).size!==ids.size||ids.size!==rec.posts||newIds.size!==rec.added||
  job.progress?.postsFound!==ids.size||branch.posts!==ids.size||result?.posts!==undefined&&result.posts!==ids.size)throw fail('stored_counts_unconfirmed');
 const measured=Number.isSafeInteger(sample?.observedPosts)&&Number.isSafeInteger(sample?.observedMatched)&&
  sample.observedPosts>=sample.observedMatched&&sample.observedMatched>=0;
 const rule=compileSearchQuery(args.query);
 const textMatches=verified.filter(p=>rule.matchesPost(p)||p.bodySource==='原帖正文'&&rule.matches(p.body)).length;
 const d=branch.searchDiagnostics,nav=d?.surface,form=d?.form;
 const reason=branch.failureCode||sample?.reason||null;
 const stage=ids.size?'saved':branch.session!=='ready'?'account_check':platformAccessStops.has(reason)?'platform_access':
  d?.route==='home'?(nav?.returnedHome===true?'returned_home':'observed_home'):
  d?.matchedRoute?'observed_result_page':measured&&sample.observedPosts?'screened_candidates':'no_verified_posts';
 return {status:job.status,session:branch.session,reason,stage,candidates:measured?sample.observedPosts:null,
  matches:measured?sample.observedMatched:null,saved:ids.size,added:newIds.size,textMatches,batchVerified:true,
  ...(d?{searchPage:{route:['home','search','other'].includes(d.route)?d.route:'unknown',submitted:d.submitted??null,matchedRoute:d.matchedRoute??null,
   ...(form?{inputs:Number.isInteger(form.inputs)?form.inputs:null,accepted:form.accepted??null}:{}),
   ...(nav?{startedForTerm:nav.startedForTerm??null,returnedHome:nav.returnedHome??null}:{}),
  }}:{})};
}
export async function checkActive({api,options={},sampleMemory,interval=4000,memoryLimit=3400}){
 const opt={...defaults,...options},out={platform:opt.platform,expectedVersion:opt.expected,submitted:0,blockers:[]};
 const stop=code=>{out.blockers.push(code);return out;};
 const recordMemory=async()=>{
  const n=await sampleMemory?.();if(!Number.isFinite(n)||n<=0)throw fail('memory_unavailable');
  out.peakMiB=Math.max(n,out.peakMiB||0);return n;
 };
 let args;
 try{
  const health=await api.health();out.version=health.version;if(!health.ok)throw fail('unhealthy');
  if(out.version!==opt.expected)out.blockers.push('version_mismatch');
  const s=await api.state();out.workspace='ready';
  if(s.version!==health.version)throw fail('instance_changed');
  args=intent(s,opt);
 }catch(e){const code=errorCode(e);if(code==='login_required')out.workspace='login_required';return stop(code);}
 if(out.blockers.length||!opt.run)return out;
 try{if(await recordMemory()>=memoryLimit)return stop('memory_budget');}catch{return stop('memory_unavailable');}
 try{
  const fresh=await api.state();if(fresh.version!==opt.expected)throw fail('instance_changed');
  const now=intent(fresh,opt);
  if(now.campaignId!==args.campaignId||now.profileId!==args.profileId)throw fail('selection_changed');
 }catch(e){return stop(errorCode(e));}
 const requestId=randomUUID(),end=new AbortController();
 let result,failure,cancelled=false,safetyStop=null;
 out.submitted++;
 const finish=api.tool('campaign_search',{...args,requestId}).then(v=>{result=v;},e=>{failure=errorCode(e);}).finally(()=>end.abort());
 async function monitor(known){
  try{if(await recordMemory()>=memoryLimit)safetyStop='memory_budget';}catch{safetyStop||='memory_unavailable';}
  if(safetyStop&&!cancelled){
   if(!out.blockers.includes(safetyStop))out.blockers.push(safetyStop);
   // Stop only the exact job accepted for our request. Never issue a generic stop.
   try{const job=known||(await api.state()).acquisition.jobs.find(j=>j.requestId===requestId&&j.campaignId===args.campaignId&&active(j));if(job?.id&&active(job))cancelled=!!(await api.tool('collection_cancel',{jobId:job.id})).requested;}catch{}
  }
 }
 while(!end.signal.aborted){
  await delay(interval,undefined,{signal:end.signal}).catch(()=>{});
  if(!end.signal.aborted)await monitor();
 }
 await finish;
 try{if(await recordMemory()>=memoryLimit&&!out.blockers.includes('memory_budget'))out.blockers.push('memory_budget');}catch{if(!out.blockers.includes('memory_unavailable'))out.blockers.push('memory_unavailable');}
 if(failure)out.actionError=failure;
 try{
  const until=Date.now()+1260000;
  for(;;){
   const state=await api.state(),job=state.acquisition.jobs.find(j=>j.requestId===requestId&&j.campaignId===args.campaignId);
   if(!active(job)||!failure||Date.now()>=until){out.batch=saved(state,requestId,args,opt.platform,result);break;}
   await monitor(job);await delay(Math.max(1000,interval));
  }
 }catch(e){return stop(errorCode(e));}
 return out;
}
export const acceptancePassed=(out,live)=>!out.blockers.length&&!out.actionError&&(!live||
 out.batch?.status==='completed'&&out.batch.batchVerified&&out.batch.saved>0&&out.batch.textMatches===out.batch.saved);
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const options={};for(const arg of process.argv.slice(2)){
   if(arg==='--run-live'){options.run=true;continue;}
   const m=/^--(topic|query|platform|profileId|expected)=(.+)$/u.exec(arg);if(!m)throw fail('unknown_argument');options[m[1]]=m[2];
  }
  const c=await connection(),out=await checkActive({api:pinnedClient(c),options,sampleMemory:()=>treeMemory(c.pid)});
  console.log(JSON.stringify(out));if(!acceptancePassed(out,options.run))process.exitCode=2;
 }catch(e){console.log(JSON.stringify({blockers:[errorCode(e)]}));process.exitCode=2;}
}
