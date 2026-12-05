import {ensure,id} from './policy.mjs';
import {platformAccess,platformForProfile} from './platform-pause.mjs';

export const schemaVersion=1;
export const defaultStyles=[
 {id:'natural',name:'自然简短',category:'auto',instruction:'用自然口语简短回应，保持克制。'},
 {id:'professional',name:'专业直接',category:'direct',instruction:'用准确、清晰的专业表达直接回答，不夸大，不编造。'},
 {id:'friendly',name:'亲切友好',category:'casual',instruction:'语气温和亲切，回应对方的具体内容，不套用营销话术。'},
 {id:'light',name:'轻松交流',category:'casual',instruction:'语气轻松自然，可以有适度幽默，不冒犯、不假装熟识。'}
].map(row=>({...row,builtIn:true,enabled:true}));
export function migrateWorkbench(data){
 ensure(!data.schemaVersion||data.schemaVersion<=schemaVersion,'state_version','数据由更新版本创建，请使用新版工作台。');
 data.replyStyles??=structuredClone(defaultStyles);
 for(const p of data.profiles||[])p.extensions??=[];
 data.schemaVersion=schemaVersion;return data;
}
export function operationCategory(tool=''){
 if(/social_follow/.test(tool))return 'follow';
 if(/^message_/.test(tool))return 'message';
 if(/campaign_collect_comments|post_collect|comments_read|browse_locate_comment/.test(tool))return 'comments';
 if(/like|digg/.test(tool))return 'like';
 if(/reply_send|reply_verify|post_reply_send|lead_send|lead_auto_reply|creator_reply/.test(tool))return 'reply';
 if(/search|campaign_plan|campaign_refine|web_search/.test(tool))return 'query';
 if(/collect|comments_read|browse_read|operations_sync|creator_sync|creator_cycle|web_/.test(tool))return 'crawl';
 if(/profile_/.test(tool))return 'account';
 if(/extension/.test(tool))return 'extension';
 if(/reply_style|phrase_|draft|reply_preview|reply_prepare|creator_editor_open/.test(tool))return 'draft';
 return 'other';
}
export function cleanMessage(value){return String(value?.message||value||'').replace(/https?:\/\/[^\s<>"']+/gi,'相关页面').slice(0,2000);}
export function resolveStyle(data,profile,styleId){
 const key=styleId||profile?.replyStyleId||'natural';
 const style=(data.replyStyles||defaultStyles).find(s=>s.id===key&&s.enabled!==false);
 ensure(style,'reply_style_missing','所选回复风格不存在或已停用，请重新选择。');
 return {id:style.id,name:style.name,category:style.category,instruction:style.instruction};
}
export const workbenchTools=[
 ['browser_tab_new','打开当前账号的新标签',{profileId:'string',url:'string?'}],
 ['browser_tab_select','切换当前账号标签',{profileId:'string',tabId:'string'}],
 ['browser_tab_close','关闭当前账号标签',{profileId:'string',tabId:'string'}],
 ['profile_update','修改账号名称、归档或恢复，保留原登录会话与历史',{profileId:'string',name:'string?',archived:'boolean?'}],
 ['reply_style_save','新建或更新回复风格',{styleId:'string?',name:'string',instruction:'string',category:'string',enabled:'boolean?'}],
 ['reply_style_bind','绑定账号默认回复风格',{profileId:'string',styleId:'string'}],
 ['browser_extensions','读取当前账号的插件和加载结果',{profileId:'string'}],
 ['browser_extension_load','为当前账号加载本地解压插件',{profileId:'string',directory:'string'}],
 ['browser_extension_remove','停用当前账号的插件，保留插件文件',{profileId:'string',extensionId:'string'}],
 ['browse_action','在当前页进行点击、填写或选择；每次仅一个动作',{profileId:'string',action:'string',selector:'string',text:'string?'}],
 ['browse_history','在当前账号页面后退、前进或刷新',{profileId:'string',direction:'string'}]
];
export async function executeWorkbench(service,name,a){
 const data=service.store.data;
 if(name==='reply_style_save'){
  ensure(a.name.trim()&&a.name.length<=30&&a.instruction.trim()&&a.instruction.length<=1200,'reply_style_input','风格名称限 1–30 字，写作要求限 1–1200 字。');
  ensure(['auto','direct','casual'].includes(a.category),'reply_style_input','请选择自动匹配、直接回答或闲聊。');
  data.replyStyles??=structuredClone(defaultStyles);
  const previous=a.styleId?data.replyStyles.find(s=>s.id===a.styleId):null;
  ensure(!a.styleId||previous,'reply_style_missing','回复风格不存在。');
  ensure(previous||data.replyStyles.length<60,'reply_style_limit','最多保存 60 种风格。');
  const row={...previous,id:previous?.id||id(),name:a.name.trim(),instruction:a.instruction.trim(),category:a.category,enabled:a.enabled??previous?.enabled??true,updatedAt:new Date().toISOString()};
  const before=data.replyStyles;
  data.replyStyles=previous?before.map(s=>s.id===row.id?row:s):[...before,row];
  try{await service.store.save();}catch(error){data.replyStyles=before;throw error;}return row;
 }
 const p=service.profile(a.profileId);
 if(name==='profile_update'){
  if(a.name!==undefined)ensure(a.name.trim()&&a.name.length<=30,'invalid_name','账号名称应为 1–30 个字符。');
  if(a.archived){
   ensure(!service.creator?.pending?.has(p.id)&&!service.acquisition?.running,'account_busy','请先停止正在执行的任务，再归档账号。');
   await service.browser.close(p);if(data.activeProfileId===p.id)data.activeProfileId=null;
   const account=data.creator?.accounts?.[p.id];
   if(account?.settings){account.settings.sync=false;account.settings.reply=false;}
   for(const task of account?.plans||[])if(task.status==='queued'){task.status='cancelled';task.message='账号已归档，排期已取消。';}
   for(const draft of data.creator?.drafts||[])if(draft.profileId===p.id&&draft.status==='scheduled'){draft.status='draft';draft.scheduleAt=null;draft.message='账号已归档，排期已取消。';}
  }
  if(a.name!==undefined)p.name=a.name.trim();if(a.archived!==undefined)p.archived=a.archived;
  await service.store.save();return p;
 }
 ensure(!p.archived,'account_archived','请先在账号管理中恢复此账号。');
 if(name==='browser_tab_new'){const tabId=await service.browser.newTab(p,a.url);data.activeProfileId=p.id;await service.snapshot(p,{url:service.browser.tabState().find(t=>t.id===tabId)?.url||'',comments:[]});return {tabId};}
 if(name==='browser_tab_select'||name==='browser_tab_close'){
  const canRead=url=>platformAccess(data,platformForProfile(p,url)).readAllowed;
  const result=await service.browser[name==='browser_tab_select'?'selectTab':'closeTab'](p,a.tabId,{canRead});
  return service.snapshot(p,result);
 }
 if(name==='reply_style_bind'){
  ensure(!p.temporary&&p.platform!=='web','account_required','请选择保留登录的平台账号。');
  const before=p.replyStyleId;p.replyStyleId=resolveStyle(data,p,a.styleId).id;
  try{await service.store.save();}catch(error){if(before===undefined)delete p.replyStyleId;else p.replyStyleId=before;throw error;}return {profileId:p.id,styleId:p.replyStyleId};
 }
 if(name==='browser_extensions')return service.browser.extensions(p);
 if(name==='browser_extension_load'||name==='browser_extension_remove'){
  ensure(!p.temporary,'extension_session','插件需要保留登录的账号会话。');
  const result=name==='browser_extension_load'?await service.browser.loadExtension(p,a.directory):await service.browser.removeExtension(p,a.extensionId);
  await service.store.save();return result;
 }
 if(name==='browse_action'){
  ensure(p.platform==='web'&&platformForProfile(p)==='web','social_manual_action','平台页面请手动操作；发送回复请使用评论或私信入口。');
  ensure(['click','type','select'].includes(a.action),'browser_action','支持点击、填写和选择。');
  ensure(a.selector.trim()&&a.selector.length<=500&&(!a.text||a.text.length<=5000),'browser_action','请填写有效的页面元素选择器，内容最多 5000 字。');
  const page=await service.browser.read(p);service.clearGate(page);
  const current=URL.canParse(page.url)?new URL(page.url):null;
  ensure(current&&['http:','https:'].includes(current.protocol)&&platformForProfile(p,current.href)==='web','social_manual_action','平台页面请手动操作；发送回复请使用评论或私信入口。');
  const result=await service.browser.dom(p,{action:a.action,selector:a.selector,...(a.action==='select'?{values:[a.text||'']}:{text:a.text||''})},{requireOrigin:current.origin});
  await service.snapshot(p,await service.browser.read(p));return result;
 }
 if(name==='browse_history'){
  await service.browser.history(p,a.direction);
  if(!platformAccess(data,platformForProfile(p,data.snapshots[p.id]?.url)).readAllowed)return {navigated:true};
  return service.snapshot(p,await service.browser.read(p));
 }
}
