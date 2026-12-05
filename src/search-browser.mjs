import {setTimeout as delay} from 'node:timers/promises';
import {RpaError,platformHome,isXhsAiSearchURL,searchURL} from './policy.mjs';
import {inspectSocial,inspectPostLinks} from './social-dom.mjs';
import {inspectSearchSurface} from './search-surface.mjs';
import {inspectXhsCompositeSearch,inspectXhsSearchSuggestion,searchXhsPublicPage,watchXhsSearchNavigation} from './xhs-public-search.mjs';
import {publicPostId,publicSearchQuery} from './post-identity.mjs';
import {compileSearchQuery,SearchCandidates,unreadableResultMessage} from './search-query.mjs';
import {inspectDouyinSelf} from './douyin-self.mjs';
import {inspectCustomerAccount} from './customer-accounts.mjs';
import {latestSearchOrder} from './search-order.mjs';

function selectedWorkId(value,source,query){
 let url,origin;try{url=new URL(value);origin=new URL(source);}catch{return null;}
 if(url.origin!=='https://www.douyin.com'||url.username||url.password)return null;
 const id=publicPostId('douyin',url);
 const previous=/^\/(?:video|note)\/(\d+)\/search\//u.exec(origin.pathname)?.[1];
 if(!id||id===previous)return null;
 if(url.pathname.includes('/search/')){
  url.searchParams.delete('modal_id');
  if(publicSearchQuery('douyin',url)!==query)return null;
 }
 return id;
}

// Electron supplies the actual URL requested by the clicked cover. Only this
// one navigation may be relayed into the account's current search view.
export function captureWorkPopup(step,url,platform){
 const nav=step?.coverNavigation;
 if(!nav||platform!=='douyin')return false;
 if(selectedWorkId(url,nav.source,step.query)&&(!nav.popupURL||nav.popupURL===url))nav.popupURL=url;
 else nav.issue=searchPopup(url,platform,step.query);
 return true;
}

// A website can show a detail panel without changing the address bar. Only
// the panel's own visible permalink or foreground player and caption can identify that work.
export function inspectResultPermalink({title='',baseline=false,diagnostics=false}={}){
 const links=new Set();
 const visible=n=>{
  if(n.closest('[hidden],[aria-hidden="true"],[inert]')||getComputedStyle(n).visibility!=='visible')return false;
  const r=n.getBoundingClientRect();
  return r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight;
 };
 const workLabel=/^(?:(?:查看|打开)(?:原(?:作品|视频|文)|(?:完整)?作品(?:详情|原文)?)|作品原文|原作品|原视频)$/u;
 const clean=value=>(value||'').trim().replace(/\s+/gu,' ');
 const areas=[...document.querySelectorAll('dialog[open],[role="dialog"],[aria-modal="true"],[data-e2e="video-detail"],[data-e2e="note-detail"]')]
  .filter(n=>visible(n)&&!n.closest('.search-result-card')&&!n.querySelector('.search-result-card'));
 for(const area of areas){
  for(const anchor of area.querySelectorAll('a[href]')){
   if(!visible(anchor)||anchor.closest('aside,nav,footer,.comment-item,.comments-container,[data-e2e="comment-list"],.search-result-card,[role="complementary"]'))continue;
   const label=clean(anchor.getAttribute('aria-label')||anchor.innerText||anchor.title);
   if(!label||!baseline&&!workLabel.test(label)&&label!==clean(title))continue;
   let url;try{url=new URL(anchor.href);}catch{continue;}
   if(url.origin!=='https://www.douyin.com'||url.username||url.password||!(/^\/(?:video|note)\/\d+\/?$/u.test(url.pathname)||url.searchParams.has('modal_id')))continue;
   const r=anchor.getBoundingClientRect(),x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
   if(!anchor.contains(document.elementFromPoint(x,y)))continue;
   links.add(url.href);
  }
 }
 // Search can open the website's video player in place without changing the URL.
 // Match the selected card against the foreground player's own caption and rendered work ID.
 const captionKey=value=>(value||'').normalize('NFKC').replace(/\s+/gu,'');
 const captionWords=value=>value.replace(/[\p{P}\p{Cf}\uFE0E\uFE0F]/gu,'');
 const episode=/^第\d{1,6}集:/u;
 const expected=captionKey(title);
 const foreground=[];
 const players=document.querySelectorAll('.dySwiperSlide .sliderVideo');
 let onScreen=0,withVideo=0;
 for(const player of players){
  if(!visible(player))continue;
  onScreen++;
  const video=player.querySelector('.modalPlayer.searchModal video');
  if(!video||!visible(video))continue;
  withVideo++;
  const r=video.getBoundingClientRect();
  const x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2;
  const y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
  const hit=document.elementFromPoint(x,y);
  if(!hit||hit.closest('.sliderVideo')!==player)continue;
  foreground.push(player);
 }
 let playerEvidence;
 if(foreground.length===1){
  const player=foreground[0];
  const ids=[...player.classList].map(name=>/^video_(\d{18,21})$/u.exec(name)?.[1]).filter(Boolean);
  const caption=[...player.querySelectorAll('[data-e2e="video-desc"]')].filter(n=>
   visible(n)&&!n.closest('[data-e2e="comment-list"],.comment-item')&&n.closest('.sliderVideo')===player);
  const observed=caption.length===1?captionKey(caption[0].innerText):'';
  const episodePrefixApplied=!episode.test(expected)&&episode.test(observed);
  const comparable=episodePrefixApplied?observed.replace(episode,''):observed;
  const meaningful=captionWords(expected),sameWords=(meaningful.match(/\p{L}/gu)?.length||0)>=16&&captionWords(comparable)===meaningful;
  const confirmed=expected.length>=10&&comparable===expected||sameWords;
  if(ids.length===1&&(baseline||confirmed))links.add('https://www.douyin.com/video/'+ids[0]);
  if(diagnostics){
   let sharedPrefix=0;
   while(sharedPrefix<comparable.length&&sharedPrefix<expected.length&&comparable[sharedPrefix]===expected[sharedPrefix])sharedPrefix++;
   playerEvidence={workIds:ids.length,captions:caption.length,expectedChars:expected.length,observedChars:observed.length,sharedPrefix,sameWords,
    ...(episodePrefixApplied?{episodePrefixApplied}: {})};
  }
 }
 return {views:areas.length+foreground.length,links:[...links],
  ...(diagnostics?{playerEvidence:{panels:areas.length,playerNodes:players.length,onScreen,withVideo,foreground:foreground.length,...playerEvidence}}:{})};
}

export function searchPopup(url,platform,query){
 if(!url||url==='about:blank')return 'blank';
 try{
  const target=new URL(url);
  if(target.origin!==new URL(platformHome(platform)).origin)return 'outside';
  const path=target.pathname.replace(/\/$/,'');
  if(/^\/(?:login|passport\/login)(?:\/|$)/i.test(path))return 'login';
  if(/^\/(?:captcha|verify|security\/verify)(?:\/|$)/i.test(path))return 'verification';
  const term=/^\/(?:(?:jingxuan|(?:video|note)\/\d+)\/)?search\/([^/]+)$/u.exec(path)?.[1];
  const matches=platform==='xhs'?publicSearchQuery('xhs',target)===query:
   !!term&&!target.searchParams.has('modal_id')&&decodeURIComponent(term)===query;
  return matches?'target':'other';
 }catch{return 'outside';}
}

