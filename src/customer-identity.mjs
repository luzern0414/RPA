import {allowedURL, digest, id as newId} from './policy.mjs';
import {cleanPublicAccount} from './customer-accounts.mjs';

const homes = {xhs: 'https://www.xiaohongshu.com/user/profile/', douyin: 'https://www.douyin.com/user/'};
const absent = /^(?:0+|unknown|undefined|null|none|nil|nan|false|true|anonymous|deleted|guest|self|me|user|profile|index|home|(?:unknown|anonymous|deleted)[-_]user|(?:user|author|red)[-_]id|uid|sec_uid|not[-_]available)$/iu;
const ephemeralIds = new WeakMap();

function scalar(value) {
  if (typeof value === 'string') return value.trim();
  return Number.isSafeInteger(value) && value > 0 ? String(value) : '';
}

function platformOf(postId) {
  return typeof postId === 'string' ? /^(xhs|douyin):/u.exec(postId)?.[1] : undefined;
}

function identifier(value, platform) {
  const text = scalar(value);
  if (!/^[A-Za-z\d][A-Za-z\d_-]{0,191}$/u.test(text) || absent.test(text) || /^(?:comment|dom|rpa)[-_:]/iu.test(text)) return null;
  return platform === 'xhs' && /^[a-f\d]{24}$/iu.test(text) ? text.toLowerCase() : text;
}

function publicNumber(value) {
  return cleanPublicAccount(value);
}

function fromProfile(link, platform) {
  if (typeof link !== 'string' || link.length > 4096 || /[\s\\]/u.test(link) || !/^(?:\/|https:\/\/)/iu.test(link)) return null;
  try {
    const url = allowedURL(new URL(link, homes[platform]).href, platform);
    const host = new URL(homes[platform]).hostname;
    if (url.hostname !== host && url.hostname !== host.slice(4)) return null;
    const path = platform === 'xhs' ? /^\/user\/profile\/([^/]+)\/?$/u : /^\/user\/([^/]+)\/?$/u;
    return identifier(path.exec(url.pathname)?.[1], platform);
  } catch {
    return null;
  }
}

function nickname(record) {
  const name = typeof record?.author === 'string' ? record.author.trim() : '';
  return /^(?:未显示昵称|未知用户|匿名用户|匿名|用户已注销)$/u.test(name) ? '' : name;
}

function evidence(platform, records, commentIds) {
  const references = new Set(commentIds.map(value => scalar(value).replace(/^comment-/u, '')).map(value => identifier(value, platform)).filter(Boolean));
  const authors = new Set();
  let conflict = !Object.hasOwn(homes, platform);
  const observations = records.filter(Boolean).map(record => {
    const name = nickname(record);
    const ids = new Set([record.authorId, record.author_id, platform === 'xhs' && record.xhsUserId]
      .map(value => identifier(value, platform)).filter(Boolean));
    for (const link of [record.author_url, record.authorURL]) {
      if (link == null || (typeof link === 'string' && !link.trim())) continue;
      const id = fromProfile(typeof link === 'string' ? link.trim() : link, platform);
      if (id) ids.add(id); else conflict = true;
    }
    for (const id of ids) {
      if (references.has(id)) conflict = true;
      authors.add(id);
    }
    if (record.author_identity_conflict || (record.platform && record.platform !== platform) || (platformOf(record.postId) && platformOf(record.postId) !== platform)) conflict = true;
    return {record, name, identified: ids.size > 0};
  });
  if (conflict || authors.size > 1) return {conflict:true, authorId:null, authorURL:null, number:null, numberConflict:false, name:''};

  const authorId = [...authors][0] ?? null;
  const identifiedNames = new Set(observations.filter(item => item.identified && item.name).map(item => item.name));
  // An unverified nickname change on a sparse reread cannot attach another person's public number to a known author.
  const compatible = observations.filter(item => item.identified || !item.name || !identifiedNames.size || identifiedNames.has(item.name));
  const numbers = new Set();
  if (platform === 'xhs' || platform === 'douyin') {
    for (const {record} of compatible) {
      for (const value of platform==='xhs'?[record.xhsNumber, record.red_id, record.redId, record.xhs_number]:[record.douyinNumber,record.douyin_number]) {
        const number = publicNumber(value);
        if (number && number!==authorId) numbers.add(number);
      }
    }
  }
  const numberConflict = numbers.size > 1 || compatible.some(item => platform==='xhs'?item.record.red_id_conflict:item.record.douyin_number_conflict);
  return {conflict:false, authorId, authorURL:authorId ? homes[platform] + authorId : null,
    number:numberConflict ? null : [...numbers][0] ?? null, numberConflict, name:compatible.findLast(item => item.name)?.name || ''};
}

function isolatedId(lead) {
  if (scalar(lead?.id)) return 'lead:' + scalar(lead.id);
  if (lead?.postId && lead?.commentId) return 'lead:' + digest([lead.postId, lead.commentId]);
  // Legacy rows with no persisted identifiers can only stay stable for this object lifetime.
  if (lead && typeof lead === 'object') {
    if (!ephemeralIds.has(lead)) ephemeralIds.set(lead, newId());
    return 'lead:' + ephemeralIds.get(lead);
  }
  return 'lead:' + newId();
}

export function resolveCustomerIdentity(lead, comment) {
  const declared = lead?.platform ?? platformOf(lead?.postId) ?? comment?.platform ?? platformOf(comment?.postId);
  const platform = Object.hasOwn(homes, declared) ? declared : null;
  const mismatch = (lead?.commentId && comment?.id && String(lead.commentId) !== String(comment.id)) ||
    (lead?.postId && comment?.postId && lead.postId !== comment.postId);
  const facts = evidence(platform, [lead, comment], [lead?.commentId, comment?.id, comment?.native_id, comment?.rawCommentId]);
  const authorId = mismatch ? null : facts.authorId;
  return {id:authorId ? `${platform}:${authorId}` : isolatedId(lead), platform, authorId,
    xhsUserId:platform === 'xhs' ? authorId : null, xhsNumber:platform==='xhs'&&!mismatch ? facts.number : null, authorURL:mismatch ? null : facts.authorURL,
    ...(platform==='douyin'?{douyinNumber:mismatch?null:facts.number}:{})};
}

export function commentAuthorFields(platform, previous, current) {
  const records = [previous, current].filter(Boolean);
  const facts = evidence(platform, records, records.flatMap(record => [record.id, record.native_id, record.rawCommentId]));
  return {author:facts.name || (facts.conflict && nickname(current)) || '未显示昵称', author_id:facts.authorId, author_url:facts.authorURL, red_id:platform==='xhs'?facts.number:null,
    ...(platform==='douyin'?{douyin_number:facts.number}:{}),
    ...(facts.conflict ? {author_identity_conflict:true} : {}), ...(facts.numberConflict ? {[platform==='xhs'?'red_id_conflict':'douyin_number_conflict']:true} : {})};
}
