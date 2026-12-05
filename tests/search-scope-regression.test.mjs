import assert from 'node:assert/strict';
import test from 'node:test';
import {compileSearchQuery} from '../src/search-query.mjs';
import {searchPlan,specificPlanQueries} from '../src/search-experience.mjs';
import topicSamples from '../docs/04-工程记录/新增主题检索诊断样本.json' with {type:'json'};

test('未登记的新场所不能从另一个分句借用操作',()=>{
 const rule=compileSearchQuery('剧院 耳机 登记');
 assert.equal(rule.matches('剧院今天逐个登记借用的耳机'),true);
 assert.equal(rule.matches('剧院有一副失物耳机，前台正在登记进场证'),false);
 assert.equal(rule.matches('剧院领耳机后、请登记设备编号'),true);
 const qualified=compileSearchQuery('琴房预约押金');
 assert.equal(qualified.matches('琴房预约要交押金吗'),true);
 assert.equal(qualified.matches('琴房预约时段满了'),false);
});

test('旧主题的泛词和截断目标不能替代具体事项',()=>{
 const industry='剧院';
 const plan=(goal,queries)=>searchPlan({industry,goal,name:industry+' · '+goal,method:'行业词库',
  keywords:queries.map(query=>({query,reason:'行业场景与具体需求'}))},'xhs',1);
 assert.deepEqual(plan('想找相关业务需求',['剧院需求','剧院经验分享']),[]);
 assert.deepEqual(plan('想了解耳机借用登记',['剧院需求']),['剧院耳机借用登记']);
});

test('在已有的场所或对象上下文接续操作，遇到不同场所或后续对象时不跨句借词',()=>{
 const matcher=compileSearchQuery('博物馆 讲解器 归还');
 assert.equal(matcher.matches('博物馆闭馆前，借来的讲解器怎样归还'),true);
 assert.equal(matcher.matches('博物馆的讲解器，先做归还再排队'),true);
 assert.equal(matcher.matches('博物馆闭馆前，科技馆的讲解器怎样归还'),false);
 assert.equal(matcher.matches('博物馆换了讲解器，押金怎样归还'),false);
 assert.equal(matcher.matches('博物馆讲解器，先归还的相机要入柜'),false);
 const stock=compileSearchQuery('仓库清点库存');
 assert.equal(stock.matches('库存总有差异，仓库每周怎样清点'),true);
 assert.equal(stock.matches('库存总有差异，仓库每周怎样清点灯具'),false);
});

test('归还类搜索接受同场所的口语交还方式，拒绝分句借用其他物品的动作',()=>{
 const sample=topicSamples[0],rule=compileSearchQuery(sample.name);
 assert.equal(rule.minimumVersion,10);
 assert.deepEqual(sample.unrelated.filter(rule.matches),[]);
 assert.deepEqual(sample.related.filter(rule.matches),sample.related);
 const theatre=compileSearchQuery('剧院 耳机 归还');
 assert.equal(theatre.matches('剧院闭场前把借用耳机交还柜台'),true);
 assert.equal(theatre.matches('剧院闭场时耳机借完了，展厅请把讲解器交还'),false);
});

test('长目标的前置故障对象能生成查询，资料部位的口语表达仍须与修补相连',()=>{
 const sample=topicSamples[1];
 const plan=(industry,goal)=>searchPlan({industry,goal,name:`${industry} · ${goal}`,method:'行业词库'},'xhs',1);
 const [query]=plan(sample.industry,sample.goal);
 assert.ok(query?.startsWith(sample.industry)&&query.includes('图书')&&query.endsWith('修补'));
 for(const text of [query,sample.name]){
  const rule=compileSearchQuery(text);
  assert.equal(rule.minimumVersion,10);
  assert.deepEqual(sample.related.filter(rule.matches),sample.related);
  assert.deepEqual(sample.unrelated.filter(rule.matches),[]);
  assert.equal(rule.matches('图书馆的墙面破了，管理员怎么修补'),false);
  assert.equal(rule.matches('图书馆的书页破了，管理员怎么修补桌面'),false);
 }
 assert.ok(specificPlanQueries('体育馆','想知道体育馆工作人员发现橱柜松动时怎样检修并登记').includes('体育馆橱柜松动检修'));
 assert.deepEqual(plan('体育馆','想了解体育馆工作人员遇到具体情况时怎样核对并登记'),[]);
 assert.ok(plan('售后点','发现手机破损时怎样换机').some(text=>text.includes('手机')&&text.includes('换机')));
});
