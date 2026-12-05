import {publicSearchQuery} from './post-identity.mjs';

// Executed in the already checked official keyword result document.
export function inspectSearchOrder({platform,url,documentTime,action,validUntil}){
 if(location.href!==url||performance.timeOrigin!==documentTime||!document.body)return null;
 const host=platform==='xhs'?'www.xiaohongshu.com':'www.douyin.com';
 if(location.origin!=='https://'+host)return null;
 const label=node=>(node.getAttribute('aria-label')||node.getAttribute('title')||node.textContent||'').trim().replace(/\s+/gu,'');
 const visible=node=>{
  const rect=node.getBoundingClientRect();
  return rect.width>0&&rect.height>0&&rect.bottom>0&&rect.right>0&&rect.top<innerHeight&&rect.left<innerWidth&&
   !node.closest('[hidden],[aria-hidden="true"],[inert]')&&getComputedStyle(node).visibility==='visible';
 };
 const posts='.note-item,.search-result-card,[data-e2e="search-result-item"],[data-e2e="scroll-list"]>li';
 const allowed=node=>visible(node)&&!node.closest(posts+',article,footer,.comments-container,#noteContainer,[data-e2e="comment-list"]');
 const candidate=(node)=>!node.closest('[aria-disabled="true"],:disabled')&&allowed(node);
 const latest=/^(?:最新发布|最新|按发布时间|按时间排序)$/u;
 const peer=/^(?:综合|综合排序|默认|默认排序|最热|热门|最多点赞|最多赞|最多收藏|最多评论)$/u;
 const filter=/^(?:筛选|搜索筛选|筛选条件|排序|搜索排序)$/u;
 const controlSelector='button,label,[role="button"],[role="option"],[role="radio"],[role="tab"],[aria-haspopup],[aria-expanded],[aria-controls]';
 const selected=node=>node.matches('[aria-checked="true"],[aria-pressed="true"],[aria-selected="true"],[aria-current="true"],[data-active="true"],[data-selected="true"],[data-state="active"],[data-state="checked"],:checked')||
  [...node.classList].some(name=>/(?:^|[-_])(?:active|selected|checked|current)(?:$|[-_])/iu.test(name));
 const relevant=value=>latest.test(value)||peer.test(value)||filter.test(value);
 const candidates=new Set(document.querySelectorAll(controlSelector+',[title],[aria-label]'));
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 for(let text=walker.nextNode();text;text=walker.nextNode()){
  if(relevant(text.nodeValue.trim().replace(/\s+/gu,''))&&text.parentElement)candidates.add(text.parentElement);
 }
 const controls=[...candidates].filter(node=>relevant(label(node))&&candidate(node));
 const uniqueLeaf=nodes=>nodes.filter(node=>!nodes.some(other=>node!==other&&node.contains(other)));
 const current=uniqueLeaf(controls.filter(node=>latest.test(label(node))));
 const alternatives=uniqueLeaf(controls.filter(node=>peer.test(label(node))));
 const choices=[];
 for(const node of current){
  for(let area=node.parentElement,depth=0;area&&area!==document.body&&depth<4;area=area.parentElement,depth++){
   const peers=alternatives.filter(other=>area.contains(other));
   if(!peers.length)continue;
   choices.push({node,area,peers});break;
  }
 }
 const trigger=uniqueLeaf(controls.filter(node=>filter.test(label(node))&&!choices.some(c=>c.area.contains(node))));
 const linked=new Set(),anchors=new Set(document.querySelectorAll(posts.replaceAll(',', ' a[href],')+' a[href]'));
 if(platform==='douyin')for(const card of document.querySelectorAll('.search-result-card')){
  const wrapper=card.closest('a[href]');
  if(wrapper?.querySelectorAll('.search-result-card').length===1)anchors.add(wrapper);
 }
 for(const link of anchors){
  if(!visible(link))continue;
  let href;
  try{href=new URL(link.getAttribute('href'),location.href);}catch{continue;}
  if(href.origin!==location.origin)continue;
  const key=(platform==='xhs'?/^\/(?:explore|search_result|discovery\/item|user\/profile\/[\da-f]{24})\/([\da-f]{24})\/?$/iu:/^\/(?:video|note)\/(\d+)\/?$/u).exec(href.pathname)?.[1]||
   (platform==='douyin'&&/^\d{1,24}$/u.test(href.searchParams.get('modal_id')||'')?href.searchParams.get('modal_id'):null);
  if(key)linked.add(key);
  if(linked.size===12)break;
 }
 let resultCards=0,cardSignature=2166136261;
 if(platform==='douyin')for(const card of document.querySelectorAll('.search-result-card,[data-e2e="scroll-list"] > li')){
  if(resultCards>=12)break;
  if(!visible(card)||card.closest('nav,aside,footer,[role="navigation"],[aria-busy="true"],[role="progressbar"]'))continue;
  const text=card.innerText?.replace(/\s+/gu,' ').trim()||'';
  if(text.length<12)continue;
  resultCards++;
  for(const char of text.slice(0,240))cardSignature=Math.imul(cardSignature^char.codePointAt(0),16777619);
 }
 const state={trigger:trigger.length,choices:choices.length,linkCount:linked.size,documentReady:document.readyState,
  labels:[...new Set(controls.map(label))],cards:document.querySelectorAll(posts).length,
  ...(platform==='douyin'?{resultSignature:resultCards?`${resultCards}:${cardSignature}`:linked.size?[...linked].join('|'):'',resultCards}:{})};
 const actionTarget=(node,pattern,stop)=>{
  let target=node;
  for(let n=node,depth=0;n&&n!==stop&&depth<4;n=n.parentElement,depth++){
   if(!pattern.test(label(n))||!candidate(n))break;
   if(n.matches(controlSelector))return n;
   const bounds=n.getBoundingClientRect();
   if(bounds.width>240||bounds.height>100)break;
   if(getComputedStyle(n).cursor==='pointer'||[...n.classList].some(name=>/(?:filter|sort|option)[-_]/iu.test(name)))target=n;
  }
  return target;
 };
 const staysOnSearch=node=>{
  const href=node.closest('a[href]')?.href;
  if(!href)return true;
  const url=new URL(href);
  return url.origin===location.origin&&url.pathname===location.pathname&&
   (platform!=='xhs'||url.searchParams.get('keyword')===new URLSearchParams(location.search).get('keyword'));
 };
 if(choices.length===1){
  const {node,area,peers}=choices[0];
  const marked=option=>{
   for(let item=option;item&&item!==area;item=item.parentElement)if(selected(item))return true;
   return false;
  };
  state.latestSelected=marked(node);
  state.otherSelected=peers.some(marked);
  const describe=option=>{
   const trail=[];
   for(let n=option;n&&n!==area;n=n.parentElement)trail.push([n.localName,[...n.classList].slice(0,4)]);
   return {label:label(option),selected:marked(option),trail};
  };
  state.options=[describe(node),...peers.slice(0,5).map(describe)];
  state.siblingOptions=peers.every(peer=>peer.parentElement===node.parentElement&&peer.localName===node.localName);
 }
 if(Date.now()>validUntil)return state;
 if(action==='select'&&choices.length===1&&!state.latestSelected){
  const {node,area}=choices[0];
  const target=actionTarget(node,latest,area);
  if(!staysOnSearch(target))return state;
  target.click();return {...state,clicked:true};
 }
 if(trigger.length===1&&!choices.length){
  const node=trigger[0];
  const button=actionTarget(node,filter);
  state.triggerControl={tag:button.localName,role:button.getAttribute('role'),expanded:button.getAttribute('aria-expanded'),
   classes:[...button.classList].slice(0,4)};
  const bounds=button.getBoundingClientRect(),x=Math.round(bounds.left+bounds.width/2),y=Math.round(bounds.top+bounds.height/2);
  const hit=document.elementFromPoint(x,y);
  state.triggerControl.hit=Boolean(hit&&button.contains(hit));
  if(!state.triggerControl.hit||!staysOnSearch(button))return state;
  if(action==='open'){button.click();return {...state,opened:true};}
  if(action==='hover'){
   const event={clientX:x,clientY:y,view:window};
   hit.dispatchEvent(new PointerEvent('pointerover',{...event,bubbles:true,pointerType:'mouse'}));
   hit.dispatchEvent(new MouseEvent('mouseover',{...event,bubbles:true}));
   button.dispatchEvent(new MouseEvent('mouseenter',event));
   return {...state,point:{x,y}};
  }
 }
 return state;
}

