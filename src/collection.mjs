import {ensure,digest} from './policy.mjs';
import {avatarURL} from './account-profile.mjs';
import {mergedTimeFields} from './comment-time.mjs';
import {commentAuthorFields} from './customer-identity.mjs';
import {publicPostId} from './post-identity.mjs';
export {commentTimestamp} from './comment-time.mjs';

export function postIdentity(platform,url){
 const id=publicPostId(platform,url);return id?`${platform}:${id}`:null;
}
export function snapshotPostIdentity(platform,snapshot){
 return snapshot.postUnconfirmed?null:postIdentity(platform,snapshot.url);
}
function observedProfiles(old, row, profileId, capturedAt) {
  const by={...(old?.firstSeenBy||{})};
  function remember(id,at){if(id&&at&&(!by[id]||at<by[id]))by[id]=at;}
  remember(old?.profileId,old?.firstSeenAt);
  for(const [id,at] of Object.entries(row.firstSeenBy||{}))remember(id,at);
  remember(row.profileId,row.firstSeenAt);
  remember(profileId,capturedAt);
  return by;
}
const provisional=row=>typeof row.id==='string'&&row.id.startsWith('dom:');
const platformCommentId=row=>row.native_id||(!provisional(row)?row.id:row.rawCommentId||null);
function replyEvidence(row){
  if(!row.author_id||row.author_identity_conflict)return null;
  if(!row.text?.trim())return null;
  return JSON.stringify([row.thread_id||row.parent_id||null,row.parent_id||null,row.author_id,row.text.trim()]);
}

function addEvidence(map,key,row){
  if(!map.has(key))map.set(key,new Map());
  map.get(key).set(row.id,row);
}

