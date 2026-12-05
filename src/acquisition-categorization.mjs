import {categoryInput, categoryOptions, classifyCategoryBatch} from './acquisition-categories.mjs';
import {commentTypes,recognizeCommentType,storedCommentType} from './acquisition-comment-types.mjs';
import {digest} from './policy.mjs';
import {publicPostId} from './post-identity.mjs';

const pendingLabel = '待分类';
const allowed = Object.fromEntries(Object.entries(categoryOptions).map(([kind, names]) => [kind, new Set(names)]));
const formatErrors = new Set(['ai_empty','ai_truncated','ai_response_invalid','ai_format']);
const kinds = ['posts','leads'];
const retryMinutes = [1,5];
const transientHttp = new Set([408,502,503,504]);

function categoryEntry(kind, record, context, eligible = true) {
  const input = categoryInput(kind, record, context);
  const assessment = record.categoryAssessment;
  const usable = eligible && Boolean(input.source.trim());
  const valid = usable && assessment?.fingerprint === input.fingerprint && allowed[kind].has(assessment.label)
    && typeof assessment.evidence === 'string' && assessment.evidence.trim() && input.source.includes(assessment.evidence);
  return {record, input, usable, label:valid ? assessment.label : pendingLabel};
}

function indexRecords(data) {
  const posts = new Map();
  for (const post of data.posts || []) {
    const entry = categoryEntry('posts', post);
    entry.comments = new Map((post.comments || []).map(c => [c.id, c]));
    entry.leads = new Map();
    posts.set(post.id, entry);
  }
  const leads = new Map();
  for (const lead of data.leads || []) {
    const post = posts.get(lead.postId);
    const comment = post?.comments.get(lead.commentId);
    const parent = post?.comments.get(comment?.parent_id || comment?.thread_id);
    const entry = categoryEntry('leads', lead, {post:post?.record, parent}, !comment || comment.text === lead.comment);
    leads.set(lead.id, entry);
    if (comment && lead.comment === comment.text) post.leads.set(comment.id, entry);
  }
  return {posts, leads};
}

function commentSource(cache, comment) {
  const {id,text} = comment;
  const existing = cache.get(comment);
  if (existing && existing.id === id && existing.text === text) return existing;
  const source = {id,text};
  cache.set(comment,source);
  return source;
}

function sourceFingerprint(source) {
  return source.fingerprint ??= digest([source.id,source.text]);
}

function localCommentLabel(source, verdict) {
  if (source.label === undefined || source.verdict !== verdict) {
    source.verdict = verdict;
    source.label = recognizeCommentType(source.text,{intent:verdict})?.label || '待分析';
  }
  return source.label;
}

function projectComments(entry, sources) {
  const judgments = new Map();
  for (const row of entry.record.analysisResults || []) {
    const comment = entry.comments.get(row.commentId);
    if (!comment || row.fingerprint !== sourceFingerprint(commentSource(sources,comment))) continue;
    const conflict = judgments.has(comment.id) && judgments.get(comment.id) !== row.intent;
    judgments.set(comment.id, conflict ? '待分析' : row.intent);
  }
  return (entry.record.comments || []).map(comment => {
    const verdict = judgments.get(comment.id);
    if (verdict === '同行推广') return {...comment,commentCategory:verdict};
    const source=commentSource(sources,comment);
    const stored=comment.typeAssessment?storedCommentType(comment,sourceFingerprint(source)):null;
    const lead=entry.leads.get(comment.id)?.label;
    const label=(stored!=='其他评论'?stored:null)||(lead&&lead!==pendingLabel?lead:null)||stored||localCommentLabel(source,verdict);
    return {...comment, commentCategory:label};
  });
}

function displayTitle(post) {
  const {title}=post;
  if(typeof title!=='string'||post.platform!=='douyin'||post.titleSource!=='搜索卡片'||!publicPostId('douyin',post.url))return title;
  const prefix=/^\d{1,2}:(?:[0-5]\d:)?[0-5]\d[^\S\r\n]*\r?\n\d+(?:\.\d+)?[万亿wW]?[^\S\r\n]*\r?\n/u;
  if(!prefix.test(title))return title;
  const body=title.replace(prefix,'').trimStart();
  return /[\p{L}]/u.test(body)?body:title;
}

function pendingGroups(entries) {
  const groups = new Map();
  for (const {record, input, label, usable} of entries.values()) {
    if (label !== pendingLabel || !usable) continue;
    let group = groups.get(input.fingerprint);
    if (!group) {
      group = {input, ids:[]};
      groups.set(input.fingerprint, group);
    }
    group.ids.push(record.id);
  }
  return [...groups.values()];
}

export class AcquisitionCategorization {
  constructor(service) {
    this.service = service;
    // Only retain derived evidence while its original comment is in use.
    this.commentSources = new WeakMap();
    this.status = 'idle';
    this.message = '';
    this.enabled = false;
    this.stopped = false;
    this.rescheduled = false;
    this.active = null;
    this.retryCount = 0;
  }

  get data() { return this.service.store.data.acquisition || {}; }

