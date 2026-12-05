import {ensure,commentFingerprint} from './policy.mjs';
import {postIdentity,collectComments} from './collection.mjs';
import {verifiedOwnPost,declinesReplies} from './auto-reply-rules.mjs';

function target(acquisition,a){
 const post=acquisition.post(a.postId),profile=acquisition.profile(a.profileId);
 ensure(post.platform===profile.platform,'wrong_platform','请选择帖子所属平台的账号。');
 const matches=(post.comments||[]).filter(c=>c.id===a.commentId);
 ensure(matches.length===1&&matches[0].text,'comment_missing','目标评论缺失或不唯一，请重新获取评论。');
 return {post,profile,comment:matches[0]};
}
export async function draftPostReply(acquisition,a){
 const {post,profile,comment}=target(acquisition,a);
 const thread=comment.thread_id||comment.parent_id||comment.id;
 const parent=post.comments.find(c=>c.id===(comment.parent_id||comment.thread_id));
 const context=post.comments.filter(c=>c.id!==comment.id&&c.id!==parent?.id&&(c.id===thread||c.thread_id===thread||c.parent_id===thread||c.parent_id===comment.id))
  .slice(-6).map(c=>`${c.author}：${c.text}`).join('\n');
 const result=await acquisition.s.composeReply(profile,{comment:comment.text,parent:[parent&&`${parent.author}：${parent.text}`,context].filter(Boolean).join('\n'),post:[post.title,post.body||post.summary||post.text].filter(Boolean).join('\n').slice(0,1200),scene:'other',styleId:a.styleId});
 ensure(result.status!=='skipped','reply_skipped',result.message||'此评论暂不适合回复。');
 return result;
}
export async function sendPostReply(acquisition,a){
 const {post,profile,comment}=target(acquisition,a),service=acquisition.s;
 ensure(!declinesReplies(comment.text),'reply_opt_out','对方已要求停止回复。');
 if(a.ownOnly)ensure(verifiedOwnPost(service.store.data,profile,post)&&!comment.parent_id&&!comment.thread_id,'reply_own_required','本条评论仅可保存建议，请人工核对后选择回复。');
 ensure(a.confirm===true,'confirm_required','请确认本条评论的回复内容后发送。');
 ensure(a.text.trim()&&a.text.length<=70,'reply_too_long','回复限 1–70 字。');
 const targetId=comment.native_id||comment.id;
 const old=service.store.data.drafts.find(d=>d.profileId===profile.id&&
  (d.acquisitionCommentId===comment.id||d.commentId===comment.id||d.commentId===targetId)&&
  postIdentity(profile.platform,d.url)===post.id&&['confirmed','sending','unknown'].includes(d.status));
 ensure(!old,'already_sent','这条评论已经尝试回复，请先回查结果。');
 const original=structuredClone(comment),social=service.backgroundReplies||service;
 return acquisition.job('reply',async(job,signal)=>{
  job.message='正在核对原帖与选中的评论';await acquisition.save();
  await social.browser.open(profile,post.url);
  await collectComments({browser:social.browser,profile,postId:post.id,config:service.config.acquisition,limit:service.config.acquisition.maxCollectedComments,signal,targetId});
  signal.throwIfAborted();const page=await social.browser.read(profile);social.clearGate(page);
  ensure(postIdentity(profile.platform,page.url)===post.id,'page_changed','原帖已变化，未发送回复。');
  const live=social.target(page,targetId);
  ensure(live.text===original.text&&live.author===original.author&&(!original.author_id||live.author_id===original.author_id)&&(!original.parent_id||live.parent_id===original.parent_id)&&(!original.thread_id||live.thread_id===original.thread_id),'target_changed','评论内容或作者已变化，未发送回复。');
  const draft=await social.execute('reply_prepare',{profileId:profile.id,commentId:targetId,text:a.text.trim(),styleId:a.styleId||profile.replyStyleId||'natural'});
  ensure(draft.targetFingerprint===commentFingerprint(live)&&postIdentity(profile.platform,draft.url)===post.id,'target_changed','准备回复时目标发生变化，未发送。');
  ensure(!draft.accountId||live.author_id!==draft.accountId,'own_comment','这是当前账号发表的评论。');
  const expectedOwner=profile.publicId||profile.replyOwnerId;
  ensure(!expectedOwner||draft.accountId===expectedOwner,'account_changed','当前平台登录账号已变化。');
  if(draft.accountId&&!expectedOwner)profile.replyOwnerId=draft.accountId;
  signal.throwIfAborted();draft.acquisitionPostId=post.id;draft.acquisitionCommentId=original.id;
  if(a.ownOnly){draft.requireOwnPost=true;draft.ruleId=a.ruleId;draft.ruleKeyword=a.ruleKeyword;draft.ruleVersion=a.ruleVersion;if(a.ruleId)draft.text=a.text;}
  const lead=acquisition.data.leads.find(l=>l.postId===post.id&&l.commentId===original.id);
  if(lead){draft.leadId=lead.id;lead.draftId=draft.id;lead.replyText=draft.text;}
  await acquisition.save();const result=await social.execute('reply_send',{draftId:draft.id,confirm:true});
  if(lead){lead.replyStatus=result.status;if(result.status==='confirmed')lead.status='已回复';}
  job.message=result.status==='confirmed'?'本条回复已核实':'请查看本条回复结果';await acquisition.save();return result;
 });
}
