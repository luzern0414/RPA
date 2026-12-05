// Read-only replay. Counts choices, never writes back subjects, source URLs, or results.
import fs from 'node:fs/promises';
import {chooseAuthorSource,isAuthorSeed} from '../src/author-source-choice.mjs';
import {compileSearchQuery} from '../src/search-query.mjs';
const {acquisition:a}=JSON.parse(await fs.readFile(new URL('../data/state.json',import.meta.url)));
const totals={queries:0,priorAvailable:0,priorWrongQuery:0,available:0,wrongQuery:0,full:0,relatedSource:0,noSource:0};
for(const c of a.campaigns){
 const posts=a.posts.filter(p=>p.platform==='xhs'&&p.campaignIds?.includes(c.id)&&isAuthorSeed(p));
 if(!posts.length)continue;
 const terms=(c.keywords||[]).map(k=>k.query),name=c.name?.trim();
 const earlier=[name&&!name.includes(' · ')?name:null,c.industry,...terms].filter(Boolean).find(q=>posts.some(p=>p.title?.includes(q)||p.keywords?.includes(q)));
 for(const query of new Set(terms.filter(Boolean))){
  totals.queries++;if(earlier){totals.priorAvailable++;if(earlier!==query)totals.priorWrongQuery++;}
  const choice=chooseAuthorSource({campaign:c,readerId:'read-only',posts,query});
  if(!choice){totals.noSource++;continue;}
  totals.available++;if(choice.term!==query)totals.wrongQuery++;
  const rule=compileSearchQuery(query),post=posts.find(p=>p.id===choice.id);
  if(rule.matchesPost(post)||post.bodySource==='原帖正文'&&rule.matches(post.body))totals.full++;else totals.relatedSource++;
 }
}
console.log(JSON.stringify(totals));
