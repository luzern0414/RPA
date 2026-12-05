import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectComments,postIdentity,mergeComments,csvCell} from '../src/collection.mjs';
import {validateIntent,Acquisition} from '../src/acquisition.mjs';
import {MediaCrawler,normalizeComment,searchPosts} from '../src/mediacrawler.mjs';
const url='https://www.xiaohongshu.com/explore/1234567890abcdef12345678';
const postId=postIdentity('xhs',url),profile={id:'profile',platform:'xhs',temporary:false};
const config={maxCollectedComments:3000,collectionMaxRounds:20,collectionStallRounds:2,collectionTimeoutMs:10000,taskTimeoutMs:10000};
const snap=(comments,extra={})=>({url,comments,capturedAt:new Date().toISOString(),...extra});
const browserFor=pages=>{let i=0;return {comments:async()=>pages[i],read:async()=>pages[i],preferLatest:async()=>({applied:false}),collectionControls:async()=>({}),collectionPause:async()=>{},scroll:async()=>{i=Math.min(i+1,pages.length-1);}};};
test('图片占位不会覆盖可核实正文，较短的真实正文可以替换图片占位',()=>{
 const image={id:'same',text:'[图片评论]',attachmentOnly:true},text={id:'same',text:'预约？'};
 const merge=(first,second)=>mergeComments([first],[second],{postId,profileId:profile.id});
 for(const [first,second] of [[image,text],[text,image]]){
  const [row]=merge(first,second);
  assert.equal(row.text,text.text);assert.equal(row.attachmentOnly,undefined);
 }
 assert.equal(merge(image,image)[0].attachmentOnly,true);
});
test('virtualized pages retain full earlier comments and stop at stall',async()=>{
 const full='完整文本'.repeat(500),pages=[snap([{id:'a',text:full}]),snap([{id:'b',text:'回复正文',parent_id:'a'}])];
 const result=await collectComments({browser:browserFor(pages),profile,postId,config});
 assert.equal(result.comments.length,2);assert.equal(result.comments[0].text,full);assert.equal(result.comments[1].parent_id,'a');assert.equal(result.reason,'stalled');
});
test('a slow visible comment load outlasts the idle threshold and remains bounded',async()=>{
 const first=snap([]),ready=snap([{id:'late',text:'评论加载完成'}]);
 const browser=browserFor([first]);
 let waits=0,scrolls=0;
 browser.read=async()=>waits>=4?ready:first;
 browser.collectionControls=async()=>({visible:true,loading:waits<4});
 browser.collectionPause=async()=>{waits++;};
 browser.scroll=async()=>{scrolls++;};
 const result=await collectComments({browser,profile,postId,config,limit:1});
 assert.deepEqual(result.observedIds,['late']);
 assert.equal(result.reason,'limit');
 assert.equal(waits,4);
 assert.equal(scrolls,0);

 waits=0;
 const limited=await collectComments({browser,profile,postId,config:{...config,collectionMaxRounds:3},limit:1});
 assert.equal(limited.reason,'round_limit');
 assert.equal(limited.rounds,3);
 assert.equal(waits,2);
});
test('reading to the visible end continues past the round budget while distinct comments arrive',async()=>{
 const pages=['a','b','c','d','e'].map(id=>snap([{id,text:`评论 ${id}`}]));
 const read=async limit=>{
  let page=0;
  const browser=browserFor(pages);
  browser.read=async()=>pages[page];
  browser.scroll=async()=>pages[++page];
  browser.collectionControls=async()=>({visible:true,canScrollForward:page<pages.length-1,end:page===pages.length-1});
  return collectComments({browser,profile,postId,config:{...config,collectionMaxRounds:3},limit});
 };
 const complete=await read(Infinity);
 assert.deepEqual(complete.observedIds,['a','b','c','d','e']);
 assert.equal(complete.reason,'end_observed');
 assert.equal(complete.rounds,6);
 const limited=await read(6);
 assert.deepEqual(limited.observedIds,['a','b','c']);
 assert.equal(limited.reason,'round_limit');
});
test('scroll movement and duplicate comments cannot renew the no-progress round budget',async()=>{
 const first=snap([{id:'same',text:'同一条评论'}]),browser=browserFor([first]);
 let offset=0;
 browser.collectionControls=async()=>({visible:true,canScrollForward:true});
 browser.scroll=async()=>{
  const before=offset;offset+=150;
  return {...first,browse:{observations:[{visible:true,before,after:offset}]}};
 };
 const result=await collectComments({browser,profile,postId,config:{...config,collectionMaxRounds:3},limit:Infinity});
 assert.deepEqual(result.observedIds,['same']);
 assert.equal(result.reason,'round_limit');
 assert.equal(result.rounds,4);
});
test('distinct comments renew the time budget within the configured task deadline',async t=>{
 t.mock.timers.enable({apis:['Date'],now:0});
 const row=index=>snap([{id:`c${index}`,text:`评论 ${index}`}]);
 const browser=browserFor([row(0)]);
 let index=0;
 browser.collectionControls=async()=>({visible:true,canScrollForward:true});
 browser.scroll=async()=>{t.mock.timers.tick(750);return row(++index);};
 const result=await collectComments({browser,profile,postId,config:{...config,collectionTimeoutMs:1000,taskTimeoutMs:3500},limit:Infinity});
 assert.deepEqual(result.observedIds,['c0','c1','c2','c3','c4']);
 assert.equal(result.reason,'time_limit');
 assert.equal(result.rounds,5);
});
test('the snapshot returned by a scroll is saved even if its rows are immediately virtualized',async()=>{
 const first=snap([{id:'first',text:'第一屏'}]);
 const next=snap([{id:'next',text:'短暂出现的下一屏'}]);
 const browser=browserFor([first]);
 browser.read=async()=>first;
 browser.scroll=async()=>next;
 const result=await collectComments({browser,profile,postId,config:{...config,collectionMaxRounds:2},limit:2});
 assert.equal(result.reason,'limit');
 assert.deepEqual(result.observedIds,['first','next']);
});
test('a verification gate returned by a scroll stops further reading and retains the first page',async()=>{
 const first=snap([{id:'first',text:'验证前已读取'}]),browser=browserFor([first]);
 let reads=0,scrolls=0;
 browser.read=async()=>{reads++;return first;};
 browser.scroll=async()=>{scrolls++;return snap([{id:'unverified',text:'验证页面残留'}],{gate:'verification_required'});};
 const result=await collectComments({browser,profile,postId,config});
 assert.equal(result.reason,'blocked');
 assert.deepEqual(result.observedIds,['first']);
 assert.equal(reads,0);
 assert.equal(scrolls,1);
});
test('reading limits retain old records without adding an oversized final page',async()=>{
  const existing=[{id:'kept',text:'已保存'}];
  const incoming=[{id:'new1',text:'新增一'},{id:'new2',text:'新增二'},{id:'kept',text:'已保存的完整正文'}];
  const snapshot=snap(incoming);
  const result=await collectComments({browser:browserFor([snapshot]),profile,postId,config,existing,limit:2});
  assert.equal(result.reason,'limit');
  assert.deepEqual(result.comments.map(c=>c.id),['kept','new1','new2']);
  assert.equal(result.comments[0].text,'已保存的完整正文');
});

