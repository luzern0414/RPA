import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import defaults from '../config/config.json' with {type: 'json'};
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import {generateReply} from '../src/reply-style.mjs';
import {commentKey} from '../src/policy.mjs';
import {postIdentity} from '../src/collection.mjs';

const noteId = '00112233445566778899aabb';
const url = 'https://www.xiaohongshu.com/explore/' + noteId;
const profileId = 'account-a';
const otherProfile = 'account-b';
const owner = 'fixture-owner';
const freshReply = '那页蓝色标签翻起来挺方便。';

function model({route = () => '{"category":"casual"}', write = () => freshReply} = {}) {
  const routes = [], writes = [];
  return {
    routes, writes, status: () => ({configured: true}),
    async complete(messages, options) {
      const input = JSON.parse(messages[1].content);
      const calls = options.json ? routes : writes;
      calls.push(input);
      const content = (options.json ? route : write)(input, calls.length);
      return {message: {content}, model: 'fixture-model', provider: 'fixture'};
    }
  };
}

async function freshStore(t,platform='xhs') {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rpa-reply-library-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const store = await Store.open(dir);
  store.data.profiles = [profileId, otherProfile].map(id => ({id, name: id, platform}));
  await store.save();
  return store;
}

function serviceFor(store, ai, browser = {}, creatorDriver) {
  const service = new RpaService(store, browser, defaults, {creatorDriver});
  Object.defineProperty(service, 'ai', {value: ai});
  return service;
}

function comment(id, text, authorId = 'reader', parent = null) {
  return {id, native_id: id, text, author: '同名读者', author_id: authorId, parent_id: parent, replySelector: '#reply'};
}

test('router retries a malformed classification once, honors skip and stops when the second result is invalid', async () => {
  const input = {comment: '这一页的蓝色标签挺显眼。', scene: 'other', category: 'humor', parent: '手账里的小记号'};
  const repaired = model({route: (_, n) => n === 1 ? '{"category":' : '{"category":"casual"}'});
  const draft = await generateReply(repaired, input);
  assert.equal(draft.category, 'casual');
  assert.equal(draft.text, freshReply);
  assert.equal(repaired.routes.length, 2);
  assert.equal(repaired.writes[0].原评论, input.comment);
  assert.equal(repaired.writes[0].上文, input.parent);
  assert.equal(repaired.writes[0].类别, '闲聊');
  const invalid = model({route: (_, n) => n === 1 ? '无效数据' : '{"category":"missing"}'});
  await assert.rejects(generateReply(invalid, input), {code: 'reply_routing'});
  assert.equal(invalid.routes.length, 2);
  assert.equal(invalid.writes.length, 0);
  const skip = model({route: () => '{"category":"skip"}'});
  const skipped = await generateReply(skip, {comment: '请别回复了。'});
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.text, '');
  assert.equal(skip.writes.length, 0);
});

test('routing validates reader intent then applies the selected style using the current two categories', async () => {
  const comment = '刚笑着跟家里说没事，放下电话以后眼泪一直掉。';
  const instruction = '最好写得幽默一点。';
  const ai = model({route: () => JSON.stringify({category:'empathy', alternatives:['humor']})});
  const result = await generateReply(ai, {comment, instruction, category:'humor'});
  assert.equal(result.category, 'casual');
  assert.equal(ai.routes[0].原评论, comment);
  assert.equal(Object.hasOwn(ai.routes[0], '偏好类别'), false);
  assert.equal(Object.hasOwn(ai.routes[0], '本次写作要求'), false);
  assert.equal(ai.writes[0].类别, '闲聊');

  const light = model({route: () => JSON.stringify({category:'casual', alternatives:['humor']})});
  const lightComment = '刚给猫铺好新窝，它转身就睡进了纸箱。';
  assert.equal((await generateReply(light, {comment:lightComment, category:'humor'})).category, 'casual');
  assert.equal((await generateReply(light, {comment:lightComment, category:'product'})).category, 'direct');
  assert.equal((await generateReply(light, {comment:lightComment})).category, 'casual');
});

