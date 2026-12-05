import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Store} from '../src/store.mjs';
import {RpaService, toolDefinitions} from '../src/service.mjs';
import {categoryInput} from '../src/acquisition-categories.mjs';
import {MATCH_VERSION} from '../src/search-query.mjs';

const cache = fileURLToPath(new URL('../.cache/', import.meta.url));
const base = JSON.parse(await fs.readFile(new URL('../config/config.json', import.meta.url)));
const accounts = [{id:'red', platform:'xhs'}, {id:'video', platform:'douyin'}];
const input = {campaignId:'campaign', profileId:'red', parallelProfileId:'video'};
const keywords = ['预约流程', '库存盘点', '会员管理'];
const code = '123456789012345678901234';
const urlFor = (p, suffix = code) => p.platform === 'xhs'
  ? 'https://www.xiaohongshu.com/explore/' + suffix
  : 'https://www.douyin.com/video/' + suffix;
const readPage = (url, posts, extra = {}) => ({
  url, title:'本地搜索样例', posts, comments:[], gate:null, ...extra
});

test('search refreshes author text with its own source and preserves richer evidence on a repeated card', async t => {
  const params={campaignId:'campaign',profileId:'video',scope:'account',query:keywords[0]};
  let item={title:'预约排班工具',titleSource:'作品卡正文',description:'预约排班工具',summary:'预约排班工具\n昵称\n4'};
  const x=await setup(t,{open:(p,url)=>readPage(url,[{url:urlFor(p),...item}])});
  const search=()=>x.service.call('campaign_search',params);
  await search();
  const post=x.store.data.acquisition.posts[0];
  assert.equal(post.summarySource,'作品卡正文');
  assert.equal(post.summary,'预约排班工具');
  let api=true, summary='支持店员共享排班表。';
  x.service.collector={status:()=>({available:api}),search:async p=>({posts:[{url:urlFor(p),title:'预约排班工具',summary}]})};
  await search();
  assert.equal(post.summarySource,'MediaCrawler');
  assert.equal(post.summary,summary);
  const prior=categoryInput('posts',post);
  api=false;
  await search();
  assert.equal(post.source,'网页读取');
  assert.equal(post.summarySource,'MediaCrawler');
  assert.equal(categoryInput('posts',post).fingerprint,prior.fingerprint);
  api=true;summary='';
  await search();
  assert.equal(post.summary,'支持店员共享排班表。');
  api=false;
  item={title:'店主昵称 76 个赞',titleSource:'搜索卡片',summary:'店主昵称 76 个赞'};
  await search();
  assert.equal(categoryInput('posts',post).source,'');
  assert.equal(post.summary,'');
  assert.equal(x.store.data.acquisition.posts.length,1);
});

