import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {compileSearchQuery} from '../src/search-query.mjs';
import {topicLanguageCases,boundaryControls} from './topic-language-cases.fixture.mjs';
import topicFields from '../docs/04-工程记录/自定义主题测试词.json' with {type:'json'};

export const industries={hotel:'酒店',laundry:'洗衣店',garage:'汽修厂',optics:'眼镜店',study:'自习室'};
export function cards(topic,partition){
 const partitions=partition==='followup'?[topic.holdout,boundaryControls[topic.key]]:[topic[partition]];
 const items=partitions.flatMap(split=>split.flatMap((titles,i)=>titles.map(title=>({title,yes:i===0}))));
 assert.equal(new Set(items.map(p=>p.title)).size,items.length);
 return items.map(p=>({...p,id:createHash('sha256').update(topic.key+'\0'+p.title).digest('hex').slice(0,24),titleSource:'作品卡正文'}));
}
export function scores(items,ids){
 const actual=new Set(ids);assert.equal(actual.size,ids.length);assert.ok(ids.every(id=>items.some(p=>p.id===id)));
 const s={tp:0,fp:0,fn:0,tn:0};
 for(const p of items)s[p.yes?(actual.has(p.id)?'tp':'fn'):(actual.has(p.id)?'fp':'tn')]++;
 return s;
}
export function classify(queries,items){
 const rules=queries.map(q=>compileSearchQuery(q));
 return items.filter(p=>rules.some(r=>r.matchesPost(p))).map(p=>p.id);
}
// Fixed selection rule. The independent second partition never chooses the phrases.
export function selectPhrases(topic){
 const input=cards(topic,'calibration'),chosen=[topic.phrases[0]];
 let baseline=scores(input,classify(chosen,input));
 for(const q of topic.phrases.slice(1)){
  const next=scores(input,classify([...chosen,q],input));
  if(next.tp>baseline.tp&&next.fp===baseline.fp){chosen.push(q);baseline=next;}
 }
 return chosen;
}
export function evaluate(){
 return topicLanguageCases.map(topic=>{
  const items=cards(topic,'holdout'),chosen=selectPhrases(topic);
  assert.ok(!cards(topic,'calibration').some(p=>items.some(x=>x.id===p.id)));
  return {topic:topic.name,chosen,base:scores(items,classify([topic.name],items)),expanded:scores(items,classify(chosen,items))};
 });
}
export function cleanPhrase(topic){
 const items=cards(topic,'calibration');
 const candidates=topic.phrases.map(q=>({q,...scores(items,classify([q],items))}));
 return candidates.filter(r=>r.tp>0&&!r.fp).sort((a,b)=>b.tp-a.tp)[0]?.q;
}
export function boundaryComparison(topic){
 const name=topicFields.find(x=>x.key===topic.key).name,items=cards(topic,'followup');
 return {topic:topic.name,compact:scores(items,classify([name.replaceAll(' ','')],items)),separated:scores(items,classify([name],items))};
}
