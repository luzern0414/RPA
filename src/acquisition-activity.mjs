// Keep only a reading window on the job. Batch history owns the complete set of post and comment IDs.
export const activityWindow = 160;
const text = value => String(value ?? '').replace(/\s+/gu, ' ').trim();

export function recordActivity(progress, type, {platform, post, subject, detail, method, rounds, seconds, notice, brief} = {}, replaceSeq) {
  if (!progress) return;
  const rows = progress.activity ??= [];
  const index = replaceSeq ? rows.findIndex(row => row.seq === replaceSeq) : -1;
  const prior = rows[index];
  const entry = {type, subject:text(subject || post?.title || post?.id), detail:text(detail)};
  if(brief!=null)entry.brief=text(brief);
  if(method)Object.assign(entry,{method,rounds,seconds,...(notice?{notice}:{})});
  if (platform || post?.platform) entry.platform = platform || post.platform;
  if (post?.id) entry.postId = text(post.id);
  if (prior) {
    if (prior.detail !== entry.detail || prior.subject !== entry.subject) rows[index] = {...prior, ...entry};
    return prior.seq;
  }
  const seq = (progress.activityTotal || 0) + 1;
  progress.activityTotal = seq;
  rows.push({...entry, seq, at:new Date().toISOString()});
  if (rows.length > activityWindow) {
    const expired=rows.findIndex((row,i)=>i<rows.length-1&&!(row.timer && row.timer.end==null));
    rows.splice(Math.max(0,expired),1);
  }
  return seq;
}

// A pair of wall-clock samples survives refresh. Ticking is purely a renderer concern.
export function timeActivity(progress,seq,label) {
  const rows=progress?.activity;
  const entry=rows?.find(r=>r.seq===seq);
  if(!entry)return ()=>{};
  const start=Date.now();
  const prep=rows.find(r=>r.type==='task'&&r.timer&&r.timer.end==null);
  if(prep)prep.timer.end=Math.max(prep.timer.start,start);
  const timer={label,start};entry.timer=timer;
  return ()=>{timer.end??=Math.max(start,Date.now());};
}

const outcomes = {completed:'已完成', limited:'已达到本次读取上限', empty:'已完成', partial:'部分完成', failed:'失败', blocked:'受阻', skipped:'已跳过', cancelled:'已停止', interrupted:'已中断'};
export function finishActivity(job, record) {
  if (!job.progress) return;
  const {progress:p} = job;
  for(const row of p.activity||[])if(row.timer&&row.timer.end==null)row.timer.end=Math.max(row.timer.start,Date.parse(job.finishedAt)||Date.now());
  const data = [];
  if (record) {
    data.push(`本轮${job.kind === 'search' ? '收录' : '核实原帖'} ${record.postIds.length} 篇`);
    if (job.kind === 'search') data.push(`新增 ${record.newPostIds.length} 篇`);
    if (p.collectRequested) data.push(`读到评论 ${p.commentsRead} 条`);
    if(p.intentMode&&p.commentsRead){
      const skipped=p.intentSkipped||0;
      data.push(`已识别 ${p.intentChecked} 条`,`待复核 ${p.commentsRead-p.intentChecked-skipped} 条`);
      if(skipped)data.push(`无文字 ${skipped} 条`);
      data.push(`意向客户 ${p.intentCustomers} 人`);
    }
  }
  if (p.timedOut || job.error || !record) data.push(p.timedOut ? job.message : job.error || job.message);
  recordActivity(p, 'finish', {subject:p.timedOut ? '已到本轮时限' : outcomes[job.status] || '已结束', detail:data.filter(Boolean).join(' · ')});
}