async function setup(t, {searchScrolls = 1, open, scroll} = {}) {
  await fs.mkdir(cache, {recursive:true});
  const dir = await fs.mkdtemp(path.join(cache, 'search-fixture-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const store = await Store.open(dir);
  store.data.profiles.push(...accounts.map(p => ({...p, temporary:false})));
  store.data.activeProfileId = 'red';
  store.data.acquisition.campaigns.push({
    id:'campaign', keywords:keywords.map(query => ({query})), searches:[]
  });
  const visits = [], latest = new Map();
  const browser = {
    verifySearchSession:async()=>({status:'ready'}),
    async open(profile, url, options) {
      const query = profile.platform === 'xhs'
        ? new URL(url).searchParams.get('keyword')
        : decodeURIComponent(new URL(url).pathname.slice('/search/'.length));
      visits.push({id:profile.id, query, options});
      const snap = open ? await open(profile, url, query, options) :
        readPage(url, [{url:urlFor(profile), title:query}]);
      latest.set(profile.id, snap);
      return snap;
    },
    async scroll(profile) {
      return scroll ? scroll(profile, latest.get(profile.id)) : latest.get(profile.id);
    }
  };
  const service = new RpaService(store, browser, {
    ...base, acquisition:{...base.acquisition, keywordsPerRun:3, searchScrolls}
  });
  service.collector = {status:() => ({available:false})};
  return {service, store, visits};
}

test('正式结果逐批保存，下一屏可以首次命中，重复出现的原帖只计一次',async t=>{
 const x=await setup(t),q='预约流程',url='https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent(q);
 const p=accounts[0],post=n=>({url:urlFor(p,String(n).padStart(24,'0')),title:'门店预约流程'});
 let advances=0;
 x.service.browser.searchPlatformPage=async()=>readPage(url,[],{source:'live_browser_dom',searchState:'unmatched',quality:{observedPosts:2,observedMatched:0}});
 x.service.browser.advanceSearchResults=async()=>{
  advances++;
  if(advances===2)assert.equal(x.store.data.acquisition.posts.length,1);
  if(advances===3)return null;
  return readPage(url,advances===1?[post(1)]:[post(1),post(2)],{source:'live_browser_dom',searchState:'results',quality:{observedPosts:2+advances,observedMatched:advances}});
 };
 const result=await x.service.call('campaign_search',{profileId:p.id,campaignId:'campaign',scope:'account',query:q});
 assert.equal(advances,3);assert.equal(result.posts,2);
 const last=x.store.data.acquisition.campaigns[0].searches.at(-1);
 assert.deepEqual([last.status,last.observedPosts,last.observedMatched],['completed',4,2]);
});

test('长搜索的未命中窗口只推送候选进度，命中窗口仍在下一次滚动前持久化',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const x=await setup(t),p=accounts[0],query='预约流程';
 const url='https://www.xiaohongshu.com/search_result/?keyword='+encodeURIComponent(query);
 const post=n=>({url:urlFor(p,String(n).padStart(24,'0')),title:'门店预约流程'});
 const window=(posts,observedPosts,observedMatched)=>readPage(url,posts,{
  source:'live_browser_dom',searchState:posts.length?'results':'unmatched',quality:{observedPosts,observedMatched}
 });
 const progress=[],revisions=[];
 x.service.on('changed',scope=>{
  const counts=x.store.data.acquisition.jobs[0]?.platforms?.[0]?.searchCounts;
  if(counts)progress.push({scope,candidates:counts.candidates});
 });
 const persisted=async()=>JSON.parse(await fs.readFile(x.store.file,'utf8')).acquisition;
 x.service.browser.searchPlatformPage=async()=>window([post(1)],1,1);
 let reads=0;
 x.service.browser.advanceSearchResults=async()=>{
  reads++;
  if(reads===1)assert.equal((await persisted()).posts.length,1);
  if(reads===5)t.mock.timers.tick(10_001);
  if(reads===6)assert.equal((await persisted()).jobs[0].platforms[0].searchCounts.candidates,6);
  if(reads<=8){revisions.push(x.store.revision);return window([],reads+1,1);}
  if(reads===9){revisions.push(x.store.revision);return window([post(2)],10,2);}
  assert.equal((await persisted()).posts.length,2);
  return null;
 };
 const result=await x.service.call('campaign_search',{profileId:p.id,campaignId:'campaign',scope:'account',query});
 assert.equal(result.status,'completed');
 assert.deepEqual(revisions.map(revision=>revision-revisions[0]),[0,0,0,0,0,1,1,1,1],
  '未命中的连续窗口只在到达检查点时写盘');
 assert.deepEqual(progress.filter(row=>row.candidates>1&&row.candidates<10),
  Array.from({length:8},(_,i)=>({scope:'acquisition-progress',candidates:i+2})));
 const data=(await Store.open(x.store.dir)).data.acquisition;
 assert.deepEqual([data.history[0].postIds.length,data.campaigns[0].searches[0].observedPosts],[2,10]);
});

test('小红书普通搜索以本主题原帖为来源，并按解码后的词核验批次',async t=>{
  const x=await setup(t),query='预约流程',calls=[];
  const source=urlFor(accounts[0],'123456789012345678901299');
  x.store.data.acquisition.posts.push({id:'seed',platform:'xhs',url:source,campaignIds:['campaign']},
    {id:'outside',platform:'xhs',url:source,campaignIds:['another']});
  x.service.browser.searchPlatformPage=async(profile,term,_signal,options)=>{
    calls.push({platform:profile.platform,term,options});
    const resultUrl='https://www.xiaohongshu.com/search_result?'+new URLSearchParams({keyword:encodeURIComponent(term),type:'54',source:'web_note_detail_r10'});
    return readPage(resultUrl,[{url:urlFor(profile),title:term}],{source:'live_browser_dom',searchAction:'public_note_link'});
  };
  const args={...input,scope:'account',query};
  await assert.rejects(x.service.call('campaign_search',{...args,sourcePostId:'outside'}),error=>error.code==='invalid_search_source');
  assert.deepEqual(calls,[]);
  const result=await x.service.call('campaign_search',{...args,sourcePostId:'seed'});
  assert.deepEqual(calls,[{platform:'xhs',term:query,options:{requireRelevant:true,sourceNoteURL:source}}]);
  assert.equal(result.status,'completed');assert.equal(result.posts,1);
  assert.equal(result.platforms[0].searchAction,'public_note_link');
});

test('default search checks both sessions and never issues a query to the logged-out platform',async t=>{
  const x=await setup(t),checked=[];
  x.service.browser.verifySearchSession=async p=>{checked.push(p.platform);return {status:p.platform==='xhs'?'logged_out':'ready'};};
  const result=await x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',query:'技术合伙人'});
  assert.deepEqual(checked.sort(),['douyin','xhs']);
  assert.deepEqual(x.visits.map(v=>v.id),['video']);
  assert.equal(result.platforms.find(v=>v.platform==='xhs').status,'skipped');
  assert.equal(result.status,'completed');assert.equal(result.posts,1);
});

test('all unverified accounts finish explicitly skipped with zero search calls',async t=>{
  const x=await setup(t);
  x.service.browser.verifySearchSession=async()=>({status:'unverified'});
  const result=await x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',query:'美容院预约'});
  assert.equal(result.status,'skipped');assert.equal(x.visits.length,0);
  assert.equal(x.store.data.acquisition.jobs[0].progress.queriesDone,0);
});

test('the default second platform can use its next saved logged-in account and records the account actually used',async t=>{
  const x=await setup(t),checked=[];
  x.store.data.profiles.push({id:'archived',platform:'douyin',archived:true},{id:'guest',platform:'douyin',temporary:true},{id:'second-video',platform:'douyin'});
  x.service.browser.verifySearchSession=async profile=>{checked.push(profile.id);return {status:profile.id==='video'?'logged_out':'ready'};};
  const result=await x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',query:'咖啡店选址'});
  assert.deepEqual(checked.filter(id=>id!=='red'),['video','second-video']);
  assert.deepEqual(x.visits.map(visit=>visit.id).sort(),['red','second-video']);
  assert.equal(result.platforms.find(state=>state.platform==='douyin').profileId,'second-video');
  const record=x.store.data.acquisition.history.find(record=>record.id===result.batchId);
  assert.deepEqual(record.profileIds.sort(),['red','second-video']);
  assert.equal(x.store.data.acquisition.posts.find(post=>post.platform==='douyin').profileId,'second-video');
});

test('explicit selection and an unresolved platform verification do not substitute another account',async t=>{
  for(const [explicit,status] of [[true,'logged_out'],[false,'verification'],[false,'unverified'],[false,'changed']]){
    const x=await setup(t),checked=[];
    const started=Promise.withResolvers(),release=Promise.withResolvers();
    x.store.data.profiles.push({id:'second-video',platform:'douyin'});
    x.service.browser.verifySearchSession=async profile=>{
      checked.push(profile.id);if(profile.id!=='video')return {status:'ready'};
      started.resolve();await release.promise;return {status};
    };
    const result=x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',query:'美容院预约',...(explicit?{parallelProfileId:'video'}:{})});
    try{await started.promise;assert.ok(!checked.includes('second-video'));}finally{release.resolve();}
    const batch=await result;
    assert.deepEqual(checked.sort(),['red','video']);assert.deepEqual(x.visits.map(visit=>visit.id),['red']);
    assert.deepEqual(batch.platforms.map(state=>state.status),['completed','skipped']);
    assert.equal(batch.platforms[1].session,status);
  }
});

test('explicit single-account scope takes precedence over a stale secondary profile selection',async t=>{
  const x=await setup(t),checked=[];
  x.service.browser.verifySearchSession=async profile=>{checked.push(profile.id);return {status:'ready'};};
  const result=await x.service.call('campaign_search',{...input,scope:'account',query:'技术合伙人'});
  assert.deepEqual(checked,['red']);assert.deepEqual(x.visits.map(visit=>visit.id),['red']);
  assert.deepEqual(result.platforms.map(state=>state.profileId),['red']);
});

test('a native search readiness failure persists reason and duration without a fake measured title rate or secondary request',async t=>{
  const x=await setup(t),returned=Object.assign(new Error('搜索页尚未展示结果。'),{code:'search_not_ready'});
  let attempts=0,secondary=0;
  x.service.browser.searchPlatformPage=async()=>{attempts++;await new Promise(resolve=>setTimeout(resolve,12));throw returned;};
  x.service.collector={status:()=>({available:true}),search:async()=>{secondary++;return {posts:[]};}};
  await assert.rejects(x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',scope:'account',query:'咖啡店选址'}),{code:'search_not_ready'});
  assert.equal(attempts,1);assert.equal(secondary,0);
  const [sample]=x.store.data.acquisition.campaigns[0].searches;
  assert.deepEqual([sample?.query,sample?.platform,sample?.status,sample?.reason],['咖啡店选址','xhs','failed','search_not_ready']);
  assert.equal(sample.batchId,x.store.data.acquisition.history[0].id);assert.ok(sample.elapsedMs>=10);
  assert.ok(!Object.hasOwn(sample,'matched'));assert.ok(!Object.hasOwn(sample,'posts'));
  assert.ok(!Object.hasOwn(sample,'observedPosts'));
});

test('搜索翻页遇到验证时保留已核实的候选计数，即使没有原帖入库',async t=>{
 const x=await setup(t),query='预约流程';
 const url='https://www.douyin.com/search/'+encodeURIComponent(query);
 x.service.browser.searchPlatformPage=async()=>readPage(url,[],{source:'live_browser_dom',searchState:'unmatched',
  quality:{observedPosts:3,observedMatched:0,observedUnreadable:1}});
 x.service.browser.advanceSearchResults=async()=>{
  throw Object.assign(new Error('平台要求验证。'),{code:'verification_required'});
 };
 const result=await x.service.call('campaign_search',{campaignId:'campaign',profileId:'video',scope:'account',query});
 assert.equal(result.status,'blocked');
 const saved=await Store.open(x.store.dir),data=saved.data.acquisition;
 assert.equal(saved.data.platformPauses.douyin.scope,'all');
 const [sample]=data.campaigns[0].searches;
 assert.equal(sample.batchId,data.history[0].id);
 assert.deepEqual([sample.status,sample.reason],['blocked','verification_required']);
 assert.deepEqual([sample.observedPosts,sample.observedMatched,sample.observedUnreadable,sample.matchVersion],[3,0,1,MATCH_VERSION]);
 assert.deepEqual(data.history[0].postIds,[]);
});

test('翻页始终不可读且已有原帖落盘时，任务和获取记录均为部分完成',async t=>{
 const x=await setup(t),query='预约流程',p=accounts[0];
 const url='https://www.xiaohongshu.com/search_result/?keyword='+encodeURIComponent(query);
 const item={url:urlFor(p),title:'门店预约流程'};
 x.service.browser.searchPlatformPage=async()=>readPage(url,[item],{source:'live_browser_dom',searchState:'results'});
 x.service.browser.advanceSearchResults=async()=>{
  const saved=JSON.parse(await fs.readFile(x.store.file,'utf8')).acquisition;
  assert.equal(saved.posts.length,1);
  throw Object.assign(new Error('滚动后未能核实下一屏作品，已保留先前结果。'),{code:'search_not_ready'});
 };
 const result=await x.service.call('campaign_search',{profileId:p.id,campaignId:'campaign',scope:'account',query,collect:true});
 assert.equal(result.status,'partial');assert.equal(result.posts,1);
 assert.equal(result.platforms[0].failureCode,'search_not_ready');
 assert.equal(result.platforms[0].commentsPlanned,0,'本轮中断后等待平台搜索冷却，不自动启动评论读取');
 const saved=(await Store.open(x.store.dir)).data,data=saved.acquisition;
 assert.deepEqual([data.jobs[0].status,data.history[0].status,data.campaigns[0].searches[0].status],['partial','partial','partial']);
 assert.deepEqual(data.history[0].postIds,[data.posts[0].id]);
 assert.ok(Date.parse(saved.searchCooldowns.xhs)>Date.now());
});

test('平台明确显示无匹配结果时保留真实的零条记录，不触发搜索故障冷却',async t=>{
 const x=await setup(t),query='确认无匹配';
 const url='https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent(query);
 x.service.browser.searchPlatformPage=async()=>readPage(url,[],{searchState:'empty'});
 const result=await x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',scope:'account',query,collect:true});
 const [sample]=x.store.data.acquisition.campaigns[0].searches;
 assert.equal(result.status,'empty');assert.equal(result.posts,0);assert.equal(result.comments,0);
 assert.deepEqual([sample.status,sample.posts,sample.matched],['empty',0,0]);
 assert.equal(sample.batchId,result.batchId);
 assert.equal(x.store.data.searchCooldowns?.xhs,undefined);
});

test('获客只收录与本次关键词匹配的已核实原帖，偏题卡片不占名额',async t=>{
 const x=await setup(t),query='技术合伙人';
 const url='https://www.douyin.com/search/'+encodeURIComponent(query);
 const unrelated={url:'https://www.douyin.com/video/7111',title:'免费的救援模组 #我的世界模组推荐'};
 const relevant={url:'https://www.douyin.com/video/7222',title:'招募技术合伙人开发项目'};
 const params={campaignId:'campaign',profileId:'video',scope:'account',query,maxPosts:1};
 x.service.browser.searchPlatformPage=async(_profile,_query,_signal,options)=>{
  assert.equal(options?.requireRelevant,true);
  return readPage(url,[unrelated,relevant],{source:'live_browser_dom'});
 };
 const result=await x.service.call('campaign_search',params);
 assert.equal(result.posts,1);
 assert.deepEqual(x.store.data.acquisition.posts.map(p=>p.url),[relevant.url]);
 const searches=x.store.data.acquisition.campaigns[0].searches;
 assert.deepEqual([searches[0].status,searches[0].observedPosts,searches[0].observedMatched],['completed',2,1]);

 x.service.browser.searchPlatformPage=async()=>readPage(url,[unrelated],{source:'live_browser_dom'});
 const unmatched=await x.service.call('campaign_search',{...params,collect:true});
 assert.deepEqual([unmatched.posts,unmatched.comments], [0,0]);
 assert.match(unmatched.platforms[0].message,/已核实.*1.*篇.*未找到/u);
 assert.deepEqual(x.store.data.acquisition.posts.map(p=>p.url),[relevant.url]);
 assert.deepEqual([searches[1].status,searches[1].observedPosts,searches[1].observedMatched],['unmatched',1,0]);
});

test('跨行业原帖按文字来源筛选，不把不可读候选或旧规则当成效果，重新打开仍只有一篇',async t=>{
 const x=await setup(t),query='博物馆展品修复',url='https://www.douyin.com/search/'+encodeURIComponent(query);
 const params={campaignId:'campaign',profileId:'video',scope:'account',query};
 const metadata={url:'https://www.douyin.com/video/8001',title:query+' 98个赞',titleSource:'搜索卡片',summary:query};
 const verified={url:'https://www.douyin.com/video/8002',title:'修复工作记录',description:'修复博物馆展品时要核对登记编号'};
 const other={url:'https://www.douyin.com/video/8003',title:'修复酒店家具'};
 let offered=[metadata,verified,other,verified];
 x.service.browser.searchPlatformPage=async()=>readPage(url,offered,{source:'live_browser_dom'});
 const before=x.store.data.acquisition.jobs.length;
 await assert.rejects(x.service.call('campaign_search',{...params,query:'怎么 如何'}),{code:'invalid_query'});
 assert.equal(x.store.data.acquisition.jobs.length,before);
 await x.service.call('campaign_search',params);
 const saved=x.store.data.acquisition.campaigns[0].searches.at(-1);
 assert.deepEqual([saved.observedPosts,saved.observedMatched,saved.observedUnreadable,saved.matchVersion],[3,1,1,MATCH_VERSION]);
 offered=[metadata];
 await assert.rejects(x.service.call('campaign_search',params),{code:'search_not_ready'});
 const a=x.store.data.acquisition;
 assert.equal(a.campaigns[0].searches.at(-1).status,'failed');
 assert.deepEqual(a.posts.map(p=>p.url),[verified.url]);
 const again=await Store.open(x.store.dir);
 assert.deepEqual(again.data.acquisition.posts.map(p=>p.url),[verified.url]);
 assert.equal(again.data.acquisition.campaigns[0].searches.at(-2).observedUnreadable,1);
});

test('带行业标签的原帖经工作台两次读取后只保存一个编号，作者昵称和偏题卡均不入库',async t=>{
 const x=await setup(t),query='服装店进销存软件',url='https://www.douyin.com/search/'+encodeURIComponent(query);
 const item=(id,text)=>({url:'https://www.douyin.com/video/'+id,title:text,description:text});
 const yes=item('8811','开服装店的朋友们用过吗？#进销存系统 #服装管理软件');
 const near=item('8812','服装店装修已经安排上了 #进销存系统 #服装管理软件');
 const metadata={url:'https://www.douyin.com/video/8813',title:yes.title,titleSource:'搜索卡片'};
 x.service.browser.searchPlatformPage=async()=>readPage(url,[near,yes,metadata,yes],{source:'live_browser_dom'});
 const args={campaignId:'campaign',profileId:'video',scope:'account',query};
 for(const n of [1,2]){
  await x.service.call('campaign_search',{...args,requestId:'product-tags-'+n});
  const row=x.store.data.acquisition.campaigns[0].searches.at(-1);
  assert.deepEqual([row.observedPosts,row.observedMatched,row.observedUnreadable,row.posts],[3,1,1,1]);
 }
 const again=await Store.open(x.store.dir),a=again.data.acquisition;
 assert.deepEqual(a.posts.map(p=>p.url),[yes.url]);
 assert.deepEqual(a.history.slice(0,2).map(h=>h.newPostIds.length),[0,1]);
});

test('工作台请求降级到旧采集入口时仍按同一规则入库',async t=>{
 const q='图书馆阅读推广',p={campaignId:'campaign',profileId:'video',scope:'account',query:q,requestId:'fallback-relevance'};
 const x=await setup(t,{open:(_profile,url)=>readPage(url,[
  {url:'https://www.douyin.com/video/8111',title:'图书馆的桌椅采购公告'},
  {url:'https://www.douyin.com/video/8112',title:'在图书馆组织阅读推广的经验'}])});
 await x.service.call('campaign_search',p);
 assert.deepEqual(x.store.data.acquisition.posts.map(p=>p.url),['https://www.douyin.com/video/8112']);
 assert.equal(x.store.data.acquisition.campaigns[0].searches.at(-1).matchVersion,MATCH_VERSION);
});

test('内置搜索发现读取频率限制后其他入口也会停下',async t=>{
 const x=await setup(t);let sessions=0,submissions=0;
 x.service.browser.verifySearchSession=async()=>{sessions++;return {status:'rate_limited',reason:'rate_limited'};};
 x.service.browser.searchPlatformPage=async()=>{submissions++;throw Error('读取受限期间不应提交搜索');};
 const args={profileId:'red',query:'咖啡店选址'};
 await assert.rejects(x.service.call('browse_search',args),{code:'rate_limited'});
 assert.equal(x.service.state().platformAccess.xhs.readAllowed,false);
 const stopped=await x.service.call('campaign_search',{...args,campaignId:'campaign',scope:'account'});
 assert.equal(stopped.status,'skipped');assert.equal(sessions,1);assert.equal(submissions,0);
});

test('点击搜索封面后只收录从本次关键词核实的那一篇，并在历史中保留部分读取状态',async t=>{
  const x=await setup(t),query='预约流程',page=`https://www.douyin.com/search/${encodeURIComponent(query)}`;
  const work=urlFor(accounts[1]);
  const params={campaignId:'campaign',profileId:'video',scope:'account',query,maxPosts:1};
  let source=page,landing=work,workId=code;
  x.service.browser.searchPlatformPage=async()=>readPage(landing,[{id:workId,url:work,title:'预约流程'}],{searchState:'partial',searchOriginURL:source});
  const good=await x.service.call('campaign_search',params);
  assert.deepEqual([good.posts,good.status,good.platforms[0].searchFinished],[1,'partial',true]);
  assert.equal(x.store.data.acquisition.campaigns[0].searches.at(-1).status,'partial');
  source='https://www.douyin.com/search/other';
  const wrongKeyword=await x.service.call('campaign_search',params);
  assert.deepEqual([wrongKeyword.posts,wrongKeyword.status],[0,'blocked']);
  source=page;landing='https://www.douyin.com/video/333';
  assert.equal((await x.service.call('campaign_search',params)).status,'blocked');
  landing=page;workId='555';
  assert.equal((await x.service.call('campaign_search',params)).status,'blocked');
  assert.equal(x.store.data.acquisition.posts.length,1);
});

test('a per-platform cap bounds a large repeated result page, further queries and the final denominator',async t=>{
  const x=await setup(t,{open:(profile,url,query)=>readPage(url,Array.from({length:2000},(_,index)=>({
    url:urlFor(profile,String(700000000+index%50).padStart(24,'1')),title:query+' 样本'
  })))});
  const result=await x.service.call('campaign_search',{...input,maxPosts:2});
  assert.deepEqual(result.platforms.map(state=>state.posts),[2,2]);
  assert.equal(x.store.data.acquisition.posts.length,4);assert.equal(result.posts,4);
  assert.deepEqual(x.visits.map(visit=>visit.query),[keywords[0],keywords[0]]);
  const samples=x.store.data.acquisition.campaigns[0].searches;
  assert.ok(samples.length===2&&samples.every(sample=>sample.posts===2&&sample.matched===2));
  const {queriesDone,queriesTotal}=x.store.data.acquisition.jobs[0].progress;
  assert.deepEqual([queriesDone,queriesTotal],[2,2]);
});

test('a failed navigation combined with an empty secondary response is not a successful zero-result search',async t=>{
  const x=await setup(t,{open:()=>{throw Object.assign(new Error('模拟导航超时'),{code:'browser_timeout'});}});
  x.service.collector={status:()=>({available:true}),search:async()=>({posts:[]})};
  await assert.rejects(x.service.call('campaign_search',{scope:'account',profileId:'red',campaignId:'campaign',query:'咖啡店选址'}),/加载|就绪|超时/);
  assert.equal(x.store.data.acquisition.jobs[0].status,'failed');
});

test('two selected platform sessions overlap, keep keyword order, and commit unique works', async t => {
  const rendezvous = Promise.withResolvers();
  let active = 0, peak = 0;
  const x = await setup(t, {open:async (p, url, query) => {
    peak = Math.max(peak, ++active);
    try {
      if (query === keywords[0]) {
        if (active === 2) rendezvous.resolve();
        const timer = setTimeout(() => rendezvous.resolve(), 1000);
        try { await rendezvous.promise; } finally { clearTimeout(timer); }
      }
      return readPage(url, [{url:urlFor(p),title:query}, {url:urlFor(p) + '?source=other',title:query}]);
    } finally { active--; }
  }});
  const apiCalls=[];
  x.service.collector = {status:() => ({available:true}), search:async profile => {apiCalls.push(profile.platform);}};
  const result = await x.service.call('campaign_search', input);
  assert.equal(peak, 2);
  assert.deepEqual(apiCalls,['douyin','douyin','douyin']);
  assert.equal(result.status, 'completed');
  assert.equal(result.posts, 2);
  assert.deepEqual(result.platforms.map(s => [s.profileId,s.platform,s.status,s.posts]), [
    ['red','xhs','completed',1], ['video','douyin','completed',1]
  ]);
  for (const p of accounts) {
    assert.deepEqual(x.visits.filter(v => v.id === p.id).map(v => v.query), keywords);
    assert.deepEqual(x.store.data.acquisition.posts.find(s => s.platform === p.platform).keywords, keywords);
  }
  assert.ok(x.visits.every(v => v.options?.activate === false));
  const disk = JSON.parse(await fs.readFile(x.store.file, 'utf8'));
  assert.equal(disk.activeProfileId, 'red');
  assert.deepEqual(disk.acquisition.jobs[0].platforms, result.platforms);
  assert.equal(disk.acquisition.posts.length, 2);
  assert.equal(disk.acquisition.campaigns[0].searches.length, 6);
  assert.deepEqual(Object.keys(disk.snapshots).sort(), ['red','video']);
});

for (const gate of ['rate_limited', 'verification_required']) {
  test(gate + ' stops only that platform and keeps its first page', async t => {
    const x = await setup(t, {searchScrolls:2, scroll:(p, snap) => p.platform === 'xhs'
      ? readPage(snap.url, [{url:urlFor(p,'aaaaaaaaaaaaaaaaaaaaaaaa')}], {gate})
      : snap});
    const result = await x.service.call('campaign_search', input);
    assert.equal(result.status, 'partial');
    assert.equal(result.posts, 2);
    assert.deepEqual(result.platforms.map(s => [s.status,s.posts]), [['blocked',1],['completed',1]]);
    assert.deepEqual(x.visits.filter(v => v.id === 'red').map(v => v.query), [keywords[0]]);
    assert.deepEqual(x.visits.filter(v => v.id === 'video').map(v => v.query), keywords);
    assert.equal(x.store.data.acquisition.campaigns[0].searches.find(s => s.platform === 'xhs').posts, 1);
    assert.equal(x.store.data.logs[0].type, 'warning');
  });
}

test('a failed session returns its error while the other platform completes', async t => {
  const x = await setup(t, {open:async (p,url) => {
    if (p.id === 'video') throw Error('浏览器进程已关闭');
    return readPage(url,[{url:urlFor(p)}]);
  }});
  const result = await x.service.call('campaign_search', input);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.platforms.map(s => s.status), ['completed','failed']);
  assert.match(result.platforms[1].message, /已关闭/);
  assert.equal(result.posts, 1);
  assert.equal(x.visits.filter(v => v.id === 'video').length, 1);
});

test('a redirected search cannot import results from an unrelated page', async t => {
  const x = await setup(t, {open:async (p, url) =>
    readPage(p.id === 'red' ? 'https://www.xiaohongshu.com/explore' : url, [{url:urlFor(p)}])});
  const result = await x.service.call('campaign_search', input);
  assert.equal(result.status, 'partial');
  assert.equal(result.platforms[0].posts, 0);
  assert.equal(result.posts, 1);
  assert.match(result.platforms[0].message, /搜索页/);
});

test('cancellation retains saved results and prevents subsequent keywords on both platforms', async t => {
  const waiting = Promise.withResolvers(), release = Promise.withResolvers();
  let second = 0;
  const x = await setup(t, {open:async (p,url,query) => {
    if (query === keywords[1]) {
      if (++second === 2) waiting.resolve();
      await release.promise;
    }
    return readPage(url,[{url:urlFor(p)}]);
  }});
  const work = x.service.call('campaign_search', input);
  try {
    await Promise.race([waiting.promise, work.then(() => assert.fail('search ended before both second keywords'))]);
    assert.equal((await x.service.call('collection_cancel')).requested, true);
  } finally { release.resolve(); }
  const result = await work;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.posts, 2);
  assert.ok(result.platforms.every(s => s.status === 'cancelled' && s.posts === 1));
  assert.ok(x.visits.every(v => v.query !== keywords[2]));
  const disk = JSON.parse(await fs.readFile(x.store.file, 'utf8'));
  assert.equal(disk.acquisition.jobs[0].status, 'cancelled');
  assert.equal(disk.acquisition.posts.length, 2);
});

