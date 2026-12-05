import {test} from 'node:test';
import assert from 'node:assert/strict';
import {categoryInput, categoryOptions, classifyCategoryBatch} from '../src/acquisition-categories.mjs';

function fakeModel(reply) {
  return {
    async complete(messages, options) {
      const request = JSON.parse(messages[1].content);
      const result = typeof reply === 'function' ? reply(request, options, messages) : reply;
      return {message: {content: JSON.stringify(result)}, model: 'test-model', finishReason: 'stop'};
    }
  };
}

test('帖子与线索的中文选项与筛选合同一致', () => {
  assert.deepEqual(categoryOptions, {
    posts: ['产品介绍', '问题解决', '营销推广', '测评对比', '案例分享', '经验科普', '需求求助', '行业资讯', '其他内容'],
    leads: ['了解产品', '方案咨询', '价格咨询', '选型比较', '预约试用', '购买下单', '定制开发', '售后咨询', '其他意向']
  });
  assert.throws(() => categoryInput('toString', {}), {code: 'invalid_category_kind'});
});

test('只将可归属给作品的标题与描述作为原文，忽略整页快照和检索、账号数据', () => {
  const post = {
    title: '库存差异怎么核对', summary: '按门店导出库存流水，核对上次盘点后的变更。', source: 'MediaCrawler',
    author: '测试作者', profileId: 'private-profile-id', keywords: ['低价招代理'],
    text: '整页正文\n评论区\n顾客留言：我想买这套', comments: [{text: '顾客留言：我想买这套'}]
  };
  const input = categoryInput('posts', post);
  assert.equal(input.source, `${post.title}\n${post.summary}`);
  assert.equal(input.context, '');
  assert.match(input.fingerprint, /^[\da-f]{64}$/);
  assert.deepEqual(categoryInput('posts', {...post, text: '另一页评论', profileId: 'different', keywords: []}), input);
  assert.notEqual(categoryInput('posts', {...post, summary: '新一期维修记录'}).fingerprint, input.fingerprint);
  assert.equal(categoryInput('posts', {...post, title: post.summary}).source, post.summary);
});

test('网页读取的卡片跳过作者、互动数与界面占位文字', () => {
  const card = {source: '网页读取', title: '门店上架步骤\n示例账号\n52', summary: '门店上架步骤\n示例账号\n52'};
  assert.equal(categoryInput('posts', card).source, '门店上架步骤');
  for (const title of ['查看作品', '未显示标题', '抖音 - 记录美好生活', '小红书 - 你的生活兴趣社区', '']) {
    const input = categoryInput('posts', {...card, title, text: '评论：我已经下单'});
    assert.equal(input.source, '');
  }
  assert.equal(categoryInput('posts', {title: '查看作品', text: '整页评论', keywords: ['采购设备']}).source, '');
  assert.equal(categoryInput('posts', {title: '测试作者', author: '测试作者', source: '网页读取'}).source, '');
  assert.equal(categoryInput('posts', {title: '退货流程 - 小红书'}).source, '退货流程');
});

test('最新搜索引擎可与摘要来源不同，结构化多行 caption 和指定元素正文保留换行', () => {
  const title = '门店上架步骤';
  const caption = '如何上架新品\n先在后台填写名称。\n最后保存并扫码核对。';
  const rawCard = `${title}\n示例账号\n2天前\n1.8万`;
  assert.equal(categoryInput('posts', {source: 'MediaCrawler', title: caption}).source, caption);
  assert.equal(categoryInput('posts', {source: 'MediaCrawler', title: caption, summary: caption}).source, caption);
  for (const summarySource of ['MediaCrawler', '作品卡正文']) {
    assert.equal(categoryInput('posts', {source: '网页读取', title, summary: caption, summarySource}).source, title + '\n' + caption);
  }
  assert.equal(categoryInput('posts', {source: 'MediaCrawler', title, summary: rawCard, summarySource: '网页读取'}).source, title);
  assert.equal(categoryInput('posts', {source: 'MediaCrawler', title, summary: rawCard}).source, title);
});

