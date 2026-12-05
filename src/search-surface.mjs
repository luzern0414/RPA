// Runs in the ordinary search document. Only structural counts and public URL
// shapes leave the page. Do not include website text, IDs or query values.
export function inspectSearchSurface() {
 const visible = node=>{
  const rect=node.getBoundingClientRect(), style=getComputedStyle(node);
  return rect.width>0&&rect.height>0&&rect.bottom>0&&rect.right>0&&rect.top<innerHeight&&rect.left<innerWidth&&style.visibility!=='hidden'&&style.display!=='none'&&!node.closest('[hidden],[aria-hidden="true"]');
 };
 const cardSelectors=['section.note-item','.search-result-card','[data-e2e="search-result-item"]','[data-e2e="search-result"]','[data-e2e="search-card"]','[data-e2e="video-card"]','[data-e2e="scroll-list"] > li','#searchResultItems > li','[role="main"] [role="listitem"]'];
 const cards=new Set(), selectors={};
 const excluded='aside,nav,header,footer,[role="navigation"],[role="complementary"],[inert]';
 for(const selector of cardSelectors){
  const nodes=Array.from(document.querySelectorAll(selector)).filter(node=>!node.closest(excluded)&&visible(node));
  if(nodes.length)selectors[selector]=nodes.length;
  for(const node of nodes)cards.add(node);
 }
 // Count innermost result cards without allocating a second array for every node.
 const containers=new Set();
 for(const card of cards){
  for(let parent=card.parentElement;parent;parent=parent.parentElement){
   if(cards.has(parent))containers.add(parent);
  }
 }
 const resultSlots=cards.size-containers.size;
 const workLink=node=>{
  if(!visible(node))return false;
  try{
   const u=new URL(node.href,location.href);
   if(u.origin!==location.origin||u.username||u.password)return false;
   if(u.hostname==='www.douyin.com')return /^\/(?:video|note)\/\d+\/?$/u.test(u.pathname)||/^\d+$/u.test(u.searchParams.get('modal_id')||'');
   return u.hostname==='www.xiaohongshu.com'&&/^\/(?:explore|discovery\/item|search_result)\/[a-f\d]{24}\/?$/iu.test(u.pathname);
  }catch{return false;}
 };
 function hasWorkContent(node){
  if(node.matches('[aria-busy="true"],[role="progressbar"]'))return false;
  if([...node.querySelectorAll('a[href]')].some(workLink))return true;
  for(const n of node.querySelectorAll('h2,h3,figcaption,.title,[data-e2e="video-desc"],[data-e2e="search-card-title"]')){
   if(visible(n)&&n.textContent.trim()&&!n.closest('button,[role="progressbar"],[aria-busy="true"],a[href*="/user/"]'))return true;
  }
  for(const n of node.querySelectorAll('img,video')){
   if(!visible(n)||n.closest('button,a[href*="/user/"],[role="progressbar"],[aria-busy="true"]'))continue;
   const rect=n.getBoundingClientRect();
   if(rect.width>=64&&rect.height>=48&&(n.localName==='video'?n.readyState>=1:n.complete&&n.naturalWidth>=64))return true;
  }
  return false;
 }
 let renderedCards=0;
 for(const card of cards)if(!containers.has(card)&&hasWorkContent(card))renderedCards++;
 const validLabel=value=>/^[a-zA-Z][a-zA-Z_\d-]{0,55}$/u.test(value||'')?value:'';
 function descriptor(node){
  const tag=node.localName, role=validLabel(node.getAttribute('role')),e2e=validLabel(node.getAttribute('data-e2e'));
  const classes=Array.from(node.classList).filter(name=>validLabel(name)&&/search|result|list|card|cover|poster|image|thumb|detail|container|comment|video|play/i.test(name)).slice(0,2);
  let shape='';
  if(tag==='a'&&node.hasAttribute('href')){
   try{
    const u=new URL(node.href);
    if(u.origin===location.origin)shape=/^\/(video|note)\/\d+\/?$/u.test(u.pathname)?'post':u.searchParams.has('modal_id')?'modal':u.pathname.startsWith('/user/')?'profile':'site';
    else shape='other';
   }catch{shape='unknown';}
  }
  return [tag,role&&'role='+role,e2e&&'e2e='+e2e,...classes,shape&&'link='+shape].filter(Boolean).join('.');
 }
 const hits=[];
 for(const y of [.34,.56,.78])for(const x of [.28,.48,.68,.85]){
  const path=[];let node=document.elementFromPoint(innerWidth*x,innerHeight*y);
  for(let i=0;node&&i<6;i++,node=node.parentElement)path.push(descriptor(node));
  const route=path.join(' > ');if(route&&!hits.includes(route))hits.push(route);
 }
 const media=Array.from(document.querySelectorAll('main img,main video,[role="main"] img,[role="main"] video,#searchResultItems img,[data-e2e="scroll-list"] img')).filter(visible);
 return {resultSlots,renderedCards,selectors,hits,visibleMedia:media.length,visibleFrames:Array.from(document.querySelectorAll('iframe')).filter(visible).length};
}