test('second account must be persistent and from another platform', async t => {
  const x = await setup(t);
  x.store.data.profiles.push({id:'same',platform:'xhs'}, {id:'guest',platform:'douyin',temporary:true});
  for (const [other,error] of [['red','same_platform'],['same','same_platform'],['guest','account_required'],['missing','profile_missing']]) {
    await assert.rejects(x.service.call('campaign_search', {...input,parallelProfileId:other}), {code:error});
  }
  assert.equal(x.visits.length, 0);
});

test('legacy single-account search retains the existing collection engine and focus behavior', async t => {
  const x = await setup(t);
  x.store.data.activeProfileId='video';
  const calls = [];
  x.service.collector = {status:() => ({available:true}), search:async (p,query) => {
    calls.push([p.id,query]);
    return {posts:[{url:urlFor(p),title:'已找到'}]};
  }};
  const result = await x.service.call('campaign_search',{campaignId:'campaign',profileId:'video',scope:'account',query:keywords[0]});
  assert.equal(result.posts, 1);
  assert.deepEqual(calls, [['video',keywords[0]]]);
  assert.notEqual(x.visits[0].options?.activate, false);
  assert.equal(x.store.data.acquisition.jobs[0].engine, 'MediaCrawler');
  assert.equal(x.store.data.acquisition.posts[0].source, 'MediaCrawler');
});

