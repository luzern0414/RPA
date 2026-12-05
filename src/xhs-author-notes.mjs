import {setTimeout as delay} from 'node:timers/promises';
import {ensure,RpaError} from './policy.mjs';
import {snapshotPostIdentity} from './collection.mjs';
import {searchControls,searchGateText} from './search-browser.mjs';

const origin='https://www.xiaohongshu.com';
function authorRoute(value,work=false){
 let url;try{url=new URL(value);}catch{return null;}
 if(url.origin!==origin||url.username||url.password||url.hash)return null;
 const pattern=work ? /^\/user\/profile\/([a-f\d]{24})\/([a-f\d]{24})\/?$/iu : /^\/user\/profile\/([a-f\d]{24})\/?$/iu;
 return pattern.exec(url.pathname.toLowerCase());
}

// Runs inside the official page. Only follow an actual byline or a visible card on that author's profile.
export function inspectAuthorSource({kind,expectedAuthor,expectedDocument}){
 const visible=el=>el?.getClientRects().length&&!el.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(el).visibility!=='hidden';
 const toURL=el=>{if(!visible(el))return null;try{const u=new URL(el.href);return u.origin===location.origin&&!u.username&&!u.password&&!u.hash?u:null;}catch{return null;}};
 const url=location.href,identity={url,documentTime:performance.timeOrigin};
 const profile=/^\/user\/profile\/([a-f\d]{24})\/?$/iu;
 const byline='.author a[href],a.author[href],.author-wrapper a[href],.author-container a[href]';
 const ignored='nav,aside,dialog,[role="dialog"],[role="navigation"],.comment-item,.comments-container,.comment-list,.recommend-container,.related-notes,[aria-label="为你推荐"],[aria-label="相关推荐"],[aria-label="猜你喜欢"]';
 if(expectedDocument!==undefined&&identity.documentTime!==expectedDocument)return {...identity,changed:true};
 if(kind==='author'){
  const notes=[...document.querySelectorAll('#noteContainer')].filter(visible);
  const note=notes.length===1?notes[0]:null;
  const bylines=[...(note?.querySelectorAll(byline)||[])]
   .filter(a=>!a.closest(ignored+',.note-item,#detail-desc')).map(toURL).filter(u=>u&&profile.test(u.pathname));
  const first=bylines[0];
  return {...identity,authorURL:first&&bylines.every(u=>profile.exec(u.pathname.toLowerCase())[1]===profile.exec(first.pathname.toLowerCase())[1])?first.href:null};
 }
 const authorPath=location.pathname.toLowerCase().replace(/\/$/u,'');
 const owner=profile.exec(authorPath)?.[1],none={...identity,posts:[],empty:false,end:false};
 if(!owner||expectedAuthor&&expectedAuthor!==owner)return none;
 const scope=document.querySelector('.user-page')||document.querySelector('main,[role="main"]')||document.body;
 const eligible=el=>visible(el)&&!el.closest(ignored+',#noteContainer');
 const tabs=[...scope.querySelectorAll('[role="tab"][aria-selected="true"]')].filter(el=>eligible(el)&&!el.closest('.note-item')&&/^(笔记|作品|收藏|赞过|喜欢)(?:\s*[\d.万千+]*)?$/u.test(el.innerText.trim()));
 if(tabs.length>1||tabs.length===1&&!/^(笔记|作品)/u.test(tabs[0].innerText.trim()))return {...none,tabMismatch:true};
 const panelId=tabs[0]?.getAttribute('aria-controls');
 const root=panelId?document.getElementById(panelId):scope;
 if(!root||!scope.contains(root)||!eligible(root))return none;
 const panels=[...root.querySelectorAll('[role="tabpanel"]')].filter(eligible);
 if(!panelId&&panels.length>1)return none;
 const area=!panelId&&panels.length===1?panels[0]:root;
 const excluded=[];
 for(const heading of area.querySelectorAll('h1,h2,h3,h4,[role="heading"]')){
  if(eligible(heading)&&!heading.closest('.note-item')&&/^(为你推荐|相关推荐|猜你喜欢)$/u.test(heading.innerText.trim())){
   const group=heading.closest('section,[role="region"]')||heading.parentElement;
   if(group&&group!==area)excluded.push(group);
  }
 }
 const inList=el=>eligible(el)&&!excluded.some(group=>group.contains(el));
 const cards=[...area.querySelectorAll('.note-item')].filter(el=>inList(el)&&!el.parentElement.closest('.note-item'));
 const posts=new Map();
 let last;
 for(const card of cards){
  const own=el=>el.closest('.note-item')===card&&eligible(el);
  const title=[...card.querySelectorAll('.title')].find(own)?.innerText?.trim();
  if(!title)continue;
  const bylines=[...card.querySelectorAll(byline)].filter(own).map(toURL).filter(u=>u&&profile.test(u.pathname));
  if(bylines.some(u=>profile.exec(u.pathname.toLowerCase())[1]!==owner))continue;
  const links=[...card.querySelectorAll('a[href]')].filter(own).map(toURL).filter(Boolean).flatMap(u=>{
   const p=u.pathname.toLowerCase(),bound=/^\/user\/profile\/([a-f\d]{24})\/([a-f\d]{24})\/?$/u.exec(p);
   const direct=/^\/explore\/([a-f\d]{24})\/?$/u.exec(p);
   return bound?[{id:bound[2],owner:bound[1],u}]:direct?[{id:direct[1],u}]:[];
  });
  if(!links.length||links.some(l=>l.id!==links[0].id||l.owner&&l.owner!==owner))continue;
  const link=links.find(l=>l.owner===owner)||(bylines.length?links[0]:null);
  if(!link)continue;
  last=card;
  if(!posts.has(link.id))posts.set(link.id,{id:link.id,title,url:link.u.href,titleSource:'作者主页笔记卡',...(bylines.length?{authorId:owner,authorURL:bylines[0].href}:{})});
 }
 const status=sel=>[...area.querySelectorAll(sel)].filter(el=>inList(el)&&!el.closest('.note-item'));
 const footers=status('.end-container,.end-msg').filter(el=>/^(?:-?\s*)?(?:没有更多(?:笔记|内容)?了?|到底了|已经到底了)(?:\s*-?)?$/u.test(el.innerText.trim()));
 let scroller=last?.parentElement;
 while(scroller&&!(scroller.scrollHeight>scroller.clientHeight&&/auto|scroll/u.test(getComputedStyle(scroller).overflowY)))scroller=scroller.parentElement;
 if(kind==='advance'){
  if(last){
   const footer=footers.find(el=>last.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING);
   (footer||last).scrollIntoView({block:'end',behavior:'instant'});
   // A panel may have padding or a load sentinel below its last rendered card.
   if(!footer&&scroller&&area.contains(scroller))scroller.scrollBy({top:scroller.clientHeight,behavior:'instant'});
  }
  return identity;
 }
 const busy=!!area.closest('[aria-busy="true"]')||status('[aria-busy="true"],[role="progressbar"],.loading-container').length>0;
 const empty=!busy&&!cards.length&&status('.empty-container,[role="status"]').some(el=>/^(?:还没有笔记|暂时没有笔记|暂无笔记)$/u.test(el.innerText.trim()));
 const end=empty||!busy&&posts.size>0&&footers.some(el=>{
  if(!(last.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING))return false;
  const r=el.getBoundingClientRect(),bounds=scroller?.getBoundingClientRect();
  return r.bottom>Math.max(0,bounds?.top||0)&&r.top<Math.min(innerHeight,bounds?.bottom??innerHeight);
 });
 return {...identity,posts:[...posts.values()],empty,end};
}

