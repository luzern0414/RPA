// An isolated-world input policy for the ordinary pages presented by Dealer.
// The browser's native navigation admission also handles direct address entry.
const manualMode=(typeof process!=='undefined'&&process.argv||[]).find(arg=>arg.startsWith('--dealer-manual-editor='))?.split('=')[1];
const redSite=/(?:^|\.)(?:xiaohongshu\.com|xhslink\.com)\.?$/iu.test(location.hostname);
if (redSite||location.origin==='https://creator.douyin.com') {
 const writeArea='.comment-input,.comment-input-area,.comment-composer,.chat-input,.message-input,.like-wrapper,.collect-wrapper,.follow-btn,.publish-btn,.send-btn,.wendian-btn,.ai-input-action-btn,[data-e2e="comment-input"],[data-e2e="like-button"],[data-e2e="follow-button"]';
 const readLabel=/^(?:首页|发现|通知|消息|我|我的|评论和@|赞和收藏|新增关注|全部通知|关注列表|查看评论|全部评论|加载更多(?:评论)?|展开(?:全文|更多(?:评论|回复)?|\s*\d+\s*条回复)?|查看\s*\d+\s*条回复|收起(?:回复|全文)?|下一张|上一张|播放|暂停|静音|关闭|返回|最新|最新评论|按时间|综合|最热|图文|视频)$/u;
 const writeLabel=/^(?:点赞|已赞|取消点赞|收藏|已收藏|关注|已关注|互相关注|回关|发布|立即发布|投稿|上传|删除|举报|回复|发送|发送私信|发私信|发消息|转发|分享|问点|提问)(?:\s*\d+)?$/u;
 const text=n=>(n?.innerText||n?.textContent||'').trim().replace(/\s+/gu,' ');
 const label=n=>String(n?.getAttribute('aria-label')||n?.getAttribute('title')||text(n)).trim();
 const videoEditor=()=>location.origin==='https://creator.douyin.com'&&/^\/creator-micro\/content\/(?:upload|post\/(?:video|image|article))\/?$/u.test(location.pathname);
 const guarded=()=>redSite||manualMode==='douyin'||videoEditor();
 function editing(){
  if(manualMode==='xhs')return location.origin==='https://creator.xiaohongshu.com'&&location.pathname==='/publish/publish';
  return manualMode==='douyin'&&videoEditor();
 }
 function editorField(n){
  if(!editing()||n.closest(writeArea))return null;
  const field=n.closest('input,textarea,[contenteditable="true"]');
  if(!field||field.disabled||field.readOnly)return null;
  if(field.matches('input[type="file"]'))return field;
  const description=['placeholder','data-placeholder','aria-label'].map(key=>field.getAttribute(key)||'').join(' ');
  if(/标题|话题|标签|正文|描述|作品介绍|图文介绍/u.test(description))return field;
  if(manualMode==='douyin'&&videoEditor()&&field.matches('div.zone-container.editor-kit-container.editor.editor-comp-publish[contenteditable="true"]'))return field;
  return field.matches('[contenteditable="true"].ProseMirror,[contenteditable="true"].ql-editor,[contenteditable="true"].tiptap')?field:null;
 }
 function editorControl(n){
  if(!editing()||n.closest(writeArea))return false;
  if(editorField(n))return true;
  const fieldLabel=n.closest('label');
  if(fieldLabel?.control&&editorField(fieldLabel.control))return true;
  const control=n.closest('button,[role="button"],[role="tab"],[aria-label],label')||n;
  return /^(预览|作品预览|预览效果|关闭预览|上传图片|上传视频|选择图片|选择视频|选择本地文件|选择文件|添加图片|添加视频|添加话题|添加标签)$/u.test(label(control));
 }
 function readURL(link){
  const raw=link?.getAttribute('href');
  if(!raw)return false;
  try{
   const url=new URL(raw,location.href);
   if(url.protocol!=='https:'||url.username||url.password||!/(?:^|\.)(?:xiaohongshu\.com|xhslink\.com)$/iu.test(url.hostname))return false;
   if(/(?:^|\/)(?:publish|upload|compose)(?:\/|$|\?)/iu.test(url.pathname+url.hash))return false;
   return /^\/(?:$|explore(?:\/|$)|search_result(?:\/|$)|discovery\/item\/|user\/profile\/|notification(?:\/|$)|messages?(?:\/|$)|login(?:\/|$)|passport(?:\/|$)|creator\/(?:home|manage))/.test(url.pathname);
  }catch{return false;}
 }
 function isLogin(n){
  // Let the person use the site's own login and verification interface. No
  // credential field is read or stored by this policy.
  if(/^\/(?:login|passport|security\/verify|captcha)(?:\/|$)/iu.test(location.pathname))return true;
  if(n.closest('.login-container,.login-modal,[data-e2e="login-modal"],.verify-container,[id*="captcha_container"]'))return true;
  const dialog=n.closest('dialog,[role="dialog"],[role="alertdialog"]');
  return !!dialog&&/(扫码登录|验证码登录|手机号登录|密码登录|请完成.{0,6}验证|安全验证)/u.test(text(dialog))&&
   !dialog.querySelector('.note-item,.comment-item,article');
 }
 function xhsCompositeField(n){
  return location.origin==='https://www.xiaohongshu.com'&&/^\/explore\/?$/u.test(location.pathname)&&!location.hash&&
   n?.matches('.wendian-wrapper.search-input .xhs-single-line-row-with-reference textarea.textarea');
 }
 function xhsQuestionField(n){return [n.placeholder||'',n.getAttribute('aria-label')||''].some(value=>/问点|提问|问答|\bAI\b/iu.test(value));}
 function xhsVisible(n){
  const style=getComputedStyle(n);
  return !n.closest('[hidden],[inert],[aria-hidden="true"]')&&style.visibility==='visible'&&Number(style.opacity)>0&&[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 }
 function xhsOrdinaryButton(n){
  const owner=n?.closest('button,[role="button"]');
  return (!owner||owner===n)&&n?.matches('button,[role="button"],[aria-label],[title]')&&
   !n.matches('input,textarea,select,form,[role="searchbox"],[role="combobox"],[contenteditable]')&&xhsVisible(n)&&!n.disabled&&
   !n.closest(writeArea+',a[href],.ai-input-action-btn,[aria-disabled="true"],[aria-label*="问点"],[aria-label*="提问"],[title*="问点"],[title*="提问"]')&&
   /^(?:搜索|搜索笔记|搜笔记)$/u.test(label(n));
 }
 function searchField(n){
  if(!n?.matches('input:not([type]),input[type="text"],input[type="search"],textarea,[role="searchbox"]')||n.readOnly||n.disabled)return false;
  if(xhsCompositeField(n)){
   const markers=[n.placeholder||'',n.getAttribute('aria-label')||''];
   if(xhsQuestionField(n))return false;
   if(markers.some(value=>/^(?:搜索(?:笔记|内容|关键词|你感兴趣的内容|小红书)?|搜笔记)[\s.…]*$/u.test(value.trim()))||
     n.getAttribute('role')==='searchbox'||n.getAttribute('role')==='combobox'&&n.getAttribute('aria-autocomplete')==='list')return true;
   const area=n.closest('.wendian-wrapper.search-input');
   const fields=[...area.querySelectorAll('textarea')].filter(field=>xhsCompositeField(field)&&xhsVisible(field)&&!field.disabled&&!field.readOnly&&!xhsQuestionField(field));
   const controls=[...area.querySelectorAll('button,[role="button"],[aria-label],[title]')].filter(xhsOrdinaryButton);
   return fields.length===1&&fields[0]===n&&controls.length===1;
  }
  return n.id==='search-input'||n.getAttribute('role')==='searchbox'||n.type==='search'||/搜索/u.test(n.placeholder||n.getAttribute('aria-label')||'');
 }
 function writableField(n){
  if(editorField(n))return true;
  return !n.closest(writeArea)&&!n.matches('input[type="file"]')&&(isLogin(n)||searchField(n));
 }
 function searchButton(n){
  const composite=n.closest('.wendian-wrapper.search-input');
  if(composite){
   const action=n.closest('button,[role="button"]')||n.closest('[aria-label],[title]');
   return !!action&&composite.contains(action)&&xhsOrdinaryButton(action)&&
    [...composite.querySelectorAll('textarea')].some(field=>xhsCompositeField(field)&&searchField(field));
  }
  const control=n.closest('button,[role="button"],.search-icon,[aria-label="搜索"],[aria-label="搜索笔记"],[aria-label="搜笔记"],[title="搜索笔记"],[title="搜笔记"]');
  if(!control||control.closest(writeArea))return false;
  const caption=label(control);
  if(caption!=='搜索'&&!(redSite&&/^(?:搜索笔记|搜笔记)$/u.test(caption))&&!control.matches('.search-icon,[aria-label="搜索"]'))return false;
  let area=control.parentElement;
  for(let i=0;area&&area!==document.body&&i<5;i++,area=area.parentElement){
   if([...area.querySelectorAll('input,textarea,[role="searchbox"]')].some(searchField))return true;
  }
  return false;
 }
 const publishIPC=manualMode==='douyin'&&typeof require==='function'?require('electron').ipcRenderer:null;
 function mayPublish(){
  if(!publishIPC||!editing())return false;
  const handles=new Set(),ids=new Set();
  const shown=n=>n.getClientRects().length>0&&getComputedStyle(n).visibility==='visible'&&!n.closest('[hidden],[aria-hidden="true"]');
  const notices=document.querySelectorAll('[role="alertdialog"],[role="alert"],[role="status"],.toast,.verify-container');
  for(const n of notices){
   if(shown(n)&&!n.closest('article,[contenteditable="true"]')&&!n.querySelector('article,textarea,[contenteditable="true"]')&&
    /账号违规|账号.{0,8}(?:受限|封禁|限制使用)|禁止发布|暂时无法发布|(?:操作|访问)频繁|请完成.{0,8}验证|安全验证/u.test(text(n)))return false;
  }
  const areas=document.querySelectorAll('header,[data-e2e="creator-user-info"],[data-e2e="creator-account-menu"],[data-e2e="user-menu"],[role="menu"][aria-label="账号菜单"]');
  for(const area of areas){
   if(!shown(area))continue;
   for(const match of area.innerText.matchAll(/抖音号\s*[:：]\s*([\w.-]{1,80})(?![\w.-])/gu))handles.add(match[1]);
   for(const link of area.querySelectorAll('a[href]')){
    if(!shown(link)||!/^(?:我的主页|我的抖音主页|个人主页|账号主页)$/u.test(label(link)))continue;
    let href;try{href=new URL(link.href);}catch{continue;}if(href.origin!=='https://www.douyin.com')continue;
    const self=/^\/user\/(MS4[\w-]+)\/?$/u.exec(href.pathname);if(self)ids.add(self[1]);
   }
  }
  try{return publishIPC.sendSync('dealer-manual-publish-permission',{ids:[...ids].slice(0,2),handles:[...handles].slice(0,2)})===true;}catch{return false;}
 }
 let submitFrom=null;
 function allowedClick(n,e){
  const control=n.closest('a,button,[role="button"],[role="tab"],[role="menuitem"],[aria-label],[title]')||n;
  if(editing()&&!isLogin(n)){
   const button=n.closest('button,[role="button"],xhs-publish-btn,[data-e2e="publish-button"],.publish-btn,.publish-button');
   if(button&&/^(?:发布|定时发布|立即发布|确认发布|发布作品|发布图文|确认发布作品)$/u.test(label(button))){
    if(!e?.isTrusted||('button' in e&&e.button!==0)||!mayPublish())return false;
    if(e.type==='click'){
     const ticket={button,form:button.form||button.closest('form')};submitFrom=ticket;
     setTimeout(()=>{if(submitFrom===ticket)submitFrom=null;},0);
    }
    return true;
   }
   if(button&&(button.matches('xhs-publish-btn,[data-e2e="publish-button"],.publish-btn,.publish-button')||/^(?:提交|提交审核|发送)$/u.test(label(button))))return false;
  }
  if(editing()&&editorControl(n))return true;
  if(n.closest(writeArea)||n.matches('input[type="file"]')||writeLabel.test(label(control)))return false;
  if(isLogin(n)||writableField(n)||searchButton(n))return true;
  if(redSite&&location.origin==='https://www.xiaohongshu.com'&&/^\/search_result\/?$/u.test(location.pathname)&&
     !n.closest('.note-item,#noteContainer,article,.comments-container,aside,footer')&&
     [label(control),text(n)].some(value=>/^(?:筛选|搜索筛选|筛选条件|排序|搜索排序|最新|最新发布|按发布时间|按时间排序)$/u.test(value)))return true;
  if(/^(?:登录|登录\/注册|立即登录|扫码登录|验证码登录|查看通知)$/u.test(label(control)))return true;
  const anchor=n.closest('a[href]');
  if(anchor)return readURL(anchor);
  if(redSite&&/^\/(?:explore|search_result|discovery\/item|user\/profile\/[a-f\d]{24})\/[a-f\d]{24}\/?$/iu.test(location.pathname)&&
     n.closest('#noteContainer')&&!n.closest('form,aside,nav,.comment-item,[contenteditable="true"]')){
   const toggle=n.closest('#noteContainer .interact-container .chat-wrapper,#noteContainer .interact-container .comment-wrapper');
   if(toggle&&/^(?:评论|\d[\d,.]*(?:万|亿)?)$/u.test(label(toggle)))return true;
   if(control.matches('button,[role="button"],[role="tab"],[aria-controls]')&&
      /^(?:查看(?:全部)?(?:\s*[\d,.万亿]+\s*条?)?评论|全部评论|打开评论区|展开评论区)$/u.test(label(control)))return true;
  }
  if(n.closest('video,audio'))return true;
  return readLabel.test(label(control))||readLabel.test(text(n));
 }
 const stop=e=>{e.preventDefault();e.stopImmediatePropagation();};
 function target(e){
  return e.composedPath().find(n=>n instanceof Element)||null;
 }
 function pointer(e){
  const n=target(e);
  if(guarded()&&n&&!allowedClick(n,e))stop(e);
 }
 for(const name of ['pointerdown','pointerup','mousedown','mouseup','click','auxclick','dblclick','contextmenu']){
  window.addEventListener(name,pointer,{capture:true,passive:false});
 }
 for(const name of ['beforeinput','paste','drop']){
  window.addEventListener(name,e=>{const n=target(e);if(guarded()&&n&&!writableField(n))stop(e);},{capture:true,passive:false});
 }
 for(const name of ['keydown','keypress','keyup']){
  window.addEventListener(name,e=>{
   const n=target(e);if(!guarded()||!n)return;
   if(isLogin(n)&&!n.closest(writeArea))return;
   if(editing()&&(e.ctrlKey||e.metaKey||e.altKey)&&e.key==='Enter'){stop(e);return;}
   if(editorField(n)){
    if(e.key==='Enter'&&editorField(n).localName==='input'){stop(e);return;}
    return;
   }
   if(e.key==='Enter'&&xhsCompositeField(n)){stop(e);return;}
   if(searchField(n)&&!n.closest(writeArea)){
    if(e.key!=='Enter'||!n.matches('textarea')||n.closest('form[role="search"]'))return;
   }else if(['Tab','Escape','PageUp','PageDown','Home','End','ArrowUp','ArrowDown'].includes(e.key)||
    (e.ctrlKey||e.metaKey)&&['c','a','f'].includes(e.key.toLowerCase()))return;
   else if((e.key==='Enter'||e.key===' ')&&allowedClick(n,e))return;
   stop(e);
  },{capture:true,passive:false});
 }
 window.addEventListener('submit',e=>{
  if(!guarded())return;
  const form=target(e);
  if(editing()&&(!form||!isLogin(form))){
   const ticket=submitFrom;submitFrom=null;
   if(!e.isTrusted||!ticket||ticket.form!==form||ticket.button!==e.submitter||!mayPublish())stop(e);
   return;
  }
  if(!form||form.localName!=='form'){stop(e);return;}
  if(isLogin(form))return;
  const fields=[...form.querySelectorAll('input,textarea')];
  if(!form.matches('[role="search"]')||!fields.some(searchField)||
   fields.some(xhsCompositeField)&&(!e.submitter||!searchButton(e.submitter)))stop(e);
 },true);
 // Child-frame input events do not bubble to the host document. Display these
 // frames as previews, except for the platform's own login/verification UI.
 const guardedFrames=new WeakMap();
 function loginFrame(frame){
  if(isLogin(frame))return true;
  try{
   const src=new URL(frame.getAttribute('src')||'about:blank',location.href);
   return src.protocol==='https:'&&/(?:^|\.)(?:xiaohongshu\.com|douyin\.com)$/iu.test(src.hostname)&&
    /(?:^|\/)(?:login|passport|captcha|security\/verify)(?:\/|$)/iu.test(src.pathname);
  }catch{return false;}
 }
 function updateFrame(frame){
  const restricted=guarded()&&!loginFrame(frame);
  if(restricted&&!guardedFrames.has(frame)){
   guardedFrames.set(frame,{inert:frame.inert,tabIndex:frame.getAttribute('tabindex'),pointer:frame.style.pointerEvents});
   frame.inert=true;frame.tabIndex=-1;frame.style.pointerEvents='none';
  }else if(!restricted&&guardedFrames.has(frame)){
   const previous=guardedFrames.get(frame);guardedFrames.delete(frame);
   frame.inert=previous.inert;frame.style.pointerEvents=previous.pointer;
   if(previous.tabIndex===null)frame.removeAttribute('tabindex');else frame.setAttribute('tabindex',previous.tabIndex);
  }
 }
 function inspectFrames(node){
  if(node.nodeType!==Node.ELEMENT_NODE)return;
  if(node.tagName==='IFRAME')updateFrame(node);else node.querySelectorAll('iframe').forEach(updateFrame);
 }
 new MutationObserver(changes=>{
  for(const change of changes){
   if(change.type==='childList')change.addedNodes.forEach(inspectFrames);
   else if(change.target.tagName==='IFRAME')updateFrame(change.target);
  }
 }).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['src','srcdoc']});
 const rescanFrames=()=>document.querySelectorAll('iframe').forEach(updateFrame);
 window.addEventListener('DOMContentLoaded',rescanFrames,{once:true});
 window.navigation?.addEventListener('currententrychange',rescanFrames);
}
