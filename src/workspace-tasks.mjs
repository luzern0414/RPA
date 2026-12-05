import {createHash,randomUUID} from 'node:crypto';
import {RpaError,ensure} from './policy.mjs';
import {acquisitionTaskActions,workspaceTaskActions} from './task-actions.mjs';

const day=86400000;
const keyPattern=/^[A-Za-z0-9_-]{1,128}$/u;
const incomplete=new Set(['partial','failed','blocked','cancelled','interrupted','unknown','unavailable','skipped']);
const parallelExports=new Set(['customer_export','lead_export']);
const active=task=>task.status==='pending'||task.status==='running';
const now=()=>new Date().toISOString();
const message=(value,fallback)=>typeof value==='string'&&value.trim()?value.trim().slice(0,600):fallback;

function fail(task,code,msg){
 task.status='failed';
 task.errorCode=code;
 task.msg=msg;
}

export function recoverWorkspaceTasks(state){
 state.workspaceTasks??=[];
 for(const task of state.workspaceTasks){
  if(!active(task))continue;
  fail(task,'task_interrupted','上次退出时任务中断，已保存的数据仍可查看。');
  task.finishedAt=now();
  task.expiresAt=new Date(Date.now()+(task.resultTtlMs??day)).toISOString();
 }
}

export class WorkspaceTasks{
 constructor(service){
  this.service=service;
  this.records=service.store.data.workspaceTasks??=[];
  this.pending=[];
  this.admission=Promise.resolve();
  this.executionTimeoutMs=service.config.acquisition?.taskTimeoutMs??1200000;
  this.resultTtlMs=service.config.tasks?.resultTtlMs??day;
 }

 get busy(){return Boolean(this.current||this.goal||this.pending.length||this.admitting);}
 get owner(){return this.service.userId??null;}

 submit(input,key){
  const queued=this.admission.then(async()=>{
   this.admitting=true;
   try{return await this.admit(input,key);}
   finally{this.admitting=false;}
  });
  this.admission=queued.catch(()=>{});
  return queued;
 }

 async admit(input,key){
  ensure(!this.closed,'task_unavailable','工作台正在关闭。');
  ensure(input&&workspaceTaskActions.has(input.name),'invalid_task_action','此操作不支持异步提交。');
  ensure(typeof key==='string'&&keyPattern.test(key),'invalid_task_key','请提供有效的 Idempotency-Key。');
  const {name,arguments:args={}}=input;
  this.service.validateCall(name,args);
  const goal=name==='campaign_search'&&args.customerTarget!==undefined;
  const timeoutMs=input.timeoutMs===undefined?(goal?null:this.executionTimeoutMs):input.timeoutMs;
  ensure(!args.requestId||args.requestId===key,'task_key_conflict','任务请求编号与幂等键不一致。');
  ensure(timeoutMs===null&&input.timeoutMs===undefined||Number.isSafeInteger(timeoutMs)&&timeoutMs>=250&&timeoutMs<=this.executionTimeoutMs,
   'invalid_task_timeout','任务时限超出允许范围。');
  ensure(Object.values(args).every(v=>typeof v!=='number'||Number.isFinite(v)),'invalid_arguments','数值参数无效。');
  const canonical=Object.entries(args).filter(([key])=>key!=='requestId').sort(([a],[b])=>a.localeCompare(b));
  const fingerprint=createHash('sha256').update(JSON.stringify([name,canonical,timeoutMs])).digest('hex');
  this.prune();
  const earlier=this.records.find(task=>task.owner===this.owner&&task.key===key);
  if(earlier){
   ensure(earlier.fingerprint===fingerprint,'task_key_conflict','同一个幂等键已提交不同的任务参数。');
   return {created:false,task:this.view(earlier)};
  }
  ensure(this.pending.length+Number(!!this.current)+Number(!!this.goal)<this.service.config.maxQueue,'queue_full','任务队列已满，稍后可用原请求重试。');
  const task={taskId:randomUUID(),name,key,owner:this.owner,fingerprint,status:'pending',msg:'待处理',
   createdAt:now(),queueDeadlineAt:Date.now()+this.executionTimeoutMs,resultTtlMs:this.resultTtlMs};
  this.records.push(task);
  try{await this.service.store.save();}
  catch(error){this.records.splice(this.records.indexOf(task),1);throw error;}
  const work=acquisitionTaskActions.has(name)?{...args,requestId:key}:args;
  this.pending.push({task,args:work,timeoutMs,goal});
  setImmediate(()=>this.pump());
  return {created:true,task:this.view(task)};
 }

 get({taskId,key}){
  const task=this.records.find(row=>row.owner===this.owner&&(taskId?row.taskId===taskId:row.key===key));
  ensure(task,'task_not_found','未找到这个任务。');
  return this.view(task);
 }

