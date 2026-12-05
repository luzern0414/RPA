import {allowedURL, commentFingerprint, digest, ensure, id} from './policy.mjs';
import {postIdentity} from './collection.mjs';
import {resolveCustomerIdentity} from './customer-identity.mjs';

export const manualStatuses = ['待跟进','已联系','暂不跟进'];
const deliveryStates = new Set(['sending','unknown','confirmed']);
const sourceKey = (postId,commentId) => JSON.stringify([postId,commentId]);
const anchor = lead => digest([lead.platform,lead.postId,lead.commentId,lead.comment]);

function eventTime(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function ledgerPost(platform,url) {
  try {return postIdentity(platform,allowedURL(url,platform).href);} catch {return null;}
}

function legacyStatus(lead) {
  if (!lead.status || lead.status === '待跟进') return null;
  const verified = lead.status === '已回复' && lead.replyStatus === 'confirmed';
  return {id:'legacy:'+lead.id+':'+lead.status, leadId:lead.id, type:'legacy', at:null,
    status:manualStatuses.includes(lead.status) || verified ? lead.status : null,
    text:verified || manualStatuses.includes(lead.status) ? '历史跟进状态' : '历史标记为'+lead.status+'，缺少可核实的发送记录'};
}

function draftEvent(draft,record,pending=false) {
  const confirmed = !pending && draft.status === 'confirmed';
  return {id:'reply:'+draft.id, leadId:record.lead.id, type:'reply', at:eventTime(draft.sentAt) || eventTime(draft.verifiedAt),
    sourceCampaignIds:record.lead.campaignIds || [], ...(record.retired ? {retiredSource:true} : {}),
    status:confirmed ? '已回复' : null, deliveryStatus:pending ? 'unknown' : draft.status,
    text:pending ? '历史回复对象待核对'+(draft.text ? '：'+draft.text : '') :
      confirmed ? draft.text || '已核实回复' : '回复待回查'+(draft.text ? '：'+draft.text : '')};
}

function publicEvent({id,at,type,status,text,leadId,score}) {
  return {id,at:at || null,type,status:status || null,text:text || '',...(leadId ? {leadId} : {}),
    ...(score===null||Number.isInteger(score)&&score>=0&&score<=100 ? {score} : {})};
}

// orderedLeads follows original comment time. Building groups in that order also puts
// recently active customers first, including a deterministic order for missing times.
export function customerTable(orderedLeads,posts,drafts=[],journal=[]) {
  const comments = new Map();
  for (const post of posts) {
    for (const comment of post.comments || []) {
      const key = sourceKey(post.id,comment.id);
      comments.set(key,comments.has(key) ? null : comment);
    }
  }
  const customers = new Map(), byLead = new Map(), bySource = new Map(), records = [];
  const index = record => {
    records.push(record);
    const key = sourceKey(record.lead.postId,record.lead.commentId);
    if (!bySource.has(key)) bySource.set(key,[]);
    bySource.get(key).push(record);
  };
  for (const lead of orderedLeads) {
    const key = sourceKey(lead.postId,lead.commentId);
    const source = comments.get(key);
    const original = source && source.text === lead.comment && (!source.postId || source.postId === lead.postId) ? source : null;
    const identity = resolveCustomerIdentity(lead,original);
    const group = customers.get(identity.id) || {customer:{...identity,author:'',leadIds:[],campaignIds:[],followups:[],
      status:'待跟进',hasConfirmedReply:false,hasUnconfirmedReply:false},numbers:new Set(), campaigns:new Set(), numberConflict:false};
    customers.set(identity.id,group);
    const c = group.customer;
    if (!c.author) {
      const name = [lead.author,original?.author].find(n=>typeof n === 'string' && n.trim() && !/^(未显示昵称|匿名用户|未知用户|用户已注销)$/.test(n.trim()));
      if (name) c.author = name.trim();
    }
    if(identity.authorId&&original?.author_id===identity.authorId){
      c.ipLocation ||= original.ipLocation || '';
    }
    if (identity.xhsNumber || identity.douyinNumber) group.numbers.add(identity.xhsNumber || identity.douyinNumber);
    group.numberConflict ||= Boolean(lead.red_id_conflict || original?.red_id_conflict || lead.douyin_number_conflict || original?.douyin_number_conflict);
    for (const campaignId of lead.campaignIds || []) group.campaigns.add(campaignId);
    c.leadIds.push(lead.id);
    const record = {lead,original,identity,customer:c,retired:false};
    byLead.set(lead.id,record);
    index(record);
  }
  // Retiring a need does not undo a delivery to the same trustworthy platform user.
  // These records contribute history and reply guards, never active customer rows.
  for (const post of posts) {
    for (const lead of post.previousLeads || []) {
      const identity = resolveCustomerIdentity(lead);
      const c = identity.authorId && customers.get(identity.id)?.customer;
      if (!c) continue;
      const source = comments.get(sourceKey(lead.postId,lead.commentId));
      const original = source && source.text === lead.comment && resolveCustomerIdentity(lead,source).id === identity.id ? source : null;
      index({lead,original,identity,customer:c,retired:true});
    }
  }
  // Generic reply attempts from earlier versions have no lead ID. Require the same
  // platform post, exact comment and immutable identity or original fingerprint.
  // Ambiguous legacy attribution still guards that exact source from another send.
  const represented = new Set();
  for (const draft of drafts) {
    if (!draft?.id || !deliveryStates.has(draft.status)) continue;
    const postId = ledgerPost('xhs',draft.url) || ledgerPost('douyin',draft.url);
    const candidates = (postId && bySource.get(sourceKey(postId,draft.commentId)) || [])
      .filter(record=>!draft.leadId || draft.leadId === record.lead.id);
    const exact = candidates.filter(({lead,original,identity,retired})=>{
      if (lead.author_identity_conflict || original?.author_identity_conflict) return false;
      if (draft.targetAuthorId) return draft.targetPlatform === identity.platform &&
        draft.targetAuthorId === identity.authorId && draft.targetCommentText === lead.comment;
      const source = original || (retired ? {id:lead.commentId,author:lead.author,author_id:lead.authorId,text:lead.comment,parent_id:lead.parent_id} : null);
      return draft.targetFingerprint ? source && draft.targetFingerprint === commentFingerprint(source) :
        draft.leadId === lead.id && lead.draftId === draft.id;
    });
    const record = exact.length === 1 ? exact[0] : null;
    const attributable = /^[a-f\d]{64}$/iu.test(draft.targetFingerprint || '') || draft.targetAuthorId || draft.leadId;
    const eligible = record ? [record] : attributable ? candidates : [];
    for (const target of eligible) {
      const {customer} = target;
      if (customer.followups.some(e=>e.id === 'reply:'+draft.id)) continue;
      const historical = !record ? eligible.filter(r=>r.customer === customer && r.retired) : [];
      const event = draftEvent(draft,historical[0] || target,!record);
      if (historical.length) event.sourceCampaignIds = [...new Set(historical.flatMap(r=>r.lead.campaignIds || []))];
      customer.followups.push(event);
      customer.hasConfirmedReply ||= Boolean(record && draft.status === 'confirmed');
      customer.hasUnconfirmedReply ||= !record || draft.status !== 'confirmed';
      represented.add(target);
    }
  }
  for (const entry of journal) {
    let c = customers.get(entry.customerId)?.customer;
    let event = publicEvent(entry);
    const target = byLead.get(entry.anchorLeadId);
    const anchored = target && entry.anchorFingerprint === anchor(target.lead);
    if (entry.customerId?.startsWith('lead:')) {
      c = anchored ? target.customer : null;
    } else if (!c && anchored && !target.customer.authorId) {
      // Keep the exact source's old evidence visible without applying a different
      // person's status or moving their other source records to an isolated row.
      c = target.customer;
      event = {...event,leadId:target.lead.id,status:null,historicalStatus:event.status,
        identityChanged:true,previousCustomerId:entry.customerId};
    }
    if (c) c.followups.push(event);
  }
  for (const record of records) {
    const {lead,original,customer:c} = record;
    const oldIdentity = c.followups.find(e=>e.identityChanged && e.leadId === lead.id);
    const changedIdentity = Boolean(oldIdentity || lead.author_identity_conflict || original?.author_identity_conflict);
    let legacy = legacyStatus(lead);
    if (legacy && changedIdentity) legacy = {...legacy,status:null,historicalStatus:legacy.status,
      identityChanged:true,previousCustomerId:oldIdentity?.previousCustomerId || '未核实'};
    if (!represented.has(record) && deliveryStates.has(lead.replyStatus)) {
      c.hasConfirmedReply ||= !changedIdentity && lead.replyStatus === 'confirmed';
      c.hasUnconfirmedReply ||= changedIdentity || lead.replyStatus !== 'confirmed';
    }
    const recorded = c.followups.some(e=>(legacy?.identityChanged ? e.identityChanged && e.historicalStatus === legacy.historicalStatus : e.status === lead.status) &&
      (e.leadId === lead.id || !e.leadId));
    if (legacy && !recorded) c.followups.push({...legacy,...(record.retired ? {retiredSource:true,sourceCampaignIds:lead.campaignIds || []} : {})});
  }
  return [...customers.values()].map(({customer:c,numbers,campaigns,numberConflict})=>{
    c.campaignIds = [...campaigns];
    const number=!numberConflict && numbers.size===1?[...numbers][0]:null;
    c.xhsNumber = c.platform==='xhs'?number:null;
    c.douyinNumber = c.platform==='douyin'?number:null;
    c.followups.sort((a,b)=>(b.at || '').localeCompare(a.at || ''));
    c.status = c.followups.find(event=>event.status)?.status || '待跟进';
    c.intentScore = c.followups.find(event=>!event.identityChanged&&Object.hasOwn(event,'score'))?.score ?? null;
    return c;
  });
}

export async function saveCustomerFollowup(acquisition,args,legacyLead=null) {
  const {customerId,requestId,status,score:requestedScore,clearScore} = args;
  const score = clearScore ? null : requestedScore;
  const text = (args.text || '').trim();
  ensure(typeof requestId === 'string' && /^[\w.:-]{1,128}$/u.test(requestId),'invalid_request_id','跟进请求编号无效。');
  ensure(status === undefined || manualStatuses.includes(status),'invalid_status','请选择待跟进、已联系或暂不跟进。');
  ensure(text.length <= 1000,'note_too_long','跟进备注最多 1000 字。');
  ensure(clearScore!==true||requestedScore===undefined,'invalid_intent_score','清除评分时请勿同时填写新评分。');
  ensure(score==null||Number.isInteger(score)&&score>=0&&score<=100,'invalid_intent_score','意向评分须为 0–100 的整数。');
  ensure(text || status || score!==undefined,'empty_followup','请填写跟进备注、状态或意向评分。');
  const data = acquisition.data, before = data.customerFollowups, journal = before || [];
  const signature = digest(score===undefined?[customerId,status || null,text]:[customerId,status || null,text,score]);
  const previous = journal.find(e=>e.requestId === requestId);
  if (previous) {
    ensure(previous.signature === signature,'followup_conflict','相同的请求编号已用于其他跟进记录。');
    return publicEvent(previous);
  }
  const customer = acquisition.publicState().customers.find(c=>c.id === customerId);
  ensure(customer,'customer_missing','找不到这位客户，请刷新客户表。');
  const lead = legacyLead || acquisition.lead(customer.leadIds[0]);
  const priorStatus = legacyLead?.status;
  const entry = {id:id(),customerId,anchorLeadId:lead.id,anchorFingerprint:anchor(lead),requestId,signature,
    type:text ? 'note' : score!==undefined ? 'score' : 'status',at:new Date().toISOString(),status:status || null,text,
    ...(score!==undefined ? {score} : {}),...(legacyLead ? {leadId:lead.id} : {})};
  // A legacy lead_update overwrites a raw status. Keep its undated provenance first.
  const historical = legacyLead && customer.followups.find(e=>e.type === 'legacy' && e.leadId === lead.id && e.status === priorStatus);
  const snapshot = historical && !journal.some(e=>e.id === historical.id)
    ? [{...historical,customerId,anchorLeadId:lead.id,anchorFingerprint:anchor(lead)}] : [];
  if (legacyLead) legacyLead.status = status;
  data.customerFollowups = [entry,...snapshot,...journal];
  try {await acquisition.save();}
  catch (error) {
    if (data.customerFollowups[0]===entry) {
      if (before) data.customerFollowups = before; else delete data.customerFollowups;
    } else {
      const added=new Set([entry,...snapshot]);
      data.customerFollowups=data.customerFollowups.filter(event=>!added.has(event));
    }
    if (legacyLead) legacyLead.status = priorStatus;
    throw error;
  }
  return publicEvent(entry);
}
