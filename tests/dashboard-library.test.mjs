import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {recordMetric} from '../src/metric-history.mjs';
import {replyKnowledge} from '../src/resource-library.mjs';

test('驾驶舱按账号去重，真实零值、无读数及跨北京时间边界可区分',async()=>{
  const ctx={window:{}};vm.runInNewContext(await fs.readFile(new URL('../ui/dashboard-data.js',import.meta.url),'utf8'),ctx);
  const at='2026-11-30T16:05:00Z',earlier='2026-11-30T15:59:00Z',p={id:'a',platform:'xhs',followers:0,profileSyncedAt:at};
  recordMetric(p,'followers',12,earlier);recordMetric(p,'followers',5,at);recordMetric(p,'followers',0,at);
  const state={profiles:[p,{id:'b',platform:'douyin'}],acquisition:{posts:[{profileId:'b',firstSeenBy:{a:earlier,b:at},comments:[]}],leads:[]},drafts:[{status:'unknown',profileId:'a',createdAt:at}]};
  const data=ctx.window.dealerDashboardData;
  const all=data(state,'',7,Date.parse(at)),b=data(state,'b',7,Date.parse(at));
  assert.equal(all.totals.posts,1);assert.equal(all.rows[0].posts,1);assert.equal(all.rows[1].posts,1);assert.equal(all.totals.replies,0);
  assert.equal(all.days.at(-1).followers,0);assert.equal(all.days.at(-2).followers,12);assert.equal(all.days.at(-3).followers,null);
  assert.equal(all.totals.reads,null);assert.equal(b.totals.followers,null);assert.equal(b.days.at(-1).posts,1);
});
test('回复知识优先匹配语境并过滤账号、素材类型和停用内容',()=>{
  const row={kind:'knowledge',title:'预约',body:'预约须提前一天。',enabled:true,updatedAt:'2026-12-01'};
  const out=replyKnowledge([row,{...row,title:'不出现在回复',scope:'b'},{...row,title:'已下架',enabled:false},{...row,title:'运营模板',kind:'copy'}],'a',{post:'门店预约',comment:'怎么预约'});
  assert.equal(out,'预约\n预约须提前一天。');
});
