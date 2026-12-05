const {createApp,ref,reactive,computed,watch,nextTick,onMounted,onBeforeUnmount}=Vue;
const iconPaths={dashboard:'M3 12a9 9 0 0 1 18 0v6H3z M12 14l5-6 M7 10l1 1 M12 6v2',library:'M3 4h4v16H3z M10 4h4v16h-4z M16 6l3-1 4 14-3 1z',back:'M20 12H4 M10 6l-6 6 6 6',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',browser:'M3 3h18v18H3z M3 8h18 M7 5h.1 M10 5h.1',panel:'M3 3h18v18H3z M9 3v18',plus:'M12 5v14 M5 12h14',close:'M6 6l12 12 M18 6 6 18',history:'M3 12a9 9 0 1 0 3-7 M3 3v6h6 M12 7v5l3 2',users:'M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M17 4a4 4 0 0 1 0 8 M22 21v-3a4 4 0 0 0-3-4',music:'M9 18V5l12-2v12 M9 8l12-2 M9 18a3 3 0 1 1-3-3h3 M21 15a3 3 0 1 1-3-3h3',notebook:'M5 3h15v18H5z M3 6h4 M3 12h4 M3 18h4 M10 8h6 M10 12h6',info:'M12 11v6 M12 7h.1 M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20',alert:'M12 3 2 21h20z M12 9v5 M12 17h.1',power:'M12 2v10 M5 5a9 9 0 1 0 14 0',link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2','arrow-right':'M4 12h16 M14 6l6 6-6 6','arrow-down':'M12 4v16 M6 14l6 6 6-6',search:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6',scan:'M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M7 12h10',message:'M3 3h18v14H8l-5 4z',shield:'M12 2 3 6v6c0 6 9 10 9 10s9-4 9-10V6z M8 12l3 3 5-6',monitor:'M2 3h20v14H2z M12 17v4 M7 21h10',chevron:'M9 5l7 7-7 7',refresh:'M20 7A9 9 0 1 0 21 14 M20 2v6h-6',person:'M12 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M4 22v-4a8 8 0 0 1 16 0v4',heart:'M20 4c-3-2-6 0-8 2C10 4 7 2 4 4c-7 5 8 16 8 16S27 9 20 4',sparkles:'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z',send:'M22 2 9 15 M22 2l-7 20-6-7-7-6z'};
const app=createApp({setup(){
 const auth=reactive({ready:false,required:true,setup:false,user:null});
 const taskRequests=import('./task-requests.js');
 const taskConnections=reactive(new Map()),taskActivity=reactive(new Map()),taskNotice=ref(null);
 const taskConnection=computed(()=>taskConnections.values().next().value||'');
 const waitingTask=computed(()=>taskActivity.values().next().value||null);
 let taskSession=new AbortController();
 function taskContext(showActivity=false){
   const signal=taskSession.signal;
   const update=(map,key,value)=>{if(!signal.aborted){if(value)map.set(key,value);else map.delete(key);}};
   return {scope:auth.user?.id||'local',signal,onConnection:(key,value)=>update(taskConnections,key,value),
     onActivity:showActivity?(key,value)=>update(taskActivity,key,value):undefined};
 }
 const emptyState=()=>({profiles:[],activeProfileId:null,snapshots:{},drafts:[],runs:[],jobs:[],logs:[],ai:{configured:false},version:''});
 const state=reactive(emptyState());
 function applyState(snapshot){
   Object.assign(state,snapshot);
   for(const key of Object.keys(state))if(!Object.hasOwn(snapshot,key))delete state[key];
 }
 function applyAcquisitionProgress(jobs){
   if(!state.acquisition||!jobs.length)return;
   const incoming=new Map(jobs.map(job=>[job.id,job]));
   const known=(state.acquisition.jobs||[]).map(job=>{
     const update=incoming.get(job.id);incoming.delete(job.id);
     return update||job;
   });
   state.acquisition.jobs=[...incoming.values(),...known];
 }
 const sideTab=ref('comments'),aiTask=ref(''),dataTab=ref('text'),aiModel=ref(''),aiAllowReply=ref(false);
 const latestRun=computed(()=>[...(state.runs||[])].reverse().find(r=>r.profileId===state.activeProfileId));
 const aiRunning=computed(()=>(state.runs||[]).some(r=>r.status==='running'));
 const runStatus=s=>({running:'执行中',completed:'已完成',limited:'达到步数上限',blocked:'等待平台处理',failed:'失败',cancelled:'已停止',interrupted:'上次任务中断',unknown:'回复待核实'})[s]||s;
 const actionLabel=n=>({read_page:'读取页面',open_page:'打开网页',open_link:'打开链接',search:'搜索',read_comments:'读取评论',scroll:'向下浏览',reply_comment:'AI 发送回复'})[n]||n;
 const route=ref(location.hash.slice(1)||'acquisition'),sidebarCollapsed=ref(false),loading=ref(true),loadError=ref(''),connection=ref('connecting'),address=ref(''),addressDirty=ref(false),query=ref(''),commentQuery=ref(''),selectedCommentId=ref(null),replyText=ref(''),feedback=reactive({}),busy=reactive({}),browserHost=ref(null),commentsList=ref(null),createDialog=ref(false),closeDialog=ref(false),newProfile=reactive({name:'',platform:'xhs',temporary:false,homeUrl:''}),createErrors=reactive({name:''}),creationDone=ref(false),closingProfile=ref(null),closeDone=ref(false),profileNameInput=ref(null),closeCancelButton=ref(null),recordTab=ref('drafts'),expandedDraft=ref(null);
 const browserRoute = computed(() => ['browser','comments','web'].includes(route.value));
 const narrowSidebar=ref(matchMedia('(max-width:760px)').matches);
 const sidebarToggleLabel=computed(()=>narrowSidebar.value?'关闭导航':sidebarCollapsed.value?'展开侧栏':'收起侧栏');
 const visibleProfiles=computed(()=>state.profiles.filter(p=>!p.archived));
 const replyStyle=ref(''),previewStyle=ref('natural'),browserOverlay=ref(false),settingsTab=ref('profiles');
 const settingsSections=[['profiles','平台账号','accounts'],['tasks','定时任务'],['reply','回复规则'],['phrases','回复风格','phrases'],['messages','私信通知'],['api','API 配置'],['records','操作记录','records'],['admin','管理后台','admin'],['identity','登录账户'],['about','关于']];
 const commonSettings=settingsSections.filter(([key])=>['profiles','tasks','reply','api'].includes(key));
 const otherSettings=computed(()=>settingsSections.filter(s=>!commonSettings.includes(s)&&(s[0]!=='admin'||auth.user?.role==='admin')&&(s[0]!=='identity'||auth.user)));
 const phraseTarget = ref(null);
 const settingsArea=computed(()=>['settings','accounts','records','admin'].includes(route.value)||(route.value==='phrases'&&!phraseTarget.value));
 const settingsSelection=computed(()=>route.value==='settings'?settingsTab.value:route.value==='accounts'?'profiles':route.value);
 const otherSettingLabel=computed(()=>otherSettings.value.find(([key])=>key===settingsSelection.value)?.[1]||'更多设置');
 function selectSettings([key,,destination]){
   if(destination){go(destination);return;}
   settingsTab.value=key;go('settings');
 }
 const loginName=computed(()=>auth.user?.username||'本地用户');
 const unreadCount=computed(()=>(state.messages?.items||[]).filter(m=>m.unread).length);
 const centerId=ref('');
 const centerAccounts=computed(()=>visibleProfiles.value.filter(p=>p.platform!=='web'&&!p.temporary));
 const centerProfile=computed(()=>centerAccounts.value.find(p=>p.id===centerId.value)||centerAccounts.value.find(p=>p.id===state.activeProfileId)||centerAccounts.value[0]);
 const managerHost=ref(null),managerError=ref('');
 async function loadManager(){
   managerError.value='';
   if(!isDesktop||route.value!=='admin'||auth.user?.role!=='admin')return;
   try{await window.desktop.openKeyManagement();}catch(e){managerError.value=e.message;}
   scheduleBounds();
 }
 async function openAccountCenter(p){
   if(typeof p==='string')p=centerAccounts.value.find(account=>account.id===p);
   if(!p||isBusy('profile-select'))return;
   feedback.center=null;centerId.value=p.id;
   go('account-center');
   selectedCommentId.value=null;replyText.value='';
   if(p.id!==state.activeProfileId)await run('profile-select','center',async()=>{await tool('profile_select',{profileId:p.id,contextOnly:true});});
   if(feedback.center?.type==='error'){centerId.value=state.activeProfileId;loadError.value=feedback.center.message;}
 }
 const enabledStyles=computed(()=>(state.replyStyles||[]).filter(s=>s.enabled!==false));
 const routeLabels={'account-center':'账号数据中心',messages:'消息',resources:'资源库',acquisition:'获客工作台',creator:'运营助手',browser:'内置浏览器',comments:'内置浏览器',web:'内置浏览器',phrases:'回复风格',records:'操作记录',accounts:'账号管理',settings:'设置',admin:'后台管理'};
 const acquisitionView = ref(null);
 const phraseFeedback = ref('');
 let phraseTrigger;
 let stream,observer,frame,previousFocus,pendingState,queuedState,stateSession=0;const routePositions={};
 let stateBase='',stateHydration=0,queuedFullRead=false;
 const isDesktop=!!window.desktop?.exists;
 const activeProfile=computed(()=>state.profiles.find(p=>p.id===state.activeProfileId));
 const activeAccess=computed(()=>window.dealerPlatformAccess(state,activeProfile.value));
 const snapshot=computed(()=>state.snapshots[state.activeProfileId]||{comments:[]});
 const pendingLink=ref(null);
 const browserTabList=ref(null);
 const activeTab=computed(()=>{
  const tabs=(state.browserTabs||[]).filter(t=>t.profileId===state.activeProfileId);
  return tabs.find(t=>t.id===pendingLink.value?.tabId)||tabs.find(t=>t.active);
 });
 function keepSelectedBrowserTabVisible(){
  const list=browserTabList.value;
  if(!activeTab.value||route.value!=='browser'||!list)return;
  const selected=list.querySelector('.browser-tab.selected');
  if(!selected)return;
  const tab=selected.getBoundingClientRect(),viewport=list.getBoundingClientRect();
  if(tab.right>viewport.right)list.scrollLeft+=tab.right-viewport.right;
  else if(tab.left<viewport.left)list.scrollLeft+=tab.left-viewport.left;
 }
 watch([()=>activeTab.value?.id,()=>activeTab.value?.title,route],keepSelectedBrowserTabVisible,{flush:'post'});
 const manuscripts=window.useCreatorManuscripts(state,activeTab);
 async function selectBrowserTab(tab){
  if(tab.id===activeTab.value?.id)return;
  const sequence=Symbol();
  pendingLink.value={profileId:tab.profileId,url:tab.url,tabId:tab.id,sequence};
  scheduleBounds();
  try{await tool('browser_tab_select',{profileId:tab.profileId,tabId:tab.id});}
  catch(e){if(pendingLink.value?.sequence===sequence)feedback.browse={type:'error',message:e.message};}
  finally{if(pendingLink.value?.sequence===sequence){pendingLink.value=null;scheduleBounds();}}
 }
 const checkedLoginProfiles=new Set(),openedLoginRequests=new Set();
 let loginDrain=null;
 const verificationRequests=computed(()=>(state.platformLoginRequests||[]).filter(row=>row.status==='verification'));
 const otherPlatformLogins=computed(()=>(state.platformLoginRequests||[])
  .filter(row=>row.status!=='verification'&&row.profileId!==state.activeProfileId));
 async function openPlatformLogin(profileId,activate=true){
  const session=stateSession;
  const target=await tool('platform_login_open',{profileId,activate},{refresh:false});
  if(session!==stateSession)return;
  state.browserTabs=target.tabs;
  if(activate){
   state.activeProfileId=profileId;addressDirty.value=false;address.value=target.url;
   feedback.browse=null;feedback.verification=null;go('browser');scheduleBounds();
  }
 }
 watch(()=>[auth.ready,auth.user?.id,state.profiles,state.activeProfileId],()=>{
  if(!isDesktop||!auth.ready||(auth.required&&!auth.user))return;
  for(const platform of ['xhs','douyin']){
   const rows=state.profiles.filter(p=>p.platform===platform&&!p.archived&&!p.temporary);
   const pause=state.platformPauses?.[platform],restrictedProfile=(pause?.readRestriction||pause)?.profileId;
   const p=rows.find(p=>p.id===restrictedProfile)||rows.find(p=>p.id===state.activeProfileId)||rows[0];
   if(!p||checkedLoginProfiles.has(platform))continue;
   checkedLoginProfiles.add(platform);
   if(state.platformAccess?.[platform]?.verificationRequired)continue;
   void tool('platform_login_check',{profileId:p.id},{refresh:false}).catch(()=>{});
  }
 },{flush:'post'});
 function openRequestedLogins(){
  if(!isDesktop||loginDrain||!auth.ready||(auth.required&&!auth.user))return;
  const rows=(state.platformLoginRequests||[]).filter(row=>!openedLoginRequests.has(row.id));
  if(!rows.length)return;
  rows.sort((a,b)=>Number(b.status==='verification')-Number(a.status==='verification')||
   Number(b.profileId===state.activeProfileId)-Number(a.profileId===state.activeProfileId));
  const session=stateSession;
  loginDrain=(async()=>{
   let show=!(browserRoute.value&&(activeTab.value?.platformVerification||activeTab.value?.manualEditor));
   for(const row of rows){
    if(session!==stateSession)break;
    openedLoginRequests.add(row.id);
    try{await openPlatformLogin(row.profileId,show);show=false;}
    catch(error){if(session===stateSession)feedback.verification={type:'error',message:error.message};}
   }
  })().finally(()=>{
   if(session===stateSession){loginDrain=null;openRequestedLogins();}
  });
 }
 watch(()=>state.platformLoginRequests,openRequestedLogins,{flush:'post'});
 watch(()=>state.platformLoginChecks?.find(row=>row.profileId===state.activeProfileId)?.status,status=>{
  if(status==='ready')feedback.verification={type:'success',message:state.platformLoginChecks?.some(row=>row.profileId===state.activeProfileId&&row.verificationCleared)?'安全验证已核验，可以继续采集':'登录账号已核验'};
  else if(status==='changed')feedback.verification={type:'info',message:'当前登录账号与原工作账号不同'};
  else if(status==='checking')feedback.verification={type:'info',message:'正在自动核验账号'};
  else if(feedback.verification?.type==='info')feedback.verification=null;
 },{flush:'post'});
 function showPlatformLogin(profileId){
  return openPlatformLogin(profileId).catch(error=>{
   feedback.verification={type:'error',message:error.message};
  });
 }
 function confirmPlatformVerification(profileId){
  return run('platform-verification','verification',()=>tool('platform_resume',{profileId,confirm:true}));
 }
 Vue.provide('openPlatformLogin',showPlatformLogin);
 function openCreatorPage(profile,source={}){
  if(!profile||profile.archived||profile.temporary||!['douyin','xhs'].includes(profile.platform))return;
  return openWorkspaceLink({profileId:profile.id,url:'',creator:{profile,source}});
 }
 Vue.provide('openCreatorPage',openCreatorPage);
 async function openWorkspaceLink({profileId,url,postId,commentId,creator}){
  const intent={profileId,url,sequence:Symbol()},session=stateSession;
  pendingLink.value=intent;
  address.value=url;addressDirty.value=true;feedback.browse=null;
  go('browser');scheduleBounds();
  try{
   const target=creator?await tool('creator_editor_open',{profileId},{refresh:false}):await tool('browse_link',{profileId,url,...(postId?{postId}:{}),...(commentId?{commentId}:{})},{refresh:false});
   if(session!==stateSession)return;
   if(pendingLink.value?.sequence===intent.sequence){
    state.activeProfileId=profileId;
    address.value=target.url;
    if(target.tabs)state.browserTabs=target.tabs;
   }
   if(creator&&target.platform===creator.profile.platform&&(target.tabs||state.browserTabs)?.some(t=>t.id===target.tabId&&t.profileId===profileId))manuscripts.attach(target,creator.profile,creator.source);
   void fetchState();
  }
  catch(e){if(pendingLink.value?.sequence===intent.sequence)feedback.browse={type:'error',message:e.message};}
  finally{if(pendingLink.value?.sequence===intent.sequence){pendingLink.value=null;addressDirty.value=false;scheduleBounds();}}
 }
 Vue.provide('openWorkspaceLink',openWorkspaceLink);
 const comments=computed(()=>snapshot.value.comments||[]);
 const commentIndex=computed(()=>new Map(comments.value.map(c=>[c.id,c])));
 const visibleComments=computed(()=>{
   const query=commentQuery.value.toLowerCase();
   const rows=query?comments.value.filter(c=>(c.text+' '+c.author).toLowerCase().includes(query)):comments.value;
   const matched=new Set(rows.map(c=>c.id)),children=new Map(),roots=[];
   for(const c of rows){
     if(!c.parent_id||!matched.has(c.parent_id)){roots.push(c);continue;}
     if(!children.has(c.parent_id))children.set(c.parent_id,[]);
     children.get(c.parent_id).push(c);
   }
   const ordered=[],visited=new Set(),stack=[...roots].reverse();
   while(stack.length){
     const c=stack.pop();if(visited.has(c.id))continue;
     visited.add(c.id);ordered.push(c);
     const child=children.get(c.id)||[];for(let i=child.length-1;i>=0;i--)stack.push(child[i]);
   }
   for(const c of rows)if(!visited.has(c.id)){visited.add(c.id);ordered.push(c);}
   return ordered;
 });
 const browserCommentPage=ref(1),browserPageSize=50;
 const pagedBrowserComments=computed(()=>visibleComments.value.slice((browserCommentPage.value-1)*browserPageSize,browserCommentPage.value*browserPageSize));
 watch([commentQuery,()=>state.activeProfileId,()=>snapshot.value.url],()=>{browserCommentPage.value=1;});
 watch(()=>visibleComments.value.length,n=>{browserCommentPage.value=Math.min(browserCommentPage.value,Math.max(1,Math.ceil(n/browserPageSize)));});
 watch(browserCommentPage,()=>{if(commentsList.value)commentsList.value.scrollTop=0;},{flush:'post'});
 const selectedComment=computed(()=>commentIndex.value.get(selectedCommentId.value));
 const activeDraft=computed(()=>[...state.drafts].reverse().find(d=>d.profileId===state.activeProfileId&&d.commentId===selectedCommentId.value&&d.url===snapshot.value.url));
 const effectiveDraftStatus=computed(()=>activeDraft.value?.status||'');
 const replyLocked=computed(()=>['sending','confirmed','unknown'].includes(effectiveDraftStatus.value));
 const pageRead=window.usePageCommentProgress();watch(()=>state.activeProfileId,pageRead.dismiss);
 const isBusy=key=>!!busy[key];const browseBusy=computed(()=>!!(busy.navigate||busy.browse||busy['platform-resume'])||aiRunning.value);const replyBusy=computed(()=>!!busy.reply||aiRunning.value);
 const replyValidation=computed(()=>replyText.value.length>300?'回复最多 300 字':'');
 const canVerify=computed(()=>['unknown','confirmed'].includes(effectiveDraftStatus.value));
 const canPrimaryReply=computed(()=>activeAccess.value.writeAllowed&&!!selectedComment.value&&!!replyText.value.trim()&&!replyLocked.value&&!replyValidation.value);
 const readyToSend=computed(()=>activeDraft.value?.status==='prepared'&&activeDraft.value.text===replyText.value.trim()&&activeDraft.value.styleId===(replyStyle.value||activeProfile.value?.replyStyleId||'natural'));
 const replyButtonLabel=computed(()=>!activeAccess.value.writeAllowed?(activeAccess.value.readAllowed?'平台只读':'平台已暂停'):readyToSend.value?'确认发送':'准备回复');
 const statusText=s=>({prepared:'待发送',sending:'发送中',confirmed:'已核实',unknown:'待核实',failed:'失败',stale:'已失效'})[s]||s;
 const statusClass=s=>({confirmed:'success',unknown:'warning',failed:'error',stale:'muted'})[s]||'info';
 const replyStatusMessage=computed(()=>activeDraft.value?.error||({prepared:'已绑定账号与目标评论，确认后发送一次',unknown:'结果尚未核实，请回查；不会重复发送',confirmed:'已核实新回复及其所属评论'})[effectiveDraftStatus.value]||'');
 const gateMessage=computed(()=>({login_required:'平台登录已失效',verification_required:'平台要求安全验证',access_denied:'平台拒绝访问，自动操作已停止',rate_limited:'平台提示操作频繁，请稍后再试',browser_crashed:'浏览器已退出，请重新打开页面',unavailable:'当前作品不可用'})[snapshot.value.gate]||(snapshot.value.gate?'平台暂时限制访问':''));
 const loginMessage=computed(()=>snapshot.value.login_notice&&!snapshot.value.gate?'页面显示登录提示，可在内置浏览器完成登录':'');
 const connectionLabel=computed(()=>({connected:'已连接',connecting:'连接中',offline:'连接中断'})[connection.value]);
 const orderedDrafts=computed(()=>[...state.drafts].reverse());const orderedLogs=computed(()=>state.logs);
 const platformName=p=>({xhs:'小红书',douyin:'抖音',web:'普通网站'})[p]||p;const profileName=pid=>state.profiles.find(p=>p.id===pid)?.name||'已关闭账号';const dateFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});const formatTime=t=>{const date=new Date(t);return t&&Number.isFinite(date.getTime())?dateFormat.format(date):'—';};const readable=v=>typeof v==='string'?v:v?.message||'查看操作结果';const toolLabel=n=>({campaign_plan:'创建获客计划',campaign_refine:'优化关键词',campaign_search:'搜索作品',post_collect:'读取作品评论',post_analyze:'分析已读评论',post_collect_current:'读取当前作品',collection_cancel:'停止采集',lead_draft:'起草短回复',lead_send:'发送单条回复',lead_auto_reply:'自动回复客户',creator_reply:'回复本人笔记评论',creator_cycle:'同步并自动回复',lead_update:'更新跟进',lead_export:'导出线索',customer_followup:'保存客户跟进',customer_export:'导出客户表',web_export:'导出网页采集结果',acquisition_categorize:'批量分类',customer_accounts:'补齐公开账号',profile_create:'创建账号',profile_select:'选择账号',profile_close:'关闭账号',browse_capture:'保存截图',browse_export:'导出网页数据',browse_open:'打开网页',browse_search:'搜索',browse_read:'读取页面',browse_scroll:'向下浏览',comments_read:'读取评论',ai_check:'AI 连接测试',ai_browse:'AI 浏览任务',ai_draft:'AI 起草',reply_prepare:'准备回复',reply_send:'发送回复',reply_verify:'回查回复'})[n]||n||'—';const logStatus=l=>({blocked:'平台限制',unknown:'待核实',failed:'失败',stale:'已失效',error:'失败',limited:'达到上限',cancelled:'已停止'})[l.status]||(l.type==='error'?'失败':'完成');
 function disconnectState(){
   checkedLoginProfiles.clear();openedLoginRequests.clear();loginDrain=null;
   taskSession.abort();taskSession=new AbortController();taskConnections.clear();taskActivity.clear();taskNotice.value=null;
   stateSession++;stream?.close();stream=null;pendingState=null;queuedState=null;
   stateBase='';stateHydration=0;queuedFullRead=false;
   observer?.disconnect();
 }
 function leaveAccount(){
   disconnectState();manuscripts.clear();auth.user=null;settingsTab.value='profiles';centerId.value='';
   phraseTarget.value=null;pendingLink.value=null;selectedCommentId.value=null;replyText.value='';
   for(const key of Object.keys(feedback))delete feedback[key];
   applyState(emptyState());loading.value=true;scheduleBounds();
 }
 function readState(session,progressOnly){
   const hydration=stateHydration;
   const options=progressOnly&&stateBase?{headers:{'X-Dealer-Progress-Base':stateBase}}:undefined;
   const current=()=>session===stateSession&&hydration===stateHydration;
   pendingState=(async()=>{
     try{
       const r=await fetch('/api/state',options);if(!current())return;
       if(r.status===401&&auth.required){leaveAccount();return;}
       if(!r.ok)throw Error(r.status===401?'登录连接失效，请从桌面程序重新进入':'工作台服务不可用');
       const next=await r.json();if(!current())return;
       if(r.headers.get('X-Dealer-State-Scope')==='acquisition-progress')applyAcquisitionProgress(next.jobs);
       else{stateBase=r.headers.get('X-Dealer-Data-Revision')||'';applyState(next);}
       loadError.value='';connection.value='connected';
     }catch(e){if(current()){loadError.value=e.message;connection.value='offline';}}
   })().finally(()=>{if(session===stateSession){loading.value=false;pendingState=null;}});
   return pendingState;
 }
 function fetchState(progressOnly=false){
   const session=stateSession;
   const full=progressOnly!==true;
   if(!pendingState)return readState(session,!full);
   // A caller made during a read waits for one subsequent fresh read. Future
   // events can schedule their own read without extending that caller's wait.
   queuedFullRead=queuedFullRead||full;
   queuedState??=pendingState.then(()=>{
     if(session!==stateSession)return;
     const progressRead=!queuedFullRead;
     queuedState=null;queuedFullRead=false;return readState(session,progressRead);
   });
   return queuedState;
 }
 async function tool(name,args={}, {refresh=true}={}){
   const session=stateSession;
   const api=await taskRequests;
   if(session!==stateSession)throw Error('工作台会话已切换。');
   let result;
   if(api.workspaceTaskActions.has(name)){
     try{result=await api.runWorkspaceTask(name,args,taskContext(!api.acquisitionTaskActions.has(name)));}
     finally{if(refresh&&session===stateSession)await fetchState().catch(()=>{});}
   }else{
     const activeFire=new Set((state.automation?.tasks||[]).filter(task=>task.enabled&&task.mode==='continuous').map(task=>task.id));
     const r=await fetch('/api/tool',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});
     const v=await r.json();if(!v.ok)throw Error(v.error?.message||v.message||'操作失败');
     result=v.result;
     if(refresh)await fetchState();
     if(['automation_toggle','automation_save'].includes(name)&&result?.enabled&&result.mode==='continuous'&&!activeFire.has(result.id))window.DealerMotion?.fire();
   }
   if(['campaign_search','operations_sync','profile_sync','creator_sync','collection_comments','resource_save'].includes(name))window.DealerMotion?.updated();
   return result;
 }
 async function run(key,area,fn){if(busy[key])return;busy[key]=true;if(area==='browse')pageRead.dismiss();feedback[area]={type:'info',message:''};try{return await fn();}catch(e){feedback[area]={type:'error',message:e.message};}finally{busy[key]=false;scheduleBounds();}}
 const routes = ['account-center','messages','resources','acquisition', 'creator', 'web', 'browser', 'comments', 'phrases', 'records','accounts','settings','admin'];
 function readRoute() {
   const value = location.hash.slice(1);
   if(value==='dashboard')return 'account-center';
   if(value==='settings'&&settingsTab.value==='profiles')return 'accounts';
   if(value==='admin'&&auth.ready&&auth.user?.role!=='admin')return 'accounts';
   return routes.includes(value) ? value : 'acquisition';
 }
 function syncRoute() {
   const prior=route.value,next=readRoute(),main=document.getElementById('workspace-main');
   if(prior!==next){routePositions[prior]=main?.scrollTop||0;nextTick(()=>{if(main)main.scrollTop=routePositions[next]||0;});}
   route.value = next;
   if(prior!==route.value&&!browserRoute.value&&route.value!=='admin'){
    const destination=route.value;
    nextTick(()=>{if(route.value===destination)window.DealerMotion?.enter(main);});
   }
   if (route.value !== 'phrases') phraseTarget.value = null;
   if(narrowSidebar.value&&sidebarCollapsed.value){
    sidebarCollapsed.value=false;
    nextTick(()=>main?.focus({preventScroll:true}));
   }
 }
 function go(to) {
   if (!routes.includes(to)||(to==='admin'&&auth.user?.role!=='admin')) return;
   if(to==='settings'&&settingsTab.value==='profiles')to='accounts';
   if (location.hash.slice(1) !== to) location.hash = to;
   syncRoute();
 }
 function openPhrases(target) {
   phraseTrigger = document.activeElement;
   phraseTarget.value = {...target, returnRoute: route.value};
   phraseFeedback.value = '';
   go('phrases');
 }
 function chooseCommentPhrase() {
   if (!selectedComment.value || replyLocked.value || replyBusy.value) return;
   openPhrases({kind:'comment', id:selectedComment.value.id, profileId:state.activeProfileId,
     url:snapshot.value.url, author:selectedComment.value.author || '当前用户',
     post:snapshot.value.title, comment:selectedComment.value.text, draft:replyText.value, limit:300});
 }
 function backFromPhrases() {
   const destination = phraseTarget.value?.returnRoute || 'acquisition';
   phraseFeedback.value = '';
   go(destination);
   nextTick(() => phraseTrigger?.focus?.({preventScroll:true}));
 }
 function applyPhrase(text) {
   const target = phraseTarget.value;
   if (!target || !text.trim() || text.length > target.limit) return;
   if (target.kind === 'lead'||target.kind==='post-comment') {
     if (!acquisitionView.value?.applyPhrase(target, text)) {
       phraseFeedback.value = '这条线索已变化，请返回重新选择。';
       return;
     }
   } else {
     if (state.activeProfileId !== target.profileId || snapshot.value.url !== target.url ||
         selectedComment.value?.id !== target.id || selectedComment.value?.text !== target.comment ||
         replyLocked.value || replyBusy.value) {
       phraseFeedback.value = '当前账号或评论已变化，请返回重新选择。';
       return;
     }
     replyText.value = text;
     feedback.reply = {type:'info', message:'话术已带回，可以继续编辑'};
   }
   backFromPhrases();
 }
 function updateSidebarViewport(){
   const narrow=matchMedia('(max-width:760px)').matches;
   if(narrow===narrowSidebar.value)return;
   narrowSidebar.value=narrow;sidebarCollapsed.value=false;
 }
 function toggleSidebar(){
   sidebarCollapsed.value=!sidebarCollapsed.value;
   if(narrowSidebar.value)nextTick(()=>document.querySelector(sidebarCollapsed.value?'.sidebar-toggle':'.mobile-toolbar button')?.focus());
   scheduleBounds();
 }
 function openCreate(){previousFocus=document.activeElement;creationDone.value=false;feedback.create=null;newProfile.name='';createDialog.value=true;nextTick(()=>profileNameInput.value?.focus());}
 async function createProfile(){if(!newProfile.name.trim()){createErrors.name='请输入账号名称';return;}return run('profile-create','create',async()=>{const p=await tool('profile_create',{...newProfile});creationDone.value=true;feedback.create={type:'success',message:'账号已创建，关闭此窗口即可浏览'};address.value=p.homeUrl||(p.platform==='xhs'?'https://www.xiaohongshu.com/explore':'https://www.douyin.com/');await run('navigate','browse',async()=>{await tool('browse_open',{profileId:p.id,url:address.value});});});}
 async function selectProfile(pid){const stay=!['browser','comments'].includes(route.value);selectedCommentId.value=null;replyText.value='';await run('profile-select','browse',()=>tool('profile_select',{profileId:pid}));if(matchMedia('(max-width:760px)').matches)sidebarCollapsed.value=false;if(stay||state.activeProfileId!==pid||!activeProfile.value)return;go('browser');if(!snapshot.value.url){address.value=activeProfile.value.homeUrl||(activeProfile.value.platform==='xhs'?'https://www.xiaohongshu.com/explore':'https://www.douyin.com/');await openUrl();}}
 function openClose(){previousFocus=document.activeElement;closingProfile.value=activeProfile.value;closeDone.value=false;feedback.close=null;closeDialog.value=true;}
 async function closeProfile(){await run('profile-close','close',async()=>{await tool('profile_close',{profileId:closingProfile.value.id});closeDone.value=true;feedback.close={type:'success',message:closingProfile.value.temporary?'临时会话已清除':'浏览器已关闭，可点击账号重新打开'};});}
 function restoreDialogFocus(){previousFocus?.focus?.();scheduleBounds();}function focusCloseCancel(){nextTick(()=>closeCancelButton.value?.$el?.focus());}
 function openUrl(){if(activeProfile.value)return openWorkspaceLink({profileId:activeProfile.value.id,url:address.value.trim()});}
 async function searchPage(){return run('navigate','browse',async()=>{await tool('browse_search',{profileId:activeProfile.value.id,query:query.value});feedback.browse={type:'success',message:'已打开搜索页'};});}
 async function readPage(){return run('browse','browse',async()=>{await tool('browse_read',{profileId:activeProfile.value.id});feedback.browse={type:'success',message:'已读取当前页面'};});}
 async function readComments(){return run('browse','browse',async()=>{await pageRead.read(()=>tool('comments_read',{profileId:activeProfile.value.id,expand:true}));});}
 async function scrollPage(){return run('browse','browse',async()=>{const s=await tool('browse_scroll',{profileId:activeProfile.value.id,steps:1});feedback.browse={type:'info',message:s.gate?'平台限制，浏览已停止':'已向下浏览'};});}
 function selectComment(c){selectedCommentId.value=c.id;nextTick(()=>{replyText.value=activeDraft.value?.text||'';replyStyle.value=activeDraft.value?.styleId||activeProfile.value?.replyStyleId||'natural';feedback.reply=null;});}
 const parentCommentText=c=>{const parent=commentIndex.value.get(c.parent_id);return '回复 '+(parent?.author||'上级评论')+'：'+(parent?.text||'上级评论尚未加载');};
 async function generateDraft(){return run('reply','reply',async()=>{const r=await tool('ai_draft',{profileId:activeProfile.value.id,commentId:selectedCommentId.value,styleId:replyStyle.value||activeProfile.value.replyStyleId||'natural'});replyText.value=r.text;feedback.reply={type:'success',message:'AI 草稿已生成，请检查后准备发送'};});}
 async function primaryReply(){if(!canPrimaryReply.value)return;return run('reply','reply',async()=>{if(readyToSend.value)await tool('reply_send',{draftId:activeDraft.value.id,confirm:true});else await tool('reply_prepare',{profileId:activeProfile.value.id,commentId:selectedCommentId.value,text:replyText.value,styleId:replyStyle.value||activeProfile.value.replyStyleId||'natural'});});}
 async function verifyReply(){return run('reply','reply',()=>tool('reply_verify',{draftId:activeDraft.value.id}));}
 async function verifyRecord(d){return run('record-'+d.id,'record-'+d.id,async()=>{const r=await tool('reply_verify',{draftId:d.id});feedback['record-'+d.id]={type:'info',message:statusText(r.status)};});}
 async function checkAI(){return run('ai-check','ai',async()=>{const r=await tool('ai_check',{});feedback.ai={type:'success',message:`连接成功 · ${r.model} · ${r.latencyMs} ms`};});}
 async function saveModel(){return run('ai-model','ai',async()=>{await tool('ai_configure',{model:aiModel.value.trim()});feedback.ai={type:'success',message:'模型已保存'};});}
 async function runAI(){if(!activeAccess.value.writeAllowed)return;return run('ai-browse','ai',async()=>{const r=await tool('ai_browse',{profileId:activeProfile.value.id,task:aiTask.value,maxSteps:5,allowReply:aiAllowReply.value&&activeAccess.value.writeAllowed&&activeProfile.value.platform!=='web',requestId:crypto.randomUUID()});feedback.ai={type:r.status==='failed'?'error':'info',message:r.error||runStatus(r.status)};});}
 async function cancelAI(){return run('ai-cancel','ai',async()=>{await tool('ai_cancel',{});feedback.ai={type:'info',message:'已请求停止后续步骤'};});}
 async function exportData(){return run('export','data',async()=>{const r=await tool('browse_export',{profileId:activeProfile.value.id});feedback.data={type:'success',message:`已保存：${r.path}`};});}
 async function openRecordPost(record){
   return run('record-open','record',async()=>{
     const profile=state.profiles.find(p=>p.id===record?.profileId);
     if(!profile)throw Error('回复账号不存在。');
     let url;try{url=new URL(record.postURL||record.url);}catch{throw Error('没有保存原帖链接。');}
     const root=profile.platform==='xhs'?'xiaohongshu.com':profile.platform==='douyin'?'douyin.com':'';
     if(!root||url.protocol!=='https:'||url.username||url.password||!(url.hostname===root||url.hostname.endsWith('.'+root)))throw Error('原帖链接与回复平台不匹配。');
     await openWorkspaceLink({profileId:profile.id,url:url.href});
   });
 }
 async function openObservedLink(link){if(activeProfile.value)await openWorkspaceLink({profileId:activeProfile.value.id,url:link.url});}
 async function openNamedLink(event){const url=event.detail;if(!url)return;await run('link-open','browse',async()=>{if(window.desktop?.openExternal){await window.desktop.openExternal(url);return;}window.open(url,'_blank','noopener,noreferrer');});}
 function scheduleBounds(){
   if(!isDesktop)return;
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>{
     const manager=route.value==='admin',el=manager?managerHost.value:browserHost.value,r=el?.getBoundingClientRect();
     const showing=!!r&&r.width>0&&r.height>0&&!createDialog.value&&!closeDialog.value&&!browserOverlay.value;
     const visible=showing&&(manager?auth.user?.role==='admin'&&!managerError.value:!!activeProfile.value&&!pendingLink.value&&['browser','comments'].includes(route.value));
     window.desktop.setBrowserBounds({x:r?.x||0,y:r?.y||0,width:r?.width||0,height:r?.height||0,visible:!!visible,manager});
   });
 }
 watch([route,()=>auth.user?.id],()=>{if(route.value==='admin')nextTick(loadManager);});
 watch([route,loading],()=>{
   if(!loading.value&&!pendingLink.value&&['browser','comments'].includes(route.value)&&state.activeProfileId&&state.browserProfileId!==state.activeProfileId){
     const id=state.activeProfileId;
     void run('profile-browser','browse',()=>tool('profile_select',{profileId:id}));
   }
 });
 watch(()=>state.ai.model,v=>{aiModel.value=v||'';});
 watch(()=>snapshot.value.url,v=>{if(!addressDirty.value)address.value=v||'';});watch(()=>state.activeProfileId,()=>{
   feedback.verification=null;
   phraseTarget.value=null;phraseFeedback.value='';aiAllowReply.value=false;replyStyle.value=activeProfile.value?.replyStyleId||'natural';addressDirty.value=false;
   address.value=pendingLink.value?.url||snapshot.value.url||'';selectedCommentId.value=null;replyText.value='';scheduleBounds();
 });watch([route,createDialog,closeDialog,sidebarCollapsed,browserOverlay],()=>nextTick(scheduleBounds));
 async function connectState(){
   disconnectState();const session=stateSession;let hydrated=false;
   const context=taskContext();
   void taskRequests.then(api=>api.restoreWorkspaceTasks({...context,onUpdate:task=>{
     if(session!==stateSession)return;
     taskNotice.value=task;
     if(['success','failed'].includes(task.status))void fetchState();
   }})).catch(()=>{});
   const layout=async()=>{await nextTick();if(session!==stateSession)return;observer?.disconnect();observer=new ResizeObserver(scheduleBounds);if(browserHost.value)observer.observe(browserHost.value);scheduleBounds();};
   stream=new EventSource('/api/events');
   stream.addEventListener('state',e=>{
     if(session!==stateSession)return;
     stateHydration++;stateBase=e.lastEventId||'';
     applyState(JSON.parse(e.data));loadError.value='';loading.value=false;connection.value='connected';
     if(!hydrated){hydrated=true;void layout();}
   });
   stream.addEventListener('changed',e=>{
     if(session!==stateSession)return;
     let progressOnly=false;
     try{progressOnly=JSON.parse(e.data)?.scope==='acquisition-progress';}catch{}
     void fetchState(progressOnly);
   });
   stream.onerror=async()=>{
     if(session!==stateSession)return;connection.value='offline';
     try{
       if(auth.required){const current=await window.dealerAccess('status');if(session!==stateSession)return;if(!current.user){leaveAccount();return;}}
       if(!hydrated&&session===stateSession){await fetchState();await layout();}
     }catch(e){if(session===stateSession)loadError.value=e.message;}
   };
 }
 async function signedIn(user){auth.user=user;auth.setup=false;loadError.value='';go(routes.includes(location.hash.slice(1))?readRoute():'acquisition');await connectState();}
 async function signOut(){await run('signout','access',async()=>{await window.dealerAccess('logout',{});sessionStorage.setItem('dealer.manualSignOut','1');leaveAccount();});if(feedback.access?.type==='error')loadError.value=feedback.access.message;}
 onMounted(async()=>{window.desktop?.onOpenManagement?.(()=>{if(auth.user)go(auth.user.role==='admin'?'admin':'settings');else location.hash='admin';});window.addEventListener('comment-location',e=>{feedback.browse={type:e.detail.status==='failed'?'error':'info',locate:true,message:e.detail.message};});syncRoute();window.addEventListener('workbench-link',openNamedLink);window.addEventListener('hashchange',syncRoute);window.addEventListener('resize',scheduleBounds);window.addEventListener('resize',updateSidebarViewport);window.addEventListener('resize',keepSelectedBrowserTabVisible);window.addEventListener('scroll',scheduleBounds,true);
  try{Object.assign(auth,await window.dealerAccess('status'));}catch(e){loadError.value=e.message;}finally{auth.ready=true;}
  if(!auth.required||auth.user)await connectState();
 });
 onBeforeUnmount(()=>{window.removeEventListener('workbench-link',openNamedLink);window.removeEventListener('hashchange',syncRoute);disconnectState();window.removeEventListener('resize',scheduleBounds);window.removeEventListener('resize',updateSidebarViewport);window.removeEventListener('resize',keepSelectedBrowserTabVisible);window.removeEventListener('scroll',scheduleBounds,true);});
 return {openPlatformLogin:showPlatformLogin,confirmPlatformVerification,verificationRequests,otherPlatformLogins,browserTabList,selectBrowserTab,activeManuscript:manuscripts.active,activeAccess,pageCommentProgress:pageRead.current,dismissPageComments:pageRead.dismiss,browserCommentPage,browserPageSize,pagedBrowserComments,activeTab,pendingLink,settingsArea,settingsSelection,selectSettings,settingsTab,commonSettings,otherSettings,otherSettingLabel,loginName,snapshotAvatar:window.dealerSnapshotAvatar,unreadCount,centerAccounts,centerProfile,openAccountCenter,managerError,managerHost,loadManager,auth,signedIn,signOut,tool,state,taskConnection,waitingTask,taskNotice,visibleProfiles,replyStyle,previewStyle,enabledStyles,browserOverlay,routeLabels,browserRoute,acquisitionView,phraseTarget,phraseFeedback,openPhrases,chooseCommentPhrase,backFromPhrases,applyPhrase,aiAllowReply,aiModel,saveModel,sideTab,aiTask,dataTab,latestRun,aiRunning,runStatus,actionLabel,checkAI,runAI,cancelAI,exportData,openObservedLink,openRecordPost,route,sidebarCollapsed,narrowSidebar,sidebarToggleLabel,loading,loadError,connection,address,addressDirty,query,commentQuery,selectedCommentId,replyText,feedback,browserHost,commentsList,createDialog,closeDialog,newProfile,createErrors,creationDone,closingProfile,closeDone,profileNameInput,closeCancelButton,recordTab,expandedDraft,isDesktop,activeProfile,snapshot,comments,visibleComments,selectedComment,activeDraft,effectiveDraftStatus,replyLocked,isBusy,browseBusy,replyBusy,replyValidation,canVerify,canPrimaryReply,replyButtonLabel,statusText,statusClass,replyStatusMessage,gateMessage,loginMessage,connectionLabel,orderedDrafts,orderedLogs,platformName,profileName,formatTime,readable,toolLabel,logStatus,fetchState,go,toggleSidebar,openCreate,createProfile,selectProfile,openClose,closeProfile,restoreDialogFocus,focusCloseCancel,openUrl,searchPage,readPage,readComments,scrollPage,selectComment,parentCommentText,generateDraft,primaryReply,verifyReply,verifyRecord,scheduleBounds};
}});
app.component('creator-manuscript',window.CreatorManuscript);app.component('dealer-dashboard',window.DealerDashboard);app.component('dealer-resources',window.DealerResources);app.component('ui-icon',{props:['name'],template:'<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="path" /></svg>',computed:{path(){return iconPaths[this.name]||iconPaths.info;}}});app.component('reply-phrases',window.ReplyPhrases);app.component('acquisition-progress',window.AcquisitionProgress);app.component('acquisition-records',window.AcquisitionWorkbench); app.component('acquisition-workbench',window.AcquisitionJourney);app.component('creator-workbench',window.CreatorWorkbench);app.component('web-collection',window.WebCollection);app.component('business-text',window.WorkbenchText);app.component('named-link',window.NamedLink);app.component('account-manager',window.AccountManager);app.component('style-manager',window.StyleManager);app.component('browser-extras',window.BrowserExtras);app.component('operation-records',window.OperationRecords);app.component('dealer-login',window.DealerLogin);app.component('dealer-settings',window.DealerSettings);app.component('automation-settings',window.AutomationSettings);app.component('reply-settings',window.ReplySettings);
app.component('observed-avatar',window.ObservedAvatar);app.component('post-identity',window.PostIdentity);app.component('account-password',window.AccountPassword);app.component('person-tools',window.PersonTools);app.component('platform-badge',window.PlatformBadge);app.component('platform-pause-notice',window.PlatformPauseNotice);app.component('message-settings',window.MessageSettings);app.component('message-center',window.MessageCenter);app.use(ElementPlus,{locale:window.ElementPlusLocaleZhCn});app.mount('#app');


