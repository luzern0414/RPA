import test from 'node:test';
import assert from 'node:assert/strict';
import {MATCH_VERSION} from '../src/search-query.mjs';
import {searchPlan,relatedTitle,titleMatcher} from '../src/search-experience.mjs';

const topic={name:'创业合伙人',industry:'定制开发',goal:'寻找可以一起创业的，做软件定制化开发的合伙人',
 keywords:['想找技术合伙人 一起做软件','管理系统太旧 想换 求推荐','咖啡预约'].map(query=>({query})),searches:[]};
test('topic plan favours compact queries aligned with the goal and keeps unrelated keywords out',()=>{
  const plan=searchPlan(topic,'xhs',3);
  assert.ok(plan.includes('创业合伙人'));assert.ok(plan.every(q=>!q.includes('管理系统')&&!q.includes('咖啡')));
  assert.equal(relatedTitle('寻找创业合伙人做软件','创业合伙人',topic),true);
  assert.equal(relatedTitle('网红咖啡拉花分享','创业合伙人',topic),false);
});
test('only measured outcomes for this platform affect the next search and an untried term still gets a turn',()=>{
  const source={name:'咖啡选址',keywords:['咖啡选址','咖啡选址商圈','咖啡选址装修'].map(query=>({query})),searches:[]};
  const first=searchPlan(source,'xhs',2);
  source.searches.push({matchVersion:MATCH_VERSION,platform:'xhs',query:'咖啡选址',status:'empty',posts:0,matched:0},
    {matchVersion:MATCH_VERSION,platform:'xhs',query:'咖啡选址商圈',status:'completed',posts:8,matched:7,customers:2},
    {matchVersion:MATCH_VERSION,platform:'douyin',query:'咖啡选址装修',status:'completed',posts:20,matched:20});
  const next=searchPlan(source,'xhs',2);
  assert.equal(next[0],'咖啡选址商圈');assert.ok(next.some(q=>!first.includes(q)));
  const withGate=structuredClone(source);withGate.searches.push(...Array(8).fill({matchVersion:MATCH_VERSION,platform:'xhs',query:next[0],status:'blocked',posts:0,matched:0}));
  assert.deepEqual(searchPlan(withGate,'xhs',2),next);
});

test('title matches require the actual search subject across several business topics',()=>{
  const cases=[
    ['创业合伙人','技术合伙人','想找一位技术合伙人创业','第一次创业，记录开店经历'],
    ['美容院预约','美容院预约','最近美容院的预约总是冲突','美容院装修日记'],
    ['咖啡店选址','咖啡店选址','给新咖啡店做商圈调研与选址','咖啡店手冲拉花教程'],
    ['软件开发','AI 软件','AI 模型与软件开发的协作','我们用 Paint 软件画海报']
  ];
  for(const [name,query,hit,miss] of cases){
    assert.equal(relatedTitle(hit,query,{name}),true,query+' 正样本');
    assert.equal(relatedTitle(miss,query,{name}),false,query+' 负样本');
  }
});

test('a topic without a short name recovers from unrelated legacy keywords using its own industry and goal',()=>{
  const campaign={industry:'咖啡店',goal:'寻找有选址需求的店主',keywords:[{query:'库存软件怎么开发'}]};
  const plan=searchPlan(campaign,'xhs',2);
  assert.ok(plan.includes('咖啡店选址'));
  assert.ok(plan.every(query=>!query.includes('库存')&&!query.includes('软件')));
});

test('equivalent spellings share measurements and partial, malformed and duplicate samples do not inflate them',()=>{
  const campaign={name:'美容院预约',keywords:['美容院预约','美容院 AI 预约','美容院排班'].map(query=>({query})),searches:[
    {batchId:'verified',matchVersion:MATCH_VERSION,platform:'xhs',query:'美容院 ＡＩ  预约',status:'completed',matched:8,posts:8,comments:10,customers:2}
  ]};
  const measured=searchPlan(campaign,'xhs',2);
  assert.equal(measured[0],'美容院 AI 预约');
  campaign.searches.push(...Array.from({length:5},()=>({...campaign.searches[0],matched:0,posts:500})),
    {batchId:'bad',matchVersion:MATCH_VERSION,platform:'xhs',query:'美容院排班',status:'completed',matched:100,posts:1},
    {batchId:'block',matchVersion:MATCH_VERSION,platform:'xhs',query:'美容院排班',status:'partial',matched:50,posts:50});
  assert.deepEqual(searchPlan(campaign,'xhs',2),measured);
});

test('a one-keyword budget eventually explores other relevant terms and uses real empty rounds',()=>{
  const campaign={name:'咖啡选址',keywords:['咖啡选址','咖啡选址商圈','咖啡选址装修'].map(query=>({query})),searches:[]};
  const choices=[];
  for(let run=0;run<9;run++){
    const [query]=searchPlan(campaign,'douyin',1);choices.push(query);
    campaign.searches.push({batchId:String(run),query,matchVersion:MATCH_VERSION,platform:'douyin',status:'completed',matched:7,posts:8});
  }
  assert.equal(new Set(choices).size,3);
  assert.ok(choices.filter(query=>query==='咖啡选址').length>=3);
  for(let run=0;run<5;run++)campaign.searches.push({batchId:'empty'+run,query:'咖啡选址',matchVersion:MATCH_VERSION,platform:'douyin',status:'empty',matched:0,posts:0});
  assert.notEqual(searchPlan(campaign,'douyin',1)[0],'咖啡选址');
});

