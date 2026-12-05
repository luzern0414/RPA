import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {callTool} from '../src/client.mjs';
import {publicPostId} from '../src/post-identity.mjs';
import {relatedTitle} from '../src/search-experience.mjs';

// Opt-in read-only platform exercise. Acquired material is retained in its actual
// Dealer topic. The report contains only aggregate counts and timing.
if (!process.argv.includes('--run-live')) throw new Error('实测会在已有主题中保存获取记录。需要显式传入 --run-live。');
const state=await callTool('app_state');
if((state.queue||[]).length||state.acquisition.jobs.some(job=>['queued','running','stopping'].includes(job.status))){
 throw new Error('工作台正在处理任务，请等当前任务结束后再运行抓取验证。');
}
const name=process.argv.find(a=>a.startsWith('--case='))?.slice(7)||'partner';
const scenarios={partner:['合伙','技术合伙人'],salon:['美容','美容院预约'],member:['美容','会员管理']};
const scenario=scenarios[name];
if(!scenario)throw new Error('未知主题场景。');
const topic=state.acquisition.campaigns.find(c=>[c.name,c.industry,c.goal].some(v=>v?.includes(scenario[0])));
const selected=process.argv.find(a=>a.startsWith('--only='))?.slice(7);
const available=state.profiles.filter(p=>!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform));
const profile=available.find(p=>p.platform===(selected||'xhs'))||(!selected&&available[0]);
if(!topic||!profile)throw new Error('没有对应的现有主题或平台账号。');
const noteTerms={salon:'美容院',partner:'创业合伙人'};
const fromNote=process.argv.includes('--from-note');
let sourcePostId;
if(fromNote){
 if(selected!=='xhs'||!noteTerms[name])throw new Error('原帖链接验证需要指定小红书和已核实的主题。');
 const notes=state.acquisition.posts.filter(p=>p.platform==='xhs'&&publicPostId('xhs',p.url)&&
  (p.campaignId===topic.id||p.campaignIds?.includes(topic.id)));
 const content=note=>[note.title,note.summary].filter(Boolean).join(' ');
 const matchedNotes=notes.filter(note=>relatedTitle(content(note),scenario[1]));
 const withVerifiedComments=notes.find(note=>note.comments?.length>=2&&relatedTitle(content(note),noteTerms[name]));
 sourcePostId=(withVerifiedComments||matchedNotes.find(note=>note.comments?.length>0)||matchedNotes[0])?.id;
 if(!sourcePostId)throw new Error('没有对应的已收录原帖。');
}
const query=fromNote?noteTerms[name]:scenario[1];
const postArg=process.argv.find(arg=>arg.startsWith('--posts='));
const maxPosts=postArg ? Number(postArg.slice(8)) : undefined;
if(postArg&&(!Number.isInteger(maxPosts)||maxPosts<1||maxPosts>200))throw new Error('显式指定 --posts 时应使用工作台支持的 1–200，无此参数则读取本次结果。');
const collect=!process.argv.includes('--search-only');
const identifyIntent=collect&&!process.argv.includes('--no-intent');
const background=!process.argv.includes('--foreground');
const requestId=randomUUID(),started=Date.now(),transitions=[];
let complete=false,previousStep='';
const work=callTool('campaign_search',{campaignId:topic.id,profileId:profile.id,scope:selected?'account':'both',
  requestId,query,...(sourcePostId?{sourcePostId}:{}),background,collect,identifyIntent,engine:'browser',...(maxPosts?{maxPosts}:{}),limit:2})
  .then(value=>({status:value.status}),error=>({code:error.code||'request_error',message:error.message})).finally(()=>{complete=true;});
const offset=t=>t?Date.parse(t)-started:null;
while(!complete){
  const current=await callTool('app_state');
  const job=current.acquisition.jobs.find(j=>j.requestId===requestId);
  if(job){
    const step={phase:job.progress?.phase,platforms:job.platforms?.map(p=>[p.platform,p.session,p.status,Boolean(p.reading)])||[],posts:job.progress?.postsFound};
    const key=JSON.stringify(step);
    if(previousStep!==key){previousStep=key;transitions.push({ms:Date.now()-started,...step});}
  }
  if(!complete)await pause(550);
}
const response=await work;
const end=await callTool('app_state');
const job=end.acquisition.jobs.find(j=>j.requestId===requestId);
const rec=end.acquisition.history.find(r=>r.id===job?.id);
const stats=end.acquisition.campaigns.find(c=>c.id===topic.id)?.searches?.filter(r=>r.batchId===job?.id)||[];
const batchPosts=new Set(rec?.postIds||[]),commentRefs=rec?.commentRefs||[];
const savedPosts=end.acquisition.posts.filter(post=>batchPosts.has(post.id));
const savedComments=new Map(savedPosts
 .map(post=>[post.id,new Map((post.comments||[]).map(comment=>[comment.id,comment]))]));
const output={version:end.version,query,fromNote,background,collect,identifyIntent,at:new Date(started).toISOString(),
  ms:Date.now()-started,status:job?.status||response.status||response.code,error:response.code,
  profiles:job?.platforms?.map(p=>({platform:p.platform,session:p.session,status:p.status,message:p.message,
    issue:p.failureCode||p.commentIssue||p.searchIssue,diagnostics:p.searchDiagnostics,searchAction:p.searchAction,posts:p.posts,firstMs:offset(p.firstPostAt),commentsDone:p.commentsDone,comments:p.comments})),
  posts:rec?.posts,added:rec?.added,comments:rec?.comments,checked:job?.progress?.intentChecked,
  intentMode:job?.progress?.intentMode,intentModelFailure:job?.progress?.intentModelFailure,
  uniquePosts:batchPosts.size,uniqueComments:new Set(commentRefs.map(ref=>`${ref.postId}|${ref.commentId}`)).size,
  verifiedPosts:savedPosts.filter(post=>publicPostId(post.platform,post.url)).length,
  relevantPosts:savedPosts.filter(post=>relatedTitle([post.title,post.summary].filter(Boolean).join(' '),query)).length,
  savedComments:commentRefs.filter(ref=>savedComments.get(ref.postId)?.has(ref.commentId)).length,
  categorizedComments:commentRefs.filter(ref=>savedComments.get(ref.postId)?.get(ref.commentId)?.typeAssessment?.label).length,
  buyers:job?.progress?.intentCustomers,samples:stats.map(({platform,status,reason,posts,matched,observedPosts,observedMatched,customers,elapsedMs})=>
    ({platform,status,reason,posts,matched,observedPosts,observedMatched,customers,elapsedMs})),transitions};
const file=path.resolve('.cache','search-live-'+name+'-'+started+'.json');
await fs.writeFile(file,JSON.stringify(output,null,2));
console.log(JSON.stringify({...output,transitions:transitions.length,file:path.basename(file)}));
