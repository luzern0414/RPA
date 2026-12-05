import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright';
import {prepareStorage,storagePaths,storageEnvironment} from '../src/storage.mjs';

const root=path.resolve(import.meta.dirname,'..'),live=process.argv.includes('--live');
const dir=path.join(root,'test-results',live?'public-web':'web-collection',String(Date.now()));
const env={...storageEnvironment(prepareStorage(storagePaths({root,env:{...process.env,RPA_DATA_DIR:dir}}))),RPA_PORT:'0'};
delete env.ELECTRON_RUN_AS_NODE;
let origin,platform,app;
const checks=[],results=[];
if(!live){
  const html=body=>'<!doctype html><meta charset="utf-8">'+body;
  platform=http.createServer((req,res)=>{
    const route=new URL(req.url,origin).pathname;
    if(route==='/robots.txt'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('User-agent: *\nDisallow: /excluded\n');}
    if(route==='/index-search'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({hits:[{url:origin+'/article'},{url:origin+'/article#top'},{url:origin+'/excluded'},{url:origin+'/gate'}]}));}
    if(route==='/file.txt'){res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename="sample.txt"'});return res.end('Observed fixture attachment');}
    if(route==='/bad.pdf'){res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="bad.pdf"'});return res.end('<html>not a PDF</html>');}
    if(route==='/gate'&&!req.headers.cookie?.includes('fixture_verified=yes')){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      return res.end(html('<title>安全验证</title><main>测试站点验证页<button onclick="document.cookie=\'fixture_verified=yes; path=/\';location.reload()">完成本地测试</button></main>'));
    }
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    if(route==='/slow')return setTimeout(()=>res.end(html('<title>Slow</title><main>Slow article.</main>')),2200);
    if(route==='/article')return res.end(html('<title>首篇样本</title><main><h1>采集样本</h1><p>这是一段用于验收的正文。</p><table><tr><td>二十四</td></tr></table><a href="/file.txt" download>资料文本</a><a href="/bad.pdf">异常附件</a><a href="/next">下一篇</a></main>'));
    res.end(html('<title>第二篇样本</title><main><h1>继续读取</h1><p>正文及验证后的原网址。</p></main>'));
  });
  await new Promise(r=>platform.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+platform.address().port;
  Object.assign(env,{RPA_TEST_MODE:'1',RPA_TEST_ORIGIN:origin});
}
const until=async(fn,ms=50000)=>{
  const end=Date.now()+ms;let last;
  do{last=await fn();if(last)return last;await new Promise(r=>setTimeout(r,250));}while(Date.now()<end);
  throw Error('等待任务状态超时');
};
try{
  app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env,timeout:60000});
  const ui=await app.firstWindow();ui.setDefaultTimeout(12000);
  const errors=[];ui.on('pageerror',e=>errors.push(e.message));
  await ui.getByRole('button',{name:'网页采集',exact:true}).click();
  await ui.getByRole('heading',{name:'网页采集',exact:true}).waitFor();
  const c=JSON.parse(await fs.readFile(path.join(dir,'connection.json'),'utf8'));
  async function call(name,args={}){
    const res=await fetch(c.url+'/api/tool',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({name,arguments:args})});
    const v=await res.json();if(!v.ok)throw Error(v.error.message);return v.result;
  }
  const state=()=>call('app_state');
  const done=async id=>until(async()=>{const j=await call('web_job',{jobId:id});return j.status!=='running'&&j;},live?240000:50000);
  const lookup=async()=>until(async()=>(await state()).webResearch.jobs[0]?.id);
  await until(async()=>(await state()).webResearch.extensionVersion==='3.7.0');
  if(live){
    await ui.getByRole('textbox',{name:'采集关键词'}).fill('Electron 浏览器扩展 安全 官方文档');
    await ui.getByRole('spinbutton',{name:'最多读取页数'}).fill('2');
    await ui.getByRole('spinbutton',{name:'最多读取页数'}).press('Tab');
    await ui.getByRole('button',{name:'开始采集'}).click();
    const search=await done(await lookup());results.push(search);console.log('Public search',JSON.stringify(search));assert.ok(search.read>=1);
    checks.push('公开关键词实际打开并提取正文');
    const exp=await call('web_export',{jobId:search.id,format:'json'});assert.equal(JSON.parse(await fs.readFile(exp.path)).pages.length,search.read);results.push(exp);
    const start=await call('web_start',{mode:'url',input:'https://www.w3.org/WAI/tutorials/images/informative/',limit:2,follow:true});
    const j=await done(start.id);results.push(j);console.log('Public URL',JSON.stringify(j));assert.equal(j.read,2);
    const p=await call('web_page',{jobId:j.id,pageId:j.pages[0].id});
    const idx=p.assets.findIndex(a=>/\.(?:png|jpg|jpeg|gif)(?:[?#]|$)/i.test(a.url));
    assert.ok(idx>=0,'expected a real identified image');
    const file=await call('web_download',{jobId:j.id,pageId:p.id,asset:idx});assert.ok((await fs.stat(file.path)).size>0);results.push({asset:p.assets[idx].url,...file});
    checks.push('W3C 起始页与同站链接实读、实际图片下载、JSON 导出');
  }else{
    await ui.screenshot({path:path.join(dir,'before.png')});
    await ui.getByRole('textbox',{name:'采集关键词'}).fill('采集样本');
    await ui.getByRole('button',{name:'开始采集'}).click();
    const id=await lookup();let j=await done(id);
    console.log('fixture job',JSON.stringify(j));assert.equal(j.status,'verification');assert.equal(j.read,1);assert.equal(j.skipped,1);assert.equal(j.discovered,3);
    checks.push('候选去重、禁止路径和验证页未计入正文');
    await ui.getByRole('button',{name:'处理后继续'}).click();assert.equal((await done(id)).status,'verification');
    await ui.getByRole('button',{name:'打开验证页'}).click();
    const manual=await until(()=>app.windows().find(w=>w.url()===origin+'/gate'));
    const wcId=await app.evaluate(()=>globalThis.rpaTest.service.web.driver.page.webContents.id);
    assert.equal(await app.evaluate(()=>globalThis.rpaTest.service.web.driver.page.webContents.getLastWebPreferences().sandbox),true);
    await manual.getByRole('button',{name:'完成本地测试'}).click();
    await manual.getByRole('heading',{name:'继续读取'}).waitFor();
    assert.equal(await app.evaluate(()=>globalThis.rpaTest.service.web.driver.page.webContents.id),wcId);
    await ui.getByRole('button',{name:'处理后继续'}).click();
    j=await done(id);assert.equal(j.status,'partial');assert.equal(j.read,2);
    await until(()=>app.evaluate(()=>globalThis.rpaTest.service.web.driver.page===null));
    checks.push('本地挑战未完成时保持暂停，完成后同一窗口、同一会话和原网址续读');
    await ui.getByRole('button',{name:/首篇样本/}).click();
    await ui.getByText('这是一段用于验收的正文。',{exact:false}).first().waitFor();
    await ui.getByRole('button',{name:'在内置浏览器查看原页'}).click();
    const source=await until(()=>app.windows().find(w=>w.url()===origin+'/article'));
    await source.getByRole('heading',{name:'采集样本'}).waitFor();await source.close();
    await ui.locator('summary').filter({hasText:'可下载内容'}).click();
    await ui.getByRole('button',{name:'下载',exact:true}).first().click();
    await until(async()=>(await call('web_job',{jobId:id})).downloads.length===1);
    const stored=(await call('web_job',{jobId:id})).downloads[0];assert.equal(await fs.readFile(stored.path,'utf8'),'Observed fixture attachment');
    await assert.rejects(call('web_download',{jobId:id,pageId:j.pages[0].id,asset:1}),/格式/);
    assert.ok(!(await fs.readdir(path.dirname(stored.path))).some(n=>n.endsWith('.part')));
    for(const format of ['txt','json']){
      await ui.getByRole('button',{name:'导出 '+format.toUpperCase()}).click();
      await ui.getByText(/已导出 2 篇网页至/).waitFor();
    }
    assert.ok((await fs.readdir(path.join(dir,'exports','web'))).some(n=>n.endsWith('.json')));
    checks.push('UI 展开、文本附件下载并回读、伪装文件拒绝、TXT 与 JSON 导出');
    await ui.screenshot({path:path.join(dir,'results.png')});
    const urlJob=await call('web_start',{mode:'url',input:origin+'/article',limit:2});assert.equal((await done(urlJob.id)).read,2);
    const stopped=await call('web_start',{mode:'url',input:origin+'/slow',limit:1});await call('web_cancel',{jobId:stopped.id});assert.equal((await done(stopped.id)).status,'cancelled');
    await call('web_resume',{jobId:stopped.id});assert.equal((await done(stopped.id)).read,1);
    const denied=await call('web_start',{mode:'url',input:origin+'/excluded',limit:1});assert.equal((await done(denied.id)).read,0);
    await assert.rejects(call('web_start',{mode:'url',input:'https://127.0.0.1/'}));
    checks.push('起始网址同站追读、取消后恢复、非公网地址拒绝、远程页沙箱');
    await app.evaluate(()=>{const win=globalThis.rpaTest.window;win.setMinimumSize(390,600);win.setSize(390,844);});
    await ui.waitForFunction(()=>innerWidth<410);
    await ui.locator('.web-page').evaluate(el=>el.scrollTo(0,0));
    await ui.getByRole('button',{name:'从网址开始',exact:true}).click();
    await ui.getByRole('textbox',{name:'采集起始网址'}).fill(origin+'/article');
    assert.ok(await ui.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.web-page').scrollWidth<=document.querySelector('.web-page').clientWidth));
    await ui.screenshot({path:path.join(dir,'narrow.png')});
    const interrupted=await call('web_start',{mode:'url',input:origin+'/slow',limit:1});
    await app.close();app=null;
    app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[root],env,timeout:60000});
    await (await app.firstWindow()).getByRole('button',{name:'网页采集',exact:true}).waitFor();
    Object.assign(c,JSON.parse(await fs.readFile(path.join(dir,'connection.json'),'utf8')));
    assert.equal((await done(interrupted.id)).status,'interrupted');
    assert.equal((await done(id)).read,2);
    assert.equal((await call('web_page',{jobId:id,pageId:j.pages[0].id})).tables[0].rows[0][0],'二十四');
    await call('web_resume',{jobId:interrupted.id});assert.equal((await done(interrupted.id)).read,1);
    checks.push('390px 采集界面、真实退出重启保留正文及附件、未完成网址恢复');
  }
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(dir,'report.json'),JSON.stringify({ok:true,checks,results},null,2));console.log('PASS',dir,checks);
}finally{await app?.close().catch(()=>{});platform?.closeAllConnections();platform?.close();}

