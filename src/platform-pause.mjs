import {ensure} from './policy.mjs';

const restrictionReasons={
 account_restricted:'平台提示账号违规或功能受限',
 rate_limited:'平台提示操作频繁',
 access_denied:'平台已限制访问',
 verification_required:'平台要求完成安全验证'
};
export const restrictionReason=code=>Object.hasOwn(restrictionReasons,code)?restrictionReasons[code]:undefined;
export function verificationURL(platform,value){
 const host=({douyin:'www.douyin.com',xhs:'www.xiaohongshu.com'})[platform];
 if(!host||typeof value!=='string'||value.length>4096)return;
 try{
  const u=new URL(value);
  if(u.origin!=='https://'+host||u.username||u.password)return;
  const allowed=platform==='douyin'?
   /^(?:\/(?:video|note)\/\d+|\/user\/(?:self|MS4[\w-]+)|\/(?:(?:jingxuan|(?:video|note)\/\d+)\/)?search\/[^/]+|\/(?:jingxuan|recommend|discover|follow|login)?)\/?$/u:
   /^(?:\/(?:explore|discovery\/item)\/[a-f\d]{24}|\/user\/profile\/[a-f\d]{24}(?:\/[a-f\d]{24})?|\/(?:explore|search_result|website-login)?)\/?$/iu;
  if(!allowed.test(u.pathname))return;
  u.hash='';
  return u.href;
 }catch{return undefined;}
}
const readOnlyReason='小红书只读，可搜索和获取评论';
export function platformForProfile(profile,url){
 if(profile?.platform!=='web')return profile?.platform;
 for(const value of [url,profile.homeUrl]){
  try{const host=new URL(value).hostname.replace(/\.$/u,'');
   if(/(?:^|\.)(?:xiaohongshu\.com|xhslink\.com)$/iu.test(host))return 'xhs';
   if(/(?:^|\.)(?:douyin\.com|iesdouyin\.com)$/iu.test(host))return 'douyin';
  }catch{}
 }
 return 'web';
}
export function assertReadNavigation(url){
 let target;try{target=new URL(url);}catch{return;}
 if(isCreatorEditorURL('douyin',target.href))ensure(false,'creator_editor_manual','请从工作台打开官方创作页。');
 if(platformForProfile({platform:'web'},target.href)!=='xhs')return;
 const route=target.pathname+(target.hash.startsWith('#/')?target.hash.slice(1):'');
 ensure(!/(?:^|\/)(?:publish|upload|compose)(?:\/|$|\?)/i.test(route),'platform_read_only',readOnlyReason);
}
export function isCreatorEditorURL(platform,value){
 try{
  const u=new URL(value);
  if(u.username||u.password||u.hash)return false;
  if(platform==='xhs')return u.origin==='https://creator.xiaohongshu.com'&&u.pathname==='/publish/publish';
  return platform==='douyin'&&u.origin==='https://creator.douyin.com'&&/^\/creator-micro\/content\/(?:upload|post\/(?:video|image|article))\/?$/u.test(u.pathname);
 }catch{return false;}
}
export function isCreatorEditorEntry(platform,value){
 if(!isCreatorEditorURL(platform,value))return false;
 const u=new URL(value);
 if(platform==='douyin')return u.pathname==='/creator-micro/content/upload'&&(!u.search||u.searchParams.size===1&&u.searchParams.get('default-tab')==='3');
 return u.searchParams.get('target')==='image'&&(u.searchParams.size===1||u.searchParams.size===2&&u.searchParams.get('from')==='menu');
}
const legacyInteractionReason=/^(?:(?:小红书|平台通知|平台|系统)(?:平台)?(?:通知)?(?:提示|提醒)?[：:]?)?多次ai发文(?:或|[/／])互动[。！!]?$/u;
function historicalWriteNotice(record){
 return !!record&&!record.scope&&legacyInteractionReason.test(String(record.reason||'').normalize('NFKC').toLowerCase().replace(/\s/gu,''));
}
export function platformReadRestriction(data,platform){
 const original=data.platformPauses?.[platform];
 const historical=platform==='xhs'&&(historicalWriteNotice(original)||original?.scope==='write');
 return historical?original?.readRestriction:original;
}
export function platformAccess(data,platform){
 const block=platformReadRestriction(data,platform);
 return {readAllowed:!block,writeAllowed:!block&&platform!=='xhs',reason:block?.reason||(platform==='xhs'?(data.platformPauses?.xhs?.reason||readOnlyReason):''),
  ...(block?.reason===restrictionReason('verification_required')?{verificationRequired:true}:{})};
}
export function assertPlatformAvailable(data,subject,operation='read'){
 const platform=typeof subject==='string'?subject:platformForProfile(subject,data.snapshots?.[subject?.id]?.url);
 const access=platformAccess(data,platform);
 ensure(access.readAllowed,'platform_paused','平台自动操作已暂停：'+access.reason);
 if(operation==='write')ensure(access.writeAllowed,'platform_read_only',readOnlyReason);
}
export async function checkPlatformPage(service,profile,page){
 if(!page?.gate)return;
 await service.observeRestriction?.(platformForProfile(profile,page.url),page.gate,profile.id,page.url);
 service.clearGate(page);
}

