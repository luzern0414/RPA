// Run against the explicitly supplied, unmodified query module from the baseline package.
// No text, author, URL or database ID is emitted. A changed labelled input invalidates the audit.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import * as current from '../src/search-query.mjs';

if(!process.argv[2])throw Error('请指定 0.16.20 制品的原始 search-query.mjs。');
const base=await import(pathToFileURL(path.resolve(process.argv[2])));
assert.equal(base.MATCH_VERSION,2);
const manifest=JSON.parse(await fs.readFile(new URL('../docs/04-工程记录/Dealer-0.16.20-存量匹配复核.json',import.meta.url),'utf8'));
const db=JSON.parse(await fs.readFile('data/state.json','utf8')).acquisition;
const queries=[...new Set(db.campaigns.flatMap(c=>[c.name,...(c.keywords||[]).map(k=>k.query)]).filter(Boolean))];
const sha=s=>createHash('sha256').update(s).digest('hex');
const labels=new Map(manifest.rows.map(r=>[r.key,r]));
assert.equal(labels.size,manifest.rows.length);
const found=new Set(),counts=Object.fromEntries(['supported','adjacent','unknown'].map(k=>[k,{size:0,before:0,after:0}]));
const other={size:0,both:0,beforeOnly:0,afterOnly:0},changed=[],remaining=[];
for(const query of queries){
 const before=base.compileSearchQuery(query),after=current.compileSearchQuery(query);
 for(const post of db.posts){
  const key=sha(query+'\0'+post.id).slice(0,12),row=labels.get(key);
  const a=before.matchesPost(post),b=after.matchesPost(post);
  if(!row){
   other.size++;
   if(a&&b)other.both++;else if(a)other.beforeOnly++;else if(b)other.afterOnly++;
   if(a!==b)changed.push({key,now:b});
   continue;
  }
  assert.ok(!found.has(key));found.add(key);
  assert.equal(sha(JSON.stringify([post.title,post.titleSource,base.postSearchText(post),post.bodySource==='原帖正文'?post.body:''])),row.fingerprint,'已标注的原始输入发生变化 '+key);
  const count=counts[row.label];assert.ok(count);
  count.size++;count.before+=Number(a);count.after+=Number(b);
  assert.equal(after.explain(post).matched,b,'判定和解释须一致');
  if(row.label==='supported'&&!b)remaining.push({key,missing:after.explain(post).missing});
 }
}
assert.equal(found.size,labels.size,'缺少已标注的历史输入');
console.log(JSON.stringify({baseline:manifest.baseline,queryVersion:current.MATCH_VERSION,queries:queries.length,posts:db.posts.length,
 counts,remaining,other,changed},null,2));
