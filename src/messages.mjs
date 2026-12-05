import {ensure,id,digest,platformHome,RpaError} from './policy.mjs';
import {replyLimitsFor} from './reply-limits.mjs';
import {declinesReplies,rulesFor} from './auto-reply-rules.mjs';
import {assertPlatformAvailable,checkPlatformPage,platformAccess} from './platform-pause.mjs';
export const messageTools=[
 ['message_settings','配置当前账号的私信通知与自动回复',{profileId:'string',enabled:'boolean',autoReply:'boolean',seconds:'number',styleId:'string'}],
 ['message_sync','读取平台消息页的新私信',{profileId:'string'}],
 ['message_read','将私信通知标记为已读',{messageId:'string'}],
 ['message_draft','依据私信上下文生成回复',{messageId:'string'}],
 ['message_send','核实会话后回复私信',{messageId:'string',text:'string',confirm:'boolean'}]
];
function incomingKey(platform,owner,conversation,native){
 return platform&&owner&&conversation&&native?digest([platform,owner,conversation,native]):null;
}
function messageTime(value){
 if(!value)return null;
 const numeric=typeof value==='number'||/^\d{10,13}$/u.test(value)?Number(value):NaN;
 const at=Number.isFinite(numeric)?numeric<1e11?numeric*1000:numeric:Date.parse(value);
 return Number.isFinite(at)?at:null;
}
export function inspectInbox(){
 const visible=n=>!!n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
 const text=n=>(n?.innerText||'').trim();
 const links=[...document.querySelectorAll('nav a,aside a,header a,nav button,aside button,[role="navigation"] button')].filter(n=>visible(n)&&/^(私信|消息)$/.test(text(n)));
 const entry=links.length===1?links[0]:null;if(entry)entry.dataset.dealerInbox='entry';
 const rows=[...document.querySelectorAll('[data-conversation-id],[data-session-id]')].filter(visible).filter(n=>!n.parentElement?.closest('[data-conversation-id],[data-session-id]'));
 const conversations=rows.map((n,index)=>{n.dataset.dealerConversation=String(index);return {id:n.dataset.conversationId||n.dataset.sessionId,selector:`[data-dealer-conversation="${index}"]`,unread:Number(n.dataset.unread)||Number(text(n.querySelector('[class*="badge"],[class*="unread"]')))||0};});
 const chats=[...document.querySelectorAll('[data-chat-id],[data-conversation-id][data-peer-id], [data-e2e="chat-panel"]')].filter(visible);
 const chat=chats.length===1?chats[0]:null;
 if(!chat)return {entry:entry?'[data-dealer-inbox="entry"]':null,conversations,supported:false,messages:[],reason:'当前消息页未提供可核实的会话身份'};
 const conversationId=chat.dataset.chatId||chat.dataset.conversationId,peerId=chat.dataset.peerId||chat.querySelector('[data-peer-id]')?.dataset.peerId;
 const messages=[...chat.querySelectorAll('[data-message-id],[data-msg-id]')].filter(visible).map(n=>({id:n.dataset.messageId||n.dataset.msgId,senderId:n.dataset.senderId||n.dataset.fromUid,text:text(n.querySelector('[data-message-text],[class*="message-text"],[class*="message-content"]')||n),author:n.dataset.senderName||'',at:n.dataset.timestamp||'',conversationId,peerId})).filter(m=>m.id&&m.senderId&&m.text);
 const editors=[...chat.querySelectorAll('textarea,[contenteditable="true"]')].filter(visible);
 const buttons=[...chat.querySelectorAll('button,[role="button"]')].filter(n=>visible(n)&&text(n)==='发送');
 if(editors.length===1)editors[0].dataset.dealerMessageEditor='true';if(buttons.length===1)buttons[0].dataset.dealerMessageSend='true';
 return {entry:entry?'[data-dealer-inbox="entry"]':null,conversations,supported:!!conversationId&&!!peerId,conversationId,peerId,messages,editor:editors.length===1?'[data-dealer-message-editor]':null,send:buttons.length===1?'[data-dealer-message-send]':null};
}
export class Messages{
 constructor(service){
  this.s=service;this.data=service.store.data.messages??={settings:{},items:[],attempts:[]};
  for(const attempt of this.data.attempts){
   if(attempt.status!=='sending')continue;
   attempt.status='unknown';const item=this.data.items.find(m=>m.id===attempt.messageId);
   if(item)item.replyStatus='unknown';
  }
  this.running=false;this.stopping=false;
 }
 async save(){await this.s.store.save();this.s.changed();}
 sourceKey(item){return item.sourceKey||incomingKey(item.platform||this.s.store.data.profiles?.find(p=>p.id===item.profileId)?.platform,item.ownerId,item.conversationId,item.nativeId);}
 get browser(){return this.worker??=(this.s.browser.replyWorker?.()||this.s.browser);}
 async inspect(p,{open=false}={}){
  assertPlatformAvailable(this.s.store.data,p.platform);
  let page=await this.browser.read(p);
  await checkPlatformPage(this.s,p,page);
  if(!page.url||open){page=await this.browser.open(p,platformHome(p.platform),{activate:false});await checkPlatformPage(this.s,p,page);}
  let owner=page.accountId||await this.browser.resolveAccount(p);ensure(owner,'message_identity','请先登录并核实平台账号。');
  const bound=this.data.settings[p.id]?.ownerId||p.publicId;
  ensure(!bound||bound===owner,'message_identity','登录账号已变化，请切换回原账号。');
  let view=await this.browser.evaluate(p,inspectInbox,{});
  if(!view.supported&&view.entry){await this.browser.dom(p,{action:'click',selector:view.entry});await this.browser.collectionPause();view=await this.browser.evaluate(p,inspectInbox,{});}
  if(!view.supported&&view.conversations?.length){await this.browser.dom(p,{action:'click',selector:view.conversations.find(c=>c.unread)?.selector||view.conversations[0].selector});await this.browser.collectionPause();view=await this.browser.evaluate(p,inspectInbox,{});}
  ensure(view.supported,'message_unsupported',view.reason||'未获取可核实的私信会话，请在平台消息页确认。');return {...view,owner};
 }
 async merge(p,view,{baseline}={}){
  const settings=this.data.settings[p.id]??={enabled:false,autoReply:false,seconds:15,styleId:'natural'};
  ensure(view.owner&&(!settings.ownerId||settings.ownerId===view.owner),'message_identity','私信账号发生变化。');
  settings.ownerId=view.owner;
  const first=baseline??!settings.initializedAt,added=[];
  const seen=new Map(this.data.items.map(item=>[this.sourceKey(item)||item.key,item]));
  const chat=digest([view.owner,view.conversationId]);
  const armed=settings.enabled&&settings.autoReply&&settings.autoReplySince;
  const knownChat=!!(armed&&settings.autoBaselineChats?.[chat]);
  for(const m of view.messages){if(m.senderId!==view.peerId||m.senderId===view.owner)continue;
   const sourceKey=incomingKey(p.platform,view.owner,m.conversationId,m.id),key=[p.id,m.conversationId,m.id].join('|');
   const prior=seen.get(sourceKey)||seen.get(key);if(prior){ensure(prior.senderId===m.senderId,'message_identity','同一条私信的发送人发生变化。');continue;}
   const at=messageTime(m.at),afterActivation=!!(armed&&at!==null&&at>=settings.autoReplySince),historical=first&&!afterActivation;
   const autoBaseline=!!armed&&(at===null?!knownChat:!afterActivation);
   const item={...m,id:id(),nativeId:m.id,sourceKey,key,profileId:p.id,platform:p.platform,ownerId:view.owner,receivedAt:new Date().toISOString(),unread:!historical,baseline:historical,autoBaseline};
   seen.set(sourceKey||key,item);this.data.items.unshift(item);if(!historical)added.push(item);
  }
  if(armed){settings.autoBaselineChats??={};settings.autoBaselineChats[chat]=true;}
  settings.initializedAt??=new Date().toISOString();settings.error='';settings.lastSync=new Date().toISOString();await this.save();return added;
 }
 async sync(p){
  ensure(!this.running,'message_busy','私信读取正在进行。');this.running=true;
  try{
   const baseline=!this.data.settings[p.id]?.initializedAt;const view=await this.inspect(p);const added=await this.merge(p,view,{baseline});
   for(const conversation of view.conversations.filter(c=>c.unread&&c.id!==view.conversationId).slice(0,10)){
    if(this.stopping)break;const live=await this.browser.evaluate(p,inspectInbox,{});const entry=live.conversations.find(c=>c.id===conversation.id);
    if(!entry)continue;await this.browser.dom(p,{action:'click',selector:entry.selector});await this.browser.collectionPause();const next=await this.inspect(p);ensure(next.conversationId===conversation.id,'message_target','会话发生变化。');added.push(...await this.merge(p,next,{baseline}));
   }
   const settings=this.data.settings[p.id];
   settings.failures=0;
   const authorized=()=>!this.stopping&&settings.enabled&&settings.autoReply&&platformAccess(this.s.store.data,p.platform).writeAllowed;
   if(authorized())for(const item of added){
    if(!authorized())break;
    if(item.autoBaseline||this.withdrawn(item))continue;
    try{replyLimitsFor(this.s.store).assertAvailable(p,item.ownerId);const draft=await this.draft(item);if(!authorized())break;
     if(draft.status==='skipped'||!draft.text)continue;
     const allowed=()=>authorized()&&!this.withdrawn(item)&&rulesFor(this.s.store).current(p.id,draft.ruleId,draft.text,draft.keyword,draft.ruleVersion);
     if(!allowed())continue;
     const result=await this.send(item,draft.text,allowed);if(result.status==='unknown')throw Error('发送结果待核实，自动回复已暂停。');
    }catch(e){if(['ai_not_configured','message_cancelled','reply_opt_out','auto_reply_rule_changed','already_sent','reply_already_reserved'].includes(e.code))continue;if(e.code!=='reply_rate_limited')settings.autoReply=false;settings.error=e.message;break;}
   }
   return {added:added.length,status:'completed'};
  }catch(e){const settings=this.data.settings[p.id];if(settings){settings.error=e.message;settings.autoReply=false;settings.failures=(settings.failures||0)+1;settings.nextRun=Date.now()+Math.min(3600000,settings.seconds*1000*2**settings.failures);if(settings.failures>=3||e.code==='message_identity'||e.code==='platform_gate')settings.enabled=false;}throw e;}
  finally{this.running=false;await this.save();}
 }
 item(id){const row=this.data.items.find(m=>m.id===id);ensure(row,'message_missing','私信不存在。');return row;}
 withdrawn(item){return declinesReplies(item.text)||this.data.items.some(m=>m.ownerId===item.ownerId&&(m.profileId===item.profileId||item.ownerId&&m.platform===item.platform)&&m.senderId===item.senderId&&declinesReplies(m.text));}
 async draft(item){const p=this.s.profile(item.profileId),settings=this.data.settings[p.id],history=this.data.items.filter(m=>m.profileId===p.id&&m.conversationId===item.conversationId).slice(0,6).reverse().map(m=>m.text).join('\n');return this.s.composeReply(p,{comment:item.text,parent:history,post:'私信对话',scene:'other',styleId:settings?.styleId});}
 async send(item,text,authorized=()=>true){
  assertPlatformAvailable(this.s.store.data,this.s.profile(item.profileId),'write');
  ensure(!this.withdrawn(item),'reply_opt_out','对方已要求停止回复。');
  ensure(text.trim()&&text.length<=70,'message_text','私信回复限 1–70 字。');
  const key=this.sourceKey(item);ensure(key,'message_identity','缺少可核实的私信身份。');
  const aliases=new Set(this.data.items.filter(m=>this.sourceKey(m)===key).map(m=>m.id));aliases.add(item.id);
  const attempted=()=>this.data.attempts.some(a=>(a.sourceKey===key||aliases.has(a.messageId))&&['confirmed','unknown','sending'].includes(a.status));
  ensure(!attempted(),'already_sent','这条私信已经回复或需要回查。');
  const p=this.s.profile(item.profileId);let view=await this.inspect(p);
  if(view.conversationId!==item.conversationId){const target=view.conversations.find(c=>c.id===item.conversationId);ensure(target,'message_target','会话已不在当前列表。');await this.browser.dom(p,{action:'click',selector:target.selector});await this.browser.collectionPause();view=await this.inspect(p);}
  ensure(view.owner===item.ownerId&&view.peerId===item.senderId&&view.conversationId===item.conversationId&&view.messages.some(m=>m.id===item.nativeId&&m.senderId===item.senderId&&m.text===item.text),'message_target','私信账号、会话或原文发生变化。');ensure(view.editor&&view.send,'message_editor','未找到唯一的私信编辑框。');
  const limits=replyLimitsFor(this.s.store);limits.assertAvailable(p,view.owner);
  await this.browser.dom(p,{action:'type',selector:view.editor,text});
  const again=await this.inspect(p);ensure(again.owner===view.owner&&again.peerId===view.peerId&&again.conversationId===view.conversationId&&again.send&&again.messages.some(m=>m.id===item.nativeId&&m.senderId===item.senderId&&m.text===item.text),'message_target','发送前会话或原文已变化。');
  ensure(authorized(),'message_cancelled','自动回复已暂停。');
  const attempt={id:id(),sourceKey:key,quotaRef:'inbound-'+key,messageId:item.id,profileId:p.id,platform:p.platform,ownerId:again.owner,conversationId:item.conversationId,text,status:'sending'};
  const reservation=await limits.reserve(p,again.owner,'message',attempt.quotaRef);
  if(attempted()){await limits.release(reservation);throw new RpaError('already_sent','这条私信已经回复或需要回查。');}
  attempt.at=new Date(reservation.at).toISOString();this.data.attempts.push(attempt);
  try{await this.save();}catch(error){this.data.attempts=this.data.attempts.filter(a=>a!==attempt);await limits.release(reservation);throw error;}
  let cancelled=false;
  const beforeExecute=()=>{if(!authorized()||this.withdrawn(item)||!platformAccess(this.s.store.data,p.platform).writeAllowed){cancelled=true;throw new RpaError('message_cancelled','回复授权已改变。');}};
  try{beforeExecute();await this.browser.dom(p,{action:'click',selector:again.send},{beforeExecute});await this.browser.collectionPause();const after=await this.inspect(p);attempt.status=after.owner===view.owner&&after.peerId===view.peerId&&after.conversationId===view.conversationId&&after.messages.some(m=>m.senderId===view.owner&&m.text===text&&!again.messages.some(x=>x.id===m.id))?'confirmed':'unknown';}catch(e){if(cancelled){attempt.status='cancelled';await this.save();await limits.release(reservation);return attempt;}attempt.status='unknown';attempt.error=e.message;}
  item.replyStatus=attempt.status;item.unread=false;await this.s.store.log(attempt.status==='confirmed'?'success':'warning',attempt.status==='confirmed'?'私信回复已核实':'私信结果待回查',{tool:'message_send',profileId:p.id,status:attempt.status,category:'message'});await this.save();return attempt;
 }
 async execute(name,a){
  if(name==='message_settings'){const p=this.s.profile(a.profileId);ensure(!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform),'message_profile','请选择可用的平台账号。');ensure(Number.isInteger(a.seconds)&&a.seconds>=10&&a.seconds<=3600,'message_interval','读取间隔为 10–3600 秒。');ensure(!a.autoReply||a.enabled,'message_settings','自动回复需要开启私信通知。');ensure(this.s.store.data.replyStyles.some(s=>s.id===a.styleId&&s.enabled!==false),'reply_style_missing','语气不可用。');if(a.autoReply)ensure(rulesFor(this.s.store).hasEnabled(p)||this.s.ai.status().configured,'ai_not_configured','请启用关键词规则或配置 AI。');
   const settings=this.data.settings[p.id]??={};if(a.autoReply&&(!settings.autoReply||!settings.enabled)){settings.autoReplySince=Date.now();settings.autoBaselineChats={};}Object.assign(settings,a,{nextRun:Date.now()+a.seconds*1000,error:'',failures:0});await this.save();return {saved:true};}
  if(name==='message_sync')return this.sync(this.s.profile(a.profileId));
  const item=this.item(a.messageId);if(name==='message_read'){item.unread=false;await this.save();return {read:true};}if(name==='message_draft')return this.draft(item);ensure(a.confirm,'confirmation_required','请确认发送私信。');return this.send(item,a.text);
 }
 start(){if(this.timer)return;this.stopping=false;this.timer=setInterval(()=>this.tick().catch(()=>{}),1000);this.timer.unref?.();}
 async tick(){if(this.stopping||this.running||this.s.queue.items.length||this.s.automation.active)return;for(const [pid,c]of Object.entries(this.data.settings)){if(!c.enabled||c.nextRun>Date.now())continue;c.nextRun=Date.now()+c.seconds*1000;await this.s.call('message_sync',{profileId:pid}).catch(()=>{});break;}}
 async stop(){this.stopping=true;clearInterval(this.timer);this.timer=null;while(this.running)await new Promise(r=>setTimeout(r,50));await this.worker?.closeAll();this.worker=null;}
}
