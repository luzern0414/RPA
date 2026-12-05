import {ensure,id,RpaError} from './policy.mjs';
import {platformAccess,platformReadRestriction,restrictionReason,verificationURL} from './platform-pause.mjs';

const loginURLs={
 xhs:'https://www.xiaohongshu.com/website-login',
 douyin:'https://www.douyin.com/user/self'
};
const needsLogin=new Set(['logged_out','verification','changed','unverified']);
const retryInterval=20000;

export class PlatformLogin{
 constructor(service){
  this.service=service;this.pending=new Map();this.checks=new Map();this.results=new Map();
  this.monitors=new Map();this.controller=new AbortController();
 }
 rows(){
  for(const profile of this.service.store.data.profiles){
   const restriction=this.verification(profile);
   if(restriction)this.rememberVerification(profile,restriction);
  }
  return [...this.pending.values()].filter(row=>!row.verificationKey||this.service.store.data.profiles.some(profile=>
   profile.id===row.profileId&&this.verificationKey(profile,this.verification(profile))===row.verificationKey)).map(row=>({...row}));
 }
 status(){return [...this.results.values()];}
 eligible(profile){
  const data=this.service.store.data;
  if(this.controller.signal.aborted||!profile||!Object.hasOwn(loginURLs,profile.platform)||profile.archived||profile.temporary||!data.profiles.includes(profile))return false;
  const access=platformAccess(data,profile.platform);
  if(access.readAllowed)return true;
  const peers=data.profiles.filter(p=>p.platform===profile.platform&&!p.archived&&!p.temporary);
  return access.verificationRequired&&(platformReadRestriction(data,profile.platform)?.profileId||(peers.length===1?peers[0].id:null))===profile.id;
 }
 verification(profile){
  if(!this.eligible(profile)||this.service.browser.testOrigin)return null;
  const restriction=platformReadRestriction(this.service.store.data,profile.platform);
  return restriction?.reason===restrictionReason('verification_required')?restriction:null;
 }
 verificationKey(profile,restriction){return restriction?'verification:'+profile.id+':'+restriction.at:'';}
 rememberVerification(profile,restriction){
  const key=this.verificationKey(profile,restriction), previous=this.pending.get(profile.id);
  if(previous?.verificationKey===key)return previous;
  const row={id:key,profileId:profile.id,platform:profile.platform,status:'verification',verificationKey:key};
  this.pending.set(profile.id,row);
  return row;
 }
 request(profile,status){
  if(!needsLogin.has(status)||!this.eligible(profile)||this.service.browser.testOrigin)return;
  const restriction=this.verification(profile);
  if(restriction){this.rememberVerification(profile,restriction);this.service.changed();return;}
  let previous=this.pending.get(profile.id);
  if(previous?.tabId&&!this.service.browser.tabState?.().some(tab=>tab.id===previous.tabId))previous=null;
  if(previous&&previous.status===status)return;
  if(previous){
   previous.status=status;
  }else{
   this.pending.set(profile.id,{id:id(),profileId:profile.id,platform:profile.platform,status});
  }
  this.service.changed();
 }
 async report(profile,result){
  const code=result.reason||(result.status==='verification'?'verification_required':result.status);
  if(restrictionReason(code))await this.service.observeRestriction(profile.platform,code,profile.id,result.verificationURL||loginURLs[profile.platform]);
  if(result.writeNotice)await this.service.observeWriteNotice(profile.platform,result.writeNotice);
  if(!['search_owner_loading','identity_timeout'].includes(result.reason))this.request(profile,result.status);
 }
 start(profile,{confirmed=false}={}){
  if(!this.eligible(profile)||this.service.browser.testOrigin)return {status:'skipped'};
  if(this.checks.has(profile.id))return {status:'checking'};
  const signal=this.controller.signal;
  const monitor=this.monitors.get(profile.id);
  if(monitor)monitor.nextCheck=Date.now()+retryInterval;
  const checking={profileId:profile.id,platform:profile.platform,status:'checking'};
  this.results.set(profile.id,checking);
  this.service.changed();
  const work=this.probe(profile,signal,confirmed).catch(()=>({status:'unverified',reason:'identity_check_failed'})).then(async result=>{
   if(signal.aborted||!this.service.store.data.profiles.includes(profile))return;
   const current=this.results.get(profile.id);
   if(current!==checking&&current?.status==='ready'&&result.status==='unverified')return result;
   if(result.status!=='ready')await this.report(profile,result);
   this.results.set(profile.id,{profileId:profile.id,platform:profile.platform,status:result.status,reason:result.reason,
    ...(confirmed&&result.status==='ready'?{verificationCleared:true}:{}),checkedAt:new Date().toISOString()});
   this.service.changed();
   return result;
  }).catch(()=>{}).finally(()=>{if(this.checks.get(profile.id)===work)this.checks.delete(profile.id);});
  this.checks.set(profile.id,work);
  return {status:'checking'};
 }
 async resume(profile){
  const restriction=this.verification(profile);
  ensure(restriction,'verification_pause_required','当前账号没有待解除的安全验证。');
  const row=this.rememberVerification(profile,restriction);
  const status=row.tabId&&await this.observe(profile,row.tabId);
  ensure(status?.status==='verification_cleared','manual_verification_pending','请在此官网页面打开并完成安全验证，完成后再核验。');
  return this.start(profile,{confirmed:true});
 }
 async joinCheck(profile,signal){
  const pending=this.checks.get(profile.id);
  if(!pending)return null;
  signal.throwIfAborted();
  const {publicId,publicHandle}=profile;
  let abort;
  try{
   const cancelled=new Promise((_,reject)=>{
    abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
   });
   const result=await Promise.race([pending,cancelled]);
   signal.throwIfAborted();
   if(!this.eligible(profile)||profile.publicId!==publicId||profile.publicHandle!==publicHandle)return null;
   return result?.status==='ready'?{status:'ready',readiness:'workspace_probe'}:null;
  }finally{signal.removeEventListener('abort',abort);}
 }
 searchReady(profile,{verificationCleared=false}={}){
  if(this.service.browser.testOrigin||!this.eligible(profile)||!platformAccess(this.service.store.data,profile.platform).readAllowed)return;
  this.results.set(profile.id,{profileId:profile.id,platform:profile.platform,status:'ready',
   ...(verificationCleared?{verificationCleared}:{}),checkedAt:new Date().toISOString()});
  const tabId=this.pending.get(profile.id)?.tabId;
  this.pending.delete(profile.id);
  this.stopMonitor(profile.id);
  if(tabId)this.service.browser.completeLoginTab(profile,tabId);
  this.service.changed();
 }
 async close(){
  this.controller.abort();
  for(const profileId of this.monitors.keys())this.stopMonitor(profileId);
  await Promise.allSettled(this.checks.values());
  this.pending.clear();this.results.clear();
  this.controller=new AbortController();
 }
 async probe(profile,signal,confirmed=false){
  const {service}=this;
  if(!this.eligible(profile)||!service.browser.replyWorker||service.browser.testOrigin)return {status:'skipped'};
  const restriction=platformReadRestriction(service.store.data,profile.platform);
  const restrictionRecord=service.store.data.platformPauses?.[profile.platform];
  const recovery=restriction?this.rememberVerification(profile,restriction):null;
  const pageClear=async()=>{
   const result=recovery?.tabId&&await service.browser.observeLoginTab(profile,recovery.tabId);
   return result?.status==='verification_cleared';
  };
  if(recovery&&(!confirmed||!await pageClear()))return {status:'verification',reason:'manual_verification_pending'};
  const binding={publicId:profile.publicId,publicHandle:profile.publicHandle};
  const browser=service.browser.replyWorker();
  const timeout=AbortSignal.timeout(21000),probeSignal=signal?AbortSignal.any([signal,timeout]):timeout;
  let result;
  try{result=await browser.verifyWorkspaceIdentity(profile,probeSignal);}
  catch(error){
   signal?.throwIfAborted();
   result={status:'unverified',reason:timeout.aborted?'identity_timeout':error.gate||error.code};
  }finally{await browser.closeAll();}
  signal?.throwIfAborted();
  if(result?.status!=='ready')return result||{status:'unverified'};
  if(!this.eligible(profile)||profile.publicId!==binding.publicId||profile.publicHandle!==binding.publicHandle||
   platformReadRestriction(service.store.data,profile.platform)!==restriction)return {status:'unverified',reason:'account_changed_during_check'};
  const {identity}=result;
  const matches=binding.publicId&&identity?.publicId?binding.publicId===identity.publicId:
   binding.publicHandle&&identity?.publicHandle?binding.publicHandle===identity.publicHandle:
    !binding.publicId&&!binding.publicHandle&&!restriction&&!!(identity?.publicId||identity?.publicHandle);
  if(!matches)return {status:identity?.publicId||identity?.publicHandle?'changed':'unverified',reason:'identity_check'};
  if(restriction){
   if(!await pageClear())return {status:'verification',reason:'manual_verification_pending'};
   try{await service.restoreVerifiedProfile(profile,identity,restrictionRecord,restriction,binding);}
   catch(error){if(error instanceof RpaError)return {status:'unverified',reason:error.code};throw error;}
  }
  if(result.writeNotice)await service.observeWriteNotice(profile.platform,result.writeNotice);
  const snapshot=service.store.data.snapshots[profile.id];
  if(['login_required','verification_required'].includes(snapshot?.gate)){
   delete snapshot.gate;delete snapshot.gate_text;delete snapshot.login_notice;
  }
  const tabId=this.pending.get(profile.id)?.tabId;
  this.pending.delete(profile.id);
  this.stopMonitor(profile.id);
  if(tabId)service.browser.completeLoginTab(profile,tabId);
  return {status:'ready'};
 }
 async open(profile,activate){
  ensure(this.eligible(profile),'platform_login_profile','当前平台需要使用原工作账号登录。');
  const {service}=this;
  const restriction=this.verification(profile);
  const row=restriction?this.rememberVerification(profile,restriction):this.pending.get(profile.id);
  const url=verificationURL(profile.platform,restriction?.sourceURL)||loginURLs[profile.platform];
  const result=await service.browser.beginLink(profile,url,{activate,platformLogin:true,verificationKey:row?.verificationKey||''});
  if(activate)service.store.data.activeProfileId=profile.id;
  if(row)row.tabId=result.tabId;
  this.monitor(profile,result.tabId,!!restriction);
  service.changed();
  return {...result,tabs:service.browser.tabState()};
 }
 async observe(profile,tabId){
  if(!this.eligible(profile))return {status:'skipped'};
  const observed=await this.service.browser.observeLoginTab(profile,tabId);
  if(!this.eligible(profile))return {status:'skipped'};
  if(observed.status==='account_present'&&!this.verification(profile)&&!this.monitors.has(profile.id))return this.start(profile);
  return observed;
 }
 stopMonitor(profileId){
  const entry=this.monitors.get(profileId);
  if(!entry)return;
  this.monitors.delete(profileId);
  clearTimeout(entry.timer);
  entry.detach();
 }
 monitor(profile,tabId,verification=false){
  if(this.monitors.get(profile.id)?.tabId===tabId)return;
  this.stopMonitor(profile.id);
  const browser=this.service.browser,entry={tabId,nextCheck:0,changed:false,sawAccount:false};
  const current=()=>this.monitors.get(profile.id)===entry&&this.eligible(profile)&&
   browser.tabState().some(tab=>tab.id===tabId&&tab.platformLogin);
  entry.detach=browser.watchLoginSession(profile,tabId,()=>{entry.changed=true;});
  this.monitors.set(profile.id,entry);
  const stillMonitoring=()=>{
   if(current())return true;
   if(this.monitors.get(profile.id)===entry)this.stopMonitor(profile.id);
   return false;
  };
  const tick=async()=>{
   if(!stillMonitoring())return;
   const result=await this.observe(profile,tabId).catch(()=>({status:'waiting'}));
   if(!stillMonitoring())return;
   if(verification){
    entry.timer=setTimeout(tick,2000);
    entry.timer.unref?.();
    return;
   }
   const present=result.status==='account_present';
   if(present&&!entry.sawAccount)entry.changed=true;
   entry.sawAccount=present;
   // Wait until the site changes after login. A CAPTCHA still on screen
   // never triggers another navigational probe.
   if(result.status==='verification'||restrictionReason(result.status))entry.changed=false;
   if(entry.changed&&Date.now()>=entry.nextCheck&&!this.checks.has(profile.id)){
    entry.changed=false;this.start(profile);
   }
   entry.timer=setTimeout(tick,3000);
   entry.timer.unref?.();
  };
  entry.timer=setTimeout(tick,1500);
  entry.timer.unref?.();
 }
}
