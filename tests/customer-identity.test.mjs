import {test} from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {resolveCustomerIdentity} from '../src/customer-identity.mjs';
import {normalizeComment} from '../src/mediacrawler.mjs';
import {mergeComments} from '../src/collection.mjs';
import {inspectSocial} from '../src/social-dom.mjs';
import {Acquisition} from '../src/acquisition.mjs';

const xuid = '5AbCdEf0123456789AbCdEf0';
const profile = id => `https://www.xiaohongshu.com/user/profile/${id}`;
const lead = (extra = {}) => ({id: 'L1', platform: 'xhs', postId: 'xhs:post', commentId: 'comment-c1', ...extra});
const comment = (extra = {}) => ({id: 'comment-c1', postId: 'xhs:post', text: '原文', ...extra});
const merge = (old, fresh) => mergeComments(old ? [old] : [], [fresh], {postId:'xhs:post', profileId:'operator', capturedAt:'2026-11-30T00:00:00Z'})[0];

test('小红书 24 位用户 ID 合并大小写并生成标准主页，公开号来自明确字段', () => {
  const id = xuid.toLowerCase();
  const identity = resolveCustomerIdentity(lead({authorURL: profile(xuid) + '?xsec_token=test#top'}), comment({author_id: id, red_id: '00112233'}));
  assert.deepEqual(identity, {id: `xhs:${id}`, platform:'xhs', authorId:id, xhsUserId:id, xhsNumber:'00112233', authorURL:profile(id)});
  assert.equal(resolveCustomerIdentity(lead({authorId:xuid})).xhsNumber, null);
  assert.equal(resolveCustomerIdentity(lead({authorURL:'/user/profile/u1/'})).id, 'xhs:u1');
  assert.equal(resolveCustomerIdentity(lead({authorURL:'//www.xiaohongshu.com/user/profile/u1'})).id, 'xhs:u1');
});

test('不同平台及不同大小写 sec_uid 单列，短的明示作者 ID 可以复用', () => {
  const dy = {id:'d', platform:'douyin', authorURL:'https://www.douyin.com/user/MS4Cool-Reader?from=search', red_id:'ignore'};
  assert.deepEqual(resolveCustomerIdentity(dy), {id:'douyin:MS4Cool-Reader', platform:'douyin', authorId:'MS4Cool-Reader', xhsUserId:null, xhsNumber:null, authorURL:'https://www.douyin.com/user/MS4Cool-Reader',douyinNumber:null});
  assert.equal(resolveCustomerIdentity({...dy, authorURL:null, authorId:'ms4Cool-Reader'}).id, 'douyin:ms4Cool-Reader');
  assert.notEqual(resolveCustomerIdentity(lead({authorId:'reader'})).id, resolveCustomerIdentity({...dy, authorURL:null, authorId:'reader'}).id);
});

test('昵称、手机号式昵称、公开号、评论编号、采集账号和自指占位均不作为客户主键', () => {
  const rows = ['1','2'].map(id => resolveCustomerIdentity(lead({id, author:'相同昵称', accountId:'operator', profileId:'operator', xhsNumber:'RED-09'}), comment({user:'同名', native_id:'c1'})));
  assert.deepEqual(rows.map(value => value.id), ['lead:1', 'lead:2']);
  assert.ok(rows.every(value => value.authorId === null && value.xhsNumber === 'RED-09'));
  for (const authorId of ['null','undefined','unknown','anonymous','self','0','000000000000000000000000','dom:fixture:abc','comment-c1','c1','游客昵称','a/b','K','user_id','anonymous-user']) {
    assert.equal(resolveCustomerIdentity(lead({authorId})).id, 'lead:L1', authorId);
  }
});

test('跨平台、非主页、凭据、异常协议或多个标识冲突时不拼接作者资料', () => {
  for (const authorURL of [
    'https://evil.example/user/profile/reader', 'https://xiaohongshu.com.evil.example/user/profile/reader',
    'https://www.douyin.com/user/reader', 'https://www.xiaohongshu.com/explore/reader', 'https://cdn.xiaohongshu.com/user/profile/reader',
    'https://u@example.xiaohongshu.com/user/profile/reader', 'http://www.xiaohongshu.com/user/profile/reader',
    'https://www.xiaohongshu.com:8443/user/profile/reader', '/user/profile/self', '/user/profile/a%2Fb', '/user/profile/a/followers',
    'javascript:alert(1)', profile('other')
  ]) {
    const value = resolveCustomerIdentity(lead({authorId:'reader', authorURL, xhsNumber:'number'}));
    assert.deepEqual([value.id, value.authorId, value.authorURL, value.xhsNumber], ['lead:L1',null,null,null], authorURL);
  }
  for (const other of [comment({author_id:'different'}), comment({id:'comment-c2', author_id:'reader'}), comment({platform:'douyin', author_id:'reader'}), comment({postId:'xhs:another', author_id:'reader'})]) {
    assert.equal(resolveCustomerIdentity(lead({authorId:'reader'}), other).id, 'lead:L1');
  }
});

test('原生评论只消费当前评论作者字段，回复目标与认证账号的标识不能混入', () => {
  const x = normalizeComment('xhs', {id:'c1', content:'文字', user_info:{user_id:xuid, nickname:'小王', red_id:'RED-99'}, target_comment:{id:'target', user_info:{user_id:'wrong',red_id:'WRONG'}}}, 'root');
  assert.equal(x.author_id, xuid.toLowerCase());
  assert.equal(x.red_id, 'RED-99');
  assert.equal(x.author_url, profile(xuid.toLowerCase()));
  const missing = normalizeComment('xhs', {id:'c1', content:'文字', red_id:'not-author', user_info:{nickname:'一个昵称'}, accountId:'self', target_comment:{user_info:{user_id:'parent'}}});
  assert.deepEqual([missing.author_id, missing.author_url, missing.red_id], [null,null,null]);
  const dy = normalizeComment('douyin', {cid:'c', text:'文字', user:{sec_uid:'MS4Keeper',uid:'54321',short_id:'555',red_id:'ignored'}});
  assert.deepEqual([dy.author_id, dy.author_url, dy.red_id], ['MS4Keeper','https://www.douyin.com/user/MS4Keeper',null]);
});