test('legacy auto-collection publishes live progress on the original search job', async t => {
  const x = await setup(t);
  let seen = false;
  x.service.on('changed', () => {
    if (x.store.data.acquisition.jobs[0]?.message === '正在读取本地样本的评论') seen = true;
  });
  x.service.acquisition.collectOne = async (_post,_profile,progress) => {
    progress.message = '正在读取本地样本的评论';
    await x.service.acquisition.save();
  };
  const result = await x.service.call('campaign_search', {
    campaignId:'campaign', profileId:'red', scope:'account', query:keywords[0], collect:true
  });
  assert.equal(result.status,'completed');
  assert.equal(seen,true);
});

test('搜索后读取评论按原帖隔离跳转错误，账号验证和账号切换仍停止同一账号', async t => {
  const scenarios=['redirect_on_open','redirect_during_read','redirect_on_last_read','verification_required','profile_changed'];
  for(const [p,scenario] of accounts.flatMap(profile=>scenarios.map(scenario=>[profile,scenario]))){
    const x=await setup(t),query=keywords[0],term=encodeURIComponent(query);
    const searchUrl=p.platform==='xhs'?`https://www.xiaohongshu.com/search_result?keyword=${term}`:`https://www.douyin.com/search/${term}`;
    const works=[1,2,3].map(n=>({url:urlFor(p,code.slice(0,-1)+n),title:`门店预约流程 ${n}`}));
    const ids=works.map(work=>p.platform+':'+work.url.split('/').at(-1));
    const affected=scenario==='redirect_on_last_read'?2:0;
    const foreign=readPage(urlFor(p,code.slice(0,-1)+'9'),[],{comments:[{id:'foreign',text:'其他原帖的评论',author:'访客'}]});
    const opened=[],closed=[];
    x.service.browser.background=true;
    x.service.browser.close=async profile=>closed.push(profile.id);
    let current=readPage(searchUrl,[]),redirectOnRead=false;
    x.service.browser.searchPlatformPage=async()=>readPage(searchUrl,works,{source:'live_browser_dom',searchState:'results'});
    x.service.browser.read=async()=>{
      if(redirectOnRead){redirectOnRead=false;current=foreign;}
      return current;
    };
    x.service.browser.open=async(_profile,url)=>{
      opened.push(url);
      if(url===works[0].url){
        if(scenario==='redirect_on_open')return current=foreign;
        if(scenario==='verification_required')return current={...foreign,gate:scenario};
        if(scenario==='profile_changed')throw Object.assign(new Error('登录账号已变化'),{code:scenario});
      }
      return current=readPage(url,[],{comments:[{id:'same-id',text:'这篇如何预约？',author:'访客'}]});
    };
    x.service.browser.comments=async()=>{
      redirectOnRead=['redirect_during_read','redirect_on_last_read'].includes(scenario)&&current.url===works[affected].url;
      return current;
    };
    x.service.browser.preferLatest=async()=>({applied:false});
    x.service.browser.collectionControls=async()=>({end:true,visible:true});
    const result=await x.service.call('campaign_search',{campaignId:'campaign',profileId:p.id,scope:'account',query,
      requestId:scenario,serial:true,collect:true,engine:'browser'});
    const localFailure=scenario.startsWith('redirect_');
    const expectedRefs=localFailure?ids.slice(scenario==='redirect_on_open'?1:0):[];
    assert.deepEqual(opened,(localFailure?works:works.slice(0,1)).map(work=>work.url),scenario);
    assert.deepEqual(closed,[p.id]);
    assert.equal(result.status,localFailure?'partial':'blocked',scenario);
    assert.equal(result.platforms[0].commentIssue,result.status,scenario);
    if(localFailure)assert.match(result.message,/原帖.*变化/u);
    const store=await Store.open(x.store.dir);
    const record=store.data.acquisition.history.find(h=>h.id===result.batchId);
    assert.deepEqual(record.commentRefs.map(ref=>ref.postId),expectedRefs,scenario);
    assert.equal(result.comments,expectedRefs.length,scenario);
    assert.equal(store.data.acquisition.posts.find(post=>post.id===ids[affected]).coverage.reason,localFailure?'page_changed':'blocked',scenario);
    assert.ok(store.data.acquisition.posts.every(post=>post.comments.every(comment=>comment.id!=='foreign')),scenario);
    if(localFailure)assert.equal(store.data.snapshots[p.id].url,works.at(-1).url,scenario);
  }
});

