import {acquisitionTaskActions,workspaceTaskActions} from './shared/task-actions.mjs';
export {acquisitionTaskActions,workspaceTaskActions};

const terminal=new Set(['success','failed']);
const storageKey=scope=>'dealer.workspaceTasks.'+scope;

function remembered(scope){
 try{return JSON.parse(sessionStorage.getItem(storageKey(scope))||'[]');}
 catch{return [];}
}

function remember(scope,requestId,entry){
 const entries=remembered(scope).filter(row=>row.requestId!==requestId);
 if(entry)entries.push({requestId,...entry});
 if(entries.length)sessionStorage.setItem(storageKey(scope),JSON.stringify(entries));
 else sessionStorage.removeItem(storageKey(scope));
}

async function pause(ms,signal){
 signal.throwIfAborted();
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{
   signal.removeEventListener('abort',abort);
   resolve();
  },ms);
  const abort=()=>{clearTimeout(timer);reject(signal.reason);};
  signal.addEventListener('abort',abort,{once:true});
 });
}

async function request(url,options,signal){
 let response,body;
 try{
  response=await fetch(url,{...options,signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  body=await response.json();
 }catch(error){
  signal.throwIfAborted();
  throw Object.assign(new Error('连接暂时中断，正在重新连接。'),{kind:'network',cause:error});
 }
 if(!response.ok){
  throw Object.assign(new Error(body.msg||body.message||'无法查询任务。'),{
   kind:'http',status:response.status,code:body.error,retryAfter:Number(response.headers.get('Retry-After'))||0,
  });
 }
 return body;
}

async function retry(operation,{signal,requestId,onConnection}){
 let wait=750;
 for(;;){
  signal.throwIfAborted();
  try{
   const value=await operation();
   onConnection(requestId,'');
   return value;
  }catch(error){
   signal.throwIfAborted();
   const busy=error.status===429||error.code==='workspace_switching';
   if(error.kind!=='network'&&!busy&&![500,502,503,504].includes(error.status))throw error;
   onConnection(requestId,busy?'正在等待工作台恢复，任务将使用原请求继续。':error.kind==='network'?error.message:'暂时无法查询任务，正在重连。');
   await pause(Math.max(wait,(error.retryAfter||0)*1000),signal);
   wait=Math.min(wait*2,8000);
  }
 }
}

async function follow(task,options){
 while(!terminal.has(task.status)){
  await pause(900,options.signal);
  task=await retry(()=>request('/api/tasks/'+encodeURIComponent(task.taskId),{},options.signal),options);
  options.onUpdate?.(task);
 }
 return task;
}

export async function runWorkspaceTask(name,args,{scope,signal,onConnection,onActivity}){
 const requestId=args.requestId||crypto.randomUUID();
 const options={signal,requestId,onConnection};
 remember(scope,requestId,{name});
 onActivity?.(requestId,{name,status:'pending',msg:'正在提交任务'});
 try{
  const task=await retry(()=>request('/api/tasks',{
   method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':requestId},
   body:JSON.stringify({name,arguments:args}),
  },signal),options);
  remember(scope,requestId,{name,taskId:task.taskId});
  onActivity?.(requestId,task);
  const result=await follow(task,{...options,onUpdate:task=>onActivity?.(requestId,task)});
  if(result.status==='failed')throw Object.assign(new Error(result.msg),{kind:'task',task:result});
  return result.result;
 }finally{
  if(!signal.aborted)remember(scope,requestId,null);
  onConnection(requestId,'');
  onActivity?.(requestId,null);
 }
}

export async function restoreWorkspaceTasks({scope,signal,onConnection,onUpdate}){
 await Promise.all(remembered(scope).map(async({name,requestId,taskId})=>{
  const options={signal,requestId,onConnection};
  try{
   const url=taskId?'/api/tasks/'+encodeURIComponent(taskId):'/api/tasks?requestId='+encodeURIComponent(requestId);
   const task=await retry(()=>request(url,{},signal),options);
   if(!terminal.has(task.status))onUpdate(task);
   onUpdate(await follow(task,options));
  }catch(error){
   if(!signal.aborted)onUpdate({name,msg:error.message,queryError:true});
  }finally{
   if(!signal.aborted)remember(scope,requestId,null);
   onConnection(requestId,'');
  }
 }));
}
