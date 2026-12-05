import {Messages,messageTools} from './messages.mjs';
import {replyLimitsFor} from './reply-limits.mjs';
import {autoReplyTools,rulesFor,declinesReplies,verifiedOwnPost} from './auto-reply-rules.mjs';
import {openCreatorEditor} from './creator-editor.mjs';
import {peopleTools,executePeople,observeAuthorLink} from './people.mjs';
import {peopleWithVerifiedAccounts} from './customer-accounts.mjs';
import {socialActionTools,executeSocialAction} from './social-actions.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {id,ensure,commentFingerprint as fingerprint,commentKey,platformHome,searchURL,verifyReply,RpaError,publicWebsite} from './policy.mjs';
import {ProfileQueue} from './queue.mjs';
import {WorkspaceTasks} from './workspace-tasks.mjs';
import {AiClient} from './ai.mjs';
import {runBrowserTask} from './agent.mjs';
import {Acquisition} from './acquisition.mjs';
import {generateReply,validateCategory,validateScene} from './reply-style.mjs';
import {replyCategories} from './reply-catalog.mjs';
import {MediaCrawler} from './mediacrawler.mjs';
import {csvCell} from './collection.mjs';
import {ResourceLibrary,resourceTools,replyKnowledge} from './resource-library.mjs';
import {Creator,creatorTools} from './creator.mjs';
import {webTools} from './web-jobs.mjs';
import {resolveCustomerIdentity} from './customer-identity.mjs';
import pkg from '../package.json' with {type:'json'};
import {workbenchTools,executeWorkbench,resolveStyle} from './workbench-data.mjs';
import {syncAccount} from './account-operations.mjs';
import {syncProfile} from './account-profile.mjs';
import {locateComment} from './comment-location.mjs';
import {draftPostReply,sendPostReply} from './post-reply.mjs';
import {Automation,automationTools} from './automation.mjs';
import {assertPlatformAvailable,checkPlatformTool,pausePlatform,platformAccess,platformReadRestriction,platformForProfile,restrictionReason} from './platform-pause.mjs';
import {PlatformLogin} from './platform-login.mjs';
const now=()=>new Date().toISOString();
export const toolDefinitions=[
 ...workbenchTools,
 ['platform_pause','按平台暂停自动操作并保留本地数据',{platform:'string',reason:'string'}],
 ['platform_resume','用户手动解除安全验证后核验触发页面及工作账号',{profileId:'string',confirm:'boolean'}],
 ['platform_login_check','自动核验工作账号的登录状态',{profileId:'string',tabId:'string?'}],
 ['platform_login_open','在指定工作账号的内置浏览器打开平台官方登录页',{profileId:'string',activate:'boolean?'}],
 ['reply_limits_save','保存账号回复间隔与每日发送次数',{profileId:'string',minIntervalMinutes:'number',dailyMax:'number'}],
 ['creator_editor_open','在当前账号的新标签打开官方创作页供本人填写',{profileId:'string'}],
 ...automationTools,...messageTools,...autoReplyTools,...peopleTools,...socialActionTools,
 ['profile_sync','从登录平台同步真实昵称、头像与公开资料',{profileId:'string'}],
 ['browse_locate_comment','打开原帖并只读定位已采集的评论',{profileId:'string',postId:'string',commentId:'string'}],
 ['operations_sync','核实登录身份并同步本人抖音或小红书作品数据',{profileId:'string'}],
 ...creatorTools,...resourceTools,
 ...webTools,
 ['campaign_plan','按行业与需求新增命名关键词计划',{industry:'string',goal:'string',name:'string?'}],
 ['campaign_update','保存获客主题的名称和逐行搜索关键词',{campaignId:'string',name:'string',keywords:'string'}],
 ['campaign_add_preset','将一个内置获客主题及其关键词加入工作台',{presetId:'string'}],
 ['campaign_search','核对登录后按最新发布搜索作品，可持续读评论和识别意向直到客户目标达成',{campaignId:'string',profileId:'string',scope:'string?',parallelProfileId:'string?',query:'string?',allKeywords:'boolean?',searchOrder:'string?',sourcePostId:'string?',authorSourcePostId:'string?',collect:'boolean?',identifyIntent:'boolean?',customerTarget:'number?',requestId:'string?',limit:'number?',maxPosts:'number?',serial:'boolean?',duplicate:'string?',engine:'string?',background:'boolean?'}],
 ['campaign_collect_comments','按主题与所选平台逐篇获取已保存原帖的评论并识别意向',{campaignId:'string',profileId:'string',scope:'string?',parallelProfileId:'string?',postId:'string?',limit:'number?',untilEnd:'boolean?',engine:'string?',identifyIntent:'boolean?',requestId:'string?',background:'boolean?'}],
 ['campaign_refine','根据已读取内容优化下一轮关键词',{campaignId:'string'}],
 ['post_collect','持续读取一篇作品的主评论和回复并筛选需求',{postId:'string',profileId:'string',campaignId:'string?',limit:'number?',untilEnd:'boolean?',engine:'string?',requestId:'string?',identifyIntent:'boolean?'}],
 ['post_collect_current','把当前作品或指定官方原帖加入列表并读取评论',{profileId:'string',campaignId:'string?',url:'string?',background:'boolean?',untilEnd:'boolean?',limit:'number?',engine:'string?',requestId:'string?',identifyIntent:'boolean?'}],
 ['post_analyze','用模型继续筛选这篇作品已保存在本机的评论',{postId:'string',campaignId:'string?',requestId:'string?'}],
 ['post_reply_draft','为选中的已获取评论起草回复，不发送',{postId:'string',commentId:'string',profileId:'string',styleId:'string?'}],
 ['post_reply_send','核实原帖和评论后发送单条已确认的回复',{postId:'string',commentId:'string',profileId:'string',text:'string',confirm:'boolean',styleId:'string?',ownOnly:'boolean?',ruleId:'string?',ruleKeyword:'string?',ruleVersion:'string?'}],
 ['acquisition_categorize','根据已保存的作品和原评论补齐帖子类型与客户意向类别',{}],
 ['collection_cancel','停止后续采集，保留已经读取的内容',{jobId:'string?'}],
 ['lead_draft','按线索原评论和话术库起草短回复',{leadId:'string',instruction:'string?',category:'string?',profileId:'string?',styleId:'string?'}],
 ['lead_send','定位原评论、核实目标后发送一条已确认回复',{leadId:'string',profileId:'string',text:'string',confirm:'boolean',styleId:'string?'}],
 ['lead_auto_reply','给选定的一条线索自动匹配话术、生成并发送一次回复',{leadId:'string',profileId:'string',category:'string?',confirm:'boolean',styleId:'string?'}],
 ['lead_update','更新线索跟进状态',{leadId:'string',status:'string'}],
 ['customer_followup','保存客户跟进状态、备注或意向评分，同一次请求只写一条',{customerId:'string',requestId:'string',text:'string?',status:'string?',score:'number?',clearScore:'boolean?'}],
 ['customer_accounts','从本人公开主页读取可搜索的小红书号和抖音号；可按计划补齐或重读单个客户',{customerId:'string?',campaignId:'string?',requestId:'string?'}],
 ['customer_export','按当前计划和筛选导出 Excel，支持主题意向客户表',{campaignId:'string?',category:'string?',intent:'string?',status:'string?',query:'string?',platform:'string?',format:'string?',sortBy:'string?',direction:'string?'}],
 ['lead_export','按原评论时间导出意向用户及分类，支持指定筛选范围',{campaignId:'string?',category:'string?',intent:'string?',status:'string?',query:'string?',platform:'string?'}],
 ['reply_preview','对输入的样例评论试写并返回所用类别',{comment:'string',scene:'string',category:'string?',profileId:'string?',post:'string?',styleId:'string?'}],
 ['phrase_save','将一组留言和回复保存为本账号的语气范例',{profileId:'string',category:'string',scene:'string',comment:'string',text:'string',noteId:'string?',commentId:'string?'}],
 ['phrase_remove','删除本账号的一条自存范例',{profileId:'string',sampleId:'string'}],
 ['app_state','读取账号、页面、草稿和任务状态',{}],
 ['profile_create','创建独立浏览器会话；web 平台需指定 homeUrl',{name:'string',platform:'string',temporary:'boolean?',homeUrl:'string?'}],
 ['profile_select','选择平台账号或显示账号浏览器',{profileId:'string',contextOnly:'boolean?'}],
 ['profile_close','关闭浏览器；持久账号可重新打开，临时账号清除',{profileId:'string'}],
 ['browse_open','在账号浏览器打开本平台 HTTPS 链接',{profileId:'string',url:'string'}],
 ['browse_link','立即显示原帖或作者主页，可在原帖中定位评论',{profileId:'string',url:'string',postId:'string?',commentId:'string?'}],
 ['browse_search','在平台网页搜索关键词',{profileId:'string',query:'string'}],
 ['browse_read','读取当前已加载网页',{profileId:'string'}],
 ['browse_capture','保存当前内置浏览器截图到本机证据目录',{profileId:'string'}],
 ['browse_export','重新读取真实网页并导出评论表格，含来源网址和采集时间',{profileId:'string'}],
 ['comments_read','读取当前已加载评论，按需展开一层回复',{profileId:'string',expand:'boolean?'}],
 ['browse_scroll','顺序向下浏览 1–5 步；遇登录或验证停止',{profileId:'string',steps:'number?'}],
 ['ai_draft','根据当前作品、原评论和话术生成回复草稿',{profileId:'string',commentId:'string',instruction:'string?',category:'string?',styleId:'string?'}],
 ['ai_check','重新读取外部密钥并测试真实模型连接',{}],
 ['ai_configure','保存模型名称到本机配置；密钥仍留在外部文件',{model:'string'}],
 ['ai_browse','AI 驱动串行浏览；allowReply 为 true 时允许 AI 生成并发送最多一条评论回复',{profileId:'string',task:'string',maxSteps:'number?',requestId:'string?',allowReply:'boolean?'}],
 ['ai_cancel','请求停止当前 AI 浏览任务的后续步骤',{}],
 ['reply_prepare','绑定账号、页面、目标评论和文案，准备单条回复',{profileId:'string',commentId:'string',text:'string',styleId:'string?'}],
 ['reply_send','明确确认后发送一次；未知状态不得重复发送',{draftId:'string',confirm:'boolean'}],
 ['reply_verify','只读回查发送结果，不重发',{draftId:'string'}]
].map(([name,description,fields])=>({name,description,inputSchema:{type:'object',properties:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,{type:v.replace('?','')}])),required:Object.entries(fields).filter(([,v])=>!v.endsWith('?')).map(([k])=>k),additionalProperties:false}}));

