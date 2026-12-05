import {modelObject} from './ai.mjs';
import {ensure} from './policy.mjs';
import {measuredUsage} from './token-usage.mjs';
import {AcquisitionPool,concurrencyLimit} from './acquisition-pool.mjs';
import {intentEntrySize,intentInputRow} from './intent-context.mjs';

const workspaceWriters=new WeakMap();
const workspaceRequests=new WeakMap();
export function intentWriters(service){
 const {store}=service;
 let pool=workspaceWriters.get(store);
 if(!pool){
  pool=new AcquisitionPool({concurrency:concurrencyLimit(service.config.acquisition.intentConcurrency,5,5)});
  workspaceWriters.set(store,pool);
 }
 return pool;
}

export function intentRequests(service){
 const {store}=service;
 let pool=workspaceRequests.get(store);
 if(!pool){
  const concurrency=concurrencyLimit(service.config.acquisition.intentConcurrency,5,5);
  pool=new AcquisitionPool({concurrency,perKey:concurrency});
  workspaceRequests.set(store,pool);
 }
 return pool;
}

export function intentBatchSize(value){
 return Number.isInteger(value)&&value>0?Math.min(value,24):24;
}

function addUsage(target,value){
 if(!target)return;
 const actual=measuredUsage(value);
 if(!actual){target.unreported=(target.unreported||0)+1;return;}
 target.receipts=(target.receipts||0)+1;
 for(const [key,count] of Object.entries(actual))if(count!==null)target[key]=(target[key]||0)+count;
}

export async function requestIntentModel(complete,messages,options){
 const {requests,signal}=options;
 if(!requests)return sendIntentModel(complete,messages,options);
 signal?.throwIfAborted();
 const response=await requests.run('intent',()=>sendIntentModel(complete,messages,options),{signal});
 signal?.throwIfAborted();
 return response;
}

async function sendIntentModel(complete,messages,{rows,posts=1,packets=1,retry=0,signal,progress,usage,onChange}){
 signal?.throwIfAborted();
 if(progress){
  progress.modelRequestsRunning=(progress.modelRequestsRunning||0)+1;
  progress.modelRequestsPeak=Math.max(progress.modelRequestsPeak||0,progress.modelRequestsRunning);
  progress.modelRequestsStarted=(progress.modelRequestsStarted||0)+1;
  progress.modelRowsSubmitted=(progress.modelRowsSubmitted||0)+rows;
  progress.modelBatchMaxRows=Math.max(progress.modelBatchMaxRows||0,rows);
  progress.modelBatchMaxPosts=Math.max(progress.modelBatchMaxPosts||0,posts);
  progress.modelJoinedSubmissions=(progress.modelJoinedSubmissions||0)+packets-1;
  if(posts>1)progress.modelCrossPostRequests=(progress.modelCrossPostRequests||0)+1;
 }
 const record=value=>{
  addUsage(usage,value);
  if(progress)addUsage(progress.modelUsage??={},value);
 };
 try{
  const maxTokens=Math.min(8192,(retry?4000:3200)+rows*420);
  const response=await complete(messages,{json:true,maxTokens,signal,shortReasoning:true});
  record(response.usage);
  if(progress){
   progress.modelRequestsCompleted=(progress.modelRequestsCompleted||0)+1;
   progress.intentModels=[...new Set([...(progress.intentModels||[]),response.model])];
  }
  return response;
 }catch(error){record(error.usage);throw error;}
 finally{if(progress){progress.modelRequestsRunning--;onChange?.();}}
}

export function unpackIntentRow(item){
 if(!Array.isArray(item))return item;
 const [row,intent,type,typeQuote,quote,need]=item;
 return {row,intent,type,typeQuote,...(quote===true?{whole:true}:{quote}),need};
}

// Each input row is bound to a single packet and a single local row. Preserve
// duplicate outputs so the per-post evidence validator can reject both.
function partition(items,packets){
 const slots=packets.flatMap(packet=>packet.batch.map((_,index)=>({packet,row:index+1})));
 const output=new Map(packets.map(packet=>[packet,[]]));
 for(const raw of items){
  const item=unpackIntentRow(raw),row=item?.row;
  if(!Number.isInteger(row)&&!(typeof row==='string'&&/^[1-9]\d?$/u.test(row)))continue;
  const slot=slots[Number(row)-1];
  if(slot)output.get(slot.packet).push({...item,row:slot.row});
 }
 return output;
}