test('标题按其独立采集来源使用，搜索卡片不能充当标题，封面占位不构成帖子原文', () => {
  const caption = '库存应用\n支持出入库与批次追踪';
  for (const titleSource of ['MediaCrawler', '作品卡正文']) {
    assert.equal(categoryInput('posts', {source: '网页读取', titleSource, title: caption}).source, caption);
  }
  const card = {source: 'MediaCrawler', titleSource: '搜索卡片', title: '测试昵称 987'};
  assert.equal(categoryInput('posts', card).source, '');
  assert.equal(categoryInput('posts', {...card, summary: caption, summarySource: '作品卡正文'}).source, caption);
  assert.equal(categoryInput('leads', {comment: '这个呢'}, {post: card}).context, '');
  assert.equal(categoryInput('posts', {titleSource: '作品封面', title: '库存应用\n测试昵称'}).source, '库存应用');
  assert.equal(categoryInput('posts', {titleSource: '作品封面', title: '视频封面'}).source, '');
});

test('线索只引用本人留言，相关帖名与父评论用于消歧和指纹更新', () => {
  const record = {comment: '这个怎么收费？', need: '我要采购', author: '用户甲', authorId: '1234', replyText: '假设的回复', intent: '明确需求'};
  const post = {title: '预约系统演示', summary: '详情', text: '含整页评论'};
  const parent = {text: '这里说的是连锁门店版', author: '父评论作者'};
  const input = categoryInput('leads', record, {post, parent});
  assert.equal(input.source, record.comment);
  assert.ok(input.context.includes(post.title));
  assert.ok(input.context.includes(parent.text));
  assert.doesNotMatch(input.context, /详情|整页评论|用户甲|父评论作者|1234/);
  assert.deepEqual(categoryInput('leads', {...record, intent: '需要了解', author: '另一个名字'}, {post, parent: parent.text}), input);
  assert.notEqual(categoryInput('leads', record, {post, parent: '这里说的是单店版'}).fingerprint, input.fingerprint);
  assert.notEqual(categoryInput('leads', record, {post: {title: '其他产品'}, parent}).fingerprint, input.fingerprint);
  assert.equal(categoryInput('leads', {comment: null, need: '想买'}, {post, parent}).source, '');
});

test('输入限制单条长度，长文本两端保留且不拆开字符', () => {
  const long = '前段' + '💡'.repeat(6000) + '尾段暂不购买';
  const input = categoryInput('leads', {comment: long}, {post: {title: long}, parent: long});
  assert.ok(input.source.length <= 3000 && input.context.length <= 1200);
  assert.ok(input.source.startsWith('前段') && input.source.endsWith('尾段暂不购买'));
  assert.equal(input.source.isWellFormed(), true);
  assert.equal(input.context.isWellFormed(), true);
});

test('所有长文引文必须完整落在同一段真实节选，截断标记也不能当作其他类的证据', async () => {
  const comment = '首先请介绍应用功能'.repeat(220) + '末尾是额外的问题'.repeat(150);
  const inputs = Array.from({length: 3}, () => categoryInput('leads', {comment}));
  const split = inputs[0].source.indexOf('\n…\n');
  assert.ok(split > 0);
  const partialMarker = inputs[0].source.slice(split + 1, split + 7);
  const response = {items: [
    {row: 1, label: '了解产品', quote: partialMarker}, {row: 2, label: '其他意向', quote: '…'},
    {row: 3, label: '了解产品', quote: '请介绍应用功能'}
  ]};
  const results = await classifyCategoryBatch(fakeModel(response), 'leads', inputs);
  assert.deepEqual(results.map(value => value?.evidence ?? null), [null, null, '请介绍应用功能']);
});

