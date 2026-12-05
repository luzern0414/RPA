import assert from 'node:assert/strict';
import {Acquisition} from '../src/acquisition.mjs';

export function scenario({count=4,commentConcurrency=3,perProfile=2,intentConcurrency=3}={}){
 const profile={id:'reader',platform:'xhs'},q='预约系统';
 const posts=Array.from({length:count},(_,i)=>({id:'xhs:'+String(i+1).padStart(24,'0'),platform:'xhs',url:'https://www.xiaohongshu.com/explore/'+String(i+1).padStart(24,'0'),title:q+' '+i,keywords:[],campaignIds:['topic'],comments:[]}));
 const data={profiles:[profile],acquisition:{campaigns:[{id:'topic',name:q,industry:'门店',goal:'预约需求',keywords:[{query:q}],searches:[]}],posts,leads:[],jobs:[],history:[]}};
 const opened=[],workers=[],analyses=[];
 const controls={async reading(){},async analyze(){},async advance(){return null;}};
 function reader(){
  let current=null;
  const snap=()=>({url:current?.url||'https://www.xiaohongshu.com/explore',comments:current?[{id:'comment-'+current.id,text:'怎么买？',author:'访客',author_id:current.id}]:[],capturedAt:new Date().toISOString()});
  const b={background:true,read:async()=>snap(),open:async(_p,url)=>{current=posts.find(p=>p.url===url);assert.ok(current);opened.push(current.id);return snap();},comments:async()=>{await controls.reading(current);return snap();},preferLatest:async()=>({}),collectionControls:async()=>({end:true,visible:true}),collectionPause:async()=>{},scroll:async()=>{},close:async()=>{current=null;},closeAll:async()=>{b.closed=true;current=null;}};
  workers.push(b);return b;
 }
 const browser={...reader(),replyWorker:reader,verifySearchSession:async()=>({status:'ready'}),searchPlatformPage:async()=>({url:'https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent(q),posts:posts.map(p=>({url:p.url,title:p.title})),comments:[],source:'live_browser_dom',searchState:'results'}),advanceSearchResults:()=>controls.advance(),releaseSearchResults(){}};
 const acq=new Acquisition({browser,config:{acquisition:{collectionMaxRounds:2,maxCollectedComments:3000,collectionStallRounds:1,collectionTimeoutMs:10000,taskTimeoutMs:15000,analysisBatchSize:20,keywordsPerRun:1,searchScrolls:2,commentConcurrency,commentConcurrencyPerProfile:perProfile,intentConcurrency}},store:{data,save:async()=>{}},profile:()=>profile,snapshot:async()=>{},changed(){}});
 const analyze=acq.analyze.bind(acq);
 acq.analyze=async(post,...rest)=>{analyses.push(post.id);await controls.analyze(post);return analyze(post,...rest);};
 return {acq,data:data.acquisition,posts,browser,opened,workers,analyses,controls};
}
