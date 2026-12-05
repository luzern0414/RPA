import assert from 'node:assert/strict';
import {readFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {test} from 'node:test';
import vm from 'node:vm';
import {Acquisition} from '../src/acquisition.mjs';
import {commentTimestamp, mergeComments} from '../src/collection.mjs';
import {RpaService} from '../src/service.mjs';

const iso = timestamp => timestamp == null ? null : new Date(timestamp).toISOString();
const anchor = '2026-01-01T16:05:00.000Z'; // Jan 2, 00:05 in China
const stamp = (label, when) => iso(commentTimestamp({time:label}, when));

test('platform timestamps retain offsets and interpret zone-less dates in Beijing time', () => {
  assert.equal(stamp('2026-01-02T00:04:05.123+08:00'), '2026-01-01T16:04:05.123Z');
  assert.equal(stamp('2026-01-01T11:45:14-0500'), '2026-01-01T16:45:14.000Z');
  assert.equal(stamp('2026年1月2日 00:04:05 上海'), '2026-01-01T16:04:05.000Z');
  assert.equal(stamp('2026-01-02'), '2026-01-01T16:00:00.000Z');
  assert.equal(stamp('12-31 23:59 · 北京', anchor), '2025-12-31T15:59:00.000Z');
  assert.equal(stamp('昨天 23:59 · 北京', anchor), '2026-01-01T15:59:00.000Z');
  assert.equal(stamp('前天', anchor), '2025-12-30T16:00:00.000Z');
  assert.equal(stamp('2小时前·广东', anchor), '2026-01-01T14:05:00.000Z');
  assert.equal(stamp('刚刚', anchor), anchor);
  for (const invalid of ['2小时前', '12-31', '时间未知', '2026-02-30', '2026/01/31 29:00']) {
    assert.equal(stamp(invalid), null, invalid);
  }
});

test('recollection keeps the anchor where the time label first appeared and can upgrade to a platform timestamp', () => {
  const merge = (old, incoming, capturedAt) =>
    mergeComments(old, [{id:'c', text:'原评论', ...incoming}], {postId:'p', profileId:'profile', capturedAt});
  let rows = merge([], {}, '2026-01-01T01:00:00.000Z');
  rows = merge(rows, {time:'5分钟前'}, '2026-01-01T01:20:00.000Z');
  assert.equal(iso(rows[0].sortTime), '2026-01-01T01:15:00.000Z');
  rows = merge(rows, {time:'1小时前'}, '2026-01-01T02:31:00.000Z');
  assert.equal(iso(commentTimestamp(rows[0])), '2026-01-01T01:15:00.000Z');
  const exact = '2026-01-01T01:15:17.000Z';
  rows = merge(rows, {publishedAt:exact, time:exact}, '2026-01-01T03:00:00.000Z');
  rows = merge(rows, {publishedAt:null, time:null}, '2026-01-01T04:00:00.000Z');
  assert.equal(rows[0].publishedAt, exact);
  assert.equal(iso(rows[0].sortTime), exact);
  assert.equal(rows[0].firstSeenAt, '2026-01-01T01:00:00.000Z');
  assert.equal(rows[0].lastSeenAt, '2026-01-01T04:00:00.000Z');
});

function fixture(acquisition, dir) {
  return new Acquisition({store:{dir, data:{acquisition}}});
}

test('historical leads resolve within their source post, sort deterministically, and leave stored state intact', async t => {
  const testRoot = fileURLToPath(new URL('../test-results/', import.meta.url));
  await mkdir(testRoot, {recursive:true});
  const dir = await mkdtemp(path.join(testRoot, 'lead-order-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const posts = [
    {id:'p1', comments:[{id:'same', time:'昨天 23:59', firstSeenAt:anchor}]},
    {id:'p2', comments:[{id:'same', publishedAt:'2026-01-02T03:00:00+08:00'}]}
  ];
  const leads = [
    {id:'z', postId:'gone', commentTime:'3天前', createdAt:anchor, updatedAt:anchor},
    {id:'b', postId:'gone', commentTime:'2026/01/01 23:59'},
    {id:'a', postId:'p1', commentId:'same'},
    {id:'c', postId:'p2', commentId:'same'},
    {id:'d', postId:'gone', commentPublishedAt:'2025-10-01T07:00:00.000Z'}
  ].map(row => ({author:row.id, ...row}));
  const acquisition = fixture({posts, leads}, dir);
  const snapshot = JSON.stringify(acquisition.data);
  const ordered = acquisition.orderedLeads();
  assert.deepEqual(ordered.map(l => l.id), ['c','a','b','d','z']);
  assert.deepEqual(ordered.map(l => l.commentPublishedAt), [
    '2026-01-01T19:00:00.000Z', '2026-01-01T15:59:00.000Z', '2026-01-01T15:59:00.000Z',
    '2025-10-01T07:00:00.000Z', null
  ]);
  assert.deepEqual(fixture({posts, leads:[...leads].reverse()}).orderedLeads().map(l => l.id), ordered.map(l => l.id));
  const csv = await acquisition.export();
  assert.equal(csv.count, leads.length);
  const lines = (await readFile(csv.path, 'utf8')).split('\r\n').slice(1);
  assert.deepEqual(lines.map(line => line.split(',')[1]), ['"c"','"a"','"b"','"d"','"z"']);
  assert.deepEqual(lines.map(line => line.split(',')[5]), ordered.map(l => '"'+(l.commentPublishedAt || '')+'"'));
  assert.equal(JSON.stringify(acquisition.data), snapshot);
});

test('classification saves the original comment instant for new leads', async () => {
  const post = {id:'post', platform:'xhs', campaignIds:[], comments:[
    {id:'c', text:'请问库存系统多少钱？', time:'10分钟前', firstSeenAt:anchor}
  ]};
  const acquisition = new Acquisition({
    store:{data:{acquisition:{posts:[post], campaigns:[], leads:[]}}, save:async () => {}},
    changed(){}, config:{acquisition:{analysisBatchSize:3}},
    ai:{complete:async () => ({model:'test', message:{content:JSON.stringify({
      items:[{row:1, intent:'需要了解', whole:true}]
    })}})}
  });
  await acquisition.analyze(post);
  const expected = '2026-01-01T15:55:00.000Z';
  assert.equal(acquisition.data.leads[0].commentPublishedAt, expected);
  post.comments = [];
  assert.equal(acquisition.orderedLeads()[0].commentPublishedAt, expected);
});

test('the workbench filters before pagination and supports 10 or 20 customers per page', async () => {
  const context = vm.createContext({window:{}, Intl, URL});
  for (const file of ['../ui/vendor/vue.global.prod.js', '../ui/acquisition.js']) {
    vm.runInContext(await readFile(new URL(file, import.meta.url), 'utf8'), context);
  }
  const campaign = {id:'plan'};
  const leads = Array.from({length:40}, (_, i) => ({
    id:String(i+1), commentTime:`2026-03-${String(1+Math.floor(i/2)).padStart(2, '0')}T${i%2?'12':'00'}:00:00Z`,
    platform:'xhs', author:'测试客户'+i, postId:'post'+i, commentId:'comment'+i,
    intent:i%2 ? '明确需求' : '需要了解', need:'会员管理', campaignIds:[campaign.id]
  }));
  const acquisition = {campaigns:[campaign], posts:[], jobs:[], leads};
  const service = new RpaService({data:{acquisition, profiles:[]}}, {}, {maxQueue:2, ai:{}});
  Object.defineProperty(service, 'ai', {value:{status:() => ({configured:false})}});
  const state = await service.call('app_state');
  assert.deepEqual(state.acquisition.leads.slice(0,2).map(l => l.id), ['40','39']);
  assert.equal(acquisition.leads[0].id, '1');
  const model = context.window.AcquisitionWorkbench.setup({state}, {emit(){}, expose(){}});
  model.tab.value = 'leads';
  model.filters.leads.intent = '明确需求';
  model.filter.value = '会员';
  assert.equal(model.leads.value.length, 20);
  assert.equal(model.pagedLeads.value.length, 10);
  assert.equal(model.pagedLeads.value[0].primary.id, '40');
  model.pages.leads = 2;
  assert.deepEqual(Array.from(model.pagedLeads.value, row => row.primary.id), ['20','18','16','14','12','10','8','6','4','2']);
  model.pageSize.leads = 20;
  model.pages.leads = 1;
  assert.equal(model.pagedLeads.value.length, 20);
  assert.equal(model.time('2026-01-01T16:00:00Z').includes('00:00:00'), true);
});
