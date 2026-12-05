import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runElectronFixture} from './reader-electron.fixture-runner.mjs';
import pkg from '../package.json' with {type:'json'};
const data=await fs.readFile(new URL('../docs/04-工程记录/新增主题检索样本.json',import.meta.url));
const topics=JSON.parse(data),sha256=createHash('sha256').update(data).digest('hex'),runs=[];
assert.equal(new Set(topics.map(t=>t.key)).size,topics.length);
for(const t of topics){
 assert.equal(t.holdout.length,2);assert.ok(t.holdout.every(rows=>rows.length>0));
 const r=await runElectronFixture(new URL('./topic-language.fixture.mjs?fresh='+encodeURIComponent(t.key),import.meta.url));
 assert.equal(r.peakReaders,1);assert.equal(r.readersAfter,0);assert.equal(r.runs.length,2);
 for(const x of r.runs){
  assert.equal(x.tp+x.fn,t.holdout[0].length);assert.equal(x.fp+x.tn,t.holdout[1].length);
  delete x.initial;delete x.partition;
 }
 runs.push(r);
}
const report={sourceVersion:pkg.version,kind:'isolated_new_topic_examples',sha256,runs};
console.log(JSON.stringify(report));
if(runs.some(r=>r.runs.some(x=>x.fp||x.fn)))process.exitCode=1;
