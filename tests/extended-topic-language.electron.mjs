import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runElectronFixture} from './reader-electron.fixture-runner.mjs';

const diagnostic=process.argv.includes('--diagnostic');
const filename=diagnostic?'新增主题检索诊断样本.json':'跨平台长目标检索样本.json';
const bytes=await fs.readFile(new URL('../docs/04-工程记录/'+filename,import.meta.url));
const topics=JSON.parse(bytes),sampleHash=createHash('sha256').update(bytes).digest('hex'),groups=[];
for(const topic of topics){
 for(const platform of ['xhs','douyin']){
  const entry=new URL('./topic-language.fixture.mjs',import.meta.url);
  entry.searchParams.set(diagnostic?'diagnostic':'extended',diagnostic?topic.name:topic.key);
  entry.searchParams.set('platform',platform);
  const result=await runElectronFixture(entry);
  assert.equal(result.platform,platform);
  assert.equal(result.readersAfter,0);
  assert.equal(result.peakReaders,1);
  for(const run of result.runs){
   assert.equal(run.tp+run.fn,(diagnostic?topic.related:topic.holdout[0]).length);
   assert.equal(run.fp+run.tn,(diagnostic?topic.unrelated:topic.holdout[1]).length);
   delete run.initial;
   delete run.partition;
  }
  groups.push(result);
 }
}
console.log(JSON.stringify({scope:'isolated_desktop',sampleHash,groups}));
if(groups.some(g=>g.runs.some(r=>r.fn||r.fp||r.status==='no_query')))process.exitCode=1;