// Keep local IDs stable for historical references. The persistent index only
// contains provisional IDs and their evidence, even on a large original.
export class CommentObservations {
  #aliases=new Map();
  #unlinked=new Map();
  constructor(stored,postId){
    this.stored=stored;
    this.postId=postId;
    for(const row of stored.values())this.#track(row,1);
  }
  #belongs(row){
    return !row.postId||row.postId===this.postId;
  }
  #track(row,change){
    if(!row||!provisional(row)||!this.#belongs(row))return;
    if(row.native_id){
      const aliases=this.#aliases.get(row.native_id)||new Set();
      if(change>0)aliases.add(row.id);else aliases.delete(row.id);
      if(aliases.size)this.#aliases.set(row.native_id,aliases);else this.#aliases.delete(row.native_id);
    }else{
      const key=replyEvidence(row);
      if(!key)return;
      const count=(this.#unlinked.get(key)||0)+change;
      if(count)this.#unlinked.set(key,count);else this.#unlinked.delete(key);
    }
  }
  remember(row){
    this.#track(this.stored.get(row.id),-1);
    this.stored.set(row.id,row);
    this.#track(row,1);
  }
  resolve(visible){
    const input=visible.filter(row=>typeof row?.id==='string'&&row.id&&typeof row.text==='string'&&row.text.trim()&&
      this.#belongs(row));
    if(!this.#aliases.size&&!this.#unlinked.size&&!input.some(provisional))return {rows:input,uncertain:false};

    const visibleEvidence=new Map(),provisionalCounts=new Map(),needed=new Set();
    const candidates=input.map(row=>{
      const nativeId=platformCommentId(row);
      const aliases=this.#aliases.get(nativeId);
      const exact=this.stored.get(row.id)||(aliases?.size===1?this.stored.get(aliases.values().next().value):null);
      const local=provisional(row),key=replyEvidence(row);
      if(key){
        addEvidence(visibleEvidence,key,row);
        if(!exact&&(local||this.#unlinked.has(key)))needed.add(key);
      }
      if(local)provisionalCounts.set(row.id,(provisionalCounts.get(row.id)||0)+1);
      return {row,nativeId,exact,key};
    });
    const oldEvidence=new Map();
    if(needed.size){
      for(const row of this.stored.values()){
        if(!this.#belongs(row))continue;
        const key=replyEvidence(row);
        if(needed.has(key))addEvidence(oldEvidence,key,row);
      }
    }
    let uncertain=false;
    const rows=[];
    for(const {row,nativeId,exact,key} of candidates){
      const visibleCount=visibleEvidence.get(key)?.size;
      if(provisionalCounts.get(row.id)>1||!nativeId&&visibleCount>1){uncertain=true;continue;}
      if(exact){
        rows.push(exact.id===row.id&&!exact.native_id?row:{...row,id:exact.id,native_id:row.native_id||exact.native_id||nativeId});
        continue;
      }
      // A nickname or two candidates cannot establish which old local ID to reuse.
      const possibilities=oldEvidence.get(key);
      const compatible=possibilities?.size===1?possibilities.values().next().value:null;
      const priorNative=compatible&&platformCommentId(compatible);
      const canLink=compatible&&visibleCount===1&&(!nativeId||!priorNative||nativeId===priorNative)&&
        (!row.publishedAt||!compatible.publishedAt||row.publishedAt===compatible.publishedAt);
      if(canLink)rows.push({...row,id:compatible.id,native_id:nativeId||priorNative||null});
      else{
        if(this.#unlinked.has(key))uncertain=true;
        rows.push(row);
      }
    }
    return {rows,uncertain};
  }
}

export function resolveCommentObservations(stored,visible,postId){
  return new CommentObservations(stored,postId).resolve(visible);
}
export function mergeComments(existing,incoming,{postId,profileId,capturedAt,limit=Infinity}){
  const map=new Map(existing.map(c=>[c.id,c]));
  const platform = /^(xhs|douyin):/u.exec(postId)?.[1];
  for(const row of incoming){if(!row.id||!row.text)continue;const old=map.get(row.id);if(!old && map.size>=limit)continue;
    if ((row.postId && row.postId !== postId) || (old?.postId && old.postId !== postId)) continue;
    const keepText=old?.text&&!old.attachmentOnly&&(row.attachmentOnly||old.text.length>row.text.length);
    const text=keepText?old.text:row.text;
    const author=platform ? commentAuthorFields(platform,old,row) : {};
    const merged={...old,...row,...author,avatar:author.author_identity_conflict||old?.author_identity_conflict?'':avatarURL(row.avatar)||avatarURL(old?.avatar),ipLocation:row.ipLocation||old?.ipLocation||'',...mergedTimeFields(old,row,capturedAt),text,postId,profileId,firstSeenAt:[old?.firstSeenAt,row.firstSeenAt,capturedAt].filter(Boolean).sort()[0],firstSeenBy:observedProfiles(old,row,profileId,capturedAt),lastSeenAt:capturedAt,recordId:old?.recordId||digest([postId,row.id])};
    if((keepText||!row.attachmentOnly)&&merged.attachmentOnly)delete merged.attachmentOnly;
    map.set(row.id,merged);
  }
  return [...map.values()];
}
export const collectionReasons={running:'正在读取',end_observed:'已读到本次可访问末页',count_observed:'本轮读取数与原帖显示一致',empty_observed:'原帖显示暂无评论',comments_unconfirmed:'评论区尚未返回可核实的评论',identity_unconfirmed:'部分评论暂无法确认编号或回复关系',panel_unavailable:'尚未打开原帖评论区，可在内置浏览器查看后重试',stalled:'页面暂未加载更多',limit:'已达到本次读取数量',round_limit:'已达到本轮翻页次数，尚未确认末页',time_limit:'已达到本次读取时限',cancelled:'已停止，已读内容已保存',blocked:'需要处理登录或验证',page_changed:'本次原帖校验未完成，已读内容已保存',failed:'读取中断，已读内容已保存',target_found:'已定位原评论'};

export function expectsCommentRows(snapshot,hadComments){
  const total=snapshot.coverage?.displayed_total;
  // A current explicit zero can supersede the old count, without removing saved rows.
  return total>0||total!==0&&hadComments;
}

// Every round is serial. Keep earlier rows even when the site virtualizes its DOM.
export async function collectComments({browser,profile,postId,config,limit=500,signal,checkAccess,existing=[],reportedComments,priorObserved=[],onProgress=async()=>{},targetId,deadline=Infinity}){
  ensure(limit===Infinity||Number.isInteger(limit)&&limit>=1&&limit<=config.maxCollectedComments,'invalid_limit',`读取数量应为 1–${config.maxCollectedComments}。`);
  const started=Date.now();let rows=existing,idleRounds=0,unchangedRounds=0,snapshot,scrolled,reason='running',rounds=0;const observed=new Set(priorObserved);
  const untilEnd=limit===Infinity;
  const taskDeadline=Math.min(deadline,started+(untilEnd?(config.taskTimeoutMs??config.collectionTimeoutMs):config.collectionTimeoutMs));
  let progressDeadline=started+config.collectionTimeoutMs,lastProgressRound=0;
  const outOfTime=()=>Date.now()>=Math.min(taskDeadline,progressDeadline);
  const stored=new Map(existing.map(c=>[c.id,c]));
  const hadComments=stored.size>0||reportedComments>0;
  const identities=new CommentObservations(stored,postId);
  const douyin=profile.platform==='douyin',attemptedReplies=new Set();
  const confirmCount=douyin&&untilEnd&&!targetId,nativeRows=new Set();
  let furthest=0,terminal,verifiedTotal,countDocument,uncertainIdentity=false,ordering={requested:'latest',applied:false,label:'平台默认顺序；列表按已读取时间排序'};
  const publish=async()=>onProgress({comments:rows,observedIds:[...observed],snapshot,coverage:{loaded:rows.length,roots:rows.filter(c=>!c.parent_id&&!c.thread_id).length,replies:rows.filter(c=>c.parent_id||c.thread_id).length,rounds,reason,message:collectionReasons[reason],ordering,all_comments_verified:false,...(verifiedTotal!==undefined?{verified_displayed_total:verifiedTotal}:{}),elapsedMs:Date.now()-started}});
  const read=()=>browser.read(profile,{commentPostId:postId});
  for(let i=0;;i++){
    if(signal?.aborted){reason='cancelled';break;}if(outOfTime()){reason='time_limit';break;}
    checkAccess?.();
    snapshot=scrolled??(i===0?await browser.comments(profile,true,{postId,signal,checkAccess,hadComments}):await read());
    scrolled=undefined;
    rounds=i+1;
    if(snapshot.gate){reason='blocked';break;}
    if(snapshotPostIdentity(profile.platform,snapshot)!==postId){reason='page_changed';break;}
    if(snapshot.commentPanel?.ambiguous){reason='panel_unavailable';break;}
    if(snapshot.commentPanel?.replyExpansion)attemptedReplies.add(snapshot.commentPanel.replyExpansion);
    if(i===0&&(!snapshot.commentPanel||snapshot.commentPanel.visible)){
      checkAccess?.();
      ordering=await browser.preferLatest(profile,snapshot.url,snapshot.commentDocumentTime);
      if(ordering.changed){reason='page_changed';break;}
      if(ordering.applied||ordering.requestedClick){
        snapshot=await read();
        if(snapshot.gate){reason='blocked';break;}
        if(snapshotPostIdentity(profile.platform,snapshot)!==postId){reason='page_changed';break;}
      }
    }
    if(confirmCount&&countDocument!==snapshot.commentDocumentTime){
      nativeRows.clear();countDocument=snapshot.commentDocumentTime;
    }
    const previous=observed.size,incoming=[];
    const resolved=identities.resolve(snapshot.comments||[]);
    uncertainIdentity||=resolved.uncertain;
    for(const row of resolved.rows){
      const old=stored.get(row.id);
      if(old?.postId&&old.postId!==postId)continue;
      if(targetId||observed.size<limit)observed.add(row.id);
      else if(!observed.has(row.id)&&!old)continue;
      if(confirmCount&&row.native_id)nativeRows.add(row.native_id);
      incoming.push(row);identities.remember(row);
    }
    rows=mergeComments(rows,incoming,{postId,profileId:profile.id,capturedAt:snapshot.capturedAt});
    if(targetId&&incoming.some(c=>c.id===targetId||c.native_id===targetId)){reason='target_found';break;}
    if(observed.size>=limit&&!targetId){reason='limit';break;}
    const madeProgress=observed.size>previous;
    unchangedRounds=madeProgress?0:unchangedRounds+1;
    // Only distinct verified comments renew an end-to-end read. Duplicates,
    // scrolling and loading indicators never extend the task deadline.
    if(untilEnd&&madeProgress){progressDeadline=Date.now()+config.collectionTimeoutMs;lastProgressRound=rounds;}
    const stalledAfter=Math.max(2,config.collectionStallRounds);
    let controls;
    try{
      checkAccess?.();
      const action=douyin||unchangedRounds<stalledAfter?'expand':'inspect';
      controls=await browser.collectionControls(profile,action,snapshot.url,snapshot.commentDocumentTime,undefined,douyin?[...attemptedReplies]:undefined);
      if(controls.replyExpansion)attemptedReplies.add(controls.replyExpansion);
    }
    catch(error){
      if(incoming.length){reason=signal?.aborted?'cancelled':'failed';await publish();}
      throw error;
    }
    if(controls.changed){reason='page_changed';break;}
    if(controls.ambiguous){reason='panel_unavailable';break;}
    // Give loading and expanded replies time to arrive, then scroll past a stuck control.
    const advance=observed.size>0&&unchangedRounds>=2&&controls.canScrollForward&&!controls.expanded;
    const loading=!advance&&unchangedRounds<stalledAfter*3&&
      (controls.loading||controls.expanded&&(controls.replyExpansion||unchangedRounds<stalledAfter));
    const movement=snapshot.browse?.observations?.at(-1);
    const moved=movement?.visible&&movement.after>movement.before+1&&movement.after>furthest+1;
    if(moved)furthest=movement.after;
    idleRounds=!madeProgress&&!loading&&!(moved&&controls.canScrollForward)?idleRounds+1:0;
    const emptyUnconfirmed=controls.empty&&expectsCommentRows(snapshot,hadComments);
    let candidate;
    const displayed=snapshot.coverage?.displayed_total;
    if(!loading&&!controls.loading&&controls.visible!==false&&!controls.pendingReplies&&!controls.canScrollForward){
      if(!observed.size&&!uncertainIdentity&&controls.empty&&!emptyUnconfirmed)candidate='empty_observed';
      if(controls.end&&(observed.size||uncertainIdentity))candidate=uncertainIdentity?'identity_unconfirmed':'end_observed';
      // Some works omit an end marker. Require the original's exact displayed
      // count and freshly verified native IDs, with the visible pane at rest.
      if(!candidate&&confirmCount&&Number.isFinite(countDocument)&&!uncertainIdentity&&controls.visible&&snapshot.coverage?.displayed_total_exact&&
        Number.isSafeInteger(displayed)&&displayed>0&&nativeRows.size===displayed&&observed.size===displayed)candidate='count_observed';
    }
    if(candidate&&terminal?.reason===candidate&&terminal.url===snapshot.url&&terminal.documentTime===snapshot.commentDocumentTime&&terminal.count===observed.size){
      reason=candidate;if(candidate==='count_observed')verifiedTotal=displayed;break;
    }
    terminal=candidate?{reason:candidate,url:snapshot.url,documentTime:snapshot.commentDocumentTime,count:observed.size}:null;
    if(!candidate&&idleRounds>=config.collectionStallRounds){
      reason=uncertainIdentity?'identity_unconfirmed':observed.size?'stalled':controls.visible===false?'panel_unavailable':'comments_unconfirmed';break;
    }
    if(rounds-lastProgressRound>=config.collectionMaxRounds)break;
    await publish();
    if(signal?.aborted){reason='cancelled';break;}
    if(outOfTime()){reason='time_limit';break;}
    checkAccess?.();
    if(loading||candidate||emptyUnconfirmed)await browser.collectionPause?.();
    else{
      const window=snapshot.commentWindow;
      const ack=controls.canScrollForward&&!controls.loading&&Number.isFinite(snapshot.commentDocumentTime)&&
       incoming.length>1&&incoming.length===window?.count?{start:window.start,documentTime:snapshot.commentDocumentTime,ids:incoming.map(platformCommentId)}:undefined;
      scrolled=await browser.scroll(profile,1,undefined,{commentURL:snapshot.url,expectedDocumentTime:snapshot.commentDocumentTime,ack});
    }
  }
  if(reason==='running')reason='round_limit';await publish();return {comments:rows,observedIds:[...observed],snapshot,reason,ordering,rounds};
}

export function csvCell(value){const text=String(value??'');return '"'+(/^[\s]*[=+@-]/u.test(text)?"'"+text:text).replaceAll('"','""')+'"';}