// All observations and search actions use the ordinary, visible platform document.
export function searchControls({platform,query,focus=false,fill=false,submit=false,formURL,formDocumentTime,formReadiness=false,validUntil,gateOnly=false,pageIdentity=false,videoResults=false,verifyVideo=false,coverAction='',expectedURL,expectedCoverTitle,workDetail=false,resultURL}){
 const rendered=n=>!!n?.getClientRects().length&&!n.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(n).visibility!=='hidden'&&getComputedStyle(n).display!=='none';
 const visible=n=>{const rect=n?.getBoundingClientRect();return !!rect&&rect.width>0&&rect.height>0&&rendered(n);};
 const text=n=>(n?.innerText||'').trim();
 const first=s=>[...document.querySelectorAll(s)].find(visible);
 const hostname=platform==='xhs'?'www.xiaohongshu.com':'www.douyin.com';
 if(location.hostname!==hostname)return {ready:false,route:'outside'};
 const path=location.pathname.replace(/\/$/,'');
 const queryParams=new URLSearchParams(location.search);
 const term=/^\/(?:(?:jingxuan|(?:video|note)\/\d+)\/)?search\/([^/]+)$/u.exec(path)?.[1];
 const isSearch=platform==='xhs'?path==='/search_result':!!term&&!queryParams.has('modal_id');
 const route=isSearch?'search':(!path||path==='/explore')?'home':['/jingxuan','/recommend','/discover','/follow','/user/self','/login'].includes(path)?path.slice(1):'other';
 const content='article,.note-item,.comments-container,.comment-item,[data-e2e="video-detail"],[data-e2e="comment-list"],[data-e2e="comment-item"],[data-e2e="comment-level-1"],[data-e2e="comment-level-2"],[data-e2e="scroll-list"]>li';
 const messages=[...document.querySelectorAll('[role="alertdialog"],[role="alert"],[role="dialog"],[role="status"],[aria-live="assertive"],.login-modal,.login-container,.verify-container,.toast,[data-e2e="toast"]')]
  .filter(n=>rendered(n)&&!n.closest(content)&&!n.querySelector(content)).map(text).filter(s=>s&&s.length<1400);
 const interactionNotice=messages.map(s=>/多次\s*AI\s*发文\s*(?:[/／]|或)\s*互动/iu.exec(s)?.[0]).find(Boolean);
 const blockingNotice=interactionNotice&&[...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"]')].some(n=>rendered(n)&&!n.closest(content)&&!n.querySelector(content)&&text(n).includes(interactionNotice));
 const shell=document.querySelector('main,[role="main"]')||document.body;
 if(!shell.querySelector(content)&&text(shell).length<550)messages.push(...text(shell).split(/\n/u).map(s=>s.trim()).filter(s=>s.length>0&&s.length<180));
 const restricted=messages.find(s=>!/怎么办|为什么|如何处理|违规案例|教程/u.test(s)&&/(?:你的|您的|该|当前|此)?(?:账号|帐号|账户)(?:存在.{0,8}违规|违反(?:社区|平台).{0,10}(?:规则|规定|规范)|违规|因.{0,30}违规|(?:已被|已经|已|被)?(?:封禁|封停|限制(?:使用|搜索|部分功能)))|^(?:已被限制使用|因违规.{0,18}限制使用)(?:[，。！!]|$)/u.test(s));
 const limited=messages.find(s=>/(?:访问|操作|请求)(?:次数过多|频次过高|过于频繁|频繁)(?:[，,。！!：:\s]|$)|请勿频繁操作|(?:^|[\s：:])(?:HTTP\s*)?429(?:[\s，,。！!]|$)/iu.test(s));
 const denied=messages.find(s=>/(?:^|[，,。！!：:\s])(?:(?:当前|目前|该账号)?暂时无法搜索|(?:当前|目前)?访问受限|(?:当前|目前)?无法使用搜索功能|禁止访问)(?:[，,。！!：:\s]|$)/u.test(s));
 const notice=messages.join('\n');
 const challenge=first('iframe[src*="captcha"],.verify-container,[id*="captcha_container"]');
 const xhsModal=platform==='xhs'&&[...document.querySelectorAll('[class*="xhsCaptcha_captcha-modal_"]')].some(n=>{
  if(!visible(n)||n.closest(content)||![...n.classList].some(name=>name.startsWith('xhsCaptcha_captcha-modal_')))return false;
  const style=getComputedStyle(n);
  return style.position==='fixed'&&Number(style.opacity)>0;
 });
 const gate=restricted?'account_restricted':limited?'rate_limited':denied?'access_denied':
  challenge||xhsModal||/请完成.{0,6}验证|访问验证|安全验证|网络环境存在风险/u.test(notice)?'verification_required':
  /\/login(?:\/|$)/i.test(location.pathname)||/扫码登录|验证码登录|手机登录|登录后才能/u.test(notice)?'login_required':
  interactionNotice?(platform!=='xhs'?'account_restricted':blockingNotice?'platform_notice_review':null):null;
 if(gate||gateOnly)return {gate,route,writeNotice:interactionNotice};
 if((focus||fill||submit||videoResults===true)&&(formURL&&location.href!==formURL||
  formDocumentTime!==undefined&&formDocumentTime!==performance.timeOrigin||validUntil&&Date.now()>validUntil))return {route,changed:true};
 // Sites may remove placeholder text on focus or replace the editor when suggestions open.
 // Prefer a unique field in the ordinary search form and never type in a post or chat editor.
 const candidates=[...document.querySelectorAll('input:not([type]),input[type="text"],input[type="search"],textarea')].filter(n=>visible(n)&&!n.readOnly&&!n.disabled&&
  !n.closest('[inert],[aria-disabled="true"],article,.note-item,#noteContainer,.comment-input,.comments-container,.chat-input,[contenteditable="true"],.ai-input-action-btn')&&
  !/(?:提问|问点|问答|\bAI\b)/iu.test([n.placeholder,n.getAttribute('aria-label')].join(' ')));
 const inSearch=n=>!!n.closest('form[role="search"],[role="search"]')&&(n.name==='keyword'||n.type==='search'||n.getAttribute('role')==='searchbox'||n.id==='search-input');
 const preferred=candidates.filter(inSearch);
 const searchInputs=preferred.length?preferred:candidates.filter(n=>n.id==='search-input'||n.getAttribute('data-e2e')==='searchbar-input'||n.type==='search'||n.getAttribute('role')==='searchbox'||/搜索|搜你|Search/i.test(n.placeholder||n.getAttribute('aria-label')||''));
 const input=platform==='xhs'&&searchInputs.length!==1?null:searchInputs.includes(document.activeElement)?document.activeElement:
  searchInputs.find(n=>n.id==='search-input'||n.getAttribute('data-e2e')==='searchbar-input')||searchInputs[0];
 const evidence=()=>({route,inputCount:searchInputs.length,kind:input?.localName||'none',active:!!input&&input===document.activeElement,accepted:!!input&&input.value===query});
 const douyinButton=()=>{
  const selectors='button,[role="button"],[aria-label="搜索"],[title="搜索"],[data-e2e="searchbar-button"],.search-icon';
  const buttons=[...document.querySelectorAll(selectors)].filter(n=>visible(n)&&!n.disabled&&
   !n.closest('.wendian-btn,.ai-input-action-btn,[aria-disabled="true"],[aria-label*="提问"],[aria-label*="问点"],[title*="提问"],[title*="问点"]')&&
   (text(n)==='搜索'||n.getAttribute('aria-label')==='搜索'||n.title==='搜索'||n.getAttribute('data-e2e')==='searchbar-button'||n.matches('.search-icon')));
  const controls=buttons.filter(n=>!buttons.some(other=>other!==n&&other.contains(n)));
  for(let parent=input?.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
   const local=controls.filter(n=>parent.contains(n));
   if(local.length===1)return local[0];
   if(local.length>1||parent.matches('main,header,nav'))break;
  }
  const named=controls.filter(n=>n.getAttribute('data-e2e')==='searchbar-button');
  return named.length===1?named[0]:null;
 };
 const login=!![...document.querySelectorAll('aside button,nav button,header button,[data-e2e="login-button"],.login-btn')].find(n=>visible(n)&&/^(登录|立即登录|登录\/注册)$/.test(text(n)));
 if(login)return {...evidence(),login};
 if(formReadiness&&platform==='douyin')return {...evidence(),ready:!!input,buttonReady:!!input&&!!douyinButton(),
  documentTime:performance.timeOrigin,parsed:performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd>0};
 if(pageIdentity)return {url:location.href,documentTime:performance.timeOrigin};
 if(workDetail){
  const description=first('[data-e2e="video-detail"] [data-e2e="video-desc"],[data-e2e="note-detail"] [data-e2e="video-desc"]');
  return {url:location.href,route,ready:document.readyState!=='loading',title:text(description)||document.title};
 }
 if(focus&&input){
  input.focus();input.select();
  return {...evidence(),focused:document.activeElement===input,replaced:!input.isConnected||!visible(input)};
 }
 if(fill&&input){
  if(input.value!==query){
   const proto=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
   Object.getOwnPropertyDescriptor(proto,'value').set.call(input,query);
   input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:query}));
   input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  return {...evidence(),filled:input.isConnected&&visible(input)&&input.value===query};
 }
 if(submit){
  if(!input||input.value!==query)return {...evidence(),submitted:false,wrongValue:true};
  const click=(n,method='button')=>{
   if(typeof n.click==='function')n.click();
   else n.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
   return {submitted:true,method,kind:n.localName};
  };
  if(platform==='xhs'){
   const area=input.closest('[role="search"],.search-input,.search-box')||input.parentElement;
   const excluded='[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],.wendian-btn,.ai-input-action-btn,[aria-label*="提问"],[aria-label*="问点"],[title*="提问"],[title*="问点"]';
   const shown=n=>visible(n)&&!n.disabled&&!n.closest(excluded);
   const ordinaryURL=value=>{
    try{
     const url=new URL(value,location.href);
     return url.origin===location.origin&&!url.username&&!url.password&&!url.hash&&/^\/search_result\/?$/u.test(url.pathname)&&
      ![...url.searchParams.keys()].some(key=>/^(?:redirect(?:[_-]?url|path)?|url|target|modal_id|next)$/iu.test(key))?url:null;
    }catch{return null;}
   };
   const linkedLists=((input.getAttribute('aria-controls')||'')+' '+(input.getAttribute('aria-owns')||'')).trim().split(/\s+/u)
    .map(id=>document.getElementById(id)).filter(list=>list?.matches('[role="listbox"],[role="list"]')&&shown(list));
   const anchors=new Set([area,...linkedLists].flatMap(root=>[...root.querySelectorAll('a[href]')]));
   const links=[...anchors].filter(n=>{
    const url=ordinaryURL(n.href),terms=url?.searchParams.getAll('keyword');
    return shown(n)&&!n.hasAttribute('download')&&(!n.target||n.target==='_self')&&terms?.length===1&&terms[0]===query;
   });
   const candidates=[...area.querySelectorAll('button,[role="button"],[aria-label],[title]')].filter(n=>{
    const owner=n.closest('button,[role="button"]');
    return shown(n)&&(!owner||owner===n)&&!n.closest('a[href]')&&!n.matches('input,textarea,select,form,[contenteditable]')&&
     /^(?:搜索笔记|搜笔记)$/u.test((n.getAttribute('aria-label')||n.getAttribute('title')||text(n)).trim());
   });
   const buttons=candidates.filter(n=>!candidates.some(other=>other!==n&&other.contains(n)));
   if(links.length===1)return click(links[0],'link');
   if(buttons.length===1)return click(buttons[0]);
   const form=input.form;
   if(form?.matches('[role="search"]')&&form.method==='get'&&(!form.target||form.target==='_self')&&input.name==='keyword'&&
    [...form.elements].filter(n=>n.name==='keyword'&&!n.disabled).length===1&&ordinaryURL(form.action)){
    form.requestSubmit();return {submitted:true,method:'form'};
   }
   return {submitted:false,unknownAction:true,missingOrdinaryControl:!buttons.length&&!links.length};
  }
  const button=douyinButton();
  if(button)return click(button);
  if(input.form){input.form.requestSubmit();return {submitted:true,method:'form'};}
  return {submitted:false};
 }
 let matches=false;
 if(isSearch){
  try{
   const terms=platform==='xhs'?queryParams.getAll('keyword'):[];
   matches=platform==='xhs'?terms.length===1&&!location.hash&&(resultURL?location.href===resultURL:terms[0]===query):decodeURIComponent(term)===query;
  }catch{}
 }
 if(coverAction){
  const none={eligible:false,clicked:false};
  if(platform!=='douyin'||!matches||expectedURL!==location.href||input?.value.trim()&&input.value.trim()!==query)return none;
  const exclusions='aside,nav,header,footer,[role="complementary"],[data-e2e="video-detail"],[data-e2e="note-detail"],[inert]';
  const recommendation=/^(?:相关推荐|为你推荐|猜你喜欢|相关搜索|大家都在搜|热搜榜)$/u;
  const officialRegions=[...document.querySelectorAll('[data-e2e="search-result-list"],[data-e2e="search-result-container"],#searchResultItems,#search-result-container,.search-result-container')]
   .filter(n=>visible(n)||getComputedStyle(n).display==='contents'&&!n.closest('[hidden],[aria-hidden="true"],[inert]'));
  const captions=new Set();
  for(const card of document.querySelectorAll('.search-result-card')){
   if(!visible(card)||card.closest(exclusions))continue;
   if(officialRegions.length&&!officialRegions.some(region=>region.contains(card)))continue;
   let insideRecommendation=false;
   for(let area=card.parentElement;area&&area!==document.body;area=area.parentElement){
    const heading=area.querySelector(':scope > h2,:scope > h3,:scope > [role="heading"]');
    if(recommendation.test((area.getAttribute('aria-label')||'').trim())||visible(heading)&&recommendation.test(text(heading))){
     insideRecommendation=true;break;
    }
   }
   if(insideRecommendation)continue;
   const covers=[...card.querySelectorAll('.videoImage')].filter(n=>n.closest('.search-result-card')===card&&visible(n));
   if(covers.length!==1)continue;
   const cover=covers[0],r=cover.getBoundingClientRect();
   const left=Math.max(0,r.left),right=Math.min(innerWidth,r.right),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
   if(right-left<24||bottom-top<24)continue;
   const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
   if(!hit||typeof hit.click!=='function'||!cover.contains(hit)||hit.closest('.search-result-card')!==card)continue;
   const action='a[href],button,[role="button"],[role="menuitem"],input,textarea,select,[contenteditable="true"],[aria-haspopup]';
   if(hit.closest(action))continue;
   let interactive=false;
   for(let n=hit;n&&n!==card;n=n.parentElement){
    const classes=[...n.classList].join(' '),label=n.getAttribute('aria-label')||n.title||'';
    if(/like|digg|praise|favorite|collect|follow|avatar|author|comment|share|menu|action|more|heart|live-room/iu.test(classes)||/赞|收藏|关注|头像|作者|评论|分享|更多|菜单|直播间/u.test(label)){interactive=true;break;}
   }
   if(interactive)continue;
   const heading=[...card.querySelectorAll('.title,[data-e2e="video-desc"],h2,h3')].find(n=>visible(n)&&text(n));
   // The ordinary general-results waterfall has its own caption beside the cover.
   const inWaterfall=queryParams.get('type')==='general'&&card.closest('.waterFallScrollContainer,#waterFallScrollContainer,[data-e2e="waterFallScrollContainer"]')&&officialRegions.some(region=>region.contains(card));
   const captionsInCard=inWaterfall?[...card.querySelectorAll('.hu36PKCP')].filter(n=>
    visible(n)&&n.closest('.search-result-card')===card&&!cover.contains(n)&&!n.closest('a[href*="/user/"]')&&text(n)):[];
   const waterfallCaption=captionsInCard.length===1?text(captionsInCard[0]):'';
   const visibleCaption=(text(heading)||waterfallCaption||cover.querySelector('img[alt]')?.alt||'').trim().slice(0,500);
   if(coverAction==='check'){
    captions.add(visibleCaption);
    if(captions.size>=24)break;
    continue;
   }
   if(coverAction!=='open')return none;
   if(expectedCoverTitle&&visibleCaption!==expectedCoverTitle)continue;
   const caption=visibleCaption||text(card).split(/\n/u).map(s=>s.trim()).find(s=>/[\p{L}]/u.test(s)&&!/^@|^[\d.]+\s*[万亿w]?$|^(?:点赞|关注|收藏|评论)$/u.test(s))||'';
   hit.click();
   return {eligible:true,clicked:true,title:caption};
  }
  return captions.size?{eligible:true,clicked:false,captions:[...captions].filter(Boolean)}:none;
 }
 let videoActive=queryParams.get('type')==='video';
 if(videoResults||verifyVideo&&!videoActive){
  if(platform!=='douyin'||!matches)return {switched:false,videoActive:false,route,matches};
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  const controls=new Map();
  const selected=n=>n.getAttribute('aria-selected')==='true'||n.getAttribute('aria-current')==='page'||n.getAttribute('data-state')==='active'||/(?:^|[\s_-])(?:active|selected)(?:$|[\s_-])/i.test(n.className||'');
  for(let node;node=walker.nextNode();){
   const value=node.nodeValue.trim(),leaf=node.parentElement;
   if(!leaf)continue;
   if(value!=='视频'||!visible(leaf)||leaf.closest('article,.note-item,.comment-item,.search-result-card,[data-e2e="comment-list"],[data-e2e="search-result-item"]'))continue;
   for(let row=leaf.parentElement,depth=0;row&&row!==document.body&&depth<6;row=row.parentElement,depth++){
    const semanticTabs=row.matches('[role="tablist"]')?[...row.querySelectorAll('[role="tab"]')].filter(n=>visible(n)&&n.closest('[role="tablist"]')===row):[];
    const labels=semanticTabs.length?semanticTabs.map(text).join(''):text(row).replace(/\s+/gu,'').replace(/多列|单列|筛选/gu,'');
    if(labels.length>45)break;
    if(!/^(?:综合|视频|用户|直播|图文)+$/u.test(labels)||!labels.includes('综合')||!labels.includes('用户'))continue;
    let control=leaf.closest('[role="tab"],[role="button"],button,a[href]');
    if(!control||!row.contains(control)){
     for(control=leaf;control&&control!==row;control=control.parentElement){
      if(getComputedStyle(control).cursor==='pointer'&&text(control)==='视频')break;
     }
    }
    if(control&&control!==row&&text(control)==='视频'&&visible(control)&&!control.disabled&&control.getAttribute('aria-disabled')!=='true')controls.set(control,row);
    break;
   }
  }
  const tab=controls.size===1?[...controls.keys()][0]:null;
  videoActive=videoActive||!!tab&&selected(tab);
  if(videoResults){
   if(!tab||videoActive||queryParams.has('type')&&queryParams.get('type')!=='general')return {switched:false,videoActive,route,matches};
   const row=controls.get(tab);
   const general=queryParams.get('type')==='general'||[...row.querySelectorAll('*')].some(n=>text(n)==='综合'&&visible(n)&&selected(n));
   if(!general)return {switched:false,videoActive,route,matches};
   if(tab.matches('a[href]')){
    let target;try{target=new URL(tab.href);}catch{return {switched:false,videoActive,route,matches};}
    if(target.origin!==location.origin||target.pathname!==location.pathname||target.searchParams.get('type')!=='video'||target.searchParams.has('modal_id'))return {switched:false,videoActive,route,matches};
   }
   if(videoResults==='probe')return {videoAvailable:true,videoActive,route,matches};
   tab.click();
   return {switched:true,route,matches};
  }
 }
 const surface=document.querySelector('main')||document.body;
 const emptyText=/^(?:暂无搜索结果|暂时没有搜索结果|没有找到你想要的内容|(?:没有找到|未找到|没有搜到)(?:和.{1,100}相关的|相关的?)(?:结果|内容|作品))[。！!]?(?:\s*换个(?:关键词|搜索词)(?:试试|试一下)[吧。！!]*)?$/u;
 const empty=matches&&/没有找到|未找到|暂无搜索结果|暂时没有搜索结果|没有搜到/.test(text(surface))&&[...surface.querySelectorAll('[role="status"],[class*="empty"],[class*="no-result"],p,span,div')].some(n=>n.childElementCount<=2&&rendered(n)&&!n.closest(content)&&!n.querySelector(content)&&emptyText.test(text(n)));
 return {...evidence(),ready:!!input,login,gate:null,matches,empty,videoActive,writeNotice:interactionNotice,documentTime:performance.timeOrigin,documentReady:document.readyState};
}

