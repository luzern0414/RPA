import {BrowserWindow,session,shell} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {WebNetwork,webUrl,boundedText} from './web-network.mjs';
import {WebDownloads} from './web-downloads.mjs';
import {searchExa} from './web-search.mjs';

function bounded(work,ms,signal,message){
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const stop=()=>finish(reject,signal.reason);
    function finish(handler,value){clearTimeout(timer);signal?.removeEventListener('abort',stop);handler(value);}
    const timer=setTimeout(()=>finish(reject,Error(message)),ms);
    signal?.addEventListener('abort',stop,{once:true});
    work.then(v=>finish(resolve,v),e=>finish(reject,e));
  });
}

export class ResearchBrowser {
  constructor({extensionDir,downloadsDir,testOrigin,testDir,partition='persist:luz-web-research'}){
    Object.assign(this,{extensionDir,downloadsDir,testOrigin,testDir});
    this.ses=session.fromPartition(partition);
    this.network=new WebNetwork(this.ses,testOrigin);
    this.downloads=new WebDownloads(this.ses,url=>this.network.allowedPath(url));
    this.lastRequest=new Map();
    this.ses.setPermissionCheckHandler(()=>false);
    this.ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
    this.ses.setDevicePermissionHandler(()=>false);
    this.ses.webRequest.onHeadersReceived((details,callback)=>{
      if(details.resourceType==='mainFrame'&&this.page&&!this.page.isDestroyed()&&details.webContentsId===this.page.webContents.id){
        const headers=Object.fromEntries(Object.entries(details.responseHeaders||{}).map(([k,v])=>[k.toLowerCase(),v[0]]));
        const delay=headers['retry-after'];
        this.pageHeaders={url:details.url,challenge:headers['cf-mitigated']==='challenge',retryAfterMs:delay?(Number.isFinite(Number(delay))?Number(delay)*1000:Date.parse(delay)-Date.now()):0};
      }
      callback({});
    });
    this.ses.webRequest.onBeforeRequest((details,callback)=>{
      const raw=details.url;
      if(raw.startsWith('chrome-extension://')){
        const own=!!this.extension && raw.startsWith('chrome-extension://'+this.extension.id+'/') && details.webContentsId===this.host?.webContents.id;
        return callback({cancel:!own});
      }
      if(raw==='about:blank'||(/^(?:data|blob):/.test(raw)&&['image','font','media'].includes(details.resourceType)))return callback({});
      const attachment=this.downloads.pending&&details.webContentsId===this.host?.webContents.id;
      const check=details.resourceType==='mainFrame'||attachment?this.network.allowedPath(raw):this.network.allow(raw);
      check.then(()=>callback({}),()=>callback({cancel:true}));
    });
  }
  prefs(){return {session:this.ses,nodeIntegration:false,nodeIntegrationInWorker:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,backgroundThrottling:false,disableDialogs:true,allowRunningInsecureContent:false};}
  async ready(){
    if(!this.initializing)this.initializing=this.initialize().catch(error=>{this.initializing=null;this.host?.destroy();this.host=null;throw error;});
    await this.initializing;
  }
  async initialize(){
    await this.downloads.cleanup(this.downloadsDir);
    let directory=this.extensionDir;
    if(this.testOrigin){
      directory=path.join(this.testDir,'test-extension');
      await fs.cp(this.extensionDir,directory,{recursive:true});
      const file=path.join(directory,'manifest.json'),manifest=JSON.parse(await fs.readFile(file,'utf8'));
      manifest.content_scripts[0].matches.push('http://127.0.0.1/*');
      await fs.writeFile(file,JSON.stringify(manifest));
    }
    this.extension=this.ses.extensions.getAllExtensions().find(e=>e.path===directory)||await this.ses.extensions.loadExtension(directory);
  }
  async transport(){
    await this.ready();
    if(this.host&&!this.host.isDestroyed())return this.hostLoaded;
    const host=this.host=new BrowserWindow({show:false,webPreferences:this.prefs()});
    host.setMenu(null);
    host.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    host.webContents.on('will-navigate',event=>event.preventDefault());
    this.hostLoaded=host.loadURL('chrome-extension://'+this.extension.id+'/host.html').catch(error=>{host.destroy();throw error;});
    await this.hostLoaded;
  }
  currentWindow(){
    if(this.page&&!this.page.isDestroyed())return this.page;
    const win=this.page=new BrowserWindow({show:false,width:1120,height:820,title:'网页采集',autoHideMenuBar:true,webPreferences:this.prefs()});
    const wc=win.webContents;
    win.setMenu(null);wc.setAudioMuted(true);
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-attach-webview',event=>event.preventDefault());
    wc.on('will-frame-navigate',event=>{
      try{webUrl(event.url,this.testOrigin);}catch{event.preventDefault();}
    });
    wc.on('did-navigate',(_event,url,code)=>{this.response={url,code};});
    wc.on('render-process-gone',()=>{if(!win.isDestroyed())win.destroy();});
    win.on('page-title-updated',event=>{event.preventDefault();this.refreshTitle();});
    wc.on('did-navigate-in-page',()=>this.refreshTitle());
    win.on('close',event=>{if(!this.closing&&!this.viewingSource){event.preventDefault();win.hide();}});
    return win;
  }
  refreshTitle(){if(this.page&&!this.page.isDestroyed()){const url=this.page.webContents.getURL();this.page.setTitle('网页采集 · '+url.slice(0,220));}}
  async pace(raw,signal){
    const url=new URL(raw),delay=await this.network.allowedPath(url.href);
    signal?.throwIfAborted();
    const gap=Math.max(this.testOrigin?0:900,delay),wait=(this.lastRequest.get(url.origin)||0)+gap-Date.now();
    if(wait>60000)throw Error('站点要求较长的采集间隔，请稍后再试。');
    if(wait>0)await sleep(wait,undefined,{signal});
    this.lastRequest.set(url.origin,Date.now());
  }
  async open(raw,signal){
    await this.transport();
    const url=webUrl(raw,this.testOrigin);
    await this.pace(url,signal);
    const win=this.currentWindow(),wc=win.webContents;
    this.viewingSource=false;win.hide();this.response=null;this.pageHeaders=null;
    try{await bounded(wc.loadURL(url),35000,signal,'打开网页超时。');}
    catch(error){
      if(!wc.isDestroyed())wc.stop();
      if(signal.aborted||!this.response||this.response.code<400)throw error;
    }
    return this.read(signal);
  }
  async read(signal){
    const wc=this.currentWindow().webContents;
    for(let i=0;i<30;i++){
      signal.throwIfAborted();
      if(i)await sleep(250,undefined,{signal});
      const url=webUrl(wc.getURL(),this.testOrigin);
      const code='globalThis.readLuzDocument('+JSON.stringify(url)+', false)';
      const result=await bounded(this.host.webContents.executeJavaScript(code),13000,signal,'扩展读取网页超时。');
      if(result?.error)throw Error(result.error);
      const page=result?.page;
      if(!page||page.extensionId!==this.extension.id||webUrl(page.url,this.testOrigin)!==url||webUrl(wc.getURL(),this.testOrigin)!==url)continue;
      await this.network.allowedPath(page.url);
      const http=this.response?.code||0;
      const headers=this.pageHeaders;
      if(headers?.challenge&&webUrl(headers.url,this.testOrigin)===url)page.gate='verification_required';
      else if(http===429){page.gate='rate_limited';page.retryAfterMs=Number.isFinite(headers?.retryAfterMs)?Math.max(0,headers.retryAfterMs):0;}
      else if(http>=400 && !page.gate)page.gate=http===401?'login_required':http===403?'access_denied':'unavailable';
      if(!page.gate && !page.text?.trim() && i<12)continue;
      return page;
    }
    throw Error('网页已变化或扩展尚未取得正文，可稍后重试。');
  }
  async resume(raw,landing,signal){
    const wc=this.page&&!this.page.isDestroyed()&&this.page.webContents;
    if(wc){
      const url=webUrl(wc.getURL(),this.testOrigin);
      if([raw,landing].includes(url))return this.read(signal);
    }
    return this.open(raw,signal);
  }
  show(source=false){if(!this.page||this.page.isDestroyed())throw Error('原窗口已关闭，请恢复任务后重新打开网站。');this.viewingSource=source;this.refreshTitle();this.page.show();this.page.focus();}
  hide(){if(this.page&&!this.page.isDestroyed())this.page.hide();}
  release(){const win=this.page;this.page=null;if(win&&!win.isDestroyed())win.destroy();}
  async search(query,provider,limit,signal){
    // Search APIs return candidates. Only pages read by the extension count as results.
    const count=Math.min(limit*3+4,40);
    if(provider==='exa'&&!this.testOrigin)return searchExa(this.network,query,limit,signal);
    let target,headers={Accept:'application/json'};
    if(this.testOrigin)target=new URL('/index-search',this.testOrigin);
    else if(provider==='brave'){
      if(!process.env.BRAVE_SEARCH_API_KEY)throw Error('全网搜索需要配置 BRAVE_SEARCH_API_KEY，再重新启动工作台。');
      target=new URL('https://api.search.brave.com/res/v1/web/search');
      headers['X-Subscription-Token']=process.env.BRAVE_SEARCH_API_KEY;
      target.searchParams.set('count',String(Math.min(20,count)));
    }else if(provider==='github'){
      target=new URL('https://api.github.com/search/repositories');target.searchParams.set('per_page',String(count));
    }else{
      target=new URL('https://hn.algolia.com/api/v1/search');target.searchParams.set('tags','story');target.searchParams.set('hitsPerPage',String(count));
    }
    target.searchParams.set(provider==='community'?'query':'q',query);
    await this.network.allow(target.href);
    const response=await this.ses.fetch(target.href,{headers,credentials:'omit',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(18000)])});
    if(!response.ok){await response.body?.cancel();throw Error('搜索服务返回 HTTP '+response.status+'，请检查服务配额或稍后再试。');}
    const data=JSON.parse(await boundedText(response,1800000));
    const items=provider==='github'?(data.items||[]).map(i=>({url:i.html_url,title:i.full_name})):provider==='brave'?(data.web?.results||[]):(data.hits||[]);
    return items.filter(i=>i.url).map(i=>({url:i.url,title:i.title||''})).slice(0,count);
  }
  async download(url){
    await this.transport();
    await this.network.allowedPath(url);
    return this.downloads.get(this.host.webContents,url,this.downloadsDir);
  }
  async openFolder(directory){const error=await shell.openPath(directory);if(error)throw Error(error);}
  stop(){if(this.page&&!this.page.isDestroyed()){this.page.webContents.stop();this.page.hide();}}
  close(){
    this.closing=true;this.downloads.close();
    for(const win of [this.page,this.host])if(win&&!win.isDestroyed())win.destroy();
  }
}
