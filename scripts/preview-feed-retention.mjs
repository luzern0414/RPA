// Isolated component QA. Real activity producer and renderer, synthetic posts, no account or database.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
const assets=new Map([
  ...['vendor/vue.global.prod.js','style.css','journey.css','acquisition-progress.js'].map(name=>['/'+name,new URL('../ui/'+name,import.meta.url)]),
  ['/events.mjs',new URL('../src/acquisition-activity.mjs',import.meta.url)]
]);
const page=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="journey.css">
<style>body{display:block;padding:12px}main{max-width:960px;margin:auto}nav{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}button{cursor:pointer}h1{font-size:18px}</style>
<main><h1>实时动态隔离回放</h1><nav aria-label="回放控制"><button id="finish">完成首篇并开始下一篇</button><button id="fill" disabled>继续读取，滚过事件窗口</button><button id="intent" disabled>识别首篇意向</button><button id="reset">新批次</button></nav>
<div id="app"><acquisition-progress :job="job"></acquisition-progress></div></main>
<script src="vendor/vue.global.prod.js"></script><script src="acquisition-progress.js"></script>
<script type="module">
import {activityWindow,recordActivity,timeActivity} from './events.mjs';
let gen=0,job,p,end,endNext,stage=0;
const shot=Vue.shallowRef(null);
const post=i=>({id:'xhs:qa-'+i,platform:'xhs',title:'样例帖子 '+i});
function push(){shot.value=JSON.parse(JSON.stringify(job));}
function rec(i,type,detail){return recordActivity(p,type,{post:post(i),detail});}
function start(){
 stage=0;gen++;p={phase:'comments',postsFound:24,commentsRead:0,commentsAdded:0,activity:[]};
 job={id:'qa-'+gen,status:'running',kind:'comments',progress:p,platforms:[]};
 for(let i=1;i<=24;i++){const seq=rec(i,'open','核对原帖');if(i===1)end=timeActivity(p,seq,'读取首篇');}
 document.querySelector('#finish').disabled=false;document.querySelector('#fill').disabled=true;document.querySelector('#intent').disabled=true;push();
}
function finish(){if(stage!==0)return;stage=1;end();rec(1,'read','已读 2 条');p.commentsRead=p.commentsAdded=2;
 endNext=timeActivity(p,rec(2,'source','读取评论'),'读取下一篇');
 document.querySelector('#finish').disabled=true;document.querySelector('#fill').disabled=false;document.querySelector('#intent').disabled=false;push();}
function fill(){if(stage!==1)return;stage=2;endNext();rec(2,'read','已读 1 条');p.commentsRead=p.commentsAdded=3;
 for(let i=25;i<=24+activityWindow;i++)rec(i,'post','已入库');
 p.postsFound=24+activityWindow;job.status='completed';job.finishedAt=new Date().toISOString();
 document.querySelector('#fill').disabled=true;document.querySelector('#intent').disabled=true;push();}
function intent(){if(stage!==1)return;stage=3;endNext();rec(2,'read','已读 1 条');p.commentsRead=p.commentsAdded=3;
 p.phase='intent';p.intentMode='mixed';p.intentActive=true;
 rec(1,'issue','部分评论尚未加载');
 const seq=rec(1,'intent','正在识别意向');timeActivity(p,seq,'识别意向');
 document.querySelector('#fill').disabled=true;document.querySelector('#intent').disabled=true;push();}
start();Vue.createApp({components:{AcquisitionProgress:window.AcquisitionProgress},setup:()=>({job:shot})}).mount('#app');
document.querySelector('#finish').onclick=finish;document.querySelector('#fill').onclick=fill;document.querySelector('#reset').onclick=start;
document.querySelector('#intent').onclick=intent;
</script></html>`;
export async function serveFeed(){
 const server=http.createServer(async(req,res)=>{
  if(req.method!=='GET'){res.writeHead(405).end();return;}
  if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page);return;}
  const f=assets.get(req.url);
  if(!f){res.writeHead(404).end();return;}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(data);}
  catch{res.writeHead(500).end();}
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
 return {url:'http://127.0.0.1:'+server.address().port+'/',close:()=>new Promise(ok=>server.close(ok))};
}
if(process.argv.includes('--serve'))console.log((await serveFeed()).url);
