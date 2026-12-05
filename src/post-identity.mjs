const douyinSearchPath=/^\/(?:(?:jingxuan|(?:video|note)\/\d+)\/)?search\/([^/]+)\/?$/u;

// RedNote emits these public term links in the note detail view.
export function xhsNoteSearchQuery(value){
 let url;try{url=new URL(value);}catch{return null;}
 if(url.origin!=='https://www.xiaohongshu.com'||url.username||url.password||url.hash||!/^\/search_result\/?$/u.test(url.pathname))return null;
 const params=url.searchParams;
 if([...params.keys()].some(key=>!['keyword','type','source'].includes(key))||params.size!==3||params.get('type')!=='54'||params.get('source')!=='web_note_detail_r10')return null;
 const raw=params.get('keyword');
 if(!raw)return null;
 let term=raw;
 try{
  const decoded=decodeURIComponent(raw);
  if(encodeURIComponent(decoded)===raw.replace(/%[\da-f]{2}/giu,escape=>escape.toUpperCase()))term=decoded;
 }catch{}
 return term.trim()===term&&term.length<=100&&!/[\u0000-\u001f\u007f]/u.test(term)?term:null;
}

export function publicSearchQuery(platform,value){
 let url;try{url=new URL(value);}catch{return null;}
 const main=platform==='xhs'?'xiaohongshu.com':platform==='douyin'?'douyin.com':'';
 if(!main||url.protocol!=='https:'||url.port||url.username||url.password||![main,'www.'+main].includes(url.hostname)||url.searchParams.has('modal_id'))return null;
 if(platform==='xhs'){
  const terms=url.searchParams.getAll('keyword');
  return /^\/search_result\/?$/u.test(url.pathname)&&!url.hash&&terms.length===1?(xhsNoteSearchQuery(url)||terms[0]||null):null;
 }
 const match=douyinSearchPath.exec(url.pathname);
 try{return match?decodeURIComponent(match[1]):null;}catch{return null;}
}

// Match only work identifiers present in a public navigation URL.
export function publicPostId(platform,value){
 let url;try{url=new URL(value);}catch{return null;}
 const domain={douyin:'douyin.com',xhs:'xiaohongshu.com'}[platform];
 if(!domain||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.port||!(url.hostname===domain||url.hostname.endsWith('.'+domain)))return null;
 if(platform==='xhs'){
  const direct=/^\/(?:explore|search_result|discovery\/item)\/([a-f\d]{24})\/?$/iu.exec(url.pathname);
  const authorNote=url.origin==='https://www.xiaohongshu.com' && /^\/user\/profile\/[a-f\d]{24}\/([a-f\d]{24})\/?$/iu.exec(url.pathname);
  return (direct||authorNote)?.[1]?.toLowerCase()||null;
 }
 const straight=/^\/(?:video|note)\/(\d+)\/?$/u.exec(url.pathname)?.[1];
 const modal=url.searchParams.getAll('modal_id');
 if(!modal.length)return straight||null;
 if(modal.length!==1||!/^\d+$/u.test(modal[0])||(straight&&straight!==modal[0]))return null;
 if(straight)return straight;
 const publicRoute=douyinSearchPath.test(url.pathname)||/^\/(?:$|jingxuan\/?$|user\/[\w-]+\/?$)/u.test(url.pathname);
 return publicRoute&&url.protocol==='https:'&&(url.hostname===domain||url.hostname==='www.'+domain)?modal[0]:null;
}