test('评论采集在模型不可用时完成，默认不提交分析任务', async () => {
  const post={id:postId,url,platform:'xhs',title:'读取测试',comments:[],campaignIds:[]};
  const data={profiles:[profile],activeProfileId:profile.id,acquisition:{posts:[post],jobs:[],history:[],leads:[]}};
  const service={store:{data,save:async()=>{}},profile:()=>profile,changed:()=>{},snapshot:async()=>{},
    browser:browserFor([snap([{id:'actual-row',text:'来自页面的评论'}])]),config:{acquisition:config}};
  const acquisition=new Acquisition(service);
  let modelCalls=0;
  acquisition.analyze=acquisition.categories.schedule=async()=>{modelCalls++;throw Error('模型离线');};
  await acquisition.collect({profileId:profile.id,postId,engine:'browser',limit:1});
  assert.equal(modelCalls,0);
  assert.deepEqual(post.comments.map(c=>[c.id,c.text]),[['actual-row','来自页面的评论']]);
  assert.equal(data.acquisition.jobs[0].status,'limited');
  assert.equal(post.coverage.reason,'limit');
  assert.deepEqual(data.acquisition.history[0].commentRefs,[{postId,commentId:'actual-row'}]);
});

test('navigation to another work cannot contaminate comments',async()=>{
 const pages=[snap([{id:'a',text:'本作品'}]),snap([{id:'b',text:'其他作品'}],{url:'https://www.xiaohongshu.com/explore/aaaaaaaaaaaaaaaaaaaaaaaa'})];
 const result=await collectComments({browser:browserFor(pages),profile,postId,config});assert.equal(result.reason,'page_changed');assert.deepEqual(result.comments.map(c=>c.id),['a']);
});