const script=(fn,arg)=>'('+fn.toString()+')('+JSON.stringify(arg)+')';
async function bounded(check,signal,timeout){
 signal?.throwIfAborted();
 let timer,onAbort;
 try{
  return await Promise.race([new Promise((resolve,reject)=>{
   timer=setTimeout(()=>resolve(null),Math.max(1,timeout));
   onAbort=()=>reject(signal.reason);
   signal?.addEventListener('abort',onAbort,{once:true});
  }),Promise.resolve().then(check)]);
 }finally{clearTimeout(timer);if(onAbort)signal?.removeEventListener('abort',onAbort);}
}
async function until(check,signal,timeout,confirmationEnd){
 const deadline=Date.now()+timeout;
 const remaining=()=>Math.max(deadline,confirmationEnd?.()||0)-Date.now();
 while(remaining()>0){
  const value=await bounded(check,signal,remaining());
  if(value)return value;
  const left=remaining();
  if(left>0)await delay(Math.min(180,left),undefined,{signal});
 }
 return null;
}
function neutralExecution(wc,fn,arg){
 // A document may be destroyed between submit and the first read of the new page.
 return wc.executeJavaScript(script(fn,arg)).catch(()=>null);
}
async function navigateUntil(wc,url,signal,timeout,observe,confirmationEnd){
 let ready=false,failed=false,loaded=false;
 const onReady=()=>{ready=true;};
 wc.once('dom-ready',onReady);
 try{
  wc.loadURL(url).then(()=>{loaded=true;onReady();},()=>{failed=true;});
  return await until(async()=>{
   if(failed)return {loadError:true};
   if(!ready)return null;
   return observe(loaded);
  },signal,timeout,confirmationEnd);
 }finally{wc.removeListener('dom-ready',onReady);}
}
const homeUntil=(wc,platform,...args)=>navigateUntil(wc,platformHome(platform),...args);
// Samples from a replaced top document cannot confirm either an owner or a search form.
async function inspectCommitted(wc,body,{allowNavigation=false}={}){
 if(wc.isDestroyed?.())return null;
 const frame=wc.mainFrame,url=wc.getURL();
 if(!frame)return null;
 try{
  const row=await frame.executeJavaScript(`(()=>{if(location.href!==${JSON.stringify(url)}||!document.body)return null;${body}})()`);
  return !wc.isDestroyed?.()&&(allowNavigation||wc.getURL()===url&&wc.mainFrame===frame)?row:null;
 }catch{return null;}
}
const inspectDocument=(wc,fn,arg)=>wc.mainFrame?.executeJavaScript?
 inspectCommitted(wc,`return ${script(fn,arg)};`):neutralExecution(wc,fn,arg);
