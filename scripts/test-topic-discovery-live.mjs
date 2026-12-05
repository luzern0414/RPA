// Uses the signed-in desktop, its normal buttons and a single read-only acquisition at a time.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron as electron} from 'playwright';
import {callTool} from '../src/client.mjs';
import {publicPostId} from '../src/post-identity.mjs';
import {prepareStorage,storageEnvironment,storagePaths} from '../src/storage.mjs';
import {topicPresets} from '../src/topic-presets.mjs';
import {searchControls} from '../src/search-browser.mjs';

if(!process.argv.includes('--run-live'))throw Error('请显式选择 --run-live。此操作会添加真实主题并保存获取记录。');
const selected=process.argv.find(arg=>arg.startsWith('--platform='))?.slice(11);
const platforms=selected?[selected]:['douyin','xhs'];
assert.ok(platforms.every(name=>['douyin','xhs'].includes(name)));
const paths=prepareStorage(storagePaths({root:path.resolve('.')})),env={...storageEnvironment(paths)};
delete env.ELECTRON_RUN_AS_NODE;
const started=new Date().toISOString();
const receipt={started,created:[],runs:[],peakMiB:0,maxReaders:0};
const output=path.resolve('.cache','dealer-topic-discovery-'+started.replace(/[:.]/gu,'-')+'.json');
const wordIndex=process.argv.includes('--alternatives')?1:process.argv.includes('--primary')?0:null;
const source=process.argv.includes('--source');
receipt.build=source?'源码运行':'本机目录版';
const topicOnly=process.argv.find(arg=>arg.startsWith('--topic='))?.slice(8);
const schedule=topicPresets.filter(preset=>!topicOnly||preset.id===topicOnly);
assert.ok(schedule.length,'没有匹配的测试主题。');
const inspectSubmit=process.argv.includes('--observe-submit');
const inspectHTTP=process.argv.includes('--observe-search-http');
const inspectScroll=process.argv.includes('--observe-scroll');
if(inspectSubmit)assert.ok(selected==='xhs'&&schedule.length===1&&wordIndex!==null,'提交回执需要单独指定小红书主题及关键词。');
if(inspectHTTP)assert.ok(inspectSubmit,'导航响应核对需要 --observe-submit。');
if(inspectScroll)assert.ok(inspectSubmit,'翻页诊断需要 --observe-submit。');
const readerNames={douyin:'抖音',xhs:'小红书'};
const memoryBudgetMiB=3400;
let app;

function foregroundCaption() {
  const visible=element=>element?.getClientRects().length&&getComputedStyle(element).visibility==='visible';
  for(const player of document.querySelectorAll('.dySwiperSlide .sliderVideo')){
    const video=player.querySelector('.modalPlayer.searchModal video');
    if(!visible(video))continue;
    const bounds=video.getBoundingClientRect();
    const x=(Math.max(0,bounds.left)+Math.min(innerWidth,bounds.right))/2;
    const y=(Math.max(0,bounds.top)+Math.min(innerHeight,bounds.bottom))/2;
    if(document.elementFromPoint(x,y)?.closest('.sliderVideo')!==player)continue;
    const caption=player.querySelector('[data-e2e="video-desc"]');
    if(!visible(caption))return null;
    return {caption:caption.innerText.slice(0,110),children:[...caption.children].slice(0,6).map(node=>[node.localName,node.getAttribute('role'),node.innerText?.slice(0,70)])};
  }
  return null;
}

