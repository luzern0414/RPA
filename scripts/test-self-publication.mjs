import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {_electron as electron} from 'playwright';
import {storageEnvironment,prepareStorage,storagePaths} from '../src/storage.mjs';

const root=path.resolve('.'),dir=await fs.mkdtemp(path.join(root,'.cache','self-publication-'));
const owner='private-author',other='another-author',noteId='bbbbbbbbbbbbbbbbbbbbbbbb';
const original={id:'aaaaaaaaaaaaaaaaaaaaaaaa',owner:other,title:'另一账号原文',comments:[]};
const notes=[structuredClone(original)],writes=[];
const escape=value=>String(value).replace(/[<>"&]/g,ch=>({'<':'&lt;','>':'&gt;','"':'&quot;','&':'&amp;'}[ch]));
const heading='<div class="user-info"><div class="name-box">本机作者</div></div>';
const nav='<nav><a href="/explore">首页</a><a href="/notification">通知</a><a href="/user/profile/'+owner+'">我</a></nav>';
const html=body=>'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body>'+body+'</body></html>';
const pageTime=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,16).replace('T',' ');
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method==='POST'){
   let body='';for await(const chunk of req)body+=chunk;
   const data=JSON.parse(body);
   if(url.pathname==='/fixture/notes'){
    assert.equal(data.visibility,'private');assert.ok(data.title.startsWith('本人发布验证 '));
    assert.equal(notes.length,1);notes.push({id:noteId,owner,title:data.title,visibility:data.visibility,published:pageTime(),comments:[]});
   }else{
    assert.equal(url.pathname,'/fixture/comments');assert.equal(data.noteId,noteId);assert.equal(notes.at(-1).owner,owner);
    assert.equal(notes.at(-1).comments.length,0);notes.at(-1).comments.push({id:'self-comment-1',author:owner,text:data.text});
   }
   writes.push(url.pathname);res.end('ok');return;
  }
  let body='';
  if(url.pathname==='/new/home')body=heading+'<p>小红书账号：private_author</p>';
  else if(url.pathname==='/new/note-manager'){
   const own=notes.filter(n=>n.owner===owner);
   body=heading+'<p>全部 '+own.length+'</p>'+(own.length?'':'<p>暂无笔记</p>')+own.map(n=>'<div class="note-card" data-note-id="'+n.id+'"><b class="note-card__title">'+escape(n.title)+'</b><div class="note-card__time">'+n.published+'</div></div>').join('');
   if(own.length)body='<div id="inventory"><p>全部 0</p></div>'+heading+'<script>setTimeout(()=>document.querySelector("#inventory").innerHTML='+JSON.stringify(body)+',900)</script>';
  }else if(url.pathname==='/publish/publish'){
   body=heading+'<input type="file" accept="image/png"><section hidden><div class="title-area"><div class="status">1/18</div></div><input placeholder="标题"><div class="tiptap" contenteditable="true"></div><div class="d-select"><span class="d-select-content">笔记含AI合成内容</span></div><div class="permission-card-wrapper"><div class="d-select"><div class="d-select-content" onclick="menu.hidden=false"><span class="d-select-description" id="visibility">公开可见</span></div></div></div><div id="menu" class="d-popover" hidden><div class="d-options-wrapper"><div class="custom-option">公开可见</div><div class="custom-option" onclick="visibility.innerText=this.innerText;menu.hidden=true">仅自己可见</div></div></div><button id="publish">发布</button></section>'+
    '<script>document.querySelector("input[type=file]").onchange=()=>document.querySelector("section").hidden=false;publish.onclick=async()=>{await fetch("/fixture/notes",{method:"POST",body:JSON.stringify({title:document.querySelector("input[placeholder]").value,visibility:document.getElementById("visibility").innerText==="仅自己可见"?"private":"public"})});document.body.innerHTML="<p>发布成功</p>"};</script>';
  }else if(url.pathname==='/explore')body=nav;
  else if(url.pathname==='/user/profile/'+owner)body=nav+notes.filter(n=>n.owner===owner).map(n=>'<section class="note-item"><a class="cover" href="/explore/'+n.id+'">'+escape(n.title)+'</a></section>').join('');
  else if(url.pathname==='/explore/'+noteId){
   const n=notes.find(x=>x.id===noteId);assert.ok(n);
   body=nav+'<article id="noteContainer"><div class="author-wrapper"><a href="/user/profile/'+owner+'">本机作者</a></div><h1>'+escape(n.title)+'</h1><div class="comments-container">'+
    n.comments.map(c=>'<div class="comment-item" data-comment-id="'+c.id+'" data-author-id="'+owner+'"><a class="user-name" href="/user/profile/'+owner+'">本机作者</a><div class="content"><span class="note-text">'+escape(c.text)+'</span></div></div>').join('')+
    '</div><div class="engage-bar"><textarea placeholder="说点什么"></textarea><button id="send">发送</button></div></article><script>send.onclick=async()=>{await fetch("/fixture/comments",{method:"POST",body:JSON.stringify({noteId:'+JSON.stringify(noteId)+',text:document.querySelector("textarea").value})});document.querySelector("textarea").value=""}</script>';
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html(body));
 }catch(e){res.statusCode=500;res.end('invalid fixture action');console.error(e.message);}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const env={...process.env,...storageEnvironment(prepareStorage(storagePaths({root:dir}))),RPA_HOME:dir,RPA_DATA_DIR:dir,RPA_PORT:'0',RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin};
delete env.ELECTRON_RUN_AS_NODE;
let app,page;
try{
 app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env});
 page=await app.firstWindow();
 await page.getByRole('button',{name:'运营助手',exact:true}).waitFor();
 const pid=await app.evaluate(async()=>{const {service}=globalThis.rpaTest;return (await service.call('profile_create',{name:'本人验证',platform:'xhs'})).id;});
 await page.getByRole('button',{name:'运营助手',exact:true}).click();
 await page.getByRole('button',{name:'自动运行',exact:true}).click();
 assert.ok(await page.getByRole('button',{name:'私密发帖自评',exact:true}).isDisabled());
 const result=await app.evaluate(async(_,pid)=>{try{await globalThis.rpaTest.service.call('creator_self_check',{profileId:pid,confirm:true});return 'allowed';}catch(e){return e.code;}},pid);
 assert.equal(result,'platform_read_only');assert.deepEqual(notes,[original]);assert.deepEqual(writes,[]);
 await page.screenshot({path:path.join(dir,'verified.png')});
 console.log('PASS 小红书私密自评入口已停用，服务拒绝相同动作，本人及其他作者均无新增和改动。');
 console.log(dir);
}catch(e){
 const state=await app?.evaluate(()=>globalThis.rpaTest?.store.data.creator?.drafts.map(d=>({status:d.status,message:d.message,comment:d.selfComment?.status}))).catch(()=>null);
 console.error(e.message,state,await page?.locator('.cr-feedback').allTextContents().catch(()=>[]));process.exitCode=1;
}finally{await app?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
