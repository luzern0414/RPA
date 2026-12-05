import {RpaError,searchURL,isXhsAiSearchURL} from './policy.mjs';
import {inspectPostLinks,inspectSocial} from './social-dom.mjs';
import {publicSearchQuery,publicPostId,xhsNoteSearchQuery} from './post-identity.mjs';

// These probes run in the current visible site document.
export function inspectXhsCompositeSearch(){
 if(location.origin!=='https://www.xiaohongshu.com'||!/^\/explore\/?$/u.test(location.pathname)||location.hash)return false;
 const visible=n=>!n.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(n).visibility==='visible'&&[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 if([...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],#noteContainer')].some(visible))return false;
 const containers=[...document.querySelectorAll('.wendian-wrapper.search-input')].filter(root=>visible(root)
  &&[...root.querySelectorAll('.xhs-single-line-row-with-reference textarea.textarea')].some(n=>visible(n)&&!n.readOnly&&!n.disabled)
  &&[...root.querySelectorAll('.wendian-btn')].some(visible));
 if(!containers.length)return false;
 // Leave the normal search submission to the existing form when it is available.
 const inputs=[...document.querySelectorAll('input[type="search"],input#search-input,input[role="searchbox"],input[placeholder*="搜索"]')];
 return !inputs.some(n=>visible(n)&&!n.readOnly&&!n.disabled&&!containers.some(root=>root.contains(n)));
}

export async function inspectXhsSearchSuggestion({query,action,expectedMode,expectedKind}){
 if(location.origin!=='https://www.xiaohongshu.com'||!/^\/explore\/?$/u.test(location.pathname)||location.hash)return null;
 const visible=n=>!n.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(n).visibility==='visible'&&Number(getComputedStyle(n).opacity)>0&&[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 const onTop=n=>{
  const r=n.getBoundingClientRect(),left=Math.max(r.left,0),right=Math.min(r.right,innerWidth),top=Math.max(r.top,0),bottom=Math.min(r.bottom,innerHeight);
  return right>left&&bottom>top&&n.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2));
 };
 const roots=[...document.querySelectorAll('.wendian-wrapper.search-input')].filter(visible);
 const fields=roots.flatMap(n=>[...n.querySelectorAll('.xhs-single-line-row-with-reference textarea.textarea')]).filter(n=>visible(n)&&!n.disabled&&!n.readOnly);
 const markers=n=>[n.placeholder||'',n.getAttribute('aria-label')||''];
 const mentionsAI=n=>/(?:问点|提问|问答|\bAI\b)/iu.test(markers(n).join(' '));
 const available=fields.filter(n=>onTop(n)&&!mentionsAI(n));
 const explicit=n=>markers(n).some(label=>/^(?:搜索(?:笔记|内容|关键词|你感兴趣的内容|小红书)?|搜笔记)[\s.…]*$/u.test(label.trim()))||
  n.getAttribute('role')==='searchbox'||n.getAttribute('role')==='combobox'&&n.getAttribute('aria-autocomplete')==='list';
 const separate=[...document.querySelectorAll('input#search-input,input[type="search"],input[role],input[placeholder],input[aria-label],form[role="search"] input')].filter(n=>
  ['search','text'].includes(n.type)&&visible(n)&&onTop(n)&&!n.disabled&&!n.readOnly&&!mentionsAI(n)&&
  (n.id==='search-input'||n.type==='search'||n.form?.matches('[role="search"]')||explicit(n))&&
  !n.closest('.wendian-wrapper,.ai-input-action-btn,.note-item,article,#noteContainer,.comment-input,.chat-input,[contenteditable="true"]'));
 const areaOf=n=>n?.closest('.wendian-wrapper.search-input,[role="search"]')||n?.parentElement;
 const ordinaryButtons=area=>{
  if(!area)return [];
  const controls=[...area.querySelectorAll('button,[role="button"],[aria-label],[title]')].filter(n=>{
   const owner=n.closest('button,[role="button"]');
   return (!owner||owner===n)&&!n.matches('input,textarea,select,form,[role="searchbox"],[role="combobox"],[contenteditable]')&&
    visible(n)&&onTop(n)&&!n.disabled&&!n.closest('a[href],.wendian-btn,.ai-input-action-btn,[aria-disabled="true"],[aria-label*="提问"],[aria-label*="问点"],[title*="提问"],[title*="问点"]')&&
    /^(?:搜索笔记|搜笔记)$/u.test((n.getAttribute('aria-label')||n.getAttribute('title')||n.innerText||'').trim());
  });
  return controls.filter(n=>!controls.some(other=>other!==n&&other.contains(n)));
 };
 const ordinary=available.filter(n=>explicit(n)||available.length===1&&ordinaryButtons(areaOf(n)).length===1);
 const inputs=separate.length?separate:ordinary;
 const field=inputs.length===1?inputs[0]:null;
 const inputMode=field?(separate.length?'standard':'composite'):null;
 const blocked=()=>[...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],#noteContainer')].some(visible);
 const entry=()=>({regions:roots.length,fields:fields.length,interactiveFields:available.length,separateFields:separate.length,
  aiPrompts:fields.filter(mentionsAI).length,ordinaryButtons:roots.reduce((n,root)=>n+ordinaryButtons(root).length,0),
  questionButtons:roots.reduce((n,root)=>n+[...root.querySelectorAll('.wendian-btn')].filter(visible).length,0)});
 if(blocked())return {count:0,canType:false,input:'blocked',entry:entry()};
 if(action==='discover'&&!separate.length&&!field&&available.length===1&&!available[0].value){
  const proposed=available[0];proposed.focus();
  if(document.activeElement===proposed)await new Promise(resolve=>setTimeout(resolve,350));
  return {discoveryFocused:document.activeElement===proposed};
 }
 if(action==='fill'&&field&&inputMode===expectedMode&&field===document.activeElement&&!field.value){
  const prototype=inputMode==='standard'?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype,'value').set.call(field,query);
  field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:query}));
  field.dispatchEvent(new Event('change',{bubbles:true}));
 }
 function inspect(){
  if(blocked())return {nodes:[],kind:'none'};
  const lists=new Set(roots);
  if(field)lists.add(areaOf(field));
  for(const input of [...fields,...separate]){
   for(const id of ((input.getAttribute('aria-controls')||'')+' '+(input.getAttribute('aria-owns')||'')).trim().split(/\s+/u)){
    const list=id&&document.getElementById(id);
    if(list?.matches?.('[role="listbox"],[role="list"]')&&visible(list))lists.add(list);
   }
  }
  const anchors=new Set([...lists].flatMap(list=>[...list.querySelectorAll('a[href]')]));
  const links=[...anchors].filter(a=>{
   if(!visible(a)||a.closest('.wendian-btn,.ai-input-action-btn,.note-item,article,[aria-disabled="true"],[aria-label*="提问"],[aria-label*="问点"]')||a.hasAttribute('download')||a.target&&a.target!=='_self')return false;
   const label=(a.innerText||a.getAttribute('aria-label')||'').trim();
   if(![query,'搜索 '+query,'搜索：'+query,'搜索“'+query+'”'].includes(label))return false;
   let url;try{url=new URL(a.href);}catch{return false;}
   const terms=url.searchParams.getAll('keyword');
   return url.origin===location.origin&&!url.username&&!url.password&&!url.hash&&/^\/search_result\/?$/u.test(url.pathname)&&terms.length===1&&terms[0]===query&&
    ![...url.searchParams.keys()].some(k=>/^(?:redirect(?:[_-]?url|path)?|url|target|modal_id|next)$/iu.test(k));
  });
  if(links.length)return {nodes:links,kind:'link'};
  const buttons=field&&field.value===query?ordinaryButtons(areaOf(field)):[];
  if(buttons.length)return {nodes:buttons,kind:'button'};
  const form=inputMode==='standard'&&field.value===query&&field.form;
  if(form?.matches?.('form[role="search"]')&&form.method==='get'&&(!form.target||form.target==='_self')&&field.name==='keyword'&&
   [...form.elements].filter(n=>n.name==='keyword'&&!n.disabled).length===1){
   try{
    const url=new URL(form.action);
    if(url.origin===location.origin&&!url.username&&!url.password&&!url.hash&&/^\/search_result\/?$/u.test(url.pathname))return {nodes:[form],kind:'form'};
   }catch{}
  }
  return {nodes:[],kind:'none'};
 }
 let candidates=inspect();
 if(action==='wait'&&!candidates.nodes.length&&field?.value===query){
  await new Promise(resolve=>{
   const end=()=>{observer.disconnect();clearTimeout(timer);resolve();};
   const observer=new MutationObserver(()=>{if(blocked()||inspect().nodes.length)end();});
   const timer=setTimeout(end,800);
   observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['href','aria-hidden','hidden','style','class']});
  });
  candidates=inspect();
 }
 if(action==='open'&&candidates.kind===expectedKind&&candidates.nodes.length===1){
  const [control]=candidates.nodes;
  if(candidates.kind==='form')control.requestSubmit();
  else if(typeof control.click==='function')control.click();
  else control.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
  return {clicked:true,count:1,kind:candidates.kind};
 }
 if(action==='focus'&&field&&inputMode===expectedMode&&!field.value){field.focus();return {focused:document.activeElement===field};}
 return {count:candidates.nodes.length,kind:candidates.kind,canType:!!field&&!field.value,
  canDiscover:!separate.length&&!field&&available.length===1&&!available[0].value&&document.activeElement!==available[0],
  input:field?'ordinary':inputs.length>1?'ambiguous':'unrecognized',inputMode,inputMatched:field?.value===query,entry:entry()};
}

