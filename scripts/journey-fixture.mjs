// Isolated development fixture. No request is sent to a social platform.
import fs from 'node:fs/promises';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {RpaService} from '../src/service.mjs';
import {startServer} from '../src/server.mjs';
import {AccessControl} from '../src/access.mjs';
import {openKeyVault} from '../src/key-vault.mjs';

export async function journeyFixture(dir,{port=0}={}){
 await fs.mkdir(dir,{recursive:true});
 const store=await Store.open(dir),config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
 config.acquisition={...config.acquisition,searchScrolls:1,keywordsPerRun:1,collectionMaxRounds:3,collectionStallRounds:1};
 store.data.profiles=[{id:'fixture-xhs',name:'小红书本地备注',nickname:'咖啡小店日记',publicHandle:'coffee_diary',followers:12860,following:168,works:46,profileSyncedAt:'2026-12-01T03:00:00Z',platform:'xhs',temporary:false,extensions:[]},{id:'fixture-dy',name:'抖音本地备注',nickname:'阿泽聊创业',publicHandle:'azechuangye',followers:5820,following:62,works:28,profileSyncedAt:'2026-12-01T03:00:00Z',platform:'douyin',temporary:false,extensions:[]}];
 store.data.activeProfileId='fixture-xhs';store.data.drafts=[];store.data.logs=[];
 const acquisition=store.data.acquisition={campaigns:[{id:'coffee',name:'创业合伙人',industry:'餐饮',goal:'寻找同城咖啡店创业伙伴，了解合作需求',keywords:[{query:'开咖啡店 找合伙人'}],searches:[{query:'旧关键词',at:'2026-11-28T01:00:00Z',posts:12,status:'completed'}]},{id:'salon',name:'美容院预约管理',industry:'美容院',goal:'了解门店预约与客户管理需求',keywords:[{query:'美容院 预约'}],searches:[]}],posts:[],leads:[],jobs:[],history:[],customerFollowups:[],customerAccounts:[]};
 for(let i=0;i<14;i++){
  const platform=i%3===2?'douyin':'xhs',serial=platform==='xhs'?(100000000000000000000000n+BigInt(i)).toString():String(700000001+i),id=platform+':'+serial;
  acquisition.posts.push({id,platform,profileId:'fixture-'+platform,campaignIds:[i===13?'salon':'coffee'],keywords:['寻找合伙人'],title:['一起开咖啡店，如何分配合作职责？','开店准备：选址与第一笔预算','小店经营周记：我们做对了哪些事'][i%3]+' '+(i+1),summary:i===0?'我们正在寻找同城伙伴，共同讨论选址、预算和分工。欢迎分享筹备经验。':'记录创业过程中的想法与具体安排，先明确目标，再讨论下一步合作。',author:'店主 '+(i+1),authorId:'fixture-author-'+(i+1),authorHandle:'shop_'+(i+1),url:platform==='xhs'?'https://www.xiaohongshu.com/explore/'+serial:'https://www.douyin.com/video/'+serial,createdAt:i<4?'2026-12-01T01:00:00Z':'2026-11-30T01:00:00Z',publishedAt:i===0?'2026-11-27T02:00:00Z':'2026-11-30T02:00:00Z',metrics:{likes:32+i*5,favorites:6+i},reportedComments:12+i,comments:[],coverage:{message:'尚未获取评论'}});
 }
 const comments=[{id:'c-one',author:'筹备小店的阿宁',author_id:'reader-one',text:'目前准备开一家咖啡店，想了解具体分工和预算。',publishedAt:'2026-12-01T02:10:00Z',likes:3,replySelector:'#reply-one'},{id:'c-two',author:'慢慢开店',author_id:'reader-two',text:'已经准备好选址，想了解合作伙伴需要投入多少时间？',publishedAt:'2026-12-01T02:00:00Z',likes:1,replySelector:'#reply-two'},{id:'c-child',parent_id:'c-two',thread_id:'c-two',author:'附近的邻居',author_id:'reader-three',text:'我也在了解这个方向，一起交流。',publishedAt:'2026-12-01T02:05:00Z',likes:0}];
 acquisition.posts[0].comments=structuredClone(comments);acquisition.posts[0].coverage={message:'已读到本次可访问末页',roots:2,replies:1};
 const batch=(id,date,status,postIds,extra={})=>({id,kind:'search',startedAt:date,finishedAt:date,campaignIds:['coffee'],profileIds:['fixture-xhs'],queries:['开咖啡店 找合伙人'],status,postIds,newPostIds:postIds,posts:postIds.length,added:postIds.length,linked:true,...extra});
 acquisition.history=[batch('batch-today','2026-12-01T01:00:00Z','completed',acquisition.posts.slice(0,4).map(p=>p.id)),batch('batch-failed','2026-11-30T03:00:00Z','failed',[],{message:'本地演练：搜索页加载失败'}),batch('batch-yesterday','2026-11-30T01:00:00Z','completed',acquisition.posts.slice(4,13).map(p=>p.id)),batch('batch-comments','2026-12-01T03:00:00Z','completed',[acquisition.posts[0].id],{kind:'comments',comments:3,addedComments:3,newPostIds:[]})];
 acquisition.posts[2].comments=[{id:'other-comment',author:'读者乙',author_id:'reader-other',text:'请问价格多少？',ipLocation:'上海',replySelector:'#reply-other',publishedAt:'2026-12-01T01:20:00Z'}];
 acquisition.history[0].commentRefs=[{postId:acquisition.posts[0].id,commentId:'c-one'},{postId:acquisition.posts[2].id,commentId:'other-comment'}];acquisition.history[0].comments=2;
 acquisition.history[3].commentRefs=comments.map(c=>({postId:acquisition.posts[0].id,commentId:c.id}));
 let current=acquisition.posts[0],sent=[];const calls=[];
 const snapshot=()=>({url:current.url,title:current.title,text:current.summary,posts:[],comments:[...structuredClone(current.platform==='douyin'&&current.comments.length?current.comments:comments),...structuredClone(sent.filter(c=>c.postId===current.id))],accountId:'fixture-owner',capturedAt:new Date().toISOString()});
 const browser={select:async()=>{},close:async()=>{},read:async()=>snapshot(),open:async(_p,url)=>{current=acquisition.posts.find(p=>p.url===url)||current;return snapshot();},comments:async()=>snapshot(),scroll:async()=>snapshot(),preferLatest:async()=>({applied:false}),collectionControls:async()=>({end:true}),collectionPause:async()=>{},extensions:async()=>[],history:async()=>{},dom:async()=>({ok:true}),focusReply:async()=>({ok:true}),fill:async()=>({selector:'#fixture-send'}),submit:async()=>{},resolveAccount:async()=> 'fixture-owner'};
 let tab=null;
 browser.verifySearchSession=async()=>({status:'ready'});
 browser.tabState=()=>tab?[tab]:[];
 browser.beginLink=async(p,url,options)=>{tab={profileId:p.id,id:'fixture-tab',title:'本地测试页',url,active:true};return {tabId:tab.id,url};};
 const service=new RpaService(store,browser,config);service.acquisition.categories.schedule=()=>{};service.collector={status:()=>({available:false})};
 Object.defineProperty(service,'ai',{value:{status:()=>({configured:false,model:'本地流程演练'})}});
 const execute=service.execute.bind(service);
 service.execute=async(name,args)=>{calls.push({name,args});if(name==='reply_send'){
  const d=store.data.drafts.find(d=>d.id===args.draftId);d.status='confirmed';d.sentAt=new Date().toISOString();d.replyId='sent-'+d.id;
  sent.push({id:d.replyId,postId:d.acquisitionPostId,parent_id:d.commentId,thread_id:d.commentId,author:'咖啡小店日记',author_id:'fixture-owner',text:d.text});await store.save();return d;
 }return execute(name,args);};
 const vault=await openKeyVault(path.join(dir,'vault'));
 const access=await AccessControl.open(path.join(dir,'access'),{...vault,activate:async u=>{service.userId=u.id;},deactivate:async()=>{service.userId=null;}});
 await store.save();const api=await startServer(service,path.resolve('ui'),{port,access});
 return {store,service,api,access,calls,comments,close:()=>api.close()};
}
