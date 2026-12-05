import {app,BrowserWindow,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {RpaService} from '../src/service.mjs';
import {Store} from '../src/store.mjs';
import {partitionFor} from '../src/policy.mjs';
const dir=process.env.RPA_NAV_FIXTURE;
if(!dir||!path.isAbsolute(dir))throw Error('缺少隔离测试目录');
for(const key of ['userData','sessionData','temp'])app.setPath(key,dir);
app.on('window-all-closed',()=>{});await app.whenReady();
try{
 const store=await Store.open(dir),config=JSON.parse(await fs.readFile(new URL('../config/config.json',import.meta.url)));
 config.browseDelayMs=180;config.acquisition.searchSessionTimeoutMs=6500;
 const self='1'.repeat(24),owner='a'.repeat(24),origin='https://www.xiaohongshu.com',authorPath='/user/profile/'+owner;
 const seedPath='/explore/'+'e'.repeat(24),profile={id:'author-profile-test',platform:'xhs',publicId:self};
 const seed={id:'xhs:'+'e'.repeat(24),platform:'xhs',url:origin+seedPath,campaignIds:['hotel'],keywords:[],comments:[],title:'酒店客房保洁'};
 store.data.profiles.push(profile);store.data.activeProfileId=profile.id;
 store.data.acquisition.campaigns.push({id:'hotel',name:'酒店客房保洁',keywords:[]});store.data.acquisition.posts.push(seed);
 const reader=new EmbeddedBrowser(null,config,()=>{},{background:true}),service=new RpaService(store,reader,config);
 const ses=session.fromPartition(partitionFor(profile)),nav='<nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="/user/profile/'+self+'">我</a></nav>';
 const card=(i,by=owner,direct=true,title='酒店客房保洁交接')=>'<section class="note-item"><div class="title">'+title+' '+i+'</div><a href="'+(direct?'/explore/':'/user/profile/'+by+'/')+i.toString(16).padStart(24,'0')+'">封面</a><div class="author"><a href="/user/profile/'+by+'">署名</a></div></section>';
 const rows=(a,b)=>Array.from({length:b-a+1},(_,i)=>card(a+i,owner,!!((a+i)%2))).join('');
 const first=rows(1,18)+card(19,owner,true,'菜市场买菜'),second=rows(18,18)+rows(20,34)+card(35,'f'.repeat(24),false);
 const pages={},runs=[];let peakMiB=0,peakReaders=0;
 const measure=()=>{peakMiB=Math.max(peakMiB,Math.round(app.getAppMetrics().reduce((n,p)=>n+(p.memory?.workingSetSize||0),0)/1024));peakReaders=Math.max(peakReaders,BrowserWindow.getAllWindows().length);};
 ses.protocol.handle('https',req=>{
  const u=new URL(req.url);if(u.origin!==origin)return new Response('',{status:404});
  let body='';
  if(u.pathname==='/explore')body='<form role="search"><input type="search" placeholder="搜索"></form>';
  else if(u.pathname===seedPath)body='<main id="noteContainer"><div class="author-wrapper"><a href="'+authorPath+'?from=seed">署名</a></div><div id="detail-desc">酒店客房保洁交接</div></main>';
  else if(u.pathname===authorPath)body='<main class="user-page"><button role="tab" aria-selected="true" aria-controls="list">笔记</button><div id="list" role="tabpanel"><div id="rows">'+first+'</div></div><aside>'+card(36)+'</aside></main><style>#list{height:170px;overflow:auto}.note-item{height:35px}</style><script>const list=document.querySelector("#list");list.addEventListener("scroll",()=>{if(list.scrollTop+list.clientHeight>=list.scrollHeight-4){list.querySelector("#rows").innerHTML='+JSON.stringify(second+'<p class="end-container">没有更多笔记了</p>')+';}},{once:true})</script>';
  else return new Response('',{status:404});
  pages[u.pathname]=(pages[u.pathname]||0)+1;
  return new Response('<!doctype html><meta charset=utf-8>'+nav+body,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
 });
 const timer=setInterval(measure,150);
 try{
  for(let i=0;i<2;i++){
   const r=await service.acquisition.execute('campaign_search',{campaignId:'hotel',scope:'account',profileId:profile.id,requestId:'author-profile-'+i,serial:true,engine:'browser',query:'酒店客房保洁',authorSourcePostId:seed.id,collect:false});
   const db=await Store.open(dir),h=db.data.acquisition.history.find(item=>item.id===r.batchId),sample=db.data.acquisition.campaigns[0].searches?.at(-1);
   assert.equal(r.status,'completed',JSON.stringify({status:r.status,platforms:r.platforms,sample}));
   const stored=db.data.acquisition.posts.filter(p=>p.authorSourcePostId===seed.id);
   assert.deepEqual(stored.map(p=>parseInt(p.id.slice(4),16)).sort((a,b)=>a-b),[...Array.from({length:18},(_,i)=>i+1),...Array.from({length:15},(_,i)=>i+20)]);
   const row={candidates:sample.observedPosts,matched:sample.observedMatched,stored:stored.length,added:h.newPostIds.length,readersAfter:BrowserWindow.getAllWindows().length};
   assert.deepEqual(row,{candidates:34,matched:33,stored:33,added:i?0:33,readersAfter:0});runs.push(row);
  }
  measure();assert.equal(peakReaders,1);assert.equal(pages[seedPath],2);assert.equal(pages[authorPath],2);
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({runs,peakReaders,peakMiB}));
 }finally{clearInterval(timer);ses.protocol.unhandle('https');await reader.closeProfileTabs(profile);}
 app.exit(0);
}catch(e){await fs.writeFile(path.join(dir,'error.txt'),String(e.stack));app.exit(1);}