test('小红书只读采集始终使用页面评论，访问限制出现时不切换页面或引擎',async()=>{
 const existing={id:'cached',text:'已保存'};
 const post={id:postId,url,platform:'xhs',title:'预约流程',comments:[existing],campaignIds:[]};
 const data={profiles:[profile],activeProfileId:profile.id,acquisition:{posts:[post],jobs:[],history:[],leads:[]}};
 const browser=browserFor([snap([{id:'page',text:'请问怎么预约？'}])]);
 let externalReads=0,navigations=0;
 browser.open=async()=>{navigations++;return snap([]);};
 const service={browser,store:{data,save:async()=>{}},profile:()=>profile,changed:()=>{},snapshot:async()=>{},config:{acquisition:config},
  collector:{status:()=>({available:true}),collect:async()=>{externalReads++;return {comments:[],observedIds:[],reason:'end_observed'};}}};
 const acquisition=new Acquisition(service);
 await acquisition.collect({profileId:profile.id,postId,engine:'mediacrawler',limit:1});
 assert.equal(externalReads,0);assert.deepEqual(post.comments.map(c=>c.id),['cached','page']);
 browser.read=async()=>snap([],{url:'https://www.xiaohongshu.com/explore',gate:'verification_required'});
 await acquisition.collect({profileId:profile.id,postId,engine:'mediacrawler',limit:1});
 assert.equal(navigations,0);assert.equal(externalReads,0);assert.equal(data.acquisition.jobs[0].status,'blocked');
 assert.equal(data.acquisition.history[0].commentRefs.length,0);assert.equal(post.comments.length,2);
});

test('评论排序后出现验证时不再读取新页或点击展开',async()=>{
 const browser=browserFor([snap([{id:'one',text:'评论'}])]);
 browser.preferLatest=async()=>({applied:true});
 browser.read=async()=>snap([{id:'other',text:'此行不得计入'}],{gate:'verification_required'});
 let controls=0;browser.collectionControls=async()=>{controls++;return {end:true};};
 const result=await collectComments({browser,profile,postId,config});
 assert.equal(result.reason,'blocked');assert.equal(controls,0);assert.deepEqual(result.observedIds,[]);
});