test('批量结果按原行号归位，空行不出站，短句整句与其他类均可验证', async () => {
  const abort = new AbortController();
  const inputs = ['这个怎么收费？', '', '我要先约演示', '我路过而已'].map(comment => categoryInput('leads', {comment}));
  const ai = fakeModel(({kind, items}, options) => {
    assert.equal(kind, 'leads');
    assert.equal(options.json, true);
    assert.equal(options.signal, abort.signal);
    assert.ok(options.maxTokens > 0);
    assert.deepEqual(items.map(({row, source, wholeAllowed}) => [row, source, wholeAllowed]), [[1, '这个怎么收费？', true], [3, '我要先约演示', true], [4, '我路过而已', true]]);
    assert.ok(items.every(item => !('fingerprint' in item)));
    return {items: [
      {row: 4, label: '其他意向', whole: true}, {row: '3', label: '预约试用', evidence: '约演示'},
      {row: 2, label: '了解产品', whole: true}, {row: 1, label: '价格咨询', quote: '怎么收费'}
    ]};
  });
  assert.deepEqual(await classifyCategoryBatch(ai, 'leads', inputs, abort.signal), [
    {label: '价格咨询', evidence: '怎么收费', model: 'test-model'}, null,
    {label: '预约试用', evidence: '约演示', model: 'test-model'}, {label: '其他意向', evidence: '我路过而已', model: 'test-model'}
  ]);
  assert.deepEqual(await classifyCategoryBatch(null, 'leads', [inputs[1]]), [null]);
  assert.deepEqual(await classifyCategoryBatch(null, 'posts', []), []);
});

test('重复、越界、错类、错引、缺行与非法 whole 各自隔离', async () => {
  const long = '麻烦发一下产品资料'.repeat(16);
  const inputs = ['有无演示', '一次多少钱？', '推荐哪套', '不清楚这个用途', '帮我安排演示', long, '是否支持预约', '付费链接请发我', '请给报价', '已经买完'].map(comment =>
    categoryInput('leads', {comment}, {parent: '这段话只有父评论里才有'}));
  const response = {items: [
    {row: 1, label: '预约试用', whole: true}, {row: '1', label: '预约试用', whole: true},
    {row: 2, label: '价格咨询', quote: '这段话只有父评论里才有'}, {row: 3, label: '产品介绍', whole: true},
    {row: 5, label: '预约试用', quote: '安排演示'}, {row: 11, label: '价格咨询', whole: true},
    {row: '04', label: '其他意向', whole: true}, {row: 6, label: '了解产品', whole: true},
    {row: 7, label: '方案咨询', quote: ''}, {row: 8, label: '购买下单', whole: 'true'},
    {row: 9, label: '价格咨询', quote: '给报价'}, {row: 10, label: '购买下单', whole: true, quote: '伪造'}
  ]};
  const results = await classifyCategoryBatch(fakeModel(response), 'leads', inputs);
  assert.deepEqual(results.map(value => value?.evidence ?? null), [null, null, null, null, '安排演示', null, null, null, '给报价', null]);
});

test('询价、试用、条件句、否定、引用与卖方邀约不能充作买方下单证据', async () => {
  const comments = [
    '我想买多少', '怎么收费可以试用吗', '我暂时不打算购买，只想了解价格。', '先试用，如果合适就下单。',
    '他说“我要下单”，我只是想看看。', '想购买的联系我，我这边有现货。', '我不需要试用，请发付款链接，我今天下单。',
    '我要订两套，麻烦开单。', 'Can I try a demo first?', '我已经订过了，现在要申请退款。'
  ];
  const inputs = comments.map(comment => categoryInput('leads', {comment}));
  const ai = fakeModel(({items}) => ({items: items.map(({row}) => ({row, label: '购买下单', whole: true}))}));
  const results = await classifyCategoryBatch(ai, 'leads', inputs);
  assert.deepEqual(results.map(item => item?.label ?? null), [null, null, null, null, null, null, '购买下单', '购买下单', null, null]);
});