async function reviewForeground(page) {
  const expected=await page.locator('.acquisition-progress[data-status="running"] .ap-feed [data-type=open] .ap-feed-subject').allTextContents();
  if(!expected.length)return null;
  const observed=await app.evaluate(async({BrowserWindow},script)=>{
    const wc=BrowserWindow.getAllWindows().find(window=>!window.isVisible()&&
      /^https:\/\/www\.douyin\.com\//u.test(window.webContents.getURL()))?.webContents;
    return wc?.executeJavaScript(script).catch(()=>null);
  },'('+foregroundCaption.toString()+')()');
  return observed?{expected:expected.at(-1).slice(0,110),...observed}:null;
}

async function observe() {
  const metrics=await app.evaluate(({app,BrowserWindow})=>({
    mib:Math.round(app.getAppMetrics().reduce((total,process)=>total+(process.memory?.workingSetSize||0),0)/1024),
    readers:BrowserWindow.getAllWindows().filter(window=>!window.isVisible()&&/^https:\/\/www\.(?:xiaohongshu|douyin)\.com\//u.test(window.webContents.getURL())).length
  }));
  receipt.peakMiB=Math.max(receipt.peakMiB,metrics.mib);
  receipt.maxReaders=Math.max(receipt.maxReaders,metrics.readers);
  return metrics;
}

function xhsScrollGeometry(){
  const outer=document.scrollingElement;
  const portFor=card=>{
    for(let n=card.parentElement;n&&n!==document.documentElement&&n!==document.body;n=n.parentElement){
      if(n.scrollHeight>n.clientHeight+2&&/^(?:auto|scroll|overlay)$/u.test(getComputedStyle(n).overflowY))return n;
    }
    return outer;
  };
  const position=port=>({outer:port===outer,top:Math.round(port.scrollTop),client:port.clientHeight,height:port.scrollHeight});
  const cards=[...document.querySelectorAll('.note-item')].filter(n=>!n.closest('nav,aside,header,footer,dialog,[role="dialog"],[role="complementary"]'));
  const ports=new Map();
  const covers=new Map();
  const hits={card:0,otherCard:0,dialog:0,fixed:0,other:0,none:0};
  function recordCover(hit){
    if(!hit)return;
    let node=hit;
    for(let parent=hit;parent&&parent!==document.body;parent=parent.parentElement){
      if(parent.matches('dialog,[role="dialog"],[aria-modal="true"]')||getComputedStyle(parent).position==='fixed'){
        node=parent;break;
      }
    }
    if(covers.has(node)){covers.get(node).points++;return;}
    if(covers.size>=6)return;
    const style=getComputedStyle(node),rect=node.getBoundingClientRect();
    const parent=node.parentElement;
    const context=parent&&!parent.matches('body,html')&&!parent.querySelector('.note-item')?parent:node;
    const text=(context.innerText||'').trim().slice(0,450);
    const structural=/^(?:[a-z][a-z_-]{1,39})$/iu,common=/login|verify|captcha|shield|risk|limit|error|mask|modal|overlay|dialog|layer|loading|guide|download|prompt|banner|cookie|consent|security|layout|general|watermark|feedback|img/i;
    const labels=[node.id,...node.classList].filter(token=>structural.test(token)&&common.test(token)).slice(0,6);
    const frames=context.matches('iframe')?[context]:[...context.querySelectorAll('iframe')];
    const cues={login:/扫码登录|手机登录|登录后|请先登录/u.test(text),verification:/安全验证|身份验证|完成验证|向右滑动|验证码/u.test(text),
      rate:/访问频繁|操作频繁|访问受限|请求频繁/u.test(text),download:/下载.*(?:App|APP|客户端)|打开小红书/u.test(text),
      network:/网络异常|页面出错|重新加载|加载失败/u.test(text),end:/已到底|没有更多|已经到底/u.test(text),
      verifyFrame:frames.some(frame=>{try{
        const u=new URL(frame.src,location.origin);
        return /captcha|geetest|(?:^|[.\/_-])(?:verify|challenge)(?:$|[.\/_-])/iu.test(u.hostname+u.pathname);
      }catch{return false;}})};
    covers.set(node,{points:1,tag:node.localName,labels,position:style.position,opacity:style.opacity,pointerEvents:style.pointerEvents,
      width:Math.round(rect.width),height:Math.round(rect.height),frames:frames.length,
      buttons:context.querySelectorAll('button,[role="button"]').length,inputs:context.querySelectorAll('input').length,cues});
  }
  let boxes=0,intersections=0,officialLinks=0,hitOfficial=0,preceding=null,following=null;
  for(const card of cards){
    const rect=card.getBoundingClientRect();
    if(!rect.width||!rect.height||getComputedStyle(card).visibility!=='visible')continue;
    boxes++;
    if(rect.bottom<=0)preceding=Math.min(preceding??Infinity,-rect.bottom);
    if(rect.top>=innerHeight)following=Math.min(following??Infinity,rect.top-innerHeight);
    const left=Math.max(0,rect.left),right=Math.min(innerWidth,rect.right),top=Math.max(0,rect.top),bottom=Math.min(innerHeight,rect.bottom);
    if(left>=right||top>=bottom)continue;
    intersections++;
    const port=portFor(card);
    if(port)ports.set(port,(ports.get(port)||0)+1);
    const ownsOfficialLink=[...card.querySelectorAll('a[href]')].some(a=>a.origin===location.origin&&
      /^\/(?:explore|search_result|discovery\/item|user\/profile\/[a-f\d]{24})\/[a-f\d]{24}\/?$/iu.test(a.pathname));
    if(ownsOfficialLink)officialLinks++;
    let hitCard=false;
    for(const fraction of [.5,.25,.75]){
      const hit=document.elementFromPoint(left+(right-left)*fraction,top+(bottom-top)/2);
      if(hit&&card.contains(hit)){hits.card++;hitCard=true;}
      else if(hit?.closest('.note-item'))hits.otherCard++;
      else if(hit?.closest('dialog,[role="dialog"],[aria-modal="true"]'))hits.dialog++;
      else if(hit&&getComputedStyle(hit).position==='fixed')hits.fixed++;
      else if(hit)hits.other++;
      else hits.none++;
      if(!hit||!card.contains(hit))recordCover(hit);
    }
    if(hitCard&&ownsOfficialLink)hitOfficial++;
  }
  return {cards:cards.length,boxes,intersections,officialLinks,hitOfficial,hits,
    preceding:preceding===null?null:Math.round(preceding),following:following===null?null:Math.round(following),
    screenHeight:innerHeight,outer:outer&&position(outer),ports:[...ports].slice(0,6).map(([port,count])=>({...position(port),count})),
    covers:[...covers.values()].sort((a,b)=>b.points-a.points)};
}

async function watchXhsSubmit(query){
  await app.evaluate(({app,BrowserWindow},{query,inspectHTTP,scrollGeometry})=>{
    const hostname='www.xiaohongshu.com';
    const trace=globalThis.dealerSubmitTrace={mainKeys:[],pageKeys:[],routes:[],documentProbes:0,
      ...(inspectHTTP?{http:[],redirectChecks:[]}:{}),...(scrollGeometry?{scroll:{reads:0,empty:0,tail:[]}}:{})};
    const began=performance.now();
    const push=(rows,item)=>{if(rows.length<16)rows.push(item);};
    const route=raw=>{
      let url;
      try{url=new URL(raw);}catch{return null;}
      if(url.hostname!==hostname)return null;
      const name=/^\/explore\/?$/u.test(url.pathname)?'home':/^\/search_result\/?$/u.test(url.pathname)?'search':/^\/search_result_ai\/?$/u.test(url.pathname)?'ai_search':'other';
      return {route:name,sameQuery:url.searchParams.getAll('keyword').length===1&&url.searchParams.get('keyword')===query,
        ...(inspectHTTP?{scheme:url.protocol==='https:'?'https':url.protocol==='http:'?'http':'other',
          defaultPort:!url.port,credentials:!!(url.username||url.password),sourceParameter:url.searchParams.has('source'),trailingSlash:url.pathname.endsWith('/')}:{})};
    };
    const sessions=new WeakMap();
    const watchHTTP=wc=>{
      const session=wc.session;
      let windows=sessions.get(session);
      if(!windows){
        windows=new Set();sessions.set(session,windows);
        const observeHTTP=(phase,details)=>{
          if(details.resourceType!=='mainFrame'||details.method!=='GET'||!windows.has(details.webContentsId))return;
          const request=route(details.url);
          if(!request)return;
          const target=details.redirectURL&&(route(details.redirectURL)||{route:'outside',sameQuery:false});
          const error=/^net::ERR_[A-Z0-9_]{1,48}$/u.test(details.error||'')?details.error:undefined;
          push(trace.http,{phase,...request,status:details.statusCode,cached:details.fromCache===true,
            ...(target?{target}:{}),...(error?{error}:{})});
        };
        const filter={urls:['https://www.xiaohongshu.com/*']};
        session.webRequest.onResponseStarted(filter,d=>observeHTTP('response',d));
        session.webRequest.onBeforeRedirect(filter,d=>observeHTTP('redirect',d));
        session.webRequest.onCompleted(filter,d=>observeHTTP('completed',d));
        session.webRequest.onErrorOccurred(filter,d=>observeHTTP('error',d));
      }
      const id=wc.id;
      windows.add(id);
      wc.once('destroyed',()=>windows.delete(id));
    };
    const observe=(_event,wc)=>{
      if(inspectHTTP)watchHTTP(wc);
      if(scrollGeometry){
        const execute=wc.executeJavaScript.bind(wc);
        wc.executeJavaScript=(code,...args)=>{
          const action=typeof code==='string'&&/"scrollResults":\{[^}]*"action":"(advance|read)"/u.exec(code)?.[1];
          const where=route(wc.getURL());
          if(!action||where?.route!=='search'||!where.sameQuery||BrowserWindow.fromWebContents(wc)?.isVisible())return execute(code,...args);
          const source=action==='read'?`(()=>{const value=(${code});const win=value?.window;
            if(win&&!win.posts?.length){try{return {value,geometry:(${scrollGeometry})()};}catch{}}
            return {value};})()`:code;
          return execute(source,...args).then(wrapped=>{
            const value=action==='read'?wrapped?.value:wrapped,win=value?.window;
            if(action==='read'){
              trace.scroll.reads++;
              if(win&&!win.posts?.length)trace.scroll.empty++;
            }
            trace.scroll.tail.push({ms:Math.round(performance.now()-began),action,moved:win?.moved,position:win?.position,
              busy:win?.busy,canMove:win?.canMove,unavailable:win?.unavailable,verified:win?.posts?.length,
              gate:value?.state?.gate,...(wrapped?.geometry?{geometry:wrapped.geometry}:{})});
            if(trace.scroll.tail.length>18)trace.scroll.tail.shift();
            return value;
          });
        };
      }
      const allowed=()=>!BrowserWindow.fromWebContents(wc)?.isVisible()&&route(wc.getURL())?.route==='home';
      wc.on('before-input-event',(_e,input)=>{
        if(input.key==='Enter'&&allowed())push(trace.mainKeys,{type:input.type,repeat:input.isAutoRepeat===true});
      });
      for(const name of ['did-start-navigation','did-redirect-navigation','did-navigate-in-page'])wc.on(name,(e,value,_inPage,main)=>{
        if(!(e.isMainFrame??main))return;
        const destination=route(e.url??value);
        if(destination)push(trace.routes,{event:name,...destination});
        if(name==='did-navigate-in-page'&&destination&&destination.route!=='home'){
          void wc.mainFrame.executeJavaScript('window.dealerSearchKeyProbe||[]').then(keys=>{
            if(keys.length>trace.pageKeys.length)trace.pageKeys=keys;
          }).catch(()=>{});
        }
      });
      wc.on('did-navigate',(_e,value,httpStatus)=>{
        const destination=route(value);
        if(destination)push(trace.routes,{event:'did-navigate',...destination,httpStatus});
      });
      if(inspectHTTP)wc.once('dom-ready',()=>wc.on('will-redirect',(e,value,_inPage,main)=>{
        if(!(e.isMainFrame??main))return;
        const destination=route(e.url??value);
        if(!destination)return;
        setImmediate(()=>push(trace.redirectChecks,{...destination,legacyURL:typeof value==='string',
          eventURL:typeof e.url==='string',prevented:typeof e.defaultPrevented==='boolean'?e.defaultPrevented:null}));
      }));
      wc.on('dom-ready',()=>{
        if(!allowed())return;
        void wc.mainFrame.executeJavaScript(`(()=>{
          if(location.hostname!==${JSON.stringify(hostname)}||!/^\\/explore\\/?$/u.test(location.pathname))return false;
          const expected=${JSON.stringify(query)};
          const keys=window.dealerSearchKeyProbe=[];
          for(const name of ['keydown','keypress','keyup'])window.addEventListener(name,e=>{
            if(e.key!=='Enter'||keys.length>=10)return;
            const field=e.target;
            keys.push({type:name,trusted:e.isTrusted,matched:field?.value===expected,focused:field===document.activeElement,
              ordinary:field?.matches?.('input#search-input')===true});
          },true);
          return true;
        })()`).then(armed=>{if(armed)trace.documentProbes++;}).catch(()=>{});
      });
    };
    app.on('web-contents-created',observe);
  },{query,inspectHTTP,scrollGeometry:inspectScroll?xhsScrollGeometry.toString():null});
}

async function sampleXhsSubmit(){
  return app.evaluate(async({BrowserWindow})=>{
    const trace=globalThis.dealerSubmitTrace;
    const w=BrowserWindow.getAllWindows().find(w=>!w.isVisible()&&/^https:\/\/www\.xiaohongshu\.com\/explore(?:[/?#]|$)/u.test(w.webContents.getURL()));
    if(w&&!w.isDestroyed()){
      let timer;
      try{
        const keys=await Promise.race([w.webContents.mainFrame.executeJavaScript('window.dealerSearchKeyProbe||[]').catch(()=>[]),
          new Promise(resolve=>{timer=setTimeout(()=>resolve([]),400);})]);
        if(keys.length>trace.pageKeys.length)trace.pageKeys=keys;
      }finally{clearTimeout(timer);}
    }
    return trace;
  });
}

try {
  const executablePath=path.resolve(source?'node_modules/electron/dist/electron.exe':'release/win-unpacked/Dealer.exe');
  app=await electron.launch({executablePath,args:source?[path.resolve('.')]:[],cwd:path.resolve('.'),env,timeout:45000});
  const page=await app.firstWindow();
  page.setDefaultTimeout(12000);
  const login=page.getByRole('button',{name:'登录',exact:true});
  const template=page.getByRole('button',{name:'主题模板',exact:true});
  await login.or(template).first().waitFor();
  if(await login.isVisible())await login.click();
  await template.waitFor();
  let state=await callTool('app_state');
  receipt.version=state.version;
  assert.ok(!state.acquisition.jobs.some(job=>['queued','running'].includes(job.status)),'工作台正在运行其他获取任务。');
  await template.click();
  const dialog=page.getByRole('dialog',{name:'获客主题模板'});
  await dialog.waitFor();
  const existing=new Set(state.acquisition.topicPresets.filter(item=>item.existingId).map(item=>item.id));
  for(const preset of schedule){
    if(existing.has(preset.id))continue;
    const button=dialog.getByRole('button',{name:'添加'+preset.name,exact:true});
    await button.click();
    await button.getByText('已添加',{exact:true}).waitFor();
    receipt.created.push(preset.name);
  }
  await dialog.getByRole('button',{name:'关闭',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  state=await callTool('app_state');
  const campaigns=state.acquisition.campaigns;
  assert.ok(schedule.every(preset=>campaigns.some(c=>c.presetId===preset.id||c.name===preset.name)));
  receipt.totalTopics=campaigns.length;
  console.log(JSON.stringify({version:receipt.version,created:receipt.created,totalTopics:receipt.totalTopics}));

  for(const platform of platforms){
    const profile=state.profiles.find(p=>p.platform===platform&&!p.archived&&!p.temporary);
    if(!profile){receipt.runs.push({platform,status:'skipped',reason:'未添加可读账号'});continue;}
    for(const preset of schedule){
      const campaign=campaigns.find(c=>c.presetId===preset.id||c.name===preset.name);
      const card=page.getByRole('button',{name:preset.name,exact:true});
      await card.click();
      await page.locator('.topic-collection-toolbar .el-select').click();
      const account=page.getByRole('option',{name:new RegExp('^仅'+readerNames[platform])}).first();
      await account.click();
      if(wordIndex!==null){
        await page.getByRole('button',{name:'主题设置',exact:true}).click();
        const settings=page.getByRole('dialog',{name:'主题设置',exact:true});
        await settings.getByRole('combobox',{name:'搜索关键词'}).click();
        await page.getByRole('option',{name:preset.queries[wordIndex],exact:true}).click();
        await settings.getByRole('button',{name:'保存',exact:true}).click();
        await settings.waitFor({state:'hidden'});
      }
      const button=page.getByRole('button',{name:'获取帖子',exact:true});
      if(await button.isDisabled()){
        receipt.runs.push({platform,topic:preset.name,status:'skipped',reason:'所选平台当前不可读'});
        await page.getByRole('button',{name:'全部主题',exact:true}).click();
        break;
      }
      if(inspectSubmit)await watchXhsSubmit(preset.queries[wordIndex]);
      const start=performance.now();
      // Dealer owns the acquisition deadline. A shorter Playwright timeout would
      // close the app while an ordinary search is still working through its results.
      const response=page.waitForResponse(res=>res.url().endsWith('/api/tool')&&res.request().method()==='POST'&&
        res.request().postDataJSON()?.name==='campaign_search',{timeout:0});
      let finished=false,memoryStop=false,stopRequested=false,reviewed=false;
      const timedSteps=new Set();
      const formObservations=[];
      const work=response.then(result=>({result}),error=>({error})).finally(()=>{finished=true;});
      await button.click();
      while(!finished){
        const metrics=await observe();
        if(inspectSubmit&&metrics.readers===1)receipt.submitProbe=await sampleXhsSubmit();
        if(process.argv.includes('--observe-form')&&metrics.readers===1&&formObservations.length<20){
          const state=await app.evaluate(async({BrowserWindow},{platform,query,fn})=>{
            const host=platform==='douyin'?'www.douyin.com':'www.xiaohongshu.com';
            const w=BrowserWindow.getAllWindows().find(w=>!w.isVisible()&&w.webContents.getURL().startsWith('https://'+host+'/'));
            if(!w)return null;
            const wc=w.webContents;
            if(wc.dealerFormSamplePending)return null;
            const read=wc.mainFrame.executeJavaScript(`(()=>{if(location.hostname!==${JSON.stringify(host)})return null;
              const st=(${fn})(${JSON.stringify({platform,query})});
              return {route:st.route||'other',document:document.readyState,form:st.ready===true,inputs:st.inputCount??null,
                gate:st.gate||null,login:st.login===true,echo:st.accepted===true,matched:st.matches===true};})()`).catch(()=>null);
            wc.dealerFormSamplePending=true;read.finally(()=>{wc.dealerFormSamplePending=false;});
            let timer;try{return await Promise.race([read,new Promise(r=>{timer=setTimeout(()=>r(null),500);})]);}finally{clearTimeout(timer);}
          },{platform,query:preset.queries[wordIndex??0],fn:searchControls.toString()});
          if(state&&JSON.stringify(state)!==JSON.stringify(formObservations.at(-1)?.state))formObservations.push({ms:Math.round(performance.now()-start),state});
        }
        for(const step of await page.locator('.ap-row-clock[data-active="true"]').evaluateAll(nodes=>nodes.map(n=>n.dataset.operation)))timedSteps.add(step);
        if(platform==='douyin'&&!reviewed&&process.argv.includes('--review-player')){
          const captions=await reviewForeground(page);
          if(captions){console.log(JSON.stringify(captions));reviewed=true;}
        }
        if(metrics.mib>memoryBudgetMiB)memoryStop=true;
        if(memoryStop&&!stopRequested){
          const stop=page.getByRole('button',{name:'停止获取',exact:true});
          if(await stop.isVisible()){
            await stop.click();
            stopRequested=true;
          }
        }
        if(!finished)await delay(900);
      }
      const {result,error}=await work;
      if(error)throw error;
      const request=result.request().postDataJSON().arguments;
      assert.equal(request.serial,true);assert.equal(request.scope,'account');
      if(inspectSubmit)receipt.submitProbe=await sampleXhsSubmit();
      state=await callTool('app_state');
      const job=state.acquisition.jobs.find(j=>j.requestId===request.requestId);
      assert.ok(job);
      const record=state.acquisition.history.find(row=>row.id===job.id);
      const branch=job.platforms[0];
      const topic=state.acquisition.campaigns.find(c=>c.id===campaign.id);
      const trial=topic.searches.findLast(row=>row.batchId===job.id&&row.platform===platform);
      const results=new Set(record.postIds);
      const originals=state.acquisition.posts.filter(post=>results.has(post.id));
      assert.equal(originals.length,results.size);
      assert.ok(originals.every(post=>post.platform===platform&&post.campaignIds.includes(topic.id)&&publicPostId(platform,post.url)));
      const after=await observe();
      assert.equal(after.readers,0);
      const row={platform,topic:preset.name,query:trial?.query||branch.query||null,status:trial?.status||job.status,
        candidates:trial?.observedPosts??null,related:trial?.observedMatched??null,stored:originals.length,added:record.added,
        reason:branch.failureCode||branch.sessionIssue||branch.session!=='ready'&&branch.session||null,sessionReadiness:branch.sessionReadiness,
        queryMs:trial?.elapsedMs??null,batchMs:Math.round(performance.now()-start),readersAfter:after.readers,
        activity:job.progress.activityTotal,activeClocks:[...timedSteps],
        finalClocks:job.progress.activity.filter(e=>e.timer).map(e=>({step:e.timer.label,ms:e.timer.end-e.timer.start})),
        ... (memoryStop?{memoryStop:true}:{})};
      assert.ok(row.finalClocks.every(t=>Number.isFinite(t.ms)&&t.ms>=0),'结束后的逐项耗时应已锁定');
      if(branch.searchDiagnostics){
        const {submitted,route,matchedRoute,coverStage,surface,verifiedLinks}=branch.searchDiagnostics;
        row.diagnostics={submitted,route,matchedRoute,coverStage,field:branch.searchDiagnostics.form,keyboard:surface?.keyboard,cover:surface?.cover,form:surface?.form,
          resultSlots:surface?.resultSlots??null,renderedCards:surface?.renderedCards??null,verifiedLinks:verifiedLinks??null};
        if(platform==='xhs'&&surface)row.diagnostics.navigation={startedForTerm:surface.startedForTerm===true,
          returnedHome:surface.returnedHome===true,committedRoute:surface.committedRoute,inPageRoute:surface.inPageRoute,loadOutcome:surface.loadOutcome};
      }
      receipt.runs.push(row);
      if(formObservations.length)row.formObservations=formObservations;
      console.log(JSON.stringify(row));
      if(process.argv.includes('--review-titles')&&originals.length)console.log(JSON.stringify(originals.map(post=>post.title?.slice(0,150))));
      await page.getByRole('button',{name:'全部主题',exact:true}).click();
      if(memoryStop||branch.session!=='ready'||['failed','blocked','cancelled'].includes(job.status))break;
    }
  }
  assert.ok(receipt.maxReaders<=1);
}finally{
  await fs.writeFile(output,JSON.stringify(receipt,null,2));
  console.log('回执 '+output);
  if(app){
    const child=app.process();
    let onExit,timer;
    const exited=child.exitCode!==null||child.signalCode!==null?Promise.resolve(true):
      new Promise(resolve=>child.once('exit',onExit=()=>resolve(true)));
    try{
      app.close().catch(()=>{});
      const closed=await Promise.race([exited,new Promise(resolve=>{timer=setTimeout(resolve,5000,false);})]);
      if(!closed&&child.exitCode===null&&child.signalCode===null)child.kill();
    }finally{if(onExit)child.off('exit',onExit);clearTimeout(timer);}
  }
}
// The detached Playwright driver can remain connected after Electron exits.
await new Promise(resolve=>process.stdout.write('',resolve));
process.exit(0);
