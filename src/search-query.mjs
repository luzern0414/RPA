import {audience,compounds,equivalences,filler,normalizePartnerRoleQuery,spellings,tagAffixes,ventureContext,workActions} from './search-language.mjs';
import {searchOperation,operationMatches,operationQualifiers} from './search-operations.mjs';

const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
export const MATCH_VERSION=12;
export const unreadableResultMessage='部分作品尚未显示可核实的标题或正文，暂时无法判断是否相关。';
export function validQuality(sample){
 const n=sample?.observedPosts,m=sample?.observedMatched,u=sample?.observedUnreadable??0;
 return [n,m,u].every(x=>Number.isSafeInteger(x)&&x>=0)&&m+u<=n;
}
export function resultQuality(local,reported){
 if(!validQuality(reported)||reported.observedPosts<local.observedPosts||reported.observedMatched<local.observedMatched||
   (reported.observedUnreadable||0)<(local.observedUnreadable||0))return local;
 return {observedPosts:reported.observedPosts,observedMatched:reported.observedMatched,
  ...(reported.observedUnreadable?{observedUnreadable:reported.observedUnreadable}:{})};
}
export const queryKey=value=>String(value??'').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&');
const protectedWords=[...new Set([...compounds,...equivalences.flatMap(rule=>rule.keys)])].sort((a,b)=>b.length-a.length);
const boundaries=new RegExp('('+protectedWords.map(escape).join('|')+')','u');
function canonical(text){
 for(const rule of spellings){
  if(!text.includes(rule.short))continue;
  text=text.replaceAll(rule.short,(word,at)=>{
   const suffix=text.slice(at+word.length-1);
   if(rule.except?.test(suffix))return word;
   const token=segmenter.segment(suffix)[Symbol.iterator]().next().value?.segment;
   return rule.forms.includes(token)?rule.full:word;
  });
 }
 return text;
}
function* placeWords(part){
 const items=segmenter.segment(part);
 if(!part.includes('室')){yield* items;return;}
 let last;
 for(const item of items){
  if(last&&item.segment==='室'&&last.isWordLike&&!filler.has(last.segment)&&/^\p{Script=Han}{2,}$/u.test(last.segment)){
   yield {segment:last.segment+'室',isWordLike:true};last=null;
  }else{if(last)yield last;last=item;}
 }
 if(last)yield last;
}
function tokenize(phrase){
 // Positive existence questions keep the object. An actual negative requirement keeps 没有.
 if(phrase.includes('有没有'))phrase=phrase.replaceAll('有没有',' ');
 // In “用什么设备” the instrument is required. The question's verb is not.
 // Use the original word boundary so 食用 and 专用 still carry their full meaning.
 if(phrase.includes('用')){
  const words=segmenter.segment(phrase);
  phrase=phrase.replace(/用\s*(?:什么|哪种|哪款|哪个|哪些|哪类)/gu,(text,at)=>
    words.containing(at)?.segment==='用'?' ':text);
 }
 const words=new Set();
 for(const [i,part] of phrase.split(boundaries).entries()){
  if(i%2){words.add(part);continue;}
  let singles='';
  const flush=()=>{if(singles&&!filler.has(singles))words.add(singles);singles='';};
  for(const {segment,isWordLike} of placeWords(part)){
   if(!isWordLike||filler.has(segment)){flush();continue;}
   if(/^\p{Script=Han}$/u.test(segment)){singles+=segment;continue;}
   flush();words.add(segment);
  }
  flush();
 }
 return [...words];
}
const queryPhrase=value=>normalizePartnerRoleQuery(canonical(queryKey(value)));
export function planningTerms(value){return tokenize(queryPhrase(value)).filter(w=>!audience.has(w));}
const ascii=/[a-z0-9_]/iu;
export function hasSearchTerm(text,word){
 const left=ascii.test(word[0]),right=ascii.test(word.at(-1));
 if(!left&&!right)return text.includes(word);
 for(let i=text.indexOf(word);i>=0;i=text.indexOf(word,i+word.length)){
  if((!left||!ascii.test(text[i-1]||' '))&&(!right||!ascii.test(text[i+word.length]||' ')))return true;
 }
 return false;
}
const hit=(text,forms)=>forms.some(form=>typeof form==='string'?hasSearchTerm(text,form):form.test(text));
const tagPattern=()=>/#[\p{L}\p{M}\p{N}_]+/gu;
const workClauses=text=>text.split(/#[\p{L}\p{M}\p{N}_]+|[。！？!?；;\r\n]+/gu);
const venueWord=/(?:市场|场馆|门店|车间|餐厅|食堂|民宿|[店馆院厂室库站校])$/u;
const isVenue=word=>venueWord.test(word);
const venueContextEnd=/(?:前|后|时|期间|之后|以后|退房|离店|闭馆|散场|交班)$/u;
const continuesWork=/^(?:(?:先|再|接着|然后|需要|要|应|请|做|进行|统一|逐项|逐一)\s*){0,4}/u;
const actorQuestion=/^(?:(?:管理员|馆员|店员|前台|师傅|员工|工作人员)\s*)?(?:怎么|怎样|如何)\s*/u;
const actionTail=/^(?:后|前|再|才能|完|一下|一遍|一次|多久|能|可以|[，,。！？?!])/u;
const noNewObject=tail=>!tail||actionTail.test(tail);
function additionalTagEvidence(phrase,concepts,groups){
 const venture=concepts.indexOf('创业'),software=concepts.indexOf('软件');
 const domains=software>=0&&concepts.length>=3?concepts.filter(w=>w.length>=2&&/(?:店|库|室|厂|馆|院|公司|学校)$/u.test(w)).map(word=>({
  word,stem:word.replace(/[店厂]$/u,''),
  use:new RegExp(escape(word)+'(?:的)?(?:同行|姐妹们?|老板们?|店长们?|朋友们?)?(?:都)?(?:用过|试过|用上|安排上)(?:了)?(?:不|没|吗|么|没有)','u'),
  operations:concepts.filter(w=>w!==word&&w!=='软件'&&w.length>=2),
 })):[];
 const ventureEnabled=venture>=0&&concepts.length>=2;
 const preceding=concepts[venture-1];
 const modifier=preceding&&phrase.replaceAll(' ','').includes(preceding+'创业')?preceding:null;
 if(!ventureEnabled&&!domains.length)return null;
 return (index,text,prose)=>{
  if(ventureEnabled&&index===venture){
   const clauses=workClauses(text).filter(sentence=>
    ventureContext.activity.test(sentence)&&!ventureContext.excluded.test(sentence)&&groups.every((forms,i)=>i===index||hit(sentence,forms)));
   if(!clauses.length)return false;
   for(const [raw] of text.matchAll(tagPattern())){
    const tag=raw.slice(1);
    const sector=tag.match(/^(\p{Script=Han}{2,8})创业(?:者|日记)?$/u)?.[1];
    if(!sector||modifier&&modifier!==sector)continue;
    if(ventureContext.label.test(tag))return true;
    if(sector&&clauses.some(sentence=>hasSearchTerm(sentence,sector)))return true;
   }
   return false;
  }
  if(index!==software)return false;
  for(const {word,stem,use,operations} of domains){
   if(!hasSearchTerm(prose,word))continue;
   const clauses=workClauses(text).filter(s=>hasSearchTerm(s,word));
   let softwareTag=false,operationTag=false;
   for(const [raw] of text.matchAll(tagPattern())){
    const tag=raw.slice(1);
    if(tag===word+'管理软件'||stem.length>=2&&tag===stem+'管理软件')softwareTag=true;
    if(!operationTag&&operations.some(op=>tag===op+'系统'&&clauses.some(s=>hasSearchTerm(s,op)||use.test(s))))operationTag=true;
    if(softwareTag&&operationTag)return true;
   }
  }
  return false;
 };
}
const cache=new Map();
const broadSourceTerms=new Set('软件 系统 管理 流程 工具 使用 方法 服务 公司 团队 费用 推荐 数据'.split(' '));
// ICU can return one character at a time for both an item and the operation that
// follows it. Keep the item intact; require a grammatical link to its operation.
function itemOperation(word){
 const m=/^(\p{Script=Han}{2,8})(清点|送洗|领用|入库|出库)$/u.exec(word);
 if(!m||![...segmenter.segment(word)].every(v=>v.segment.length===1))return null;
 const [,item,action]=m;
 const question='(?:该|要|需要|应该|可以)?(?:如何|怎样|怎么|谁来|统一|逐件|逐一|分别|进行)?';
 const handoff='(?:[，,]?(?:交给谁|由谁负责|交给专人))';
 const modifier='(?:(?:这|那)(?:批|些|件)|所有|全部|待洗的|更换的|退回的|剩余的|库存的)?';
 return new RegExp('(?:'+item+'(?:'+question+'|'+handoff+')'+action+'|'+action+modifier+item+')','u');
}
// Some platforms append a byline and publication time to their work description.
// Restrict removal to the paired footer on separate lines. Preserve inline mentions.
const byline=/(?:^|\r?\n)[ \t]*[@＠][^\r\n]{1,80}\r?\n[ \t]*(?:刚刚|(?:今天|昨天|前天)(?:\s*\d{1,2}:\d{2})?|\d+\s*(?:分钟|小时|天|周|个?月|年)前|(?:\d{4}[-/.])?\d{1,2}[-/.]\d{1,2})\s*$/u;
const workText=value=>typeof value==='string'&&value.includes('\n')?value.replace(byline,''):value||'';
export function postSearchText(post){
 if(typeof post==='string')return workText(post);
 // A generic whole-card label can contain the author, metrics and controls.
 // Only the independently extracted work description can qualify such a card.
 if(post?.titleSource==='搜索卡片')return workText(post.description||(['作品卡正文','MediaCrawler'].includes(post.summarySource)?post.summary:''));
 const title=workText(post?.title),body=workText(post?.description||post?.summary);
 if(!body||title===body)return title;
 if(!title||body.startsWith(title))return body;
 return title+' '+body;
}
// No platform, campaign name or preset is consulted. Covers and complete cards share this contract.
export function compileSearchQuery(query){
 const key=queryKey(query);
 if(cache.has(key))return cache.get(key);
 const phrase=queryPhrase(key),concepts=tokenize(phrase);
 const operation=searchOperation(phrase);
 const vocabulary=concepts.map(word=>equivalences.find(rule=>rule.keys.includes(word)&&(!rule.context||rule.context.test(phrase))));
 const groups=concepts.map((word,i)=>vocabulary[i]?.forms||[word]);
 let hasItemOperation=false;
 for(const [i,word] of concepts.entries()){
  const relation=itemOperation(word);
  if(relation){groups[i]=[...groups[i],relation];hasItemOperation=true;}
 }
 const additional=additionalTagEvidence(phrase,concepts,groups);
 // "全过程" alone says nothing about which activity is being demonstrated.
 // Require the queried activity immediately before it in both the query and the work.
 const procedure=concepts.indexOf('流程'),action=procedure>0?concepts[procedure-1]:'';
 const hasProcedure=action.length>=2&&/^\p{Script=Han}+$/u.test(action)&&phrase.replaceAll(' ','').includes(action+'流程');
 if(hasProcedure)groups[procedure]=[...groups[procedure],new RegExp(escape(action)+'(?:的)?(?:全|整个)过程','u')];
 const qualifiers=operation?tokenize(operationQualifiers(operation,phrase)).map(word=>groups[concepts.indexOf(word)]||[word]):[];
 const normalize=spellings.some(s=>phrase.includes(s.full))?text=>canonical(queryKey(text)):queryKey;
 const atoms=[...new Set(groups.flat().map(f=>typeof f==='string'?escape(f):f.source))].sort((a,b)=>b.length-a.length);
 const tagAtoms=atoms.length?new RegExp('(?:'+atoms.join('|')+')','gu'):null;
 const all=text=>groups.every(forms=>hit(text,forms));
 const placeIndex=concepts.findIndex(isVenue);
 const actions=concepts.flatMap((word,index)=>workActions.has(word)?[index]:[]);
 const clauseScoped=!operation&&concepts.length>=3&&placeIndex>=0&&actions.length>0;
 const venueParts=placeIndex>0&&/^(?:市场|[店馆院厂室库站校])$/u.test(concepts[placeIndex])&&
   phrase.replaceAll(' ','').includes(concepts[placeIndex-1]+concepts[placeIndex])?[placeIndex-1,placeIndex]:[placeIndex];
 const inVenue=clause=>venueParts.every(i=>hit(clause,groups[i]));
 const withoutVenue=clause=>groups.every((forms,i)=>venueParts.includes(i)||hit(clause,forms));
 function linkedClause(prose){
  const pieces=prose.split(/([，,。；;!?！？\n])/u);
  for(let i=0;i<pieces.length;i+=2){
   const clause=pieces[i].trim(),next=pieces[i+2]?.trim();
   if(all(clause))return true;
   if(!next)continue;
   if(/(?:排查|处理|复盘|记录|经验|案例|笔记)/u.test(next)&&inVenue(next)&&withoutVenue(clause))return true;
   if(!/^[，,]$/u.test(pieces[i+1]))continue;
   const local=inVenue(clause);
   if(local&&venueContextEnd.test(clause)&&withoutVenue(next)&&!tokenize(next).some(isVenue))return true;
   if(actions.length!==1)continue;
   const action=actions[0],lead=next.replace(actorQuestion,'').replace(continuesWork,'');
   if(local&&lead.startsWith(concepts[action])&&noNewObject(lead.slice(concepts[action].length))&&
      groups.every((forms,index)=>index===action||hit(clause,forms)))return true;
   const question=/(?:怎样|如何|怎么)(.*)$/u.exec(next)?.[1];
   if(!local&&question?.startsWith(concepts[action])&&noNewObject(question.slice(concepts[action].length))&&inVenue(next)&&
      !tokenize(clause).some(isVenue)){
    if(groups.every((forms,index)=>index===action||venueParts.includes(index)||hit(clause,forms)))return true;
   }
  }
  return false;
 }
 function edgeConcepts(edge){
  if(edge.length<2)return [];
  const single=groups.findIndex(forms=>forms.includes(edge));
  if(single>=0)return [single];
  // ICU may split one queried noun into several words. Accept their contiguous original
  // spelling as a unit, without treating intervening brand or audience text as evidence.
  if(!phrase.includes(edge))return [];
  for(let i=0;i<concepts.length;i++){
   if(!edge.startsWith(concepts[i]))continue;
   let offset=0;
   for(let j=i;j<concepts.length&&edge.startsWith(concepts[j],offset);j++){
    offset+=concepts[j].length;
    if(offset===edge.length)return Array.from({length:j-i+1},(_,k)=>i+k);
   }
  }
  return [];
 }
 function decide(value,explain=false){
  const text=normalize(value),result=(matched,reason,missing=[])=>explain?{matched,reason,missing}:matched;
  if(!groups.length||!text)return result(false,groups.length?'empty_post':'empty_query',concepts);
  // Tags can qualify prose but unrelated tags must not manufacture a match between themselves.
  const tagged=text.includes('#');
  const prose=tagged?text.replace(tagPattern(),' '):text;
  if(operation){
   const tags=tagged?[...text.matchAll(tagPattern())].map(([tag])=>tag.slice(1)):[];
   return operationMatches(operation,prose,tags,sentence=>qualifiers.every(group=>hit(sentence,group)))?
    result(true,'text'):result(false,'missing_linked_operation',concepts);
  }
  if(!explain&&tagged&&!all(text))return false;
  if(hasSearchTerm(prose,phrase))return result(true,'text');
  if(all(prose)){
   if(clauseScoped&&!linkedClause(prose)){
    return result(false,'missing_linked_operation',concepts);
   }
   return result(true,'text');
  }
  if(!tagged&&!explain)return false;
  const missing=groups.map((forms,i)=>hit(prose,forms)?-1:i).filter(i=>i>=0);
  const corroborated=new Set(),hasProseAnchor=missing.length<groups.length;
  if(tagged)for(const [raw] of text.matchAll(tagPattern())){
   const tag=raw.slice(1);
   const residue=tag.replace(tagAtoms,'\u0001');
   // Only affixes at the outside of the tag are neutral; a brand in the middle stays evidence against using it.
   let rest=residue.replace(tagAffixes.prefix,'').replace(tagAffixes.suffix,'');
   if(hasProseAnchor)rest=rest.replace(/(?:日记|者)$/u,'');
   if(rest.replaceAll('\u0001','')){
    if(!hasProseAnchor)continue;
    // A compound tag may supply a new concept at its edge only when the entire remainder
    // occurs verbatim in this work's prose and independently supports another requirement.
    if(!missing.some(i=>!corroborated.has(i)&&hit(tag,groups[i])))continue;
    for(const {index:joint} of segmenter.segment(tag)){
     if(joint<2||tag.length-joint<2)continue;
     const left=tag.slice(0,joint),right=tag.slice(joint);
     for(const [edge,remainder] of [[left,right],[right,left]]){
      if(!hasSearchTerm(prose,remainder))continue;
      const ids=edgeConcepts(edge);
      if(!ids.length||!groups.some((g,j)=>!ids.includes(j)&&hit(remainder,g)))continue;
      for(const i of ids)if(missing.includes(i))corroborated.add(i);
     }
    }
    continue;
   }
   const supported=missing.filter(i=>hit(tag,groups[i]));
   if(supported.length===missing.length)return result(true,'topic_tag');
   if(hasProseAnchor)for(const i of supported)corroborated.add(i);
  }
  if(corroborated.size===missing.length)return result(true,'topic_tag');
  if(!explain&&(!additional||!hasProseAnchor||missing.length-corroborated.size!==1))return false;
  const unproven=missing.filter(i=>!corroborated.has(i));
  if(tagged&&hasProseAnchor&&unproven.length===1&&additional?.(unproven[0],text,prose))return result(true,'corroborated_tag');
  return result(false,'missing_concepts',unproven.map(i=>concepts[i]));
 }
 // For choosing whose public work to read, two independent subjects in the same
 // prose clause may be useful. Never use this score to accept a search result.
 function sourceOverlap(value){
  if(concepts.length<3||!value)return 0;
  let best=0;
  for(const clause of workClauses(normalize(workText(value)))){
   let n=0;
   for(let i=0;i<concepts.length;i++)if(concepts[i].length>=2&&!broadSourceTerms.has(concepts[i])&&!filler.has(concepts[i])&&hit(clause,groups[i]))n++;
   best=Math.max(best,n);
  }
  return best>=2?best:0;
 }
 const changedScope=clauseScoped||concepts.some(word=>['归还','修补','图书馆','破损','损坏','受损'].includes(word));
 const previousVersion=operation?.minimumVersion??(changedScope?10:operation?8:hasItemOperation?7:additional?6:hasProcedure||phrase.includes('室')?5:4);
 const minimumVersion=Math.max(previousVersion,...vocabulary.map(rule=>rule?.minimumVersion??0));
 const rule=Object.freeze({key,minimumVersion,concepts:Object.freeze(concepts),matches:text=>decide(workText(text)),sourceOverlap,
  matchesPost:post=>decide(postSearchText(post)),explain:post=>decide(postSearchText(post),true)});
 if(cache.size>=64)cache.delete(cache.keys().next().value);
 cache.set(key,rule);return rule;
}

// Keep one verdict per work ID and only one previous page of rejected evidence.
// A selector may still reject the current card even if an earlier observation was a match.
export class SearchCandidates {
 constructor(rule){this.rule=rule;this.seen=new Map();this.misses=new Map();this.matched=0;this.unreadable=0;}
 get size(){return this.seen.size;}
 beginPage(){this.previous=this.misses;this.misses=new Map();}
 hasMatch(id){return this.seen.get(id)===true;}
 observe(id,post){
  const text=postSearchText(post),verdict=!text?.trim()?null:
    this.previous?.get(id)===text?false:this.rule.matches(text);
  if(id){
   if(verdict===false)this.misses.set(id,text);
   const prior=this.seen.get(id);
   if(prior===undefined||prior!==true&&verdict===true||prior===null&&verdict===false){
    if(prior===null)this.unreadable--;
    if(verdict===true)this.matched++;
    if(verdict===null)this.unreadable++;
    this.seen.set(id,verdict);
   }
  }
  return verdict;
 }
 quality(){return {observedPosts:this.size,observedMatched:this.matched,...(this.unreadable?{observedUnreadable:this.unreadable}:{})};}
}
