import {compileSearchQuery,postSearchText,queryKey} from './search-query.mjs';
import {publicPostId} from './post-identity.mjs';

export function isAuthorSeed(post){
 if(post?.platform!=='xhs'||typeof post.url!=='string'||!post.url.startsWith('https://www.xiaohongshu.com/'))return false;
 const id=publicPostId('xhs',post.url);
 return !!id&&post.id==='xhs:'+id&&!post.url.includes('#');
}

function matchesKnownPost(post,rule){
 if(!post?.campaignIds?.length&&!post?.campaignId)return false;
 return rule.concepts.length>=2&&isAuthorSeed(post)&&(rule.matches(postSearchText(post))||
  post.bodySource==='原帖正文'&&rule.matches(post.body||''));
}

export function matchesAuthorSourceQuery(post,query){
 return typeof query==='string'&&Boolean(query.trim())&&matchesKnownPost(post,compileSearchQuery(query));
}

function authorKey(post){
 return /^[a-f\d]{24}$/iu.test(post.authorId||'')?post.authorId.toLowerCase():post.id;
}

function verifiedAuthorResults(campaign,posts){
 const observations=(campaign.searches||[]).filter(row=>row.source==='public_author_notes'&&row.platform==='xhs'&&
  ['completed','empty','unmatched','partial'].includes(row.status)&&Number.isSafeInteger(row.observedPosts)&&row.observedPosts>0&&
  Number.isSafeInteger(row.observedMatched)&&row.observedMatched>=0&&row.observedMatched<=row.observedPosts);
 const results=new Map();
 if(!observations.length)return results;
 const byId=new Map(posts.map(post=>[post.id,post]));
 for(const row of observations){
  const post=byId.get(row.sourcePostId),key=queryKey(row.query);
  if(!post||!key)continue;
  if(!results.has(key))results.set(key,new Map());
  results.get(key).set(authorKey(post),row.observedMatched);
 }
 return results;
}

// Explicit selections are scoped to the current topic. When the topic has no
// source, already saved notes can supply one only on a complete match.
export function chooseAuthorSource({campaign,posts,fallbackPosts=[],selected,query,readerId}){
 if(!campaign||!readerId)return null;
 const name=campaign.name?.trim(),requested=query?.trim();
 const industry=campaign.industry?.trim(),label=name&&!name.includes(' · ')?name:null;
 const terms=requested?[requested]:[...[label,...(campaign.keywords||[]).map(k=>k.query)].filter(q=>queryKey(q)!==queryKey(industry)),industry];
 const checked=new Set(),rules=[],notes=selected?[selected]:posts;
 for(const word of terms){
  const term=word?.trim(),key=queryKey(term);
  if(!key||checked.has(key))continue;
  checked.add(key);
  const rule=compileSearchQuery(term);
  if(!rule.concepts.length)continue;
  rules.push({term,key,rule});
 }
 if(!rules.length)return null;
 let best=null,bestRank=0,last=rules.length-1;
 for(const p of notes){
  if(p.platform!=='xhs'||!p.campaignIds?.includes(campaign.id))continue;
  const text=postSearchText(p),body=p.bodySource==='原帖正文'?p.body:'';
  for(let i=0;i<=last;i++){
   const {term,key,rule}=rules[i];
   const full=selected&&requested||rule.matches(text)||body&&rule.matches(body);
   const overlap=!full&&requested?Math.max(rule.sourceOverlap(text),rule.sourceOverlap(body)):0;
   const score=full?1000:overlap?2+overlap:!text.trim()&&!body&&p.keywords?.some(k=>queryKey(k)===key)?1:0;
   if(!score)continue;
   const rank=2*score+Number(!!p.comments?.length);
   if(best&&i===last&&rank<=bestRank)break;
   if(!isAuthorSeed(p))break;
   best={id:p.id,title:p.title||p.id,term,readerId};bestRank=rank;last=i;
   if(!last&&rank===2001||selected)return best;
   break;
  }
 }
 if(best||selected)return best;
 const previous=verifiedAuthorResults(campaign,fallbackPosts);
 for(const {term,key,rule} of rules){
  const results=previous.get(key);
  let source=null;
  for(const post of fallbackPosts){
   if(!matchesKnownPost(post,rule))continue;
   source??=post;
   if(results?.get(authorKey(post))!==0){source=post;break;}
  }
  if(source)return {id:source.id,title:source.title||source.id,term,readerId,outsideTopic:true};
 }
 return null;
}
