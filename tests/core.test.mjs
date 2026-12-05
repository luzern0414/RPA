import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {allowedURL,partitionFor,commentKey,verifyReply} from '../src/policy.mjs';
import {Store} from '../src/store.mjs';

test('platform URL validation prevents local network and deceptive hosts',()=>{
 assert.equal(allowedURL('https://www.xiaohongshu.com/explore/abc','xhs').hostname,'www.xiaohongshu.com');
 for(const url of ['http://127.0.0.1/','https://www.douyin.com.evil.test','file:///C:/Windows/','https://user:pass@www.douyin.com']) assert.throws(()=>allowedURL(url,'douyin'));
 assert.throws(()=>allowedURL('https://www.douyin.com','xhs'));
});
test('account partitions are isolated and temporary sessions never persist',()=>{
 assert.notEqual(partitionFor({id:'one',temporary:false}),partitionFor({id:'two',temporary:false}));
 assert.match(partitionFor({id:'one',temporary:false}),/^persist:/);
 assert.doesNotMatch(partitionFor({id:'one',temporary:true}),/^persist:/);
});
test('comment identity includes platform and original content',()=>{
 assert.notEqual(commentKey('xhs','post1','c1'),commentKey('xhs','post2','c1'));
 assert.notEqual(commentKey('xhs','post1','c1'),commentKey('douyin','post1','c1'));
});
test('reply confirmation requires a new ID, matching parent, author and text',()=>{
 const draft={text:'感谢分享',commentId:'parent',accountId:'me',beforeIds:['old']};
 const row={id:'new',parent_id:'parent',author_id:'me',text:'感谢分享'};
 assert.equal(verifyReply(draft,[row]).status,'confirmed');
 for(const change of [{id:'old'},{parent_id:'other'},{author_id:'someone'},{text:'其他文字'}]) assert.equal(verifyReply(draft,[{...row,...change}]).status,'unknown');
 assert.equal(verifyReply({...draft,accountId:null},[row]).status,'unknown');
});
test('sending ledger survives restart and does not silently become retryable',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'luz-rpa-test-'));
 const s=await Store.open(dir);await s.setDraft({id:'d1',status:'sending',text:'测试',profileId:'p1'});
 const again=await Store.open(dir);assert.equal(again.data.drafts[0].status,'unknown');
 assert.equal(again.data.drafts[0].text,'测试');
 await fs.rm(dir,{recursive:true,force:true});
});