test('batch progress exposes each phase, the true denominator and this run’s distinct comments', async t => {
  const x = await setup(t);
  const frames = [];
  x.service.on('changed', () => {
    const job = x.store.data.acquisition.jobs[0];
    if (job?.progress) frames.push(structuredClone(job));
  });
  x.service.browser.read = async () => readPage('', []);
  x.service.collector = {
    status: () => ({available:true}),
    search: async (p,q) => ({posts:[1,2].map(i => ({url:urlFor(p,code.slice(0,-1)+i),title:q+i}))}),
    async collect({post,onProgress}) {
      const comment = {id:'same-id-on-both-posts',text:'样例',author:'读者'};
      const page = {comments:[comment],observedIds:[comment.id],coverage:{loaded:1,rounds:1,reason:'running'}};
      await onProgress(page);
      await onProgress({...page,coverage:{...page.coverage,rounds:2,reason:'end_observed'}});
      return {...page,reason:'end_observed'};
    }
  };
  const result = await x.service.call('campaign_search',{campaignId:'campaign',profileId:'video',scope:'account',query:'预约',collect:true,requestId:'progress-case'});
  assert.equal(result.posts,2);
  assert.ok(frames.some(j=>j.progress.phase==='search'&&j.progress.queriesTotal===1));
  assert.ok(frames.some(j=>j.status==='running'&&j.progress.phase==='comments'&&j.progress.postsDone===0&&j.progress.commentsRead===1));
  const last=frames.at(-1);
  assert.equal(last.requestId,'progress-case');
  assert.deepEqual([last.status,last.progress.postsFound,last.progress.queriesDone,last.progress.postsDone,last.progress.postsTotal,last.progress.commentsRead],['completed',2,1,2,2,2]);
});