// A platform notice applies across the workspace's accounts and tasks. An app
// restart, another topic, or a missed schedule must not dispatch the same work.
export function pausePlatform(data,platform,reason,{scope='all',profileId,sourceURL}={}){
 ensure(['xhs','douyin'].includes(platform)&&typeof reason==='string'&&reason.trim()&&reason.length<=160,'invalid_pause','请选择平台并填写暂停原因。');
 data.platformPauses??={};
 const recovery=reason===restrictionReasons.verification_required&&profileId?verificationURL(platform,sourceURL):undefined;
 const stored=data.platformPauses[platform],record={reason:reason.trim(),at:new Date().toISOString(),scope,
  ...(profileId?{profileId}:{}),...(recovery?{sourceURL:recovery}:{})};
 if(!stored)data.platformPauses[platform]=record;
 else if(scope==='all'&&platformAccess(data,platform).readAllowed)stored.readRestriction=record;
 enforcePlatformSettings(data,platform);
 return data.platformPauses[platform];
}
export function enforcePlatformSettings(data,platform){
 const access=platformAccess(data,platform);
 if(access.writeAllowed)return;
 const ids=new Set(data.profiles.filter(p=>p.platform===platform).map(p=>p.id));
 for(const task of data.automation?.tasks||[])if(ids.has(task.profileId)&&(!access.readAllowed||task.send))task.enabled=false;
 for(const profileId of ids){
  const settings=data.messages?.settings?.[profileId];
  if(settings){if(!access.readAllowed)settings.enabled=false;settings.autoReply=false;}
  const account=data.creator?.accounts?.[profileId];
  if(account?.settings){if(!access.readAllowed)account.settings.sync=false;account.settings.reply=false;}
  for(const plan of account?.plans||[])if(plan.status==='queued')plan.status='paused';
 }
 for(const draft of data.creator?.drafts||[]){
  if(ids.has(draft.profileId)&&draft.status==='scheduled'){
   draft.status='draft';draft.pausedScheduleAt=draft.scheduleAt;draft.scheduleAt=null;
  }
 }
}

// Local analysis, composing from stored material and manual browser navigation
// remain available while a platform is paused.
const reads=new Set([
 'profile_sync','operations_sync','browse_read','browse_search','browse_scroll','browse_locate_comment','browse_export','ai_draft',
 'comments_read','post_collect','post_collect_current','customer_accounts','person_resolve','reply_verify',
 'message_sync','creator_sync','creator_cycle','creator_reconcile','creator_comments','creator_generate'
]);
const writes=new Set([
 'post_reply_send','lead_send','lead_auto_reply','social_like','social_follow','ai_browse','reply_prepare','reply_send',
 'message_send','creator_self_check','creator_publish','creator_plan','creator_reply','browse_action','browser_extension_load'
]);
export function checkPlatformTool(data,name,a){
 let operation;
 if(writes.has(name))operation='write';
 else if(reads.has(name))operation='read';
 else if(name==='creator_settings')operation=a.reply?'write':a.sync?'read':null;
 else if(name==='message_settings')operation=a.autoReply?'write':a.enabled?'read':null;
 else if(name==='creator_schedule')operation=a.at?'write':null;
 else if(name==='resource_plan')operation=a.at?'write':null;
 if(!operation)return;
 const profileId=a.profileId||data.drafts?.find(d=>d.id===a.draftId)?.profileId||
  data.messages?.items?.find(m=>m.id===a.messageId)?.profileId;
 const profile=data.profiles.find(p=>p.id===profileId);
 if(profile)assertPlatformAvailable(data,profile,operation);
}
