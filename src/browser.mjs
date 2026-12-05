import {inspectDouyinSelf} from './douyin-self.mjs';
import {inspectCustomerAccount} from './customer-accounts.mjs';
import {inspectSearchSurface} from './search-surface.mjs';
import {publicPostId,publicSearchQuery} from './post-identity.mjs';
import {verifySearchSession,verifyWorkspaceIdentity,searchPlatformPage,advanceSearchResults,releaseSearchResults,searchPopup,captureWorkPopup,searchControls,searchGateText,loadSearchOwnerPage} from './search-browser.mjs';
import {readXhsAuthorNotes,advanceXhsAuthorNotes} from './xhs-author-notes.mjs';
import {inspectXhsSearchSuggestion} from './xhs-public-search.mjs';
import {WebContentsView,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertReadNavigation,isCreatorEditorEntry,isCreatorEditorURL,platformForProfile} from './platform-pause.mjs';
import {allowedURL,partitionFor,ensure,RpaError,platformHome,isXhsAiSearchURL} from './policy.mjs';
import {extractPage,domOperation,scrollPage,expandPage} from '../vendor/luz-crawl-functions.mjs';
import {commentTimestamp} from './comment-time.mjs';
import {inspectSocial,locateEditor,locateSend,expandReplies,inspectPostLinks,inspectCollectionControls,douyinOriginalAuthorName} from './social-dom.mjs';
import {expectsCommentRows,postIdentity,snapshotPostIdentity} from './collection.mjs';
import {navigateOriginal,originalAccess,isDouyinDetail} from './original-navigation.mjs';
export const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function deadline(promise,ms,onTimeout=()=>{}){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>{onTimeout();reject(new RpaError('browser_timeout','网页操作超时。请检查内置浏览器当前状态。'));},ms);})]);}finally{clearTimeout(timer);}}
export class EmbeddedBrowser{
 constructor(window,config,onChange=()=>{},{testOrigin,background=false}={}){this.window=window;this.config=config;this.onChange=onChange;this.testOrigin=testOrigin;this.background=background;this.views=new Map();this.tabs=new Map();this.active=null;this.bounds={x:180,y:120,width:750,height:650,visible:false};}
 replyWorker(){return new EmbeddedBrowser(this.window,this.config,()=>{},{testOrigin:this.testOrigin,background:true});}
 setManualPublishPolicy(check){this.manualPublishPolicy=check;}
 recordEditorOwner(tabId,status){
  const tab=this.tabs.get(tabId);
  if(!tab?.manualEditor||tab.profile.platform!=='douyin'||!['match','conflict'].includes(status))return;
  const conflict=status==='conflict';if(!!tab.ownerConflict===conflict)return;
  tab.ownerConflict=conflict;tab.notice=conflict?'官网当前账号与该档案不同，请在官网切回对应账号并打开账号菜单核对。':'';
  this.onChange(tab.profile.id,{tabsChanged:true});
 }
 async get(profile){
  if(!this.tabEdits&&this.views.has(profile.id)){const existing=this.views.get(profile.id);await existing.ready;return existing;}
  return this.editTabs(async()=>this.views.get(profile.id)||this.createTab(profile));
 }
 editTabs(work){
  const next=(this.tabEdits||Promise.resolve()).then(work);
  const settled=next.catch(()=>{});this.tabEdits=settled;
  settled.then(()=>{if(this.tabEdits===settled)this.tabEdits=null;});
  return next;
 }
 async createTab(profile,{manualEditor=false}={}){
  const ses=session.fromPartition(partitionFor(profile),{cache:true});
  for(const extension of platformForProfile(profile)==='xhs'?[]:profile.extensions||[]){
   if(extension.enabled===false)continue;
   try{const live=ses.extensions.getExtension(extension.id)||await ses.extensions.loadExtension(extension.path,{allowFileAccess:false});extension.id=live.id;extension.error='';}
   catch(error){extension.error='插件加载失败，请检查插件目录或兼容性。';}
  }
  ses.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  const webPreferences={session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,backgroundThrottling:false,preload:fileURLToPath(new URL('./readonly-web-preload.cjs',import.meta.url)),additionalArguments:manualEditor?['--dealer-manual-editor='+profile.platform]:[]};
  const worker=this.background?new BrowserWindow({width:1360,height:960,show:false,webPreferences}):null;
  const view=worker?null:new WebContentsView({webPreferences});
  const wc=(worker||view).webContents;wc.setAudioMuted(true);
  const permit=url=>{try{if(!manualEditor||!isCreatorEditorURL(profile.platform,url))assertReadNavigation(url);allowedURL(url,profile.platform,{testOrigin:this.testOrigin,homeUrl:profile.homeUrl});return true;}catch{return false;}};
  wc.on('will-navigate',(event,url)=>{if(!permit(url))event.preventDefault();});
  wc.on('will-redirect',(event,url)=>{if(!permit(url))event.preventDefault();});
  wc.setWindowOpenHandler(({url,referrer})=>{
   if(entry.searchOwnerProbe)return {action:'deny'};
   const search=entry.searchNavigation;
   if(search){
    if(search.readingResults){
     search.popup=searchPopup(url,profile.platform,search.query);
     return {action:'deny'};
    }
    if(profile.platform==='xhs'&&isXhsAiSearchURL(url)){search.popup='ai_search';return {action:'deny'};}
    if(captureWorkPopup(search,url,profile.platform))return {action:'deny'};
    search.popup=searchPopup(url,profile.platform,search.query);
    if(search.popup==='target'&&permit(url)){
     const options=search.sourceNoteURL&&referrer?.url?{httpReferrer:referrer}:undefined;
     wc.loadURL(url,options).catch(()=>{});
    }
    return {action:'deny'};
   }
   if(permit(url)){
    if(this.background)wc.loadURL(url).catch(()=>{});
    else this.newTab(profile,url).catch(()=>{});
   }
   return {action:'deny'};
  });
  if(!EmbeddedBrowser.downloadGuards.has(ses)){ses.on('will-download',event=>event.preventDefault());EmbeddedBrowser.downloadGuards.add(ses);}
  const notify=url=>{if(url!=='about:blank')this.onChange(profile.id,this.views.get(profile.id)?.wc===wc?{url}:{tabsChanged:true});};
  wc.on('did-navigate',(_e,url)=>notify(url));
  wc.on('did-navigate-in-page',(_e,url)=>notify(url));
  if(!this.background)wc.on('update-target-url',(_e,url)=>{if(this.active===profile.id&&this.views.get(profile.id)?.wc===wc&&this.bounds.visible&&!this.window.isDestroyed()){let clean='';try{const u=new URL(url);if(['http:','https:'].includes(u.protocol))clean=u.origin+u.pathname;}catch{}this.window.webContents.send('link-hover',clean);}});
  wc.on('page-title-updated',()=>this.onChange(profile.id,{tabsChanged:true}));
  wc.on('did-fail-load',(_e,errorCode,errorDescription,_url,isMainFrame)=>{
   if(!isMainFrame||errorCode===-3)return;
   entry.error=errorDescription;
   this.onChange(profile.id,this.views.get(profile.id)===entry?{navigationError:{code:errorCode,description:errorDescription,at:new Date().toISOString()}}:{tabsChanged:true});
  });
  wc.on('render-process-gone',(_e,details)=>{
   entry.error='网页进程退出，可重新打开此页。';
   this.onChange(profile.id,this.views.get(profile.id)===entry?{gate:'browser_crashed',error:details.reason}:{tabsChanged:true});
  });
  if(view){
   // Chromium takes the initial renderer viewport from the native child when
   // it is attached. A hidden child first attached at 0×0 can keep that size
   // across navigations even after its native bounds have been updated.
   view.setVisible(false);
   view.setBounds({x:0,y:0,width:Math.max(1,Math.round(this.bounds.width)),height:Math.max(1,Math.round(this.bounds.height))});
   this.window.contentView.addChildView(view);
  }
  // A newly created WebContents has no loaded document. executeJavaScript waits
  // indefinitely there, including the local-storage read before an API request.
  const entry={id:crypto.randomUUID(),view,worker,wc,ses,profile,manualEditor,ready:wc.loadURL('about:blank')};
  if(manualEditor&&profile.platform==='douyin')wc.ipc.on('dealer-manual-publish-permission',(event,owner)=>{
   // Native user events are checked by the isolated preload. Consult the
   // active service on every publish event so an existing tab loses permission
   // immediately when its platform or account is suspended.
   let permit=false;
   try{
    const frame=event.senderFrame;
    if(frame&&frame===wc.mainFrame&&isCreatorEditorURL('douyin',frame.url)&&this.views.get(profile.id)===entry&&this.active===profile.id&&entry.view?.getVisible()){
     // A stable self ID takes precedence over a public handle that may change.
     const ids=owner?.ids||[],handles=owner?.handles||[];
     if(ids.length>1||handles.length>1)this.recordEditorOwner(entry.id,'conflict');
     else if(ids.length&&profile.publicId)this.recordEditorOwner(entry.id,ids[0]===profile.publicId?'match':'conflict');
     else if(handles.length&&profile.publicHandle)this.recordEditorOwner(entry.id,handles[0]===profile.publicHandle?'match':'conflict');
     permit=!entry.ownerConflict&&this.manualPublishPolicy?.(profile)===true;
    }
   }finally{event.returnValue=permit;}
  });
  try{await entry.ready;}catch(e){if(worker)worker.destroy();else{this.window.contentView.removeChildView(view);wc.close();}throw e;}
  this.tabs.set(entry.id,entry);this.views.set(profile.id,entry);
  this.layout();
  return entry;
 }
 static downloadGuards=new WeakSet();
 tabState(){return [...this.tabs.values()].filter(t=>!t.wc.isDestroyed()).map(t=>({id:t.id,profileId:t.profile.id,title:t.loginPage?.verificationKey?'平台安全验证':t.loginPage?'平台登录':t.wc.getTitle()||(t.loading?'加载中':'新标签'),url:t.loading?t.targetUrl:t.wc.getURL(),active:this.views.get(t.profile.id)===t,manualEditor:t.manualEditor,platformLogin:!!t.loginPage,platformVerification:!!t.loginPage?.verificationKey,loading:!!t.loading,notice:t.notice,error:t.error}));}
 async beginLink(profile,url,{fresh=false,whenReady,notice='',manualEditor=false,activate=true,platformLogin=false,verificationKey=''}={}){
  if(manualEditor)ensure(!this.background&&!profile.temporary&&!profile.archived&&isCreatorEditorEntry(profile.platform,url),'creator_editor_url','请选择本人平台账号的官方编辑页。');
  else assertReadNavigation(url);
  const destination=allowedURL(url,profile.platform,{testOrigin:this.testOrigin,homeUrl:profile.homeUrl}).href;
  return this.editTabs(async()=>{
   const previous=this.views.get(profile.id);
   const tabs=[...this.tabs.values()].filter(t=>t.profile.id===profile.id&&!t.wc.isDestroyed());
   let entry=!fresh&&tabs.find(t=>t.manualEditor===manualEditor&&(platformLogin?t.loginPage?.verificationKey===verificationKey:
    !t.loginPage&&!t.error&&(manualEditor?isCreatorEditorURL(profile.platform,t.loading?t.targetUrl:t.wc.getURL()):(t.loading?t.targetUrl===destination:t.wc.getURL()===destination))));
   if(!entry&&verificationKey&&!fresh)entry=tabs.find(t=>!t.manualEditor&&!t.loginPage&&!t.error&&t.wc.getURL()===destination);
   const same=!!entry&&!entry.error;
   if(!entry){
    entry=!fresh&&tabs.find(t=>t.manualEditor===manualEditor&&!t.loading&&t.wc.getURL()==='about:blank');
    if(!entry){ensure(tabs.length<12,'tab_limit','此账号已打开 12 个标签，请先关闭一个标签。');entry=await this.createTab(profile,{manualEditor});}
   }
   if(platformLogin)entry.loginPage??={verificationKey,destination};
   if(activate){this.views.set(profile.id,entry);this.active=profile.id;}
   else if(previous)this.views.set(profile.id,previous);
   this.layout();
   if(platformLogin&&same&&!whenReady)return {tabId:entry.id,url:entry.loading?entry.targetUrl:entry.wc.getURL()};
   const revision=entry.revision=(entry.revision||0)+1;
   const alive=()=>this.tabs.get(entry.id)===entry&&!entry.wc.isDestroyed()&&entry.revision===revision;
   const notify=()=>{if(alive())this.onChange(profile.id,{tabsChanged:true});};
   const bound=Object.create(this);
   bound.get=async()=>{ensure(alive(),'tab_closed','标签已关闭或导航已更新。');return entry;};
   entry.targetUrl=destination;entry.error='';entry.notice=notice;
   if(!same){
    entry.loading=true;
    entry.load=deadline(entry.wc.loadURL(destination),this.config.navigationTimeoutMs,()=>{if(alive())entry.wc.stop();}).catch(error=>{
     if(platformLogin&&alive()&&error.code==='ERR_ABORTED'){
      // Some official login documents attempt to open their mobile app after the HTTPS page commits.
      const committed=entry.wc.getURL();
      if(URL.canParse(committed)&&new URL(committed).origin===new URL(destination).origin)return;
     }
     throw error;
    });
   }
   Promise.resolve(entry.load).then(async()=>{
    if(!alive())return;entry.loading=false;notify();
    if(whenReady){const message=await whenReady(bound,()=>alive()&&this.views.get(profile.id)===entry&&this.active===profile.id);if(alive())entry.notice=message||'';}
   }).catch(e=>{if(alive())entry.error=e.code==='tab_closed'?'':e.message||'网页加载失败';}).finally(()=>{if(alive()){entry.loading=false;entry.load=null;notify();}});
   notify();return {tabId:entry.id,url:destination};
  });
 }
 async newTab(profile,url=profile.homeUrl||platformHome(profile.platform)){
  return (await this.beginLink(profile,url,{fresh:true})).tabId;
 }
 openCreatorEditor(profile,url){return this.beginLink(profile,url,{manualEditor:true,fresh:true});}
 readTab(profile,entry,{canRead}={}){
  const url=entry.wc.getURL();
  if(canRead&&!canRead(url))return {url:url==='about:blank'?'':url,comments:[]};
  const bound=Object.create(this);
  bound.get=async()=>{ensure(this.tabs.get(entry.id)===entry&&!entry.wc.isDestroyed(),'tab_closed','标签已关闭。');return entry;};
  return bound.read(profile);
 }
 async selectTab(profile,tabId,options){
  const active=await this.editTabs(()=>{
   const entry=this.tabs.get(tabId);ensure(entry?.profile.id===profile.id,'tab_missing','标签不存在。');
   this.views.set(profile.id,entry);this.active=profile.id;this.layout();return entry;
  });
  return this.readTab(profile,active,options);
 }
 async closeTab(profile,tabId,options){
  const active=await this.editTabs(async()=>{
   const entry=this.tabs.get(tabId);ensure(entry?.profile.id===profile.id,'tab_missing','标签不存在。');
   if(entry.worker)entry.worker.destroy();else{this.window.contentView.removeChildView(entry.view);entry.wc.close();}this.tabs.delete(tabId);
   if(this.views.get(profile.id)===entry){
    this.views.delete(profile.id);const next=[...this.tabs.values()].find(t=>t.profile.id===profile.id);
    if(next)this.views.set(profile.id,next);else await this.createTab(profile);
   }
   this.layout();return this.views.get(profile.id);
  });
  return this.readTab(profile,active,options);
 }
 async select(profile){await this.get(profile);this.active=profile.id;this.layout();}
 layout(bounds){
  if(this.background)return;
  // A hidden browser pane reports a zero rect. Keep a usable viewport for background reads.
  if(bounds)this.bounds=bounds.width>0&&bounds.height>0?bounds:{...this.bounds,visible:false};
  const b=this.bounds, win=this.window.getContentBounds();
  const x=Math.max(0,Math.min(Math.round(b.x),win.width)), y=Math.max(0,Math.min(Math.round(b.y),win.height));
  const width=Math.max(0,Math.min(Math.round(b.width),win.width-x)), height=Math.max(0,Math.min(Math.round(b.height),win.height-y));
  for(const entry of this.tabs.values()){const {view,profile}=entry;
   view.setBounds({x,y,width,height});
   view.setVisible(profile.id===this.active&&this.views.get(profile.id)===entry&&b.visible!==false&&width>0&&height>0);
  }
 }
 async evaluate(profile,fn,arg,{requireOrigin,beforeExecute}={}){
  const entry=await this.get(profile),{wc,manualEditor}=entry;ensure(!wc.isDestroyed(),'browser_closed','浏览器已关闭。');
  ensure(!manualEditor,'creator_editor_manual','官方创作标签仅支持本人手工编辑。');
  const call=`(${fn.toString()})(${JSON.stringify(arg)})`;
  const script=requireOrigin?`location.origin===${JSON.stringify(requireOrigin)} ? ${call} : ({ok:false,error:{code:'page_changed',message:'页面站点已改变，请重新读取。'}})`:call;
  beforeExecute?.();
  const doc=entry.readingOriginal;
  if(doc&&this.background&&[searchControls,extractPage,inspectSocial,inspectPostLinks,inspectCollectionControls].includes(fn)){
   const same=()=>!wc.isDestroyed()&&wc.mainFrame===doc.frame&&wc.getURL()===doc.url;
   const requireDocument=(stage,value=true)=>{
    if(value&&same())return;
    const error=new RpaError('page_changed','原帖页面已变化。');
    error.readDiagnostics={stage,inspection:fn.name,frameChanged:wc.isDestroyed()||wc.mainFrame!==doc.frame,
     locationChanged:wc.isDestroyed()||wc.getURL()!==doc.url,documentUnavailable:!value};
    throw error;
   };
   requireDocument('before_access');
   if(fn===inspectCollectionControls||fn===searchControls){
    const proof=await deadline(originalAccess(doc.frame,profile.platform,doc.url),this.config.actionTimeoutMs);
    requireDocument('account_check');
    const gate=proof?.gate||(proof?.owner&&proof.owner!==doc.owner?'profile_changed':null);
    if(gate&&fn===searchControls)return {gate};
    ensure(!gate,gate,'原帖账号或访问状态已变化。');
    requireDocument('account_unconfirmed',Boolean(proof?.owner||(doc.verifiedSession&&proof?.body)));
   }
   requireDocument('before_read');
   const value=await deadline(doc.frame.executeJavaScript(`location.href===${JSON.stringify(doc.url)} ? (${script}) : null`),this.config.actionTimeoutMs);
   requireDocument('after_read',value);return value;
  }
  return deadline(wc.executeJavaScript(script,true),this.config.actionTimeoutMs);
 }
 async dom(profile,step,options){const value=await this.evaluate(profile,domOperation,step,options);if(!value.ok)throw new RpaError(value.error?.code||'browser_action',value.error?.message||'页面操作失败。');if(value.gate&&step.action!=='read')throw new RpaError(value.gate,'平台需要登录或验证，请在内置浏览器处理。');return value;}
 async open(profile,url,{activate=true,expectedPostId,signal,navigationOnly=false}={}){
  assertReadNavigation(url);
  allowedURL(url,profile.platform,{testOrigin:this.testOrigin,homeUrl:profile.homeUrl});
  if(activate)await this.select(profile);
  const entry=await this.get(profile),{wc,manualEditor}=entry;
  ensure(!manualEditor,'creator_editor_manual','请在普通浏览标签中打开网页。');
  if(!activate)this.layout();
  entry.readingOriginal=null;
  if(this.background&&expectedPostId&&postIdentity(profile.platform,url)===expectedPostId){
   if(profile.platform==='douyin'&&!entry.verifiedDouyinOwner){
    // The video page does not always show a usable self ID. Verify the
    // account on its own official page in this same reader and session first.
    let account;
    try{({profile:account}=await this.readDouyinSelf(profile,{signal,forSearch:true}));}
    catch(error){
     const code={profile_login:'login_required',profile_gate:'verification_required',profile_identity:'browser_timeout',search_owner_loading:'browser_timeout'}[error.code];
     if(code){
      const failure=new RpaError(code,error.message);
      failure.readDiagnostics={stage:'douyin_account',reason:error.code};
      throw failure;
     }
     throw error;
    }
    const hasIdPair=profile.publicId&&account?.publicId;
    const bound=profile.publicId||profile.publicHandle;
    const hasHandlePair=profile.publicHandle&&account?.publicHandle;
    if(bound&&!hasIdPair&&!hasHandlePair){
     const error=new RpaError('browser_timeout','抖音本人资料尚未完整加载。');
     error.readDiagnostics={stage:'douyin_account',reason:'missing_comparable_identity'};
     throw error;
    }
    const sameAccount=hasIdPair?profile.publicId===account.publicId:
     hasHandlePair?profile.publicHandle===account.publicHandle:!bound&&!!(account?.publicId||account?.publicHandle);
    ensure(sameAccount,'profile_changed','无法核实原帖使用的抖音账号。');
    entry.verifiedDouyinOwner=account.publicId||profile.publicId||account.publicHandle;
   }
   return navigateOriginal(entry,profile,url,expectedPostId,()=>this.read(profile),{timeout:this.config.navigationTimeoutMs,signal});
  }
  try{await deadline(wc.loadURL(url),this.config.navigationTimeoutMs,()=>wc.stop());}
  catch(error){throw new RpaError(error.code||'navigation_failed',`网页加载失败（${error.errno??error.code??'连接中断'}），请检查当前平台后重试。`);}
  // Callers using this mode must verify access and document identity before reading any data.
  if(navigationOnly){signal?.throwIfAborted();return {url:wc.getURL()};}
  await pause(1200);
  return this.read(profile);
 }
 async extensions(profile){const {ses}=await this.get(profile);return (profile.extensions||[]).map(e=>({...e,loaded:!!ses.extensions.getExtension(e.id)}));}
 async loadExtension(profile,directory){
  ensure(!profile.temporary,'extension_session','插件需要持久会话。');
  ensure(path.isAbsolute(directory),'extension_path','请选择插件的本地绝对路径。');
  const folder=await fs.realpath(directory).catch(()=>null);ensure(folder,'extension_path','插件目录不存在。');
  let manifest;try{manifest=JSON.parse(await fs.readFile(path.join(folder,'manifest.json'),'utf8'));}catch{}
  ensure(manifest&&[2,3].includes(manifest.manifest_version)&&manifest.name,'extension_manifest','目录中需要有效的 manifest.json。');
  const {ses}=await this.get(profile);
  let live;try{live=await ses.extensions.loadExtension(folder,{allowFileAccess:false});}catch{throw new RpaError('extension_load','插件加载失败，可能使用了当前浏览器不支持的扩展接口。');}
  profile.extensions??=[];let row=profile.extensions.find(e=>e.id===live.id||e.path===folder);
  if(!row){row={};profile.extensions.push(row);}
  Object.assign(row,{id:live.id,name:live.name,version:live.version,path:folder,enabled:true,error:'',permissions:manifest.permissions||[]});
  return {...row,loaded:true};
 }
 async removeExtension(profile,extensionId){const {ses}=await this.get(profile);const row=profile.extensions?.find(e=>e.id===extensionId);ensure(row,'extension_missing','该账号没有此插件。');ses.extensions.removeExtension(extensionId);row.enabled=false;return {removed:true};}
 async history(profile,direction){
  ensure(['back','forward','reload'].includes(direction),'browser_history','请选择后退、前进或刷新。');const {wc}=await this.get(profile);
  if(direction==='reload'){wc.reload();return;}
  const history=wc.navigationHistory;
  ensure(direction==='back'?history.canGoBack():history.canGoForward(),'browser_history','没有可返回的页面。');
  if(direction==='back')history.goBack();else history.goForward();
 }
 async read(profile,{includeComments=true,commentPostId}={}){const entry=await this.get(profile),{wc,manualEditor}=entry;const url=wc.getURL();if(manualEditor||!url||url==='about:blank')return {url:manualEditor?url:'',title:manualEditor?'官方创作页':'',text:'',comments:[],items:[],gate:null,coverage:{loaded:0,all_comments_verified:false}};
  allowedURL(url,profile.platform,{testOrigin:this.testOrigin,homeUrl:profile.homeUrl});
  const actualPlatform=platformForProfile(profile,url);
  const notice=actualPlatform==='web'?{}:await this.evaluate(profile,searchControls,{platform:actualPlatform,gateOnly:true});
  if(notice?.gate)return {source:'live_browser_dom',url,title:wc.getTitle(),text:'',items:[],links:[],posts:[],comments:[],gate:notice.gate,gate_text:searchGateText[notice.gate],writeNotice:notice.writeNotice,coverage:{loaded:0,all_comments_verified:false},capturedAt:new Date().toISOString()};
  // The bounded social reader supplies the returned comments. The general
  // extractor still supplies page metadata, including the displayed total.
  const socialProfile=profile.platform==='xhs'||profile.platform==='douyin';
  const commentDocument=socialProfile&&Boolean(commentPostId)&&postIdentity(profile.platform,url)===commentPostId;
  const page=await this.evaluate(profile,extractPage,{platform:profile.platform,requestedURL:url,comments:!socialProfile,includePresentation:false,readinessOnly:commentDocument,isSearch:/search/.test(url),access_mode:'authorized_browser'});
  const social=profile.platform==='web'?{comments:[]}:await this.evaluate(profile,inspectSocial,{platform:profile.platform,limit:includeComments?this.config.maxCommentCount:0});
  const searchOnly=publicSearchQuery(profile.platform,url)!==null;
  const posts=profile.platform==='web'||commentDocument?[]:await this.evaluate(profile,inspectPostLinks,{platform:profile.platform,searchOnly,xhsNoteCards:actualPlatform==='xhs'&&searchOnly});
  const searchSurface=searchOnly&&!posts.length&&!page.gate?await this.evaluate(profile,inspectSearchSurface):undefined;
  const searchEntry=actualPlatform==='xhs'&&/^https:\/\/www\.xiaohongshu\.com\/explore\/?(?:\?[^#]*)?$/u.test(url)&&!page.gate
   ? (await this.evaluate(profile,inspectXhsSearchSuggestion,{query:'',action:'inspect'}))?.entry : undefined;
  const isRenderedDouyin=actualPlatform==='douyin'&&isDouyinDetail(page,url,publicPostId('douyin',url));
  const body=social.noteBody||(isRenderedDouyin?page.post.text?.trim():null);
  const bodyId=body&&postIdentity(profile.platform,social.documentURL);
  const originalContent=bodyId&&bodyId===postIdentity(profile.platform,url)?{postId:bodyId,text:body}:null;
  if(postIdentity(profile.platform,url))ensure(wc.getURL()===url&&social.documentURL===url,'page_changed','读取期间原帖已变化。');
  const metadataId=page.post&&postIdentity(profile.platform,page.post.url);
  const capturedAt=new Date().toISOString();
  const publishedMetadata=page.post?.published?.iso||(isRenderedDouyin?page.post.published?.raw:null);
  const publishedMs=commentTimestamp({publishedAt:social.notePublishedAt||publishedMetadata,time:social.notePublished},capturedAt);
  const engagement=page.post?.engagement||{},metrics={...social.noteMetrics},metricSources={};
  for(const key of Object.keys(metrics))metricSources[key]='original_page_state';
  for(const [key,metric] of Object.entries(engagement)){
   if(!Number.isFinite(metric?.value)||metric.value<0||metric.approximate&&Object.hasOwn(metrics,key))continue;
   metrics[key]=metric.value;metricSources[key]=metric.source||'original_detail_dom';
  }
  if(isRenderedDouyin)for(const [key,value] of Object.entries(social.detailMetrics||{})){
   metrics[key]=value;metricSources[key]='original_detail_dom';
  }
  const authorName=isRenderedDouyin?douyinOriginalAuthorName(social.noteAuthor?.name):actualPlatform==='xhs'?social.noteAuthor?.name:'';
  const postMetadata=metadataId&&metadataId===postIdentity(profile.platform,url)&&page.post&&!social.postUnconfirmed?{
   postId:metadataId,publishedAt:publishedMs!=null?new Date(publishedMs).toISOString():null,
   publishedSource:social.notePublishedAt?'original_page_state':publishedMetadata?'original_page_metadata':social.notePublished?'original_page_date':null,
   ...(social.notePublished?{publishedText:social.notePublished}:{}),
   ...(authorName?{author:{...social.noteAuthor,name:authorName}}:{}),
   ...(social.noteRegion?{ipLocation:social.noteRegion}:{}),
   metrics,metricSources
  }:null;
  const coverage={...(page.comments_coverage||page.post?.comments_coverage),loaded:social.comments.length,all_comments_verified:false};
  if(postMetadata&&Number.isSafeInteger(metrics.comments)){
   coverage.displayed_total=metrics.comments;
   if(isRenderedDouyin&&social.detailCommentCountExact)coverage.displayed_total_exact=true;
  }
  if(socialProfile)coverage.batches=social.comments.length?1:0;
  const text=commentDocument?originalContent?.text:page.text;
  const document=entry.readingOriginal;
  const sessionAccount=isRenderedDouyin&&document?.verifiedSession&&document.frame===wc.mainFrame&&document.url===url?document.owner:null;
  return {source:'live_browser_dom',url,title:social.noteTitle||page.title||page.post?.title||wc.getTitle(),...(originalContent?{originalContent}:{}),...(postMetadata?{postMetadata}:{}),...(social.postUnconfirmed?{postUnconfirmed:true}:{}),text:text?.slice(0,20000)||'',items:page.items?.slice(0,80)||[],links:page.links?.slice(0,100)||[],posts,searchSurface,searchEntry,comments:social.comments,commentDocumentTime:social.commentDocumentTime,commentWindow:social.commentWindow,accountId:social.accountId||sessionAccount,accountName:social.accountName,gate:page.gate,gate_text:page.gate_text||searchGateText[page.gate],writeNotice:notice?.writeNotice,login_notice:page.login_notice,coverage,capturedAt:new Date().toISOString()};
 }
 async comments(profile,expand=true,{postId,signal,checkAccess,hadComments=false}={}){
  const read=()=>this.read(profile,{commentPostId:postId});
  let page=await read();
  if(!expand||page.gate)return page;
  if(!['xhs','douyin'].includes(profile.platform)){
   await this.evaluate(profile,expandPage,{platform:profile.platform,comments:true});await pause(700);return this.read(profile);
  }
  const url=page.url;
  if(postId&&snapshotPostIdentity(profile.platform,page)!==postId)return page;
  let requested=false,panel;
  for(let attempt=0;attempt<6;attempt++){
   if(signal?.aborted||page.gate||page.url!==url)return page;
   checkAccess?.();
   const action=page.comments.length?'expand':requested?'inspect':'open';
   panel=await this.collectionControls(profile,action,url,page.commentDocumentTime);
   if(panel.changed)return read();
   requested||=panel.opened;
   if(page.comments.length){
    if(panel.expanded){await pause(500);page=await read();}
    break;
   }
   if(panel.ambiguous||!panel.loading&&(panel.end||panel.empty&&!expectsCommentRows(page,hadComments))||attempt===5)break;
   await pause(400);page=await read();
  }
  return {...page,commentPanel:panel};
 }
 async preferLatest(profile,expectedURL,expectedDocumentTime){
  const {ordering,changed}=await this.collectionControls(profile,'latest',expectedURL,expectedDocumentTime);
  if(changed)return {changed:true};
  if(ordering?.requestedClick)await this.collectionPause();
  return ordering||{requested:'latest',applied:false,label:'平台默认顺序；列表按已读取时间排序'};
 }
 async collectionControls(profile,action='expand',expectedURL,expectedDocumentTime,ack,attemptedReplies){return this.evaluate(profile,inspectCollectionControls,{platform:profile.platform,action,expectedURL,expectedDocumentTime,ack,attemptedReplies});}
 async collectionPause(){return pause(this.config.browseDelayMs);}
 async verifySearchSession(profile,signal){
  ensure(!(await this.get(profile)).manualEditor,'creator_editor_manual','请在普通浏览标签中搜索。');
  return verifySearchSession(this,profile,signal);
 }
 async verifyWorkspaceIdentity(profile,signal){
  ensure(this.background,'verification_context','请通过后台账号核验执行。');
  return verifyWorkspaceIdentity(this,profile,signal);
 }
 async observeLoginTab(profile,tabId){
  const entry=this.tabs.get(tabId),login=entry?.loginPage;
  const current=()=>login&&entry.profile.id===profile.id&&this.tabs.get(tabId)===entry&&!entry.wc.isDestroyed();
  if(!current()||entry.loading&&!login.verificationKey)return {status:'waiting'};
  const allowLoginControl=this.views.get(profile.id)===entry&&this.active===profile.id&&entry.view?.getVisible();
  const {wc}=entry,frame=wc.mainFrame,url=wc.getURL(),platform=profile.platform;
  if(!URL.canParse(url)||new URL(url).origin!==new URL(platformHome(platform)).origin)return {status:'waiting'};
  if(login.verificationKey){
   if(!allowLoginControl||!this.window.isVisible())return {status:'waiting'};
   const expected=login.destination, expectedPost=publicPostId(platform,expected),query=publicSearchQuery(platform,expected);
   const route=new URL(expected).pathname.replace(/\/$/u,''),actualPath=new URL(url).pathname.replace(/\/$/u,'');
   const self=platform==='douyin'&&route==='/user/self';
   const samePage=expectedPost?publicPostId(platform,url)===expectedPost:query?publicSearchQuery(platform,url)===query:actualPath===route;
   const proof=await deadline(frame.executeJavaScript(`(()=>{
    if(location.href!==${JSON.stringify(url)}||document.readyState==='loading')return null;
    const platform=${JSON.stringify(platform)};
    const state=(${searchControls})({platform,workDetail:true});
    if(state.gate||state.login)return {gate:state.gate||'login_required'};
    if(${self})return {ready:!!(${inspectDouyinSelf})({identityOnly:true}).profile,documentTime:performance.timeOrigin};
    if(!${samePage})return null;
    const found=(${extractPage})({platform,requestedURL:location.href,readinessOnly:true,includePresentation:false,access_mode:'authorized_browser'});
    if(found.gate)return {gate:found.gate};
    return {ready:${expectedPost? '!!found.target_present&&!!found.post?.content_present':'!!state.ready'},documentTime:performance.timeOrigin};
   })()`),Math.min(this.config.actionTimeoutMs,1600)).catch(()=>null);
   if(!current()||wc.mainFrame!==frame||wc.getURL()!==url)return {status:'waiting'};
   if(proof?.gate==='verification_required'){
    login.challengeSeen=true;delete login.clear;
    return {status:'verification'};
   }
   if(!proof?.ready||proof.gate){delete login.clear;return {status:proof?.gate||'waiting'};}
   if(login.clear?.url!==url||login.clear?.time!==proof.documentTime){
    login.clear={url,time:proof.documentTime,since:Date.now()};
   }
   if(Date.now()-login.clear.since<1000)return {status:'waiting'};
   return {status:login.challengeSeen?'verification_cleared':'verification_ready'};
  }
  const proof=await deadline(frame.executeJavaScript(`(()=>{
   if(location.href!==${JSON.stringify(url)}||document.readyState==='loading')return null;
   const platform=${JSON.stringify(platform)};
   const {gate}= (${searchControls})({platform,gateOnly:true});
   if(gate&&gate!=='login_required')return {gate};
   const visible=node=>node.getClientRects().length&&getComputedStyle(node).visibility==='visible';
   const dialog=[...document.querySelectorAll('form,[role="dialog"],.login-container,.login-modal,[data-e2e="login-modal"]')]
    .some(node=>visible(node)&&/扫码登录|验证码登录|手机号码|登录抖音|登录小红书/u.test((node.innerText||'').slice(0,300)));
   const loginRoute=platform==='xhs'&&location.pathname.replace(/\\/$/u,'')==='/website-login';
   if(dialog||loginRoute&&!!document.querySelector('input[type=tel],input[placeholder*="手机号"]'))return {login:true};
   if(platform==='douyin'){
    const identity=(${inspectDouyinSelf})({identityOnly:true}).profile;
    if(identity&&!gate)return {accountPresent:true};
   }else if(!gate&&!loginRoute){
    const {accountId}= (${inspectSocial})({platform,limit:0,fixtureIdentity:false,requireVisibleSelf:true});
    if(accountId)return {accountPresent:true};
   }
   const buttons=[...document.querySelectorAll('[data-e2e="login-button"],.login-btn')]
    .filter(node=>visible(node)&&/^(?:登录|立即登录|登录\\/注册)$/u.test(node.innerText.trim()));
   if(${!!allowLoginControl&&!login.activatedControl}&&buttons.length===1){buttons[0].click();return {activated:true};}
   return {};
  })()`),Math.min(this.config.actionTimeoutMs,1500)).catch(()=>null);
  if(!current()||wc.mainFrame!==frame||wc.getURL()!==url||!proof)return {status:'waiting'};
  if(proof.activated)login.activatedControl=true;
  if(proof.gate==='verification_required')return {status:'verification'};
  if(proof.gate)return {status:proof.gate};
  if(proof.accountPresent)return {status:'account_present'};
  return {status:proof.login?'logged_out':'waiting'};
 }
 watchLoginSession(profile,tabId,onChange){
  const entry=this.tabs.get(tabId);
  if(!entry?.loginPage||entry.profile.id!==profile.id||entry.wc.isDestroyed())return ()=>{};
  const {wc,ses}=entry,root=profile.platform==='xhs'?'xiaohongshu.com':'douyin.com';
  const authCookie=profile.platform==='xhs'?/^web_session$/u:/^(?:sessionid(?:_ss)?|sid_tt|sid_guard)$/u;
  const onCookie=(_event,cookie,_cause,removed)=>{
   const host=String(cookie.domain||'').replace(/^\./u,'');
   if(!removed&&authCookie.test(cookie.name)&&(host===root||host.endsWith('.'+root)))onChange();
  };
  const onNavigate=()=>{
   const url=wc.getURL();
   if(URL.canParse(url)&&new URL(url).origin===new URL(platformHome(profile.platform)).origin)onChange();
  };
  const onNavigateInPage=(event,_url,isMainFrame)=>{
   if(isMainFrame!==false&&event.isMainFrame!==false)onNavigate();
  };
  ses.cookies.on('changed',onCookie);
  wc.on('did-navigate',onNavigate);
  wc.on('did-navigate-in-page',onNavigateInPage);
  const close=()=>{
   ses.cookies.removeListener('changed',onCookie);
   if(!wc.isDestroyed()){
    wc.removeListener('did-navigate',onNavigate);
    wc.removeListener('did-navigate-in-page',onNavigateInPage);
    wc.removeListener('destroyed',close);
   }
  };
  wc.once('destroyed',close);
  return close;
 }
 completeLoginTab(profile,tabId){
  const entry=this.tabs.get(tabId);
  if(entry?.profile.id!==profile.id)return;
  delete entry.loginPage;
  this.onChange(profile.id,{tabsChanged:true});
 }
 async readVerificationProfile(profile){
  const entry=this.views.get(profile.id);
  const visible=()=>!this.background&&this.window.isVisible()&&this.active===profile.id&&
   this.views.get(profile.id)===entry&&entry&&!entry.wc.isDestroyed()&&!entry.manualEditor&&entry.view?.getVisible();
  ensure(visible(),'verification_tab','请在内置浏览器选择原工作账号并打开本人主页。');
  const {wc}=entry,frame=wc.mainFrame,url=wc.getURL(),platform=profile.platform;
  ensure(URL.canParse(url)&&new URL(url).origin===new URL(platformHome(platform)).origin,'verification_tab','请打开平台官方本人主页。');
  ensure(!entry.loading&&!wc.isLoadingMainFrame(),'verification_tab','请等本人主页加载完再核验。');
  const account=platform==='xhs'?`
   const {accountId:publicId}=(${inspectSocial})({platform:'xhs',limit:0,fixtureIdentity:false,requireVisibleSelf:true});
   if(!publicId||!/^\\/user\\/profile\\/[a-f\\d]{24}\\/?$/iu.test(location.pathname)||
    location.pathname.replace(/\\/$/u,'')!=='/user/profile/'+publicId)return null;
   const profile=(${inspectCustomerAccount})({platform:'xhs',authorId:publicId});
   return {publicId,publicHandle:profile.status==='verified'?profile.account:null};
   `:`return (${inspectDouyinSelf})({identityOnly:true}).profile||null;`;
  const result=await deadline(frame.executeJavaScript(`(()=>{
   if(location.href!==${JSON.stringify(url)}||document.readyState!=='complete')return null;
   const state=(${searchControls})({platform:${JSON.stringify(platform)},gateOnly:true});
   if(state.gate)return {gate:state.gate};
   ${account}
  })()`),this.config.actionTimeoutMs);
  ensure(visible()&&!wc.isDestroyed()&&wc.mainFrame===frame&&wc.getURL()===url&&!wc.isLoadingMainFrame(),'verification_tab','当前标签已变化，请重新核验。');
  if(result?.gate)throw new RpaError(result.gate,searchGateText[result.gate]||'平台仍有访问限制，请在内置浏览器处理。');
  ensure(result?.publicId||result?.publicHandle,'verification_tab','请从平台的「我」打开本人主页，加载完成后再核验。');
  return result;
 }
 async advanceXhsAuthorNotes(profile,previous,signal){
  return advanceXhsAuthorNotes(this,profile,previous,signal);
 }
 async readXhsAuthorNotes(profile,seed,signal,onSource,checkAccess){
  return readXhsAuthorNotes(this,profile,seed,signal,onSource,checkAccess);
 }
 async advanceSearchResults(profile,page,query,signal){
  const entry=await this.get(profile);
  ensure(!entry.manualEditor&&!entry.searchNavigation,'page_changed','正在使用的搜索窗口已变化。');
  const guard={query,readingResults:true,popup:'none'};
  entry.searchNavigation=guard;
  try{return await advanceSearchResults(this,profile,page,query,signal,guard);}
  finally{if(entry.searchNavigation===guard)delete entry.searchNavigation;}
 }
 releaseSearchResults(page){releaseSearchResults(page);}
 async searchPlatformPage(profile,query,signal,{requireRelevant=false,sourceNoteURL,verifiedReader=false,searchOrder='default'}={},onActivity){
  const entry=await this.get(profile),step={query,popup:'none',requireRelevant,sourceNoteURL,onActivity,searchOrder,verifiedReader:verifiedReader&&Boolean(entry.worker)};
  ensure(!entry.manualEditor,'creator_editor_manual','请在普通浏览标签中搜索。');
  const guard=(event,url,_inPlace,mainFrame)=>{
   if(mainFrame!==false&&event.isMainFrame!==false&&isXhsAiSearchURL(url||event.url)){
    step.popup='ai_search';event.preventDefault();
   }
  };
  const navigation=['will-navigate','will-redirect'];
  if(profile.platform==='xhs')for(const name of navigation)entry.wc.on(name,guard);
  entry.searchNavigation=step;
  try{return await searchPlatformPage(this,profile,query,signal,step);}
  catch(error){
   error.searchDiagnostics={...error.searchDiagnostics,popup:step.popup};
   if(error.code==='verification_required'&&!entry.wc.isDestroyed())error.verificationURL=entry.wc.getURL();
   throw error;
  }finally{
   if(profile.platform==='xhs')for(const name of navigation)entry.wc.removeListener(name,guard);
   if(entry.searchNavigation===step)delete entry.searchNavigation;
  }
 }
 async readDouyinSelf(profile,{works=false,signal,forSearch=false}={}){
  const entry=await this.get(profile),{ses}=entry;
  const reuse=forSearch&&!works&&this.background&&entry.worker&&!entry.manualEditor&&!entry.loading&&
   !entry.searchNavigation&&!entry.searchOwnerProbe;
  const probe=reuse?null:new BrowserWindow({show:false,width:1360,height:900,
   webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
  const wc=probe?.webContents||entry.wc;
  if(probe){wc.setAudioMuted(true);wc.setWindowOpenHandler(()=>({action:'deny'}));}
  else entry.searchOwnerProbe=true;
  const abort=()=>{
   if(probe&&!probe.isDestroyed())probe.destroy();
   if(reuse&&!wc.isDestroyed())wc.stop();
  };
  signal?.addEventListener('abort',abort,{once:true});
  const guard=(event,url)=>{try{const u=new URL(url);if(u.origin==='https://www.douyin.com'&&/^\/user\/(self|MS4[\w-]+)\/?$/.test(u.pathname))return;}catch{}event.preventDefault();};
  wc.on('will-navigate',guard);wc.on('will-redirect',guard);
  try{
   signal?.throwIfAborted();
   if(signal&&!works){
    const ready=await loadSearchOwnerPage(wc,signal,{profile,timeout:this.config.acquisition?.searchSessionTimeoutMs||14000,navigationMs:this.config.navigationTimeoutMs});
    if(ready.profile)return ready;
   }
   else await deadline(wc.loadURL('https://www.douyin.com/user/self'),this.config.navigationTimeoutMs,()=>{if(!wc.isDestroyed())wc.stop();});
   const script='(()=>{const check=('+searchControls.toString()+')({platform:"douyin",gateOnly:true});return check.gate?{gate:check.gate}:('+inspectDouyinSelf.toString()+')()})()';
   let observed,identity,stableSince=0,previousCount=-1;
   const until=Date.now()+8000;
   do{
    signal?.throwIfAborted();
    observed=await deadline(wc.executeJavaScript(script),this.config.actionTimeoutMs);
    signal?.throwIfAborted();
    if(observed.gate)throw new RpaError(observed.gate==='login_required'?'profile_login':observed.gate==='verification_required'?'profile_gate':observed.gate,searchGateText[observed.gate]);
    if(observed.status==='verification')throw new RpaError('profile_gate','抖音需要验证，请在内置浏览器的本人主页完成验证后重试。');
    if(observed.status==='login')throw new RpaError('profile_login','请在内置浏览器登录抖音后重试。');
    if(observed.profile){
     if(identity&&identity!==observed.profile.publicHandle)throw new RpaError('profile_changed','读取期间抖音账号发生变化。');
     identity=observed.profile.publicHandle;
     if(!works&&(signal||observed.profile.works!==null)||observed.inventory?.complete)return observed;
     const count=observed.inventory?.notes.length;
     if(works&&count>0){
      if(count!==previousCount){stableSince=Date.now();previousCount=count;}
      if(Date.now()-stableSince>1200)return observed;
      await wc.executeJavaScript("document.querySelector('[data-e2e=user-post-list] li:last-child')?.scrollIntoView({block:'nearest'})");
     }
    }
    await pause(250);
   }while(Date.now()<until);
   if(observed?.profile)return observed;
   throw new RpaError(observed?.status==='login'?'profile_login':'profile_identity',observed?.status==='login'?'请在内置浏览器登录抖音后重试。':'抖音本人资料尚未加载，请打开本人主页后重试。');
  }finally{
   signal?.removeEventListener('abort',abort);
   if(!wc.isDestroyed()){wc.removeListener('will-navigate',guard);wc.removeListener('will-redirect',guard);}
   if(probe&&!probe.isDestroyed())probe.destroy();
   if(reuse)delete entry.searchOwnerProbe;
  }
 }
 async resolveAccount(profile){
  if(profile.platform!=='douyin')return null;
  const {ses}=await this.get(profile);
  const probe=new WebContentsView({webPreferences:{session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,backgroundThrottling:false}}),wc=probe.webContents;
  // Douyin delays the profile identity until its page is actually presented.
  // Briefly show the self page in the same browser area, leaving the target
  // work loaded below it, then remove this view before any reply interaction.
  probe.setBounds({...this.bounds});this.window.contentView.addChildView(probe);probe.setVisible(this.bounds.visible===true);
  wc.setAudioMuted(true);wc.setWindowOpenHandler(()=>({action:'deny'}));
  const guard=(e,url)=>{try{const u=allowedURL(url,'douyin');if(u.hostname!=='www.douyin.com'||!/^\/user\/(self|MS4[A-Za-z0-9_-]+)\/?$/.test(u.pathname))e.preventDefault();}catch{e.preventDefault();}};
  wc.on('will-navigate',guard);wc.on('will-redirect',guard);
  try{
   await deadline(wc.loadURL('https://www.douyin.com/user/self'),this.config.navigationTimeoutMs,()=>wc.stop());
   for(let i=0;i<12;i++){const s=await deadline(wc.executeJavaScript(`(${inspectSocial.toString()})({platform:'douyin',limit:0,selfProbe:true})`),this.config.actionTimeoutMs);if(s.accountId)return s.accountId;await pause(500);}
   return null;
  }finally{this.window.contentView.removeChildView(probe);if(!wc.isDestroyed())wc.close();this.layout();}
 }
 async profileMetrics(profile,owner){
  const page=await this.open(profile,'https://www.xiaohongshu.com/user/profile/'+encodeURIComponent(owner),{activate:false});
  ensure(!page.gate,'profile_gate','请在浏览器完成平台验证。');
  return this.evaluate(profile,expected=>{
   if(location.pathname!=='/user/profile/'+expected)return {};
   const n=v=>{const s=String(v||'').replaceAll(',',''),x=parseFloat(s);return Number.isFinite(x)?Math.round(x*(s.includes('万')?10000:s.includes('亿')?100000000:1)):null;};
   const result={};for(const item of document.querySelectorAll('.user-interactions .count,.data-info,.user-info .interactions .count')){
    const parent=item.closest('.data-info')||item.parentElement,label=parent?.innerText||'';
    if(label.includes('粉丝'))result.followers=n(item.innerText);else if(label.includes('关注'))result.following=n(item.innerText);
   }
   return Object.fromEntries(Object.entries(result).filter(([,v])=>v!==null));
  },owner);
 }
 async scroll(profile,steps=1,onStep=()=>{},{commentURL,expectedDocumentTime,ack}={}){
  ensure(Number.isInteger(steps)&&steps>=1&&steps<=this.config.maxBrowseSteps,'invalid_steps','浏览步数应为 1–5。');
  // On comment paging the caller has already read this document. Recheck the
  // site and document before moving, and read the actual comments afterwards.
  const probeOnly=!!commentURL&&Number.isFinite(expectedDocumentTime);
  const commentPostId=probeOnly?postIdentity(profile.platform,commentURL):null;
  const read=()=>this.read(profile,{commentPostId});
  const observations=[];let page=await this.read(profile,{includeComments:!probeOnly,commentPostId});
  if(probeOnly&&!page.gate&&page.url!==commentURL)page=await read();
  for(let i=0;i<steps;i++){
   if(page.gate||(commentURL&&page.url!==commentURL))break;
   if(commentURL&&Number.isFinite(expectedDocumentTime)&&page.commentDocumentTime!==expectedDocumentTime)
    return {...page,postUnconfirmed:true,comments:[]};
   const movement=commentURL?await this.collectionControls(profile,'scroll',commentURL,expectedDocumentTime,ack):
    await this.evaluate(profile,scrollPage,{platform:profile.platform,comments:page.comments.length>0});
   if(movement.changed){page=await read();return {...page,postUnconfirmed:true,comments:[]};}
   await pause(this.config.browseDelayMs);
   page=await read();
   if(commentURL&&Number.isFinite(expectedDocumentTime)&&page.commentDocumentTime!==expectedDocumentTime)
    return {...page,postUnconfirmed:true,comments:[]};
   observations.push(movement);
   await onStep(page,i+1);
   if(movement.at_bottom)break;
  }
  return {...page,browse:{requested:steps,completed:observations.length,observations}};
 }
 async replyEditor(profile,comment){
  const editor=await this.evaluate(profile,locateEditor,{});ensure(editor.ok,'editor_unavailable',editor.reason);
  if(comment){
   const {wc}=await this.get(profile),fixture=this.testOrigin&&new URL(wc.getURL()).origin===this.testOrigin;
   const normalize=s=>String(s||'').replace(/[\s\u200b]+/gu,' ').trim(),author=normalize(comment.author);
   const context=editor.replyContext;
   const verified=context?normalize(context.label).replace(/^回复\s*/u,'').replace(/[:：]$/u,'').trim()===author&&normalize(context.text)===normalize(comment.text)&&(!context.commentId||context.commentId===comment.id):normalize(editor.placeholder).replace(/^回复\s*/u,'').replace(/[:：]$/u,'').trim()===author;
   ensure(fixture||(author&&verified),'reply_target_unverified','回复输入框的目标作者或原评论未通过核验，已停止发送。请在平台中检查回复对象。');
  }
  return editor;
 }
 async focusReply(profile,comment){ensure(comment.replySelector,'reply_unavailable','当前评论未显示可定位的回复入口。');await this.dom(profile,{action:'click',selector:comment.replySelector});for(let i=0;i<6;i++){await pause(400);const editor=await this.evaluate(profile,locateEditor,{});if(editor.ok)return this.replyEditor(profile,comment);}return this.replyEditor(profile,comment);}
 async fill(profile,text,comment){
  const editor=await this.replyEditor(profile,comment);
  if(editor.nativeInput){
   await this.dom(profile,{action:'native_prepare',kind:'type',selector:editor.selector});
   await this.evaluate(profile,()=>{const node=document.querySelector('[data-rpa-editor="current"]');node.focus();const range=document.createRange();range.selectNodeContents(node);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);});
   const {wc}=await this.get(profile);await wc.insertText(text);await pause(500);
   const actual=await this.evaluate(profile,()=>document.querySelector('[data-rpa-editor="current"]')?.innerText);
   ensure(actual?.trim()===text.trim(),'input_unverified','编辑器未保留预期回复内容，已停止发送。');
  }else await this.dom(profile,{action:'type',selector:editor.selector,text});
  const button=await this.evaluate(profile,locateSend,{});ensure(button.ok,'send_unavailable',button.reason);return button;
 }
 async prepareSubmit(profile,button,comment){
  await this.replyEditor(profile,comment);
  // Douyin's floating player covers the viewport center after scrolling to
  // comments. Move the actual button above it; retain Luz-Crawl hit testing.
  if(button.method==='douyin_composer_arrow')await this.dom(profile,{action:'scroll',selector:button.selector,into_view:true,block:'start'});
  await this.dom(profile,{action:'native_prepare',kind:'click',selector:button.selector,scroll_target:button.method!=='douyin_composer_arrow'});
 }
 async submit(profile,button,comment,beforeExecute){await this.prepareSubmit(profile,button,comment);await this.dom(profile,{action:'click',selector:button.selector,scroll_target:false},{beforeExecute});await pause(1800);return this.read(profile);}
 async ownedComments(profile,noteId,expand,{privateNote=false}={}){
  ensure(/^[0-9a-f]{24}$/i.test(noteId),'creator_note','笔记 ID 无效。');
  const home=this.testOrigin&&this.testOrigin!=='http://127.0.0.1:1'?this.testOrigin+'/explore':platformHome('xhs');
  await this.open(profile,home,{activate:false});
  const self=await this.evaluate(profile,()=>{const a=[...document.querySelectorAll('a[href*="/user/profile/"]')].find(x=>x.innerText.trim()==='我'&&x.closest('ul,nav,aside')?.querySelector('a[href*="/notification"]'));return a?.href||null;});
  ensure(self,'creator_public_owner','未找到已登录网页中的“我”入口。');
  await this.open(profile,self,{activate:false});
  let href;
  for(let i=0;i<12&&!href;i++){
   if(privateNote&&i===3)await this.evaluate(profile,()=>{
    const tabs=[...document.querySelectorAll('[role=tab],.user-page .tab-item,#userPageContainer .tab-item')].filter(t=>t.getClientRects().length&&/^(私密|仅自己可见)$/.test(t.innerText.trim()));
    if(tabs.length===1&&tabs[0].getAttribute('aria-selected')!=='true')tabs[0].click();
   });
   href=await this.evaluate(profile,id=>{
    const name=location.pathname.replace(/\/$/,'')+'/'+id;
    const link=[...document.querySelectorAll('.note-item a.cover,.note-item a[href]')].find(a=>{
     const url=new URL(a.href);return url.origin===location.origin&&(url.pathname===name||url.pathname==='/explore/'+id);
    });
    if(!link){const tail=[...document.querySelectorAll('.note-item')].at(-1);tail?.scrollIntoView({block:'end'});}
    return link?.href||null;
   },noteId);
   if(!href)await pause(350);
  }
  ensure(href,'creator_public_note','本人主页尚未展示这篇笔记，稍后再读取评论。');
  await this.open(profile,href,{activate:false});
  let result=await this.comments(profile,expand);
  if(expand&&!result.gate){
   for(let i=0;i<8;i++){if(!await this.evaluate(profile,expandReplies,{}))break;await pause(400);}
   result=await this.read(profile);
  }
  if(!result.accountId&&!result.gate){await pause(450);result=await this.read(profile);}
  ensure(!result.gate,'creator_public_gate','公开笔记页面要求登录、验证或暂时无法浏览。');
  const authorId=await this.evaluate(profile,id=>{
   if(location.pathname.split('/').filter(Boolean).at(-1)!==id)return null;
   const authors=new Set([...document.querySelectorAll('#noteContainer .author-wrapper a[href*="/user/profile/"]')].filter(a=>!a.closest('.comment-item')).map(a=>new URL(a.href).pathname.split('/')[3]).filter(Boolean));
   return authors.size===1?[...authors][0]:null;
  },noteId);
  ensure(result.accountId&&new URL(self).pathname.split('/')[3]===authorId&&authorId===result.accountId,'creator_public_owner','网页账号与笔记作者不一致。');
  const unreadThreads=await this.evaluate(profile,()=>[...document.querySelectorAll('#noteContainer .parent-comment')].filter(el=>[...el.querySelectorAll('.show-more,.more,.expand,[class*="show-more"],button,span')].some(n=>n.getClientRects().length&&/^(?:展开|查看|更多).{0,12}回复$/.test(n.innerText?.trim()))).map(el=>{const n=el.querySelector(':scope > .comment-item');return n?.getAttribute('data-comment-id')||n?.getAttribute('data-id')||n?.id;}).filter(Boolean));
  return {...result,authorId,unreadThreads};
 }
 async screenshot(profile){
  const {wc}=await this.get(profile),capture=await wc.capturePage();
  ensure(!capture.isEmpty(),'capture_pending','请在内置浏览器显示当前标签，待网页呈现后再截图。');
  return capture.toPNG();
 }
 async closeProfileTabs(profile){const entries=[...this.tabs.values()].filter(t=>t.profile.id===profile.id);if(!entries.length)return;for(const record of entries){if(record.worker){if(!record.worker.isDestroyed())record.worker.destroy();}else{this.window.contentView.removeChildView(record.view);record.wc.close();}this.tabs.delete(record.id);}this.views.delete(profile.id);const {ses}=entries[0];if(profile.temporary){await ses.clearStorageData();await ses.clearCache();}else{ses.flushStorageData();await ses.cookies.flushStore();}if(this.active===profile.id)this.active=null;}
 close(profile){return this.editTabs(()=>this.closeProfileTabs(profile));}
 closeAll(){return this.editTabs(async()=>{for(const item of [...this.views.values()])await this.closeProfileTabs(item.profile);});}
}
