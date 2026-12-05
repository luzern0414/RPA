import {ensure} from './policy.mjs';
import {startRecord,recordPost} from './acquisition-history.mjs';
import {recordActivity} from './acquisition-activity.mjs';
import {platformAccess} from './platform-pause.mjs';
import {AcquisitionReaders} from './acquisition-readers.mjs';

export function campaignReaders(acquisition,args){
 const first=acquisition.profile(args.profileId);
 ensure(!args.scope||['account','both'].includes(args.scope),'invalid_scope','请选择双平台或单个账号。');
 if(args.scope==='account')return [first];
 const otherPlatform=first.platform==='xhs'?'douyin':'xhs';
 const other=args.parallelProfileId?acquisition.profile(args.parallelProfileId):acquisition.s.store.data.profiles.find(p=>p.platform===otherPlatform&&!p.archived&&!p.temporary);
 ensure(!other||other.platform===otherPlatform,'same_platform','双平台读取需要分别选择一个小红书账号和一个抖音账号。');
 return other?[first,other]:[first];
}

export async function collectCampaignComments(acquisition,args){
 const campaign=acquisition.campaign(args.campaignId),readers=campaignReaders(acquisition,args);
 const data=acquisition.data,config=acquisition.s.config.acquisition;
 const limit=args.untilEnd?Infinity:(args.limit??500);
 ensure(args.untilEnd||Number.isInteger(limit)&&limit>=1&&limit<=config.maxCollectedComments,'invalid_limit','请选择有效的每篇读取上限。');
 ensure(!args.engine||['browser','mediacrawler'].includes(args.engine),'invalid_engine','请选择采集方式。');
 const targets=data.posts.filter(p=>(p.campaignIds?.includes(campaign.id)||p.campaignId===campaign.id)&&readers.some(r=>r.platform===p.platform)&&(!args.postId||p.id===args.postId));
 ensure(targets.length,'no_topic_posts',args.postId?'这篇帖子不属于当前主题或所选平台。':'当前主题在所选平台还没有已保存的帖子，请先获取帖子。');
 // Visit unattempted works first on retry. The queue keeps references, not copies of comments.
 const lastAttempt=new Map();
 for(const h of data.history||[])if(h.kind==='comments'&&h.campaignIds?.includes(campaign.id))for(const id of h.attemptedPostIds||h.postIds||[])if(!lastAttempt.has(id))lastAttempt.set(id,h.startedAt);
 targets.sort((a,b)=>(lastAttempt.get(a.id)||'').localeCompare(lastAttempt.get(b.id)||''));
 return acquisition.job('comments',async(job,signal,intent)=>{
  const record=startRecord(data,job,{scope:'campaign',campaignIds:[campaign.id],profileIds:readers.map(p=>p.id),attemptedPostIds:[],addedComments:0});
  const live=job.progress;live.postsTotal=targets.length;live.commentsStartedAt=new Date().toISOString();
  live.commentPlatforms=[...new Set(targets.map(post=>post.platform))];
  recordActivity(live,'queue',{subject:campaign.name||campaign.industry,detail:`待核对 ${targets.length} 篇原帖 · ${readers.map(r=>(r.platform==='xhs'?'小红书':'抖音')+' '+targets.filter(p=>p.platform===r.platform).length+' 篇').join(' · ')}`});
  const blockedPlatforms=new Set(),issues=new Map();
  const pool=acquisition.running.commentReaders=new AcquisitionReaders(acquisition,signal,args);
  let wasLimited=false,firstError;
  const read=async(post,readerAcquisition)=>{
   if(signal.aborted)return;
   const platform=post.platform,reader=readers.find(p=>p.platform===platform);
   if(blockedPlatforms.has(platform))return;
   const access=platformAccess(acquisition.s.store.data,platform);
   if(!access.readAllowed){
    if(access.verificationRequired)acquisition.s.platformLogin?.request(reader,'verification');
    blockedPlatforms.add(platform);issues.set(platform,access.reason);live.commentsIssue=true;
    recordActivity(live,'skip',{platform,subject:'跳过平台',detail:access.reason});return;
   }
   const current={recordId:record.id,status:'running',progress:live};
   record.attemptedPostIds.push(post.id);
   const onOpen=()=>{recordPost(record,post.id);live.postsFound=record.postIds.length;};
   await readerAcquisition.collectOne(post,reader,current,signal,limit,args.engine,{activate:false,onOpen,intent});
   if(signal.aborted)return;
   live.postsDone++;
   if(['blocked','partial','failed'].includes(current.status)){
    live.commentsIssue=true;
    issues.set(platform,current.message||'平台暂未返回评论');
    if(current.status==='blocked'&&!current.postUnavailable)blockedPlatforms.add(platform);
   }else if(current.status==='limited')wasLimited=true;
   await acquisition.save();
  };
  try{
   for(const post of targets){
    await pool.waitForSpace();if(signal.aborted||firstError)break;
    pool.run(readers.find(p=>p.platform===post.platform),reader=>read(post,reader)).catch(error=>{firstError??=error;});
   }
  }finally{await pool.idle();}
  if(firstError)throw firstError;
  const status=signal.aborted?'cancelled':issues.size?(record.postIds.length||record.commentRefs.length?'partial':blockedPlatforms.size?'blocked':'failed'):wasLimited?'limited':live.commentsRead?'completed':'empty';
  const problem=[...issues].map(([key,reason])=>(key==='xhs'?'小红书':'抖音')+' · '+reason).join('；');
  job.status=status;job.message=signal.aborted?'已停止，已读内容已保存':problem||(!live.commentsRead?'原帖未显示评论':'本次评论获取完成');
  return {batchId:record.id,status,posts:live.postsFound,comments:live.commentsRead,message:job.message};
 },{...args,identifyIntent:args.identifyIntent!==false});
}
