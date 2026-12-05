import {ensure} from './policy.mjs';
import {postIdentity,snapshotPostIdentity} from './collection.mjs';

const clean=value=>String(value||'').replace(/[\s\u200b]+/gu,' ').trim();
const native=value=>String(value||'').replace(/^comment-/,'');
export function matchComment(rows,target){
 const targetId=native(target.rawCommentId||target.native_id||target.id);
 const exact=rows.filter(row=>targetId&&native(row.native_id||row.rawCommentId||row.id)===targetId);
 if(exact.length===1)return exact[0];
 if(exact.length>1)return null;
 const candidates=rows.filter(row=>clean(row.text)===clean(target.text)&&clean(row.author)===clean(target.author)&&
  (!target.author_id||!row.author_id||target.author_id===row.author_id)&&
  !(target.rawCommentId&&row.native_id&&native(row.native_id)!==targetId));
 return candidates.length===1?candidates[0]:null;
}
export async function locateComment(service,args,{opened=false,current=()=>true}={}){
 const profile=service.profile(args.profileId);
 const post=service.store.data.acquisition.posts.find(p=>p.id===args.postId);
 ensure(post&&post.platform===profile.platform,'comment_post','请使用原帖所属平台账号。');
 const target=post.comments?.find(c=>c.id===args.commentId);
 ensure(target,'comment_missing','评论记录已变化，请重新读取。');
 const identity=postIdentity(post.platform,post.url);
 ensure(identity,'comment_post','原帖链接不可用。');
 let page=opened?await service.browser.read(profile):await service.browser.open(profile,post.url);
 for(let step=0;step<8;step++){
  if(!current())return {status:'cancelled',message:''};
  service.clearGate(page);
  ensure(snapshotPostIdentity(post.platform,page)===identity,'comment_post','页面已跳转，未定位评论。');
  if(!page.comments?.some(c=>c.selector&&matchComment([c],target)))page=await service.browser.comments(profile,true);
  service.clearGate(page);
  ensure(snapshotPostIdentity(post.platform,page)===identity,'comment_post','页面已跳转，未定位评论。');
  const found=matchComment(page.comments||[],target);
  if(found?.selector){
   const highlighted=await service.browser.evaluate(profile,selector=>{
    const node=document.querySelector(selector);if(!node)return false;
    node.scrollIntoView({block:'center',behavior:'instant'});
    node.style.outline='3px solid #376be6';node.style.outlineOffset='4px';
    setTimeout(()=>{node.style.outline='';node.style.outlineOffset='';},8000);return true;
   },found.selector);
   if(highlighted){if(current())await service.snapshot(profile,page);return {status:'located',commentId:target.id,message:'已定位原评论'};}
  }
  if(step<7)page=await service.browser.scroll(profile,1);
 }
 if(current())await service.snapshot(profile,page);
 return {status:'not_found',commentId:target.id,message:'已打开原帖，当前加载范围内未找到该评论。评论可能尚未展开或已被删除。'};
}
