import test from 'node:test';
import assert from 'node:assert/strict';
import {Acquisition} from '../src/acquisition.mjs';

function scenario(){
 const profiles=['xhs','douyin'].map(platform=>({id:platform,platform}));
 const posts=['xhs','douyin','xhs'].map((platform,i)=>{const id=platform==='xhs'?'a'.repeat(23)+i:'7430000000000000001';return {id:platform+':'+id,platform,url:(platform==='xhs'?'https://www.xiaohongshu.com/explore/':'https://www.douyin.com/video/')+id,title:'预约系统',campaignIds:[i===2?'other':'here'],comments:[{id:'old',text:'上轮读到',author:'甲'}]};});
 const data={profiles,acquisition:{campaigns:[{id:'here',name:'预约',industry:'门店',goal:'预约需求'}],posts,leads:[],jobs:[],history:[]}};
 const opens=[],current=new Map();
 const snap=p=>({url:current.get(p.id)?.url||(p.platform==='xhs'?'https://www.xiaohongshu.com/explore':'https://www.douyin.com/'),comments:[{id:'same-on-both',text:'多少钱？',author:'乙',author_id:'buyer'}],capturedAt:new Date().toISOString()});
 const browser={read:async p=>snap(p),open:async(p,url)=>{const post=posts.find(v=>v.url===url);assert.equal(p.platform,post.platform);opens.push(post.id);current.set(p.id,post);return snap(p);},comments:async p=>snap(p),preferLatest:async()=>({}),collectionControls:async()=>({end:true,visible:true}),collectionPause:async()=>{},scroll:async()=>{}};
 const acq=new Acquisition({config:{acquisition:{collectionMaxRounds:3,maxCollectedComments:3000,collectionStallRounds:2,collectionTimeoutMs:10000,taskTimeoutMs:15000,analysisBatchSize:20}},store:{data,save:async()=>{}},profile:id=>profiles.find(p=>p.id===id),snapshot:async()=>{},changed(){},browser});
 return {acq,data:data.acquisition,posts,opens,browser};
}
const args={campaignId:'here',profileId:'xhs',scope:'both',engine:'browser',identifyIntent:true};
test('从平台首页获取当前主题评论，核实原帖、按平台分账号、同批识别并去重',async()=>{
 const {acq,data,posts,opens}=scenario();
 for(let run=0;run<2;run++){
  const r=await acq.execute('campaign_collect_comments',args);const h=data.history[0],j=data.jobs[0];
  assert.equal(r.status,'completed');assert.equal(h.id,r.batchId);assert.deepEqual(new Set(h.postIds),new Set(posts.slice(0,2).map(p=>p.id)));
  assert.equal(h.addedComments,run?0:2);assert.equal(h.commentRefs.length,2);assert.equal(j.progress.intentChecked,2);assert.equal(h.intentChecked,2);
  assert.equal(h.comments,2);assert.equal(posts[2].comments.length,1);assert.ok(posts.slice(0,2).every(p=>p.comments.length===2));
  assert.equal(j.progress.postsAdded,0);assert.equal(j.progress.commentsAdded,run?0:2);
 }
 assert.deepEqual(new Set(opens),new Set(posts.slice(0,2).map(p=>p.id)));
});
test('指定筛选原帖只获取该帖，拒绝其他主题与所选平台以外的原帖',async()=>{
 const {acq,data,posts}=scenario();await acq.execute('campaign_collect_comments',{...args,postId:posts[1].id});
 assert.deepEqual(data.history[0].postIds,[posts[1].id]);
 for(const options of [{postId:posts[2].id},{scope:'account',postId:posts[1].id}])await assert.rejects(acq.execute('campaign_collect_comments',{...args,...options}),/当前主题|所选平台/);
});
test('一个平台验证拦截时仍可读另一平台，不把拦截页与缓存算入本轮',async()=>{
 const {acq,data,browser}=scenario(),read=browser.read;browser.read=async p=>p.platform==='xhs'?{url:'https://www.xiaohongshu.com/explore',gate:'verification_required'}:read(p);
 const r=await acq.execute('campaign_collect_comments',args);assert.equal(r.status,'partial');assert.equal(data.history[0].posts,1);assert.equal(data.history[0].comments,1);assert.equal(data.history[0].intentChecked,1);assert.match(r.message,/验证/);
});

