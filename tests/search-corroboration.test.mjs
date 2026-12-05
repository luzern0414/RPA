import test from 'node:test';
import assert from 'node:assert/strict';
import {compileSearchQuery as compile,planningTerms,SearchCandidates} from '../src/search-query.mjs';

test('成本核算可用动宾语序证明，不能拼接分句、话题或两个不同事项',()=>{
 for(const [q,t] of [
  ['餐厅成本核算','餐厅怎样核算每桌的食材成本'],
  ['施工成本核算','工程部核算本月的施工成本'],
  ['运输成本核算','运输队逐车核算柴油成本'],
 ])assert.equal(compile(q).matches(t),true,q);
 for(const t of ['餐厅本周核算工资，降低成本','餐厅核算销售额并压低成本','餐厅核算营收而非成本',
  '餐厅经理核算工资 #成本','餐厅调整成本估算方式','这家工厂核算每批材料成本'])assert.equal(compile('餐厅成本核算').matches(t),false,t);
});

test('疑问句中独立的用什么不应成为内容条件，词内的用和限定对象仍保留',()=>{
 for(const [query,title] of [
  ['冷库温度报警用什么设备','冷库的设备怎样发现温度异常并报警'],
  ['剧院灯光维修 用哪种工具','剧院灯光的维修工具清单'],
  ['仓库盘点用哪款软件','盘点仓库物料的软件选型'],
 ]){
  assert.equal(compile(query).matches(title),true,query);
  assert.deepEqual(planningTerms(query),compile(query).concepts);
 }
 assert.equal(compile('仓库盘点用什么软件').matches('仓库盘点用什么纸张记录'),false);
 assert.ok(compile('食用什么油').concepts.includes('食用'));
 assert.equal(compile('食用什么油').matches('液压油'),false);
 assert.deepEqual(compile('用什么').concepts,[]);
 for(const q of ['机房 有没有 温度计','机房有没有温度计']){
  assert.deepEqual(compile(q).concepts,compile('机房温度计').concepts);
  assert.equal(compile(q).matches('温度计已装入机房'),true);
 }
 assert.ok(compile('没有电源的设备').concepts.includes('没有'));
});

test('作品尾部署名和时间不向关键词提供证据，正常正文中的提及保留',()=>{
 const r=compile('仓库 盘点');
 const raw='春游时随手记录\n@仓库盘点\n3天前';
 assert.equal(r.matches(raw),false);
 assert.equal(r.matchesPost({title:'春游时随手记录',description:raw}),false);
 assert.equal(r.explain(raw).matched,false);
 assert.equal(r.matches('仓库正在盘点\n@出游记录\n3天前'),true);
 assert.equal(r.matches('我去仓库处理 @盘点 提醒'),true);
 assert.equal(r.matches('仓库进货记录 #旧资料\n@盘点\n7月前'),false);
});

test('同一作品的正文能核对复合标签的其余文字时才接纳缺失条件',()=>{
 for(const [q,t] of [
  ['剧院 预约 系统','升级会员系统后可以预约 #剧院会员系统'],
  ['美术馆 温度 报警','温度超过阈值时发送短信报警 #短信报警美术馆'],
  ['仓库 盘点 软件','盘点采用手持软件 #仓库手持软件'],
 ])assert.equal(compile(q).matches(t),true,q);
 const r=compile('剧院 预约 系统');
 for(const t of ['预约会员系统上线 #剧院品牌系统','系统已开放预约 #剧院购物狂欢','预约演示 #剧院会员系统',
  '预约系统配置成功 #剧院超级会员系统周年庆','会员计划明年推出，系统已开放预约 #剧院会员系统',
  '预约和系统使用说明 #剧院门店系统 #门店系统品牌'])assert.equal(r.matches(t),false,t);
 const withRole=compile('招聘 会计');
 assert.equal(withRole.matches('会计岗位说明 #招聘者'),true);
 assert.equal(withRole.matches('花园生活 #招聘者 #会计'),false);
 assert.equal(withRole.matches('会计岗位说明 #品牌招聘者周年庆'),false);
 const c=new SearchCandidates(r);
 c.beginPage();assert.equal(c.observe('one',{titleSource:'搜索卡片',title:'升级会员系统后可以预约 #剧院会员系统'}),null);
 c.beginPage();assert.equal(c.observe('one',{description:'升级会员系统后可以预约 #剧院会员系统'}),true);
 assert.deepEqual(c.quality(),{observedPosts:1,observedMatched:1});
});