test('analysis overlaps the next RPA page and the last model result belongs to the same batch',async t=>{
  const x=await setup(t),profile=accounts[1];
  const firstCall=Promise.withResolvers(),finishModel=Promise.withResolvers(),secondPage=Promise.withResolvers();
  const postUrl=urlFor(profile);
  const prices=[1,2].map(i=>({id:'row-'+i,author:'买家',author_id:'buyer-a',text:'请问预约系统多少钱？'}));
  x.service.browser.read=async()=>readPage(postUrl,[]);
  x.service.collector={
    status:()=>({available:true}),
    search:async()=>({posts:[{url:postUrl,title:'预约系统'}]}),
    async collect({onProgress}){
      await onProgress({comments:prices.slice(0,1),observedIds:['row-1'],coverage:{loaded:1,rounds:1}});
      await firstCall.promise;
      await onProgress({comments:prices,observedIds:['row-1','row-2'],coverage:{loaded:2,rounds:2}});
      secondPage.resolve();
      return {observedIds:['row-1','row-2'],reason:'end_observed'};
    }
  };
  let calls=0;
  Object.defineProperty(x.service,'ai',{value:{status:()=>({configured:true}),complete:async messages=>{
    calls++;firstCall.resolve();await finishModel.promise;
    const {comments}=JSON.parse(messages.at(-1).content);
    return {model:'fixture',message:{content:JSON.stringify({items:comments.map(c=>({row:c.row,intent:'需要了解',whole:true}))})}};
  }}});
  const args={campaignId:'campaign',profileId:profile.id,scope:'account',query:'预约',collect:true,identifyIntent:true};
  const task=x.service.call('campaign_search',args);
  try{
    await Promise.race([secondPage.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('RPA 被意向识别阻塞')),3000);timer.unref();})]);
    const job=x.store.data.acquisition.jobs[0];
    assert.equal(job.status,'running');assert.equal(job.progress.commentsRead,2);
    assert.equal(job.progress.commentTypesChecked,1);
    assert.equal(x.service.state().acquisition.posts[0].comments[0].commentCategory,'价格咨询');
    assert.equal((await x.service.call('collection_cancel',{jobId:'other-job'})).requested,false);
  }finally{finishModel.resolve();}
  const result=await task;
  assert.equal(result.intentCustomers,1);assert.equal(x.store.data.acquisition.jobs[0].progress.intentChecked,2);
  assert.equal(x.store.data.acquisition.jobs[0].progress.commentTypesChecked,2);
  assert.deepEqual(x.store.data.acquisition.posts[0].comments.map(c=>c.typeAssessment.label),['价格咨询','价格咨询']);
  assert.equal(x.store.data.acquisition.campaigns[0].searches.at(-1).categorized,2);
  assert.equal(x.store.data.acquisition.leads.length,2);
  const initialCalls=calls;await x.service.call('campaign_search',args);
  assert.equal(calls,initialCalls);assert.equal(x.store.data.acquisition.leads.length,2);
});

test('two distinct platform sessions can collect in parallel and local recognition preserves uncertainty',async t=>{
  const x=await setup(t),arrived=Promise.withResolvers();let activeReads=0,peak=0;
  const rows=[{id:'p',author:'客户',author_id:'reader-a',text:'请问怎么收费？'},{id:'q',author:'路人',author_id:'reader-b',text:'今天看到了这条视频'}];
  const snapshot=p=>readPage(urlFor(p),[],{comments:rows,capturedAt:new Date().toISOString()});
  async function waitForOtherPlatform(){
    peak=Math.max(peak,++activeReads);if(peak===2)arrived.resolve();
    const timer=AbortSignal.timeout(2000);
    try{await Promise.race([arrived.promise,new Promise((_,reject)=>timer.addEventListener('abort',()=>reject(Error('平台读取未重叠')),{once:true}))]);}
    finally{activeReads--;}
  }
  x.service.browser.read=async p=>snapshot(p);
  x.service.browser.comments=async p=>{assert.equal(p.platform,'xhs');await waitForOtherPlatform();return snapshot(p);};
  x.service.browser.preferLatest=async()=>({applied:false});
  x.service.browser.collectionControls=async()=>({end:true});
  Object.defineProperty(x.service,'ai',{value:{status:()=>({configured:false}),complete:()=>{throw Error('unexpected model call');}}});
  x.service.collector={
    status:()=>({available:true}),search:async p=>({posts:[{url:urlFor(p),title:'门店预约系统'}]}),
    async collect({profile,onProgress}){
      assert.equal(profile.platform,'douyin');await waitForOtherPlatform();
      await onProgress({comments:rows,observedIds:['p','q'],coverage:{loaded:2,rounds:1}});
      return {observedIds:['p','q'],reason:'end_observed'};
    }
  };
  const result=await x.service.call('campaign_search',{...input,query:'预约',collect:true,identifyIntent:true});
  assert.equal(peak,2);assert.equal(result.intentCustomers,2);assert.equal(result.comments,4);
  const p=x.store.data.acquisition.jobs[0].progress;
  assert.deepEqual([p.intentMode,p.postsDone,p.postsTotal,p.intentChecked,p.commentsRead],['rules',2,2,2,4]);
  for(const sample of x.store.data.acquisition.campaigns[0].searches){
    assert.deepEqual([sample.comments,sample.checked],[2,1]);assert.equal(Object.hasOwn(sample,'customers'),false);
  }
});

async function singleObservedInquiry(t, complete) {
  const x=await setup(t), profile=accounts[1];
  const inquiry={id:'inquiry',author_id:'buyer',author:'店主',text:'已经阅读了预约管理的介绍。'.repeat(14)+'请问怎么收费？'};
  x.service.browser.read=async()=>readPage(urlFor(profile),[]);
  Object.defineProperty(x.service,'ai',{value:{status:()=>({configured:true}),complete}});
  x.service.collector={
    status:()=>({available:true}),search:async()=>({posts:[{url:urlFor(profile),title:'门店预约系统'}]}),
    async collect({onProgress}){
      await onProgress({comments:[inquiry],observedIds:[inquiry.id],coverage:{rounds:1,loaded:1}});
      return {observedIds:[inquiry.id],reason:'end_observed'};
    }
  };
  return {x,run:()=>x.service.call('campaign_search',{campaignId:'campaign',profileId:profile.id,scope:'account',query:'预约',collect:true,identifyIntent:true})};
}

test('if the model is unavailable, local evidence includes the actual buying question in a long comment',async t=>{
  let attempts=0;
  const {x,run}=await singleObservedInquiry(t,async()=>{
    attempts++;
    throw Object.assign(new Error('模拟模型暂不可用，原始回执详情'),{code:'model_upstream'});
  });
  const result=await run();
  assert.equal(result.status,'completed');assert.equal(result.intentCustomers,1);
  const live=x.store.data.acquisition.jobs[0].progress,post=x.store.data.acquisition.posts[0];
  assert.equal(live.intentMode,'fallback');
  assert.deepEqual(live.intentModelFailure,{code:'model_upstream',requests:1});
  assert.deepEqual(post.analysisProgress.modelFailure,live.intentModelFailure);
  assert.equal(post.analysisProgress.requests,1);assert.equal(attempts,1);
  assert.doesNotMatch(JSON.stringify(live.intentModelFailure),/原始回执详情/u);
  const lead=x.store.data.acquisition.leads[0];
  assert.ok(lead.quote.includes('怎么收费'));assert.ok(lead.comment.includes(lead.quote));
});

test('stopping while the final intent response is pending returns cancelled and retains the original comment',async t=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const {x,run}=await singleObservedInquiry(t,async()=>{
    entered.resolve();await release.promise;
    return {model:'fixture',message:{content:JSON.stringify({items:[{row:1,intent:'需要了解',quote:'请问怎么收费'}]})}};
  });
  const result=run();
  try{
    await Promise.race([entered.promise,result.then(()=>assert.fail('模型未启动'))]);
    await new Promise((resolve,reject)=>{
      const deadline=Date.now()+4000;
      function check(){
        if(x.store.data.acquisition.jobs[0]?.progress.phase==='intent')return resolve();
        if(Date.now()>=deadline)return reject(new Error('未等待末批识别'));
        setTimeout(check,10);
      }
      check();
    });
    const job=x.store.data.acquisition.jobs[0];
    assert.equal(job.status,'running');
    assert.equal((await x.service.call('collection_cancel',{jobId:job.id})).requested,true);
  }finally{release.resolve();}
  const finished=await result;
  assert.equal(finished.status,'cancelled');assert.equal(finished.intentCustomers,0);assert.equal(finished.comments,1);
  assert.equal(x.store.data.acquisition.posts[0].comments.length,1);
  assert.equal(x.store.data.acquisition.jobs[0].status,'cancelled');
  const [sample]=x.store.data.acquisition.campaigns[0].searches;
  assert.deepEqual([sample.comments,sample.checked],[1,0]);assert.ok(!Object.hasOwn(sample,'customers'));
});