export function verifiedAuthorNotes(page,seed){
 const owner=authorRoute(page.url)?.[1],sourceOwner=authorRoute(seed.url,true)?.[1];
 return !!owner&&(!sourceOwner||sourceOwner===owner)&&page.authorId===owner&&page.sourcePostId===seed.id&&
  page.source==='live_browser_dom'&&page.searchState==='author_notes'&&page.searchAction==='public_author_notes'&&Array.isArray(page.posts)&&
  page.posts.every(post=>{
   const route=authorRoute(post.url,true);
   if(route)return route[1]===owner&&route[2]===post.id;
   let u;try{u=new URL(post.url);}catch{return false;}
   return u.origin===origin&&!u.username&&!u.password&&!u.hash&&/^\/explore\/([a-f\d]{24})\/?$/iu.exec(u.pathname.toLowerCase())?.[1]===post.id&&
    typeof post.id==='string'&&post.authorId===owner&&authorRoute(post.authorURL)?.[1]===owner;
  });
}

const opts={requireOrigin:origin};
function checkGate(state){
 const code=state?.gate||(state?.login?'login_required':null);
 if(code)throw new RpaError(code,searchGateText[code]||'请在内置浏览器核对平台访问状态。');
}
function sameDocument(a,b){
 return a?.url===b?.url&&Number.isFinite(a?.documentTime)&&a.documentTime===b?.documentTime;
}
async function access(browser,profile,signal,checkAccess){
 signal.throwIfAborted();checkAccess?.();
 const state=await browser.evaluate(profile,searchControls,{platform:'xhs',pageIdentity:true},opts);
 signal.throwIfAborted();checkAccess?.();checkGate(state);
 ensure(state?.url&&Number.isFinite(state.documentTime),'page_changed','无法核实当前网页。');
 return state;
}
function checkTab(page){
 ensure(!page.tabMismatch,'author_source_unavailable','当前主页没有显示作者的笔记页签。');
}
export async function readXhsAuthorNotes(browser,profile,seed,signal,onSource,checkAccess){
 const guard=()=>access(browser,profile,signal,checkAccess);
 async function visit(url){signal.throwIfAborted();checkAccess?.();checkGate(await browser.open(profile,url,{activate:false,signal,navigationOnly:true}));}
 const home=url=>/^https:\/\/www\.xiaohongshu\.com\/explore\/?(?:[?#].*)?$/u.test(url||'');
 async function inspect(kind,owner){
  const start=Date.now();let empty=null,arrived=false;
  do{
   const before=await guard(),data=await browser.evaluate(profile,inspectAuthorSource,{kind,expectedAuthor:owner},opts);
   const target=kind==='author'?snapshotPostIdentity('xhs',data)===seed.id:authorRoute(data.url)?.[1]===owner;
   if(!target){
    const transition=home(data.url)||kind==='notes'&&snapshotPostIdentity('xhs',data)===seed.id;
    ensure(!arrived&&transition&&Date.now()-start<2200,'page_changed',kind==='author'?'平台打开的页面与原帖编号不一致。':'未进入原帖署名的作者主页。');
    empty=null;
   }else{
    arrived=true;checkTab(data);
    if(sameDocument(before,data)){
     const found=kind==='author'?data.authorURL:data.posts?.length||data.empty&&sameDocument(data,empty);
     if(found){
      const after=await guard();
      ensure(sameDocument(after,data),'page_changed','读取过程中页面已切换，请重新核实。');
      return data;
     }
     empty=data.empty?data:null;
    }else empty=null;
   }
   await delay(350,undefined,{signal});
  }while(Date.now()-start<12500);
  throw new RpaError('author_source_unavailable',kind==='author'?'原帖未显示可核实的作者署名。':'作者主页未显示可核实的公开笔记列表。');
 }
 await visit(seed.url);
 const {authorURL}=await inspect('author');
 const owner=authorRoute(authorURL)?.[1],sourceOwner=authorRoute(seed.url,true)?.[1];
 const storedOwner=/^[a-f\d]{24}$/iu.test(seed.authorId||'')?seed.authorId.toLowerCase():null;
 ensure(owner&&(!sourceOwner||sourceOwner===owner)&&(!storedOwner||storedOwner===owner),'page_changed','无法核实原帖署名对应的公开主页。');
 onSource?.();await visit(authorURL);
 const result=await inspect('notes',owner);
 return {url:result.url,authorDocumentTime:result.documentTime,authorEnd:result.end,title:'小红书作者主页',posts:result.posts,comments:[],text:'',source:'live_browser_dom',searchState:'author_notes',searchAction:'public_author_notes',sourcePostId:seed.id,authorId:owner};
}

export async function advanceXhsAuthorNotes(browser,profile,previous,signal){
 const expected={url:previous.url,documentTime:previous.authorDocumentTime};
 const verify=page=>{
  ensure(!page.changed&&authorRoute(page.url)?.[1]===previous.authorId&&sameDocument(expected,page),'page_changed','读取过程中作者主页已切换。');
  checkTab(page);return page;
 };
 const guard=async()=>verify(await access(browser,profile,signal));
 const sample=async kind=>verify(await browser.evaluate(profile,inspectAuthorSource,{kind,expectedAuthor:previous.authorId,expectedDocument:expected.documentTime},opts));
 await guard();await sample('advance');
 await delay(browser.config.browseDelayMs,undefined,{signal});
 await guard();const result=await sample('notes');await guard();
 // An empty placeholder after a populated page cannot establish the end of the author's list.
 return {...previous,posts:result.posts,authorEnd:result.end&&!result.empty};
}
