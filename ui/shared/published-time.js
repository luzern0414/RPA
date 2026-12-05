// Publication time only: acquisition time must never make an old post look new.
window.DealerPublishedTime = (() => {
  const day = 86400000, offset = 8 * 3600000;
  const timestamp = value => {
    if (value == null || value === '') return 0;
    const text = String(value).trim();
    const ms = /^\d{10}(?:\d{3})?$/u.test(text) ? Number(text) * (text.length === 10 ? 1000 : 1) :
      /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\b|T)/u.test(text) ? Date.parse(text) : 0;
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  };
  const postValue = row => row?.publishedAt || row?.publishTime || row?.publish_time || row?.createTime || row?.create_time || null;
  const post = row => timestamp(postValue(row));
  const comment = row => Number(row?.sortTime) > 0 ? Number(row.sortTime) : timestamp(row?.publishedAt || row?.time);
  const dateTime = ms => ms && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : undefined;
  const bucket = (ms, now) => {
    if (!ms || !Number.isFinite(ms) || ms > now) return 'unknown';
    const days = Math.floor((now + offset) / day) - Math.floor((ms + offset) / day);
    return days < 7 ? 'week' : days < 30 ? 'month' : days < 90 ? 'quarter' : 'older';
  };
  const labels = {week:'近 7 天', month:'8–30 天', quarter:'31–90 天', older:'90 天以前', unknown:'发布时间未确认'};
  const clock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  function chinese(ms, observed) {
    const raw = String(observed || '').trim();
    if (!dateTime(ms)) return raw || '未获取';
    if (/前$|^刚刚$|^刚才$/u.test(raw)) return raw;
    const parts = Object.fromEntries(clock.formatToParts(ms).map(({type,value})=>[type,value]));
    const date = `${parts.year}年${parts.month}月${parts.day}日`;
    if (raw && !/:\d{2}|^\d{10}(?:\d{3})?$/u.test(raw)) return date;
    const time = `${parts.hour}时${parts.minute}分`;
    return date+' '+time+(!raw||/:\d{2}:\d{2}|^\d{10}(?:\d{3})?$/u.test(raw)?parts.second+'秒':'');
  }
  const postLabel = row => chinese(post(row), row?.publishedSource==='original_page_date' ? row.publishedText || '日期' : null);
  const commentLabel = row => chinese(comment(row), row?.publishedAt || row?.time);
  const descending = read => (a, b) => read(b) - read(a) || String(a.id || '').localeCompare(String(b.id || ''));
  function use() {
    const now = Vue.ref(Date.now());
    const tick = setInterval(() => { now.value = Date.now(); }, 60000);
    Vue.onBeforeUnmount(() => clearInterval(tick));
    return {
      timeClass: ms => 'published-time published-time--' + bucket(ms, now.value),
      timeLabel: ms => labels[bucket(ms, now.value)],
      postTimeValue: post, commentTime: comment, dateTime
    };
  }
  return {timestamp, postValue, post, comment, bucket, labels, chinese, postLabel, commentLabel, descending, use};
})();
