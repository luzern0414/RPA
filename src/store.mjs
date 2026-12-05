import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {recoverCreator,newCreatorState} from './creator.mjs';
import {migrateWorkbench,schemaVersion,operationCategory,cleanMessage} from './workbench-data.mjs';
import {recoverHistory,refreshAnalysisCoverage} from './acquisition-history.mjs';
import {deduplicateAcquisition} from './acquisition-dedup.mjs';
import {enforcePlatformSettings} from './platform-pause.mjs';
import {recoverWorkspaceTasks} from './workspace-tasks.mjs';
import {douyinOriginalAuthorName} from './social-dom.mjs';

async function replaceState(temp, file) {
 for (let attempt = 0; ; attempt++) {
  try {
   await fs.rename(temp, file);
   return;
  } catch (error) {
   if (process.platform !== 'win32' || attempt >= 4 || !['EPERM','EACCES','EBUSY'].includes(error.code)) throw error;
   await delay(25 * 2 ** attempt);
  }
 }
}
export class Store{
 static async open(dir){await fs.mkdir(dir,{recursive:true});const s=new Store(dir);try{s.data=JSON.parse(await fs.readFile(s.file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if((s.data.schemaVersion||0)<schemaVersion){
   await fs.copyFile(s.file,path.join(dir,`state.pre-v${schemaVersion}.json`),1).catch(e=>{if(!['ENOENT','EEXIST'].includes(e.code))throw e;});
  }
  migrateWorkbench(s.data);
  s.data.profiles=s.data.profiles.filter(p=>!p.temporary);s.data.runs=s.data.runs||[];
  s.data.acquisition=s.data.acquisition||{campaigns:[],posts:[],leads:[],jobs:[]};
  deduplicateAcquisition(s.data);
  recoverHistory(s.data.acquisition);
  for(const job of s.data.acquisition.jobs){
   if(job.status!=='running')continue;
   job.status='interrupted';job.message='上次任务中断，已读内容已保存';
   for(const platform of job.platforms||[]){
    if(platform.status==='running'){platform.status='interrupted';platform.message=job.message;}
   }
  }
  for(const post of s.data.acquisition.posts||[]){
   if(post.platform==='douyin'&&post.authorSource==='original_detail_dom'&&post.author){
    post.author=douyinOriginalAuthorName(post.author);
   }
   const comments=post.comments||[],analysis=post.analysisProgress;
   if(analysis&&(analysis.total!==comments.length||analysis.skipped===undefined&&comments.some(c=>c.attachmentOnly)))
    refreshAnalysisCoverage(post);
   if(post.analysisProgress?.status!=='running')continue;
   post.analysisProgress.status='interrupted';
   post.analysisError='上次需求分析中断，已核对的结果已保存，可继续分析。';
  }
  const valid=new Set(s.data.profiles.map(p=>p.id));
  s.data.snapshots=Object.fromEntries(Object.entries(s.data.snapshots).filter(([pid])=>valid.has(pid)));
  if(!valid.has(s.data.activeProfileId))s.data.activeProfileId=null;
  for(const d of s.data.drafts)if(d.status==='sending'){d.status='unknown';d.error='上次程序退出时正在发送，请先回查。';}
  s.data.runs=s.data.runs.filter(r=>valid.has(r.profileId));for(const r of s.data.runs)if(r.status==='running'){r.status='interrupted';r.error='上次退出时浏览任务尚未完成。';}
  recoverCreator(s.data);
  recoverWorkspaceTasks(s.data);
  enforcePlatformSettings(s.data,'xhs');enforcePlatformSettings(s.data,'douyin');
  s.data.jobs=[];await s.save();return s;
 }
 constructor(dir){this.dir=dir;this.file=path.join(dir,'state.json');this.tail=Promise.resolve();this.pendingSave=null;this.revision=0;this.data={profiles:[],activeProfileId:null,snapshots:{},drafts:[],runs:[],jobs:[],logs:[],creator:newCreatorState()};}
 save(){
  const state=this.data;
  const temporary=new Set(state.profiles.filter(p=>p.temporary).map(p=>p.id));
  const persistent=row=>!temporary.has(row.profileId);
  const snapshot=JSON.stringify({...state,
   profiles:state.profiles.filter(p=>!p.temporary),
   activeProfileId:temporary.has(state.activeProfileId)?null:state.activeProfileId,
   snapshots:Object.fromEntries(Object.entries(state.snapshots).filter(([pid])=>!temporary.has(pid))),
   drafts:state.drafts.filter(persistent),runs:(state.runs||[]).filter(persistent),jobs:[],logs:state.logs.filter(persistent)
  });
  this.revision++;
  if(this.pendingSave){this.pendingSave.snapshot=snapshot;return this.tail;}
  // A snapshot already being written is immutable. All callers waiting for the
  // next revision share its atomic replacement and receive its I/O error.
  const batch=this.pendingSave={snapshot};
  this.tail=this.tail.catch(()=>{}).then(async()=>{
   this.pendingSave=null;
   const temp=this.file+'.tmp';
   await fs.writeFile(temp,batch.snapshot,{mode:0o600});
   await replaceState(temp,this.file);
  });
  return this.tail;
 }
 async setDraft(draft){const at=this.data.drafts.findIndex(x=>x.id===draft.id);if(at<0)this.data.drafts.push(draft);else this.data.drafts[at]=draft;await this.save();return draft;}
 async log(type,message,meta={}){this.data.logs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),type,message:cleanMessage(message),category:operationCategory(meta.tool),...meta});this.data.logs=this.data.logs.slice(0,2000);await this.save();}
}
