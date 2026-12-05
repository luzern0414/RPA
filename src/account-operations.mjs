import {syncProfile} from './account-profile.mjs';
import {recordMetric} from './metric-history.mjs';
import {ensure} from './policy.mjs';
import {analyzeNotes} from './creator-content.mjs';
export async function syncAccount(service,profile){
 ensure(!profile.temporary&&!profile.archived&&['xhs','douyin'].includes(profile.platform),'operations_profile','请选择已启用且保留登录的平台账号。');
 if(profile.platform==='xhs')return service.creator.sync(profile);
 const old=service.store.data.creator.accounts[profile.id];
 let owner,inventory;
 if(service.browser.readDouyinSelf){
  const observed=await service.browser.readDouyinSelf(profile,{works:true});
  const {publicId,publicHandle}=observed.profile;
  const previousHandle=old?.ownerHandle||profile.publicHandle;
  ensure(!old||publicId&&old.key===publicId||previousHandle&&previousHandle===publicHandle,'creator_account_changed','该会话的本人资料已改变，请重新核对账号。');
  await syncProfile(service,profile,observed);
  owner=publicId||old?.key||'profile:'+profile.id;
  inventory=observed.inventory;
  if(publicId&&!inventory?.complete&&service.collector.status().available){
   inventory=await service.collector.ownPosts(profile,publicId);
   const check=await service.browser.readDouyinSelf(profile);
   ensure(check.profile.publicId===publicId&&inventory.notes.every(n=>n.authorId===publicId),'creator_account_changed','作品归属未核实，未合并作品。');
  }
  ensure(inventory&&(inventory.complete||inventory.notes.length),'operations_partial','账号资料已同步，抖音作品列表尚未加载完整。');
 }else{
  owner=await service.browser.resolveAccount(profile);
  ensure(owner,'operations_identity','未能核实抖音本人资料。');
  ensure(!old||old.key===owner,'creator_account_changed','该浏览器已切换抖音账号，请切回原账号或创建独立账号。');
  ensure(service.collector.status().available,'collector_missing','采集组件尚不可用，请检查组件状态。');
  inventory=await service.collector.ownPosts(profile,owner);
  ensure(await service.browser.resolveAccount(profile)===owner&&inventory.notes.every(n=>n.authorId===owner),'creator_account_changed','读取期间账号或作品归属变化，未合并。');
 }
 const at=new Date().toISOString(),account=structuredClone(old||{profileId:profile.id,platform:'douyin',notes:[],settings:{sync:false,reply:false,minutes:30}});
 Object.assign(account,{key:owner,ownerHandle:profile.publicHandle||'',name:profile.nickname||account.name||''});
 if(inventory.complete)for(const n of account.notes)n.listed=false;
 for(const row of inventory.notes){
  let note=account.notes.find(n=>n.id===row.id);
  if(!note){note={id:row.id,inbox:[],history:[]};account.notes.push(note);}
  if(JSON.stringify(note.metrics)!==JSON.stringify(row.metrics))note.history=[...(note.history||[]),{at,metrics:row.metrics}].slice(-60);
  const metrics={...row.metrics,...note.metrics,...Object.fromEntries(Object.entries(row.metrics||{}).filter(([,v])=>Number.isFinite(v)))};
  Object.assign(note,row,{metrics,listed:true,measuredAt:at,checkedAt:at,source:'本人公开作品',status:'已发布'});
 }
 account.coverage={read:inventory.notes.length,total:inventory.total??null,complete:inventory.complete};
 account.syncedAt=at;account.analysis=analyzeNotes(account.notes.filter(n=>n.listed!==false));
 recordMetric(account,'reads',account.analysis.totals.reads,at,account.analysis.coverage.reads);
 service.store.data.creator.accounts[profile.id]=account;await service.store.save();service.changed();
 return {read:inventory.notes.length,total:inventory.total,complete:inventory.complete,analysis:account.analysis,syncedAt:at};
}
