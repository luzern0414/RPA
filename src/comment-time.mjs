const minute = 60_000;
const day = 24 * 60 * minute;
const shanghaiOffset = 8 * 60 * minute;
const calendar = /^(?:(\d{4})[-/.年])?(\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?(?:\s*[\p{Script=Han}]+)?$/iu;
const namedDay = /^(今天|今日|昨天|昨日|前天)(?:\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*[\p{Script=Han}]+)?$/u;
const elapsed = /^(\d+)\s*(秒钟?|分钟|小时|天|周|星期|个月|月|年)前(?:\s*[\p{Script=Han}]+)?$/u;
const durations = {秒:1_000, 秒钟:1_000, 分钟:minute, 小时:60*minute, 天:day, 周:7*day, 星期:7*day};

function validMillis(value) {
  return Number.isFinite(value) && Number.isFinite(new Date(value).getTime());
}

function calendarMillis(year, month, date, hour, min, sec, fraction, zone) {
  const wall = Date.UTC(year, month-1, date, hour, min, sec, fraction);
  const parsed = new Date(wall);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month-1 ||
      parsed.getUTCDate() !== date || hour > 23 || min > 59 || sec > 59) return null;
  if (!zone) return wall - shanghaiOffset;
  if (zone.toUpperCase() === 'Z') return wall;
  const hours = Number(zone.slice(1,3)), minutes = Number(zone.slice(-2));
  if (hours > 23 || minutes > 59) return null;
  const offset = (hours*60 + minutes) * minute;
  return zone[0] === '+' ? wall-offset : wall+offset;
}

function monthsEarlier(local, count) {
  const date = local.getUTCDate();
  local.setUTCDate(1);
  local.setUTCMonth(local.getUTCMonth()-count);
  const end = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth()+1, 0)).getUTCDate();
  local.setUTCDate(Math.min(date, end));
  return local.getTime()-shanghaiOffset;
}

// A reading with a clock outranks a calendar day or an approximate relative label.
function parseLabel(value, anchor = null) {
  if (value == null || value === '') return null;
  const label = String(value).trim().split(/[·•・]/u, 1)[0].trim().replace(/日(?=\d)/u, '日 ');
  if (/^\d{10}(?:\d{3})?$/.test(label)) {
    return {ms:Number(label) * (label.length === 10 ? 1000 : 1), rank:2};
  }
  const local = anchor == null ? null : new Date(anchor + shanghaiOffset);
  const parts = calendar.exec(label);
  if (parts) {
    const [, y, m, d, h, min, sec, fraction, zone] = parts;
    if (!y && !local) return null;
    const year = y ? Number(y) : local.getUTCFullYear();
    const at = year => calendarMillis(year, +m, +d, +(h || 0), +(min || 0), +(sec || 0),
      Number((fraction || '').padEnd(3, '0').slice(0,3)), zone);
    let ms = at(year);
    if (!y && (ms == null || ms > anchor)) ms = at(year-1);
    return ms == null ? null : {ms, rank:h == null ? 1 : 2};
  }
  if (!local) return null;
  const named = namedDay.exec(label);
  if (named) {
    const [, name, h, m, s] = named;
    const daysAgo = {今天:0, 今日:0, 昨天:1, 昨日:1, 前天:2}[name];
    local.setUTCDate(local.getUTCDate()-daysAgo);
    const ms = calendarMillis(local.getUTCFullYear(), local.getUTCMonth()+1, local.getUTCDate(), +(h || 0), +(m || 0), +(s || 0), 0);
    return ms == null ? null : {ms, rank:h == null ? 1 : 2};
  }
  if (/^(?:刚刚|刚才)(?:\s*[\p{Script=Han}]+)?$/u.test(label)) return {ms:anchor, rank:1};
  const relative = elapsed.exec(label);
  if (!relative) return null;
  const count = Number(relative[1]), unit = relative[2];
  const ms = Object.hasOwn(durations, unit) ? anchor - count*durations[unit] : monthsEarlier(local, count*(unit === '年' ? 12 : 1));
  return validMillis(ms) ? {ms, rank:1} : null;
}

function timeReading(row, capturedAt) {
  if (!row) return null;
  // Old snapshots kept the latest label alongside lastSeenAt. New records bind the
  // chosen label to its own observation even if the comment is collected again.
  const anchors = [row.timeObservedAt, row.capturedAt, row.lastSeenAt, row.firstSeenAt, capturedAt];
  let anchor = null;
  for (const value of anchors) {
    anchor = parseLabel(value)?.ms ?? null;
    if (anchor != null) break;
  }
  const declared = parseLabel(row.publishedAt, anchor);
  if (declared?.rank === 2) return {...declared, rank:3, anchor};
  const shown = parseLabel(row.time, anchor);
  const reading = shown && (!declared || shown.rank > declared.rank) ? shown : declared;
  if (reading) return {...reading, anchor};
  return validMillis(row.sortTime) ? {ms:row.sortTime, rank:1, anchor} : null;
}

export function commentTimestamp(row, observedAt) {
  return timeReading(row, observedAt)?.ms ?? null;
}

export function mergedTimeFields(previous, incoming, capturedAt) {
  const before = timeReading(previous);
  const after = timeReading(incoming, capturedAt);
  const retain = before && (!after || before.rank >= after.rank);
  const reading = retain ? before : after;
  const row = retain ? previous : incoming;
  return {
    time:row.time ?? row.publishedAt ?? previous?.time ?? null,
    publishedAt:row.publishedAt ?? null,
    sortTime:reading?.ms ?? null,
    timeObservedAt:reading?.anchor == null ? null : new Date(reading.anchor).toISOString()
  };
}

export function leadCommentPublishedAt(lead, comment) {
  const source = timeReading(comment);
  if (source && source.rank >= 2) return new Date(source.ms).toISOString();
  const saved = timeReading({publishedAt:lead.commentPublishedAt, time:lead.commentTime,
    timeObservedAt:lead.commentObservedAt, capturedAt:lead.capturedAt, firstSeenAt:lead.firstSeenAt},
    comment?.timeObservedAt || comment?.lastSeenAt || comment?.firstSeenAt);
  const reading = saved && (!source || saved.rank > source.rank) ? saved : source;
  return reading ? new Date(reading.ms).toISOString() : null;
}
