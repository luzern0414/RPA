import test from 'node:test';
import assert from 'node:assert/strict';
import {compileSearchQuery,SearchCandidates,MATCH_VERSION,resultQuality} from '../src/search-query.mjs';
import {searchPlan} from '../src/search-experience.mjs';
import {development,holdout,score} from './search-generalization.fixture.mjs';
import {topicPresets} from '../src/topic-presets.mjs';
import {topicExamples,alternateExamples} from './topic-examples.fixture.mjs';

for(const [set,rows] of Object.entries({development,holdout}))test('跨主题固定样本 '+set,()=>{
 assert.deepEqual(score(rows,q=>compileSearchQuery(q).matches).errors,[]);
});

test('未登记的标识和单字条件可换序，但增添必需条件不能扩大结果',()=>{
 for(const noun of ['K7','W19','X5','Q42'])for(const target of ['泵','阀','轴','灯'])for(const verb of ['检修','维护','校准']){
  const criteria=[noun,target,verb,'记录','费用','复核'];
  for(let n=1;n<=criteria.length;n++){
   const parts=criteria.slice(0,n),rule=compileSearchQuery(parts.join(' '));
   assert.ok(rule.matches(parts.toReversed().join('的')));
   for(let i=0;i<n;i++)assert.equal(rule.matches(parts.filter((_,j)=>j!==i).join(' ')),false);
  }
 }
});

test('搜索结果复用同一作品编号，标题补齐后重新判断，整卡昵称和互动数不能证明相关',()=>{
 const rule=compileSearchQuery('剧院 灯 维修'),c=new SearchCandidates(rule);
 const metadata={titleSource:'搜索卡片',title:'剧院 灯 维修',summary:'作者 剧院 灯 维修 99个赞'};
 c.beginPage();assert.equal(c.observe('A',metadata),null);assert.equal(c.observe('A',metadata),null);
 assert.equal(c.observe('B',{title:'不相关'}),false);
 assert.deepEqual(c.quality(),{observedPosts:2,observedMatched:0,observedUnreadable:1});
 c.beginPage();assert.equal(c.observe('A',{...metadata,description:'剧院的灯需要维修'}),true);
 assert.equal(c.observe('A',{...metadata,description:'剧院的灯需要维修'}),true);
 assert.deepEqual(c.quality(),{observedPosts:2,observedMatched:1});
 assert.equal(rule.explain({title:'剧院维修座椅'}).reason,'missing_concepts');
 assert.deepEqual(rule.explain({title:'剧院维修座椅'}).missing,['灯']);
});

test('自动选词保持已声明的行业，不从旧规则或内容未读全的样本学习',()=>{
 const topic={name:'印刷 报价',industry:'印刷服务',keywords:['印刷 成本 报价','展览 报价'].map(query=>({query})),searches:[]};
 const plan=()=>searchPlan(topic,'douyin',2);
 assert.deepEqual(plan(),['印刷 报价','印刷 成本 报价']);
 const good={query:'印刷 成本 报价',platform:'douyin',status:'completed',matched:10,posts:10};
 topic.searches.push(good,{...good,matchVersion:3},{...good,matchVersion:MATCH_VERSION,observedUnreadable:1});
 assert.equal(plan()[0],'印刷 报价');
 topic.searches.push({...good,matchVersion:MATCH_VERSION});
 assert.equal(plan()[0],'印刷 成本 报价');
});

test('既有搜索统计只在对应查询的匹配条件改变时失效',()=>{
 for(const [name,other,changed] of [['仓库盘点','仓库盘点流程',true],['预约','会议室预约',true],['仓库盘点','仓库盘点差异',false]]){
  const c={name,keywords:[{query:other}],searches:[]};
  const before=searchPlan(c,'douyin',1);
  c.searches.push({platform:'douyin',query:other,status:'completed',posts:12,matched:12,matchVersion:4});
  assert.deepEqual(searchPlan(c,'douyin',1),changed?before:[other]);
  c.searches[0].matchVersion=MATCH_VERSION;assert.deepEqual(searchPlan(c,'douyin',1),[other]);
 }
});

test('印刷订单报价区分给订单定价与供应商邀约询价',()=>{
 const rule=compileSearchQuery('印刷订单报价');
 const related=[
  '印刷订单报价',
  '印刷厂的订单如何报价',
  '接到画册订单以后，印刷厂怎样核算纸价并向客户报价',
  '图文快印接到宣传册订单，按纸张、印量和装订工艺报价',
  '记录印刷订单报价单的必填项和工艺费用',
 ];
 const unrelated=[
  '印刷源头厂家，画册按需定制，在线快速获取报价，加急订单优先安排生产',
  '主营图文快印和画册印刷，适配多种应用场景，大小订单都可给到合理报价',
  '印刷厂订单排期和交期。木工订单怎样核算材料并报价',
  '包装盒印刷订单报价，欢迎私信索取',
 ];
 assert.deepEqual(unrelated.filter(rule.matches),[]);
 assert.deepEqual(related.filter(rule.matches),related);
 assert.equal(rule.minimumVersion,11);
 assert.equal(compileSearchQuery('印刷 报价').matches('印刷企业接受在线报价'),true);
});

