import {id,ensure} from './policy.mjs';
import {assertPlatformAvailable,platformAccess} from './platform-pause.mjs';

const stamp=()=>new Date().toISOString();

// Executed inside the open note. A reply editor, another author's page, or an
// ambiguous composer can never receive a submit click through this action.
export function ownComposer({noteId,owner,text,action}){
 const visible=el=>!!el?.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
 const root=document.querySelector('#noteContainer');
 if(!root||location.pathname.split('/').filter(Boolean).at(-1)!==noteId)return false;
 const pathOf=link=>{const u=new URL(link.href);return u.origin===location.origin?u.pathname.replace(/\/$/,''):'';};
 const selfLinks=[...document.querySelectorAll('nav a,aside a,ul a')].filter(a=>a.innerText.trim()==='我'&&a.closest('ul,nav,aside')?.querySelector('a[href*="/notification"]'));
 const authors=[...root.querySelectorAll('.author-wrapper a[href*="/user/profile/"]')].filter(n=>!n.closest('.comment-item'));
 const home='/user/profile/'+owner;
 if(!authors.length||!selfLinks.length||![...authors,...selfLinks].every(link=>pathOf(link)===home))return false;
 const bars=[...root.querySelectorAll('.engage-bar,.comment-input-container')].filter(visible);
 const composers=bars.filter(n=>!bars.some(other=>other!==n&&n.contains(other)));
 if(composers.length!==1)return false;
 const bar=composers[0],scope=bar.closest('.engage-bar')||bar;
 if(scope.closest('.comment-item')||[...scope.querySelectorAll('.reply-content,[data-reply-to],[data-parent-id]')].some(visible))return false;
 const editors=[...scope.querySelectorAll('textarea,#content-textarea[contenteditable=true],.content-input[contenteditable=true]')].filter(visible);
 if(!editors.length&&action==='focus'){
  const options=[...scope.querySelectorAll('button,.input-button,.input-box,[role=button]')].filter(n=>visible(n)&&/^说点什么[.。…]*$/.test(n.innerText.trim()));
  const leaf=options.filter(n=>!options.some(other=>other!==n&&n.contains(other)));
  if(leaf.length===1)leaf[0].click();return false;
 }
 if(editors.length!==1)return false;
 const editor=editors[0],placeholder=editor.getAttribute('placeholder')||editor.dataset.placeholder||'';
 if(/回复/.test(placeholder)||editor.closest('.comment-item,[data-reply-to]'))return false;
 const value=()=>String(editor.value??editor.innerText??'').trim();
 if(action==='fill'){
  if(value()&&value()!==text)return false;
  if(!value()){editor.focus();if(editor.matches('textarea')){
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(editor,text);
   editor.dispatchEvent(new Event('input',{bubbles:true}));
  }else document.execCommand('insertText',false,text);}
  return value()===text;
 }
 if(action==='focus')return true;
 const buttons=[...scope.querySelectorAll('button,[role=button],.submit')].filter(n=>visible(n)&&!n.disabled&&n.getAttribute('aria-disabled')!=='true'&&/^(发送|发布评论)$/.test(n.innerText.trim()));
 if(value()!==text||buttons.length!==1)return false;
 if(action==='send')buttons[0].click();
 return true;
}

export async function verifyOwnPublication(creator,p){
 assertPlatformAvailable(creator.store.data,p,'write');
 const a=await creator.bound(p);
 let draft=creator.data.drafts.find(d=>d.profileId===p.id&&d.purpose==='self-check');
 if(!draft){
  const key=id(),marker=key.slice(0,8);
  const copy={title:'本人发布验证 '+marker,body:'记录本次发布及评论回读。',tags:[],lines:['发布图文','核对作者','读取本人评论']};
  const media=await creator.media.import(p,await creator.driver.cover(copy),'发布验证.png');
  draft={id:key,profileId:p.id,ownerKey:a.key,requestId:'self-'+key,purpose:'self-check',visibility:'private',topic:copy.title,...copy,
   media:[media],status:'draft',createdAt:stamp(),selfComment:{text:'本人评论回读 '+marker,status:'ready'}};
  creator.data.drafts.unshift(draft);await creator.save();
 }
 ensure(draft.ownerKey===a.key&&draft.visibility==='private','creator_identity','请切回创建验证笔记的账号。');
 const receipt=draft.selfComment;
 if(receipt.status==='confirmed')return draft;
 if(!draft.attempt)await creator.publish(p,draft);
 else if(draft.status!=='published')await creator.refreshPublication(p,a);
 if(draft.status!=='published'||!draft.noteId)return draft;
 ensure(draft.attempt?.visibility==='private','creator_visibility','未记录私密发布确认，请在创作者后台核对。');
 const browser=creator.social.browser;
 const read=async()=>{
  const live=await browser.ownedComments(p,draft.noteId,false,{privateNote:true});
  ensure(!live.gate&&live.accountId&&live.accountId===live.authorId&&(!p.publicId||p.publicId===live.accountId)&&(!a.publicId||a.publicId===live.accountId)&&
   new URL(live.url).pathname.split('/').filter(Boolean).at(-1)===draft.noteId,'creator_public_owner','请在本人主页核对这篇验证笔记。');
  a.publicId=live.accountId;return live;
 };
 function confirm(live){
  const found=live.comments.filter(c=>c.native_id&&c.author_id===live.accountId&&!c.parent_id&&!c.thread_id&&
   c.text?.trim()===receipt.text&&!receipt.before.includes(c.native_id));
  if(found.length!==1)return false;
  Object.assign(receipt,{status:'confirmed',commentId:found[0].native_id,verifiedAt:stamp()});return true;
 }
 const live=await read();
 if(['sending','unknown'].includes(receipt.status)){
  if(!confirm(live))receipt.status='unknown';await creator.save();return draft;
 }
 const operate=action=>{assertPlatformAvailable(creator.store.data,p,'write');return browser.evaluate(p,ownComposer,{action,noteId:draft.noteId,owner:a.publicId,text:receipt.text});};
 await operate('focus');
 ensure(await operate('fill')&&await operate('check'),'creator_composer','本人笔记的主评论输入框暂不可用，请稍后继续验证。');
 Object.assign(receipt,{before:live.comments.map(c=>c.native_id).filter(Boolean),status:'sending',attemptAt:stamp()});await creator.save();
 try{
 if(!platformAccess(creator.store.data,p.platform).writeAllowed){receipt.status='ready';delete receipt.attemptAt;return draft;}
  if(!await operate('send')){receipt.status='ready';throw Error('评论对象发生变化，请重新核对本人笔记。');}
  receipt.status='unknown';await creator.save();
  for(let i=0;i<3;i++){
   if(!platformAccess(creator.store.data,p.platform).readAllowed)break;
   const next=await read();if(confirm(next))break;
   if(i<2)await new Promise(resolve=>setTimeout(resolve,650));
  }
 }finally{if(receipt.status==='sending')receipt.status='unknown';await creator.save();}
 return draft;
}
