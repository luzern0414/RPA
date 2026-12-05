import {RpaError} from './policy.mjs';
export class ProfileQueue{
 constructor(max,onChange){this.max=max;this.onChange=onChange;this.items=[];this.active=new Set();}
 run(profileId,name,fn,background=false,signal){
  signal?.throwIfAborted();
  if(this.items.length>=this.max)throw new RpaError('queue_full','操作队列已满，请稍后再试。');
  return new Promise((resolve,reject)=>{
   const job={id:crypto.randomUUID(),profileId,name,status:'queued',createdAt:new Date().toISOString()};
   const abort=()=>{
    this.items=this.items.filter(row=>row!==entry);
    reject(signal.reason);
    this.onChange(this.items.map(row=>row.job));
   };
   const entry={job,fn,resolve,reject,background,begin:()=>signal?.removeEventListener('abort',abort)};
   signal?.addEventListener('abort',abort,{once:true});
   this.items.push(entry);this.onChange(this.items.map(row=>row.job));this.pump();
  });
 }
 pump(){if(this.active.size)return;const entry=this.items.find(x=>x.job.status==='queued');if(!entry)return;const {job}=entry;entry.begin();this.active.add(job.profileId);job.status='running';this.onChange(this.items.map(x=>x.job));Promise.resolve().then(async()=>{if(this.authorize)await this.authorize();return entry.fn();}).then(entry.resolve,entry.reject).finally(()=>{this.active.delete(job.profileId);this.items=this.items.filter(x=>x!==entry);this.onChange(this.items.map(x=>x.job));this.pump();});}
}