test('每个模板及备选词自动验收，无需给新主题注册匹配器',()=>{
 const keys=new Set();
 for(const {id,name,industry,goal,queries} of topicPresets){
  assert.ok(id&&!keys.has(id));keys.add(id);
  assert.ok(queries.includes(name));
  const examples=topicExamples[id];assert.ok(examples?.yes.some(title=>!queries.includes(title))&&new Set(examples.no).size>=2,'主题需包含改写正例、同行偏题和跨行业反例 '+id);
  assert.deepEqual(score([[name,examples.yes,examples.no]],q=>compileSearchQuery(q).matches).errors,[]);
  assert.equal(new Set(queries.map(q=>compileSearchQuery(q).key)).size,queries.length);
  for(const q of queries){
   const rule=compileSearchQuery(q);
   assert.ok(rule.concepts.length&&rule.matchesPost({title:q}),q);
   assert.equal(rule.matchesPost({titleSource:'搜索卡片',title:q,summary:q}),false,q);
  }
  const topic={name,industry,goal,method:'主题模板',keywords:queries.map(query=>({query}))};
  for(const platform of ['xhs','douyin']){
   const plan=searchPlan(topic,platform,queries.length);
   assert.equal(plan[0],name);
   assert.deepEqual(new Set(plan),new Set(queries));
  }
 }
 assert.deepEqual(keys,new Set(Object.keys(topicExamples)));
});

test('每个备选查询都以自然措辞及相近但缺失条件的反例验证',()=>{
 const expected=topicPresets.flatMap(p=>p.queries.filter(q=>q!==p.name)).sort();
 assert.deepEqual(alternateExamples.map(([q])=>q).sort(),expected);
 const result=score(alternateExamples.map(([q,yes,no])=>[q,[yes],[no]]),q=>compileSearchQuery(q).matches);
 assert.deepEqual(result.errors,[]);
});

test('计数来自同一次可解释的观测，不拼接互相矛盾的最大值',()=>{
 const local={observedPosts:3,observedMatched:1,observedUnreadable:1};
 for(const report of [{observedPosts:2,observedMatched:2},{observedPosts:3,observedMatched:4},
  {observedPosts:3,observedMatched:2,observedUnreadable:2},{observedPosts:8,observedMatched:0,observedUnreadable:2}])
  assert.deepEqual(resultQuality(local,report),local);
 assert.deepEqual(resultQuality(local,{observedPosts:8,observedMatched:2,observedUnreadable:2}),
  {observedPosts:8,observedMatched:2,observedUnreadable:2});
});

test('无空格的新主题在自然标题中保留对象与操作，正常正文可由同一作品的明确话题补足',()=>{
 for(const [q,yes,no] of [
  ['校园食堂留样记录','留样记录怎么查？校园食堂的一天','校园食堂菜价记录'],
  ['博物馆展品修复','修复博物馆展品时如何保护原件','博物馆日常设备修复'],
  ['剧组道具租赁','剧组周报 #道具 #租赁流程','观影记录 #剧组 #道具 #租赁'],
  ['工厂设备故障复盘','复盘工厂设备一次故障的处理过程','工厂设备采购复盘'],
 ]){
  assert.equal(compileSearchQuery(q).matches(yes),true,q);
  assert.equal(compileSearchQuery(q).matches(no),false,q);
 }
});

test('流程改写要紧跟对应操作，同卡另一件事的全过程不能用来补条件',()=>{
 for(const [q,yes,no] of [
  ['酒店客房保洁流程','带你沉浸式看客房保洁全过程 #酒店客房','酒店客房保洁员入职全过程'],
  ['仓库盘点流程','教你看懂仓库盘点的全过程','仓库盘点之后的直播抽奖全过程'],
  ['摄影室预约流程','摄影室预约的整个过程','摄影室预约已完成，展示摄影全过程'],
  ['物业报修流程','记录物业报修全过程','物业给报修人员演示发传单全过程'],
 ]){
  const m=compileSearchQuery(q);
  assert.equal(m.matches(yes),true,q);assert.equal(m.explain(yes).matched,true,q);
  assert.equal(m.matches(no),false,no);assert.equal(m.explain(no).matched,false,no);
 }
 assert.equal(compileSearchQuery('流程').matches('带你看全过程'),false);
});

test('地点词的室和前面的名称连在一起，不能从另一个房间借字',()=>{
 for(const [place,word] of [['摄影室','摄影'],['实验室','实验'],['直播室','直播'],['会议室','会议']]){
  const m=compileSearchQuery(place+'使用登记');
  assert.equal(m.matches('请先登记'+place+'的使用时间'),true);
  assert.equal(m.matches(word+'结束以后，到办公室登记设备使用时间'),false);
 }
});
