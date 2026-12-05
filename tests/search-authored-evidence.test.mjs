import test from 'node:test';
import assert from 'node:assert/strict';
import {compileSearchQuery,SearchCandidates} from '../src/search-query.mjs';
import {searchPlan} from '../src/search-experience.mjs';

const cases=[
 ['创业合伙人',
  ['想做点小生意，找合伙人要注意什么？#餐饮创业','在本地招门店合伙人 #零售创业者','合伙人机制怎么设计，打算合伙做生意的可以看看 #餐饮创业'],
  ['合伙人这周过生日 #餐饮创业','想做点小生意，找合伙人怎么谈 #创业培训周年庆','合伙人一起徒步。另一条留言说自己做小生意 #餐饮创业','合伙人玩模拟开店游戏 #餐饮创业','合伙人该怎么选，做生意的经验分享']],
 ['创业选址',['筹备开店怎么选址？#电商创业日记','做水族生意准备开店，选址有讲究 #水族创业'],['一家老店选址建议 #电商创业','筹备开店怎么选址 #电商创业培训','开新店怎样选址 #水族创业']],
 ['创业成本',['开新店的成本怎么算 #零售创业'],['一家超市外卖成本怎么算 #零售创业','准备开新店，成本还没算 #模拟创业','课程成本核算 #课堂笔记 另一位嘉宾说准备开店 #餐饮创业']],
 ['陶瓷创业成本',['陶瓷开新店的成本怎么核算 #陶瓷创业'],['陶瓷门店开新店的成本 #餐饮创业']],
 ['服装店进销存软件',['开服装店的同行用过吗？#进销存系统 #服装管理软件'],
  ['开服装店的同行用过吗？#进销存系统 #服装设计软件','服装店上新 #仓储进销存系统 #服装管理软件','摄影练习 #进销存系统 #服装管理软件','开服装店的同行 #进销存系统 #服装管理软件周年庆','服装店装修都安排上了不？#进销存系统 #服装管理软件']],
 ['宠物店排班软件',['宠物店排班最近紧张 #排班系统 #宠物管理软件'],['宠物店排班最近紧张 #排班系统 #医院管理软件','宠物店排班日常 #会员系统 #宠物管理软件']],
 ['仓库盘点软件',['分享我们仓库盘点的做法 #仓库管理软件 #盘点系统'],['分享我们仓库的做法 #盘点 #仓库管理软件','仓库日常 #盘点系统 #仓库配货软件','仓库屋顶漏水 #盘点系统 #仓库管理软件']],
];
for(const [q,yes,no] of cases)test('同一作品独立证据 '+q,()=>{
 const rule=compileSearchQuery(q);
 for(const [items,wanted] of [[yes,true],[no,false]])for(const title of items){
  assert.equal(rule.matches(title),wanted,title);assert.equal(rule.explain({title}).matched,wanted,title);
  assert.equal(rule.matchesPost({titleSource:'搜索卡片',title,description:''}),false,title);
 }
});
test('只有可能使用新增标签依据的查询才丢弃上轮排名证据',()=>{
 for(const [name,query,changed] of [['服装店','服装店进销存软件',true],['选址','创业选址',true],['仓库','仓库盘点流程',false]]){
  const c={name,keywords:[{query}],searches:[]},initial=searchPlan(c,'douyin',1);
  c.searches.push({query,platform:'douyin',status:'completed',posts:8,matched:8,matchVersion:5});
  assert.deepEqual(searchPlan(c,'douyin',1),changed?initial:[query],query);
  c.searches[0].matchVersion=6;assert.deepEqual(searchPlan(c,'douyin',1),[query]);
 }
});
test('同一作品补齐标签时可重新判定，不能从不同作品或先前残缺的快照拼条件',()=>{
 const c=new SearchCandidates(compileSearchQuery('仓库盘点软件'));
 c.beginPage();assert.equal(c.observe('a',{title:'仓库忙季 #盘点系统'}),false);
 assert.equal(c.observe('b',{title:'盘点记录 #仓库管理软件'}),false);
 c.beginPage();assert.equal(c.observe('a',{title:'仓库忙季 #仓库管理软件'}),false);
 assert.equal(c.observe('b',{title:'仓库忙季盘点 #盘点系统 #仓库管理软件'}),true);
 assert.deepEqual(c.quality(),{observedPosts:2,observedMatched:1});
});