test('one copied example is rewritten, a repeated recent reply is rejected after a bounded retry', async () => {
  const input = {comment: '我把几页手账贴上了蓝标签。', recent: ['手账里全是蓝色。']};
  const ai = model({write: (p, n) => n === 1 ? p.写法示例[0][1] : freshReply});
  assert.equal((await generateReply(ai, input)).text, freshReply);
  assert.equal(ai.routes.length, 1);
  assert.equal(ai.writes.length, 2);
  assert.ok(ai.writes[1].重写要求);
  const copying = model({write: () => input.recent[0]});
  await assert.rejects(generateReply(copying, input), {code: 'reply_format'});
  assert.equal(copying.writes.length, 2);
});

const manual = {profileId, scene: 'own', category: 'casual', comment: '我给扉页贴了蓝标签。', text: '翻书时一眼就能找到扉页。'};
const preview = {profileId, scene: 'own', category: 'auto', comment: '手账扉页的标签挺显眼。'};

test('selected examples survive restart and stay scoped to their account, scene and routed category', async t => {
  const store = await freshStore(t);
  const ai = model();
  const service = serviceFor(store, ai);
  const sample = await service.call('phrase_save', manual);
  assert.equal(sample.source, 'manual');
  assert.equal((await service.call('phrase_save', manual)).id, sample.id);
  const other = {...manual, profileId: otherProfile, text: '乙账号标记书页的说法。'};
  for (const row of [other, {...manual, scene: 'other', text: '他人作品下的说法。'}, {...manual, category: 'direct', text: '直接回答的说法。'}]) {
    await service.call('phrase_save', row);
  }
  const restarted = serviceFor(await Store.open(store.dir), ai);
  const draft = await restarted.call('reply_preview', preview);
  assert.equal(draft.sampleCount, 1);
  assert.deepEqual(ai.writes.at(-1).本账号范例, [[manual.comment, manual.text]]);
  await restarted.call('reply_preview', {...preview, profileId: otherProfile});
  assert.deepEqual(ai.writes.at(-1).本账号范例, [[other.comment, other.text]]);
  await assert.rejects(restarted.call('phrase_remove', {profileId: otherProfile, sampleId: sample.id}), {code: 'sample_missing'});
  await restarted.call('phrase_remove', {profileId, sampleId: sample.id});
  const reopened = serviceFor(await Store.open(store.dir), ai);
  assert.equal((await reopened.call('reply_preview', preview)).sampleCount, 0);
  assert.deepEqual(ai.writes.at(-1).本账号范例, []);
});

test('a failed write rolls back sample insertion or removal in memory and on disk; the operation can be retried', async t => {
  const store = await freshStore(t);
  const ai = model();
  const service = serviceFor(store, ai);
  function failNextSave() {
    const save = store.save;
    store.save = async function () {
      store.save = save;
      throw Object.assign(new Error('fixture disk error'), {code: 'EIO'});
    };
  }
  const ids = current => (current.data.replySamples || []).map(x => x.id);
  failNextSave();
  await assert.rejects(service.call('phrase_save', manual), {code: 'EIO'});
  assert.deepEqual(ids(store), []);
  assert.deepEqual(ids(await Store.open(store.dir)), []);
  const sample = await service.call('phrase_save', manual);
  const removal = {profileId, sampleId: sample.id};
  failNextSave();
  await assert.rejects(service.call('phrase_remove', removal), {code: 'EIO'});
  assert.deepEqual(ids(store), [sample.id]);
  assert.deepEqual(ids(await Store.open(store.dir)), [sample.id]);
  await service.call('phrase_remove', removal);
  assert.deepEqual(ids(await Store.open(store.dir)), []);
});

