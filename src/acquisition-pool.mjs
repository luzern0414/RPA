export function concurrencyLimit(value,fallback,max=8){
 return Number.isInteger(value)&&value>0?Math.min(value,max):fallback;
}

// Bound asynchronous work without releasing a slot before its operation exits.
// A key can have a stricter limit (one writer per post, or readers per account).
export class AcquisitionPool{
 constructor({concurrency,perKey=1,signal,onChange=()=>{}}){
  this.concurrency=concurrency;this.perKey=perKey;this.signal=signal;this.onChange=onChange;
  this.active=0;this.queue=[];this.keys=new Map();this.waiters=new Set();
 }
 get pending(){return this.active+this.queue.length;}
 run(key,work,{signal}={}){
  if(this.signal?.aborted||signal?.aborted)return Promise.resolve();
  const promise=new Promise((resolve,reject)=>{
   const entry={key,work,resolve,reject,signal};
   const cancel=()=>{
    const index=this.queue.indexOf(entry);
    if(index===-1)return;
    this.queue.splice(index,1);resolve();this.pump();
   };
   entry.cleanup=()=>signal?.removeEventListener('abort',cancel);
   signal?.addEventListener('abort',cancel,{once:true});
   this.queue.push(entry);
  });
  this.pump();return promise;
 }
 pump(){
  if(this.signal?.aborted){for(const entry of this.queue.splice(0)){entry.cleanup();entry.resolve();}}
  while(this.active<this.concurrency){
   const at=this.queue.findIndex(entry=>(this.keys.get(entry.key)||0)<this.perKey);
   if(at<0)break;
   const entry=this.queue.splice(at,1)[0],{key}=entry;entry.cleanup();
   this.active++;this.keys.set(key,(this.keys.get(key)||0)+1);
   Promise.resolve().then(()=>{if(!this.signal?.aborted&&!entry.signal?.aborted)return entry.work();}).then(entry.resolve,entry.reject).finally(()=>{
    this.active--;const count=this.keys.get(key)-1;if(count)this.keys.set(key,count);else this.keys.delete(key);
    this.pump();
   });
  }
  this.onChange(this);
  for(const check of [...this.waiters])check();
 }
 waitForSpace(limit){
  if(this.pending<limit||this.signal?.aborted)return Promise.resolve();
  return new Promise(resolve=>{
   const check=()=>{if(this.pending<limit||this.signal?.aborted){this.waiters.delete(check);this.signal?.removeEventListener('abort',check);resolve();}};
   this.waiters.add(check);this.signal?.addEventListener('abort',check,{once:true});check();
  });
 }
 idle(){return this.waitUntilIdle();}
 waitUntilIdle(){
  if(!this.pending)return Promise.resolve();
  return new Promise(resolve=>{
   const check=()=>{if(!this.pending){this.waiters.delete(check);resolve();}};
   this.waiters.add(check);check();
  });
 }
}
