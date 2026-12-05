import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../src/policy.mjs';
test('停止读取时按本批实际看到的评论核对已有判断，不沿用上轮全部完成的数字',()=>{
 const post={id:'dy:1',comments:[{id:'a',text:'旧'},{id:'b',text:'新'}],analysisResults:[{commentId:'a',intent:'无关',fingerprint:digest(['a','旧'])}],analysisProgress:{status:'completed',analyzed:1,total:1,pending:0}};
 const data={posts:[post],history:[]},job={id:'j',kind:'comments',status:'cancelled',progress:{intentMode:'model',intentChecked:0}};
 const record=startRecord(data,job,{scope:'campaign',postIds:[post.id],commentRefs:[{postId:post.id,commentId:'a'},{postId:post.id,commentId:'b'}]});
 finishRecord(data,job);
 assert.equal(job.progress.savedJudgments,1);assert.equal(record.pendingJudgments,1);
 assert.equal(post.analysisProgress.status,'partial');assert.equal(post.analysisProgress.pending,1);
});
import {startRecord,recordPost,finishRecord,historyView,recoverHistory,shanghaiDay} from '../src/acquisition-history.mjs';

test('acquisition dates use Shanghai day and reject invalid timestamps',()=>{
 assert.equal(shanghaiDay('2026-11-30T16:01:00Z'),'2026-12-01');
 assert.equal(shanghaiDay('2026-11-30T15:59:00Z'),'2026-11-30');
 assert.equal(shanghaiDay('bad'),'');
});
test('repeated acquisitions retain exact membership and distinguish newly stored posts',()=>{
 const data={campaigns:[],posts:[],history:[]},one={id:'one',kind:'search',status:'running',startedAt:'2026-12-01T01:00:00Z'};
 const a=startRecord(data,one,{campaignIds:['topic-a'],profileIds:['profile-a'],queries:['合伙人']});
 recordPost(a,'p1',true);recordPost(a,'p1',true);recordPost(a,'p2',false);
 finishRecord(data,{...one,status:'completed',finishedAt:'2026-12-01T01:01:00Z',message:'完成'});
 const two={id:'two',kind:'search',status:'running',startedAt:'2026-12-01T02:00:00Z'};
 const b=startRecord(data,two,{campaignIds:['topic-b'],profileIds:['profile-b'],queries:['创业']});recordPost(b,'p1',false);
 assert.deepEqual(a.postIds,['p1','p2']);assert.deepEqual(a.newPostIds,['p1']);assert.deepEqual(b.postIds,['p1']);
 assert.equal(a.status,'completed');assert.equal(a.posts,2);assert.equal(a.added,1);
 assert.deepEqual(a.campaignIds,['topic-a']);
});
test('empty, failed and interrupted runs remain visible without borrowing posts from old runs',()=>{
 const data={history:[],campaigns:[]};
 for(const status of ['empty','failed']){const job={id:status,kind:'search',status:'running',startedAt:'2026-12-01T01:00:00Z'};startRecord(data,job,{campaignIds:['c']});finishRecord(data,{...job,status,error:status==='failed'?'网络失败':undefined,finishedAt:'2026-12-01T01:01:00Z'});}
 startRecord(data,{id:'interrupted',kind:'comments',status:'running',startedAt:'2026-12-01T02:00:00Z'},{campaignIds:['c'],postIds:['p']});recoverHistory(data);
 assert.equal(data.history.find(r=>r.id==='interrupted').status,'interrupted');
 assert.deepEqual(data.history.find(r=>r.id==='failed').postIds,[]);
 assert.equal(historyView(data).length,3);
});
test('旧搜索记录仅在对应批次确有已保存结果和翻页故障时恢复为部分完成',()=>{
 const row=(id,code,postIds)=>({id,kind:'search',status:'failed',postIds,message:'先前回执',
  platforms:[{status:'failed',failureCode:code,posts:postIds.length}]});
 const partial=row('with-post','search_not_ready',['xhs:one']);
 const empty=row('no-post','search_not_ready',[]);
 const gated=row('gated','verification_required',['xhs:two']);
 const job={id:'job',recordId:partial.id,kind:'search',status:'failed',error:'先前回执',platforms:structuredClone(partial.platforms)};
 const data={history:[partial,empty,gated],jobs:[job]};
 recoverHistory(data);recoverHistory(data);
 assert.deepEqual(data.history.map(r=>r.status),['partial','failed','failed']);
 assert.deepEqual([job.status,job.platforms[0].status,partial.platforms[0].searchIssue],['partial','partial','partial']);
 assert.deepEqual([partial.message,partial.platforms[0].failureCode,partial.postIds],['先前回执','search_not_ready',['xhs:one']]);
});
test('恢复评论历史时保留最后确认的新增数，零结果的旧错误标记为失败',()=>{
 const referenced=[{postId:'xhs:p',commentId:'new'}];
 const interrupted={id:'reading',kind:'comments',scope:'campaign',status:'running',postIds:['xhs:p'],
  commentRefs:referenced,addedComments:0,attemptedPostIds:['xhs:p']};
 const zero={id:'zero',kind:'comments',scope:'campaign',status:'partial',postIds:[],commentRefs:[],
  attemptedPostIds:['xhs:old'],message:'原帖页面已变化'};
 const jobs=[{id:'reading',kind:'comments',status:'running',progress:{commentsAdded:1}},
  {id:'read-zero',recordId:'zero',kind:'comments',status:'partial'}];
 const data={history:[interrupted,zero],jobs};
 recoverHistory(data);recoverHistory(data);
 assert.deepEqual([interrupted.status,interrupted.addedComments],['interrupted',1]);
 assert.deepEqual(interrupted.commentRefs,referenced);
 assert.deepEqual([zero.status,jobs[1].status,zero.message],['failed','failed','原帖页面已变化']);
});
test('legacy records stay unlinked and new keyword detail is not counted as another batch',()=>{
 const data={history:[{id:'new',kind:'search',campaignIds:['c'],postIds:['p'],status:'completed',startedAt:'2026-12-01T02:00:00Z'}],campaigns:[{id:'c',searches:[{at:'2026-11-29T02:00:00Z',query:'旧记录',posts:3},{at:'2026-12-01T02:00:00Z',query:'新记录',posts:1,batchId:'new'}]}]};
 const rows=historyView(data);assert.equal(rows.length,2);const old=rows.find(r=>r.legacy);assert.equal(old.linked,false);assert.deepEqual(old.postIds,[]);assert.equal(old.posts,3);
 assert.equal(data.campaigns[0].searches.length,2);
});