test('关注收藏、引用的广告话术与防骗举例不能作为作者营销证据', async () => {
  const titles = ['有用记得点赞收藏', '广告识别：遇到“私信我下单”要当心。', '本店开业限时八折，欢迎到店选购。', '两款打印机实际耗材费用对比'];
  const inputs = titles.map(title => categoryInput('posts', {title}));
  const response = {items: [
    {row: 1, label: '营销推广', whole: true}, {row: 2, label: '营销推广', quote: '私信我下单'},
    {row: 3, label: '营销推广', quote: '本店开业限时八折'}, {row: 4, label: '测评对比', quote: '实际耗材费用对比'}
  ]};
  const results = await classifyCategoryBatch(fakeModel(response), 'posts', inputs);
  assert.deepEqual(results.map(item => item?.label ?? null), [null, null, '营销推广', '测评对比']);
});

test('购买证据区分请求与商品名、第三方原话和未决定的购买，支持明确的口语订货', async () => {
  const samples = [
    ['有折扣吗？', '有折扣吗？'], ['我想试试看', '我想试试看'], ['我想买这个，请报价', '我想买这个'],
    ['他说“我要买”，我想核对一下再下单', '我要买'], ['我明天付款，请给我留两套库存系统', '库存系统'],
    ['这款我要了，收款码发我', '收款码发我'], ['我不要试用了。麻烦给我寄两盒', '给我寄两盒']
  ];
  const inputs = samples.map(([comment]) => categoryInput('leads', {comment}));
  const response = {items: samples.map(([,quote], index) => ({row: index + 1, label: '购买下单', quote}))};
  const results = await classifyCategoryBatch(fakeModel(response), 'leads', inputs);
  assert.deepEqual(results.map(value => value?.label ?? null), [null, null, null, null, null, '购买下单', '购买下单']);
});

test('行业标签、明确否定的私信下单不支持营销分类，真实优惠与科普仍正常返回', async () => {
  const samples = [
    ['会员管理如何结算？ #软件行业', '营销推广', '#软件行业'], ['请勿私信购买，警惕陌生链接', '营销推广', '私信购买'],
    ['本周购买享首单优惠，别忘记收藏', '营销推广', '享首单优惠'], ['遇到虚假促销的三种应对方法', '问题解决', '三种应对方法']
  ];
  const inputs = samples.map(([title]) => categoryInput('posts', {title}));
  const response = {items: samples.map(([,label,quote], i) => ({row: i + 1, label, quote}))};
  const results = await classifyCategoryBatch(fakeModel(response), 'posts', inputs);
  assert.deepEqual(results.map(value => value?.label ?? null), [null, null, '营销推广', '问题解决']);
});

test('HTTP 与取消错误可识别，格式异常留给上层重试', async () => {
  const inputs = [categoryInput('posts', {title: '设备使用说明'})];
  const providerError = Object.assign(new Error('AI 接口 HTTP 429'), {code: 'ai_http_error'});
  const failed = {async complete() { throw providerError; }};
  await assert.rejects(classifyCategoryBatch(failed, 'posts', inputs), error => error === providerError);
  const missing = {async complete() { return {message: {content: ''}, finishReason: 'length'}; }};
  await assert.rejects(classifyCategoryBatch(missing, 'posts', inputs), {code: 'ai_truncated'});
  await assert.rejects(classifyCategoryBatch(fakeModel({wrong: []}), 'posts', inputs), {code: 'ai_format'});
  const nonJson = {async complete() { return {message: {content: '只有纯文本'}}; }};
  await assert.rejects(classifyCategoryBatch(nonJson, 'posts', inputs), {code: 'ai_format'});
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(classifyCategoryBatch(null, 'posts', inputs, abort.signal), {name: 'AbortError'});
});
