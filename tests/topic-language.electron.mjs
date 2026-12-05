import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import pkg from '../package.json' with {type:'json'};
import {topicLanguageCases} from './topic-language-cases.fixture.mjs';
import {evaluate,boundaryComparison} from './topic-language-audit.mjs';
import {runElectronFixture} from './reader-electron.fixture-runner.mjs';
import {withPackagedRules} from './packaged-topic-language.mjs';
const flags=process.argv.slice(2),receipt=flags.includes('--receipt'),args=flags.filter(a=>a!=='--receipt'),topics=args.length?topicLanguageCases.filter(t=>args.includes(t.key)):topicLanguageCases;
assert.ok(topics.length&&args.every(k=>topics.some(t=>t.key===k)));
assert.ok(!receipt||(!args.length&&/^\d+\.\d+\.\d+$/u.test(pkg.version)),'版本回执只能由完整回放生成');
const offline=evaluate().filter(r=>topics.some(t=>t.name===r.topic)),boundaries=topics.map(boundaryComparison),rows=[];
console.log(JSON.stringify({offline,boundaries}));
let failures=0;
await withPackagedRules(async release=>{
for(const topic of topics){
 process.env.DEALER_FIXTURE_TOPIC=topic.key;
 const got=await runElectronFixture(new URL('./topic-language.fixture.mjs',import.meta.url));
 for(const r of got.runs){r.packaged=release(topic,r.initial,r.partition);delete r.initial;}
 rows.push(got);
 console.log(JSON.stringify(got));
 for(const r of got.runs)if(!r.tp||r.fp)failures++;
}
});
if(receipt){
 const inputs={},counts={},runs=rows.flatMap(t=>t.runs);
 for(const f of ['tests/topic-language-cases.fixture.mjs','docs/04-工程记录/自定义主题测试词.json'])inputs[f]=createHash('sha256').update(await fs.readFile(f)).digest('hex');
 for(const r of runs){
  const c=counts[r.mode]??={tp:0,fp:0,fn:0,tn:0,empty:0};
  for(const k of ['tp','fp','fn','tn'])c[k]+=r[k];if(!r.saved)c.empty++;
 }
 const packageVersions=new Set(runs.map(r=>r.packaged.version));assert.equal(packageVersions.size,1);
 const result={sourceVersion:pkg.version,packageVersion:[...packageVersions][0],type:'isolated_fixture',inputs,n:runs.length,
  packageAgreements:runs.filter(r=>r.packaged.samePlanBuilder&&['query','tp','fp','fn','tn'].every(k=>r[k]===r.packaged[k])).length,maxReaders:Math.max(...rows.map(t=>t.peakReaders)),
  readersAfter:Math.max(...rows.map(t=>t.readersAfter)),sampledPeakMiB:Math.max(...rows.map(t=>t.peakMiB)),semanticFailed:failures,counts,offline,boundaries,topics:rows};
 await fs.writeFile('docs/04-工程记录/topic-language-'+pkg.version+'.json',JSON.stringify(result)+'\n');
}
// Explicit semantic gate: an automatic first query should retrieve at least one
// known related work, and a clearly unrelated action must never qualify a post.
if(failures){console.error('独立语义验收未通过的自动批次 '+failures);process.exitCode=1;}