export function inspectXhsNoteSearchLinks({postId,follow}){
 const current=/^\/(?:explore|search_result|discovery\/item|user\/profile\/[a-f\d]{24})\/([a-f\d]{24})\/?$/iu.exec(location.pathname);
 const state={ready:document.readyState,links:[],opened:false};
 if(location.origin!=='https://www.xiaohongshu.com'||current?.[1]?.toLowerCase()!==postId)return state;
 const visible=n=>!n.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]')&&getComputedStyle(n).visibility==='visible'&&
  [...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 const detail=[...document.querySelectorAll('#noteContainer')].filter(visible);
 const scopes=detail.length?detail:[...document.querySelectorAll('main')].filter(visible);
 if(scopes.length!==1)return state;
 const anchors=[...scopes[0].querySelectorAll('a[href]')].filter(a=>{
  if(!visible(a)||a.hasAttribute('download')||a.closest('header,footer,nav,aside,[role="navigation"],[role="complementary"]'))return false;
  let url;try{url=new URL(a.href);}catch{return false;}
  return url.origin===location.origin&&/^\/search_result\/?$/u.test(url.pathname)&&url.searchParams.get('source')==='web_note_detail_r10';
 });
 state.links=[...new Set(anchors.map(a=>a.href))].slice(0,100);
 if(follow&&state.links.includes(follow)){
  anchors.find(a=>a.href===follow).click();state.opened=true;
 }
 return state;
}