test('已读评论和新增数在首次保存时一起进入批次记录',async()=>{
 const {acq,data,posts}=scenario();
 const saved=[];
 acq.s.store.save=async()=>{
  const record=data.history[0];
  if(record?.status==='running'&&record.commentRefs.length&&saved.length===0)saved.push({
   refs:structuredClone(record.commentRefs),added:record.addedComments,comments:posts[0].comments.length
  });
 };
 const r=await acq.execute('campaign_collect_comments',{...args,scope:'account'});
 assert.equal(r.status,'completed');
 assert.deepEqual(saved,[{refs:[{postId:posts[0].id,commentId:'same-on-both'}],added:1,comments:2}]);
 assert.equal(data.history[0].addedComments,1);
});

test('两个原帖均未核实、没有本轮评论时，历史和任务均显示获取失败',async()=>{
 const {acq,data,browser,posts}=scenario();
 posts[2].campaignIds=['here'];
 browser.open=async()=>({url:'https://www.xiaohongshu.com/explore',comments:[]});
 const r=await acq.execute('campaign_collect_comments',{...args,scope:'account'});
 const [record]=data.history;
 assert.deepEqual([r.status,data.jobs[0].status,record.status],['failed','failed','failed']);
 assert.deepEqual(record.attemptedPostIds,[posts[0].id,posts[2].id]);
 assert.deepEqual(record.postIds,[]);assert.deepEqual(record.commentRefs,[]);
 assert.match(record.message,/原帖页面已变化/);
});

test('模型不可用时，原帖的明确交付或买断询问可核验，寒暄可排除，含糊回答留待复核',async()=>{
 const {acq,data,browser}=scenario();const read=browser.comments;browser.comments=async p=>({...await read(p),comments:['有一次买断的吗','支持上门安装吗？','你好','这么买'].map((text,i)=>({id:'r'+i,text,author:'访客'+i,author_id:'u'+i}))});
 const base=browser.read;browser.read=async p=>({...await base(p),comments:(await browser.comments(p)).comments});
 const r=await acq.execute('campaign_collect_comments',{...args,scope:'account'});assert.equal(r.comments,4);assert.equal(data.history[0].intentChecked,3);assert.equal(data.history[0].intentCustomers,2);
});

test('从主题更新评论时，模型使用本次选择的获客目标',async()=>{
 const {acq,data,posts}=scenario(),input=[];
 data.campaigns.unshift({id:'elsewhere',industry:'其他行业',goal:'寻找合伙人'});
 posts[0].campaignIds.unshift('elsewhere');
 acq.s.ai={status:()=>({configured:true}),complete:async messages=>{
  const request=JSON.parse(messages.at(-1).content);input.push(request);
  return {message:{content:JSON.stringify({items:[{row:1,intent:'无关'}]})},model:'fixture'};
 }};
 await acq.execute('campaign_collect_comments',{...args,scope:'account'});
 assert.equal(input.length,1);
 assert.equal(input[0].goal,'预约需求');
 assert.equal(input[0].industry,'门店');
});

test('一篇原帖有待复核评论时，后续原帖继续使用模型，批次保留待复核数',async()=>{
 const {acq,data,browser,posts}=scenario();
 const first='这个问题后来客服给了处理办法。',second='新门店开起来后排班一直对不上，有合适的方案吗？';
 const read=browser.read;
 const withComments=async p=>({...await read(p),comments:[{id:'observed',text:p.platform==='xhs'?first:second,author_id:'reader'}]});
 browser.read=browser.comments=withComments;
 const requested=[];
 acq.s.ai={status:()=>({configured:true}),complete:async messages=>{
  const [comment]=JSON.parse(messages.at(-1).content).comments;
  requested.push(comment.text);
  const items=comment.text===first?[]:[{row:1,intent:'明确需求',quote:'排班一直对不上'}];
  return {message:{content:JSON.stringify({items})},model:'fixture'};
 }};
 const result=await acq.execute('campaign_collect_comments',args);
 assert.equal(result.status,'completed');
 assert.equal(requested.filter(text=>text===first).length,3);
 assert.equal(requested.filter(text=>text===second).length,1);
 assert.equal(posts[0].analysisProgress.pending,2);
 assert.equal(posts[1].analysisProgress.pending,1);
 assert.equal(data.history[0].pendingJudgments,1);
 assert.equal(data.history[0].intentCustomers,1);
 assert.equal(data.jobs[0].progress.intentIssue,true);
 const activity=data.jobs[0].progress.activity.find(row=>row.type==='fallback');
 assert.equal(activity.postId,posts[0].id);
 assert.match(activity.detail,/本帖部分评论/);
});

