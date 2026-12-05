import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {AutoReplyRules} from '../src/auto-reply-rules.mjs';

// Offline capacity test at the configured maximum number of rules and input size.
const profile = {id:'rule-load-fixture',platform:'douyin'};
const rules = new AutoReplyRules({data:{profiles:[profile]},save:async()=>{}});
for (let i=0;i<100;i++) {
  await rules.save(profile,{keyword:'商品资料编号'+i,text:'编号 '+i+' 信息',enabled:true});
}
const prefix = '本地样本'.repeat(2500);
const keyword = '商品资料编号99';
const matched = prefix.slice(keyword.length)+keyword;
const times = [], warnings = [];
const previousWarn = console.warn;
try {
  console.warn = (...args)=>warnings.push(args.join(' ').slice(0,160));
  for (let index=0;index<21;index++) {
    const start = performance.now();
    const usesKeyword = index%2===1;
    const result = await rules.preview(profile,usesKeyword?matched:prefix);
    times.push(performance.now()-start);
    assert.equal(result.matched,usesKeyword);
    if (usesKeyword) assert.equal(result.reply,'编号 99 信息');
  }
} finally {
  console.warn = previousWarn;
}
assert.deepEqual(warnings,[]);
times.sort((a,b)=>a-b);
const millis = index=>Math.round(times[index]*10)/10;
const report = {ok:true,rules:100,inputCharacters:prefix.length,rounds:times.length,medianMs:millis(10),p95Ms:millis(19),maxMs:millis(20),warnings:warnings.length};
await mkdir('.cache',{recursive:true});
await writeFile('.cache/opensource-rule-capacity.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
