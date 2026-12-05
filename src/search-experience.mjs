import {compileSearchQuery,queryKey as keyOf,planningTerms as terms,hasSearchTerm as containsWord,MATCH_VERSION} from './search-query.mjs';
import {operationQuery} from './search-operations.mjs';
import {workActions} from './search-language.mjs';

export const titleMatcher=query=>compileSearchQuery(query).matches;
export function relatedTitle(title,query){return compileSearchQuery(query).matches(title);}

const genericTopicWords=new Set(['看看','了解','希望','想要','知道','当地','附近','需要','问题','情况','场景','客户','顾客','门店','行业','业务','具体','工作','方面','需求','信息','内容','相关','合作','推荐','经验','交流','分享','寻找']);
const workActionPattern=new RegExp([...workActions].join('|'),'gu');
const workSituation=/(?:遇到|发现|碰到)([^，。；]{2,8}?)(?:的时候|之后|以后|时|后)\s*(?=怎么|怎样|如何|用什么办法)/u;
const supportingChecks=new Set(['登记','核对','检查','清点']);
function statedWork(industry,clause,indicatedObject){
 const question=/怎么|怎样|如何|用什么办法/u.exec(clause);
 if(!question)return [];
 const segments=clause.slice(question.index+question[0].length).split(/并且?|然后|以及|同时|再|还要/u);
 const choices=[];
 for(const [index,segment] of segments.entries()){
  for(const match of segment.matchAll(workActionPattern)){
   const action=match[0],left=segment.slice(0,match.index).trim(),right=segment.slice(match.index+action.length).trim();
   const marked=/^(?:先)?(?:给|对|把|将|为)(.+)$/u.exec(left);
   if(!marked&&!/^(?:先|需要|要|应当|逐一|逐项)?$/u.test(left))continue;
   const implied=index===0&&!supportingChecks.has(action)?indicatedObject:'';
   const object=marked?marked[1].trim():right?terms(right)[0]:implied;
   if(!object||object.length<2||object.length>8||genericTopicWords.has(object)||object===industry||workActions.has(object))continue;
   const detail=object.startsWith(industry)?object.slice(industry.length):object;
   if(detail.length>=2)choices.push({query:industry+detail+action,rank:(marked?2:1)+(supportingChecks.has(action)?0:2)});
  }
 }
 return choices.sort((a,b)=>b.rank-a.rank).map(x=>x.query);
}
export function specificPlanQueries(industry,goal){
 const operation=operationQuery(industry,goal);
 if(operation)return [operation];
 const known=new Set(terms(industry));
 const phrases=String(goal||'').split(/[，。；、！？;!?\n]/u).flatMap(clause=>{
  const words=terms(clause.replace(/^(?:想要|想知道|想了解|了解|看看|请问|我想|帮我)+/u,''));
  const details=words.filter(word=>word.length>=2&&!genericTopicWords.has(word)&&!known.has(word));
  if(!details.length)return [];
  const context=workSituation.exec(clause)?.[1];
  if(context||details.length>4){
   const indicatedObject=context&&terms(context).some(word=>word.length>=2&&!genericTopicWords.has(word)&&!workActions.has(word))?context:'';
   const choices=statedWork(industry,clause,indicatedObject);
   if(choices.length||details.length>4||!indicatedObject)return choices;
  }
  const compact=details.join('');
  const phrase=clause.includes(compact)?compact:details.join(' ');
  return phrase.length<=20?[industry+phrase]:[];
 });
 return [...new Set(phrases)].slice(0,3);
}

function observations(topic,platform) {
  const searches = topic.searches || [];
  const samples = new Map();
  for (let i=searches.length-1; i>=0 && samples.size<120; i--) {
    const row = searches[i];
    if(row.platform!==platform||!Number.isInteger(row.matchVersion)||row.matchVersion>MATCH_VERSION||row.matchVersion<4)continue;
    const posts=row.observedPosts??row.posts, matched=row.observedMatched??row.matched,unreadable=row.observedUnreadable??0;
    if (row.source === 'public_author_notes' || !Number.isInteger(matched) || !Number.isInteger(posts)) continue;
    if (!Number.isSafeInteger(unreadable)||unreadable<0||matched<0||matched+unreadable>posts) continue;
    // Confirmed matches can inform ranking even when some cards have no readable text.
    // Count those cards in the denominator and require full evidence for a zero result.
    if(unreadable&&(row.status!=='completed'||matched===0))continue;
    const cover = row.status === 'partial' && row.coverage === 'verified_cover' && row.posts === 1 && row.matched === 1;
    if (!(cover || row.status === 'completed' && row.posts > 0 || row.status === 'empty' && posts === 0 ||
          row.status === 'unmatched' && row.posts === 0 && posts > 0 && matched === 0)) continue;
    const key = keyOf(row.query);
    if (!key||row.matchVersion<MATCH_VERSION&&row.matchVersion<compileSearchQuery(key).minimumVersion) continue;
    const batch = row.batchId || `row-${i}`;
    samples.set(JSON.stringify([batch,key]), {row,posts,matched,key,batch,cover,index:i});
  }
  return [...samples.values()].sort((a,b)=>a.index-b.index);
}