export class RpaService extends EventEmitter{
 constructor(store,browser,config,{keyFiles=[],creatorDriver}={}){super();this.store=store;this.browser=browser;this.config=config;this.keyFiles=keyFiles;this.queue=new ProfileQueue(config.maxQueue,jobs=>{store.data.jobs=jobs;this.changed();});this.collector=new MediaCrawler(browser);this.acquisition=new Acquisition(this);this.creator=new Creator(this,creatorDriver);this.automation=new Automation(this);this.messages=new Messages(this);this.library=new ResourceLibrary(this);
  this.tasks=new WorkspaceTasks(this);
  this.platformLogin=new PlatformLogin(this);
  browser.setManualPublishPolicy?.(profile=>{
   const current=store.data.profiles.find(p=>p.id===profile.id);
   return current?.platform==='douyin'&&!current.temporary&&!current.archived&&store.data.activeProfileId===profile.id&&platformAccess(store.data,'douyin').writeAllowed;
  });
 }
 changed(scope){this.emit('changed',scope);}
 get ai(){return new AiClient(this.config.ai,this.keyFiles,this.credentialProvider);}
 get backgroundReplies(){
  if(!this.browser.replyWorker)return this;
  if(!this.workerService){
   const worker=Object.create(this);
   worker.browser=this.browser.replyWorker();
   worker.snapshot=async(_profile,page)=>page;
   worker.changed=scope=>this.changed(scope);
   this.workerService=worker;
  }
  return this.workerService;
 }
 get automationExecutor(){
  if(!this.browser.replyWorker)return this;
  if(!this.automationWorker){const worker=Object.create(this);worker.browser=this.browser.replyWorker();worker.workerService=worker;worker.collector=new MediaCrawler(worker.browser);worker.acquisition=new Acquisition(worker);worker.snapshot=async(_p,page)=>page;worker.changed=scope=>this.changed(scope);this.automationWorker=worker;}
  return this.automationWorker;
 }
 get replyLimits(){return replyLimitsFor(this.store);}
 state(){const data=this.store.data;return {...data,autoReplyRules:rulesFor(this.store).list(),replyLimits:this.replyLimits.publicState(),platformAccess:{xhs:platformAccess(data,'xhs'),douyin:platformAccess(data,'douyin')},people:peopleWithVerifiedAccounts(data.people,data.acquisition?.customerAccounts),platformLoginRequests:this.platformLogin.rows(),platformLoginChecks:this.platformLogin.status(),browserProfileId:this.browser.active||null,browserTabs:this.browser.tabState?.()||[],profiles:data.profiles.map(p=>({...p,displayName:p.nickname||(p.platform==='web'?p.name:'待同步昵称')})),acquisition:this.acquisition.publicState(),replyCatalog:replyCategories,replySamples:data.replySamples||[],webResearch:this.web?.state()||{jobs:[]},collector:this.collector.status(),keyManagementUrl:this.config.keyManagementUrl,ai:{...this.ai.status(),lastCheck:this.aiLastCheck},version:pkg.version};}
 profile(pid){const p=this.store.data.profiles.find(x=>x.id===pid);ensure(p,'profile_missing','账号不存在或临时账号已关闭。');return p;}
 draft(did){const d=this.store.data.drafts.find(x=>x.id===did);ensure(d,'draft_missing','回复草稿不存在。');return d;}
 async pausePlatform(platform,reason,options){
  const pause=pausePlatform(this.store.data,platform,reason,options);
  const task=this.automation?.data.tasks.find(t=>t.id===this.automation?.active?.id);
  if(task&&this.profile(task.profileId).platform===platform&&(!platformAccess(this.store.data,platform).readAllowed||task.send))this.automation.cancel(task.id);
  await this.store.save();this.changed();return pause;
 }
 async observeRestriction(platform,code,profileId,sourceURL){
  const reason=restrictionReason(code);
  const profile=this.store.data.profiles.find(p=>p.id===profileId&&p.platform===platform);
  if(code==='login_required'){this.platformLogin.request(profile,'logged_out');return;}
  if(!reason||!platformAccess(this.store.data,platform).readAllowed)return;
  const account=code==='verification_required'&&profile&&!profile.temporary&&!profile.archived?profile:null;
  await this.pausePlatform(platform,reason,{profileId:account?.id,sourceURL});
  if(account)this.platformLogin.request(account,'verification');
 }
 async resumePlatform(profile,confirm){
  ensure(confirm===true,'verification_confirmation','请先在平台完成安全验证。');
  const {data}=this.store,{platform,publicId,publicHandle}=profile;
  const before=data.platformPauses?.[platform],restriction=platformReadRestriction(data,platform);
  ensure(restriction?.reason===restrictionReason('verification_required'),'verification_pause_required','当前暂停原因需要在平台处理，无法从此处恢复。');
  const accounts=data.profiles.filter(p=>p.platform===platform&&!p.archived&&!p.temporary);
  const account=restriction.profileId||(accounts.length===1?accounts[0].id:null);
  ensure(!profile.temporary&&!profile.archived&&account===profile.id,'verification_profile','请使用触发验证的原工作账号。');
  if(restriction.sourceURL)return this.platformLogin.resume(profile);
  // Older pause records have no triggering page. Keep their explicit,
  // visible same-account confirmation path.
  ensure(publicId||publicHandle,'profile_identity','该工作账号缺少已保存的本人身份，无法核验。');
  ensure(this.browser.readVerificationProfile,'browser_unavailable','请在桌面内置浏览器打开本人主页。');
  const observed=await this.browser.readVerificationProfile(profile);
  const access=await this.restoreVerifiedProfile(profile,observed,before,restriction,{publicId,publicHandle});
  this.platformLogin.searchReady(profile,{verificationCleared:true});
  return access;
 }
 async restoreVerifiedProfile(profile,observed,before,restriction,{publicId,publicHandle}){
  const {data}=this.store,{platform}=profile;
  ensure(publicId?observed.publicId===publicId:publicHandle&&observed.publicHandle===publicHandle,'profile_changed','当前本人主页与已保存的工作账号不一致。');
  ensure(data.platformPauses?.[platform]===before&&platformReadRestriction(data,platform)===restriction&&
   data.profiles.includes(profile)&&!profile.archived&&!profile.temporary&&profile.publicId===publicId&&profile.publicHandle===publicHandle,
   'verification_changed','账号或暂停状态已变化，请重新核验。');
  if(before===restriction)delete data.platformPauses[platform];
  else{const {readRestriction,...previousWriteNotice}=before;data.platformPauses[platform]=previousWriteNotice;}
  const after=data.platformPauses[platform];
  try{await this.store.save();}
  catch(error){if(data.platformPauses[platform]===after)data.platformPauses[platform]=before;throw error;}
  this.changed();
  return platformAccess(data,platform);
 }
 async observeWriteNotice(platform,notice){
  if(platform==='xhs'&&notice&&!this.store.data.platformPauses?.xhs)await this.pausePlatform(platform,notice,{scope:'write'});
 }
 async snapshot(p,s,{deferSave=false}={}){
  const platform=platformForProfile(p,s.url);
  if(s.gate)await this.observeRestriction(platform,s.gate,p.id,s.url);
  if(s.writeNotice)await this.observeWriteNotice(platform,s.writeNotice);
  this.store.data.snapshots[p.id]=s;
  // Search persists a normal snapshot together with the verified posts from that same page.
  if(!deferSave||s.gate||s.writeNotice){await this.store.save();this.changed();}
  return s;
 }
 async replySnapshot(p){const s=await this.browser.read(p);if(s.gate)await this.observeRestriction(p.platform,s.gate,p.id,s.url);this.clearGate(s);if(!s.accountId&&p.platform==='douyin')s.accountId=await this.browser.resolveAccount(p);return this.snapshot(p,s);}
 target(s,cid){const rows=s.comments.filter(c=>c.id===cid);ensure(rows.length===1,'comment_ambiguous','目标评论缺失或不唯一，请重新读取。');return rows[0];}
 clearGate(s){if(s.gate)throw Object.assign(new RpaError('platform_gate',`平台限制：${s.gate_text||s.gate}。请在内置浏览器处理。`),{gate:s.gate});}
 validateCall(name,args){
  const def=toolDefinitions.find(t=>t.name===name);ensure(def,'unknown_tool','不存在的工具。');
  ensure(args&&typeof args==='object'&&!Array.isArray(args),'invalid_arguments','参数应为 JSON 对象。');
  for(const k of def.inputSchema.required)ensure(args[k]!==undefined,'invalid_arguments',`缺少参数 ${k}`);
  for(const [k,v] of Object.entries(args))ensure(def.inputSchema.properties[k]&&typeof v===def.inputSchema.properties[k].type,'invalid_arguments',`参数 ${k} 的类型无效。`);
  if(name==='campaign_search'&&args.customerTarget!==undefined){
   ensure(Number.isSafeInteger(args.customerTarget)&&args.customerTarget>0,'invalid_arguments','意向客户目标必须为正整数。');
   ensure(!args.authorSourcePostId&&!args.sourcePostId,'invalid_arguments','意向客户目标适用于主题关键词搜索。');
  }
 }
 async call(name,args={},{signal}={}){
  signal?.throwIfAborted();
  this.validateCall(name,args);
  const goalSearch=name==='campaign_search'&&args.customerTarget!==undefined;
  if(goalSearch)ensure(signal,'invalid_arguments','持续搜索必须通过工作台异步任务提交。');
  if(this.queue.authorize&&name!=='app_state'&&name!=='automation_cancel'&&name!=='collection_cancel'&&name!=='ai_cancel')await this.queue.authorize();
  signal?.throwIfAborted();
  if(name==='app_state')return this.state();
  if(name==='platform_login_open')return this.platformLogin.open(this.profile(args.profileId),args.activate!==false);
  if(name==='platform_login_check'){
   const profile=this.profile(args.profileId);
   return args.tabId?this.platformLogin.observe(profile,args.tabId):this.platformLogin.start(profile);
  }
  if(name==='platform_pause')return this.pausePlatform(args.platform,args.reason);
  if(name==='reply_limits_save'){const settings=await this.replyLimits.configure(this.profile(args.profileId),args.minIntervalMinutes,args.dailyMax);this.changed();return settings;}
  if(autoReplyTools.some(t=>t[0]===name)){
   const p=this.profile(args.profileId),rules=rulesFor(this.store);
   if(name==='auto_reply_preview')return rules.preview(p,args.text);
   const result=name==='auto_reply_rule_save'?await rules.save(p,args):await rules.remove(p,args.ruleId);
   this.changed();return name==='auto_reply_rule_save'?result:{removed:true};
  }
  checkPlatformTool(this.store.data,name,args);
  if(automationTools.some(t=>t[0]===name))return this.automation.execute(name,args);
  if(name==='message_settings'||name==='message_read')return this.messages.execute(name,args);
  if(name==='acquisition_categorize')return this.acquisition.categories.run(signal);
  if(name.startsWith('web_')){ensure(this.web,'web_unavailable','网页采集组件尚未就绪。');return this.web.execute(name,args,{signal});}
  if((goalSearch||['campaign_search','campaign_collect_comments','post_collect_current'].includes(name)&&args.background)&&this.automationExecutor!==this)return this.automationExecutor.call(name,{...args,background:false},{signal});
  if(name==='collection_cancel'){
   const worker=this.automationWorker?.acquisition;
   return worker?.running&&(!args.jobId||worker.running.job.id===args.jobId)?worker.cancel(args.jobId):this.acquisition.cancel(args.jobId);
  }
  if(name==='ai_cancel'){const running=this.runningTask;if(running)running.controller.abort();return {requested:!!running,runId:running?.id};}
  const pid=args.profileId||(args.draftId?this.draft(args.draftId).profileId:'create');
  if(name!=='profile_update')ensure(!this.store.data.profiles.find(p=>p.id===pid)?.archived,'account_archived','请先在账号管理中恢复此账号。');
  const dispatch=async()=>{
   signal?.throwIfAborted();
   const temporary=this.store.data.profiles.find(p=>p.id===pid)?.temporary||args.temporary;
   const replyOperation=['reply_prepare','reply_send','reply_verify','post_reply_send','lead_send','lead_auto_reply','creator_reply','creator_cycle','ai_browse'].includes(name);
   const replyContext=draft=>{
    if(draft)return {draftId:draft.id,postURL:draft.url||'',commentId:draft.commentId||'',targetUserId:draft.targetAuthorId||'',replyAt:draft.sentAt||draft.createdAt||now()};
    if(name==='reply_prepare'){
     const comment=this.store.data.snapshots[pid]?.comments?.find(c=>c.id===args.commentId);
     return {commentId:args.commentId||'',postURL:this.store.data.snapshots[pid]?.url||'',targetUserId:comment?.author_id||comment?.authorId||'',replyAt:now()};
    }
    if(name==='post_reply_send'){
     const post=this.store.data.acquisition.posts.find(row=>row.id===args.postId);
     const comment=post?.comments?.find(row=>row.id===args.commentId);
     return {commentId:args.commentId||'',postURL:post?.url||'',targetUserId:comment?.author_id||'',replyAt:now()};
    }
    if(name==='lead_send'||name==='lead_auto_reply'){
     const lead=this.store.data.acquisition.leads.find(row=>row.id===args.leadId);
     const post=this.store.data.acquisition.posts.find(row=>row.id===lead?.postId);
     return {commentId:lead?.commentId||'',postURL:lead?.sourceURL||post?.url||'',targetUserId:lead?.authorId||'',replyAt:now()};
    }
    return {};
   };
   try{
    const value=await this.execute(name,args,{signal});
    const gated=!!value?.gate||value?.status==='blocked';
    const uncertain=['unknown','failed','stale','cancelled','limited','partial','empty','skipped'].includes(value?.status);
    const valueReplySteps=(value?.steps||[]).filter(step=>step.action==='reply_comment');
    const valueDraftId=name==='creator_reply'?value?.draftId:name==='ai_browse'?valueReplySteps[valueReplySteps.length-1]?.args?.draftId:
     ['reply_prepare','reply_send','reply_verify','post_reply_send','lead_send','lead_auto_reply'].includes(name)?value?.id||args.draftId:args.draftId;
    const returnedDraft=value?.url&&['reply_prepare','reply_send','reply_verify','post_reply_send','lead_send','lead_auto_reply'].includes(name)?value:null;
    const draft=replyOperation?(returnedDraft||this.store.data.drafts.find(d=>d.id===valueDraftId)||
     (name==='creator_cycle'&&value?.responses?this.store.data.drafts.filter(d=>d.profileId===pid&&d.creatorNoteId).sort((a,b)=>(b.sentAt||'').localeCompare(a.sentAt||''))[0]:null)):null;
    const metadata={tool:name,profileId:pid,...(args?.postId?{postId:args.postId,postURL:this.store.data.acquisition.posts.find(p=>p.id===args.postId)?.url}:{}),status:gated?'blocked':uncertain?value.status:'success',...(replyOperation?replyContext(draft):{})};
    if(name==='browse_link'&&args.commentId)Object.assign(metadata,{category:'comments',commentId:args.commentId});
    if(!temporary)await this.store.log(gated||uncertain?'warning':'success',gated?(value.message||value.error||`平台限制：${value.gate}，操作已停止`):uncertain?(value.message||value.error||'已停止或达到操作上限'):`${name} 已完成`,metadata);
    this.changed();return value;
   }
   catch(e){
    const platform=platformForProfile(this.store.data.profiles.find(profile=>profile.id===pid),this.store.data.snapshots[pid]?.url);
    if(platform)await this.observeRestriction(platform,e.gate||e.code,pid,e.verificationURL||args.url||
     (args.postId&&this.store.data.acquisition.posts.find(p=>p.id===args.postId)?.url));
    const run=name==='ai_browse'?this.store.data.runs.find(row=>row.profileId===pid&&row.requestId===args.requestId):null;
    const runSteps=(run?.steps||[]).filter(step=>step.action==='reply_comment');
    const runDraftId=runSteps[runSteps.length-1]?.args?.draftId;
    const draft=replyOperation?(this.store.data.drafts.find(d=>d.id===args.draftId||d.id===runDraftId||d.id===args.draftId&&d.profileId===pid)||
     (name==='creator_reply'?this.store.data.drafts.filter(d=>d.profileId===pid&&d.commentId===args.commentId&&(!d.creatorNoteId||d.creatorNoteId===args.noteId)).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''))[0]:null)||
     (name==='post_reply_send'?this.store.data.drafts.findLast(d=>d.profileId===pid&&d.acquisitionPostId===args.postId&&
      (d.acquisitionCommentId||d.commentId)===args.commentId):null)||
     (name==='lead_send'||name==='lead_auto_reply'?this.store.data.drafts.find(d=>d.profileId===pid&&d.leadId===args.leadId):null)||
     (name==='creator_cycle'?this.store.data.drafts.filter(d=>d.profileId===pid&&d.creatorNoteId).sort((a,b)=>(b.sentAt||'').localeCompare(a.sentAt||''))[0]:null)):null;
    if(!temporary)await this.store.log('error',e.message,{tool:name,profileId:pid,status:'error',code:e.code||'internal',...(replyOperation?replyContext(draft):{})});
    this.changed();throw e;
   }
  };
  const readOnlyNavigation=name==='browse_link'||name==='creator_editor_open'||name==='browser_tab_select'||name==='browser_tab_close'||name==='browser_tab_new';
  if(name==='customer_export'||name==='lead_export'||goalSearch&&this.browser.background===true||
   readOnlyNavigation&&this.queue.items.every(entry=>entry.background))return dispatch();
  return this.queue.run(pid,name,dispatch,this.browser.background===true||name.startsWith('message_')||name.startsWith('social_'),signal);
 }
 async execute(name,a,{signal}={}){
  checkPlatformTool(this.store.data,name,a);
  if(name==='creator_editor_open')return openCreatorEditor(this,a.profileId);
  if(name.startsWith('resource_'))return this.library.execute(name,a);
  if(name==='browse_link'){
   const p=this.profile(a.profileId);const post=a.postId?this.acquisition.post(a.postId):null;
   if(a.commentId)ensure(post&&post.platform===p.platform&&post.url===a.url&&post.comments?.some(c=>c.id===a.commentId),'comment_missing','原帖或评论已变化。');
   const whenReady=!platformAccess(this.store.data,p.platform).readAllowed?undefined:a.commentId?async(browser,current)=>{
    const ctx=Object.create(this);ctx.browser=browser;ctx.snapshot=async(profile,page)=>{if(current())return this.snapshot(profile,page);};
    const result=await locateComment(ctx,a,{opened:true,current});return result.message;
   }:observeAuthorLink(this,p,a.url);
   const result=await this.browser.beginLink(p,a.url,{whenReady,notice:a.commentId?'正在定位评论…':''});
   this.store.data.activeProfileId=p.id;
   this.store.data.snapshots[p.id]={url:result.url,comments:[],title:'',text:''};
   this.changed();return {...result,tabs:this.browser.tabState?.()};
  }
  if(messageTools.some(t=>t[0]===name))return this.messages.execute(name,a);
  if(peopleTools.some(t=>t[0]===name))return executePeople(this,name,a);
  if(socialActionTools.some(t=>t[0]===name))return executeSocialAction(this,name,a);
  if(name==='post_reply_draft')return draftPostReply(this.acquisition,a);
  if(name==='post_reply_send')return sendPostReply(this.acquisition,a);
  if(name==='profile_sync')return syncProfile(this,this.profile(a.profileId));
  if(name==='browse_locate_comment')return locateComment(this,a);
  if(name==='operations_sync')return syncAccount(this,this.profile(a.profileId));
  if(workbenchTools.some(t=>t[0]===name))return executeWorkbench(this,name,a);
  if(name.startsWith('creator_'))return this.creator.execute(name,a);
  if(/^(campaign_|post_collect|lead_|customer_)/.test(name)||name==='post_analyze')return this.acquisition.execute(name,signal?{...a,signal}:a);
  if(name==='reply_preview'){
   ensure(a.comment.length<=2000&&(!a.post||a.post.length<=1200),'reply_comment','原评论最多 2000 字，作品背景最多 1200 字。');
   return this.composeReply(a.profileId?this.profile(a.profileId):null,a);
  }
  if(name==='phrase_save'||name==='phrase_remove')return this.editSample(name,a);
  if(name==='ai_configure'){
   ensure(/^[a-zA-Z0-9_.:/-]{1,100}$/.test(a.model),'invalid_model','请输入接口支持的模型名称。');
   const file=path.join(this.store.dir,'config.json');let local={};try{local=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw new RpaError('config_invalid','本机配置文件无法读取，请检查 JSON 格式。');}
   local.ai={...local.ai,model:a.model};await fs.writeFile(file+'.tmp',JSON.stringify(local,null,2),{mode:0o600});await fs.rename(file+'.tmp',file);this.config.ai.model=a.model;this.aiLastCheck=null;this.acquisition.categories.schedule();this.changed();return this.ai.status();
  }
  if(name==='ai_check'){this.aiLastCheck=await this.ai.check();this.changed();return this.aiLastCheck;}
  if(name==='profile_create'){
   ensure(['xhs','douyin','web'].includes(a.platform),'invalid_platform','请选择小红书、抖音或普通网站。');ensure(a.name.trim()&&a.name.length<=30,'invalid_name','账号名称应为 1–30 个字符。');
   ensure(this.store.data.profiles.length<20,'profile_limit','首版最多保留 20 个账号。');
   const p={id:id(),name:a.name.trim(),platform:a.platform,temporary:!!a.temporary,createdAt:now(),...(a.platform==='web'?{homeUrl:publicWebsite(a.homeUrl).href}:{})};this.store.data.profiles.push(p);this.store.data.activeProfileId=p.id;await this.store.save();await this.browser.select(p);this.changed();return p;
  }
  const p=this.profile(a.profileId||(a.draftId&&this.draft(a.draftId).profileId));
  if(name==='profile_select'){ensure(!p.archived,'profile_archived','请先在账号管理恢复该账号。');if(a.contextOnly||!platformAccess(this.store.data,p.platform).readAllowed){this.store.data.activeProfileId=p.id;await this.store.save();this.changed();return p;}await this.browser.select(p);this.store.data.activeProfileId=p.id;const tab=this.browser.tabState?.().find(t=>t.profileId===p.id&&t.active);const url=tab?(tab.url==='about:blank'?'':tab.url):(await this.browser.read(p)).url;if(!url)await this.snapshot(p,await this.browser.open(p,this.store.data.snapshots[p.id]?.url||p.homeUrl||platformHome(p.platform)));await this.store.save();this.changed();return p;}
  if(name==='profile_close'){
   await this.browser.close(p);
   if(p.temporary){delete this.store.data.snapshots[p.id];this.store.data.drafts=this.store.data.drafts.filter(d=>d.profileId!==p.id);this.store.data.runs=this.store.data.runs.filter(r=>r.profileId!==p.id);this.store.data.logs=this.store.data.logs.filter(l=>l.profileId!==p.id);this.store.data.profiles=this.store.data.profiles.filter(x=>x.id!==p.id);}
   if(this.store.data.activeProfileId===p.id)this.store.data.activeProfileId=null;await this.store.save();this.changed();return {closed:true,retained:!p.temporary};
  }
  if(name==='browse_open'){
   this.store.data.activeProfileId=p.id;
   if(!platformAccess(this.store.data,platformForProfile(p,a.url)).readAllowed){
    const {url}=await this.browser.open(p,a.url,{navigationOnly:true});return this.snapshot(p,{url,comments:[]});
   }
   return this.snapshot(p,await this.browser.open(p,a.url));
  }
  if(name==='browse_search'){
   ensure(p.platform!=='web','search_unavailable','请在网站的搜索框输入关键词。');
   const query=a.query.trim();
   ensure(query&&query.length<=100,'invalid_query','搜索词应为 1–100 字。');
   if(this.browser.verifySearchSession&&this.browser.searchPlatformPage){
    const session=await this.browser.verifySearchSession(p);
    if(session?.status!=='ready'){
     const reason=session?.reason||(session?.status==='verification'?'verification_required':session?.status);
     await this.platformLogin.report(p,session||{status:'unverified'});
     throw new RpaError(restrictionReason(reason)?reason:'search_session',restrictionReason(reason)||({logged_out:'请先登录这个平台',changed:'账号已切换，请重新同步'}[session?.status]||'未能核实当前账号登录状态'));
    }
    await this.browser.select(p);this.store.data.activeProfileId=p.id;
    return this.snapshot(p,await this.browser.searchPlatformPage(p,query));
   }
   this.store.data.activeProfileId=p.id;
   return this.snapshot(p,await this.browser.open(p,searchURL(p.platform,query)));
  }
  if(name==='browse_read')return this.snapshot(p,await this.browser.read(p));
  if(name==='platform_resume')return this.resumePlatform(p,a.confirm);
  if(name==='browse_capture'){ensure(!p.temporary,'temporary_capture','临时会话不保存截图。');const dir=path.join(this.store.dir,'evidence');await fs.mkdir(dir,{recursive:true});const file=path.join(dir,`${p.platform}-${Date.now()}.png`);await fs.writeFile(file,await this.browser.screenshot(p));return {path:file};}
  if(name==='browse_export'){ensure(!p.temporary,'temporary_export','临时会话不保存网页数据，请使用保留登录的账号。');const s=await this.snapshot(p,await this.browser.read(p));const dir=path.join(this.store.dir,'exports');await fs.mkdir(dir,{recursive:true});const file=path.join(dir,`${p.platform}-${Date.now()}.csv`);const rows=[['用户','评论原文','时间','点赞','上级评论','原帖链接','读取时间'],...s.comments.map(c=>[c.author,c.text,c.time,c.likes,c.parent_id,s.url,s.capturedAt])];await fs.writeFile(file,'\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'),{mode:0o600});return {path:file,url:s.url,capturedAt:s.capturedAt,textChars:s.text?.length||0,comments:s.comments?.length||0};}
  if(name==='comments_read')return this.snapshot(p,await this.browser.comments(p,a.expand!==false));
  if(name==='browse_scroll')return this.snapshot(p,await this.browser.scroll(p,a.steps??1,(s)=>this.snapshot(p,s)));
  if(name==='ai_draft')return this.aiDraft(p,a);
  if(name==='ai_browse')return this.aiBrowse(p,a);
  if(name==='reply_prepare'){
   const style=resolveStyle(this.store.data,p,a.styleId);
   const s=await this.replySnapshot(p);this.clearGate(s);const c=this.target(s,a.commentId);
   ensure(a.text.trim()&&a.text.length<=this.config.maxReplyLength,'invalid_text',`回复应为 1–${this.config.maxReplyLength} 个字符。`);
   ensure(s.accountId,'account_unknown','尚未识别登录账号，请在内置浏览器登录后重新读取。');
   ensure(!p.publicId||s.accountId===p.publicId,'account_changed','当前登录身份与保存的平台账号不一致。');
   ensure(c.replySelector,'reply_unavailable','当前评论未显示回复入口。');
   const key=commentKey(p.platform,s.url,c.id);this.noPrevious(p.id,key);
   const targetIdentity=resolveCustomerIdentity({platform:p.platform,commentId:c.id},c);
   const d={id:id(),profileId:p.id,styleId:style.id,styleSnapshot:style,commentId:c.id,url:s.url,key,targetFingerprint:fingerprint(c),
    targetPlatform:p.platform,targetAuthorId:targetIdentity.authorId,targetCommentText:c.text,
    accountId:s.accountId,text:a.text.trim(),beforeIds:s.comments.map(r=>r.id),status:'prepared',createdAt:now(),expiresAt:new Date(Date.now()+this.config.draftTtlMs).toISOString()};
   await this.store.setDraft(d);this.changed();return d;
  }
  if(name==='reply_send')return this.send(p,this.draft(a.draftId),a.confirm);
  if(name==='reply_verify'){
   const d=this.draft(a.draftId);ensure(['unknown','confirmed','sending'].includes(d.status),'not_sent','该草稿尚未发送。');
   const key=commentKey(p.platform,d.url,d.commentId);
   let s;
   if(d.creatorNoteId&&this.backgroundReplies.browser.ownedComments){
    s=await this.backgroundReplies.browser.ownedComments(p,d.creatorNoteId,true);
   }else if(d.leadId||d.acquisitionPostId){
    const browser=this.backgroundReplies.browser,current=await browser.read(p);
    if(!current.url||commentKey(p.platform,current.url,d.commentId)!==key)await browser.open(p,d.url);
    s=await browser.comments(p,true);
   }else s=await this.snapshot(p,await this.browser.comments(p,false));
   this.clearGate(s);ensure(commentKey(p.platform,s.url,d.commentId)===key,'page_changed','请先打开发送时的原作品页面再回查。');
   const result=verifyReply(d,s.comments);if(d.status!=='confirmed'||result.status==='confirmed'){d.status=result.status;d.replyId=result.replyId;d.error=result.reason;}
   const lead=d.leadId&&this.store.data.acquisition.leads.find(row=>row.id===d.leadId&&row.draftId===d.id);
   if(lead){lead.replyStatus=d.status;if(d.status==='confirmed')lead.status='已回复';}
   const note=d.creatorNoteId&&this.store.data.creator.accounts[p.id]?.notes.find(row=>row.id===d.creatorNoteId);
   const comment=note?.inbox?.find(row=>row.id===d.commentId&&row.draftId===d.id);
   if(comment){comment.status=d.status;comment.replyId=d.replyId;comment.message=d.error||'';}
   d.verifiedAt=now();await this.store.setDraft(d);this.changed();return d;
  }
 }
 noPrevious(pid,key,exclude){const platform=this.profile(pid).platform;ensure(!this.store.data.drafts.some(d=>d.profileId===pid&&(d.key===key||commentKey(platform,d.url,d.commentId)===key)&&d.id!==exclude&&['sending','unknown','confirmed'].includes(d.status)),'duplicate_reply','该评论已有已发送或结果待核实的回复，请回查原记录。');}
 async evidence(p,d,label){
  if(p.temporary)return;
  const dir=path.join(this.store.dir,'evidence');await fs.mkdir(dir,{recursive:true});
  const base=path.join(dir,d.id+'-'+label);
  let picture;try{picture=await this.browser.screenshot(p);ensure(picture?.length,'screenshot_empty','未取得页面截图。');}
  catch(e){
   if(!d.creatorNoteId&&!d.leadId&&!d.acquisitionPostId)throw e;
   const page=await this.browser.read(p);this.clearGate(page);
   const accountId=page.accountId||(p.platform==='douyin'&&await this.browser.resolveAccount(p));
   ensure(accountId===d.accountId&&commentKey(p.platform,page.url,d.commentId)===d.key,'reply_evidence','无法在当前账号的原作品记录发送凭证。');
   const target=this.target(page,d.commentId);
   await fs.writeFile(base+'.json',JSON.stringify({at:now(),noteId:d.creatorNoteId,leadId:d.leadId,postId:d.acquisitionPostId,commentId:target.id,targetFingerprint:fingerprint(target),stage:label,replyId:d.replyId||null,status:d.status}),{mode:0o600});return;
  }
  await fs.writeFile(base+'.png',picture);
 }
 async send(p,d,confirmed){
  assertPlatformAvailable(this.store.data,p,'write');
  ensure(confirmed===true,'confirmation_required','发送需要 confirm: true。');ensure(d.status==='prepared','not_sendable','仅待发送草稿可以发送；结果未知时请回查。');this.noPrevious(p.id,commentKey(p.platform,d.url,d.commentId),d.id);
  let sending=false,reservation;
  try{
   ensure(Date.parse(d.expiresAt)>Date.now(),'draft_stale','草稿已过期，请重新准备。');
   let s=await this.replySnapshot(p);this.clearGate(s);
   ensure(s.url===d.url&&s.accountId===d.accountId,'draft_stale','页面或登录账号已改变，请重新准备。');
   this.replyLimits.assertAvailable(p,s.accountId);
   let c=this.target(s,d.commentId);ensure(fingerprint(c)===d.targetFingerprint,'draft_stale','目标评论内容已改变，请重新准备。');
   await this.browser.select(p);await this.browser.focusReply(p,c);const button=await this.browser.fill(p,d.text,c);
   s=await this.replySnapshot(p);this.clearGate(s);c=this.target(s,d.commentId);
   ensure(s.url===d.url&&s.accountId===d.accountId&&fingerprint(c)===d.targetFingerprint,'draft_stale','发送前页面、账号或评论发生变化。');
   await this.browser.prepareSubmit(p,button,c);
   if(d.creatorNoteId)ensure(!s.comments.some(row=>row.author_id===d.accountId&&(row.parent_id===d.commentId||row.thread_id===d.commentId)),'duplicate_reply','该留言已出现作者回复，请刷新评论。');
   await this.evidence(p,d,'before');this.acquisition.running?.controller.signal.throwIfAborted();
   reservation=await this.replyLimits.reserve(p,s.accountId,'comment',d.id);
   d.beforeIds=s.comments.map(r=>r.id);d.status='sending';d.sentAt=new Date(reservation.at).toISOString();await this.store.setDraft(d);this.acquisition.running?.controller.signal.throwIfAborted();
   const authorizeDispatch=()=>{
    try{
     this.acquisition.running?.controller.signal.throwIfAborted();assertPlatformAvailable(this.store.data,p,'write');
     ensure(!declinesReplies(c.text),'reply_opt_out','对方已要求停止回复。');
     if(d.requireOwnPost){
      const post=this.acquisition.post(d.acquisitionPostId);
      ensure(verifiedOwnPost(this.store.data,p,post)&&d.accountId===(p.publicId||p.replyOwnerId),'reply_own_required','无法核实本人作品和回复账号，已保留建议。');
     }
     if(d.requireOwnPost||d.ruleId||d.ruleVersion)ensure(rulesFor(this.store).current(p.id,d.ruleId,d.text,d.ruleKeyword,d.ruleVersion),'auto_reply_rule_changed','回复规则已更新，已停止自动发送。');
    }catch(error){sending=false;throw error;}
   };
   authorizeDispatch();
   sending=true;this.changed();
   const after=await this.snapshot(p,await this.browser.submit(p,button,c,authorizeDispatch));
   const outcome=after.url===d.url?verifyReply(d,after.comments):{status:'unknown',reason:'发送后页面变化，请在原作品中核实。'};
   d.status=outcome.status;d.replyId=outcome.replyId;d.error=outcome.reason;
   await this.evidence(p,d,'after').catch(()=>{});
  }catch(e){
   if(!sending&&e.code==='reply_rate_limited')throw e;
   d.status=sending?'unknown':(['draft_stale','auto_reply_rule_changed'].includes(e.code)?'stale':'failed');d.error=sending?'发送动作已开始，但结果未核实。请勿重复发送。 '+e.message:e.message;
   if(reservation&&!sending){await this.store.setDraft(d);await this.replyLimits.release(reservation);}
   if(!sending&&e.code==='auto_reply_rule_changed'){this.changed();throw e;}
  }
  await this.store.setDraft(d);this.changed();return d;
 }
 async composeReply(p,input){
  if(declinesReplies(input.comment))return {status:'skipped',text:'',message:'对方已要求停止回复。'};
  const rules=rulesFor(this.store),ruleVersion=rules.version(p?.id);
  const row=await rules.match(p,input.comment);
  if(row){const style=resolveStyle(this.store.data,p,input.styleId);return {status:'draft',text:row.text,source:'rule',ruleId:row.id,keyword:row.keyword,ruleVersion:row.ruleVersion,styleId:style.id,styleSnapshot:style,category:style.category,sampleCount:0};}
  const ai=this.ai;
  const configured=ai.status();
  ensure(configured.configured,'ai_not_configured',configured.message||'AI 尚未配置。');
  const samples=p?(this.store.data.replySamples||[]).filter(x=>x.profileId===p.id):[];
  const style=resolveStyle(this.store.data,p,input.styleId);
  const extra=await this.knowledgeProvider?.({profileId:p?.id,comment:input.comment,post:input.post})||'';
  const result=await generateReply(ai,{...input,category:input.category||style.category,instruction:[style.instruction,input.instruction].filter(Boolean).join('\n').slice(0,2000),knowledge:[replyKnowledge(this.store.data.resources,p?.id,input),this.store.data.automation?.knowledge,this.config.knowledge,extra].filter(Boolean).join('\n').slice(0,24000),samples});
  return {...result,ruleVersion,styleId:style.id,styleSnapshot:style};
 }
 async editSample(name,a){
  const p=this.profile(a.profileId);
  ensure(!p.temporary&&p.platform!=='web','account_required','请选择保留登录的小红书或抖音账号来保存范例。');
  const rows=this.store.data.replySamples||[];
  const persist=async next=>{
   this.store.data.replySamples=next;
   try{await this.store.save();}catch(error){if(this.store.data.replySamples===next)this.store.data.replySamples=rows;throw error;}
  };
  if(name==='phrase_remove'){
   const index=rows.findIndex(row=>row.id===a.sampleId&&row.profileId===p.id);
   ensure(index>=0,'sample_missing','这个账号下没有该条范例。');
   await persist(rows.filter((_,i)=>i!==index));return {removed:true};
  }
  const category=validateCategory(a.category),scene=validateScene(a.scene);
  const comment=a.comment.trim(),text=a.text.trim();
  ensure(comment&&comment.length<=300&&text&&text.length<=70,'sample_text','范例原评论限 1 至 300 字，回复限 1 至 70 字。');
  let source='manual';
  if(a.noteId||a.commentId){
   const note=this.store.data.creator?.accounts?.[p.id]?.notes?.find(n=>n.id===a.noteId&&n.listed!==false);
   const from=note?.inbox?.find(x=>x.id===a.commentId&&x.authorReply);
   ensure(from&&scene==='own','sample_source','在当前账号的本人笔记下重新选择一条作者回复。');
   source=from.authorReply===text&&from.text===comment?'history':'edited_history';
  }
  let sample=rows.find(x=>x.profileId===p.id&&x.category===category&&x.scene===scene&&x.comment===comment&&x.text===text);
  if(!sample){
   ensure(rows.filter(x=>x.profileId===p.id).length<300,'sample_limit','本账号已有 300 条范例，请先删除不再使用的范例。');
   sample={id:id(),profileId:p.id,category,scene,comment,text,source,createdAt:now()};await persist([sample,...rows]);
  }
  return sample;
 }
 async aiDraft(p,a){
  ensure(rulesFor(this.store).hasEnabled(p)||this.ai.status().configured,'ai_not_configured',this.ai.status().message||'AI 尚未配置。');
  ensure(!a.instruction||a.instruction.length<=2000,'invalid_instruction','补充要求不能超过 2000 字。');
  const s=await this.snapshot(p,await this.browser.read(p));this.clearGate(s);const c=this.target(s,a.commentId);
  const parent=s.comments.find(row=>row.id===(c.parent_id||c.thread_id));
  const draft=await this.composeReply(p,{comment:c.text,parent:parent?.text||'',post:a.post||s.title||s.text||'',
   instruction:a.instruction,category:a.category,styleId:a.styleId,scene:a.scene||'other',recent:a.recent});
  if(draft.status==='skipped'&&a.scene!=='own')throw new RpaError('reply_skipped',draft.message);
  return {...draft,sourceURL:s.url,commentId:c.id,targetFingerprint:fingerprint(c)};
 }
 async aiBrowse(p,a){
  if(a.requestId){ensure(/^[a-zA-Z0-9_-]{1,80}$/.test(a.requestId),'invalid_request_id','任务请求标识无效。');const previous=this.store.data.runs.find(r=>r.requestId===a.requestId&&r.profileId===p.id);if(previous){ensure(previous.task===a.task&&!!previous.allowReply===!!a.allowReply,'request_conflict','相同请求标识不能提交不同任务或发送权限。');return previous;}}
  ensure(this.ai.status().configured,'ai_not_configured',this.ai.status().message||'AI 尚未配置。');
  ensure(!a.allowReply||p.platform!=='web','ai_reply_forbidden','普通网站不提供评论发送工具。');
  const run={id:id(),profileId:p.id,requestId:a.requestId,task:a.task,allowReply:!!a.allowReply,status:'running',startedAt:now(),steps:[],pages:[],summary:''};this.store.data.runs.push(run);this.store.data.runs=this.store.data.runs.slice(-30);const controller=new AbortController();this.runningTask={id:run.id,controller};
  const update=async()=>{await this.store.save();this.changed();};await update();
  const timer=setTimeout(()=>controller.abort(),180000);
  try{
   await this.browser.select(p);this.store.data.activeProfileId=p.id;
   await runBrowserTask({client:this.ai,profile:p,task:a.task,maxSteps:a.maxSteps??5,allowReply:!!a.allowReply,knowledge:this.config.knowledge,run,signal:controller.signal,update,read:()=>this.execute('browse_read',{profileId:p.id}),reply:async(args,observed,url)=>{
    ensure(!controller.signal.aborted,'ai_cancelled','已停止 AI 任务。');const latest=await this.browser.read(p);this.clearGate(latest);const target=this.target(latest,args.commentId);ensure(latest.url===url&&target.text===observed.text&&target.author===observed.author,'draft_stale','AI 生成回复期间原页面或目标评论已改变。');
    let text=args.text;
    if(!a.task.includes(text)){
     const parent=latest.comments.find(c=>c.id===(target.parent_id||target.thread_id));
     const generated=await this.composeReply(p,{comment:target.text,parent:parent?.text||'',post:latest.title||latest.text||'',
      instruction:a.task,scene:'other',signal:controller.signal});
     ensure(generated.status!=='skipped','reply_skipped',generated.message);
     text=generated.text;
    }
    ensure(!controller.signal.aborted,'ai_cancelled','已停止 AI 任务。');
    const draft=await this.execute('reply_prepare',{profileId:p.id,commentId:args.commentId,text});
    ensure(draft.targetFingerprint===fingerprint(target)&&draft.key===commentKey(p.platform,latest.url,target.id)&&
     (!latest.accountId||draft.accountId===latest.accountId),'draft_stale','生成期间账号、页面或目标评论发生了变化。');
    ensure(!controller.signal.aborted,'ai_cancelled','已停止 AI 任务。');return this.execute('reply_send',{draftId:draft.id,confirm:true});
   },act:(name,args)=>{
    if(controller.signal.aborted)throw new RpaError('ai_cancelled','已停止 AI 任务。');
    const operation={open_page:'browse_open',open_link:'browse_open',search:'browse_search',read_page:'browse_read',read_comments:'comments_read',scroll:'browse_scroll'}[name];return this.execute(operation,{profileId:p.id,...args});
   }});
  }catch(e){run.status=e.code==='ai_cancelled'?'cancelled':'failed';run.error=e.message;}finally{clearTimeout(timer);this.runningTask=null;run.finishedAt=now();await update();}
  return run;
 }
}