test('同条评论多次采集的空字段不覆盖已知标识或公开号，明确的昵称变更仍能更新', () => {
  const first = merge(null, comment({author:'旧昵称',author_id:xuid,red_id:'001234'}));
  const sparse = merge(first, comment({author:'未显示昵称',author_id:null,author_url:'  ',red_id:''}));
  assert.deepEqual([sparse.author,sparse.author_id,sparse.author_url,sparse.red_id], ['旧昵称', xuid.toLowerCase(),profile(xuid.toLowerCase()),'001234']);
  const renamed = merge(sparse, comment({author:'新昵称',author_url:profile(xuid)}));
  assert.deepEqual([renamed.author,renamed.author_id,renamed.red_id], ['新昵称',xuid.toLowerCase(),'001234']);
});

test('同一条评论出现互斥作者或来源错误时隔离，后续重复采集不会把两个人合在一起', () => {
  const first = merge(null, comment({author:'甲',author_id:'reader-a',red_id:'number-a'}));
  const conflict = merge(first, comment({author:'乙',author_id:'reader-b',red_id:'number-b'}));
  assert.deepEqual([conflict.author_id,conflict.author_url,conflict.red_id,conflict.author_identity_conflict], [null,null,null,true]);
  const next = merge(conflict, comment({author_id:'reader-b'}));
  assert.equal(resolveCustomerIdentity(lead({authorId:'reader-a'}),next).id, 'lead:L1');
  assert.equal(merge(first, comment({postId:'douyin:post',author_id:'reader-b'})).author_id, 'reader-a');
  const weak = merge(first, comment({author:'另一个读者',red_id:'not-verified'}));
  assert.equal(weak.red_id, 'number-a');
});

test('重新分析同一线索时保留原留言作者与小红书号，冲突单列并保留原回复验核依据', async () => {
  const text = '这个软件有试用账号吗？';
  const post = {id:'xhs:post', platform:'xhs', profileId:'operator', campaignIds:[], comments:[]};
  const state = {posts:[post], leads:[], campaigns:[], jobs:[]};
  const service = {store:{data:{acquisition:state},save:async()=>{}},changed(){},config:{acquisition:{analysisBatchSize:2}},
    ai:{complete:async()=>({model:'fixture',finishReason:'stop',message:{content:JSON.stringify({items:[{row:1,intent:'需要了解',quote:'试用账号'}]})}})}};
  const acquisition = new Acquisition(service);
  const analyze = async fields => {
    post.comments = [comment({text,...fields})];
    delete post.analysisResults;
    await acquisition.analyze(post);
    assert.equal(state.leads.length, 1);
    return state.leads[0];
  };
  const first = await analyze({author:'原留言作者',author_id:xuid,red_id:'PUBLIC-01'});
  const id = first.id;
  assert.deepEqual([first.author, first.authorId, first.xhsNumber], ['原留言作者', xuid.toLowerCase(), 'PUBLIC-01']);
  const sparse = await analyze({author:'未显示昵称',author_id:null,author_url:null,red_id:''});
  assert.deepEqual([sparse.id,sparse.author,sparse.authorId,sparse.xhsNumber], [id,'原留言作者',xuid.toLowerCase(),'PUBLIC-01']);
  const conflict = await analyze({author:'另一个作者',author_id:'different',red_id:'PUBLIC-02'});
  assert.equal(conflict.author_identity_conflict, true);
  assert.deepEqual([conflict.id,conflict.author,conflict.authorId,conflict.xhsNumber], [id,'原留言作者',xuid.toLowerCase(),null]);
  assert.equal(resolveCustomerIdentity(conflict,post.comments[0]).id, 'lead:' + id);
});

test('浏览器限于本条作者节点，忽略回复对象、嵌套作者及跨站链接', async t => {
  const bundled = await access(chromium.executablePath()).then(() => true, () => false);
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => path.join(root,'Microsoft','Edge','Application','msedge.exe'));
  const available = await Promise.all(edge.map(file => access(file).then(() => file, () => null)));
  if (!bundled && !available.some(Boolean)) return t.skip('需要本机安装 Chromium 或 Edge');
  const browser = await chromium.launch(bundled ? {channel:'chromium'} : {executablePath:available.find(Boolean)});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  await page.setContent(`<nav><a href="/user/profile/operator">我</a></nav><main class="content">
    <div class="comment-item" data-comment-id="root"><div class="content"><a class="user-name" href="/user/profile/mentioned">回复对象</a><span class="note-text">主留言</span></div>
      <div class="comment-item" data-comment-id="child"><div class="author-wrapper"><a class="name" data-red-id="RED-CHILD" href="/user/profile/${xuid}">读者</a></div><span class="note-text">子留言</span></div></div>
    <div class="comment-item" data-comment-id="bad"><a class="user-name" href="https://other.example/user/profile/wrong">同名</a><span class="note-text">另一条</span></div></main>`);
  const rows = (await page.evaluate(inspectSocial, {platform:'xhs'})).comments;
  assert.deepEqual(rows.map(value => [value.id,value.author_id,value.red_id]), [['root',null,null],['child',xuid.toLowerCase(),'RED-CHILD'],['bad',null,null]]);
});