test('首页粘贴官方原帖链接后按原帖编号导入并识别，跳错页不能入库',async()=>{
 const {acq,data,posts,browser}=scenario();const url=posts[2].url;
 const r=await acq.importCurrent({profileId:'xhs',campaignId:'here',url,engine:'browser',identifyIntent:true});assert.equal(r.id,posts[2].id);assert.ok(r.campaignIds.includes('here'));assert.equal(data.history[0].intentChecked,1);
 const before=data.posts.length;await assert.rejects(acq.importCurrent({profileId:'xhs',campaignId:'here',url:'https://www.douyin.com/video/1234567890'}),/当前平台|原帖/);
 browser.open=async()=>({url:posts[0].url,title:'其他原帖'});await assert.rejects(acq.importCurrent({profileId:'xhs',campaignId:'here',url:'https://www.xiaohongshu.com/explore/'+'b'.repeat(24)}),/原帖/);assert.equal(data.posts.length,before);
});

test('执行明细逐帖显示本轮回读、新增和意向结果，拦截不冒充空评论',async()=>{
 const {acq,data,browser,posts}=scenario();const read=browser.read;
 browser.read=async p=>p.platform==='xhs'?{gate:'verification_required',url:posts[0].url}:read(p);
 for(const n of [1,0]){
  await acq.execute('campaign_collect_comments',args);
  const rows=data.jobs[0].progress.activity;
  assert.ok(Array.isArray(rows));assert.ok(rows.some(r=>r.type==='issue'&&r.platform==='xhs'&&/验证/.test(r.detail)));
  assert.ok(!rows.some(r=>r.type==='read'&&r.platform==='xhs'));
  const postRows=rows.filter(r=>r.postId===posts[1].id);
  assert.match(postRows.find(r=>r.type==='read').detail,new RegExp(`本轮读到 1 条.*新增 ${n} 条`));
  assert.match(postRows.find(r=>r.type==='intent').detail,/已分类 1 条.*已识别 1 条.*意向客户 1 人/);
 }
});

test('每篇评论一读到就开始识别，任务结束释放全部后台读取窗口',async()=>{
 const {acq,browser,data,opens,posts}=scenario(),calls=[],closed=[];
 browser.background=true;browser.close=async p=>closed.push(p.id);
 const old=acq.analyze.bind(acq);
 acq.analyze=async(post,...rest)=>{
  const h=data.history[0],j=data.jobs[0];calls.push({opened:opens.slice(),refs:h.commentRefs.length,closed:closed.slice(),phase:j.progress.phase,reading:acq.running.reader?.id});
  return old(post,...rest);
 };
 await acq.execute('campaign_collect_comments',{...args,requestId:'serial-slow-model'});
 assert.equal(calls.length,2);
 assert.equal(calls[0].refs,1);
 for(const c of calls){assert.ok(c.refs>=1);assert.deepEqual(c.closed,[]);assert.equal(c.reading,undefined);assert.equal(c.phase,'comments');}
 assert.deepEqual(closed,['xhs','douyin']);assert.equal(data.history[0].intentChecked,2);
});

test('在首篇即时识别时停止，已读原帖和待识别评论保留',async()=>{
 const {acq,data,browser}=scenario();browser.background=true;browser.close=async()=>{};
 let selected;acq.analyze=async(_post,_signal,_job,opts)=>{selected=[...opts.selected];acq.cancel();};
 const r=await acq.execute('campaign_collect_comments',{...args,requestId:'stop-during-classification'});
 assert.deepEqual(selected,['same-on-both']);assert.equal(r.status,'cancelled');
 const rec=data.history[0];assert.equal(rec.postIds.length,1);assert.equal(rec.commentRefs.length,1);assert.equal(rec.pendingJudgments,1);assert.equal(rec.intentChecked,0);
});

test('单路读取下一篇时停止，保留已观察与已启动识别的评论，不混入历史评论',async()=>{
 const {acq,browser,data,posts}=scenario(),open=browser.open,closed=[];
 browser.background=true;browser.close=async p=>closed.push(p.id);
 acq.s.config.acquisition.commentConcurrency=1;
 let analyses=0;acq.analyze=async()=>{analyses++;};
 browser.open=async(p,url)=>{if(p.platform==='douyin'){acq.cancel();throw Error('已停止');}return open(p,url);};
 const r=await acq.execute('campaign_collect_comments',{...args,requestId:'cancel-second-original'});
 assert.equal(r.status,'cancelled');assert.equal(analyses,1);
 const h=data.history[0];assert.deepEqual(h.postIds,[posts[0].id]);assert.deepEqual(h.commentRefs,[{postId:posts[0].id,commentId:'same-on-both'}]);
 assert.equal(h.pendingJudgments,1);assert.ok(data.jobs[0].progress.intentStartedAt);
 assert.deepEqual(closed,['xhs','douyin']);
});
