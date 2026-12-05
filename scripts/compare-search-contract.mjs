// Compare the extracted matcher from the preceding local package. Read stored titles only.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {titleMatcher as after} from '../src/search-experience.mjs';
import {development,holdout,score} from '../tests/search-generalization.fixture.mjs';
import {evaluatePrecision} from '../tests/search-precision.fixture.mjs';
const previous=process.argv[2];
if(!previous)throw Error('请指定从前一版本提取的本地匹配器文件。');
const baseline=await import(pathToFileURL(path.resolve(previous)));
const before=baseline.titleMatcher||(q=>baseline.compileSearchQuery(q).matches);
const a=JSON.parse(await fs.readFile('data/state.json','utf8')).acquisition;
const titles=a.posts.map(p=>p.title).filter(Boolean);
const queries=[...new Set(a.campaigns.flatMap(c=>[c.name,...(c.keywords||[]).map(k=>k.query)]).filter(Boolean))];
const pairs=queries.map(query=>[before(query),after(query)]);
const summary=res=>Object.fromEntries(Object.entries(res).filter(([k])=>k!=='errors'));
const report={posts:titles.length,queries:queries.length,both:0,beforeOnly:0,afterOnly:0,fixtures:{}};
for(const [label,fn] of [['before',before],['after',after]])report.fixtures[label]={
 previous:summary(evaluatePrecision(fn)),development:summary(score(development,fn)),holdout:summary(score(holdout,fn))};
for(const [a,b] of pairs)for(const title of titles){
 const old=a(title),next=b(title);
 if(old&&next)report.both++;else if(old)report.beforeOnly++;else if(next)report.afterOnly++;
}
const times=[[],[]];
for(let round=0;round<9;round++)for(const i of round%2?[1,0]:[0,1]){
 const start=performance.now();
 for(const pair of pairs)for(const title of titles)pair[i](title);
 if(round)times[i].push(performance.now()-start);
}
report.medianMs=times.map(t=>{t.sort((a,b)=>a-b);return Number(((t[3]+t[4])/2).toFixed(1));});
console.log(JSON.stringify(report));