 view(task){
  ensure(!task.expiresAt||Date.parse(task.expiresAt)>Date.now(),'task_expired','任务结果已过期。');
  const {taskId,name,status,msg,createdAt,startedAt,finishedAt,expiresAt,result,errorCode,businessStatus}=task;
  const goal=status==='running'&&name==='campaign_search'&&
   this.service.store.data.acquisition.jobs.find(job=>job.requestId===task.key)?.progress;
  const progress=status==='pending'?0:status==='success'?100:goal?.customerTarget?
   Math.min(99,Math.floor(goal.targetCustomers*100/goal.customerTarget)):undefined;
  return {taskId,name,status,msg,progress,createdAt,startedAt,finishedAt,expiresAt,result,errorCode,businessStatus,
   statusUrl:'/api/tasks/'+taskId};
 }

 prune(){
  const clock=Date.now();
  for(let index=this.records.length-1;index>=0;index--){
   const row=this.records[index];
   if(active(row))continue;
   if(Date.parse(row.finishedAt)+7*day<=clock)this.records.splice(index,1);
   else if(Date.parse(row.expiresAt)<=clock)delete row.result;
  }
 }

 pump(){
  if(this.closed||this.current||!this.pending.length)return;
  const index=this.goal?this.pending.findIndex(({task})=>parallelExports.has(task.name)):0;
  if(index<0)return;
  const [entry]=this.pending.splice(index,1),lane=entry.goal?'goal':'current';
  this[lane]=entry;
  entry.controller=new AbortController();
  entry.done=this.run(entry).catch(error=>{
   // A failed store write must not leave the worker occupied indefinitely.
   fail(entry.task,'task_store_error',message(error.message,'任务状态保存失败。'));
   console.error('Dealer task state save failed',error.code||error.name);
  }).finally(()=>{
   this[lane]=null;
   this.pump();
  });
  if(entry.goal)this.pump();
 }

 async run({task,args,timeoutMs,controller}){
  const {signal}=controller;
  if(task.queueDeadlineAt<=Date.now()){
   fail(task,'task_queue_timeout','等待处理超时，请重新提交。');
  }else{
   task.status='running';
   task.msg='处理中';
   task.startedAt=now();
   const timer=timeoutMs==null?undefined:setTimeout(()=>controller.abort(new RpaError('task_timeout','任务处理超时，已保存的数据仍可查看。')),timeoutMs);
   try{
    await this.service.store.save();
    signal.throwIfAborted();
    const result=await this.service.call(task.name,args,{signal});
    const job=acquisitionTaskActions.has(task.name)&&this.service.store.data.acquisition.jobs.find(j=>j.requestId===task.key);
    const businessStatus=job?.status||result?.status;
    if(businessStatus)task.businessStatus=businessStatus;
    task.result=task.name==='post_collect'||task.name==='post_collect_current'?
     {postId:result?.id,status:businessStatus,message:job?.message,coverage:result?.coverage}:result;
    if(task.name==='customer_export'&&args.format==='topic-table'&&result?.path){
     task.result={...result,downloadUrl:'/api/tasks/'+task.taskId+'/download'};
    }
    signal.throwIfAborted();
    if(job?.progress?.timedOut)throw new RpaError('task_timeout',job.message);
    const analysisIncomplete=!job?.progress?.customerTargetReached&&(job?.progress?.intentIssue||job?.progress?.intentModelFailure||
     task.name==='post_analyze'&&result?.pending>0);
    if(analysisIncomplete&&!incomplete.has(businessStatus)){
     task.businessStatus='partial';
     fail(task,'analysis_incomplete','部分意向未取得有效分析结果，已保存的数据可继续查看。');
    }else if(result?.gate||incomplete.has(businessStatus)){
     fail(task,result?.gate||businessStatus||'analysis_incomplete',
      message(job?.error||job?.message||result?.message||result?.error,'任务未全部完成，已保存的数据仍可查看。'));
    }else{
     task.status='success';task.msg=message(result?.message||job?.message,'已完成');
    }
   }catch(error){
    const reason=signal.aborted?signal.reason:error;
    fail(task,reason.code||'task_failed',message(reason.message,'任务处理失败。'));
   }finally{clearTimeout(timer);}
  }
  await this.finish(task);
 }

 finish(task){
  task.finishedAt=now();
  task.expiresAt=new Date(Date.now()+task.resultTtlMs).toISOString();
  return this.service.store.save();
 }

 async close(){
  this.closed=true;
  await this.admission;
  const stopped=new RpaError('task_interrupted','工作台关闭，已保存的数据仍可查看。');
  this.current?.controller.abort(stopped);
  this.goal?.controller.abort(stopped);
  for(const {task} of this.pending.splice(0)){
   fail(task,stopped.code,stopped.message);
   await this.finish(task);
  }
  await Promise.all([this.current?.done,this.goal?.done]);
 }
}
