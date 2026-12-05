import {avatarURL} from './account-profile.mjs';
import {ensure} from './policy.mjs';
import {cleanPublicAccount,inspectCustomerAccount} from './customer-accounts.mjs';
export const peopleTools=[
 ['person_mark','收藏或备注帖子的作者、评论作者',{postId:'string',commentId:'string?',favorite:'boolean?',note:'string?'}],
 ['person_resolve','核实作者公开的可搜索平台账号',{postId:'string',commentId:'string?',profileId:'string'}]
];
export function personTarget(service,a){
 const post=service.acquisition.post(a.postId),comment=a.commentId?(post.comments||[]).find(c=>c.id===a.commentId):null;
 ensure(!a.commentId||comment,'comment_missing','评论不存在。');
 const authorId=comment?.author_id||(!comment&&post.authorId);
 ensure(authorId&&!comment?.author_identity_conflict,'person_identity','未获取可靠的作者身份。');
 return {post,comment,authorId,key:post.platform+':'+authorId,url:(post.platform==='xhs'?'https://www.xiaohongshu.com/user/profile/':'https://www.douyin.com/user/')+authorId};
}
function savePublicAccount(data,platform,authorId,account,image){
 const key=platform+':'+authorId;
 const people=data.people??={};
 people[key]={favorite:false,note:'',...people[key],...(avatarURL(image)?{avatar:avatarURL(image)}:{}),key,platform,authorId,publicAccount:account,verifiedAt:new Date().toISOString()};
 for(const post of data.acquisition.posts){
  if(post.platform!==platform)continue;
  if(post.authorId===authorId)post.authorHandle=account;
  for(const c of post.comments||[])if(c.author_id===authorId&&!c.author_identity_conflict)c[platform==='xhs'?'red_id':'douyin_number']=account;
 }
 for(const lead of data.acquisition.leads||[])if(lead.platform===platform&&lead.authorId===authorId)lead[platform==='xhs'?'xhsNumber':'douyinNumber']=account;
 return people[key];
}
export function observeAuthorLink(service,p,url){
 if(p.temporary)return;
 let parsed;try{parsed=new URL(url);}catch{return;}
 const xhs=p.platform==='xhs';
 if(!xhs&&p.platform!=='douyin')return;
 const host=xhs?'www.xiaohongshu.com':'www.douyin.com';
 const id=(xhs?/^\/user\/profile\/([\w-]+)\/?$/:/^\/user\/([\w-]+)\/?$/).exec(parsed.pathname)?.[1];
 if(parsed.hostname!==host||!id||id==='self')return;
 return async(browser,current)=>{
  for(let i=0;i<5&&current();i++){
   const view=await browser.evaluate(p,inspectCustomerAccount,{platform:p.platform,authorId:id});
   if(!current()||!view||view.status==='blocked')return;
   const account=cleanPublicAccount(view.account,id);
   if(view.status==='verified'&&view.authorId===id&&view.platform===p.platform&&account){
    savePublicAccount(service.store.data,p.platform,id,account,view.avatar);await service.store.save();service.changed();return;
   }
   if(i<4)await new Promise(resolve=>setTimeout(resolve,250));
  }
 };
}
export async function executePeople(service,name,a){
 const t=personTarget(service,a),data=service.store.data;data.people??={};
 let person=data.people[t.key]||{key:t.key,platform:t.post.platform,authorId:t.authorId,favorite:false,note:''};
 if(name==='person_mark'){
  if(a.note!==undefined)ensure(a.note.length<=2000,'note_length','备注最多 2000 字。');
  person={...person,...(a.note!==undefined?{note:a.note.trim()}:{}),...(a.favorite!==undefined?{favorite:a.favorite}:{})};
 }else{
  const p=service.profile(a.profileId);ensure(p.platform===t.post.platform,'wrong_platform','平台账号不匹配。');
  const browser=service.backgroundReplies.browser;await browser.open(p,t.url,{activate:false});
  const page=await browser.read(p);service.clearGate(page);
  const result=await browser.evaluate(p,inspectCustomerAccount,{platform:p.platform,authorId:t.authorId});
  ensure(result.status==='verified','public_account_missing',result.message||'平台未显示公开账号。');
  const account=cleanPublicAccount(result.account,t.authorId);ensure(account,'public_account_missing','平台未显示可搜索的公开账号。');
  const sourceAvatar=t.comment?t.comment.avatar:t.post.avatar;
  person=savePublicAccount(data,p.platform,t.authorId,account,avatarURL(result.avatar)||sourceAvatar);
 }
 data.people[t.key]=person;await service.store.save();service.changed();return person;
}
