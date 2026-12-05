import assert from 'node:assert/strict';
import test from 'node:test';
import {recordActivity,timeActivity,finishActivity,activityWindow} from '../src/acquisition-activity.mjs';

test('任务切换以实际起止为准，重复上报不重置，收尾只冻结一次',t=>{
  let now=1000;t.mock.method(Date,'now',()=>now);
  const p={};
  const seq=recordActivity(p,'task');timeActivity(p,seq,'准备');
  now=2500;const read=recordActivity(p,'source',{subject:'作品甲',detail:'首次读取'});
  const stop=timeActivity(p,read,'获取评论');
  assert.equal(p.activity[0].timer.end,2500);
  now=6000;recordActivity(p,'source',{subject:'作品甲',detail:'读到新页'},read);
  assert.deepEqual(p.activity.at(-1).timer,{label:'获取评论',start:2500});
  stop();now=10000;stop();assert.equal(p.activity.at(-1).timer.end,6000);
  timeActivity(p,recordActivity(p,'intent'),'识别意向');
  const job={status:'cancelled',finishedAt:new Date(11000).toISOString(),progress:p};
  finishActivity(job);
  assert.deepEqual(JSON.parse(JSON.stringify(p)).activity.map(e=>e.timer?.end),[2500,6000,11000,undefined]);
});

test('大量原帖入库时，当前搜索的计时事件保留至结束，窗口仍有上限',()=>{
  const p={};const seq=recordActivity(p,'query',{subject:'物业报修工单'}),stop=timeActivity(p,seq,'搜索帖子');
  for(let i=0;i<activityWindow+40;i++)recordActivity(p,'post',{subject:String(i)});
  assert.equal(p.activity.length,activityWindow);
  assert.equal(p.activity[0].seq,seq);stop();
  recordActivity(p,'finish');
  assert.equal(p.activity.length,activityWindow);
  assert.ok(!p.activity.some(e=>e.seq===seq));
});
