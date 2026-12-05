import {AcquisitionPool,concurrencyLimit} from './acquisition-pool.mjs';
import {MediaCrawler} from './mediacrawler.mjs';

const workspacePools=new WeakMap();
const readerLimit=config=>concurrencyLimit(config.commentConcurrency,5,5);
const profileLimit=config=>concurrencyLimit(config.commentConcurrencyPerProfile,5,5);
export function workspaceCommentReaders(acquisition){
 const {store,config:{acquisition:settings}}=acquisition.s;
 let pool=workspacePools.get(store);
 if(!pool){pool=new AcquisitionPool({concurrency:readerLimit(settings),perKey:profileLimit(settings)});workspacePools.set(store,pool);}
 return pool;
}

// Each slot owns a browser, sharing only the account's existing session. Search
// and other readers never navigate this slot's page.
export class AcquisitionReaders{
 constructor(acquisition,signal,{serial=false}={}){
  this.acquisition=acquisition;this.signal=signal;this.slots=[];this.profiles=new Map();
  this.isolated=typeof acquisition.s.browser.replyWorker==='function';
  const config=acquisition.s.config.acquisition;
  const concurrency=serial||!this.isolated?1:readerLimit(config);
  this.workspace=workspaceCommentReaders(acquisition);this.activeReaders=0;
  this.pool=new AcquisitionPool({concurrency,perKey:profileLimit(config),signal,
   onChange:()=>this.publishProgress()
  });
  this.queueLimit=Math.max(concurrency,concurrencyLimit(config.commentQueueLimit,12,64));
 }
 waitForSpace(){return this.pool.waitForSpace(this.queueLimit);}
 idle(){return this.pool.idle();}
 publishProgress(){
  const live=this.acquisition.running?.job.progress;
  if(!live)return;
  live.commentsRunning=this.activeReaders;
  live.commentsQueued=this.pool.pending-this.activeReaders;
  live.commentReadersPeak=Math.max(live.commentReadersPeak||0,this.activeReaders);
  live.workspaceCommentReadersPeak=Math.max(live.workspaceCommentReadersPeak||0,this.workspace.active);
 }
 run(profile,work){
  return this.pool.run(profile.id,()=>this.workspace.run(profile.id,async()=>{
   let slot=this.slots.find(s=>!s.busy&&s.profile?.id===profile.id)||this.slots.find(s=>!s.busy);
   if(!slot){
    const browser=this.isolated?this.acquisition.s.browser.replyWorker():this.acquisition.s.browser;
    const reader=Object.create(this.acquisition);reader.s=Object.create(this.acquisition.s);
    reader.s.browser=browser;reader.readerSlotGranted=true;
    if(this.isolated){reader.s.collector=new MediaCrawler(browser);reader.s.snapshot=async(_profile,page)=>page;}
    reader.switchReadProfile=async()=>{};
    slot={browser,reader};this.slots.push(slot);
   }
   slot.busy=true;this.activeReaders++;this.publishProgress();
   try{
    if(this.isolated&&slot.profile&&slot.profile.id!==profile.id)await slot.browser.close(slot.profile);
    if(this.signal.aborted)return;
    slot.profile=profile;this.profiles.set(profile.id,profile);
    return await work(slot.reader);
   }finally{slot.busy=false;this.activeReaders--;this.publishProgress();}
  },{signal:this.signal}));
 }
 async close(){
  await this.idle();
  const {running,s}=this.acquisition;
  const owned=this.isolated?this.slots.flatMap(slot=>[...(slot.browser.tabs?.values()||[])].filter(entry=>entry.worker)):[];
  const closes=this.isolated?this.slots.map(slot=>()=>slot.browser.closeAll()):
   running?.ownsReadView?[...this.profiles.values()].map(profile=>()=>s.browser.close(profile)):[];
  const results=await Promise.allSettled(closes.map(close=>close()));
  if(running?.job.progress&&this.isolated)Object.assign(running.job.progress,{commentWindowsAtClose:owned.length,
   commentWindowsClosed:owned.filter(entry=>entry.worker.isDestroyed()&&entry.wc.isDestroyed()).length,
   commentWindowsRemaining:owned.filter(entry=>!entry.worker.isDestroyed()||!entry.wc.isDestroyed()).length});
  if(!this.isolated&&running?.ownsReadView&&this.profiles.has(running.reader?.id))running.reader=null;
  const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
 }
}