test('unavailable pagination falls back to the open post, and a verification gate preserves cache with zero new observations',async()=>{
 const profile={id:'video-reader',platform:'douyin',temporary:false};
 const url='https://www.douyin.com/video/1234567890',postId=postIdentity('douyin',url);
 const old={id:'cached',text:'已保存的评论'};
 const post={id:postId,url,platform:profile.platform,title:'页面',comments:[old],campaignIds:[]};
 const data={profiles:[profile],activeProfileId:profile.id,acquisition:{posts:[post],jobs:[],history:[],leads:[]}};
 let code='collector_unavailable',reads=0;
 const browser=browserFor([snap([{id:'from-page',text:'从原帖读取'}],{url})]);
 const read=browser.comments;browser.comments=(...args)=>{reads++;return read(...args);};
 const service={store:{data,save:async()=>{}},profile:()=>profile,changed:()=>{},snapshot:async()=>{},browser,
  config:{acquisition:config},collector:{status:()=>({available:true}),collect:async()=>{throw Object.assign(Error('未返回'),{code});}}};
 const acquisition=new Acquisition(service);
 await acquisition.collect({profileId:profile.id,postId,limit:1});
 assert.equal(reads,1);assert.deepEqual(post.comments.map(c=>c.id),['cached','from-page']);
 code='platform_gate';await acquisition.collect({profileId:profile.id,postId,limit:1});
 assert.equal(reads,1);assert.equal(post.comments.length,2);assert.equal(data.acquisition.history[0].comments,0);
 assert.equal(data.acquisition.jobs[0].status,'blocked');assert.match(post.coverage.message,/显示已保存的 2 条/);
});
test('gate and cancellation preserve prior collection',async()=>{
 const old=[{id:'old',text:'已读'}];let result=await collectComments({browser:browserFor([snap([],{gate:'verification_required'})]),profile,postId,config,existing:old});assert.equal(result.reason,'blocked');assert.equal(result.comments.length,1);
 const controller=new AbortController();controller.abort();result=await collectComments({browser:browserFor([]),profile,postId,config,existing:old,signal:controller.signal});assert.equal(result.reason,'cancelled');assert.equal(result.comments.length,1);
});
test('intent requires exact observed evidence and ignores invented comment IDs',()=>{
 const comments=[{id:'1',text:'想做个美容院预约小程序'}];assert.equal(validateIntent({commentId:'fake',intent:'明确需求',quote:'想做'},comments),null);assert.equal(validateIntent({commentId:'1',intent:'明确需求',quote:'预算五万'},comments),null);assert.equal(validateIntent({commentId:'1',intent:'明确需求',quote:'预约小程序'},comments).quote,'预约小程序');
});
test('merge never truncates an existing full comment and CSV blocks formulas',()=>{
 const rows=mergeComments([{id:'a',text:'完整长正文'}],[{id:'a',text:'完整'}],{postId,profileId:profile.id,capturedAt:new Date().toISOString()});assert.equal(rows[0].text,'完整长正文');assert.equal(csvCell('=HYPERLINK("x")'),'"\'=HYPERLINK(""x"")"');
});
test('MediaCrawler normalizes reply IDs, timestamps and canonical search links',()=>{
 const row=normalizeComment('xhs',{id:'child',content:'完整',create_time:1700000000000,user_info:{user_id:'u',nickname:'读者'}},'root');assert.equal(row.id,'comment-child');assert.equal(row.parent_id,'comment-root');assert.equal(row.publishedAt,'2023-11-14T22:13:20.000Z');
 assert.equal(searchPosts('xhs',{items:[{id:'1234567890abcdef12345678',note_card:{display_title:'系统'},xsec_token:'token'}]}).length,1);assert.equal(searchPosts('xhs',{items:[{id:'not-an-id',note_card:{}}]}).length,0);
});
test('API pagination reads root and nested pages once and reports accessible end',async()=>{
 const engine=new MediaCrawler({collectionPause:async()=>{}}),calls=[];engine.request=async(p,op,args)=>{calls.push([op,args.cursor]);if(op==='replies')return {comments:[{id:'reply',content:'子回复'}],has_more:false};return args.cursor?{comments:[{id:'root2',content:'第二页'}],has_more:false}:{comments:[{id:'root',content:'主评论',sub_comment_has_more:true}],has_more:true,cursor:'next'};};
 let last;const result=await engine.collect({profile,post:{id:postId,url,comments:[]},limit:500,config,onProgress:async p=>last=p});assert.equal(result.comments.length,3);assert.equal(result.reason,'end_observed');assert.equal(last.coverage.pages_finished,true);assert.equal(last.coverage.all_comments_verified,false);assert.equal(calls.length,3);
});
test('API repeated cursor stops without infinite polling and gate is not retried',async()=>{
 const engine=new MediaCrawler({collectionPause:async()=>{}});let calls=0;engine.request=async()=>{calls++;return {comments:[{id:'1',content:'正文'}],has_more:true,cursor:''};};
 let result=await engine.collect({profile,post:{id:postId,url,comments:[]},limit:500,config,onProgress:async()=>{}});assert.equal(result.reason,'stalled');assert.equal(calls,1);
 engine.request=async()=>{throw Object.assign(new Error('blocked'),{code:'platform_gate'});};result=await engine.collect({profile,post:{id:postId,url,comments:[]},limit:500,config,onProgress:async()=>{}});assert.equal(result.reason,'blocked');
});
test('a comment with an ID and no text does not consume the per-run collection quota',async()=>{
 const engine=new MediaCrawler({collectionPause:async()=>{}});
 engine.request=async()=>({comments:[{id:'missing',content:''},{id:'actual',content:'可读原文'}],has_more:false});
 const result=await engine.collect({profile,post:{id:postId,url,comments:[]},limit:1,config,onProgress:async()=>{}});
 assert.deepEqual(result.observedIds,['comment-actual']);assert.deepEqual(result.comments.map(c=>c.id),result.observedIds);
});
test('unknown reply blocks sending even if source URL query parameters changed',async()=>{
 const lead={id:'lead',postId,commentId:'c',platform:'xhs',comment:'需求'},post={id:postId,url};
 const service={store:{data:{acquisition:{leads:[lead],posts:[post]},drafts:[{profileId:profile.id,commentId:'c',url:url+'?xsec_token=old',status:'unknown'}]}},profile:()=>profile};
 await assert.rejects(new Acquisition(service).send({leadId:'lead',profileId:profile.id,text:'具体需要哪些功能？',confirm:true}),/已经尝试/);
});

