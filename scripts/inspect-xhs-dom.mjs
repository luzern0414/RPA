import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url),root=path.resolve('.');
const env={...process.env,RPA_DATA_DIR:path.resolve(process.env.RPA_DATA_DIR||'data'),RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:'http://127.0.0.1:1'};delete env.ELECTRON_RUN_AS_NODE;
let app;
try{
 app=await electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});await (await app.firstWindow()).getByRole('heading',{name:'小红书工作账号',exact:true}).waitFor();
 const report=await app.evaluate(async()=>{
  const r=globalThis.rpaTest,p=r.store.data.profiles.find(p=>p.platform==='xhs');await r.service.call('profile_select',{profileId:p.id});
  const s=await r.service.call('comments_read',{profileId:p.id,expand:false});
  const target=s.comments.find(c=>c.author==='王汪汪'&&c.text==='提问不专业，就不可能获得专业回答');
  if(!target)throw Error('Expected observed test target is unavailable');
  await r.browser.dom(p,{action:'click',selector:target.replySelector});
  return r.browser.evaluate(p,()=>{
   const editor=document.querySelector('#content-textarea');const ancestors=[];
   for(let n=editor,i=0;n&&i<5;n=n.parentElement,i++)ancestors.push({tag:n.tagName,class:n.className,id:n.id,text:(n.innerText||'').slice(0,600),html:n.outerHTML.slice(0,5000)});
   const comments=[...document.querySelectorAll('.comment-item')].slice(0,10).map(n=>{const ancestry=[];for(let a=n.parentElement,i=0;a&&i<5;a=a.parentElement,i++)ancestry.push({tag:a.tagName,class:a.className,id:a.id,directComments:[...a.children].filter(x=>x.matches('.comment-item')).map(x=>x.id)});return {id:n.id,classes:n.className,ancestry,html:n.outerHTML.slice(0,1800)};});
   return {url:location.href,editorAncestors:ancestors,comments};
  });
 });
 await fs.writeFile('docs/04-工程记录/xhs-dom-diagnostic.json',JSON.stringify(report,null,2));console.log(JSON.stringify({url:report.url,comments:report.comments.map(({html,...c})=>c)},null,2));
}finally{if(app)await app.close();}