function movedSelectionMarker(previous,current){
 if(!previous.siblingOptions||!current.siblingOptions)return false;
 const first=previous.options,last=current.options;
 if(first.length!==last.length||new Set(first.map(option=>option.label)).size!==first.length)return false;
 const aligned=first.map(option=>last.find(row=>row.label===option.label));
 if(aligned.some(row=>!row))return false;
 const from=first.map(option=>option.trail[0][1]),to=aligned.map(option=>option.trail[0][1]);
 const common=from[0].find(token=>[...from,...to].every(classes=>classes.includes(token)));
 if(!common)return false;
 // Douyin's filter options can use a generated CSS class instead of an ARIA
 // state. The same marker must move from exactly one peer to the chosen option.
 return to[0].some(token=>!from[0].includes(token)&&
  from.slice(1).filter(classes=>classes.includes(token)).length===1&&
  to.slice(1).every(classes=>!classes.includes(token)));
}

export function latestSearchOrder({platform,inspect,move,onActivity,signal}){
 let opening,selection,route,last,confirmed=false,proof,probeMisses=0,probeError;
 const event=stage=>onActivity?.({stage,proof});
 return {
  get applied(){return confirmed;},
  get selectable(){return Boolean(last?.choices||selection);},
  get cardLinks(){return last?.linkCount||0;},
  get controlSeen(){return Boolean(last?.trigger||this.selectable);},
  get diagnostics(){return {order:'latest',applied:confirmed,clicked:!!selection,trigger:last?.trigger,choices:last?.choices,labels:last?.labels,
   options:last?.options,cards:last?.cards,triggerControl:last?.triggerControl,opening:opening?.action,currentLinks:last?.linkCount,proof,probeMisses,probeError,
   ...(platform==='douyin'&&selection&&last?{selectionReadback:{previous:selection.previous.options,siblings:last.siblingOptions,
    markerMoved:movedSelectionMarker(selection.previous,last),visibleResults:last.resultCards,
    resultsChanged:!!last.resultSignature&&last.resultSignature!==selection.previous.resultSignature}}:{})};},
  async ready(url,documentTime,empty){
   if(!Number.isFinite(documentTime))return false;
   const category=platform==='douyin'?new URL(url).searchParams.get('type')||'general':'';
   const current=(platform==='douyin'?publicSearchQuery(platform,url):url)+'\n'+category+'\n'+documentTime;
   if(route!==current){opening=undefined;selection=undefined;route=current;confirmed=false;last=undefined;proof=undefined;}
   if(confirmed)return true;
   signal?.throwIfAborted();
   const probe=async action=>{
    const state=await inspect(inspectSearchOrder,{platform,url,documentTime,action,validUntil:Date.now()+1100});
    if(state?.probeError){probeError=state.probeError;return null;}
    if(!state)probeMisses++;
    return state;
   };
   const before=await probe('inspect');
   if(!before)return false;
   last=before;
   if(before.latestSelected&&!before.otherSelected&&!selection){confirmed=true;proof='selected';event('order_ready');return true;}
   if(selection){
    const elapsed=Date.now()-selection.at;
    const marked=before.latestSelected||platform==='douyin'&&movedSelectionMarker(selection.previous,before);
    const updated=empty||(platform==='douyin'?
     before.resultSignature&&before.resultSignature!==selection.previous.resultSignature:before.linkCount);
    const currentResults=marked&&!before.otherSelected&&updated;
    const sameResults=platform!=='douyin'||selection.lastResults===before.resultSignature;
    selection.lastResults=before.resultSignature;
    if(currentResults&&sameResults&&elapsed>=900){
     confirmed=true;proof='selected';event('order_ready');return true;
    }
    if(!before.choices&&before.trigger===1&&elapsed>=550&&!selection.readBack){
     selection.readBack=true;
     await probe('open');
    }
    return false;
   }
   if(before.choices===1){
    const result=await probe('select');
    if(result?.clicked){selection={at:Date.now(),previous:result};event('ordering');}
   }else if(before.trigger===1&&(before.cards||before.documentReady==='complete'||platform==='douyin'&&before.documentReady==='interactive')){
    const completedLate=opening?.action==='retried'&&!opening.documentComplete&&before.documentReady==='complete';
    if(!opening||completedLate||opening.action==='hover'&&Date.now()-opening.at>=750){
     const result=await probe('open');
     if(result?.opened)opening={at:Date.now(),action:opening?'retried':'click',documentComplete:before.documentReady==='complete'};
    }else if(opening.action==='click'&&Date.now()-opening.at>=550){
     const result=await probe('hover');
     if(result?.point){move(result.point);opening={at:Date.now(),action:'hover'};}
    }
   }
   return false;
  }
 };
}