test('creator history offers only verified direct owner replies outside the app ledger; selecting and removing changes generation', async t => {
  const store = await freshStore(t);
  const ai = model();
  const roots = ['direct','nested','stranger','sent','uncertain'].map(id => comment(id, '读者留言 ' + id));
  const original = '纸张晾干再贴那枚蓝签。';
  const comments = [...roots, comment('human', original, owner, 'direct'),
    {...comment('grandchild', '回复的是楼里的另一人。', owner, 'stranger-child'), thread_id: 'nested'},
    comment('stranger-reply', '旁人的回复。', 'someone-else', 'stranger'),
    comment('app-id', '平台记录里的回复。', owner, 'sent'),
    comment('app-unconfirmed', '已尝试发送的文字。', owner, 'uncertain')];
  store.data.drafts.push(
    {id:'d1', profileId, key:commentKey('xhs', url, 'sent'), status:'confirmed', replyId:'app-id', text:'本机旧文本'},
    {id:'d2', profileId, key:'old-url-sensitive-key', url:url+'?source=older', commentId:'uncertain', status:'unknown', text:'已尝试发送的文字。'});
  const browser = {async ownedComments(p, id, expand) {
    assert.equal(p.id, profileId);
    assert.equal(id, noteId);
    assert.equal(expand, true);
    return {url, accountId:owner, authorId:owner, comments};
  }};
  const driver = {identity:async () => ({key:'owner-key', name:'作者'}),
    inventory:async () => ({complete:true, total:1, notes:[{id:noteId, title:'纸质手账'}]})};
  const service = serviceFor(store, ai, browser, driver);
  const inbox = await service.call('creator_comments', {profileId, noteId});
  assert.deepEqual(inbox.items.filter(c => c.authorReply).map(c => [c.id, c.authorReply]), [['direct', original]]);
  assert.equal((await service.call('reply_preview', preview)).sampleCount, 0);
  const selected = {...manual, noteId, commentId:'direct', comment:roots[0].text, text:original};
  for (const statement of [{...selected, commentId:'nested'}, {...selected, commentId:'sent'}, {...selected, profileId:otherProfile}, {...selected, scene:'other'}]) {
    await assert.rejects(service.call('phrase_save', statement), {code:'sample_source'});
  }
  const sample = await service.call('phrase_save', selected);
  assert.equal(sample.source, 'history');
  assert.equal((await service.call('reply_preview', preview)).sampleCount, 1);
  assert.deepEqual(ai.writes.at(-1).本账号范例, [[roots[0].text, original]]);
  await service.call('phrase_remove', {profileId, sampleId:sample.id});
  assert.equal((await service.call('reply_preview', preview)).sampleCount, 0);
});

async function leadFixture(t, {uncertain = false, ai = model({route:() => '{"category":"clarify"}'})} = {}) {
  const platform='douyin',url='https://www.douyin.com/video/7000000000001234567';
  const store = await freshStore(t,platform);
  const root = comment('thread', '怎么给两家店排班？');
  const target = {...comment('chosen', '周六也得能改。', 'chosen-author', root.id), thread_id:root.id};
  const decoy = comment('decoy', target.text);
  const page = {url, accountId:owner, comments:[root, decoy, target], capturedAt:new Date().toISOString()};
  const post = {id:postIdentity(platform, url), profileId, platform, url, title:'交接班', comments:structuredClone(page.comments)};
  const lead = {id:'lead', profileId, platform, postId:post.id, commentId:target.id, author:target.author,
    authorId:target.author_id, comment:target.text, status:'待跟进'};
  store.data.acquisition.posts.push(post);
  store.data.acquisition.leads.push(lead);
  const opens = [], submissions = [];
  const read = async () => structuredClone(page);
  const browser = {
    open:async (p, address) => {opens.push([p.id, address]); return read();},
    read, comments:read, preferLatest:async () => ({applied:false}), select:async () => {},
    focusReply:async () => {}, fill:async (_p, text) => ({text}), prepareSubmit:async () => {},
    screenshot:async () => Buffer.from('fixture'),
    async submit(p, button, selected) {
      submissions.push({profileId:p.id, target:selected.id, text:button.text});
      page.comments.push(comment('observed-reply', button.text, owner, uncertain ? decoy.id : selected.id));
      return read();
    }
  };
  const service = serviceFor(store, ai, browser);
  const args = {leadId:lead.id, profileId, confirm:true};
  return {service, store, ai, page, target, root, post, lead, opens, submissions, browser, args};
}

