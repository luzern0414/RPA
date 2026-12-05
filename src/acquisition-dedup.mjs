import {postIdentity,mergeComments} from './collection.mjs';
export function deduplicateAcquisition(data){
 const a=data.acquisition;if(!a?.posts)return;
 const map=new Map(),aliases=new Map();
 for(const source of a.posts){
  const canonical=postIdentity(source.platform,source.url)||source.id;aliases.set(source.id,canonical);
  const post={...source,id:canonical},old=map.get(canonical);
  if(!old&&canonical===source.id&&new Set((post.comments||[]).map(c=>c.id)).size===(post.comments||[]).length&&(post.comments||[]).every(c=>!c.postId||c.postId===canonical)){map.set(canonical,post);continue;}
  const normalized=(source.comments||[]).map(c=>({...c,postId:canonical,...(c.postId&&c.postId!==source.id&&c.postId!==canonical?{previousPostId:c.postId}:{})}));
  if(!old){post.comments=mergeComments([],normalized,{postId:canonical,profileId:source.profileId,capturedAt:source.updatedAt||source.createdAt});map.set(canonical,post);continue;}
  const merged={...post,...old,campaignIds:[...new Set([...(old.campaignIds||[]),...(post.campaignIds||[])])],keywords:[...new Set([...(old.keywords||[]),...(post.keywords||[])])]};
  merged.comments=mergeComments(old.comments,normalized,{postId:canonical,profileId:old.profileId,capturedAt:post.updatedAt||post.createdAt});
  map.set(canonical,merged);
 }
 a.posts=[...map.values()];
 for(const lead of a.leads||[])lead.postId=aliases.get(lead.postId)||lead.postId;
 for(const draft of data.drafts||[])if(draft.acquisitionPostId)draft.acquisitionPostId=aliases.get(draft.acquisitionPostId)||draft.acquisitionPostId;
 for(const draft of data.automation?.drafts||[])draft.postId=aliases.get(draft.postId)||draft.postId;
 for(const action of data.socialActions||[])if(action.postId)action.postId=aliases.get(action.postId)||action.postId;
 for(const record of a.history||[]){for(const field of ['postIds','newPostIds'])if(record[field])record[field]=[...new Set(record[field].map(p=>aliases.get(p)||p))];for(const c of record.commentRefs||[])c.postId=aliases.get(c.postId)||c.postId;if(record.commentRefs){record.commentRefs=[...new Map(record.commentRefs.map(c=>[c.postId+'|'+c.commentId,c])).values()];record.comments=record.commentRefs.length;}if(record.postIds)record.posts=record.postIds.length;if(record.newPostIds)record.added=record.newPostIds.length;}
}