function outcomeScore(trials) {
  let sum = 0, weight = 0;
  for (const [index,{row,posts,matched,cover}] of trials.slice(-5).entries()) {
    let score = -5;
    if (cover) {
      score = Math.min(2,3 * matched / (posts + 1));
    } else if (matched>0) {
      score = 8 * matched / (posts + 1);
      if (Number.isInteger(row.customers) && row.customers>0 && row.customers<=row.comments) {
        score += Math.min(2,Math.log2(1+row.customers));
      }
    }
    sum += score * (index+1);
    weight += index+1;
  }
  return weight ? sum/weight : 0;
}

function recentUnverifiedCovers(topic,platform) {
  const keys=new Set();
  const history=topic.searches||[];
  for(let i=history.length-1;i>=Math.max(0,history.length-24);i--){
    const row=history[i];
    if(row.source==='public_author_notes'||row.platform!==platform)continue;
    if(row.status!=='partial'||row.reason!=='work_permalink_unverified')break;
    keys.add(keyOf(row.query));
  }
  return keys;
}

export function searchPlan(topic,platform,limit=3) {
  const name = String(topic.name || '').trim();
  const industry = String(topic.industry || '').trim();
  const label = name.length <= 16 && !name.includes(' · ') ? name : '';
  const focus = terms(label || industry || topic.goal);
  const domain=keyOf(industry);
  // When the name explicitly starts in its registered industry, an unrelated business
  // that happens to share the same operation cannot auto-rank as this topic's keyword.
  const domainAnchor=label&&keyOf(label)!==domain&&focus[0]&&domain.startsWith(focus[0])&&containsWord(domain,focus[0])?focus[0]:'';
  const goals = terms(topic.goal);
  const localDraft=topic.method==='行业词库'&&!!topic.goal;
  const pool = new Map();
  function add(text,base,fromGoal=false) {
    const query = String(text || '').trim();
    const key = keyOf(query);
    if (!key || query.length>100||!compileSearchQuery(query).concepts.length) return;
    if(localDraft&&!fromGoal&&(!label||keyOf(label)===domain)){
      const subject=domain&&key.startsWith(domain)?key.slice(domain.length):key;
      const details=terms(subject);
      if(key.length>20||!details.some(word=>!genericTopicWords.has(word)))return;
    }
    if(domainAnchor&&!containsWord(key,domainAnchor))return;
    const anchors = focus.filter(word=>containsWord(key,word)).length;
    if (focus.length && !anchors && !fromGoal) return;
    const context = goals.filter(word=>containsWord(key,word)).length;
    const relevance = base + Math.min(2,anchors)*2 + Math.min(2,context);
    if (!pool.has(key) || relevance > pool.get(key).relevance) pool.set(key,{key,query,relevance});
  }
  if (label) add(label,4);
  if((!label||keyOf(label)===domain)&&topic.goal&&topic.method!=='DeepSeek 规划'){
    for(const query of specificPlanQueries(industry,topic.goal))add(query,8,true);
  }
  for (const item of topic.keywords || []) {
    const saved = String(item?.query || '').trim();
    add(saved,1);
    if (industry && (!label || keyOf(label)===keyOf(industry)) && saved.length>=2 && saved.length<=16) {
      const key = keyOf(saved);
      if (!focus.some(word=>containsWord(key,word)) && goals.some(word=>containsWord(key,word))) add(industry+' '+saved,1);
    }
    if (saved.length<=9 || !focus.length) continue;
    // Keep a phrase that actually occurs in the configured query, including word order.
    for (const piece of saved.split(/[\s，。；、？!?]+/u)) {
      const short = piece.replace(/^(?:想找|想问|寻找|求推荐|有没有)/u,'');
      if (short!==saved && short.length>=3 && short.length<=12) add(short,2);
    }
  }
  if (!pool.size && industry && !topic.goal) {
    for (const word of goals.filter(word=>!keyOf(industry).includes(word)).slice(0,2)) {
      if (industry.length+word.length<=16) add(industry+word,2);
    }
    add(industry,0);
  }

  const evidence = observations(topic,platform);
  const historyByQuery = new Map();
  for (const item of evidence) {
    if (!historyByQuery.has(item.key)) historyByQuery.set(item.key,[]);
    historyByQuery.get(item.key).push(item);
    if(item.row.status==='completed'&&item.matched>0)add(item.row.query,1);
  }
  const ranked = [...pool.values()].map(option=>{
    const trials = historyByQuery.get(option.key)||[];
    return {...option,score:option.relevance+outcomeScore(trials),last:trials.at(-1)?.index ?? -1};
  }).sort((a,b)=>b.score-a.score);
  const pendingProof=recentUnverifiedCovers(topic,platform);
  const fresh=ranked.filter(option=>!pendingProof.has(option.key));
  const candidates=fresh.length>=limit?fresh:ranked;
  const winners = candidates.slice(0,Math.max(0,limit));
  if (winners.length && winners.length<candidates.length && winners.every(option=>option.last>=0)) {
    const recentBatches = new Set([...new Set(evidence.map(item=>item.batch))].slice(-3));
    const winnerKeys = new Set(winners.map(option=>option.key));
    const repeated = recentBatches.size === 3 && evidence.every(item=>!recentBatches.has(item.batch)||winnerKeys.has(item.key));
    const explore = candidates.filter(option=>!winners.includes(option)).sort((a,b)=>a.last-b.last)[0];
    if ((limit>1 && explore.last<0) || repeated) winners[winners.length-1]=explore;
  }
  return winners.map(option=>option.query);
}