function routeInfo(value,query){
 let url;try{url=new URL(value);}catch{return {route:'unavailable',keyword:'unknown'};}
 if(url.href==='about:blank')return {route:'blank',keyword:'absent'};
 if(url.protocol==='chrome-error:')return {route:'browser_error',keyword:'absent'};
 if(url.origin!=='https://www.xiaohongshu.com')return {route:'outside',keyword:'unknown'};
 const path=url.pathname.replace(/\/$/u,'');
 const route=path==='/explore'||!path?'home':path==='/search_result'?'search':path==='/search_result_ai'?'ai_search':/^\/(?:website-login|(?:passport\/)?login)(?:\/|$)/u.test(path)?'login':
  /^\/(?:captcha|verify|security\/verify)(?:\/|$)/u.test(path)?'verification':/^\/(?:404|error|not-found)(?:\/|$)/u.test(path)?'error_page':
  publicPostId('xhs',url)?'note':'other_official';
 const values=url.searchParams.getAll('keyword');
 return {route,keyword:!values.length?'absent':values.length!==1?'multiple':publicSearchQuery('xhs',url)===query?'matches':'different',fragment:!!url.hash};
}

export function watchXhsSearchNavigation(wc,term,surface,onChange=()=>{},onHTTP=()=>{}){
 let trackingTerm=false;
 const observe=(key,url)=>{
  onChange();
  const destination=routeInfo(url,term);
  surface[key]=destination.route;
  if(destination.route==='search'){
   trackingTerm=destination.keyword==='matches';
   if(trackingTerm)surface.startedForTerm=true;
   delete surface.returnedHome;
  }else if(destination.route==='home'){
   if(trackingTerm&&key!=='startedRoute')surface.returnedHome=true;
  }else{
   trackingTerm=false;
   delete surface.returnedHome;
  }
 };
 const mainFrame=(key,details,url,main)=>{
  if(details?.isMainFrame??main)observe(key,details?.url||url);
 };
 const listeners=[
  ['did-start-navigation',(details,url,_same,main)=>mainFrame('startedRoute',details,url,main)],
  ['did-redirect-navigation',(details,url,_same,main)=>mainFrame('redirectRoute',details,url,main)],
  ['did-navigate-in-page',(details,url,main)=>mainFrame('inPageRoute',details,url,main)],
  ['did-navigate',(_event,url,status)=>{observe('committedRoute',url);onHTTP(status);}],
 ];
 for(const [event,listener] of listeners)wc.on?.(event,listener);
 return ()=>{for(const [event,listener] of listeners)wc.removeListener?.(event,listener);};
}

