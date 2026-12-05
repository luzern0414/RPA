import {setTimeout as sleep} from 'node:timers/promises';
import {callTool} from '../src/client.mjs';
import {publicPostId} from '../src/post-identity.mjs';
import {searchControls} from '../src/search-browser.mjs';

import {inspectAuthorSource} from '../src/xhs-author-notes.mjs';

async function readTab(app,profileId,url,kind,topic){
 const pathname=new URL(url).pathname;
 const {tabId}=await callTool('browser_tab_new',{profileId,url});
 try{
  const read=`(()=>{const state=(${searchControls.toString()})({platform:'xhs'});if(state?.gate||state?.login)return {gate:state.gate||'login_required'};return {result:(${inspectAuthorSource.toString()})(${JSON.stringify({kind,topic})})};})()`;
  const end=Date.now()+18000;
  do{
   const observation=await app.evaluate(async({webContents},{pathname,read})=>{
    const page=webContents.getAllWebContents().find(w=>{try{const u=new URL(w.getURL());return u.origin==='https://www.xiaohongshu.com'&&u.pathname===pathname;}catch{return false;}});
    if(!page)return null;
    try{return await page.executeJavaScript(read);}catch{return null;}
   },{pathname,read});
   if(observation?.gate)throw Error('官方页面要求处理访问状态 '+observation.gate);
   if(kind==='author'&&observation?.result?.authorURL)return observation.result.authorURL;
   if(kind==='notes'&&observation?.result?.posts?.length)return observation.result.posts;
   await sleep(450);
  }while(Date.now()<end);
  throw Error('官网未返回可核实的'+(kind==='author'?'原帖署名主页':'公开笔记列表'));
 }finally{await callTool('browser_tab_close',{profileId,tabId});}
}

export async function newOriginalFromAuthor({app,seed,originals,topic}){
 const author=await readTab(app,seed.profileId,seed.url,'author',topic);
 const notes=await readTab(app,seed.profileId,author,'notes',topic);
 const relevant=topic==='salon'?/美业|美容院|美容店|美容师|皮肤管理/u:/合伙|一起创业/u;
 const matching=notes.filter(note=>relevant.test(note.title));
 const fresh=matching.filter(note=>!originals.has(new URL(note.url).pathname.split('/').filter(Boolean).at(-1)));
 const candidate=fresh.find(note=>publicPostId('xhs',note.url))||fresh[0];
 if(!candidate)throw Error(`作者主页展示 ${notes.length} 篇，其中主题相符 ${matching.length} 篇，未找到新的公开笔记`);
 const noteRoute=new URL(candidate.url).pathname.replace(/[a-f\d]{24}/giu,'<id>');
 console.log('公开署名主页显示 '+notes.length+' 篇，标题匹配 '+matching.length+' 篇，未入库 '+fresh.length+' 篇，原帖地址格式 '+noteRoute);
 return candidate;
}
