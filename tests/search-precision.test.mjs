import test from 'node:test';
import assert from 'node:assert/strict';
import {titleMatcher} from '../src/search-experience.mjs';
import {compileSearchQuery,MATCH_VERSION} from '../src/search-query.mjs';
import {evaluatePrecision} from './search-precision.fixture.mjs';
test('short compound searches require their subject and operation while retaining specific titles in different word order',()=>{
  assert.deepEqual(evaluatePrecision(titleMatcher).errors,[]);
});

test('合伙人检索依据候选角色承担的职责，不拼接其他人员、产品或话题',()=>{
 const tech=compileSearchQuery('技术合伙人');
 for(const title of ['找技术合伙人，开发App','想找一位懂技术的合伙人','寻找负责技术研发的联合创始人',
  '新的合伙人负责技术开发，市场由我负责','报名条件和分工 #技术合伙人'])assert.equal(tech.matches(title),true,title);
 for(const title of ['招募合伙人，合伙人优先考虑技术过硬的厨师','招募合伙人｜你有客户，我有技术',
  '招销售合伙人，我负责技术研发','技术研发遇到瓶颈 #技术 #合伙人','合伙人负责技术培训的签到'])assert.equal(tech.matches(title),false,title);
 assert.equal(tech.matchesPost({title:'我们的技术',description:'合伙人需要自带客户'}),false);
 assert.equal(compileSearchQuery('技术 合伙人').matchesPost({title:'我们的技术',description:'合伙人需要自带客户'}),false);
 assert.equal(compileSearchQuery('技术 合伙人').matches('寻找懂技术的合伙人'),true);
 assert.equal(compileSearchQuery('找负责技术的合伙人').matches('创业公司正在找技术合伙人'),true);
 assert.equal(compileSearchQuery('找负责技术的合伙人').matches('招合伙人，我负责技术'),false);
 assert.equal(compileSearchQuery('找技术合伙人做软件').matches('找负责技术的合伙人，做管理软件'),true);
 assert.equal(compileSearchQuery('找技术合伙人做软件').matches('找负责技术的合伙人，开发硬件'),false);
 assert.equal(compileSearchQuery('产品合伙人').matches('一位技术合伙人分享软件产品开发经验'),false);
 assert.equal(compileSearchQuery('产品合伙人').matches('我们正在找负责产品规划的合伙人'),true);
 assert.equal(compileSearchQuery('运营联合创始人').matches('联合创始人主要负责运营管理'),true);
 assert.equal(compileSearchQuery('运营联合创始人').matches('合伙人主要负责运营管理'),false);
 assert.equal(compileSearchQuery('运营联合创始人').matches('另一位合伙人负责运营管理，联合创始人负责销售'),false);
 assert.equal(compileSearchQuery('销售合伙人').matches('销售增长了，公司在找技术合伙人'),false);
 assert.equal(tech.minimumVersion,MATCH_VERSION);
});

test('预约冲突的口语用法保留门店、约客和时间碰撞三个概念',()=>{
  const match=titleMatcher('美容院预约总冲突');
  for(const title of ['美容店约客总撞时间','美容院约客撞期怎么调','美容院的预约时间撞车怎么办'])assert.equal(match(title),true,title);
  for(const title of ['汽车美容店约客总撞时间','美容院预约流程混乱','医院约客总撞时间','美容院店主赶去约客途中撞车','美容院预约准时，停车场里两车相撞'])assert.equal(match(title),false,title);
});
