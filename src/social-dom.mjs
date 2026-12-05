// Functions in this file execute inside the selected platform page. No Node access.
export function douyinOriginalAuthorName(value){
 return typeof value==='string'?value.replace(/\r?\n[ \t]*认证徽章[ \t]*$/u,'').trim():'';
}

export function inspectSocial({platform,limit=300,selfProbe=false,fixtureIdentity=true,requireVisibleSelf=false}){
 const visible=n=>Boolean(n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'&&getComputedStyle(n).display!=='none');
 const text=n=>(n?.innerText||n?.textContent||'').trim();
 const region=value=>{
  const clean=String(value||'').trim().replace(/^IP\s*属地\s*[:：]?\s*/iu,'');
  return /^[\p{L}][\p{L} .·’'-]{0,39}$/u.test(clean)&&!/^(未知|中国|来自|IP属地|暂无|回复|编辑于|点赞|刚刚|昨天|今天)$/u.test(clean)?clean:'';
 };
 const locationBadge=['.ip-location','[data-e2e="comment-ip-location"]','[class*="ipLocation"]','[class*="ip-location"]'];
 const splitDateRegion=value=>{
  const parts=String(value||'').split(/\s*[·•・]\s*/u);
  return {date:parts[0],region:parts.length===2?region(parts[1]):''};
 };
 const observedCount=raw=>{
  if(typeof raw==='number')return Number.isSafeInteger(raw)&&raw>=0?raw:null;
  if(typeof raw!=='string')return null;
  const match=/^(\d+(?:\.\d+)?)\s*(万|亿|[kwm])?$/iu.exec(raw.trim().replace(/[,，]/gu,''));
  if(!match)return null;
  const scale={万:10000,亿:100000000,k:1000,w:10000,m:1000000};
  const value=Number(match[1])*(scale[match[2]?.toLowerCase()]||1);
  return Number.isFinite(value)&&value>=0?Math.round(value):null;
 };
 const selectors=platform==='xhs'?'.comment-item':'[data-e2e="comment-item"], [data-e2e="comment-level-1"], [data-e2e="comment-level-2"]';
 const shown=n=>visible(n)&&!n.closest('[hidden],[inert],[aria-hidden="true"]');
 const outer=nodes=>nodes.filter(n=>!nodes.some(p=>p!==n&&p.contains(n)));
 const details=outer([...document.querySelectorAll('#noteContainer,[data-e2e="video-detail"],[data-e2e="note-detail"]')].filter(shown));
 const scope=details[0]||document.querySelector('main,[role="main"]')||document;
 const panels=outer([...document.querySelectorAll('.comments-container,.comments-list,[data-e2e="comment-list"],[data-e2e="comment-panel"]')].filter(shown));
 const within=panels.filter(p=>scope.contains(p));
 const eligible=within.length?within:panels;
 const source=eligible[0]||scope;
 const allRows=limit>0&&details.length<=1&&eligible.length<=1?[...source.querySelectorAll(selectors)].filter(shown):[];
 let start=0;
 if(allRows.length>limit){
  // Appending rows does not remove the old DOM. A bounded read follows the
  // actual comment pane, including when its scrolling ancestor wraps the work.
  let top=0,bottom=innerHeight;
  for(let n=source;n?.nodeType===1&&n!==document.body;n=n.parentElement){
   if(/^(auto|scroll|hidden|clip|overlay)$/u.test(getComputedStyle(n).overflowY)){
    const y=n.getBoundingClientRect().top+n.clientTop;top=Math.max(top,y);bottom=Math.min(bottom,y+n.clientHeight);
   }
  }
  const firstVisible=bottom>top?allRows.findIndex(n=>{
   const r=n.getBoundingClientRect();
   return r.bottom>top&&r.top<bottom&&!(r.top<top&&n.querySelector(selectors));
  }):-1;
  if(firstVisible>0)start=Math.min(firstVisible,allRows.length-limit);
 }
 const nodes=allRows.slice(start,start+limit);
 const commentId=n=>n?.getAttribute('data-comment-id')||n?.getAttribute('data-id')||n?.id||[...(n?.querySelectorAll('[id^="tooltip_"]')||[])].find(t=>t.closest(selectors)===n)?.id.replace(/^tooltip_/,'')||null;
 const authorNameSelector='.author-wrapper .name,.author .name,.user-name,[data-e2e="comment-user-name"],.comment-item-info-wrap a [data-click-from="title"]';
 const authorNodesSelector=authorNameSelector+',.author-wrapper a[href],.author a[href],a.author[href],.comment-item-info-wrap a[href]';
 const platformDomain=platform==='xhs'?'xiaohongshu.com':'douyin.com';
 const profilePrefix=platform==='xhs'?'/user/profile/':'/user/';
 const absentId=/^(?:0+|unknown|undefined|null|none|nil|nan|false|true|anonymous|deleted|guest|self|me|user|profile|index|home|(?:unknown|anonymous|deleted)[-_]user|(?:user|author|red)[-_]id|uid|sec_uid|not[-_]available)$/iu;
 const cleanId=value=>{
  const id=value?.trim();
  if(!id||!/^[A-Za-z\d][A-Za-z\d_-]{0,191}$/u.test(id)||absentId.test(id)||/^(?:comment|dom|rpa)[-_:]/iu.test(id))return null;
  return platform==='xhs'&&/^[a-f\d]{24}$/iu.test(id)?id.toLowerCase():id;
 };
 const commentAuthor=(node,nativeId)=>{
  // Reply targets and nested comments have their own author. Only the current comment header is evidence.
  const nodes=[...node.querySelectorAll(authorNodesSelector)].filter(n=>{
   const body=n.closest('.content,.comment-item-content,[data-e2e="comment-text"],[class*="comment-content"]');
   return n.closest(selectors)===node&&(!body||body===node||!node.contains(body));
  });
  const user=nodes.find(n=>n.matches(authorNameSelector))||nodes[0];
  const links=new Set(nodes.map(n=>n.closest('a')||n.querySelector('a')).filter(Boolean));
  const attributes=new Set([node.getAttribute('data-author-id')]);
  const numbers=new Set([node.getAttribute('data-author-red-id')]);
  for(const owner of new Set([...nodes,...links])){
   attributes.add(owner.getAttribute('data-author-id'));
   attributes.add(owner.getAttribute(platform==='xhs'?'data-user-id':'data-sec-uid'));
   if(platform==='xhs')numbers.add(owner.getAttribute('data-red-id')||owner.getAttribute('data-xhs-number'));
  }
  const ids=new Set([...attributes].map(cleanId).filter(Boolean));
  let conflict=false;
  for(const link of links){
   const raw=link.getAttribute('href')?.trim();
   if(!raw)continue;
   try{
    const url=new URL(raw,'https://www.'+platformDomain);
    const match=(platform==='xhs'?/^\/user\/profile\/([^/]+)\/?$/u:/^\/user\/([^/]+)\/?$/u).exec(url.pathname);
    const id=cleanId(match?.[1]);
    if(!/^(?:\/|https:\/\/)/iu.test(raw)||/[\s\\]/u.test(raw)||url.protocol!=='https:'||url.username||url.password||url.port||(url.hostname!==platformDomain&&url.hostname!=='www.'+platformDomain)||!id)conflict=true;
    else ids.add(id);
   }catch{conflict=true;}
  }
  if(ids.size>1||ids.has(cleanId(nativeId?.replace(/^comment-/u,''))))conflict=true;
  const id=conflict?null:[...ids][0]||null;
  const handles=platform==='xhs'?[...new Set([...numbers].map(v=>v?.trim()).filter(v=>v&&/^[A-Za-z\d][A-Za-z\d_-]{0,63}$/u.test(v)&&!absentId.test(v)))]:[];
  return {author:text(user).split('\n')[0],author_id:id,author_url:id?'https://www.'+platformDomain+profilePrefix+id:null,
   red_id:!conflict&&handles.length===1?handles[0]:null,...(conflict?{author_identity_conflict:true}:{}),...(handles.length>1?{red_id_conflict:true}:{})};
 };
 const result=[];
 const owned=(node,el)=>el&&shown(el)&&el.closest(selectors)===node&&!el.querySelector(selectors);
 const field=(node,names,accept=()=>true)=>{
  for(const name of names){
   const head=node.querySelector(name);
   if(owned(node,head)&&accept(head))return head;
   if(head){const found=[...node.querySelectorAll(name)].find(el=>owned(node,el)&&accept(el));if(found)return found;}
  }
 };
 const chrome='button,a[role=button],[role=button],time,.date,.time,.ip-location,.reply,.author,.author-wrapper,.like,.like-wrapper,.comment-item-stats-container,[contenteditable]';
 const hasBodyText=value=>Boolean(value&&!(platform==='xhs'&&/^回复\s*[^:：\n]+[:：]$/u.test(value)));
 for(const [index,node] of nodes.entries()){
  const neighbor=platform==='douyin'?field(node,['.comment-item-info-wrap'])?.nextElementSibling:null;
  const douyinBody=owned(node,neighbor)&&!neighbor.matches(chrome)&&!neighbor.querySelector(chrome)&&
   !/^(?:(?:\d+\s*(?:秒|分钟|小时|天|周|月|年)前|刚刚|今天|昨天|前天|\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?)(?:\s*[·•]\s*\S+)?|回复|点赞)$/u.test(text(neighbor))?neighbor:null;
  const body=field(node,platform==='xhs'?['.content .note-text','.note-text','.content','.comment-item-content']:['[data-e2e="comment-text"]','.comment-item-content','[class*="comment-content"]'],el=>hasBodyText(el.innerText.trim()))||douyinBody;
  const direct=()=>[...node.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim();
  const plain=node.childElementCount===1?node.firstElementChild:null;
  const candidate=body?body.innerText.trim():direct()||(plain?.matches('span,div,p')&&!plain.attributes.length&&!plain.childElementCount&&owned(node,plain)?plain.innerText.trim():'');
  const nativeId=commentId(node);
  const attachmentOnly=!hasBodyText(candidate)&&platform==='xhs'&&Boolean(nativeId&&[...node.querySelectorAll('img[src],img[data-src]')].some(img=>{
   const container=img.closest('.content,.note-text,.comment-item-content,.comment-image,.comment-img,.comment-picture');
   return owned(node,img)&&owned(node,container)&&!img.closest('.author-wrapper,.author,.avatar,.avatar-container,button,[role="button"]');
  }));
  if(!attachmentOnly&&!hasBodyText(candidate))continue;
  const value=attachmentOnly?'[图片评论]':candidate;
  const author=commentAuthor(node,nativeId);const key=`rpa-comment-${start+index}`;node.setAttribute('data-rpa-key',key);
  const ancestor=node.parentElement?.closest(selectors);
  let parent=node.getAttribute('data-parent-id')||commentId(ancestor)||null;
  // XHS renders replies as siblings inside a thread, rather than inside the
  // parent comment. A reply-to-user prefix is not evidence of a direct parent.
  const threadRoot=platform==='xhs'?node.closest('.parent-comment')?.querySelector(':scope > .comment-item'):null;
  const threadId=threadRoot&&threadRoot!==node?commentId(threadRoot):parent;
  const replyPrefix=platform==='xhs'&&/^回复\s*.+?[:：]/u.test(text(field(node,['.content'])));
  if(!parent&&threadId&&!replyPrefix)parent=threadId;
  const stableId=nativeId||'dom:'+JSON.stringify([threadId||null,parent,author.author_id||author.author,value]);
  const replies=[...node.querySelectorAll('button,[role="button"],.reply,[data-e2e="comment-reply"],span')].filter(n=>visible(n)&&n.closest(selectors)===node&&/^(回复|Reply)$/i.test(text(n)));
  const reply=replies.find(n=>n.matches('button,[role="button"],.reply,[data-e2e="comment-reply"]'))||replies[0];
  if(reply)reply.setAttribute('data-rpa-reply',key);
  const avatarNode=[...node.querySelectorAll('.avatar img,img.avatar,.author-wrapper img,.avatar-container img,[data-e2e="comment-avatar"] img,.comment-item-avatar img')].find(img=>{
   if(img.closest(selectors)!==node||img.closest('.content,.note-text,[data-e2e="comment-text"]'))return false;
   const link=img.closest('a[href]');return !link||!author.author_id||new URL(link.href).pathname.replace(/\/$/,'')===profilePrefix+author.author_id;
  });
  const avatar=author.author_identity_conflict?'':avatarNode?.currentSrc||avatarNode?.getAttribute('data-src')||avatarNode?.src||'';
  const time=field(node,['time','.date','.time']),nextTime=douyinBody?.nextElementSibling;
  const when=splitDateRegion(text(time||(owned(node,nextTime)&&!nextTime.matches(chrome)?nextTime:null)));
  const ipLocation=region(text(field(node,locationBadge)))||when.region;
  const like=field(node,['.like-wrapper .count','.like .count','.comment-item-stats-container p','[data-e2e="comment-like"]','[aria-label*="赞"]']);
  const likeLabel=text(like)||like?.getAttribute('aria-label')||'';
  const likeCount=observedCount(likeLabel.replace(/^(?:点赞|已赞|赞)\s*[:：]?\s*|\s*(?:个赞|赞)$/gu,''));
  result.push({id:stableId,native_id:nativeId,text:value,...(attachmentOnly?{attachmentOnly}:{}),...author,avatar,ipLocation,parent_id:parent,thread_id:threadId||null,likes:text(like)||null,...(likeCount!==null?{likeCount}:{}),time:when.date||null,publishedAt:time?.getAttribute('datetime')||null,reply_count:null,selector:`[data-rpa-key="${key}"]`,replySelector:reply?`[data-rpa-reply="${key}"]`:null});
 }
 // The XHS sidebar uses a list and may be hidden at narrow viewport widths.
 // Require the actual self entry and adjacent navigation destinations; post and
 // comment author links cannot establish the identity of the signed-in account.
 const selfLinks=platform==='xhs'?[...document.querySelectorAll('a[href*="/user/profile/"]')].filter(a=>{
  const menu=a.closest('ul,nav,aside,[role="navigation"]');
  const accountEntry=a.matches('.side-bar li.user.side-bar-component a.link-wrapper');
  return (!requireVisibleSelf||visible(a))&&a.origin===location.origin&&text(a)==='我'&&(accountEntry||menu&&menu.querySelector('a[href*="/explore"]')&&menu.querySelector('a[href*="/notification"]'));
 }):[...document.querySelectorAll('[data-e2e="user-avatar"] a[href*="/user/"],a[data-e2e="user-profile-link"],aside a[href*="/user/"],nav a[href*="/user/"]')].filter(a=>visible(a)&&(a.closest('[data-e2e="user-avatar"],[data-e2e="user-profile-link"]')||/^(我|我的|个人主页)$/.test(text(a))));
 const selfIDs=new Set(selfLinks.map(a=>a.href.match(/\/(?:user\/profile|user)\/([^/?#]+)/)?.[1]).filter(v=>v&&v!=='self'));
 const ownLink=selfIDs.size===1?selfLinks.find(a=>a.href.includes('/'+[...selfIDs][0])):null;
 let ownID=fixtureIdentity&&document.body.dataset.rpaFixture==='yes'?document.body.dataset.selfId:ownLink?.href.match(/\/(?:user\/profile|user)\/([^/?#]+)/)?.[1]||null;
 // Only the authenticated /user/self page can establish this canonical ID.
 // A canonical tag on a video or someone else's profile is not self evidence.
 if(platform==='douyin'&&location.pathname==='/user/self'&&visible(document.querySelector('[data-e2e="user-detail"]'))){
  try{const canonical=new URL(document.querySelector('link[rel="canonical"]')?.href);if(canonical.hostname==='www.douyin.com'&&/^\/user\/MS4[a-zA-Z0-9_-]+$/.test(canonical.pathname))ownID=canonical.pathname.split('/')[2];}catch{}
 }
 if(platform==='douyin'&&selfProbe&&!ownID&&location.hostname==='www.douyin.com'){
  const id=/^\/user\/(MS4[A-Za-z0-9_-]+)\/?$/.exec(location.pathname)?.[1];
  const profile=document.querySelector('[data-e2e="user-detail"],[data-e2e="user-info"]');
  if(id&&visible(profile)&&[...profile.querySelectorAll('button,a,[role="button"]')].some(n=>visible(n)&&/^(编辑资料|编辑个人资料)$/.test(text(n))))ownID=id;
 }
 const data={comments:result,accountId:ownID,accountName:text(ownLink)||null,documentURL:location.href,commentDocumentTime:performance.timeOrigin};
 if(eligible.length===1&&nodes.length>1&&result.length===nodes.length&&result.every(r=>r.native_id&&r.id===r.native_id))
  data.commentWindow={start,count:nodes.length};
 const authorPath=platform==='xhs' && /^\/user\/profile\/([a-f\d]{24})\/[a-f\d]{24}\/?$/iu.exec(location.pathname);
 if(authorPath){
  const note=details.length===1 && details[0].id==='noteContainer' ? details[0] : null;
  const authors=note?[...note.querySelectorAll('.author-wrapper a[href],.author a[href],a.author[href],.author-container a[href]')].filter(a=>shown(a)&&!a.closest('.comment-item,.comments-container')):[];
  const expected='/user/profile/'+authorPath[1].toLowerCase();
  data.postUnconfirmed=!authors.length||!authors.every(a=>a.origin===location.origin&&a.pathname.toLowerCase().replace(/\/$/u,'')===expected);
  if(data.postUnconfirmed)data.comments=[];
 }
 const workPath=platform==='xhs'
  ? authorPath||/^\/(?:explore|search_result|discovery\/item)\/[a-f\d]{24}\/?$/iu.test(location.pathname)
  : /^\/(?:video|note)\/\d+\/?$/u.test(location.pathname)||/^\d+$/u.test(new URLSearchParams(location.search).get('modal_id')||'');
 if(workPath&&details.length===1&&!data.postUnconfirmed){
  const detail=details[0], excluded='.comments-container,.comment-item,.comment-list,[data-e2e="comment-list"],aside,nav';
  const fields=selector=>[...detail.querySelectorAll(selector)].filter(el=>shown(el)&&!el.closest(excluded)&&!el.querySelector(excluded));
  const bodies=outer(fields(platform==='xhs'?'#detail-desc,.note-content .desc,.note-content .note-text':'[data-e2e="video-desc"],[data-e2e="note-desc"]'));
  if(bodies.length===1){const body=bodies[0].innerText.trim();if(body)data.noteBody=body.slice(0,16000);}
  if(platform==='xhs'){
   const titles=outer(fields('#detail-title,.note-content .title,.note-title'));
   if(titles.length===1)data.noteTitle=titles[0].innerText.trim();
  }
  const dates=outer(fields(platform==='xhs'?'.bottom-container .date,.note-content .date,time[datetime]':'[data-e2e="video-publish-time"],[data-e2e="note-publish-time"],time[datetime]'));
  const regions=new Set(fields(locationBadge.join(',')+', [data-e2e="video-ip-location"], [data-e2e="note-ip-location"]')
   .map(el=>region(text(el))).filter(Boolean));
  if(dates.length===1){
   const shownDate=splitDateRegion(text(dates[0]));
   if(shownDate.region)regions.add(shownDate.region);
   const value=dates[0].getAttribute('datetime')||shownDate.date;
   if(/^编辑于/u.test(value))data.noteUpdated=value.replace(/^编辑于\s*/u,'');
   else data.notePublished=value.replace(/^(?:发布于|发布时间[:：]?)\s*/u,'');
  }
  if(platform==='xhs'){
   const id=location.pathname.match(/(?:^\/(?:explore|search_result|discovery\/item)\/|^\/user\/profile\/[a-f\d]{24}\/)([a-f\d]{24})\/?$/iu)?.[1];
   const note=id&&window.__INITIAL_STATE__?.note?.noteDetailMap?.[id]?.note;
   if(note&&(note.noteId||note.id)===id){
    if(note.time)data.notePublishedAt=note.time;
    const ownerId=cleanId(note.user?.userId||note.user?.id);
    if(ownerId&&note.user?.nickname)data.noteAuthor={id:ownerId,name:String(note.user.nickname).trim(),avatar:note.user.avatar||note.user.image||''};
    const label=region(note.ipLocation);
    if(label)regions.add(label);
    const info=note.interactInfo;
    const values={likes:info?.likedCount,favorites:info?.collectedCount,comments:info?.commentCount,shares:info?.shareCount};
    data.noteMetrics=Object.fromEntries(Object.entries(values).flatMap(([key,value])=>{
     const count=observedCount(value);
     return count===null?[]:[[key,count]];
    }));
   }
  }
  if(platform==='douyin'&&location.hostname==='www.douyin.com'&&/^\/video\/\d+\/?$/u.test(location.pathname)){
   const authorLinks=fields('[data-e2e="user-info"] a[href*="/user/"]').flatMap(link=>{
    const id=link.href.match(/^https:\/\/www\.douyin\.com\/user\/([a-z\d_-]+)\/?(?:[?#]|$)/iu)?.[1];
    return id?[{id,link}]:[];
   });
   const names=authorLinks.flatMap(({id,link})=>{
    const label=link.querySelector('[data-click-from="title"]');
    const name=shown(label)?text(label):'';
    return id&&name?[{id,name}]:[];
   });
   if(names.length===1){
    const {id,name}=names[0];
    const images=authorLinks.filter(row=>row.id===id)
     .flatMap(({link})=>[...link.querySelectorAll('img')]).filter(shown);
    data.noteAuthor={id,name,...(images.length===1?{avatar:images[0].currentSrc||images[0].src}:{})};
   }
   const workInfo=[...document.querySelectorAll('[data-e2e="detail-video-info"]')].filter(shown);
   const published=workInfo.length===1?[...workInfo[0].querySelectorAll('[data-e2e="detail-video-publish-time"]')].filter(el=>shown(el)&&!el.closest(excluded)):[];
   if(published.length===1){
    const shownDate=splitDateRegion(text(published[0]));
    if(shownDate.region)regions.add(shownDate.region);
    const value=published[0].getAttribute('datetime')||shownDate.date;
    data.notePublished=value.replace(/^发布时间[:：]?\s*/u,'');
   }
   const shares=workInfo.length===1?[...workInfo[0].querySelectorAll('[data-e2e="video-share-icon-container"]')].filter(el=>
    shown(el)&&!el.closest(excluded)&&el.querySelector('[data-e2e="video-share-container"]')):[];
   if(shares.length===1){
    const share=shares[0],actions=[...share.parentElement.children].filter(shown);
    const fields=[['likes','0 0 90 94'],['comments','0 0 99 99'],['favorites','0 0 100 100'],['shares','0 0 99 99']];
    // The original video presents these four counters together. The labeled
    // share action and the icon layout distinguish them from comment actions.
    if(actions.length===fields.length&&actions.at(-1)===share&&fields.every(([,box],i)=>
     actions[i].querySelector('svg')?.getAttribute('viewBox')===box)){
     const commentsLabel=text(actions[1]);
     data.detailCommentCountExact=/^\d+(?:[,，]\d{3})*$/u.test(commentsLabel);
     data.detailMetrics=Object.fromEntries(fields.flatMap(([key],i)=>{
      const count=observedCount(text(actions[i]));
      return count===null?[]:[[key,count]];
     }));
    }
   }
  }
  if(regions.size===1)data.noteRegion=[...regions][0];
 }
 return data;
}

export function locateEditor(){
 const visible=n=>Boolean(n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden');
 const candidates=[...document.querySelectorAll('#content-textarea, .content-input[contenteditable="true"], [data-e2e="comment-input"], .comment-input textarea, textarea[placeholder*="回复"], textarea[placeholder*="评论"], div[contenteditable="true"], p[contenteditable="true"]')].filter(n=>visible(n)&&!n.closest('form')?.querySelector('input[type="password"]'));
 const unique=[...new Set(candidates)];
 if(unique.length!==1)return {ok:false,reason:unique.length?'回复输入框不唯一，请先在浏览器确认目标。':'没有找到可用的回复输入框。'};
 const node=unique[0];node.setAttribute('data-rpa-editor','current');
 const context=node.closest('.engage-bar')?.querySelector('.reply-content');
 const label=context?.querySelector('.reply'),body=context?.querySelector('.content');
 let replyContext=context&&visible(context)&&label&&visible(label)&&body&&visible(body)?{label:(label.innerText||'').trim(),text:(body.innerText||'').trim()}:null;
 const comment=node.closest('[data-e2e="comment-item"]');
 if(comment){const info=comment.querySelector('.comment-item-info-wrap'),author=info?.querySelector('a [data-click-from="title"]'),id=info?.querySelector('[id^="tooltip_"]')?.id.replace(/^tooltip_/,'');if(id&&author&&info.nextElementSibling)replyContext={label:'回复 '+(author.innerText||'').trim(),text:(info.nextElementSibling.innerText||'').trim(),commentId:id};}
 return {ok:true,selector:'[data-rpa-editor="current"]',placeholder:node.getAttribute('placeholder')||node.getAttribute('data-placeholder')||'',replyContext,nativeInput:node.classList.contains('public-DraftEditor-content')};
}
export function locateSend(){
 const visible=n=>Boolean(n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'&&!n.disabled&&n.getAttribute('aria-disabled')!=='true');
 const nodes=[...document.querySelectorAll('button,[role="button"],[data-e2e="comment-send"],.submit')].filter(n=>visible(n)&&/^(发送|发布评论|Send)$/i.test((n.innerText||n.getAttribute('aria-label')||'').trim()));
 const unique=nodes.filter(n=>!nodes.some(p=>p!==n&&p.contains(n)));
 // The observed Douyin composer uses an enabled pink arrow with no text or
 // ARIA name. Bind to this editor's own active send control and known glyph;
 // a layout/icon change must fail rather than select an arbitrary sibling.
 if(!unique.length){
  const editor=document.querySelector('[data-rpa-editor="current"]'),scope=editor?.closest('.comment-input-inner-container');
  const icons=scope&&editor.innerText.trim()?[...scope.querySelectorAll('.commentInput-right-ct span.wchsYBpK.jfGCpJo0')].filter(n=>visible(n)&&n.querySelector('svg path[fill="#FE2C55"][d^="M17.5 30C23.851"]')):[];
  if(icons.length===1){icons[0].setAttribute('data-rpa-send','current');return {ok:true,selector:'[data-rpa-send="current"]',method:'douyin_composer_arrow'};}
 }
 if(unique.length!==1)return {ok:false,reason:'发送按钮缺失或不唯一，请在浏览器检查。'};
 unique[0].setAttribute('data-rpa-send','current');return {ok:true,selector:'[data-rpa-send="current"]'};
}
export function expandReplies(){
 const roots=[...document.querySelectorAll('.comments-container,[data-e2e="comment-list"],.comments-list')];
 const nodes=roots.flatMap(r=>[...r.querySelectorAll('button,span,div,a')]).filter(n=>n.getClientRects().length&&/^(展开\s*\d+\s*条回复|展开更多回复|查看\s*\d+\s*条回复|更多回复)$/.test((n.innerText||'').trim()));
 const el=nodes.find(n=>!nodes.some(p=>p!==n&&p.contains(n)));if(!el)return false;el.click();return true;
}

export function inspectPostLinks({platform,searchOnly=false,xhsNoteCards=false,expectedQuery,xhsPage,checkEmpty=false,scrollResults}){
 const result=[],seen=new Map();
 const hasBox=n=>[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 const displayed=n=>!n.closest('[hidden],[aria-hidden="true"],[inert]')&&getComputedStyle(n).visibility==='visible';
 const rendered=n=>displayed(n)&&(hasBox(n)||getComputedStyle(n).display==='contents'&&[...n.querySelectorAll('*')].some(child=>displayed(child)&&hasBox(child)));
 const resultRegion='#searchResultItems,[data-e2e="search-result-list"],[data-e2e="search-result-container"]';
 const shown=(parent,selector)=>[...parent.querySelectorAll(selector)].filter(rendered);
 const hasTabs=region=>{
  if(region.matches?.('[role="tablist"]')){
   const labels=shown(region,'[role="tab"]').map(n=>n.innerText.trim());
   if(['综合','视频','用户'].every(label=>labels.includes(label)))return true;
  }
  const walker=document.createTreeWalker(region,NodeFilter.SHOW_TEXT);
  for(let node;node=walker.nextNode();){
   if(node.nodeValue.trim()!=='视频'||!rendered(node.parentElement))continue;
   for(let n=node.parentElement,depth=0;n&&depth<6;n=n.parentElement,depth++){
    const labels=(n.innerText||n.textContent||'').replace(/\s+/gu,'').replace(/多列|单列|筛选/gu,'');
    if(labels.length>30)break;
    if(/^(?:综合|视频|用户|直播|图文)+$/u.test(labels)&&labels.includes('综合')&&labels.includes('用户'))return true;
    if(n===region)break;
   }
  }
  return false;
 };
 let roots=[document],boundary=document,resultArea='';
 const isDouyinResults=searchOnly&&platform==='douyin';
 const isXhsResults=searchOnly&&platform==='xhs',snapshot=isXhsResults&&typeof xhsPage==='string';
 const pageState=snapshot?{matched:false,ready:document.readyState,documentTime:performance.timeOrigin,count:0,empty:false,posts:[]}:null;
 if(snapshot){
  if(location.origin!=='https://www.xiaohongshu.com'||!/^\/search_result\/?$/u.test(location.pathname)||location.hash||
   location.href!==xhsPage||new URLSearchParams(location.search).getAll('keyword').length!==1)return pageState;
  pageState.matched=true;
 }
 const areaCache=new WeakMap();
 function outsideResults(node){
  const checked=[];
  for(let n=node;n&&n!==boundary;n=n.parentElement){
   if(areaCache.has(n)){const value=areaCache.get(n);for(const child of checked)areaCache.set(child,value);return value;}
   checked.push(n);
   const excluded=n.matches('aside,nav,header,footer,[role="navigation"],[role="complementary"],[data-e2e="video-detail"],[data-e2e="note-detail"],[data-e2e="video-player"],[data-e2e="comment-list"],.comment-item')||isXhsResults&&n.matches('dialog,[role="dialog"],#noteContainer,.comments-container');
   const heading=n.matches('section,[role="region"],[role="list"]')||isXhsResults&&n.matches('div,main')&&!n.closest('.note-item')?n.querySelector(':scope > h1,:scope > h2,:scope > h3,:scope > [role="heading"]'):null;
   const recommendation=/^(?:相关推荐|为你推荐|猜你喜欢|相关搜索|大家都在搜|热搜榜)$/u;
   if(excluded||recommendation.test((n.getAttribute('aria-label')||'').trim())||heading&&rendered(heading)&&recommendation.test(heading.innerText.trim())){
    for(const child of checked)areaCache.set(child,true);return true;
   }
  }
  for(const child of checked)areaCache.set(child,false);
  return false;
 }
 if(isDouyinResults){
  if(expectedQuery!==undefined){
   const term=/^\/(?:(?:jingxuan|(?:video|note)\/\d+)\/)?search\/([^/]+)\/?$/u.exec(location.pathname)?.[1];
   try{if(location.origin!=='https://www.douyin.com'||!term||new URLSearchParams(location.search).has('modal_id')||decodeURIComponent(term)!==expectedQuery)return [];}catch{return [];}
   const shownTerms=shown(document,'input[data-e2e="searchbar-input"]').map(n=>n.value.trim()).filter(Boolean);
   if(shownTerms.some(value=>value!==expectedQuery))return [];
  }
  const dialogs=shown(document,'dialog[open],[aria-modal="true"],[role="dialog"]').filter(hasTabs);
  const front=dialogs.filter(n=>!dialogs.some(other=>other!==n&&n.contains(other)));
  if(front.length>1)return [];
  boundary=front[0]||document;
  let panels=shown(boundary,'[role="tabpanel"]');
  const tabs=shown(boundary,'[role="tab"][aria-selected="true"]').filter(n=>hasTabs(n.closest('[role="tablist"]')||n.parentElement));
  if(tabs.length>1||tabs.length&&!['综合','视频'].includes(tabs[0].innerText.trim()))return [];
  const active=tabs[0],linked=active&&panels.filter(n=>active.getAttribute('aria-controls')?.split(/\s+/u).includes(n.id)||active.id&&n.getAttribute('aria-labelledby')?.split(/\s+/u).includes(active.id));
  if(linked?.length)panels=linked;
  else if(!front.length)panels=[];
  if(panels.length>1)return [];
  if(panels.length){boundary=panels[0];resultArea='search-tabpanel';}
  const explicit=shown(boundary,resultRegion).filter(n=>!outsideResults(n));
  if(explicit.length){roots=explicit;resultArea||='search-result-list';}
  else if(panels.length)roots=panels;
  else{
   roots=shown(boundary,'.search-result-card,[data-e2e="search-result-item"],[data-e2e="search-result"]').filter(n=>!outsideResults(n));
   resultArea='search-result-card';
  }
 }else if(isXhsResults){
  const regions=shown(document,resultRegion).filter(n=>!outsideResults(n));
  const mains=shown(document,'main,[role="main"]').filter(n=>!outsideResults(n));
  roots=regions.length?regions:mains.length<=1?[mains[0]||document]:[];
 }
 const searchRoots=roots;
 const noteCards=(xhsNoteCards||snapshot)&&platform==='xhs'?[...new Set(roots.flatMap(root=>root.matches?.('.note-item')?[root]:shown(root,'.note-item')))].filter(card=>
  !card.closest('nav,aside,header,footer,[role="navigation"],[role="complementary"],dialog,[role="dialog"]')&&(!isXhsResults||!outsideResults(card))):[];
 if(xhsNoteCards&&platform==='xhs'){
  roots=noteCards;
 }
 function onTop(a){
  const targets=hasBox(a)?[a]:[...a.querySelectorAll('*')].filter(n=>displayed(n)&&hasBox(n));
  for(const n of targets)for(const r of n.getClientRects()){
   const left=Math.max(0,r.left),right=Math.min(innerWidth,r.right),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
   if(left>=right||top>=bottom)continue;
   for(const fraction of [.5,.25,.75]){
    const hit=document.elementFromPoint(left+(right-left)*fraction,top+(bottom-top)/2);
    if(hit&&a.contains(hit))return true;
   }
  }
  return false;
 }
 const domain=platform==='xhs'?'xiaohongshu.com':'douyin.com';
 const douyinCardSelector='.search-result-card,[data-e2e="search-result-item"],[data-e2e="search-result"],[data-e2e="search-card"],[data-e2e="video-card"]';
 let viewport=null;
 if(scrollResults){
  if(!searchOnly||location.href!==scrollResults.url||performance.timeOrigin!==scrollResults.documentTime)return null;
  const cards=isXhsResults?noteCards:[...new Set(searchRoots.flatMap(root=>
   root.matches?.(douyinCardSelector)?[root]:shown(root,douyinCardSelector+',li:has(a[href^="/video/"],a[href^="/note/"],a[href^="?modal_id="])')))].filter(n=>!outsideResults(n));
  const loadingSelector='[aria-busy="true"],[role="progressbar"]';
  const busy=searchRoots.some(root=>root.matches?.(loadingSelector)||shown(root,loadingSelector).some(n=>
   !outsideResults(n)&&!n.closest('.note-item,article,'+douyinCardSelector)));
  const portFor=card=>{
   for(let n=card.parentElement;n&&n!==document.documentElement&&n!==document.body;n=n.parentElement){
    if(n.scrollHeight>n.clientHeight+2&&/^(?:auto|scroll|overlay)$/u.test(getComputedStyle(n).overflowY))return n;
   }
   return document.scrollingElement;
  };
  const ports=new Set(cards.filter(onTop).map(portFor));
  if(ports.size!==1)return {unavailable:true,busy};
  const port=[...ports][0],outer=port===document.scrollingElement;
  const rect=outer?{top:0,bottom:innerHeight}:port.getBoundingClientRect();
  const bottom=Math.min(innerHeight,rect.bottom),height=bottom-Math.max(0,rect.top);
  let cardBottom=-Infinity;
  for(const card of cards)if(portFor(card)===port)cardBottom=Math.max(cardBottom,card.getBoundingClientRect().bottom);
  const distance=Math.min(Math.floor(height*.8),Math.ceil(cardBottom-bottom),Math.ceil(port.scrollHeight-port.clientHeight-port.scrollTop));
  viewport={canMove:height>0&&distance>2,position:Math.round(port.scrollTop),busy};
  if(scrollResults.action==='probe')return viewport;
  if(scrollResults.action==='advance'){
   if(!viewport.canMove)return {moved:false,busy};
   if(Date.now()>=scrollResults.until)return null;
   const before=port.scrollTop;port.scrollBy({top:distance,behavior:'instant'});
   return {moved:port.scrollTop>before+1};
  }
 }
 const coverMetrics=/^\d{2}:[0-5]\d[ \t]*\r?\n[ \t]*\d+[ \t]*(?:\r?\n|$)/u;
 const generalWaterfall=isDouyinResults&&location.origin==='https://www.douyin.com'&&
  new URLSearchParams(location.search).get('type')==='general';
 const ownsWorkLink=(card,origin,id)=>![...card.querySelectorAll('a[href]')].some(link=>{
  let target;try{target=new URL(link.href);}catch{return false;}
  const other=/^\/(?:video|note)\/(\d+)\/?$/u.exec(target.pathname)?.[1]||target.searchParams.get('modal_id');
  return target.origin===origin&&other&&other!==id;
 });
 function waterfallDescription(card,anchor,origin,id){
  if(!generalWaterfall||origin!==location.origin||!card?.closest('.waterFallScrollContainer,#waterFallScrollContainer,[data-e2e="waterFallScrollContainer"]')||
     !searchRoots.some(root=>root.matches?.(resultRegion)&&root.contains(card)))return '';
  const belongs=node=>node.closest('.search-result-card')===card&&!outsideResults(node);
  const covers=shown(card,'.videoImage').filter(belongs);
  if(covers.length!==1)return '';
  const cover=covers[0],excluded='.author,.author-wrapper,[data-e2e="video-author"],a[href*="/user/"],button,[role="button"]';
  const captions=shown(card,'.hu36PKCP').filter(node=>belongs(node)&&!cover.contains(node)&&!node.closest(excluded)&&node.innerText.trim());
  if(captions.length!==1)return '';
  const caption=captions[0];
  if(!cover.contains(anchor)&&!anchor.contains(cover)&&!anchor.contains(caption))return '';
  return ownsWorkLink(card,origin,id)?caption.innerText.trim():'';
 }
 const anchors=new Set(roots.flatMap(root=>[...root.querySelectorAll('a[href]')]));
 for(const root of roots)if(root.matches?.('a[href]'))anchors.add(root);
 const wrappedCards=new Map();
 for(const card of roots){
  if(!card.matches?.('.search-result-card'))continue;
  const wrapper=card.closest('a[href]');
  if(wrapper&&wrapper.querySelectorAll('.search-result-card').length===1){wrappedCards.set(wrapper,card);anchors.add(wrapper);}
 }
 for(const a of anchors){
  if(!rendered(a)||searchOnly&&outsideResults(a))continue;
  const officialCard=platform==='douyin'&&(wrappedCards.get(a)||a.closest('.search-result-card'));
  if((isDouyinResults||viewport)&&!onTop(a))continue;
  let u;try{u=new URL(a.href);}catch{continue;}
  if(xhsNoteCards&&platform==='xhs'&&u.origin!==location.origin)continue;
  if(u.protocol!=='https:'||u.username||u.password||u.port||!(u.hostname===domain||u.hostname.endsWith('.'+domain)))continue;
  const path=u.pathname;
  const ordinaryNote=/^\/(?:explore|search_result|discovery\/item)\/([a-f\d]{24})\/?$/iu;
  const authorNote=/^\/user\/profile\/[a-f\d]{24}\/([a-f\d]{24})\/?$/iu;
  const note=platform==='xhs'&&(ordinaryNote.exec(path)||(u.origin==='https://www.xiaohongshu.com'&&authorNote.exec(path)));
  const direct=platform==='xhs'?note?.[1]?.toLowerCase():path.match(/^\/(?:video|note)\/(\d+)\/?$/u)?.[1];
  let id=direct;
  if(platform==='douyin'&&u.searchParams.has('modal_id')){
   const values=u.searchParams.getAll('modal_id');
   if(values.length!==1||!/^\d{1,24}$/u.test(values[0])||direct&&direct!==values[0])continue;
   if(!direct){
    if(!['www.douyin.com','douyin.com'].includes(u.hostname)||!/^\/(?:$|jingxuan\/?$|(?:(?:jingxuan|(?:video|note)\/\d+)\/)?search\/[^/]+\/?$|user\/[\w-]+\/?$)/u.test(u.pathname))continue;
    if(a.closest('.author,.author-wrapper,[data-e2e="video-author"]')||/(?:查看作者主页|作者主页|个人主页)/u.test(a.getAttribute('aria-label')||a.innerText))continue;
    id=values[0];
   }
  }
  if(!id)continue;
  if(searchOnly&&!a.innerText?.trim()&&!shown(a,'img,svg,picture,video,canvas').length&&getComputedStyle(a).backgroundImage==='none'){
   if(!officialCard)continue;
   const covers=shown(officialCard,'.videoImage').filter(n=>n.closest('.search-result-card')===officialCard);
   if(covers.length!==1)continue;
   const r=covers[0].getBoundingClientRect(),left=Math.max(0,r.left),right=Math.min(innerWidth,r.right),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
   if(right-left<24||bottom-top<24)continue;
   const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
   if(!hit||!a.contains(hit)||hit.closest('button,[role="button"],[aria-haspopup]'))continue;
  }
  const prior=seen.get(id);
  if(prior){
   if(direct&&!prior.direct){prior.post.url=u.href;prior.direct=true;}
   if(!isDouyinResults||prior.post.description)continue;
  }
  const card=officialCard||a.closest('section.note-item,.note-item,[data-e2e="search-result"],[data-e2e="search-result-item"],[data-e2e="search-card"],[data-e2e="video-card"],[role="listitem"],li')||a.parentElement;
  const ownCard=isDouyinResults&&(officialCard||a.closest(douyinCardSelector));
  const content=isDouyinResults?(ownCard||a):card;
  const captions=ownCard?'.title,[data-e2e="video-desc"],h2,h3':'.title,[data-e2e="video-desc"]';
  const heading=isDouyinResults&&content?.matches(captions)?content:[...(content?.querySelectorAll(captions)||[])].find(n=>!ownCard||n.closest(douyinCardSelector)===ownCard&&rendered(n));
  const description=(heading?.innerText||'').trim()||waterfallDescription(officialCard,a,u.origin,id);
  if(prior){
   if(description)Object.assign(prior.post,{title:description,titleSource:'作品卡正文',description:description.slice(0,1800)});
   continue;
  }
  const alt=(a.querySelector('img')?.alt||'').trim();
  const anchorText=(a.innerText||'').trim(),fallback=anchorText||(content?.innerText||'').trim();
  let fallbackCaption='',fromCard=false;
  if(!description&&!alt&&ownCard&&location.origin==='https://www.douyin.com'&&coverMetrics.test(fallback)){
   if(anchorText)fallbackCaption=anchorText.replace(coverMetrics,'').trim();
   // A link may cover just the duration and count. The caption then belongs
   // to a sibling within this single work's card, outside the cover link.
   if(!fallbackCaption){
    const cardText=ownCard.innerText.trim();
    if(coverMetrics.test(cardText)&&(!anchorText||cardText.startsWith(anchorText+'\n'))&&ownsWorkLink(ownCard,u.origin,id)){
     fallbackCaption=cardText.replace(coverMetrics,'').trim();fromCard=true;
    }
   }
  }
  const prefix=platform==='xhs'?'/user/profile/':'/user/';
  const authors=[...(card?.querySelectorAll('a.author,a.author-wrapper,.author-wrapper a,.author a,[data-e2e="video-author"] a,a[data-e2e="video-author"]')||[])].filter(link=>{try{const home=new URL(link.href);return home.origin===u.origin&&home.pathname.startsWith(prefix)&&/^[\w-]+$/.test(home.pathname.slice(prefix.length).replace(/\/$/,''));}catch{return false;}});
  const ids=new Set(authors.map(link=>new URL(link.href).pathname.slice(prefix.length).replace(/\/$/,'')));
  const author=ids.size===1?authors.find(link=>link.innerText.trim())||authors[0]:null;
  const image=author&&authors.map(link=>link.querySelector('img')).find(Boolean);
  if(fromCard&&author){
   const last=[...ownCard.children].filter(rendered).at(-1);
   if(last===author||last?.matches('.author,.author-wrapper,[data-e2e="video-author"]')&&last.contains(author)){
    const credit=last.innerText.trim();
    if(credit&&fallbackCaption.endsWith('\n'+credit))fallbackCaption=fallbackCaption.slice(0,-credit.length-1).trimEnd();
   }
  }
  const title=description||alt||fallbackCaption||fallback;
  const post={id,url:u.href,title:title||'查看作品',author:author?.innerText.trim()||'',authorId:author?[...ids][0]:'',avatar:image?.currentSrc||image?.getAttribute('data-src')||image?.src||'',
   titleSource:description?'作品卡正文':alt?'作品封面':'搜索卡片',description:(description||fallbackCaption).slice(0,1800)};
  if(isDouyinResults)post.resultRegion=resultArea;
  result.push(post);seen.set(id,{post,direct:!!direct});
  if(result.length>=200)break;
 }
 if(viewport)return {posts:result,...viewport};
 if(snapshot){
  pageState.count=noteCards.length;pageState.posts=result;
  if(checkEmpty&&!result.length&&!noteCards.length){
   const eligible=(root,selector)=>shown(root,selector).filter(n=>!outsideResults(n)&&!n.closest('article,.note-item'));
   const emptyText=/^(?:暂无搜索结果|暂时没有搜索结果|没有找到你想要的内容|(?:没有找到|未找到|没有搜到)(?:和.{1,100}相关的|相关的?)(?:结果|内容|作品))[。！!]?(?:\s*换个(?:关键词|搜索词)(?:试试|试一下)[吧。！!]*)?$/u;
   pageState.empty=searchRoots.some(root=>eligible(root,'[role="status"],[class*="empty"],[class*="no-result"],p,span,div')
    .some(n=>n.childElementCount<=2&&!n.querySelector('article,.note-item')&&emptyText.test(n.innerText?.trim())))&&
    !searchRoots.some(root=>root.matches?.('[aria-busy="true"]')||eligible(root,'[aria-busy="true"],[role="progressbar"]').length);
  }
  return pageState;
 }
 return result;
}

export function inspectCollectionControls({platform,action='expand',expectedURL,expectedDocumentTime,ack,attemptedReplies=[]}={}){
 const state={visible:false,loading:false,empty:false,end:false,opened:false,expanded:false,pendingReplies:0};
 if(expectedURL&&location.href!==expectedURL||Number.isFinite(expectedDocumentTime)&&performance.timeOrigin!==expectedDocumentTime)return {...state,changed:true};
 const visible=n=>n.getClientRects().length>0&&!n.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(n).visibility==='visible';
 const text=n=>(n.innerText||'').trim().replace(/\s+/gu,' ');
 const label=n=>(n.getAttribute('aria-label')||n.getAttribute('title')||text(n)).trim();
 const outer=nodes=>nodes.filter(n=>!nodes.some(p=>p!==n&&p.contains(n)));
 const row='.comment-item,[data-e2e="comment-item"],[data-e2e="comment-level-1"],[data-e2e="comment-level-2"]';
 const nativeId=(n,selector)=>n?.getAttribute('data-comment-id')||n?.getAttribute('data-id')||n?.id||
  [...(n?.querySelectorAll('[id^="tooltip_"]')||[])].find(x=>x.closest(selector)===n)?.id.slice(8);
 const details=outer([...document.querySelectorAll('#noteContainer,[data-e2e="video-detail"],[data-e2e="note-detail"]')].filter(visible));
 if(details.length>1)return {...state,ambiguous:true};
 const scope=details[0]||document.querySelector('main,[role="main"]')||document;
 const lists='.comments-container,.comments-list,[data-e2e="comment-list"],[data-e2e="comment-panel"]';
 const allPanels=outer([...document.querySelectorAll(lists)].filter(visible));
 const localPanels=allPanels.filter(p=>scope.contains(p));
 const panels=localPanels.length?localPanels:allPanels;
 if(panels.length>1)return {...state,ambiguous:true};
 let panel=panels[0];
 let originalEmpty=false;
 if(!panel&&platform==='xhs'&&scope.id==='noteContainer'){
  const placeholders=[...scope.querySelectorAll('.comments-el .no-comments .no-comments-text')].filter(n=>visible(n)&&
   !n.closest('#detail-desc,.note-content .desc,.note-item,aside,nav,'+row)&&/^这是一片荒地\s*点击评论$/u.test(text(n)));
  if(placeholders.length===1&&!scope.querySelector(row)){
   panel=placeholders[0].closest('.comments-el');originalEmpty=true;
  }
 }
 const dedicatedWork=platform==='douyin'&&expectedURL===location.href&&location.origin==='https://www.douyin.com'&&
  /^\/(?:video|note)\/\d+\/?$/u.test(location.pathname)&&details.length===1&&localPanels.length===1&&allPanels.length===1;
 function commentScroller(){
  const content=panel||(scope!==document&&scope.querySelector(row)?scope:null);
  if(!content)return null;
  const scrollable=node=>visible(node)&&node.clientHeight>0&&node.scrollHeight>node.clientHeight+3&&/auto|scroll|overlay/u.test(getComputedStyle(node).overflowY);
  let target=[...content.querySelectorAll(lists)].find(node=>!node.closest(row)&&scrollable(node));
  for(let node=content;!target&&node&&node!==document.body&&(scope===document||scope.contains(node));node=node.parentElement){
   if(scrollable(node))target=node;
  }
  // On the dedicated Douyin work page the detail and comments can share a scrolling ancestor.
  if(!target&&dedicatedWork){
   for(let node=scope.parentElement;node&&node!==document.body;node=node.parentElement){
    if(scrollable(node)){target=node;break;}
   }
  }
  return target||document.scrollingElement;
 }
 if(action==='latest'){
  const options=[...(panel?.querySelectorAll('button,[role="tab"],[role="menuitem"]')||[])].filter(n=>visible(n)&&!n.closest(row)&&!n.disabled&&n.getAttribute('aria-disabled')!=='true'&&/^(最新|最新评论|按时间)$/.test(text(n)));
  if(options.length===1){
   const selected=options[0].getAttribute('aria-selected')==='true'||options[0].getAttribute('aria-checked')==='true';
   if(!selected)options[0].click();
   state.ordering={requested:'latest',applied:selected,requestedClick:!selected,label:selected?'平台最新评论已选中':'已请求最新评论；列表按已读评论时间排序'};
  }
  return state;
 }
 const all=panel?[panel,...panel.querySelectorAll('div,span,p,button,a,[role="status"],[role="button"]')].filter(visible):[];
 const chrome=all.filter(n=>!n.closest(row)&&!n.querySelector(row));
 state.visible=!!panel;
 state.loading=!!panel&&(panel.matches('[aria-busy="true"]')||[...panel.querySelectorAll('[aria-busy="true"],[role="progressbar"]')].some(visible)||chrome.some(n=>/^(?:正在加载(?:评论)?|(?:评论)?加载中)[.。…]*$/u.test(text(n))));
 const target=panel&&commentScroller(),hasRows=panel&&[...panel.querySelectorAll(row)].some(visible);
 const rect=target&&target!==document.scrollingElement?target.getBoundingClientRect():null;
 const top=rect?Math.max(0,rect.top+target.clientTop):0,bottom=rect?Math.min(innerHeight,rect.top+target.clientTop+target.clientHeight):innerHeight;
 const inView=n=>{const r=n.getBoundingClientRect();return bottom>top&&r.bottom>top&&r.top<bottom;};
 const remainingInPanel=hasRows&&target&&target!==panel&&target.contains(panel)?Math.max(0,Math.ceil(panel.getBoundingClientRect().bottom-bottom)):Infinity;
 if(hasRows&&target){
  state.canScrollForward=target.scrollTop+target.clientHeight<target.scrollHeight-3&&remainingInPanel>3;
 }
 const thread='.parent-comment,.reply-container,.replies,[data-e2e="comment-reply-list"]';
 const listMessage=n=>!n.closest(thread)&&!n.querySelector(thread);
 state.empty=!hasRows&&!state.loading&&(originalEmpty||chrome.some(n=>listMessage(n)&&/^(?:暂无(?:任何)?评论|暂时没有评论|还没有(?:人)?评论|尚无评论|共\s*0\s*条评论)[哦呀呢~～！!。]*(?:[，,\s]*(?:快来|来)?(?:抢沙发|发表第一条评论)(?:吧|哦)?[！!。~～]*)?$/u.test(text(n))));
 state.end=!state.loading&&!state.canScrollForward&&chrome.some(n=>inView(n)&&listMessage(n)&&/^(?:没有更多评论了?|暂无更多评论|全部评论已加载|(?:-\s*)?THE END(?:\s*-)?|没有更多啦)[！!。~～]*$/iu.test(text(n)));
 const readMore=/^(?:展开|查看)\s*(?:更多|\d+\s*条)\s*回复$|^更多回复$/u;
 const replies=all.filter(n=>!n.matches(row)&&!n.querySelector(row)&&
  (!n.closest(row)||n.matches('button,[role="button"],.comment-reply-expand-btn,.expand,.show-more,.more'))&&readMore.test(text(n)));
 const textExpansions=all.filter(n=>n.matches('button,a,[role="button"],.expand')&&n.closest(row)&&/^(展开|展开全文)$/.test(text(n)));
 const moreComments=chrome.filter(n=>n.matches('button,[role="button"]')&&/^(?:加载更多评论|查看更多评论)$/.test(text(n)));
 state.pendingReplies=replies.length;
 if(action==='scroll'){
  const port=target||commentScroller();
  if(!port)return state;
  const before=port.scrollTop;
  let distance=Math.max(100,Math.round(port.clientHeight*.8));
  // Skip only a contiguous block already saved by the caller, with no
  // unopened controls before the last verified row. Leave that row in view.
  if(panel&&!state.loading&&expectedURL===location.href&&ack?.documentTime===performance.timeOrigin&&
     Number.isSafeInteger(ack.start)&&ack.start>=0&&Array.isArray(ack.ids)&&ack.ids.length>1){
   const sel=platform==='xhs'?'.comment-item':'[data-e2e="comment-item"],[data-e2e="comment-level-1"],[data-e2e="comment-level-2"]';
   const group=[...panel.querySelectorAll(sel)].filter(visible).slice(ack.start,ack.start+ack.ids.length);
   if(group.length===ack.ids.length&&group.every((n,i)=>nativeId(n,sel)===ack.ids[i])){
    const last=group.at(-1).getBoundingClientRect();
    const unresolved=[...replies,...textExpansions,...moreComments].some(n=>n.getBoundingClientRect().top<=last.top);
    if(!unresolved)distance=Math.max(distance,last.top-top);
   }
  }
  port.scrollBy({top:Math.min(distance,remainingInPanel),behavior:'instant'});
  return {...state,before,after:port.scrollTop,at_bottom:port.scrollTop+port.clientHeight>=port.scrollHeight-3||remainingInPanel-(port.scrollTop-before)<=3};
 }
 if(action==='open'&&!state.loading&&!state.end&&!state.empty&&!panel?.querySelector(row)){
  const native=platform==='douyin'?'[data-e2e="video-player-comment"],[data-e2e="feed-comment-icon"]':'.interact-container .chat-wrapper,.interact-container .comment-wrapper';
  const entry='button,[role="button"],[role="tab"],a[href],[aria-controls],'+native;
  const candidates=[...scope.querySelectorAll(entry)].filter(n=>{
   if(!visible(n)||n.closest('aside,nav,header,footer,form,.note-item,'+row)||n.disabled||n.getAttribute('aria-disabled')==='true'||n.getAttribute('aria-expanded')==='true'||n.getAttribute('aria-selected')==='true')return false;
   const value=label(n);
   if(!/^(?:查看(?:全部)?(?:\s*[\d,.万亿]+\s*条?)?评论|全部评论|打开评论区|展开评论区)$/u.test(value)&&
     !(n.matches(native)&&/^(?:评论|[\d,.万亿]+|)$/u.test(value)))return false;
   if(n.getAttribute('href')){try{const target=new URL(n.getAttribute('href'),location.href),here=new URL(location.href);target.hash='';here.hash='';if(target.href!==here.href)return false;}catch{return false;}}
   return true;
  });
  const unique=outer(candidates);
  if(unique.length===1){unique[0].click();state.opened=true;}
  else if(unique.length>1)state.ambiguous=true;
 }
 if(action==='expand'&&!state.loading){
  const canActivate=n=>!n.closest(':disabled,[aria-disabled="true"]');
  const activeReplies=replies.filter(canActivate);
  const attempted=new Set(attemptedReplies);
  const replyOptions=activeReplies.filter(n=>!activeReplies.some(child=>child!==n&&n.contains(child)));
  const replyKey=n=>{
   const comment=n.closest(row);
   const children=[...(comment?.querySelectorAll(row)||[])].filter(visible);
   return JSON.stringify([nativeId(comment,row)||comment?.dataset.rpaKey||replyOptions.indexOf(n),
    text(n),children.length,nativeId(children.at(-1),row)]);
  };
  // Move on to the next thread when an expansion leaves the same control and
  // reply rows in place. A reopened document can retry, and newly loaded replies
  // give the same thread a fresh turn for its next page.
  const reply=replyOptions.map(node=>({node,key:platform==='douyin'?replyKey(node):null}))
   .find(({key})=>!attempted.has(key));
  const full=textExpansions.find(canActivate);
  const more=moreComments.find(canActivate);
  const control=platform==='douyin'?reply?.node||full||more:full||reply?.node||more;
  if(control){
   let target=control;
   if(platform==='douyin'&&reply?.node===control){
    // In Douyin's comment thread the listener can live inside the button.
    // Only use its unique rendered reply label, within the same control.
    const labels=[...control.querySelectorAll('span,div')].filter(node=>
     !node.childElementCount&&visible(node)&&text(node)===text(control));
    if(labels.length===1)target=labels[0];
   }
   // Douyin may mount reply controls below the visible comment pane before it
   // makes their replies available. Move to the actual control before opening.
   if(platform==='douyin'&&!inView(target))target.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
   const bounds=target.getBoundingClientRect();
   const hit=platform==='douyin'&&reply?.node===control?
    document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2):target;
   if((platform!=='douyin'||inView(target))&&target.contains(hit)){
    hit.click();state.expanded=true;
    if(reply?.node===control&&reply.key)state.replyExpansion=reply.key;
   }
  }
 }
 return state;
}
