import {digest} from './policy.mjs';
import {storedCommentType} from './acquisition-comment-types.mjs';
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
export function refreshAnalysisCoverage(post){
 const comments=post.comments||[],saved=new Map();
 for(const r of post.analysisResults||[]){
  if(!['无关','同行推广','明确需求','需要了解'].includes(r.intent))continue;
  const old=saved.get(r.commentId);
  saved.set(r.commentId,old===undefined||old?.intent===r.intent&&old?.fingerprint===r.fingerprint?r:null);
 }
 const judged=new Set();let categorized=0,skipped=0;
 for(const c of comments){
  if(c.attachmentOnly){skipped++;continue;}
  const fp=digest([c.id,c.text]);
  if(saved.get(c.id)?.fingerprint===fp)judged.add(c.id);
  if(storedCommentType(c,fp))categorized++;
 }
 const progress=post.analysisProgress;
 if(progress){
  Object.assign(progress,{total:comments.length,analyzed:judged.size,pending:comments.length-judged.size-skipped,categorized,skipped});
  if(progress.pending&&progress.status==='completed')progress.status='partial';
  if(!progress.pending&&progress.status==='partial'&&!post.analysisError)progress.status='completed';
 }
 return judged;
}
export function shanghaiDay(value){const date=new Date(value);return value&&Number.isFinite(date.getTime())?clock.format(date):'';}
export function startRecord(data,job,context){
 data.history??=[];
 const record={id:job.id,kind:job.kind,campaignIds:[],profileIds:[],queries:[],postIds:[],newPostIds:[],commentRefs:[],startedAt:job.startedAt,status:'running',linked:true,...context};
 data.history.unshift(record);job.recordId=record.id;return record;
}
export function recordPost(record,postId,isNew=false){
 if(!record)return;
 if(!record.postIds.includes(postId))record.postIds.push(postId);
 if(isNew&&!record.newPostIds.includes(postId))record.newPostIds.push(postId);
 record.posts=record.postIds.length;record.added=record.newPostIds.length;
}
export function finishRecord(data,job){
 const record=data.history?.find(r=>r.id===(job.recordId||job.id));if(!record)return;
 Object.assign(record,{status:job.status,finishedAt:job.finishedAt,message:job.error||job.message||'',posts:record.postIds.length,added:record.newPostIds.length});
 if(job.platforms)record.platforms=structuredClone(job.platforms);
 if(record.commentRefs==null){
  const ids=new Set(record.postIds);
  record.commentRefs=(data.posts||[]).filter(p=>ids.has(p.id)).flatMap(p=>(p.comments||[]).map(c=>({postId:p.id,commentId:c.id})));
 }
 record.comments=record.commentRefs.length;
 if(job.progress?.collectRequested&&Number.isInteger(job.progress.commentsAdded))record.addedComments=job.progress.commentsAdded;
 if(job.progress?.intentMode&&record.comments){
  const byPost=new Map();
  for(const ref of record.commentRefs){
   if(!byPost.has(ref.postId))byPost.set(ref.postId,new Set());
   byPost.get(ref.postId).add(ref.commentId);
  }
  let saved=0,skipped=0;
  for(const post of data.posts||[])if(byPost.has(post.id)){
   const judged=refreshAnalysisCoverage(post);
   const observed=byPost.get(post.id);
   for(const id of observed)if(judged.has(id))saved++;
   for(const comment of post.comments||[])if(comment.attachmentOnly&&observed.has(comment.id))skipped++;
  }
  record.pendingJudgments=record.comments-saved-skipped;job.progress.savedJudgments=saved;
  if(skipped){record.skippedJudgments=skipped;job.progress.intentSkipped=skipped;}
  if(record.pendingJudgments>0)job.progress.intentIssue=true;
 }
 if(job.progress?.intentMode)Object.assign(record,{intentChecked:job.progress.intentChecked,intentCustomers:job.progress.intentCustomers,intentMode:job.progress.intentMode});
 if(job.progress?.customerTarget){
  const {customerTarget,targetCustomers,customerTargetReached,searchRound}=job.progress;
  Object.assign(record,{customerTarget,targetCustomers,customerTargetReached,searchRound});
 }
 if(record.kind==='comments'&&record.scope!=='campaign'){
  const post=data.posts?.find(p=>p.id===record.postIds[0]);
  if(!Number.isInteger(record.addedComments))record.addedComments=Math.max(0,(post?.comments?.length||0)-(record.beforeComments||0));
  record.coverage=structuredClone(post?.coverage||{});
 }
}
export function recoverHistory(data){
 const jobs=new Map((data.jobs||[]).map(job=>[job.recordId||job.id,job]));
 const restorePartial=entry=>{
  const savedBranches=entry?.platforms?.filter(row=>row.status==='failed'&&row.failureCode==='search_not_ready'&&row.posts>0);
  if(!savedBranches?.length)return false;
  entry.status='partial';
  for(const row of savedBranches){row.status='partial';row.searchIssue='partial';}
  return true;
 };
 for(const record of data.history||[]){
  const job=jobs.get(record.id);
  if(record.status==='running'){
   record.status='interrupted';record.message='上次获取中断，已保存的内容可继续处理。';
   const added=job?.progress?.commentsAdded;
   if(record.kind==='comments'&&job?.kind==='comments'&&job.status==='running'&&Number.isInteger(added)&&added>=0&&added<=record.commentRefs?.length){
    record.addedComments=added;
   }
  }else if(record.kind==='search'&&record.status==='failed'&&record.postIds?.length&&restorePartial(record)){
   if(job?.kind==='search'&&job.status==='failed')restorePartial(job);
  }else if(record.kind==='comments'&&record.scope==='campaign'&&record.status==='partial'&&
   record.postIds?.length===0&&record.commentRefs?.length===0&&record.attemptedPostIds?.length){
   record.status='failed';
   if(job?.kind==='comments'&&job.status==='partial')job.status='failed';
  }
 }
}
export function historyView(data,drafts=[]){
 const urls=new Map((data.posts||[]).filter(p=>p.url).map(p=>[p.url.split('?')[0],p.id]));
 const confirmed=new Set(drafts.filter(d=>d.status==='confirmed').map(d=>[d.acquisitionPostId||urls.get(d.url?.split('?')[0]),d.acquisitionCommentId||d.commentId].join('|')));
 const rows=(data.history||[]).map(r=>{
  const replyRefs=r.commentRefs?.filter(c=>confirmed.has(c.postId+'|'+c.commentId));
  return {...r,day:shanghaiDay(r.startedAt),linked:true,replies:replyRefs?.length??null,replyRefs};
 });
 const known=new Set(rows.map(r=>r.id));
 for(const campaign of data.campaigns||[])for(const [index,r] of (campaign.searches||[]).entries()){
  if(r.batchId&&known.has(r.batchId))continue;
  const at=r.at||r.time||r.createdAt;
  rows.push({...r,id:`legacy:${campaign.id}:${index}`,kind:'search',campaignIds:[campaign.id],profileIds:[],queries:[r.query||r.keyword||''],postIds:[],newPostIds:[],startedAt:at,day:shanghaiDay(at),legacy:true,linked:false,posts:r.posts??r.found??0,message:'历史记录未保存批次与帖子的对应关系。'});
 }
 return rows.sort((a,b)=>(Date.parse(b.startedAt)||0)-(Date.parse(a.startedAt)||0));
}
