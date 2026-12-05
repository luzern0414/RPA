import test from 'node:test';
import assert from 'node:assert/strict';
import {authorRunResult} from '../scripts/author-run-result.mjs';
test('作者主页验收不把账号未核实算作零候选，也不默许无来源的空结果',()=>{
 const input={batch:{status:'skipped'},source:{session:'unverified'},record:{postIds:[],newPostIds:[]}};
 assert.equal(authorRunResult(input),'not_verified');
 input.batch.status='empty';assert.throws(()=>authorRunResult(input));
 input.source.searchAction='public_author_notes';input.sample={source:'public_author_notes',status:'unmatched',posts:0};
 assert.equal(authorRunResult(input),'verified_empty');
});