export async function searchXhsPublicPage({wc,profile,query,signal,step,read,inspect=read,readState,wait,confirm,checkGate,selectPosts,insertText,sourceNoteURL,ordinaryPage=false,verifiedReader=false,checkLayoutOwner,homeGraceMs=900,readyForNext,order}){
 const term=query.trim();
 let sourcePostId=null;
 if(sourceNoteURL){
  try{const url=new URL(sourceNoteURL);if(url.origin==='https://www.xiaohongshu.com')sourcePostId=publicPostId('xhs',url);}catch{}
  if(!sourcePostId)throw new RpaError('page_changed','已收录笔记的原帖地址已变化。');
 }else if(!verifiedReader&&!ordinaryPage&&!await read(inspectXhsCompositeSearch))return null;
 const origin=wc.getURL();
 // A compact layout may hide the already verified profile link. Recheck that same
 // document and owner before navigation, just as for the visible submit button.
 const self=!verifiedReader&&ordinaryPage&&checkLayoutOwner?await checkLayoutOwner():
  await inspect(inspectSocial,{platform:'xhs',limit:0,fixtureIdentity:false,requireVisibleSelf:true});
 const form=await readState();
 checkGate(form);
 if(!verifiedReader&&!self?.accountId)throw new RpaError('search_identity_unverified','当前页面未能核实小红书登录账号，已停止搜索。');
 if(self?.accountId&&profile.publicId&&profile.publicId!==self.accountId)throw new RpaError('profile_changed','小红书登录账号已切换，已停止搜索。');
 if(wc.getURL()!==origin||(!verifiedReader&&!sourcePostId&&(form?.route!=='home'||!ordinaryPage&&!await read(inspectXhsCompositeSearch))))throw new RpaError('page_changed','小红书搜索入口已变化，请重新查看当前页面。');
 signal?.throwIfAborted();
 const target=searchURL('xhs',term);
 let submitted=sourcePostId?'public_note_link':'public_search_page',visibleCards=0,matched=false;
 const surface={documentReady:'unobserved',stateObserved:false,suggestions:0};
 const diagnostics=()=>{
  const landing=routeInfo(wc.isDestroyed?.()?'':wc.getURL(),term);
  return {submitted,route:landing.route,matchedRoute:matched||landing.route==='search'&&landing.keyword==='matches',visibleCards,
   surface:{...surface,...landing,mainFrameLoading:wc.isLoadingMainFrame?.()}};
 };
 const problem=(code,message)=>{
  const error=new RpaError(code,message);
  error.searchDiagnostics=diagnostics();
  return error;
 };
 const gate=()=>{
  if(step?.popup==='ai_search'||isXhsAiSearchURL(wc.getURL()))throw problem('search_submit_unavailable','小红书当前入口指向 AI 搜索，普通笔记搜索已停止。');
  if(step?.popup==='verification')checkGate({gate:'verification_required'});
  if(step?.popup==='login')checkGate({login:true});
  if(['outside','blank','other'].includes(step?.popup))throw problem('page_changed','小红书打开了其他页面，已停止搜索。');
 };
 gate();
 let release;
 const loadFailure=new Promise(resolve=>{release=resolve;});
 const failed=(code,name)=>{
  if(code===-3||name==='ERR_ABORTED'){surface.abortedNavigation=true;return;}
  if(Number.isInteger(code)&&code<0)surface.networkCode=code;
  const failureTag=/^ERR_[A-Z_]{2,45}\b/u.exec(name||'')?.[0];
  surface.networkError=failureTag||surface.networkError||'ERR_UNKNOWN';
  surface.navigationFailed=true;release(null);
 };
 const onFail=(_event,code,name,_url,main)=>{if(main)failed(code,name);};
 let revision=0;
 const onHTTP=status=>{
  if(Number.isInteger(status)&&status>=100&&status<=599)surface.httpStatus=status;
  if(status>=400)release(null);
 };
 const checkDestination=()=>{
  gate();signal?.throwIfAborted();
  const {route}=routeInfo(wc.getURL(),term);
  if(route==='login'||surface.httpStatus===401)checkGate({login:true});
  if(route==='verification')checkGate({gate:'verification_required'});
  if(surface.httpStatus===403)checkGate({gate:'access_denied'});
  if(surface.httpStatus===429)checkGate({gate:'rate_limited'});
  if(surface.navigationFailed||surface.httpStatus>=400||['browser_error','error_page'].includes(route))throw problem('search_navigation_failed','小红书普通搜索页未能载入'+(surface.networkError?'（'+surface.networkError+'）':'')+'。');
  if(route==='outside')throw problem('page_changed','搜索已离开小红书官网，已停止操作。');
 };
 const usingState=resultURL=>Promise.race([readState(resultURL),loadFailure]);
 const usingRead=(fn,arg)=>Promise.race([read(fn,arg),loadFailure]);
 const load=url=>{
  surface.loadOutcome='requested';
  wc.loadURL(url).then(()=>{surface.loadOutcome='finished';},error=>{
   surface.loadOutcome='failed';failed(error?.errno,error?.code||error?.message);
  });
 };
 const suggestion=(action,options)=>usingRead(inspectXhsSearchSuggestion,{query:term,action,...options});
 const verifyHomeOwner=async()=>{
  const current=ordinaryPage&&checkLayoutOwner?await checkLayoutOwner():
   await usingRead(inspectSocial,{platform:'xhs',limit:0,fixtureIdentity:false,requireVisibleSelf:true});
  checkDestination();
  if(current?.accountId!==self.accountId)throw problem('profile_changed','小红书登录身份已变化，已停止搜索。');
  checkGate(await usingState());checkDestination();
  if(wc.getURL()!==origin)throw problem('page_changed','小红书入口已离开当前搜索页面。');
 };
 const openSuggestion=async option=>{
  submitted=option.kind==='form'?'public_search_form':option.kind==='button'?'public_search_button':'public_search_suggestion';
  // Site navigation may replace the document before this click returns. Submit only once.
  const opened=await suggestion('open',{expectedKind:option.kind});
  if(opened&&!opened.clicked&&wc.getURL()===origin)throw problem('search_submit_unavailable','小红书普通搜索控件已变化。');
 };
 const enterTerm=async option=>{
  const expectedMode=option.inputMode;
  const focus=await suggestion('focus',{expectedMode});
  surface.inputFocused=!!focus?.focused;
  if(!focus?.focused)return option;
  checkGate(await usingState());checkDestination();
  if(wc.getURL()!==origin)return option;
  await Promise.race([insertText(term),loadFailure]);
  checkDestination();checkGate(await usingState());
  await suggestion('fill',{expectedMode});
  let observed=await suggestion('inspect')||option;
  if(!observed.count&&observed.inputMatched){
   const settled=await suggestion('wait');
   observed=settled?.count?settled:await suggestion('inspect')||settled||observed;
  }
  return observed;
 };
 const events=[['did-fail-load',onFail],['did-fail-provisional-load',onFail]];
 const unwatch=watchXhsSearchNavigation(wc,term,surface,()=>{revision++;},onHTTP);
 for(const [event,listener] of events)wc.on(event,listener);
 try{
  if(sourcePostId){
   if(publicPostId('xhs',origin)!==sourcePostId)load(sourceNoteURL);
   let readyAt=0;
   const candidate=await wait(async()=>{
    checkDestination();checkGate(await usingState());checkDestination();
    if(publicPostId('xhs',wc.getURL())!==sourcePostId){
     if(surface.loadOutcome==='finished'&&!wc.isLoadingMainFrame?.())throw problem('page_changed','已收录笔记的原帖没有打开。');
     return null;
    }
    const page=await usingRead(inspectXhsNoteSearchLinks,{postId:sourcePostId});
    checkDestination();
    if(!page)return null;
    surface.noteLinks=page.links.length;
    const links=page.links.filter(value=>xhsNoteSearchQuery(value)===term);
    if(links.length===1)return {url:links[0]};
    if(links.length>1)return {};
    if(page.ready==='complete'){
     if(!readyAt)readyAt=Date.now();
     if(Date.now()-readyAt>=850)return {};
    }
    return null;
   });
   if(!candidate?.url)throw problem('search_submit_unavailable','原帖上没有与本次关键词一致的普通搜索链接。');
   checkGate(await usingState());checkDestination();
   const owner=await usingRead(inspectSocial,{platform:'xhs',limit:0,fixtureIdentity:false,requireVisibleSelf:true});
   checkDestination();
   if(owner?.accountId&&owner.accountId!==self.accountId)throw problem('profile_changed','小红书登录身份已变化，已停止搜索。');
   if(publicPostId('xhs',wc.getURL())!==sourcePostId)throw problem('page_changed','已离开提供搜索链接的原帖。');
   delete surface.loadOutcome;
   const opened=await usingRead(inspectXhsNoteSearchLinks,{postId:sourcePostId,follow:candidate.url});
   if(opened&&!opened.opened&&publicPostId('xhs',wc.getURL())===sourcePostId)throw problem('search_submit_unavailable','原帖上的普通搜索链接已变化。');
  }else if(verifiedReader){
   load(target);
  }else if(ordinaryPage){
   if(!form.ready||form.inputCount!==1||!form.accepted||new URL(origin).origin!=='https://www.xiaohongshu.com')return null;
   // A linked suggestions list may render after the standard search field accepts the text.
   const option=await suggestion('wait');
   const field=await usingState();
   checkGate(field);checkDestination();
   if(!field?.accepted||field.inputCount!==1||wc.getURL()!==origin)throw problem('page_changed','小红书搜索框或关键词已变化。');
   await verifyHomeOwner();
   surface.suggestions=option?.count||0;
   if(surface.suggestions){
    if(surface.suggestions!==1||option.inputMode!=='standard'||!option.inputMatched)throw problem('search_submit_unavailable','小红书普通笔记搜索入口不明确。');
    await openSuggestion(option);
   }else{
    // A search hint does not establish where the site's Enter handler submits.
    // Use the official notes route after checking the account and current term.
    load(target);
   }
  }else{
  let option=await suggestion('inspect');
  if(!option?.count&&option?.canDiscover){
   const detail=await suggestion('discover');
   surface.discoveryFocused=!!detail?.discoveryFocused;
   checkGate(await usingState());checkDestination();
   option=await suggestion('inspect');
  }
  surface.input=option?.input||'unobserved';
  surface.entry=option?.entry;
  if(!option?.count&&option?.canType){
   const startedInComposite=option.inputMode==='composite';
   option=await enterTerm(option);
   if(startedInComposite&&option?.inputMode==='standard'&&option.canType&&!option.count)option=await enterTerm(option);
  }
  checkGate(await usingState());checkDestination();
  surface.suggestions=option?.count||0;
  surface.inputMatched=!!option?.inputMatched;
  surface.finalInput=option?.input;
  surface.finalInputMode=option?.inputMode;
  surface.finalEntry=option?.entry;
  const now=wc.getURL();
  if(now!==origin){
   if(publicSearchQuery('xhs',now)!==term)throw problem('page_changed','小红书入口已离开当前搜索页面。');
   submitted='public_search_input';
  }else if(surface.suggestions===1){
   await verifyHomeOwner();
   await openSuggestion(option);
  }else{
   // No verified ordinary suggestion was visible. Open the existing public workbench URL once.
   const stillComposite=await usingRead(inspectXhsCompositeSearch);
   checkGate(await usingState());checkDestination();
   if(!stillComposite||wc.getURL()!==origin)throw problem('search_submit_unavailable','小红书搜索入口已变化，请查看当前页面。');
   load(target);
  }
  }
  step?.onActivity?.({stage:'submitted',method:submitted});
  let unmatchedURL='',homeSample=null,pass=0;
  const pageSnapshot=(url,checkEmpty)=>Promise.race([inspect(inspectPostLinks,{platform:'xhs',searchOnly:true,xhsNoteCards:true,xhsPage:url||'',checkEmpty}),loadFailure]);
  const sampleResult=async(final=false)=>{
   checkDestination();
   const version=revision,attempt=++pass,url=wc.getURL(),resultURL=publicSearchQuery('xhs',url)===term?url:undefined;
   const unchanged=()=>attempt===pass&&!signal?.aborted&&version===revision&&wc.getURL()===url;
   const state=await usingState(resultURL);
   checkDestination();checkGate(state);
   if(!unchanged()||verifiedReader&&state?.matches&&state.documentTime===form?.documentTime)return null;
   surface.stateObserved=!!state;
   if(order&&resultURL&&state?.matches&&!await order.ready(url,state.documentTime,state.empty))return null;
   if(!unchanged())return null;
   const notes=await pageSnapshot(resultURL,!!state?.empty);
   checkDestination();
   if(!notes||!unchanged()||Number.isFinite(state?.documentTime)&&state.documentTime!==notes.documentTime)return null;
   if(notes)surface.documentReady=notes.ready;
   if(state?.route==='home'&&notes.ready==='complete'&&surface.loadOutcome==='finished'&&routeInfo(url,term).route==='home'&&!wc.isLoadingMainFrame?.()){
    if(!homeSample||homeSample.version!==version||homeSample.documentTime!==notes.documentTime){
     homeSample={version,documentTime:notes.documentTime,at:performance.now()};return null;
    }
    if(surface.startedForTerm&&performance.now()-homeSample.at<homeGraceMs)return null;
    if(surface.returnedHome)throw problem('search_navigation_failed','小红书已开始打开本次关键词的普通搜索页，随后返回首页，未读到结果。');
    const e=surface.finalEntry;
    const questionOnly=e?.aiPrompts>0&&e.aiPrompts===e.fields&&!e.interactiveFields&&!e.separateFields&&!e.ordinaryButtons;
    throw problem('search_navigation_failed',questionOnly?'小红书仍停在首页，只显示问答框，未打开笔记结果。':'小红书普通搜索页未打开，页面仍停在首页。');
   }else homeSample=null;
   if(!state?.matches||publicSearchQuery('xhs',url)!==term||!notes?.matched||wc.getURL()!==url)return null;
   matched=true;visibleCards=notes.count;
   if(!visibleCards&&!notes.empty)return null;
   const posts=notes.posts;
   if(visibleCards&&!posts.length)return null;
   const finalState=await usingState(url);
   checkGate(finalState);checkDestination();
   if(!finalState?.matches||!unchanged()||Number.isFinite(finalState.documentTime)&&finalState.documentTime!==notes.documentTime)return null;
   const selected=selectPosts?selectPosts(posts):posts;
   if(posts.length&&!selected.length){
    unmatchedURL=url;
    if(!final&&!(await readyForNext?.(url,notes.documentTime)))return null;
    checkDestination();
    if(!unchanged())return null;
   }
   if(!posts.length){
    const settledNotes=finalState.empty?await pageSnapshot(resultURL,true):null;
    checkDestination();
    if(!settledNotes?.empty||settledNotes.documentTime!==notes.documentTime||!unchanged())return null;
   }
   return {url,documentTime:notes.documentTime,title:wc.getTitle(),posts:selected,searchState:selected.length?'results':unmatchedURL?'unmatched':'empty',source:'live_browser_dom',searchAction:submitted,comments:[],gate:null};
  };
  const result=await wait(()=>sampleResult());
  pass++;
  if(result)return result;
  checkDestination();
  if(unmatchedURL&&wc.getURL()===unmatchedURL){
   const last=await confirm(()=>sampleResult(true));
   pass++;
   if(last)return last;
  }
  throw problem('search_not_ready','小红书尚未返回能核实的本次搜索笔记。');
 }catch(error){if(error instanceof RpaError&&!error.searchDiagnostics)error.searchDiagnostics=diagnostics();throw error;}
 finally{unwatch();for(const [event,listener] of events)wc.removeListener(event,listener);}
}