test('重复展开相同内容不能耗尽全部轮次或阻止滚动其余评论',async()=>{
 const pages=[snap([{id:'one',text:'第一条'}]),snap([{id:'two',text:'下一屏'}])];
 const browser=browserFor(pages);browser.collectionControls=async()=>({expanded:true,visible:true});
 const r=await collectComments({profile,postId,browser,config:{...config,collectionMaxRounds:40}});
 assert.deepEqual(r.observedIds,['one','two']);assert.equal(r.reason,'stalled');assert.ok(r.rounds<40);
});

test('built-in topics keep their own short keywords and may be added repeatedly without duplicates',async()=>{
 const data={campaigns:[]};
 let saves=0;
 const acquisition=new Acquisition({store:{data:{acquisition:data},save:async()=>{saves++;}},changed:()=>{}});
 const first=await acquisition.addPreset({presetId:'gym-classes'});
 const again=await acquisition.addPreset({presetId:'gym-classes'});
 assert.equal(first.id,again.id);
 assert.equal(first.name,'健身房团课预约');
 assert.ok(first.keywords.some(({query})=>query==='健身房团课预约'));
 assert.ok(first.keywords.every(({query})=>query.includes('健身房')));
 assert.equal(data.campaigns.length,1);assert.equal(saves,1);
 await assert.rejects(acquisition.addPreset({presetId:'unknown'}),{code:'preset_missing'});
 data.campaigns.push({id:'existing',name:'咖啡店选址',industry:'餐饮'});
 assert.equal((await acquisition.addPreset({presetId:'coffee-site'})).id,'existing');
 assert.equal(saves,1);
});