test('confirmed lead_auto_reply generates against the selected comment and its parent, sends exactly once under duplicate requests', async t => {
  const f = await leadFixture(t);
  await assert.rejects(f.service.call('lead_auto_reply', {...f.args, confirm:false}), {code:'confirm_required'});
  assert.equal(f.ai.routes.length, 0);
  assert.equal(f.opens.length, 0);
  const [first, again] = await Promise.allSettled([f.service.call('lead_auto_reply', f.args), f.service.call('lead_auto_reply', f.args)]);
  assert.equal(first.status, 'fulfilled');
  const receipt = first.value;
  assert.equal(receipt.status, 'confirmed');
  assert.equal(receipt.commentId, f.target.id);
  assert.equal(receipt.replyId, 'observed-reply');
  assert.equal(receipt.category, 'direct');
  assert.equal(again.status, 'rejected');
  assert.equal(again.reason.code, 'already_sent');
  assert.deepEqual(f.opens, [[profileId, f.post.url]]);
  assert.deepEqual(f.submissions, [{profileId, target:f.target.id, text:freshReply}]);
  assert.equal(f.ai.writes.length, 1);
  assert.equal(f.ai.writes[0].原评论, f.target.text);
  assert.equal(f.ai.writes[0].上文, f.root.text);
  assert.equal(f.ai.writes[0].作品, f.post.title);
  const persisted = await Store.open(f.store.dir);
  assert.equal(persisted.data.acquisition.leads[0].replyStatus, 'confirmed');
  assert.equal(persisted.data.drafts[0].replyId, receipt.replyId);
});

test('a reply observed on a different parent stays unknown after restart and readback; an older lead cannot replay it', async t => {
  const f = await leadFixture(t, {uncertain:true});
  const receipt = await f.service.call('lead_auto_reply', f.args);
  assert.equal(receipt.status, 'unknown');
  const restarted = serviceFor(await Store.open(f.store.dir), f.ai, f.browser);
  assert.equal(restarted.store.data.acquisition.leads[0].replyStatus, 'unknown');
  assert.equal((await restarted.call('reply_verify', {draftId:receipt.id})).status, 'unknown');
  await assert.rejects(restarted.call('lead_auto_reply', f.args), {code:'already_sent'});
  delete restarted.store.data.acquisition.leads[0].replyStatus;
  restarted.store.data.acquisition.posts[0].url += '?source=refreshed';
  await assert.rejects(restarted.call('lead_auto_reply', f.args), {code:'already_sent'});
  assert.equal(f.submissions.length, 1);
  assert.equal(f.ai.writes.length, 1);
});

for (const field of ['author_id', 'parent_id', 'thread_id']) {
  test('lead_auto_reply detects a known ' + field + ' changing behind an identical display name, id and text', async t => {
    const f = await leadFixture(t);
    f.target[field] = 'changed';
    await assert.rejects(f.service.call('lead_auto_reply', f.args), {code:'target_changed'});
    assert.deepEqual(f.submissions, []);
    assert.deepEqual(f.store.data.drafts, []);
  });
}

test('lead_auto_reply rejects duplicate live target ids and accepts a unique target from an older record without identity fields', async t => {
  const f = await leadFixture(t);
  f.page.comments.push({...f.target});
  await assert.rejects(f.service.call('lead_auto_reply', f.args), {code:'comment_ambiguous'});
  assert.equal(f.submissions.length, 0);
  f.page.comments.pop();
  delete f.lead.authorId;
  const original = f.post.comments.find(c => c.id === f.target.id);
  for (const key of ['author_id','parent_id','thread_id']) delete original[key];
  assert.equal((await f.service.call('lead_auto_reply', f.args)).status, 'confirmed');
  assert.equal(f.submissions.length, 1);
});

test('lead_auto_reply stops before opening the browser when routing declines the selected comment', async t => {
  const f = await leadFixture(t, {ai:model({route:() => '{"category":"skip"}'})});
  await assert.rejects(f.service.call('lead_auto_reply', f.args), {code:'reply_skipped'});
  assert.equal(f.ai.writes.length, 0);
  assert.deepEqual(f.opens, []);
  assert.deepEqual(f.submissions, []);
  assert.deepEqual(f.store.data.drafts, []);
});