export async function loadSearchOwnerPage(wc,signal,{timeout=14000,navigationMs=45000,profile}={}){
 const start=Date.now(),url='https://www.douyin.com/user/self';let end=0,committed=false,prior,stableSince=0;
 const result=await navigateUntil(wc,url,signal,Math.min(timeout,navigationMs),async loaded=>{
  if(loaded)return {loaded:true}; // the caller performs the ordinary full identity check next
  if(!/^https:\/\/www\.douyin\.com\/user\/(?:self|MS4[\w-]+)\/?(?:[?#]|$)/u.test(wc.getURL()))return null;
  committed=true;
  const row=await inspectCommitted(wc,`const state=(${searchControls})({platform:'douyin',workDetail:true});
   if(state.gate||state.login)return {gate:state.gate||'login_required'};
   const owner=(${inspectDouyinSelf})({identityOnly:true});
   return {profile:owner.profile,status:owner.status,parsed:performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd>0};`);
  signal?.throwIfAborted();
  if(row?.gate)checkSearchGate(row);
  if(row?.status==='login'||row?.status==='verification')checkSearchGate({gate:row.status==='login'?'login_required':'verification_required'});
  const owner=row?.profile;
  if(owner)end=start+navigationMs;
  // Only an already bound account may qualify from a parsed, still-loading document.
  // Match every saved identifier, on multiple observations of the same official page.
  const bound=profile?.publicId||profile?.publicHandle;
  if(owner&&row.parsed&&bound&&(!profile.publicId||profile.publicId===owner.publicId)&&
     (!profile.publicHandle||profile.publicHandle===owner.publicHandle)){
   const key=JSON.stringify([wc.getURL(),owner.publicId,owner.publicHandle]);
   if(prior===key&&Date.now()-stableSince>=550)return {profile:owner,readiness:'document'};
   if(prior!==key){prior=key;stableSince=Date.now();}
  }else prior=null;
  return null;
 },()=>end);
 if(!result?.loaded&&!result?.profile)throw new RpaError('search_owner_loading',committed?'本人主页未完成加载，未核实账号，关键词未提交。':'本人主页未能打开，未核实账号，关键词未提交。');
 return result;
}
function atPlatformHome(value,platform){
 try{const u=new URL(value);return u.origin===new URL(platformHome(platform)).origin&&!u.username&&!u.password&&
  (platform==='douyin'?/^\/(?:jingxuan\/?)?$/u:/^\/explore\/?$/u).test(u.pathname)&&!u.searchParams.has('modal_id');}catch{return false;}
}
function homeForm(wc,platform,signal,timeout,stayOnHome=false,{navigationMs=timeout,diagnostics={},onActivity}={}){
 const started=Date.now();let confirmationEnd=0,prior;
 const observe=async()=>{
  const url=wc.getURL();
  if(wc.mainFrame?.executeJavaScript&&atPlatformHome(url,platform)){
   // Probe the search controls on the committed document while other resources load.
   const probe=await inspectCommitted(wc,`const state=(${searchControls})({platform:${JSON.stringify(platform)},formReadiness:true});
    return {state,phase:document.readyState,composite:${platform==='xhs'?`!state.gate&&!state.login&&!state.ready&&!!(${inspectXhsCompositeSearch})()`:'false'}};`);
   signal?.throwIfAborted();
   if(!probe||wc.getURL()!==url)return null;
   const {state,phase,composite}=probe;
   Object.assign(diagnostics,{route:state.route,inputs:state.inputCount??0,document:phase});
   if(state.gate||state.login)return state;
   if(!state.ready&&!composite)return null;
   if(phase==='complete')return state;
   if(platform==='douyin'&&phase==='interactive'&&state.inputCount===1&&state.buttonReady){
    if(prior?.url===url&&prior.documentTime===state.documentTime&&Date.now()-prior.at>=320){
     diagnostics.readyBeforeLoad=true;
     diagnostics.domContentLoaded=state.parsed;
     onActivity?.({stage:'form_ready'});
     return state;
    }
    if(prior?.url!==url||prior.documentTime!==state.documentTime)prior={url,documentTime:state.documentTime,at:Date.now()};
   }else prior=null;
   if(!confirmationEnd){
    diagnostics.formWhileLoading=true;
    confirmationEnd=started+Math.max(timeout,navigationMs);
    onActivity?.({stage:'form_loading'});
   }
   return null;
  }
  const state=await neutralExecution(wc,searchControls,{platform});
  if(state?.gate||state?.login)return state;
  if(platform==='douyin'&&!atPlatformHome(wc.getURL(),platform))return null;
  if(state?.ready)return state;
  if(platform==='xhs'&&state?.route==='home'&&await neutralExecution(wc,inspectXhsCompositeSearch))return state;
 };
 const end=()=>confirmationEnd;
 return stayOnHome?until(observe,signal,timeout,end):homeUntil(wc,platform,signal,timeout,observe,end);
}
export const searchGateText={
 account_restricted:'平台提示账号违规或已限制使用，已停止操作。',
 platform_notice_review:'请在内置浏览器查看当前平台弹窗，搜索已停止。',
 rate_limited:'平台提示访问或操作频繁，已停止操作。',
 access_denied:'平台提示当前无法搜索或访问受限，已停止操作。',
 verification_required:'平台要求验证，已停止操作。',
 login_required:'平台要求登录，已跳过这个账号。'
};
function checkSearchGate(state){
 if(state?.gate||state?.login){
  const code=state.gate||'login_required';
  throw new RpaError(code,searchGateText[code]);
 }
}
async function readClickedCover(wc,fields,source,signal,step,timeout,expectedCoverTitle){
 const nav={source,clicked:false};
 const unverified=coverStage=>{
  const error=new RpaError('search_not_ready','作品封面已显示，未能核实这次打开的作品地址。');
  error.searchDiagnostics={coverStage,clickedCover:nav.clicked,coverPopup:nav.issue};
  return error;
 };
 const wait=Math.min(timeout,5500);
 step.coverNavigation=nav;
 try{
  signal?.throwIfAborted();
  const before=await bounded(()=>neutralExecution(wc,inspectResultPermalink,{baseline:true}),signal,wait);
  const previous=Array.isArray(before?.links)?new Set(before.links.map(url=>selectedWorkId(url,source,fields.query))):null;
  const onSource=url=>url.split('#')[0]===source.split('#')[0];
  signal?.throwIfAborted();
  const clicked=await bounded(()=>neutralExecution(wc,searchControls,{...fields,coverAction:'open',expectedURL:source,expectedCoverTitle}),signal,wait);
  checkSearchGate(clicked);
  if(!clicked?.clicked)throw unverified('cover_changed');
  nav.clicked=true;
  const clickedAt=Date.now();
  let lastURL='',stableAt=0,firstObservedAt=0,samples=0;
  function stable(url){
   const now=Date.now();
   if(!firstObservedAt)firstObservedAt=now;
   samples++;
   if(lastURL!==url){lastURL=url;stableAt=now;return false;}
   return now-stableAt>=250;
  }
  const target=await until(async()=>{
   signal?.throwIfAborted();
   if(nav.issue==='login'||nav.issue==='verification')checkSearchGate({gate:nav.issue==='login'?'login_required':'verification_required'});
   if(nav.issue)throw unverified('popup_rejected');
   const url=wc.getURL();
   if(onSource(url)){
    const atSource=await neutralExecution(wc,searchControls,{...fields,gateOnly:true});
    checkSearchGate(atSource);
    if(nav.popupURL&&!nav.forwarded&&atSource&&wc.getURL()===url){
     signal?.throwIfAborted();
     nav.forwarded=true;
     wc.loadURL(nav.popupURL).catch(()=>{nav.failed=true;});
    }
    if(nav.failed)throw unverified('popup_load_failed');
    if(!atSource||nav.popupURL||!previous||wc.getURL()!==url)return null;
    const panel=await neutralExecution(wc,inspectResultPermalink,{title:clicked.title,diagnostics:true});
    if(!Array.isArray(panel?.links)||wc.getURL()!==url)return null;
    if(panel.views>before.views)nav.dialogSeen=true;
    const fresh=new Map();
    for(const href of panel.links){
     const id=selectedWorkId(href,source,fields.query);
     if(id&&!previous.has(id))fresh.set(id,href);
    }
    nav.lastPanel={views:panel.views,links:panel.links.length,fresh:fresh.size,player:panel.playerEvidence};
    if(fresh.size)nav.dialogSeen=true;
    if(fresh.size!==1){lastURL='';return null;}
    const [[id,href]]=fresh;
    if(stable(href))return {id,url:href,title:clicked.title||'查看作品',titleSource:clicked.title?'作品封面':'作品详情链接'};
    return null;
   }
   const route=searchPopup(url,fields.platform,fields.query);
   if(route==='login'||route==='verification')checkSearchGate({gate:route==='login'?'login_required':'verification_required'});
   const observed=await neutralExecution(wc,searchControls,{...fields,workDetail:true});
   checkSearchGate(observed);
   if(!observed?.ready||observed.url!==url||wc.getURL()!==url)return null;
   const id=selectedWorkId(url,source,fields.query);
   if(!id||nav.popupURL&&id!==selectedWorkId(nav.popupURL,source,fields.query))throw unverified('work_url_unverified');
   if(!stable(url))return null;
   return {id,url,title:clicked.title||observed.title||'查看作品',titleSource:clicked.title?'作品封面':'作品详情'};
  },signal,wait,()=>firstObservedAt?firstObservedAt+1250:0);
  if(!target){
   const error=unverified(nav.dialogSeen?'work_permalink_unverified':onSource(wc.getURL())?'no_work_navigation':'work_not_ready');
   const cover={viewsBefore:before?.views,linksBefore:before?.links?.length,
    viewsAfter:nav.lastPanel?.views,linksAfter:nav.lastPanel?.links,freshWorkLinks:nav.lastPanel?.fresh,player:nav.lastPanel?.player,
    ...(firstObservedAt?{firstWorkMs:firstObservedAt-clickedAt,workSamples:samples}: {})};
   error.searchDiagnostics.surface={cover};
   if(onSource(wc.getURL())){
    const gate=await bounded(()=>neutralExecution(wc,searchControls,{...fields,gateOnly:true}),signal,Math.min(wait,400));
    checkSearchGate(gate);
    if(gate&&onSource(wc.getURL())){
     const surface=await bounded(()=>neutralExecution(wc,inspectSearchSurface,{}),signal,Math.min(wait,400));
     error.searchDiagnostics.surface={...surface,cover};
     if(Number.isFinite(surface?.renderedCards))error.searchDiagnostics.visibleCards=surface.renderedCards;
    }
   }
   throw error;
  }
  signal?.throwIfAborted();
  const history=wc.navigationHistory,index=history?.getActiveIndex?.();
  if(index>0&&history.getEntryAtIndex?.(index-1)?.url===source&&wc.getURL()===target.url){
   history.goBack();
   await until(async()=>{
    const current=wc.getURL();
    const observed=await neutralExecution(wc,searchControls,{...fields,gateOnly:true});
    checkSearchGate(observed);
    return observed&&current===source&&wc.getURL()===source;
   },signal,Math.min(1250,wait));
  }
  const current=wc.getURL();
  if(!onSource(current)&&selectedWorkId(current,source,fields.query)!==target.id)throw unverified('page_changed');
  return {url:current,searchOriginURL:source,posts:[target],searchState:'partial'};
 }finally{if(step.coverNavigation===nav)delete step.coverNavigation;}
}
function sessionState(gate){
 return {status:gate==='login_required'?'logged_out':gate==='verification_required'?'verification':gate,reason:gate};
}
function xhsSessionReadiness(){
 const text=n=>(n.innerText||n.textContent||'').trim();
 const entries=[...document.querySelectorAll('a[href*="/user/profile/"]')].filter(a=>{
  const menu=a.closest('ul,nav,aside,[role="navigation"]');
  return a.origin===location.origin&&text(a)==='我'&&(a.matches('.side-bar li.user.side-bar-component a.link-wrapper')||
   menu&&menu.querySelector('a[href*="/explore"]')&&menu.querySelector('a[href*="/notification"]'));
 });
 const visible=entries.filter(a=>a.getClientRects().length&&getComputedStyle(a).visibility!=='hidden'&&getComputedStyle(a).display!=='none');
 return {documentReady:document.readyState,documentTime:performance.timeOrigin,viewport:{width:innerWidth,height:innerHeight},selfEntries:entries.length,visibleSelfEntries:visible.length};
}
export async function verifySearchSession(browser,profile,signal,{includeIdentity=false}={}){
 const {wc}=await browser.get(profile),platform=profile.platform;
 signal?.throwIfAborted();
 const timeout=browser.config.acquisition?.searchSessionTimeoutMs||browser.config.acquisition?.searchReadyTimeoutMs||(platform==='xhs'?45000:14000);
 // A committed document can remain loading due to a long-lived subresource.
 // Read-only identity probes must not queue behind webContents' load barrier.
 const inspect=(fn,arg)=>inspectDocument(wc,fn,arg);
 const current=wc&&await bounded(()=>inspect(searchControls,{platform,gateOnly:true}),signal,700);
 if(current?.gate)return {...sessionState(current.gate),writeNotice:current.writeNotice,verificationURL:wc.getURL()};
 if(platform==='douyin'){
  const ownerSignal=signal||AbortSignal.timeout(timeout+1500);
  try{
   const {profile:observed,readiness}=await browser.readDouyinSelf(profile,{signal:ownerSignal,forSearch:true});
   signal?.throwIfAborted();
   if(!observed?.publicId&&!observed?.publicHandle)return {status:'unverified'};
   if(includeIdentity)return {status:'ready',identity:{publicId:observed.publicId,publicHandle:observed.publicHandle}};
   if(profile.publicId&&observed.publicId)return {status:profile.publicId===observed.publicId?'ready':'changed',...(readiness?{readiness}:{})};
   if(profile.publicHandle&&observed.publicHandle)return {status:profile.publicHandle===observed.publicHandle?'ready':'changed'};
   if(profile.publicId||profile.publicHandle)return {status:'unverified'};
   return {status:'ready'};
  }catch(e){signal?.throwIfAborted();if(Object.hasOwn(searchGateText,e.code))return {...sessionState(e.code),verificationURL:'https://www.douyin.com/user/self'};return {status:e.code==='profile_login'?'logged_out':e.code==='profile_gate'?'verification':e.code==='profile_changed'?'changed':'unverified',
   ...(e.code==='profile_gate'?{verificationURL:'https://www.douyin.com/user/self'}:{}),
   ...(e.code==='search_owner_loading'||ownerSignal.aborted?{reason:'search_owner_loading',message:e.code==='search_owner_loading'?e.message:'抖音本人主页加载超时，暂未发起搜索。'}:{})};}
 }
 let priorOwner,priorURL,priorDocument,stableAt=0,lastDiagnostics;
 const observe=async()=>{
  const url=wc.getURL();
  if(!atPlatformHome(url,platform))return null;
  const proof=await inspectCommitted(wc,`const state=(${searchControls})({platform:'xhs'});
   const own=state.gate||state.login?null:(${inspectSocial})({platform:'xhs',limit:0,fixtureIdentity:false,requireVisibleSelf:true});
   return {state,owner:own?.accountId,readiness:(${xhsSessionReadiness})()};`);
  if(!proof)return null;
  const {state,owner,readiness}=proof;
  lastDiagnostics={...readiness,mainFrameLoading:!!wc.isLoadingMainFrame?.()};
  if(state?.gate||state?.login)return {...sessionState(state.gate||'login_required'),writeNotice:state?.writeNotice,verificationURL:url};
  if(owner&&profile.publicId&&profile.publicId!==owner)return {status:'changed'};
  if(!owner||!['interactive','complete'].includes(readiness.documentReady)){priorOwner=null;return null;}
  // Match the visible self entry on the same official document twice.
  if(priorOwner===owner&&priorURL===url&&priorDocument===readiness.documentTime&&Date.now()-stableAt>=300)
   return {status:'ready',writeNotice:state?.writeNotice,diagnostics:lastDiagnostics,...(includeIdentity?{identity:{publicId:owner}}:{})};
  if(priorOwner!==owner||priorURL!==url||priorDocument!==readiness.documentTime){priorOwner=owner;priorURL=url;priorDocument=readiness.documentTime;stableAt=Date.now();}
 };
 const alreadyHome=/^https:\/\/www\.xiaohongshu\.com\/explore\/?(?:\?[^#]*)?$/u.test(wc.getURL());
 const observed=alreadyHome?await until(observe,signal,timeout):await homeUntil(wc,platform,signal,timeout,observe);
 return observed?.status?observed:{status:'unverified',diagnostics:lastDiagnostics||await bounded(()=>inspect(xhsSessionReadiness),signal,1000)};
}

// This uses the original partition and a fresh official self document. A public
// profile or a closed login dialog alone cannot confirm access for the work account.
export async function verifyWorkspaceIdentity(browser,profile,signal){
 const session=await verifySearchSession(browser,profile,signal,{includeIdentity:true});
 if(session.status!=='ready'||profile.platform!=='xhs')return session;
 const owner=session.identity.publicId;
 if(!/^[a-f\d]{24}$/iu.test(owner))return {status:'unverified',reason:'self_identity_missing'};
 const {wc}=await browser.get(profile);
 const url='https://www.xiaohongshu.com/user/profile/'+encodeURIComponent(owner);
 let prior=null;
 const result=await navigateUntil(wc,url,signal,9000,async()=>{
  const observed=await inspectCommitted(wc,`const state=(${searchControls})({platform:'xhs',gateOnly:true});
   if(state.gate)return {gate:state.gate};
   if(location.origin!=='https://www.xiaohongshu.com'||location.pathname.replace(/\\/$/u,'')!==${JSON.stringify(new URL(url).pathname)})return null;
   const {accountId}= (${inspectSocial})({platform:'xhs',limit:0,fixtureIdentity:false,requireVisibleSelf:true});
   if(accountId!==${JSON.stringify(owner)})return null;
   const profile=(${inspectCustomerAccount})({platform:'xhs',authorId:accountId});
   return {publicId:accountId,publicHandle:profile.account,documentTime:performance.timeOrigin};`);
  if(observed?.gate)return sessionState(observed.gate);
  if(!observed||!profile.publicId&&!observed.publicHandle){prior=null;return null;}
  const key=JSON.stringify(observed);
  if(prior?.key===key&&Date.now()-prior.at>=300)return {status:'ready',identity:{publicId:observed.publicId,publicHandle:observed.publicHandle}};
  if(prior?.key!==key)prior={key,at:Date.now()};
  return null;
 });
 return result?.status?{...result,writeNotice:session.writeNotice}:{status:'unverified',reason:'self_profile_missing'};
}

async function useXhsSearchLayout(browser,{wc,worker},profile,query,signal){
 const size=worker.getContentSize(),width=Math.round(browser.bounds?.width||size[0]);
 if(width<=0||width>=size[0])return null;
 const timeout=Math.min(1200,browser.config.acquisition?.searchReadyTimeoutMs||1200);
 const read=(fn,arg)=>bounded(()=>neutralExecution(wc,fn,arg),signal,timeout);
 const source=wc.getURL();
 if(!await read(inspectXhsCompositeSearch)||wc.getURL()!==source)return null;
 const fields={platform:'xhs',query};
 checkSearchGate(await read(searchControls,fields));
 const identity={platform:'xhs',limit:0,fixtureIdentity:false};
 const owner=await read(inspectSocial,{...identity,requireVisibleSelf:true});
 if(!owner?.accountId||profile.publicId&&owner.accountId!==profile.publicId||wc.getURL()!==source)return null;

 // Keep the verified session in the same native window while checking the layout used in the workbench.
 const restore=async()=>{if(!worker.isDestroyed?.())await worker.setContentSize(...size);};
 const sameOwner=async()=>{
  const current=await read(inspectSocial,identity);
  if(current?.accountId&&current.accountId!==owner.accountId)throw new RpaError('profile_changed','小红书登录账号已切换，已停止搜索。');
  return current?.accountId===owner.accountId&&wc.getURL()===source;
 };
 let ordinary=false;
 try{
  await worker.setContentSize(width,size[1]);
  ordinary=await until(async()=>{
   const state=await neutralExecution(wc,searchControls,fields);
   checkSearchGate(state);
   if(wc.getURL()!==source)throw new RpaError('page_changed','小红书搜索页面已离开官网首页。');
   if(!state?.ready||state.inputCount!==1||state.kind!=='input')return null;
   const entry=await neutralExecution(wc,inspectXhsSearchSuggestion,{query,action:'inspect'});
   if(entry?.inputMode!=='standard')return null;
   return sameOwner();
  },signal,timeout);
  if(ordinary)return {restore,checkOwner:async()=>{
   if(!await sameOwner())throw new RpaError('search_identity_unverified','小红书搜索页的登录身份未能重新核对。');
   return owner;
  }};
  return null;
 }finally{if(!ordinary)await restore();}
}

function xhsSearchDestination(value,query){
 let url;
 try{url=new URL(value);}catch{return null;}
 if(url.origin!==new URL(platformHome('xhs')).origin||url.username||url.password)return null;
 const parts=url.pathname.split('/').filter(Boolean);
 const first=parts[0]||'';
 const section=first.toLowerCase()!==query.toLowerCase()&&/^[a-z][a-z_-]{0,27}$/iu.test(first)&&
  /(?:^|[-_])(?:search|explore|discovery|note|result|ask|ai|wendian|chat|question|user|login|verify|error)(?:$|[-_])/iu.test(first)?first:'other';
 const keys=['keyword','query','q','searchKeyword','search_word','searchText','word','kw'];
 const termMatched=keys.some(key=>{
  const values=url.searchParams.getAll(key);
  return values.length===1&&values[0]===query;
 })||parts.some(segment=>{
  try{return decodeURIComponent(segment)===query;}catch{return false;}
 });
 return {section,depth:parts.length,termMatched};
}

// Keep the matching verdicts for this query in memory only. A serialized or stale
// snapshot must never drive a new scroll or reopen the platform.
const resultReaders=new WeakMap();
export function releaseSearchResults(page){resultReaders.delete(page);}
export async function advanceSearchResults(browser,profile,previous,query,signal,guard){
 const reader=resultReaders.get(previous);
 if(!reader)return null;
 resultReaders.delete(previous);
 const {platform}=profile,{url,documentTime,wc,selectPosts,observed}=reader;
 const changed=()=>new RpaError('page_changed','搜索页已变化，已保留先前读取的作品。');
 signal?.throwIfAborted();
 if(reader.query!==query||reader.platform!==platform||reader.profile!==profile.id||(await browser.get(profile)).wc!==wc||
   publicSearchQuery(platform,url)!==query||wc.getURL()!==url)throw changed();
 const timeout=Math.min(browser.config.acquisition?.searchReadyTimeoutMs||4000,4000);
 const checkPopup=()=>{
  if(guard?.popup==='verification'||guard?.popup==='login')checkSearchGate({gate:guard.popup==='login'?'login_required':'verification_required'});
  if(guard?.popup&&guard.popup!=='none')throw changed();
 };
 const sample=async action=>{
  signal?.throwIfAborted();checkPopup();
  if(wc.getURL()!==url)throw changed();
  const until=Date.now()+timeout;
  const args={platform,searchOnly:true,expectedQuery:query,...(platform==='xhs'?{xhsPage:url,xhsNoteCards:true}:{}),scrollResults:{url,documentTime,action,until}};
  // Check the gate, document and query in the same JavaScript task as the scroll.
  const code='(()=>{const state='+script(searchControls,{platform,query,resultURL:url})+
   ';if(state?.gate||state?.login)return {state};if(!state?.matches||state.documentTime!=='+documentTime+'||location.href!=='+JSON.stringify(url)+')return {changed:true};'+
   (platform==='xhs'&&profile.publicId?'const owner='+script(inspectSocial,{platform,limit:0,requireVisibleSelf:true,fixtureIdentity:false})+
    ';if(owner?.accountId&&owner.accountId!=='+JSON.stringify(profile.publicId)+')return {ownerChanged:true};':'')+
   (action==='confirm'?'return {window:{confirmed:true}}':'return {window:'+script(inspectPostLinks,args)+'}')+'})()';
  const d=await bounded(()=>wc.mainFrame?.executeJavaScript?inspectCommitted(wc,`return ${code};`):wc.executeJavaScript(code).catch(()=>null),signal,timeout);
  signal?.throwIfAborted();checkPopup();checkSearchGate(d?.state);
  if(d?.ownerChanged)throw new RpaError('profile_changed','搜索页登录账号已变化。');
  if(!d||d.changed||wc.getURL()!==url)throw changed();
  return d.window;
 };
 const advanceBy=Date.now()+timeout;
 let moved;
 for(;;){
  moved=await sample('advance');
  if(!moved||Array.isArray(moved))throw changed();
  if(!moved.unavailable||moved.busy)break;
  // An unavailable result pane has not scrolled. Wait for this pane without
  // reloading the page or using another scroll container.
  const remaining=advanceBy-Date.now();
  if(remaining<=0)throw new RpaError('search_not_ready','上一屏之后的搜索结果区暂不可读。');
  await delay(Math.min(180,remaining),undefined,{signal});
 }
 if(!moved.moved&&!moved.busy)return null;
 const pauseMs=browser.config.browseDelayMs??1800;
 const nextWindowAt=Date.now();
 const normalReadBy=nextWindowAt+pauseMs;
 const settleBy=Date.now()+Math.max(timeout,pauseMs+400);
 await delay(Math.min(pauseMs,240),undefined,{signal});
 const hasNew=window=>window?.posts?.some(post=>post.id&&!observed.seen.has(post.id));
 let next,quietBy;
 for(;;){
  next=await sample('read');
  const now=Date.now(),atBottom=next?.canMove===false,hasPosts=Array.isArray(next?.posts)&&next.posts.length>0,fresh=hasNew(next);
  // Start the quiet period when the result pane first shows its visible bottom.
  // The platform can start loading after that observation without a visible spinner.
  if(atBottom)quietBy??=Math.min(settleBy,Math.max(normalReadBy,now)+400);
  else quietBy=undefined;
  // Already rendered, distinct work can be checked immediately. At the bottom
  // or while the viewport has not changed, keep the full loading allowance.
  const until=!hasPosts||next.busy&&!fresh?settleBy:atBottom?quietBy:moved?.moved&&!fresh?normalReadBy:0;
  const remaining=until-now;
  if(remaining<=0)break;
  await delay(Math.min(180,remaining),undefined,{signal});
 }
 if(next?.busy&&!hasNew(next))throw new RpaError('search_not_ready','搜索列表仍在加载，已保留先前结果。');
 if(!Array.isArray(next?.posts)||!next.posts.length)throw new RpaError('search_not_ready','滚动后未能核实下一屏作品，已保留先前结果。');
 if(!(await sample('confirm'))?.confirmed)throw changed();
 const size=observed.size;
 const posts=selectPosts(next.posts);
 reader.stalls=next.position>(reader.furthest??-1)||observed.size>size?0:(reader.stalls||0)+1;
 reader.furthest=Math.max(reader.furthest??0,next.position);
 if(reader.stalls>=Math.max(1,browser.config.acquisition?.collectionStallRounds||6))
  throw new RpaError('search_not_ready','搜索列表重复显示已核实的内容，已保留先前结果。');
 const page={...previous,posts,quality:observed.quality(),searchState:posts.length?'results':'unmatched',
  searchAdvance:{readyBeforeDelay:observed.size>size&&Date.now()<normalReadBy}};
 // At the visible bottom the site can still append results before the batch
 // finishes saving. The next call rechecks the actual list before moving.
 resultReaders.set(page,reader);
 return page;
}

export async function searchPlatformPage(browser,profile,query,signal,step={query,popup:'none'}){
 const entry=await browser.get(profile);
 const owned=step.verifiedReader&&!step.sourceNoteURL;
 const douyin=profile.platform==='douyin';
 const sourceURL=entry.wc.getURL();
 const layout=profile.platform==='xhs'&&entry.worker&&!step.sourceNoteURL&&!owned?await useXhsSearchLayout(browser,entry,profile,query,signal):null;
 let recovery,firstResult;
 try{
  for(;;){
   try{
    const result=await searchInPage(browser,entry.wc,profile,query,signal,step,layout?.checkOwner,recovery);
    if(recovery)step.onActivity?.({stage:'recovered',method:recovery});
    return result;
   }catch(error){
    const observed=error.searchDiagnostics;
    const currentURL=entry.wc.isDestroyed?.()?'':entry.wc.getURL();
    const sameSearch=publicSearchQuery(profile.platform,currentURL)===query;
    const stayedAtSource=currentURL===sourceURL&&(sourceURL==='about:blank'||
     URL.canParse(sourceURL)&&new URL(sourceURL).origin===new URL(platformHome(profile.platform)).origin);
    const retryable=['search_navigation_failed','search_not_ready','search_order_unverified','search_results_loading'].includes(error.code)||
     douyin&&(['search_form_unavailable','search_input_unavailable'].includes(error.code)||error.code==='search_submit_unavailable'&&observed?.stage==='submit');
    const retryCover=douyin&&step.searchOrder==='latest'&&observed?.coverStage==='work_permalink_unverified'&&!observed.coverPopup;
    const retryVisibleResults=douyin&&step.searchOrder==='latest'&&observed?.surface?.renderedCards>0&&
     (error.code==='search_order_unverified'||error.code==='search_not_ready'&&observed.verifiedLinks===0);
    const next=retryCover||retryVisibleResults?'form-video':douyin?'form':'reload';
    const anotherRoute=!recovery||recovery==='form'&&next==='form-video';
    const atSearchEntry=douyin&&atPlatformHome(currentURL,profile.platform);
    if(owned&&anotherRoute&&!signal?.aborted&&!entry.wc.isDestroyed?.()&&(step.popup==='none'||douyin&&step.popup==='target')&&
       retryable&&(!observed?.clickedCover||retryCover)&&!observed?.observedPosts&&(sameSearch||!observed?.matchedRoute&&(stayedAtSource||atSearchEntry))){
     firstResult??={code:error.code,stage:observed?.stage,route:observed?.route,
      cards:observed?.visibleCards??observed?.surface?.renderedCards,links:observed?.verifiedLinks};
     await delay(600,undefined,{signal});
     recovery=next;step.popup='none';
     step.onActivity?.({stage:'retry',method:recovery});
     continue;
    }
    if(recovery)error.searchDiagnostics={...observed,recovery,firstResult};
    if(layout&&error instanceof RpaError)error.searchDiagnostics={...error.searchDiagnostics,
     surface:{...error.searchDiagnostics?.surface,workbenchLayout:true}};
    throw error;
   }
  }
 }finally{await layout?.restore();}
}

async function searchInPage(browser,wc,profile,query,signal,step,checkOwner,recovery){
 const platform=profile.platform;
 const retryFromForm=recovery==='form'||recovery==='form-video';
 const readyTimeout=browser.config.acquisition?.searchReadyTimeoutMs||(platform==='xhs'?30000:14000);
 const timeout=recovery==='reload'?Math.min(readyTimeout,8500):readyTimeout;
 const fields={platform,query};
 const executeControl=(fn,arg)=>platform==='douyin'&&wc.mainFrame?.executeJavaScript?
  inspectCommitted(wc,`return ${script(fn,arg)};`,{allowNavigation:arg?.submit===true}):neutralExecution(wc,fn,arg);
 const read=(fn,arg)=>bounded(()=>executeControl(fn,arg),signal,timeout);
 const inspect=(fn,arg)=>bounded(()=>inspectDocument(wc,fn,arg),signal,Math.min(timeout,700));
 const checkGate=checkSearchGate;
 const inspectOrder=(fn,arg)=>bounded(()=>inspectCommitted(wc,
  `try{return ${script(fn,arg)};}catch(error){return {probeError:/^[\\w$]+ is not defined$/u.test(error?.message)?error.message:error?.name||'Error'};}`),signal,Math.min(timeout,1200));
 const order=step.searchOrder==='latest'?latestSearchOrder({platform,inspect:inspectOrder,onActivity:step.onActivity,signal,
  move:point=>wc.sendInputEvent({type:'mouseMove',...point})}):null;
 const orderFailure=async evidence=>{
  const examined=await inspect(inspectSearchSurface,{});
  const loading=examined?.renderedCards===0&&!examined.visibleMedia&&!order.cardLinks;
  const error=loading?
   new RpaError('search_results_loading',recovery?'自动重试后，平台仍未加载出作品内容。':'平台结果页暂未加载出作品内容。'):
   new RpaError('search_order_unverified','平台尚未确认最新发布排序。');
  error.searchDiagnostics={...evidence,surface:examined?{...evidence?.surface,...examined}:evidence?.surface,order:order.diagnostics,...(loading?{verifiedLinks:0}:{})};
  return error;
 };
 const rule=step.requireRelevant?compileSearchQuery(query):null;
 const matchesTitle=rule?.matches;
 const observed=new SearchCandidates(rule);
 let reportedCount=0,lastMatched=0,lastUnreadable=0;
 const selectPosts=matchesTitle?posts=>{
  const selected=[];
  observed.beginPage();
  for(const post of posts){
   if(observed.observe(post.id,post))selected.push(post);
  }
  if(observed.size!==reportedCount||observed.matched!==lastMatched||observed.unreadable!==lastUnreadable){
   reportedCount=observed.size;lastMatched=observed.matched;lastUnreadable=observed.unreadable;
   step.onActivity?.({stage:'candidates',count:reportedCount,matched:lastMatched,...(lastUnreadable?{unreadable:lastUnreadable}:{})});
  }
  return selected;
 }:null;
 const withQuality=({documentTime,...page})=>{
  const resumable=selectPosts&&Number.isFinite(documentTime)&&['results','unmatched'].includes(page.searchState);
  if(!page.posts?.length&&observed.unreadable&&!(resumable&&typeof browser.advanceSearchResults==='function')){
   const error=new RpaError('search_not_ready',unreadableResultMessage);
   error.searchDiagnostics={route:'search',matchedRoute:true,...observed.quality()};throw error;
  }
  const result={...page,...(observed.size?{quality:observed.quality()}:{}),...(order?.applied?{searchOrder:'latest'}:{})};
  if(resumable)
   resultReaders.set(result,{wc,profile:profile.id,platform,url:result.url,query,documentTime,selectPosts,observed});
  return result;
 };
 let resumeProbe;
 const readyForNext=async(url,documentTime)=>{
  if(!selectPosts||typeof browser.advanceSearchResults!=='function'||!observed.size||
     !Number.isFinite(documentTime)||wc.getURL()!==url)return false;
  const now=performance.now();
  if(resumeProbe?.url!==url||resumeProbe.documentTime!==documentTime||resumeProbe.candidates!==observed.size){
   resumeProbe={url,documentTime,candidates:observed.size,since:now,at:-Infinity};
   return false;
  }
  if(now-resumeProbe.since<Math.min(320,timeout/4)||now-resumeProbe.at<280)return false;
  resumeProbe.at=now;
  const args={platform,searchOnly:true,expectedQuery:query,...(platform==='xhs'?{xhsPage:url,xhsNoteCards:true}:{}),
   scrollResults:{action:'probe',url,documentTime}};
  // The probe is read-only and binds the result pane to this query and document.
  // Preserve the usual video-tab path when Douyin verifies its control.
  const state={...fields,resultURL:url,...(platform==='douyin'?{videoResults:'probe'}:{})};
  const source='(()=>{const state='+script(searchControls,state)+
   ';return {state,viewport:state?.matches&&!state.gate&&!state.login&&!state.videoAvailable?'+script(inspectPostLinks,args)+':null};})()';
  const proof=await bounded(()=>wc.mainFrame?.executeJavaScript?inspectCommitted(wc,`return ${source};`):wc.executeJavaScript(source).catch(()=>null),signal,Math.min(timeout,650));
  checkGate(proof?.state);
  const popup=step?.popup;
  return !signal?.aborted&&(!popup||popup==='none'||popup==='target')&&
   wc.getURL()===url&&proof?.viewport?.canMove===true&&proof.viewport.busy===false;
 };
 // Douyin needs the ordinary site's search submission to initialize the
 // result list. Loading the result URL by itself can leave only placeholders.
 const direct=platform==='xhs'&&step.verifiedReader&&!step.sourceNoteURL;
 const runXhsSearch=(sourceNoteURL,ordinaryPage=false)=>searchXhsPublicPage({ordinaryPage,verifiedReader:direct,checkLayoutOwner:checkOwner,wc,profile,query,signal,step,read,inspect,checkGate,selectPosts,sourceNoteURL,order,
  insertText:value=>bounded(()=>wc.insertText(value),signal,Math.min(1000,timeout)),
  readState:resultURL=>inspect(searchControls,{...fields,resultURL}),wait:check=>until(check,signal,timeout),
  confirm:check=>bounded(check,signal,Math.min(timeout,750)),readyForNext,homeGraceMs:Math.min(900,timeout/2)}).catch(async error=>{
   if(order&&!order.applied&&error.code==='search_not_ready'&&error.searchDiagnostics?.matchedRoute)throw await orderFailure(error.searchDiagnostics);
   throw error;
  });
 if(platform==='xhs'&&(step.sourceNoteURL||direct)){
  const result=await runXhsSearch(step.sourceNoteURL);
  if(result)return withQuality(result);
 }
 let form,previous=new Set(),formURL,action;
 const submitForm=async()=>{
  const homeDiagnostics={},homeOptions={navigationMs:browser.config.navigationTimeoutMs||timeout,diagnostics:homeDiagnostics,onActivity:step.onActivity};
  const startedAtHome=!!wc.mainFrame?.executeJavaScript&&atPlatformHome(wc.getURL(),platform);
  form=startedAtHome||retryFromForm?
   await homeForm(wc,platform,signal,timeout,!retryFromForm,homeOptions):await read(searchControls,fields);
  checkGate(form);
  // The hidden Douyin reader can be on the owner's profile after validating login.
  // Switch surfaces before filling an input that belongs to that profile.
  const currentURL=wc.getURL();
  const outsideDouyinSearch=platform==='douyin'&&!atPlatformHome(currentURL,platform)&&!publicSearchQuery(platform,currentURL);
  const needsHome=!form?.ready||form?.matches||outsideDouyinSearch;
  if(!startedAtHome&&!retryFromForm&&needsHome)form=await homeForm(wc,platform,signal,timeout,form?.route==='home',homeOptions);
  checkGate(form);
  if(platform==='xhs'&&form?.route==='home'){
    const result=await runXhsSearch();
    if(result)return withQuality(result);
  }
  if(!form?.ready){
   const error=new RpaError('search_form_unavailable',homeDiagnostics.formWhileLoading&&homeDiagnostics.document!=='complete'?'已看到搜索入口，但首页未完成加载，关键词未提交。':'平台普通搜索框尚未就绪，关键词未提交。');
   error.searchDiagnostics={route:homeDiagnostics.route,surface:{form:homeDiagnostics}};throw error;
  }
  await checkOwner?.();
  previous=new Set((await inspect(inspectPostLinks,{platform,searchOnly:true})||[]).map(p=>p.id));
  formURL=wc.getURL();
  const control={...fields,formURL,...(platform==='douyin'?{formDocumentTime:form.documentTime}:{})};
  const focusBudget=platform==='douyin'?800:timeout;
  const focusArgs={...control,focus:true,validUntil:Date.now()+focusBudget};
  let focused=await bounded(()=>executeControl(searchControls,focusArgs),signal,focusBudget);
  checkGate(focused);
  if(platform==='xhs'&&!focused?.focused&&focused?.replaced){
   // The first focus opened the site's editor. Observe its replacement without clicking repeatedly.
   const ready=await until(async()=>{
    if(wc.getURL()!==formURL)throw new RpaError('page_changed','搜索页面已切换，关键词未提交。');
    const next=await neutralExecution(wc,searchControls,fields);
    checkGate(next);return next?.ready&&next.inputCount===1?next:null;
   },signal,Math.min(4000,timeout));
   if(ready){await checkOwner?.();focused=await read(searchControls,{...fields,formURL,focus:true,validUntil:Date.now()+timeout});checkGate(focused);}
  }
  if(!focused?.focused){
   const current=platform==='douyin'?await inspect(searchControls,{...control,formReadiness:true}):null;
   checkGate(current);
   // A loading background tab may defer native focus. The same, uniquely
   // identified field can still use the ordinary input event and search button.
   const canFill=current?.ready&&current.inputCount===1&&current.buttonReady&&
    current.documentTime===form.documentTime&&wc.getURL()===formURL;
   if(!canFill){
    const error=new RpaError('search_form_unavailable','未能定位平台搜索框。');
    error.searchDiagnostics={stage:'focus',route:current?.route||focused?.route,inputs:current?.inputCount??focused?.inputCount,
     kind:current?.kind||focused?.kind,focused:false};
    throw error;
   }
  }
  signal?.throwIfAborted();
  if(wc.getURL()!==formURL)throw new RpaError('page_changed','搜索页面已切换，关键词未提交。');
  if(platform==='xhs'){
   const current=await read(searchControls,fields);checkGate(current);
   if(!current?.active||current.inputCount!==1||wc.getURL()!==formURL)throw new RpaError('search_form_unavailable','搜索框焦点已变化，关键词未提交。');
  }
  if(focused?.focused)await bounded(()=>wc.insertText(query),signal,Math.min(1000,timeout));
  signal?.throwIfAborted();
  // Hidden windows may accept focus but drop the editor command. Read back the
  // visible field and notify its ordinary form listeners before submitting.
  const fillBudget=Math.min(platform==='xhs'?4000:2200,timeout),validUntil=Date.now()+fillBudget;
  const filled=await until(async()=>{
   if(wc.getURL()!==formURL)throw new RpaError('page_changed','填写关键词时页面已切换，已停止提交。');
   const state=await executeControl(searchControls,{...control,fill:true,validUntil});
   checkGate(state);
   return state?.filled?state:null;
  },signal,fillBudget);
  checkGate(filled);
  const formError=async(stage)=>{
   const current=await read(searchControls,fields);
   checkGate(current);
   const message=stage==='fill'?(current?.inputCount===0?'普通搜索框已消失，关键词未提交。':current?.inputCount>1?'页面有多个搜索框，未能确认提交入口。':'搜索框未回显本次关键词，未提交。'):platform==='xhs'?'小红书未显示可核实的普通笔记搜索入口。':'平台搜索控件未接受提交，请检查内置浏览器。';
   const error=new RpaError(stage==='fill'?'search_input_unavailable':'search_submit_unavailable',message);
   error.searchDiagnostics={stage,route:current?.route,inputs:current?.inputCount,kind:current?.kind,focused:current?.active,accepted:current?.accepted};
   return error;
  };
  if(!filled?.filled)throw await formError('fill');
  await checkOwner?.();
  if(wc.getURL()!==formURL)throw new RpaError('page_changed','提交前页面已切换，搜索已停止。');
  action=await read(searchControls,{...control,submit:true,validUntil:Date.now()+timeout});
  checkGate(action);
  if(platform==='xhs'&&action?.missingOrdinaryControl&&form.route==='home'){
   const page=await runXhsSearch(undefined,true);
   if(page)return withQuality(page);
  }
  if(!action||action.changed||action.wrongValue||action.unknownAction)throw await formError('submit');
  if(!action.submitted){
   wc.sendInputEvent({type:'keyDown',keyCode:'Enter'});wc.sendInputEvent({type:'keyUp',keyCode:'Enter'});
  }
 };
 const navigation={};
 let navigationRevision=0,homeSample,mainStatus=0,loadError;
 const navigationStatus=(_event,url,status)=>{
  if(publicSearchQuery(platform,url)===query)mainStatus=status;
 };
 const unwatch=platform==='xhs'?watchXhsSearchNavigation(wc,query,navigation,()=>{navigationRevision++;}):()=>{};
 const trackNavigation=direct||platform==='douyin'&&step.verifiedReader;
 if(trackNavigation)wc.on('did-navigate',navigationStatus);
 try{
 if(direct){
  form=await inspect(searchControls,fields);
  checkGate(form);
  signal?.throwIfAborted();
  const target=new URL(searchURL(platform,query));
  action={method:'public_search_page',kind:'official_url'};
  wc.loadURL(target.href).catch(error=>{loadError=error.code||'load_failed';});
 }else{
  const page=await submitForm();
  if(page)return page;
 }
 step.onActivity?.({stage:'submitted',method:action.method||'enter'});
 const submittedAt=Date.now();
 let retriedSubmission=false;
 let sawQuery=false,cleared=false,lastRoute=form?.route,verifiedLinks=null,surface=null,sampledAt=0;
 let xhsDestination=null,xhsSurface=null,unexpectedURL='',unexpectedAt=0;
 let matchedAt=0,checkedTabAt=0,checkedCoverAt=0,videoRequestedAt=0,videoReadyAt=0;
 const coverDelay=Math.min(1100,timeout/3);
 // Changing tabs discards the general list. Let that list hydrate for a keyword search;
 // an identifiable matching result still returns immediately on any poll.
 const generalGrace=matchesTitle?Math.min(3600,timeout/2):Math.min(650,timeout/4);
 const readSurface=async(force=false)=>{
  if(force||!surface||Date.now()-sampledAt>=600){
   sampledAt=Date.now();surface=await inspect(inspectSearchSurface,{});
  }
  return surface;
 };
 let resultsPass=0;
 const sampleResults=async(final=false)=>{
  const pass=++resultsPass,valid=()=>pass===resultsPass&&!signal?.aborted;
  if(platform==='xhs'&&(step?.popup==='ai_search'||isXhsAiSearchURL(wc.getURL())))
   throw new RpaError('search_submit_unavailable','小红书当前入口指向 AI 搜索，普通笔记搜索已停止。');
  if(step?.popup==='verification')throw new RpaError('verification_required',searchGateText.verification_required);
  if(step?.popup==='login')throw new RpaError('login_required',searchGateText.login_required);
  if(['outside','blank','other'].includes(step?.popup))throw new RpaError('search_submit_unavailable','平台打开了无法核实的页面，已停止搜索。');
  const stateURL=wc.getURL();
  const revision=navigationRevision;
  if(mainStatus===401||mainStatus===403||mainStatus===429)checkGate({gate:mainStatus===401?'login_required':mainStatus===403?'access_denied':'rate_limited'});
  if(mainStatus>=400||loadError&&loadError!=='ERR_ABORTED'){
   const error=new RpaError('search_navigation_failed','搜索结果页加载失败。');
   error.searchDiagnostics={submitted:action.method,route:lastRoute,matchedRoute:sawQuery,surface:{httpStatus:mainStatus,loadError}};
   throw error;
  }
  const state=await inspect(searchControls,videoRequestedAt||recovery==='form-video'?{...fields,verifyVideo:true}:fields);
  checkGate(state);
  if(!valid()||wc.getURL()!==stateURL||navigationRevision!==revision||direct&&(!state?.documentTime||state.documentTime===form?.documentTime))return null;
  if(state?.route)lastRoute=state.route;
  if(platform==='xhs'&&navigation.returnedHome&&state?.route==='home'&&state.documentReady==='complete'&&!wc.isLoadingMainFrame?.()){
   if(homeSample?.revision!==revision||homeSample.documentTime!==state.documentTime){
    homeSample={revision,documentTime:state.documentTime,at:performance.now()};
   }else if(performance.now()-homeSample.at>=900){
    const error=new RpaError('search_navigation_failed','小红书已开始打开本次关键词的普通搜索页，随后返回首页，未读到结果。');
    error.searchDiagnostics={submitted:action.method||'enter',route:lastRoute,matchedRoute:sawQuery,verifiedLinks,
     surface:{...navigation,control:action.kind}};
    throw error;
   }
  }else homeSample=null;
  if(platform==='xhs'&&state?.route==='other'){
   const url=wc.getURL(),loading=!!wc.isLoadingMainFrame?.();
   xhsDestination=xhsSearchDestination(url,query);
   if(url!==unexpectedURL||loading){unexpectedURL=url;unexpectedAt=Date.now();}
   if(xhsDestination&&!xhsDestination.termMatched&&!loading&&Date.now()-unexpectedAt>=1100){
    const error=new RpaError('search_navigation_failed','小红书搜索后进入了其他网页，未能核实本次结果。');
    error.searchDiagnostics={submitted:action.method||'enter',route:lastRoute,matchedRoute:false,verifiedLinks:0,
     surface:{destination:xhsDestination,control:action.kind}};
    throw error;
   }
  }else unexpectedURL='';
  if(!state?.matches){
   if(platform==='douyin'&&step.verifiedReader&&!retriedSubmission&&!sawQuery&&state?.accepted&&state.documentTime===form.documentTime&&
    wc.getURL()===formURL&&Date.now()-submittedAt>=2400){
    retriedSubmission=true;
    const control={...fields,formURL,formDocumentTime:form.documentTime,validUntil:Date.now()+700};
    const focused=await inspect(searchControls,{...control,focus:true});
    checkGate(focused);
    if(valid()&&wc.getURL()===formURL&&focused?.accepted){
     step.onActivity?.({stage:'retry_submit'});
     if(focused.focused){
      wc.sendInputEvent({type:'keyDown',keyCode:'Enter'});
      wc.sendInputEvent({type:'keyUp',keyCode:'Enter'});
     }else checkGate(await inspect(searchControls,{...control,submit:true}));
    }
   }
   return null;
  }
  sawQuery=true;
  if(!matchedAt)matchedAt=Date.now();
  if(videoRequestedAt&&!videoReadyAt){
   const now=Date.now();
   if(state.videoActive)videoReadyAt=now;
   else if(now-videoRequestedAt<coverDelay)return null;
  }
   const url=wc.getURL();
   const xhs=platform==='xhs';
   if(xhs&&publicSearchQuery('xhs',url)!==query)return null;
   if(recovery==='form-video'&&!state.videoActive&&!videoReadyAt){
    const now=Date.now();
    if(!videoRequestedAt&&now-matchedAt>=600&&now-checkedTabAt>=700){
     checkedTabAt=now;
     const tab=await inspect(searchControls,{...fields,videoResults:true,formURL:url,validUntil:now+650});
     checkGate(tab);
     if(tab?.switched){videoRequestedAt=Date.now();step.onActivity?.({stage:'video_tab'});}
    }
    return null;
   }
   if(order&&!await order.ready(url,state.documentTime,state.empty)){
    const now=Date.now();
    if(platform==='douyin'&&!order.selectable&&!videoRequestedAt&&now-matchedAt>=(order.controlSeen?5500:1800)&&now-checkedTabAt>=700){
     checkedTabAt=now;
     const tab=await inspect(searchControls,{...fields,videoResults:true,formURL:url,validUntil:now+650});
     checkGate(tab);
     if(tab?.switched){videoRequestedAt=Date.now();step.onActivity?.({stage:'video_tab'});}
    }
    return null;
   }
   if(!valid()||wc.getURL()!==url)return null;
   const scan=await inspect(inspectPostLinks,{platform,searchOnly:true,expectedQuery:query,...(xhs?{xhsPage:url,checkEmpty:!!state.empty}:{})});
   if(xhs&&(!valid()||!scan?.matched||Number.isFinite(state.documentTime)&&scan.documentTime!==state.documentTime))return null;
   const posts=xhs?scan.posts:scan;
   if(!posts||wc.getURL()!==url)return null;
   if(xhs){
    xhsSurface={renderedCards:scan.count,resultSlots:scan.count,scope:'search'};
    const next=await neutralExecution(wc,searchControls,{...fields,resultURL:url});checkGate(next);
    if(!valid()||!next?.matches||wc.getURL()!==url||Number.isFinite(next.documentTime)&&next.documentTime!==scan.documentTime)return null;
    if(state.empty&&!next.empty)return null;
   }
  verifiedLinks=posts.length;
  const newDocument=direct||Number.isFinite(form?.documentTime)&&state.documentTime!==form.documentTime;
  if(!posts.length&&(state.empty||previous.size&&!newDocument&&!cleared)){
   const currentSurface=xhs?{renderedCards:scan.count,resultSlots:0}:await readSurface();
    if(currentSurface?.renderedCards===0&&!currentSurface.resultSlots&&wc.getURL()===url){
     cleared=true;
     if(state.empty&&(!xhs||scan.empty)){
      if(xhs){
       const settled=await neutralExecution(wc,inspectPostLinks,{platform,searchOnly:true,xhsPage:url,checkEmpty:true});
       if(!valid()||!settled?.empty||settled.documentTime!==scan.documentTime||wc.getURL()!==url)return null;
      }
      return {url,posts:[],searchState:observed.size?'unmatched':'empty'};
     }
    }
  }
  const current=cleared||newDocument?posts:posts.filter(p=>!previous.has(p.id));
   const selected=selectPosts?selectPosts(current):current;
   if(selected.length)return {url,documentTime:state.documentTime,posts:selected,searchState:'results'};
  if(xhs&&current.length&&(final||await readyForNext(url,state.documentTime))&&valid()&&navigationRevision===revision){
   return {url,documentTime:state.documentTime,posts:[],searchState:'unmatched'};
  }
  if(platform!=='douyin'||state.empty)return null;
  const now=Date.now();
  // Try the site's verified video tab before opening a cover without a permalink.
  if(!order&&!videoRequestedAt&&now-matchedAt>=generalGrace&&now-checkedTabAt>=700){
   checkedTabAt=now;
   const tab=await inspect(searchControls,{...fields,videoResults:true,formURL:url,validUntil:Date.now()+650});
   checkGate(tab);
   if(tab?.switched){
    videoRequestedAt=Date.now();
    step.onActivity?.({stage:'video_tab'});
    return null;
   }
  }
  if((checkedTabAt||videoRequestedAt||order?.applied)&&now-(videoReadyAt||videoRequestedAt||matchedAt)>=coverDelay&&now-checkedCoverAt>=650){
   checkedCoverAt=now;
   const cover=await inspect(searchControls,{...fields,coverAction:'check',expectedURL:url});
   checkGate(cover);
    const title=matchesTitle&&cover?.captions?.find(matchesTitle);
    if(cover?.eligible&&(!matchesTitle||title))return {url,searchState:'visible_cover',coverTitle:title||undefined};
  }
  if(current.length&&now-matchedAt>=Math.min(500,timeout/3)&&await readyForNext(url,state.documentTime)&&valid()){
   return {url,documentTime:state.documentTime,posts:[],searchState:'unmatched'};
  }
 };
 let result=await until(()=>sampleResults(),signal,timeout);
 resultsPass++;
 const diagnostics={submitted:action.method||'enter',route:lastRoute,matchedRoute:sawQuery,verifiedLinks,videoTabRequested:Boolean(videoRequestedAt),switchedVideo:Boolean(videoReadyAt)};
 if(result?.searchState==='visible_cover'){
   if(result.coverTitle)step.onActivity?.({stage:'verify_cover',title:result.coverTitle});
   try{
    result=await readClickedCover(wc,fields,result.url,signal,step,timeout,result.coverTitle);
    if(selectPosts)selectPosts(result.posts);
   }
  catch(error){if(error.code==='search_not_ready')error.searchDiagnostics={...diagnostics,...error.searchDiagnostics};throw error;}
 }
 if(!result&&observed.size&&platform==='xhs'){
   result=await bounded(()=>sampleResults(true),signal,Math.min(timeout,750));
   resultsPass++;
 }else if(!result&&observed.size){
   const url=wc.getURL(),state=await inspect(searchControls,fields);
   checkGate(state);
   if(state?.matches&&wc.getURL()===url)result={url,documentTime:state.documentTime,posts:[],searchState:'unmatched'};
 }
 if(!result){
  if(order&&!order.applied&&sawQuery)throw await orderFailure(diagnostics);
  const examined=sawQuery?(platform==='xhs'?xhsSurface:await readSurface(true)):null,visibleCards=examined?.renderedCards??null;
  const message=!sawQuery?(recovery?'自动重试后仍未打开本次关键词结果页。':'本次关键词结果页未能打开。'):visibleCards&&!verifiedLinks?`已看到 ${visibleCards} 张作品卡，站点尚未提供可确认的原帖地址。`:
   retryFromForm?'使用站内搜索框重新提交后，未读到可核实的作品。':recovery?'重开搜索页后，结果区仍未加载出可核实的作品。':
   examined?.resultSlots&&!visibleCards?'搜索列表已打开，作品内容加载超时。':'搜索结果区加载超时。';
  const error=new RpaError('search_not_ready',message);
  error.searchDiagnostics={...diagnostics,visibleCards,surface:platform==='xhs'?{...examined,...navigation,returnedHome:false,
   ...(xhsDestination?{destination:xhsDestination}:{}),control:action.kind}:examined};
  throw error;
 }
  return withQuality({...result,title:wc.getTitle(),source:'live_browser_dom',searchAction:action.method||'enter',comments:[],gate:null});
 }finally{if(trackNavigation)wc.removeListener('did-navigate',navigationStatus);unwatch();}
}