  summary(index = indexRecords(this.data)) {
    const remaining = entries => [...entries.values()].filter(entry => entry.label === pendingLabel).length;
    return {status:this.status, message:this.message, pendingPosts:remaining(index.posts), pendingLeads:remaining(index.leads)};
  }

  view() {
    const index = indexRecords(this.data);
    return {...this.data, categoryOptions:{...categoryOptions,comments:commentTypes}, categorization:this.summary(index),
      posts:[...index.posts.values()].map(entry => ({...entry.record,title:displayTitle(entry.record),contentCategory:entry.label,comments:projectComments(entry,this.commentSources)})),
      leads:[...index.leads.values()].map(entry => ({...entry.record,customerCategory:entry.label}))};
  }

  start() {
    this.enabled = true;
    this.stopped = false;
  }

  schedule() {
    if (!this.enabled || this.stopped) return;
    if (this.active) {
      this.rescheduled = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.run(); }, 300);
    this.timer.unref();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.controller?.abort();
    await this.active;
  }

  setStatus(status, message) {
    this.status = status;
    this.message = message;
    this.service.changed();
  }

  run(taskSignal) {
    if (this.active) return this.active;
    if (this.stopped) return Promise.resolve(this.summary());
    clearTimeout(this.timer);
    this.controller = new AbortController();
    const signal = taskSignal ? AbortSignal.any([taskSignal,this.controller.signal]) : this.controller.signal;
    this.active = Promise.resolve().then(() => this.runPending(signal)).then(result => {
      this.retryCount = 0;
      return result;
    }).catch(error => {
      const transient = transientHttp.has(error.httpStatus) || ['ai_timeout','ai_network'].includes(error.code);
      if (signal.aborted) this.setStatus('partial','分类已停止，已归类的记录已保存。');
      else if (this.enabled && transient && this.retryCount < retryMinutes.length) {
        const minutes = retryMinutes[this.retryCount++];
        this.timer = setTimeout(() => { void this.run(); }, minutes * 60000);
        this.timer.unref();
        this.setStatus('partial',`模型服务暂时未响应，已保存归类进度，约 ${minutes} 分钟后重试。`);
      } else {
        this.setStatus('failed',error.message || '分类未完成，可重新尝试。');
      }
      return this.summary();
    }).finally(() => {
      this.active = null;
      this.controller = null;
      if (this.rescheduled) {
        this.rescheduled = false;
        this.schedule();
      }
    });
    return this.active;
  }

  async runPending(signal) {
    const index = indexRecords(this.data);
    const progress = this.summary(index);
    if (!progress.pendingPosts && !progress.pendingLeads) {
      this.setStatus('completed','帖子和意向客户均已归类。');
      return this.summary(index);
    }
    const ai = this.service.ai;
    if (!ai.status().configured) {
      this.setStatus('unavailable','配置模型后可继续分类。');
      return this.summary(index);
    }
    this.setStatus('running','正在按原文归类帖子和意向客户。');
    for (const kind of kinds) {
      const groups = pendingGroups(index[kind]);
      for (let offset = 0; offset < groups.length; offset += 8) {
        const missing = await this.classifyGroups(ai,kind,groups.slice(offset,offset+8),signal);
        for (let start = 0; start < missing.length; start += 2) {
          await this.classifyGroups(ai,kind,missing.slice(start,start+2),signal);
        }
      }
    }
    const result = this.summary();
    const remaining = result.pendingPosts + result.pendingLeads;
    this.setStatus(remaining ? 'partial' : 'completed', remaining
      ? '部分记录的分类尚未核实，可补全原文后继续分类。' : '帖子和意向客户均已归类。');
    return {...result, status:this.status, message:this.message};
  }

  async classifyGroups(ai, kind, groups, signal) {
    signal.throwIfAborted();
    let answers;
    try {
      answers = await classifyCategoryBatch(ai, kind, groups.map(group => group.input), signal);
    } catch (error) {
      if (!signal.aborted && formatErrors.has(error.code)) return groups;
      throw error;
    }
    signal.throwIfAborted();
    // Comments can be edited or leads retired during an in-flight model request.
    const current = indexRecords(this.data)[kind];
    const updates = [], missing = [];
    const at = new Date().toISOString();
    for (const [i, group] of groups.entries()) {
      const answer = answers[i];
      if (!answer) {
        missing.push(group);
        continue;
      }
      for (const id of group.ids) {
        const entry = current.get(id);
        if (!entry?.usable || entry.label !== pendingLabel || entry.input.fingerprint !== group.input.fingerprint) continue;
        const next = {...answer, fingerprint:group.input.fingerprint, at};
        updates.push({record:entry.record, previous:entry.record.categoryAssessment, next});
        entry.record.categoryAssessment = next;
      }
    }
    if (updates.length) {
      try {
        await this.service.store.save();
      } catch (error) {
        for (const {record, previous, next} of updates) {
          if (record.categoryAssessment !== next) continue;
          if (previous) record.categoryAssessment = previous;
          else delete record.categoryAssessment;
        }
        throw error;
      }
      this.service.changed();
    }
    return missing;
  }
}