test('an explicitly selected background account can read its post without taking browser focus', async t => {
  const x = await setup(t);
  const opened = [];
  x.service.browser.read = async () => readPage('', []);
  x.service.browser.open = async (p,url,options) => {
    opened.push([p.id,options?.activate]);
    return readPage(url, [], {gate:'login_required'});
  };
  for (const p of accounts) {
    const postId = p.platform + ':' + code;
    x.store.data.acquisition.posts.push({
      id:postId, platform:p.platform, profileId:p.id, url:urlFor(p), title:'样本', comments:[], coverage:{}
    });
    await x.service.call('post_collect', {postId, profileId:p.id, engine:'browser'});
    assert.equal(x.store.data.activeProfileId,'red');
  }
  assert.deepEqual(opened,[['red',true],['video',false]]);
});

test('a single search using a nonselected account also leaves its view in the background', async t => {
  const x = await setup(t);
  await x.service.call('campaign_search',{campaignId:'campaign',profileId:'video',scope:'account',query:keywords[0]});
  assert.equal(x.visits[0].options?.activate,false);
  assert.equal(x.store.data.activeProfileId,'red');
});

test('the parallel writers respect the remaining post capacity', async t => {
  const x = await setup(t);
  x.service.config.acquisition.maxStoredPosts=500;
  x.store.data.acquisition.posts = Array.from({length:499}, (_,i) => ({id:'saved'+i}));
  const result = await x.service.call('campaign_search', {...input,query:keywords[0]});
  assert.equal(x.store.data.acquisition.posts.length, 500);
  assert.equal(result.posts, 1);
  assert.ok(result.platforms.some(s => /容量/.test(s.message)));
});

test('automatic comment reads process each found post serially across platforms', async t => {
  const x = await setup(t, {open:async (p,url,query) => readPage(url,[{
    url:urlFor(p, '12345678901234567890123' + keywords.indexOf(query)),title:query
  }])});
  let active = 0, peak = 0;
  const platforms = [];
  x.service.acquisition.collectOne = async (_post,p) => {
    platforms.push(p.platform);
    peak = Math.max(peak, ++active);
    await new Promise(r => setImmediate(r));
    active--;
  };
  const result = await x.service.call('campaign_search',{...input,collect:true});
  assert.equal(result.posts, 6);
  assert.equal(platforms.length, result.posts);
  assert.equal(new Set(platforms).size, 2);
  assert.equal(peak, 1);
});

test('the single search job retains the queue until both sessions settle', async t => {
  const holding = Promise.withResolvers(), release = Promise.withResolvers();
  let stops = 0;
  const x = await setup(t, {open:async (p,url) => {
    if (++stops === 2) holding.resolve();
    if (p.id === 'video') await release.promise;
    return readPage(url,[]);
  }});
  let analysisStarted = false;
  x.service.acquisition.reanalyze = async args => { analysisStarted = true; return args; };
  const work = x.service.call('campaign_search',{...input,query:keywords[0]});
  let analysis;
  try {
    await Promise.race([holding.promise, work.then(() => assert.fail('sessions did not overlap'))]);
    analysis = x.service.call('post_analyze',{postId:'saved-post'});
    const pending = x.store.data.jobs.find(j => j.name === 'post_analyze');
    assert.equal(pending?.status, 'queued');
    assert.equal(analysisStarted, false);
  } finally { release.resolve(); }
  await work;
  assert.deepEqual(await analysis, {postId:'saved-post'});
  assert.deepEqual(toolDefinitions.find(d => d.name === 'post_analyze').inputSchema.required, ['postId']);
});

test('reopening an interrupted search retains finished platforms and closes pending ones', async t => {
  const x = await setup(t);
  x.store.data.acquisition.jobs.unshift({kind:'search',status:'running',platforms:[
    {profileId:'red',status:'completed',posts:2}, {profileId:'video',status:'running',posts:1}
  ]});
  await x.store.save();
  const reopened = await Store.open(x.store.dir);
  const job = reopened.data.acquisition.jobs[0];
  assert.equal(job.status,'interrupted');
  assert.deepEqual(job.platforms.map(s => [s.status,s.posts]), [['completed',2],['interrupted',1]]);
});

