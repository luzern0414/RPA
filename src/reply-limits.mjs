import {createHash} from 'node:crypto';
import {ensure,RpaError} from './policy.mjs';

const defaults=Object.freeze({minIntervalMinutes:30,dailyMax:10});
const day=86400000, offset=8*3600000;
const dayStart=at=>Math.floor((at+offset)/day)*day-offset;
const formatBeijing=at=>new Date(at+offset).toISOString().slice(0,19).replace('T',' ');
const asTime=value=>typeof value==='number'?value:Date.parse(value);
const digest=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const keyFor=(platform,owner)=>typeof owner==='string'&&owner.trim()?digest(platform,owner.trim()):null;
const activeStatus=new Set(['confirmed','sending','unknown']);
const tails=new WeakMap(), instances=new WeakMap();

// Desktop holds a single-instance lock. Independent browser workers in that process
// share a Store. Only serialize the quota update and its durable save, never a wait window.
function write(store,run){
 const current=(tails.get(store)||Promise.resolve()).then(run);
 const tail=current.catch(()=>{});tails.set(store,tail);
 return current.finally(()=>{if(tails.get(store)===tail)tails.delete(store);});
}
async function commit(store,next){
 const before=store.data.replyLimits;store.data.replyLimits=next;
 try{await store.save();}catch(error){
  if(before===undefined)delete store.data.replyLimits;else store.data.replyLimits=before;
  throw error;
 }
}
function state(data){
 const stored=data.replyLimits;
 return {settings:stored?.settings||{},bindings:stored?.bindings||{},owners:stored?.owners||{},attempts:stored?.attempts||[]};
}
function boundKey(data,s,p){
 return keyFor(p.platform,p.publicId||p.replyOwnerId||data.messages?.settings?.[p.id]?.ownerId)||s.bindings[p.id]||null;
}
function policy(s,p,key){
 return s.owners[key]||(!s.bindings[p.id]||s.bindings[p.id]===key?s.settings[p.id]:null)||defaults;
}
function assertIdentity(data,s,p,owner){
 const key=keyFor(p.platform,owner),known=boundKey(data,s,p);
 ensure(key&&(!known||known===key),'reply_identity_required','当前登录账号的身份尚未核实或已变化，请重新同步账号。');
 return key;
}
function events(data,s,now){
 const records=new Map();
 const profiles=new Map((data.profiles||[]).map(p=>[p.id,p]));
 function add(channel,id,value,platform,owner){
  const at=asTime(value);if(!Number.isFinite(at)||at<now-day||!id)return;
  const ref=channel+'|'+id;
  if(!records.has(ref))records.set(ref,{at,platform,owner});
 }
 // The quota ledger is authoritative for new sends. Legacy drafts are fences for
 // actions committed before the ledger existed, including submissions with no receipt.
 for(const a of s.attempts)add(a.channel,a.ref,a.at,a.platform,a.owner);
 for(const d of data.drafts||[]){
  if(!activeStatus.has(d.status))continue;
  const p=profiles.get(d.profileId);
  const platform=d.platform||p?.platform||(/^https?:\/\/(?:[^/]+\.)?douyin\.com\//iu.test(d.url)?'douyin':/^https?:\/\/(?:[^/]+\.)?(?:xiaohongshu\.com|xhslink\.com)\//iu.test(d.url)?'xhs':null);
  add('comment',d.id,d.sentAt||d.verifiedAt||d.createdAt,platform,platform?keyFor(platform,d.accountId):null);
 }
 const legacyMessages=(data.messages?.attempts||[]).filter(a=>activeStatus.has(a.status)&&asTime(a.at||a.createdAt)>=now-day&&!records.has('message|'+(a.quotaRef||a.id)));
 // New attempts already have a durable ledger entry. Do not index the entire
 // inbox on every UI refresh solely to display its remaining daily allowance.
 const missing=new Set(legacyMessages.filter(a=>!a.ownerId||!a.platform).map(a=>a.messageId));
 const items=new Map();
 if(missing.size)for(const m of data.messages?.items||[]){if(missing.delete(m.id))items.set(m.id,m);if(!missing.size)break;}
 for(const a of legacyMessages){
  const item=items.get(a.messageId),p=profiles.get(a.profileId||item?.profileId);
  const platform=a.platform||item?.platform||p?.platform;
  add('message',a.quotaRef||a.id,a.at||a.createdAt,platform,platform?keyFor(platform,a.ownerId||item?.ownerId):null);
 }
 return records;
}
function usage(records,platform,key,limits,now){
 const start=dayStart(now);let todayAttempts=0,latest=-Infinity;
 for(const row of records.values()){
  if((row.platform&&row.platform!==platform)||(row.owner&&key&&row.owner!==key))continue;
  latest=Math.max(latest,row.at);
  if(row.at>=start)todayAttempts++;
 }
 const retryAt=Math.max(latest+limits.minIntervalMinutes*60000,todayAttempts>=limits.dailyMax?start+day:0);
 return {todayAttempts,remainingToday:Math.max(0,limits.dailyMax-todayAttempts),nextAvailableAt:retryAt>now?new Date(retryAt).toISOString():null};
}
function enforce(current,limits,now){
 if(!current.nextAvailableAt)return;
 const retryAt=Date.parse(current.nextAvailableAt),seconds=Math.ceil((retryAt-now)/1000);
 const reason=current.todayAttempts>=limits.dailyMax?'本账号已达到今日 '+limits.dailyMax+' 次回复上限':'本账号回复间隔为 '+limits.minIntervalMinutes+' 分钟';
 throw Object.assign(new RpaError('reply_rate_limited',reason+'，请在北京时间 '+formatBeijing(retryAt)+' 后回复，还需等待 '+Math.ceil(seconds/60)+' 分钟。'),{retryAt:current.nextAvailableAt,retryAfterSeconds:seconds});
}
export class ReplyLimits{
 constructor(store,clock=Date.now){this.store=store;this.clock=clock;}
 configure(p,minIntervalMinutes,dailyMax){
  return write(this.store,async()=>{
   ensure(!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform),'reply_limits_profile','请选择保留登录的平台账号。');
   ensure(Number.isInteger(minIntervalMinutes)&&minIntervalMinutes>=1&&minIntervalMinutes<=1440&&Number.isInteger(dailyMax)&&dailyMax>=1&&dailyMax<=100,'reply_limits_invalid','回复间隔须为 1–1440 的整数分钟，每日次数须为 1–100 的整数。');
   const s=state(this.store.data),key=boundKey(this.store.data,s,p),settings={minIntervalMinutes,dailyMax};
   await commit(this.store,{...s,settings:{...s.settings,[p.id]:settings},bindings:key?{...s.bindings,[p.id]:key}:s.bindings,owners:key?{...s.owners,[key]:settings}:s.owners});
   return settings;
  });
 }
 assertAvailable(p,owner){
  const data=this.store.data,s=state(data),now=this.clock(),key=assertIdentity(data,s,p,owner),limits=policy(s,p,key);
  enforce(usage(events(data,s,now),p.platform,key,limits,now),limits,now);
 }
 reserve(p,owner,channel,reference){
  return write(this.store,async()=>{
   const data=this.store.data,s=state(data),now=this.clock(),key=assertIdentity(data,s,p,owner);
   ensure(['comment','message'].includes(channel)&&typeof reference==='string'&&reference,'reply_attempt_invalid','回复记录缺少发送标识。');
   const all=events(data,s,now),limits=policy(s,p,key);
   ensure(!all.has(channel+'|'+reference),'reply_already_reserved','本条回复已有发送记录，请先核实结果。');
   enforce(usage(all,p.platform,key,limits,now),limits,now);
   const ticket={at:now,owner:key,platform:p.platform,channel,ref:reference};
   await commit(this.store,{...s,bindings:{...s.bindings,[p.id]:key},owners:s.owners[key]?s.owners:{...s.owners,[key]:limits},attempts:[...s.attempts.filter(r=>r.at>=now-day),ticket]});
   return ticket;
  });
 }
 // Call only after positively establishing that no submission began.
 release(ticket){
  return write(this.store,async()=>{
   const s=state(this.store.data),attempts=s.attempts.filter(a=>!(a.owner===ticket.owner&&a.channel===ticket.channel&&a.ref===ticket.ref&&a.at===ticket.at));
   if(attempts.length!==s.attempts.length)await commit(this.store,{...s,attempts});
  });
 }
 publicState(){
  const data=this.store.data,s=state(data),now=this.clock(),all=events(data,s,now),settings={},summary={};
  for(const p of data.profiles||[]){
   if(p.archived||p.temporary||!['douyin','xhs'].includes(p.platform))continue;
   const key=boundKey(data,s,p),limits=policy(s,p,key);settings[p.id]=limits;
   summary[p.id]=usage(all,p.platform,key,limits,now);
  }
  return {defaults,settings,usage:summary};
 }
}
export function replyLimitsFor(store){
 if(!instances.has(store))instances.set(store,new ReplyLimits(store));
 return instances.get(store);
}
