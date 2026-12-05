import {ensure,id,commentKey} from './policy.mjs';
import {resolveStyle} from './workbench-data.mjs';
import {assertPlatformAvailable} from './platform-pause.mjs';
import {rulesFor,verifiedOwnPost,declinesReplies} from './auto-reply-rules.mjs';

export function nextOccurrence(task,now=Date.now()){
 if(task.mode==='daily'){
  const day=new Date(now+8*3600000).toISOString().slice(0,10);
  const due=Date.parse(`${day}T${task.time}:00+08:00`);
  return due>now?due:due+86400000;
 }
 return now+(task.intervalSeconds??60)*1000;
}
export function matchesAudience(scope,comment,lead){
 const text=comment.text||'';
 if(declinesReplies(text)||/谢绝/u.test(text))return false;
 if(scope==='all')return true;
 if(scope==='inquiry')return /多少[钱米]|[费价]用?多少|价[格位钱]|报价|收费|怎么卖|贵不贵/u.test(text);
 return ['明确需求','需要了解'].includes(lead?.intent);
}
export const automationTools=[
 ['automation_save','保存当前用户的自动化任务',{task:'string'}],
 ['automation_toggle','启用或暂停自动化任务',{taskId:'string',enabled:'boolean'}],
 ['automation_run','立即执行一轮已保存的自动化任务',{taskId:'string'}],
 ['automation_cancel','停止自动化任务后续操作',{taskId:'string'}],
 ['automation_remove','删除已停止的自动化任务',{taskId:'string'}],
 ['reply_context_save','保存回复的业务事实与默认语气',{knowledge:'string',styleId:'string',autoClassify:'boolean?'}]
];
export class Automation{
 constructor(service){
  this.s=service;this.data=service.store.data.automation??={tasks:[],runs:[],drafts:[],knowledge:'',styleId:'natural'};
  this.data.drafts??=[];
  for(const r of this.data.runs)if(r.status==='running'){r.status='interrupted';r.finishedAt=new Date().toISOString();}
  for(const task of this.data.tasks)if(task.enabled)task.nextRun=nextOccurrence(task);
 }
 async persist(){await this.s.store.save();this.s.changed();}
 async saveTask(input){
  const old=input.id?this.data.tasks.find(t=>t.id===input.id):null;
  ensure(!input.id||old,'task_missing','任务不存在。');
  ensure(!this.active||this.active.id!==input.id,'task_running','请先停止任务。');
  const t={id:old?.id||id(),name:'自动任务',profileId:'',campaignId:'',mode:'interval',intervalSeconds:300,time:'09:00',search:true,reply:false,send:false,audience:'intent',styleId:this.data.styleId||'natural',duplicate:'refresh',commentLimit:500,replyLimit:10,query:'',enabled:false,...old};
  for(const key of ['name','profileId','campaignId','mode','intervalSeconds','time','search','reply','send','audience','styleId','duplicate','commentLimit','replyLimit','query','enabled'])if(input[key]!==undefined)t[key]=input[key];
  ensure(typeof t.name==='string'&&t.name.trim()&&t.name.length<=60,'task_input','任务名称限 1–60 字。');
  const p=this.s.profile(t.profileId);ensure(p&&!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform),'task_account','请选择可用的平台账号。');
  if(t.send||t.enabled)assertPlatformAvailable(this.s.store.data,p,t.send?'write':'read');
  ensure(this.s.store.data.acquisition.campaigns.some(c=>c.id===t.campaignId),'task_campaign','请选择获客主题。');
  ensure(['interval','continuous','daily'].includes(t.mode)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time),'task_schedule','请选择运行方式和有效时间。');
  ensure(Number.isInteger(t.intervalSeconds)&&t.intervalSeconds>=15&&t.intervalSeconds<=86400,'task_interval','间隔需为 15–86400 秒。');
  for(const k of ['search','reply','send','enabled'])ensure(typeof t[k]==='boolean','task_input','开关值无效。');
  ensure(t.search||t.reply,'task_input','至少选择搜索或回复。');
  ensure(!t.send||t.reply,'task_input','自动发送需要开启回复。');
  ensure(['inquiry','intent','all'].includes(t.audience)&&['skip','refresh'].includes(t.duplicate),'task_input','请选择回复对象与重复处理方式。');
  ensure(Number.isInteger(t.commentLimit)&&t.commentLimit>=1&&t.commentLimit<=3000&&Number.isInteger(t.replyLimit)&&t.replyLimit>=1&&t.replyLimit<=100,'task_input','每轮评论为 1–3000 条，回复为 1–100 条。');
  ensure(typeof t.query==='string'&&t.query.length<=100,'task_input','搜索词最多 100 字。');
  resolveStyle(this.s.store.data,p,t.styleId);
  if(t.enabled&&t.reply)ensure(rulesFor(this.s.store).hasEnabled(p)||this.s.ai.status().configured,'ai_not_configured','请启用关键词规则或配置 AI。');
  t.nextRun=nextOccurrence(t);t.updatedAt=new Date().toISOString();t.failures=0;t.error='';
  if(old)Object.assign(old,t);else this.data.tasks.push(t);
  await this.persist();return old||t;
 }
 cancel(taskId){if(this.active&&(!taskId||this.active.id===taskId)){this.active.cancelled=true;(this.s.automationWorker||this.s).acquisition.cancel();return {requested:true};}return {requested:false};}
 async execute(name,a){
  if(name==='automation_save'){let value;try{value=JSON.parse(a.task);}catch{}ensure(value&&typeof value==='object'&&!Array.isArray(value),'task_input','任务格式无效。');return this.saveTask(value);}
  if(name==='reply_context_save'){ensure(a.knowledge.length<=20000,'knowledge_limit','业务资料最多 20000 字。');resolveStyle(this.s.store.data,null,a.styleId);this.data.knowledge=a.knowledge;this.data.styleId=a.styleId;if(a.autoClassify!==undefined)this.data.autoClassify=a.autoClassify;await this.persist();return {saved:true};}
  const task=this.data.tasks.find(t=>t.id===a.taskId);ensure(task,'task_missing','任务不存在。');
  if(name==='automation_cancel'){task.enabled=false;const result=this.cancel(task.id);await this.persist();return result;}
  if(name==='automation_toggle'){if(!a.enabled){task.enabled=false;this.cancel(task.id);await this.persist();return task;}return this.saveTask({...task,enabled:true});}
  if(name==='automation_remove'){ensure(this.active?.id!==task.id,'task_running','请先停止任务。');this.data.tasks=this.data.tasks.filter(t=>t.id!==task.id);await this.persist();return {removed:true};}
  if(name==='automation_run')return this.run(task.id);
 }
 async run(taskId){
  ensure(!this.active&&!this.s.acquisition.running&&!this.s.automationWorker?.acquisition.running,'task_running','已有任务正在执行。');
  const saved=this.data.tasks.find(t=>t.id===taskId);ensure(saved,'task_missing','任务不存在。');
  const task=structuredClone(saved),p=this.s.profile(task.profileId);ensure(p&&!p.archived,'task_account','账号不可用。');
  assertPlatformAvailable(this.s.store.data,p,task.send?'write':'read');
  const executor=this.s.automationExecutor||this.s;
  const active=this.active={id:task.id,cancelled:false};
  const run={id:id(),taskId:task.id,profileId:p.id,campaignId:task.campaignId,name:task.name,status:'running',startedAt:new Date().toISOString(),posts:0,comments:0,replies:0,drafts:0};
  this.data.runs.unshift(run);this.data.runs=this.data.runs.slice(0,500);
  try{
   await this.persist();if(active.cancelled)return Object.assign(run,{status:'cancelled'});
   if(task.search){
    const result=await executor.call('campaign_search',{campaignId:task.campaignId,profileId:p.id,scope:'account',collect:true,identifyIntent:true,limit:task.commentLimit,duplicate:task.duplicate,...(task.query?{query:task.query}:{})});
    run.posts=result.posts||0;run.comments=result.comments||0;run.batchId=result.batchId;
    if(result.status==='skipped'){
     run.status='skipped';run.error=result.message||'本轮没有已登录的平台账号';
     return run;
    }
    if(['blocked','failed','cancelled'].includes(result.status))throw Object.assign(Error(result.message||'采集已停止'),{code:result.status});
   }
   if(task.reply&&!active.cancelled){
    const posts=this.s.store.data.acquisition.posts.filter(post=>post.platform===p.platform&&post.campaignIds.includes(task.campaignId));
    let processed=0;
    outer:for(const post of posts){
     if(active.cancelled||processed>=task.replyLimit)break;
     const own=verifiedOwnPost(this.s.store.data,p,post);
     if(task.audience==='intent'&&post.comments?.length&&executor.ai?.status().configured){
      await executor.call('post_analyze',{postId:post.id});
     }
     for(const c of post.comments||[]){
     if(active.cancelled||processed>=task.replyLimit)break outer;
     const key=commentKey(p.platform,post.url,c.id);
     const lead=this.s.store.data.acquisition.leads.find(l=>l.postId===post.id&&l.commentId===c.id);
     if(!matchesAudience(task.audience,c,lead)||!c.author_id||c.author_identity_conflict||c.author_id===p.publicId)continue;
     if(this.s.store.data.drafts.some(d=>d.profileId===p.id&&commentKey(p.platform,d.url,d.commentId)===key&&['sending','unknown','confirmed'].includes(d.status)))continue;
     let draft=this.data.drafts.find(d=>d.profileId===p.id&&d.key===key&&d.commentText===c.text&&d.styleId===task.styleId);
     if(draft&&!rulesFor(this.s.store).current(p.id,draft.ruleId,draft.text,draft.ruleKeyword,draft.ruleVersion))draft=undefined;
     if(draft&&(!task.send||!own||draft.status==='limited'))continue;
     if(!draft){
      let result;try{result=await executor.call('post_reply_draft',{postId:post.id,commentId:c.id,profileId:p.id,styleId:task.styleId});}
      catch(e){if(['ai_not_configured','reply_skipped','auto_reply_rule_changed'].includes(e.code))continue;throw e;}
      draft={id:id(),key,postId:post.id,commentId:c.id,profileId:p.id,styleId:task.styleId,text:result.text,ruleId:result.ruleId,ruleKeyword:result.keyword,ruleVersion:result.ruleVersion,commentText:c.text,status:'draft',createdAt:new Date().toISOString()};
      this.data.drafts.unshift(draft);run.drafts++;await this.persist();
     }
     if(active.cancelled)break outer;
     processed++;
     if(task.send&&own&&!c.parent_id&&!c.thread_id){if(active.cancelled)break outer;let result;
      try{result=await executor.call('post_reply_send',{postId:post.id,commentId:c.id,profileId:p.id,text:draft.text,styleId:task.styleId,confirm:true,ownOnly:true,...(draft.ruleVersion?{ruleVersion:draft.ruleVersion}:{}),...(draft.ruleId?{ruleId:draft.ruleId,ruleKeyword:draft.ruleKeyword}:{})});}
      catch(e){if(e.code==='auto_reply_rule_changed'){draft.status='stale';continue;}if(e.code==='reply_rate_limited')draft.status='limited';throw e;}
      draft.status=result.status;
      if(result.status==='confirmed')run.replies++;else throw Object.assign(Error(result.error||'回复结果待核实，任务已暂停'),{code:'reply_unverified'});
     }
     await this.persist();
    }
    }
   }
   run.status=active.cancelled?'cancelled':'completed';saved.failures=0;saved.error='';
  }catch(e){run.status=active.cancelled?'cancelled':e.code==='reply_rate_limited'?'skipped':'failed';run.error=e.message;saved.error=e.message;saved.failures=e.code==='reply_rate_limited'?0:(saved.failures||0)+1;
   if(['blocked','platform_gate','reply_unverified','account_archived','creator_account_changed','account_changed'].includes(e.code)||saved.failures>=3)saved.enabled=false;
  }finally{run.finishedAt=new Date().toISOString();saved.lastRun=run.finishedAt;saved.nextRun=nextOccurrence(saved,Date.now()+Math.min(3600,2**(saved.failures||0)*15)*(saved.failures?1000:0));this.active=null;await this.persist();}
  return run;
 }
 start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),1000);this.timer.unref?.();}
 async tick(){if(this.active||this.s.queue.items.length||this.s.messages?.running||this.s.acquisition.running||this.s.automationWorker?.acquisition.running)return;const t=this.data.tasks.filter(t=>t.enabled&&t.nextRun<=Date.now()).sort((a,b)=>a.nextRun-b.nextRun)[0];if(t)await this.run(t.id);}
 async stop(){clearInterval(this.timer);this.timer=null;this.cancel();while(this.active)await new Promise(r=>setTimeout(r,50));await this.s.automationWorker?.acquisition.categories.stop();await this.s.automationWorker?.browser.closeAll();this.s.automationWorker=null;}
}