test('执行明细按真实平台、关键词及原帖记录新增、已有和失败，错误页没有候选数',async t=>{
 const x=await setup(t),query='预约流程';
 x.service.browser.searchPlatformPage=async(p,q,_signal,_options,observe)=>{
  observe?.({stage:'submitted',method:p.platform==='xhs'?'public_search_suggestion':'button'});
  if(p.platform==='douyin')throw Object.assign(new Error('平台返回首页'),{code:'search_navigation_failed'});
  const item={title:'预约流程这篇原帖',url:urlFor(p)};
  return readPage('https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent(q),[item,item],{source:'live_browser_dom',quality:{observedPosts:8,observedMatched:1}});
 };
 for(const [run,outcome] of ['新增入库','已在库'].entries()){
  await x.service.call('campaign_search',{...input,query,serial:true});
  const j=x.store.data.acquisition.jobs[0],rows=j.progress.activity;
  assert.ok(Array.isArray(rows));assert.equal(rows[0].type,'task');assert.equal(rows.at(-1).type,'finish');
  assert.deepEqual(rows.map(r=>r.seq),Array.from({length:rows.length},(_,i)=>i+1));
  assert.match(rows.find(r=>r.type==='submit'&&r.platform==='xhs').detail,/普通笔记搜索建议/);
  const works=rows.filter(r=>r.type==='post');assert.equal(works.length,1);assert.equal(works[0].subject,'预约流程这篇原帖');assert.match(works[0].detail,new RegExp(outcome));
  assert.match(rows.find(r=>r.type==='result').detail,/候选 8 篇.*相关 1 篇/);
  if(run===0)assert.match(rows.find(r=>r.type==='issue').detail,/平台返回首页/);
  else assert.match(rows.find(r=>r.type==='skip').detail,/稍后可重试/);
  assert.equal(rows.filter(r=>r.type==='result'&&r.platform==='douyin').length,0);
  assert.ok(rows.findIndex(r=>r.platform==='douyin')>rows.findIndex(r=>r.type==='result'));
  assert.equal(x.store.data.acquisition.history[0].added,run===0?1:0);
 }
});
test('串行后台切账号及任务退出均释放读取窗口，保留可见窗口',async t=>{
 for(const background of [true,false]){
  const {service}=await setup(t),active=new Set(),closed=[];let peak=0;
  const browser=service.browser;
  browser.background=background;
  browser.verifySearchSession=async p=>{active.add(p.id);peak=Math.max(peak,active.size);return {status:'ready'};};
  browser.close=async p=>{closed.push(p.id);active.delete(p.id);};
  await service.call('campaign_search',{...input,query:keywords[0],requestId:'serial-reader',serial:true});
  assert.deepEqual(closed,background?['red','video']:[]);
  assert.equal(peak,background?1:2);
  assert.equal(active.size,background?0:2);
 }
});
test('作者主页入口核实同主题种子和同作者笔记，按标题去重，普通搜索冷却仍生效',async t=>{
 const x=await setup(t), author='a'.repeat(24),note='b'.repeat(24),baseURL='https://www.xiaohongshu.com/user/profile/'+author;
 const seed={id:'xhs:'+code,platform:'xhs',url:urlFor(accounts[0]),title:'预约流程样例',campaignIds:['campaign'],keywords:[],comments:[]};
 const data=x.store.data.acquisition;
 data.posts.push(seed,{...seed,id:'outside',campaignIds:['elsewhere']});
 x.store.data.searchCooldowns={xhs:new Date(Date.now()+300000).toISOString()};
 let reads=0,bad=false;
 const query='预约流程',args={campaignId:'campaign',profileId:'red',scope:'account',query,authorSourcePostId:seed.id};
 x.service.browser.searchPlatformPage=async()=>assert.fail('作者入口不能提交普通关键词');
 x.service.browser.readXhsAuthorNotes=async(_profile,original)=>{
  reads++;assert.equal(original.url,seed.url);
  return readPage(baseURL,[{id:note,url:baseURL+'/'+note,title:'预约流程新笔记'}, {id:note,url:baseURL+'/'+note,title:'预约流程新笔记'},
   {id:code,url:baseURL+'/'+code,title:'其他话题'}],{source:'live_browser_dom',searchAction:'public_author_notes',searchState:'author_notes',sourcePostId:seed.id,authorId:bad?'c'.repeat(24):author});
 };
 for(const changes of [{authorSourcePostId:'outside'},{profileId:'video'},{scope:'both'},{sourcePostId:seed.id}]){
  await assert.rejects(x.service.call('campaign_search',{...args,...changes}),e=>e.code==='invalid_search_source');
 }
 assert.equal((await x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',scope:'account',query})).platforms[0].session,'cooldown');
 const result=await x.service.call('campaign_search',args);
 assert.equal(reads,1);assert.equal(result.posts,1);assert.equal(result.status,'completed');
 assert.deepEqual(data.history[0].newPostIds,['xhs:'+note]);
 const sample=data.campaigns[0].searches.at(-1);
 assert.deepEqual([sample.source,sample.observedPosts,sample.observedMatched],['public_author_notes',2,1]);
 const feed=data.jobs[0].progress.activity;
 assert.ok(feed.some(r=>r.type==='source'&&r.subject===seed.title));assert.ok(feed.some(r=>r.type==='post'&&r.detail.includes('作者主页')));assert.ok(!feed.some(r=>r.type==='submit'));
 assert.equal((await x.service.call('campaign_search',args)).posts,1);assert.deepEqual(data.history[0].newPostIds,[]);
 bad=true;assert.equal((await x.service.call('campaign_search',args)).status,'blocked');assert.deepEqual(data.history[0].postIds,[]);
 x.store.data.platformPauses={xhs:{scope:'all',reason:'平台要求验证'}};
 const paused=await x.service.call('campaign_search',args);
 assert.equal(paused.platforms[0].session,'paused');assert.equal(reads,3);
});

test('作者来源可复用其他主题中完整命中的原帖，保留原帖归属并核对同署名结果',async t=>{
 const x=await setup(t),data=x.store.data.acquisition,owner='d'.repeat(24),note='e'.repeat(24);
 const seed={id:'xhs:'+code,platform:'xhs',url:urlFor(accounts[0]),title:'美容院会员管理方法',campaignIds:['elsewhere'],keywords:[],comments:[]};
 const authorURL='https://www.xiaohongshu.com/user/profile/'+owner;
 data.posts.push(seed);
 let reads=0;
 x.service.browser.readXhsAuthorNotes=async(_profile,original)=>{
  reads++;assert.equal(original.id,seed.id);
  return readPage(authorURL,[{id:note,url:authorURL+'/'+note,title:'美容院会员管理与会员档案'}],{
   source:'live_browser_dom',searchAction:'public_author_notes',searchState:'author_notes',sourcePostId:seed.id,authorId:owner
  });
 };
 const args={campaignId:'campaign',scope:'account',profileId:'red',query:'美容院会员管理',authorSourcePostId:seed.id};
 await assert.rejects(x.service.call('campaign_search',{...args,query:'美容院预约冲突'}),{code:'invalid_search_source'});
 const result=await x.service.call('campaign_search',args);
 assert.equal(reads,1);assert.equal(result.posts,1);
 assert.deepEqual(seed.campaignIds,['elsewhere']);
 assert.deepEqual(data.history[0].postIds,['xhs:'+note]);
 assert.equal(data.posts.find(p=>p.id==='xhs:'+note).authorSourcePostId,seed.id);
});

test('作者主页跨屏保存虚拟列表和重复卡片，保留正文，遇到平台验证停止',async t=>{
 const x=await setup(t),data=x.store.data.acquisition,seed={id:'xhs:'+code,platform:'xhs',url:urlFor(accounts[0]),title:'主题原帖',campaignIds:['campaign'],keywords:[],comments:[]};
 data.posts.push(seed);
 const owner='d'.repeat(24),prefix='https://www.xiaohongshu.com/user/profile/'+owner;
 const card=i=>{const id=i.toString(16).padStart(24,'0');return {id,url:prefix+'/'+id,title:'预约流程 '+i};};
 const page=(posts,end=false)=>readPage(prefix,posts,{authorEnd:end,authorId:owner,sourcePostId:seed.id,searchState:'author_notes',source:'live_browser_dom',searchAction:'public_author_notes'});
 const batch=Array.from({length:164},(_,i)=>card(i+1));
 x.service.browser.readXhsAuthorNotes=async()=>page(batch.slice(0,83));
 x.service.browser.advanceXhsAuthorNotes=async()=>page(batch.slice(82),true);
 data.posts.push({id:'xhs:'+batch[0].id,platform:'xhs',url:batch[0].url,title:'原帖完整标题',titleSource:'作品卡正文',body:'原帖完整正文',bodySource:'原帖正文',keywords:[],campaignIds:[],comments:[]});
 const args={campaignId:'campaign',scope:'account',profileId:'red',query:'预约流程',authorSourcePostId:seed.id};
 const result=await x.service.call('campaign_search',args);assert.equal(result.posts,164);assert.equal(data.history[0].newPostIds.length,163);
 assert.equal(data.jobs[0].progress.activity.length,160);assert.equal(data.campaigns[0].searches.at(-1).observedPosts,164);
 assert.equal(data.posts.find(p=>p.id==='xhs:'+batch[0].id).title,'原帖完整标题');
 let reads=0;x.service.browser.advanceXhsAuthorNotes=async()=>{reads++;throw Object.assign(Error('需要完成访问验证'),{code:'verification_required'});};
 assert.equal((await x.service.call('campaign_search',args)).status,'blocked');assert.equal(reads,1);
 assert.equal(data.history[0].postIds.length,83);assert.equal(data.campaigns[0].searches.at(-1).reason,'verification_required');
 assert.equal((await x.service.call('campaign_search',args)).platforms[0].session,'paused');
});

test('an unverified opened Douyin cover records an incomplete query and does not cool down other queries',async t=>{
 const x=await setup(t),call=query=>x.service.call('campaign_search',{campaignId:'campaign',profileId:'video',scope:'account',serial:true,query});
 const submitted=[];
 x.service.browser.searchPlatformPage=async(p,query)=>{
  submitted.push(query);
  if(query===keywords[0])throw Object.assign(new Error('作品封面已显示，未能核实这次打开的作品地址。'),{
   code:'search_not_ready',searchDiagnostics:{matchedRoute:true,clickedCover:true,coverStage:'work_permalink_unverified'}
  });
  return readPage('https://www.douyin.com/search/'+encodeURIComponent(query),[{id:code,url:urlFor(p),title:query}],{source:'live_browser_dom',searchState:'results'});
 };
 const first=await call(keywords[0]);
 assert.equal(first.status,'partial');assert.equal(first.posts,0);
 assert.equal(first.platforms[0].failureCode,'work_permalink_unverified');
 assert.equal(x.store.data.searchCooldowns?.douyin,undefined);
 assert.equal(x.store.data.acquisition.campaigns[0].searches.at(-1).reason,'work_permalink_unverified');
 const next=await call(keywords[1]);
 assert.equal(next.posts,1);assert.equal(next.status,'completed');
 assert.deepEqual(submitted,keywords.slice(0,2));
});

test('只持久化搜索框的结构证据，提交未发生时没有候选数',async t=>{
 const x=await setup(t);x.service.browser.searchPlatformPage=async()=>{throw Object.assign(Error('普通搜索框已消失，关键词未提交。'),{code:'search_input_unavailable',searchDiagnostics:{route:'home',stage:'fill',inputs:0,kind:'none',focused:false,accepted:false,rawText:'页面原文不得持久化'}});};
 await assert.rejects(x.service.call('campaign_search',{campaignId:'campaign',profileId:'red',scope:'account',serial:true,query:'酒店客房保洁'}),{code:'search_input_unavailable'});
 const a=x.store.data.acquisition,r=a.jobs[0].platforms[0];assert.equal(r.status,'failed');
 assert.deepEqual(r.searchDiagnostics.form,{stage:'fill',inputs:0,kind:'none',focused:false,accepted:false});
 assert.equal(r.searchDiagnostics.rawText,undefined);assert.equal(a.campaigns[0].searches.at(-1).observedPosts,undefined);
});
