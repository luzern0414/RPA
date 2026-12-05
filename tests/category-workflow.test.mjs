import assert from 'node:assert/strict';
import fs, {readFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import path from 'node:path';
import {test} from 'node:test';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';
import {digest} from '../src/policy.mjs';
import {AcquisitionCategorization} from '../src/acquisition-categorization.mjs';

function sourcePost(id, title) {
  const comments=[
    {id:'a',text:'系统怎么收费？',publishedAt:'2026-09-03T12:00:00Z'},
    {id:'b',text:'我们有软件，欢迎咨询。'},
    {id:'c',text:'谢谢分享。'},
    {id:'d',text:'新留言'}
  ];
  return {id,title,platform:'xhs',campaignIds:['plan'],comments,
    analysisResults:['需要了解','同行推广','无关'].map((intent,i) => ({
      commentId:comments[i].id,fingerprint:digest([comments[i].id, comments[i].text]),intent
    }))};
}
function wire(store, complete) {
  const config={ai:{},acquisition:{taskTimeoutMs:30000},maxQueue:8};
  const service=new RpaService(store, {}, config);
  Object.defineProperty(service,'ai',{value:{status:()=>({configured:true}),complete}});
  return service;
}
const answer = (kind, row) => ({row:row.row,label:kind==='posts'?'产品介绍':'价格咨询',quote:row.source});
const envelope = items => ({model:'fixture',message:{content:JSON.stringify({items})}});

test('已保存的抖音搜索卡片只在工作台展示时隐藏前置时长和互动数',()=>{
  const title='04:43\n29\n为什么项目成功后技术合伙人会被边缘化';
  const original={id:'dy',platform:'douyin',url:'https://www.douyin.com/video/7210000000000000001',title,titleSource:'搜索卡片',comments:[]};
  const xhs={...original,id:'red',platform:'xhs',url:'https://www.xiaohongshu.com/explore/abcdef012345678900000001'};
  const named={...original,id:'named',title:'2026 年技术合伙人计划',titleSource:'作品卡正文'};
  const data={posts:[original,xhs,named],leads:[]};
  const view=new AcquisitionCategorization({store:{data:{acquisition:data}}}).view();
  assert.deepEqual(view.posts.map(post=>post.title),['为什么项目成功后技术合伙人会被边缘化',title,named.title]);
  assert.equal(original.title,title);
});

test('重复生成评论分类仍读取已改变的正文、分类依据、意向结果与可见字段',()=>{
  const comment={id:'one',text:'我们这边有一个情况',likes:1};
  const post={id:'post',title:'工作记录',comments:[comment],analysisResults:[]};
  const worker=new AcquisitionCategorization({store:{data:{acquisition:{posts:[post],leads:[]}}}});
  const read=()=>worker.view().posts[0].comments[0];
  assert.equal(read().commentCategory,'待分析');
  assert.equal(read().commentCategory,'待分析');

  const proof=()=>digest([comment.id,comment.text]);
  post.analysisResults.push({commentId:comment.id,fingerprint:proof(),intent:'无关'});
  assert.equal(read().commentCategory,'非意向互动');
  comment.typeAssessment={label:'经验交流',evidence:'我们这边',fingerprint:proof()};
  assert.equal(read().commentCategory,'经验交流');
  comment.typeAssessment.label='使用反馈';
  assert.equal(read().commentCategory,'使用反馈');

  comment.text='我们这边想申请体验';
  comment.likes=7;
  assert.deepEqual([read().commentCategory,read().likes],['预约试用',7]);
  Object.assign(post.analysisResults[0],{fingerprint:proof(),intent:'同行推广'});
  assert.equal(read().commentCategory,'同行推广');
  comment.id='two';
  assert.equal(read().commentCategory,'预约试用');
});

async function fixture(t, responder) {
  const base=path.resolve('test-results');
  await mkdir(base,{recursive:true});
  const dir=await mkdtemp(path.join(base,'category-workflow-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=await Store.open(dir);
  const post=sourcePost('p1','预约工具的排班功能');
  const lead={id:'lead',postId:post.id,commentId:'a',intent:'需要了解',quote:'怎么收费',comment:post.comments[0].text,
    need:'询问收费',platform:'xhs',campaignIds:['plan'],status:'已联系',replyText:'已有草稿',author:'读者'};
  Object.assign(store.data.acquisition,{posts:[post],leads:[lead],campaigns:[{id:'plan'}]});
  await store.save();
  const calls=[];
  const service=wire(store,async messages=>{
    const {kind,items}=JSON.parse(messages[1].content);
    calls.push({kind,items});
    return responder ? responder(kind,items,calls.length) : envelope(items.map(r=>answer(kind,r)));
  });
  return {store,service,post,lead,dir,calls};
}

test('legacy posts and leads acquire source-linked categories, join only the matching comment and survive restart', async t=>{
  const f=await fixture(t);
  const before=f.service.state().acquisition;
  assert.equal(before.posts[0].contentCategory,'待分类');
  assert.deepEqual(before.posts[0].comments.map(c=>c.commentCategory),['价格咨询','同行推广','非意向互动','待分析']);
  const result=await f.service.call('acquisition_categorize');
  assert.equal(result.status,'completed');
  const view=f.service.state().acquisition;
  assert.equal(view.posts[0].contentCategory,'产品介绍');
  assert.equal(view.leads[0].customerCategory,'价格咨询');
  assert.equal(view.posts[0].comments[0].commentCategory,'价格咨询');
  assert.equal(view.leads[0].replyText,'已有草稿');
  const next=wire(await Store.open(f.dir),()=>{throw Error('记录已核实，无需再调用模型');});
  assert.equal((await next.call('acquisition_categorize')).status,'completed');
  const match=await next.call('lead_export',{campaignId:'plan',category:'价格咨询',query:'收费',status:'已联系'});
  assert.equal(match.count,1);
  assert.match(await readFile(match.path,'utf8'),/价格咨询/);
  assert.equal((await next.call('lead_export',{category:'购买下单'})).count,0);
  assert.equal((await next.call('lead_export')).count,1);
  assert.equal(f.store.data.drafts.length,0);
});

test('partial model output leaves a pending item while preserving valid rows for the next run',async t=>{
  let ready=false;
  const f=await fixture(t,(kind,items)=>envelope(items.filter(()=>kind==='posts'||ready).map(r=>answer(kind,r))));
  const result=await f.service.call('acquisition_categorize');
  assert.equal(result.status,'partial');
  assert.equal(result.pendingPosts,0);
  assert.equal(result.pendingLeads,1);
  assert.equal(f.service.state().acquisition.leads[0].customerCategory,'待分类');
  const before=f.calls.length;
  ready=true;
  assert.equal((await f.service.call('acquisition_categorize')).status,'completed');
  assert.deepEqual(f.calls.slice(before).map(r=>r.kind),['leads']);
});

test('two callers share a run and replies for edited source texts cannot be attached to the new records',async t=>{
  let release, started;
  const waiting=new Promise(r=>{started=r;});
  const barrier=new Promise(r=>{release=r;});
  const f=await fixture(t,async(kind,items,n)=>{
    if(n===1){started();await barrier;}
    return envelope(items.map(r=>answer(kind,r)));
  });
  const one=f.service.call('acquisition_categorize'),two=f.service.call('acquisition_categorize');
  await waiting;
  f.post.title='全新的标题';
  release();
  await Promise.all([one,two]);
  assert.equal(f.calls.filter(x=>x.kind==='posts').length,1);
  assert.equal(f.service.state().acquisition.posts[0].contentCategory,'待分类');
  await f.service.call('acquisition_categorize');
  assert.equal(f.service.state().acquisition.posts[0].contentCategory,'产品介绍');
  f.post.comments[0].text='已编辑的评论';
  assert.equal(f.service.state().acquisition.posts[0].comments[0].commentCategory,'待分析');
});

test('opt-in background classification runs after collection and quitting aborts another in-flight batch',async t=>{
  const f=await fixture(t);
  const worker=f.service.acquisition.categories;
  await worker.run();
  const originalCalls=f.calls.length;
  const completed=Promise.withResolvers();
  const onChange=()=>{if(worker.status==='completed'&&f.post2?.categoryAssessment)completed.resolve();};
  f.store.data.automation.autoClassify=true;
  worker.start();
  t.after(()=>worker.stop());
  f.service.on('changed',onChange);
  await f.service.acquisition.job('search',async()=>{
    f.post2=sourcePost('p2','另一款门店预约工具');
    f.store.data.acquisition.posts.push(f.post2);
  });
  const deadline=setTimeout(()=>completed.reject(Error('新采集未触发自动归类')),5000);
  try { await completed.promise; } finally { clearTimeout(deadline); f.service.off('changed',onChange); }
  await worker.active;
  assert.equal(f.calls.length,originalCalls+1);
  assert.equal(f.post2.categoryAssessment.label,'产品介绍');

  const started=Promise.withResolvers();
  f.service.ai.complete=async(_messages,{signal})=>{
    started.resolve();
    return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  };
  f.post2.title='又一次编辑的标题';
  const running=worker.run();
  await started.promise;
  await worker.stop();
  assert.equal((await running).status,'partial');
  assert.equal(f.service.state().acquisition.posts.find(row=>row.id==='p2').contentCategory,'待分类');
});

test('a brief Windows sharing lock is retried and a persistent lock preserves the previous state', {
  skip:process.platform!=='win32'
}, async t=>{
  const f=await fixture(t);
  const original=fs.rename;
  let failTimes=1;
  t.mock.method(fs,'rename',async(from,to)=>{
    if(to===f.store.file && failTimes>0){
      failTimes--;
      throw Object.assign(Error('fixture sharing lock'),{code:'EPERM'});
    }
    return original(from,to);
  });
  await f.store.log('test','第一次保存');
  assert.equal(JSON.parse(await readFile(f.store.file,'utf8')).logs[0].message,'第一次保存');
  failTimes=100;
  await assert.rejects(f.store.log('test','锁定期间的保存'),{code:'EPERM'});
  assert.equal(JSON.parse(await readFile(f.store.file,'utf8')).logs[0].message,'第一次保存');
  failTimes=0;
  await f.store.save();
  assert.equal(JSON.parse(await readFile(f.store.file,'utf8')).logs[0].message,'锁定期间的保存');
});

test('the background worker resumes after a gateway timeout and keeps verified batches',async t=>{
  let fail=true;
  const f=await fixture(t,(kind,items)=>{
    if(fail&&kind==='leads')throw Object.assign(Error('模型服务超时'),{code:'ai_http_error',httpStatus:504});
    return envelope(items.map(row=>answer(kind,row)));
  });
  t.mock.timers.enable({apis:['setTimeout']});
  const worker=f.service.acquisition.categories;
  worker.start();
  t.after(()=>worker.stop());
  assert.equal((await worker.run()).status,'partial');
  assert.equal(f.post.categoryAssessment.label,'产品介绍');
  assert.equal(f.lead.categoryAssessment,undefined);
  fail=false;
  t.mock.timers.tick(60000);
  await worker.active;
  assert.equal(worker.status,'completed');
  assert.deepEqual(f.calls.map(r=>r.kind),['posts','leads','leads']);
});
