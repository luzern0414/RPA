import {clearNonLead} from './acquisition-comment-types.mjs';
import {digest} from './policy.mjs';

const marker='reply-context-v3';
const shortBuyer=/^(?:要|想要|我也要|怎么做(?:的)?|怎样做(?:的)?|如何做(?:的)?|能么做|怎么弄)[啊呀呢嘛吗么\s。！？!?]*$/u;
const contactReply=/^(?:已|已经|刚)?(?:私信|私聊|私|思)(?:你|您)(?:了|啦)?[啊呀呢\s。！!~～]*$/u;
const offered=/点击.{0,12}(?:咨询|购买|试用|领取)|(?:私信|联系我们|滴滴我).{0,10}(?:咨询|购买|试用|领取)|可直接滴滴我|(?:提供|承接).{0,8}(?:定制|开发|报价)/u;
const buyingQuestion=/多少[钱米]|多钱|[$]{2,}|怎么(?:免费|收费|购买|联系|定制)|试用|报价|什么价|有(?:可编辑)?电子版|可以定制|怎么买|有案例|想了解/u;
export const requestsDevelopment=text=>/(?:帮|替|为)(?:我|我们).{0,8}(?:做|开发|定制|搭建|制作)/u.test(text);

const identity=row=>row.author_identity_conflict?null:row.author_id;
const isPostAuthor=(row,post)=>Boolean(post.authorId&&identity(row)===post.authorId);

export function intentEntry(comment,post,byId){
 const ancestors=[],visited=new Set([comment.id]),author=identity(comment);
 const add=(id,relation,max)=>{
  const row=byId.get(id);
  if(!row||visited.has(id)||row.postId&&row.postId!==post.id)return null;
  visited.add(id);
  if(!row.attachmentOnly&&row.text?.trim())ancestors.push({
   relation,text:row.text.slice(0,max),
   speaker:author&&author===identity(row)?'当前评论者':isPostAuthor(row,post)?'帖主':undefined,
  });
  return row;
 };
 const parent=add(comment.parent_id,'直接回复对象',360);
 add(comment.thread_id,'讨论起点',220);
 add(parent?.parent_id,'更早的回复对象',180);
 const postAuthor=isPostAuthor(comment,post);
 const offerInPost=postAuthor&&offered.test((post.bodySource==='原帖正文'?post.body:post.summary)||'');
 return {comment,dialogue:ancestors,postAuthor,offerInPost};
}

export function verifiedSupplyIntent({comment,dialogue,postAuthor,offerInPost}){
 const text=comment.text.trim();
 if(/^(?:\d+(?:\.\d+)?\s*(?:元|块|[wk]|万)?\s*(?:帮|给|替)你做|我(?:们)?可以(?:免费)?(?:帮|给|替)你做)/iu.test(text)||
  /(?:^|[，,。！？?!、\s])(?:我(?:们)?)?会做.{0,12}(?:小程序|系统|软件).{0,24}(?:也可以|可以)(?:定制|接单)/u.test(text))return '同行推广';
 if(!postAuthor)return null;
 if(/^(?:(?:你好|您好)[，,\s]*)?(?:(?:你|您)还?)?(?:需要|想要).{0,18}(?:定制开发|开发小程序)[吗么嘛？?]/u.test(text))return '同行推广';
 const parent=dialogue?.find(x=>x.relation==='直接回复对象'&&x.speaker!=='当前评论者');
 if(!parent)return null;
 if(offerInPost&&contactReply.test(text)&&buyingQuestion.test(parent.text))return '同行推广';
 if(/^(?:按|根据)(?:功能|需求|版本).{0,10}(?:估价|报价|收费)/u.test(text)&&/(?:报价|起定制|价格|收费|钱)/u.test(parent.text))return '同行推广';
 if(/^(?:有的|可以提供)[，,\s]*(?:全套|完整|可编辑).{0,12}(?:电子版|电子文件)/u.test(text)&&/电子(?:版|文件)/u.test(parent.text))return '同行推广';
 return null;
}

export function contextualBuyer({comment,dialogue}){
 return Boolean(shortBuyer.test(comment.text.trim())&&dialogue?.some(x=>x.relation==='直接回复对象'));
}

export function contextNonLead(entry){
 const {comment,postAuthor,dialogue}=entry,text=comment.text.trim();
 if(contextualBuyer(entry)||postAuthor&&dialogue?.length&&contactReply.test(text))return null;
 return clearNonLead(text);
}

export function intentContextFingerprint(entry,context){
 const {comment,dialogue,postAuthor}=entry;
 if(!comment.parent_id&&!comment.thread_id&&!postAuthor&&!shortBuyer.test(comment.text.trim())&&!requestsDevelopment(comment.text))return undefined;
 return digest([marker,context,dialogue,postAuthor,entry.offerInPost]);
}

export function intentInputRow({comment,parent,dialogue,postAuthor}){
 return {text:comment.text,wholeAllowed:comment.text.length<=80,
  ...(postAuthor?{speaker:'帖主'}:{}),...(dialogue?.length?{dialogue}:parent?{parent}:{})};
}

export function intentEntrySize(entry){
 return JSON.stringify(intentInputRow(entry)).length+36;
}
