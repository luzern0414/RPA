// Compare against a read-only copy of the two search modules from the previous package.
import fs from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import * as current from '../src/search-query.mjs';
import {topicPresets} from '../src/topic-presets.mjs';
import {topicExamples,alternateExamples} from '../tests/topic-examples.fixture.mjs';
const before=await import(pathToFileURL(path.resolve(process.argv[2]||'.cache/search-before-0.16.28/search-query.mjs')));
assert.ok([4,5].includes(before.MATCH_VERSION),'expected the previous verified search rules');
const data=JSON.parse(await fs.readFile('data/state.json','utf8')).acquisition;
const queries=[...new Set([...topicPresets.flatMap(x=>x.queries),...data.campaigns.flatMap(c=>[c.name,...(c.keywords||[]).map(w=>w.query)])].filter(Boolean))];
const matrices=[before,current].map(v=>queries.map(q=>v.compileSearchQuery(q)));
const changes=[];
const labels=new Map(JSON.parse(await fs.readFile('docs/04-工程记录/Dealer-0.16.20-存量匹配复核.json','utf8')).rows.map(r=>[r.key,r]));
// The labels fingerprinted the original card text before later versions began
// removing bylines. Recreate that exact input independently of either scorer.
const labelInput=await import(pathToFileURL(path.resolve('.cache/recall-baseline-0.16.20/search-query.mjs')));
assert.equal(labelInput.MATCH_VERSION,2);
const labelledStored=Object.fromEntries(['supported','adjacent','unknown'].map(label=>[label,{total:0,before:0,after:0}]));
const keyOf=s=>createHash('sha256').update(s).digest('hex');
for(let i=0;i<queries.length;i++)for(const p of data.posts){
 const a=matrices[0][i].matchesPost(p),b=matrices[1][i].matchesPost(p);
 const key=keyOf(queries[i]+'\0'+p.id).slice(0,12),row=labels.get(key);
 if(row){
  assert.equal(keyOf(JSON.stringify([p.title,p.titleSource,labelInput.postSearchText(p),p.bodySource==='原帖正文'?p.body:''])),row.fingerprint,'labelled input changed: '+key);
  const n=labelledStored[row.label];n.total++;n.before+=Number(a);n.after+=Number(b);
 }
 if(a!==b)changes.push({query:queries[i],key,label:row?.label??'unreviewed',was:a,now:b});
}
assert.equal(Object.values(labelledStored).reduce((n,r)=>n+r.total,0),labels.size);
const samples=[];
for(const preset of topicPresets.filter(p=>['meeting-room-booking','bakery-ingredients','bookshop-stocktake'].includes(p.id))){
 for(const yes of topicExamples[preset.id].yes)samples.push([preset.name,yes,true]);
 for(const no of topicExamples[preset.id].no)samples.push([preset.name,no,false]);
 for(const [q,yes,no] of alternateExamples.filter(([q])=>preset.queries.includes(q)))samples.push([q,yes,true],[q,no,false]);
}
const labelled=[before,current].map(v=>{
 let tp=0,tn=0,fn=0,fp=0;
 for(const [q,title,wanted] of samples){const got=v.compileSearchQuery(q).matches(title);if(wanted){if(got)tp++;else fn++;}else{if(got)fp++;else tn++;}}
 return {tp,tn,fn,fp};
});
assert.equal(labelled[1].fn+labelled[1].fp,0);
const measured=[[],[]];
for(let round=0;round<8;round++)for(const k of round%2?[1,0]:[0,1]){
 const start=performance.now();
 for(const rule of matrices[k])for(const p of data.posts)rule.matchesPost(p);
 if(round>0)measured[k].push(performance.now()-start);
}
const median=ms=>Math.round(ms.toSorted((a,b)=>a-b)[Math.floor(ms.length/2)]);
console.log(JSON.stringify({beforeVersion:before.MATCH_VERSION,afterVersion:current.MATCH_VERSION,works:data.posts.length,queries:queries.length,pairs:queries.length*data.posts.length,changes,labelledStored,
 labelledExamples:samples.length,baseline:labelled[0],current:labelled[1],matchOnlyMedianMs:measured.map(median),
 benchmarkRounds:measured[0].length,nodePeakMiB:Math.round(process.resourceUsage().maxRSS/1024)},null,2));