export function intentModelInput(packets){
 const topics=[],posts=[],comments=[],topicIndex=new Map(),postIndex=new Map();
 for(const {context,batch} of packets){
  const {industry,goal,post}=context;
  const topicKey=JSON.stringify([industry,goal]);
  if(!topicIndex.has(topicKey)){topics.push({industry,goal});topicIndex.set(topicKey,topics.length);}
  const postKey=JSON.stringify([post.id,topicKey]);
  if(!postIndex.has(postKey)){
   posts.push({topic:topicIndex.get(topicKey),title:post.title,summary:post.summary});
   postIndex.set(postKey,posts.length);
  }
  for(const entry of batch)comments.push({
   row:comments.length+1,post:postIndex.get(postKey),...intentInputRow(entry),
  });
 }
 return {topics,posts,comments};
}

export class IntentModelBatcher{
 constructor({complete,progress,signal,maxRows,requests,onChange}){
  Object.assign(this,{complete,progress,signal,maxRows,requests,onChange});
  this.queue=[];this.active=0;
  this.abort=()=>{
   clearTimeout(this.timer);
   for(const entry of this.queue.splice(0))entry.reject(signal.reason);
  };
  signal.addEventListener('abort',this.abort,{once:true});
 }
 submit(context,batch,retry,instructions){
  this.signal.throwIfAborted();
  const size=batch.reduce((sum,entry)=>sum+intentEntrySize(entry),0)+context.post.summary.length+context.post.title.length;
  const promise=new Promise((resolve,reject)=>this.queue.push({context,batch,retry,instructions,size,resolve,reject,at:Date.now()}));
  this.pump();
  return promise;
 }
 drain(){this.draining=true;this.pump();}
 close(){clearTimeout(this.timer);this.signal.removeEventListener('abort',this.abort);}
 pump(){
  clearTimeout(this.timer);
  if(this.signal.aborted||!this.queue.length||this.active>=(this.requests?.concurrency??5))return;
  const first=this.queue[0],chosen=[first];
  const limit=first.retry?Math.min(this.maxRows,first.retry===1?12:6):this.maxRows;
  let rows=first.batch.length,size=first.size,full=false;
  for(const packet of this.queue.slice(1)){
   if(packet.retry!==first.retry)continue;
   if(rows+packet.batch.length>limit||size+packet.size>16000){full=true;continue;}
   chosen.push(packet);rows+=packet.batch.length;size+=packet.size;
   if(rows>=limit)break;
  }
  const reading=this.progress.queriesDone<this.progress.queriesTotal||
   this.progress.commentsRunning>1||this.progress.commentsQueued>0;
  const window=this.draining?40:first.retry?650:reading?9000:2000;
  const wait=window-(Date.now()-first.at);
  if(!full&&rows<limit&&size<16000&&wait>0){
   this.timer=setTimeout(()=>this.pump(),wait);return;
  }
  this.queue=this.queue.filter(packet=>!chosen.includes(packet));
  this.active++;
  const queuedMs=Date.now()-first.at;
  this.progress.modelBatchWaitMaxMs=Math.max(this.progress.modelBatchWaitMaxMs||0,queuedMs);
  void this.send(chosen).finally(()=>{this.active--;this.pump();});
  this.pump();
 }
 async send(packets){
  try{
   const {instructions,retry}=packets[0],input=intentModelInput(packets);
   if(retry)input.correction='只核对这批未确认的行号，证据逐字引用本行。';
   const messages=[{role:'system',content:instructions},{role:'user',content:JSON.stringify(input)}];
   const response=await requestIntentModel(this.complete,messages,{rows:input.comments.length,posts:input.posts.length,
    packets:packets.length,retry,signal:this.signal,progress:this.progress,requests:this.requests,onChange:this.onChange});
   this.signal.throwIfAborted();
   ensure(response.finishReason!=='content_filter','ai_content_filter','模型停止输出，当前批次可稍后重试。');
   let result;
   try{result=modelObject(response.message?.content);}
   catch(error){if(response.finishReason==='length')error.code='ai_truncated';throw error;}
   ensure(Array.isArray(result.items),'ai_format','模型没有返回评论分类列表。');
   const output=partition(result.items,packets);
   for(const packet of packets)packet.resolve({items:output.get(packet),model:response.model,finishReason:response.finishReason,shared:packets.length>1});
  }catch(error){for(const packet of packets)packet.reject(error);}
 }
}