test('a long-running task keeps its best term and continues sampling alternatives after its evidence window fills',()=>{
  const campaign={name:'咖啡选址',keywords:['咖啡选址','咖啡选址商圈','咖啡选址装修'].map(query=>({query})),searches:[]};
  const choices=[];
  for(let run=0;run<150;run++){
    const [query]=searchPlan(campaign,'xhs',1);choices.push(query);
    campaign.searches.push({batchId:String(run),matchVersion:MATCH_VERSION,platform:'xhs',query,status:'completed',posts:10,matched:query==='咖啡选址'?10:2});
  }
  const last=choices.slice(-24);
  assert.ok(last.filter(query=>query==='咖啡选址').length>=16);
  assert.equal(new Set(last).size,3);
});

test('industry-wide topics retain customer wording about a stated need while excluding unrelated suggestions',()=>{
  const campaign={industry:'美容院',goal:'寻找会员管理、预约和小程序方面有需求的商户',keywords:['会员管理怎么做','库存零件怎么打包'].map(query=>({query}))};
  const plan=searchPlan(campaign,'xhs',3);
  assert.ok(plan.some(query=>query.includes('美容院')&&query.includes('会员管理')));
  assert.ok(!plan.some(query=>query.includes('零件')));
});

test('作者主页内的标题命中率不计入全站关键词效果',()=>{
 const source={name:'咖啡选址',keywords:['咖啡选址','咖啡选址商圈','咖啡选址装修'].map(query=>({query})),searches:[]};
 const baseline=searchPlan(source,'xhs',2);
 source.searches.push({matchVersion:MATCH_VERSION,platform:'xhs',query:'咖啡选址装修',status:'completed',posts:93,matched:90,source:'public_author_notes'});
 assert.deepEqual(searchPlan(source,'xhs',2),baseline);
});

test('known irrelevant result pages lose priority and a fresh in-topic phrase gets a turn',()=>{
 const topic={name:'咖啡店选址',keywords:[{query:'咖啡店商圈选址'}],searches:[
  {batchId:'one',matchVersion:MATCH_VERSION,platform:'douyin',query:'咖啡店选址',status:'unmatched',posts:0,observedPosts:16,observedMatched:0}
 ]};
 assert.equal(searchPlan(topic,'douyin',1)[0],'咖啡店商圈选址');
 assert.equal(searchPlan(topic,'xhs',1)[0],'咖啡店选址');
});

test('verified covers count toward exploration without treating an incomplete scan as a full success',()=>{
 const query='咖啡店选址';
 const topic={name:query,keywords:[{query:'咖啡店商圈选址'}],searches:
  [1,2,3].map(batchId=>({batchId,matchVersion:MATCH_VERSION,platform:'douyin',query,status:'partial',coverage:'verified_cover',posts:1,matched:1,observedPosts:1,observedMatched:1}))};
 assert.equal(searchPlan(topic,'douyin',1)[0],'咖啡店商圈选址');
});

test('catalog queries recognize narrower operating language and exclude adjacent tasks',()=>{
 const cases=[
  ['健身房团课预约','健身房团操约课一到晚高峰就满了','健身房私教约课要收费'],
  ['仓库库存盘点','仓库怎么清点库存','仓库清点收货单'],
  ['服装店进销存','服装店选进销存软件要关注哪些商品规格','服装店换季清仓怎么做宣传'],
 ];
 for(const [query,hit,miss] of cases){
  assert.equal(relatedTitle(hit,query),true,query+' 正样本');
  assert.equal(relatedTitle(miss,query),false,query+' 负样本');
 }
});

test('group-class booking needs a booking detail or a topic tag that actually names the operation',()=>{
 const match=titleMatcher('健身房团课预约');
 assert.equal(match('健身房做团课千万不能踩的三个坑 #小团课 #怪兽之王约课系统'),false);
 assert.equal(match('健身房团课一到晚上就约不上，怎么设置候补？'),true);
 assert.equal(match('健身房的运营日记 #健身房团课预约'),true);
 assert.equal(match('健身房团操几点开始预约，要不要提前抢？'),true);
 assert.equal(match('健身房的排班笔记 #团课预约系统'),true);
 assert.equal(match('健身房团课排班 #团课预约品牌周年庆'),false);
});

test('an inconclusive cover sends the next automatic search to another topically valid phrase',()=>{
 const topic={name:'咖啡店选址',keywords:[{query:'咖啡店商圈选址'},{query:'咖啡店选址客流'}],searches:[]};
 for(let i=0;i<2;i++){
  const [query]=searchPlan(topic,'douyin',1);
  topic.searches.push({query,matchVersion:MATCH_VERSION,platform:'douyin',status:'partial',reason:'work_permalink_unverified',batchId:'cover'+i});
 }
 assert.equal(new Set([...topic.searches.map(row=>row.query),searchPlan(topic,'douyin',1)[0]]).size,3);
 assert.equal(searchPlan(topic,'xhs',1)[0],'咖啡店选址');
});
