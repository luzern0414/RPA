import {BrowserWindow} from 'electron';
import {createHash} from 'node:crypto';
import {ensure,partitionFor} from './policy.mjs';
import {creatorPage} from './creator-dom.mjs';
import {renderNoteCover,parseCount} from './creator-content.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const production='https://creator.xiaohongshu.com';
const now=()=>new Date().toISOString();
const visualViewport=Object.freeze({width:1360,height:960});
export class CreatorBrowser {
  constructor(workbench,{testOrigin}={}){this.workbench=workbench;this.origin=testOrigin&&testOrigin!=='http://127.0.0.1:1'?testOrigin:production;this.windows=new Map();}
  window(p){
    let w=this.windows.get(p.id);
    if(w&&!w.isDestroyed())return w;
    w=new BrowserWindow({...visualViewport,show:false,webPreferences:{partition:partitionFor(p),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,backgroundThrottling:false}});
    const allow=url=>{try{return new URL(url).origin===this.origin;}catch{return false;}};
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    for(const event of ['will-navigate','will-redirect'])w.webContents.on(event,(e,url)=>{if(!allow(url))e.preventDefault();});
    this.windows.set(p.id,w);return w;
  }
  close(){for(const w of this.windows.values())if(!w.isDestroyed())w.destroy();this.windows.clear();}
  async open(p,route,window=this.window(p)){
    const dest=new URL(route,this.origin);ensure(dest.origin===this.origin,'creator_url','创作入口无效。');
    const wc=window.webContents;
    await new Promise((resolve,reject)=>{
      let timer;
      const finish=error=>{
        clearTimeout(timer);wc.off('dom-ready',ready);wc.off('did-fail-load',failed);wc.off('destroyed',closed);
        if(error)reject(error);else resolve();
      };
      const ready=()=>{if(!wc.isDestroyed()&&wc.getURL().startsWith(this.origin+'/'))finish();};
      const fail=code=>{
        const message=code===-202?'创作服务平台证书未通过系统验证。':code===-105?'创作服务平台域名暂时无法解析。':'创作服务平台暂未载入，请在内置浏览器检查连接。';
        finish(Object.assign(Error(message),{code:'creator_navigation',errno:code}));
      };
      const failed=(_event,code,_description,_url,main)=>{if(main&&code!==-3)fail(code);};
      const closed=()=>fail(-1);
      wc.on('dom-ready',ready);wc.on('did-fail-load',failed);wc.once('destroyed',closed);
      timer=setTimeout(()=>{fail(-7);if(!wc.isDestroyed())wc.stop();},30000);
      // Authenticated pages can redirect while optional resources are still loading.
      wc.loadURL(dest.href).then(ready,error=>{if(error.errno!==-3&&error.code!=='ERR_ABORTED')fail(error.errno);});
    });
  }
  async read(p,args,window=this.window(p)){
    const wc=window.webContents;ensure(new URL(wc.getURL()).origin===this.origin,'creator_origin','已离开创作服务平台。');
    const val=await wc.executeJavaScript('('+creatorPage.toString()+')('+JSON.stringify(args)+')',true);
    ensure(!val?.gate,'creator_gate',val?.gate);return val;
  }
  async until(fn,ready,ms=10000,interval=250){
    const until=Date.now()+ms;let v;
    do{v=await fn();if(ready(v))return v;await sleep(interval);}while(Date.now()<until);
    return v;
  }
  async identity(p,window=this.window(p)){
    await this.open(p,'/new/home',window);
    let prior,confirmed=false;
    const v=await this.until(()=>this.read(p,{action:'home'},window),v=>{
      confirmed=!!(v?.identity&&v.name&&prior?.identity===v.identity&&prior?.name===v.name);prior=v;return confirmed;
    });
    ensure(confirmed,'creator_identity','未能核实创作者身份，请打开创作者后台检查登录。');
    return {key:createHash('sha256').update(v.identity).digest('hex'),name:v.name,handle:v.identity};
  }
  async verifyOwner(p,owner){
    const win=new BrowserWindow({show:false,webPreferences:{partition:partitionFor(p),sandbox:true,contextIsolation:true,nodeIntegration:false}});
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    try{const checked=await this.identity(p,win);ensure(checked.key===owner.key,'creator_account_changed','提交前登录账号已改变。');}finally{win.destroy();}
  }
  async inventory(p,owner){
    await this.open(p,'/new/note-manager');
    let emptySince=0,confirmedEmpty=false;
    let v=await this.until(()=>this.read(p,{action:'list'}),v=>{
      if(!v?.ready||v.name!==owner.name)return false;
      if(v.notes.some(n=>n.id&&n.title))return true;
      if(v.total!==0||!v.empty){emptySince=0;return false;}
      emptySince||=Date.now();
      confirmedEmpty=Date.now()-emptySince>=2000;return confirmedEmpty;
    },10000,250);
    ensure(v?.ready&&v.name===owner.name,'creator_inventory','没有读取到该创作者的笔记管理列表。');
    const found=new Map();let rounds=0,missing=0;
    while(true){
      ensure(v?.name===owner.name,'creator_identity','笔记管理账号已切换。');
      missing=Math.max(missing,v.notes.filter(n=>!n.id).length);
      for(const n of v.notes)if(n.id&&n.title)found.set(n.id,n);
      if((v.total!==null&&found.size>=v.total)||rounds++>=60)break;
      const before=JSON.stringify(v.notes.map(n=>n.id));await this.read(p,{action:'more'});
      const next=await this.until(()=>this.read(p,{action:'list'}),s=>JSON.stringify(s.notes?.map(n=>n.id))!==before,2300,300);
      if(JSON.stringify(next.notes?.map(n=>n.id))===before)break;
      v=next;
    }
    return {notes:[...found.values()],total:v.total,complete:v.total!==null&&found.size===v.total&&!missing&&(found.size>0||confirmedEmpty),unidentified:missing};
  }
  async detail(p,owner,note) {
    await this.open(p,'/statistics/note-detail?noteId='+encodeURIComponent(note.id));
    let previous;
    const v=await this.until(()=>this.read(p,{action:'detail'}),s=>{
      const key=JSON.stringify(s?.values);const stable=s?.title===note.title&&Object.keys(s.values).length>0&&key===previous;previous=key;return stable;
    },6500);
    ensure(v?.id===note.id&&v.title===note.title&&v.name===owner.name,'creator_detail','该笔记的分析详情尚不可读。');
    return {metrics:Object.fromEntries(Object.entries({reads:'观看数',likes:'点赞数',comments:'评论数',favorites:'收藏数'}).map(([k,label])=>[k,parseCount(v.values[label])])),
      status:v.status,statsUpdated:v.updated||null,liveInteractions:v.liveInteractions,measuredAt:now()};
  }
  async cover(copy){
    const result=await this.workbench.webContents.executeJavaScript('('+renderNoteCover.toString()+')('+JSON.stringify({title:copy.title,tags:copy.tags,lines:copy.lines})+')');
    return Buffer.from(result,'base64');
  }
  async withDebugger(p,fn){
    const debug=this.window(p).webContents.debugger;
    ensure(!debug.isAttached(),'creator_browser_busy','发布窗口正被调试，请结束当前调试再继续。');
    debug.attach('1.3');try{return await fn((m,args)=>debug.sendCommand(m,args));}finally{if(debug.isAttached())debug.detach();}
  }
  async prepare(p,owner,draft,files){
    await this.open(p,'/publish/publish?from=homepage&target=image');
    const read=args=>this.read(p,args);
    const uploader=await this.until(()=>read({action:'editor'}),v=>v?.input&&v.name);
    ensure(uploader?.input&&uploader.name===owner.name&&!uploader.editor,'creator_upload','未找到当前账号的空白图文上传页，请在创作者后台核对。');
    await this.withDebugger(p,async command=>{
      const {root}=await command('DOM.getDocument');
      const {nodeId}=await command('DOM.querySelector',{nodeId:root.nodeId,selector:'input[type=file][data-rpa-creator-image="1"]'});
      ensure(nodeId,'creator_upload','未找到图片上传控件。');await command('DOM.setFileInputFiles',{nodeId,files});
    });
    const editor=await this.until(()=>read({action:'editor'}),v=>v?.error||v?.editor&&v.imageCount===files.length,45000);
    ensure(editor?.editor&&!editor.error&&editor.imageCount===files.length,'creator_upload','平台未确认全部图片上传成功。');
    await read({action:'fill',title:draft.title,body:draft.body});
    for(const tag of draft.tags){
      await read({action:'type-tag',tag});
      const added=await this.until(()=>read({action:'choose-tag',tag}),Boolean,6500);
      ensure(added,'creator_tag','平台未提供完全匹配的话题“'+tag+'”，请修改话题后再发布。');
    }
    const disclosure=()=>read({action:'ai-select'});
    let declared=await disclosure();
    if(declared.kind==='picker'){await this.clickPoint(p,declared);declared=await this.until(disclosure,v=>v.ok||v.kind==='option',2500);}
    if(declared.kind==='option'){await this.clickPoint(p,declared);declared=await this.until(disclosure,v=>v.ok,2500);}
    ensure(declared?.ok,'creator_ai_label','未能设置平台的 AI 内容声明。');
    if(draft.visibility==='private'){
      const inspect=()=>read({action:'privacy',name:owner.name});
      let privacy=await this.until(inspect,v=>v.ok||v.kind,3000);
      if(privacy.kind==='picker'){
        await this.clickPoint(p,privacy);
        privacy=await this.until(()=>inspect(),v=>v.ok||v.kind==='option',3500);
      }
      if(privacy.kind==='option'){
        await this.clickPoint(p,privacy);
        privacy=await this.until(()=>inspect(),v=>v.ok,3500);
      }
      ensure(privacy.ok,'creator_visibility','未能确认“仅自己可见”，笔记已保留为草稿。');
    }
    await this.check(p,owner,draft);
    // Resolve the actual accessible submit button before recording a submission attempt.
    await this.button(p,false);
  }
  async check(p,owner,draft){
    const c=await this.read(p,{action:'check'});
    ensure(draft.visibility!=='private'||c?.isPrivate,'creator_visibility','平台可见范围发生变化，发布已暂停。');
    ensure(c?.name===owner.name&&c.path==='/publish/publish'&&c.title===draft.title&&c.bodyText===draft.body.replace(/\s+/gu,'')&&
      JSON.stringify(c.tags)===JSON.stringify(draft.tags)&&c.imageCount===draft.media.length&&c.aiDeclared&&!c.disabled&&c.submitLabel==='发布','creator_review','发布前核对未通过，请检查标题、正文、话题、图片及内容声明。');
  }
  async button(p,click){
    const wc=this.window(p).webContents;
    return this.withDebugger(p,async command=>{
      await command('Accessibility.enable');const {nodes}=await command('Accessibility.getFullAXTree');
      const hits=nodes.filter(n=>!n.ignored&&n.role?.value==='button'&&n.name?.value?.trim()==='发布'&&n.backendDOMNodeId&&!n.properties?.some(x=>x.name==='disabled'&&x.value.value));
      ensure(hits.length===1,'creator_button','未能唯一定位可用的“发布”按钮。');
      const backendNodeId=hits[0].backendDOMNodeId;
      await command('DOM.scrollIntoViewIfNeeded',{backendNodeId});
      const {model}=await command('DOM.getBoxModel',{backendNodeId});const quad=model.content;
      const x=(quad[0]+quad[4])/2,y=(quad[1]+quad[5])/2;
      const exposed=await wc.executeJavaScript('(()=>{const e=document.elementFromPoint('+x+','+y+');return !!e&&(!!e.closest("xhs-publish-btn")||e.closest("button")?.innerText.trim()==="发布");})()');
      ensure(exposed,'creator_obscured','发布按钮被弹窗遮挡，请检查创作服务平台。');
      if(click){await command('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});await command('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});}
    });
  }
  async clickPoint(p,{x,y}){
    await this.withDebugger(p,async command=>{
      await command('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
      await command('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});
      await command('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});
    });
  }
  async submit(p,owner,draft){
    await this.check(p,owner,draft);await this.button(p,true);
    return this.until(()=>this.read(p,{action:'receipt'}),v=>v?.success||v?.message,12000,400);
  }
}

