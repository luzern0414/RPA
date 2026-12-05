import {ensure,id} from './policy.mjs';
import {postIdentity} from './collection.mjs';
import {personTarget} from './people.mjs';
import {assertPlatformAvailable,checkPlatformPage} from './platform-pause.mjs';
export const socialActionTools=[['social_like','点赞当前帖子并回读状态',{profileId:'string',postId:'string',confirm:'boolean'}],['social_follow','关注帖子或评论作者并回读状态',{profileId:'string',postId:'string',commentId:'string?',confirm:'boolean'}]];
// Targeted DOM inspection: no text-wide click, no toggle when state is unknown.
export function inspectSocialAction({platform,kind,authorId}){
 const visible=n=>!!n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
 const text=n=>(n?.innerText||'').trim();
 let roots;
 if(kind==='follow'){
  if(!location.pathname.endsWith('/'+authorId))return {error:'作者主页不匹配'};
  roots=[...document.querySelectorAll(platform==='xhs'?'#userPageContainer .user-info':'[data-e2e="user-detail"]')].filter(visible);
 }else roots=[...document.querySelectorAll(platform==='xhs'?'#noteContainer':'[data-e2e="video-detail"], [data-e2e="video-player"], [data-e2e="note-detail"]')].filter(visible);
 if(document.body.dataset.rpaFixture==='yes')roots=[document.body];
 if(roots.length!==1)return {error:'未定位到唯一的操作区域'};
 const root=roots[0];let candidates;
 if(kind==='follow')candidates=[...root.querySelectorAll('button,[role="button"],[data-e2e="user-follow"],.follow-button')].filter(n=>visible(n)&&/^(?:\+\s*)?(?:关注|已关注|互相关注|回关|取消关注)$/.test(text(n)));
 else candidates=[...root.querySelectorAll(platform==='xhs'?'.interact-container .like-wrapper,[data-e2e="like-button"]':'[data-e2e="video-player-digg"],[data-e2e="like-button"]')].filter(visible);
 candidates=candidates.filter(n=>!candidates.some(x=>x!==n&&x.contains(n)));
 if(candidates.length!==1)return {error:'平台未显示可核实的操作控件'};
 const node=candidates[0],label=[node.getAttribute('aria-label'),text(node)].filter(Boolean).join(' ');
 let active=null;
 if(kind==='follow')active=/已关注|互相关注|取消关注/.test(label)?true:/^(?:\+\s*)?(?:关注|回关)$/.test(text(node))?false:null;
 else if(node.hasAttribute('aria-pressed'))active=node.getAttribute('aria-pressed')==='true';
 else if(/取消点赞|已点赞/.test(label))active=true;
 else if(/点赞/.test(label))active=false;
 else if(platform==='xhs'){const href=node.querySelector('use')?.getAttribute('href')||node.querySelector('use')?.getAttribute('xlink:href')||'';if(/like-filled|liked|heart-filled/.test(href))active=true;else if(/like|heart/.test(href))active=false;}
 node.setAttribute('data-dealer-social-action',kind);
 return {active,selector:`[data-dealer-social-action="${kind}"]`,label};
}
export async function executeSocialAction(service,name,a){
 ensure(a.confirm,'confirmation_required','请确认此操作。');const p=service.profile(a.profileId),post=service.acquisition.post(a.postId),kind=name==='social_like'?'like':'follow';
 assertPlatformAvailable(service.store.data,p,'write');
 ensure(p.platform===post.platform&&!p.archived,'wrong_platform','请选择同平台的可用账号。');
 const person=kind==='follow'?personTarget(service,a):null,key=[p.id,kind,person?.authorId||post.id].join('|');
 const data=service.store.data;data.socialActions??=[];const old=data.socialActions.find(x=>x.key===key&&['confirmed','sending','unknown'].includes(x.status));if(old?.status==='confirmed')return old;
 const social=service.backgroundReplies,browser=social.browser;await browser.open(p,person?.url||post.url,{activate:false});
 const page=await browser.read(p);await checkPlatformPage(service,p,page);const owner=page.accountId||await browser.resolveAccount(p);
 ensure(owner&&(!p.publicId||p.publicId===owner),'social_identity','请先核实当前登录账号。');
 if(kind==='like')ensure(postIdentity(p.platform,page.url)===post.id,'page_changed','原帖已变化。');
 const request={platform:p.platform,kind,authorId:person?.authorId},before=await browser.evaluate(p,inspectSocialAction,request);
 ensure(typeof before.active==='boolean','social_unsupported',before.error||'平台未显示操作状态。');
 if(old){
  ensure(!old.ownerId||old.ownerId===owner,'social_identity','登录账号已变化。');
  if(before.active){old.status='confirmed';old.finishedAt=new Date().toISOString();await service.store.save();service.changed();}
  return old;
 }
 const row={id:id(),key,ownerId:owner,profileId:p.id,postId:post.id,postURL:post.url,commentId:a.commentId,kind,targetUserId:person?.authorId,status:before.active?'confirmed':'prepared',createdAt:new Date().toISOString()};data.socialActions.unshift(row);await service.store.save();
 if(!before.active){
  row.status='sending';await service.store.save();
  try{
   const current=await browser.read(p);await checkPlatformPage(service,p,current);
   ensure((current.accountId||await browser.resolveAccount(p))===owner,'social_identity','登录账号已变化。');
   ensure(kind!=='like'||postIdentity(p.platform,current.url)===post.id,'page_changed','原帖已变化。');
   const check=await browser.evaluate(p,inspectSocialAction,request);
   ensure(typeof check.active==='boolean','social_unsupported','操作状态已变化。');
   if(!check.active){assertPlatformAvailable(service.store.data,p,'write');await browser.dom(p,{action:'click',selector:check.selector});await browser.collectionPause();}
   const live=await browser.read(p);await checkPlatformPage(service,p,live);
   const sameOwner=(live.accountId||await browser.resolveAccount(p))===owner;
   const samePost=kind!=='like'||postIdentity(p.platform,live.url)===post.id;
   const after=await browser.evaluate(p,inspectSocialAction,request);row.status=sameOwner&&samePost&&after.active===true?'confirmed':'unknown';}catch(e){row.status='unknown';row.error=e.message;}
 }
 row.finishedAt=new Date().toISOString();await service.store.save();service.changed();return row;
}
