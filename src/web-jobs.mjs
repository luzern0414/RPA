import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {webUrl} from './web-network.mjs';
import {ensureAllowedDirectory} from './storage.mjs';

const now=()=>new Date().toISOString();
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const paused=new Set(['verification','login']);
const retryable=new Set(['interrupted','cancelled','failed','limited']);
const suffix=/\.(?:pdf|csv|txt|json|png|jpe?g|webp|gif|svg|ico|mp[34]|webm|docx?|xlsx?|pptx?|zip|gz|exe|dmg|woff2?)$/i;
const plain=value=>String(value||'').trim();
async function atomic(file,value){
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temp,JSON.stringify(value),{mode:0o600});await fs.rename(temp,file);}
  finally{await fs.rm(temp,{force:true}).catch(()=>{});}
}
function summary(j){
  return {id:j.id,mode:j.mode,input:j.input,provider:j.provider,limit:j.limit,follow:j.follow,status:j.status,
    created:j.created,updated:j.updated,revision:j.revision,message:j.message,current:j.queue[0]?.url||'',
    read:j.pages.length,pending:j.queue.length,skipped:j.issues.length,discovered:j.seen.length,resumeAt:j.resumeAt||null};
}
export const webTools=[
  ['web_start','从关键词或起始网址开始网页采集',{mode:'string',input:'string',limit:'number?',follow:'boolean?',provider:'string?'}],
  ['web_job','查看采集进度、已读网页、附件及未读原因',{jobId:'string'}],
  ['web_page','读取已存网页的正文与结构化内容',{jobId:'string',pageId:'string'}],
  ['web_original','在桌面采集浏览器中查看该记录的原网页',{jobId:'string',pageId:'string'}],
  ['web_cancel','停止当前网页采集并保留已读内容',{jobId:'string'}],
  ['web_show','打开当前任务等待人工办理的原网页',{jobId:'string'}],
  ['web_resume','在同一会话继续人工验证或恢复已中断的采集',{jobId:'string'}],
  ['web_export','将已读网页导出为 TXT 或 JSON',{jobId:'string',format:'string'}],
  ['web_folder','在桌面打开本机下载或导出目录',{jobId:'string',folder:'string'}],
  ['web_download','下载网页上实际发现的指定附件',{jobId:'string',pageId:'string',asset:'number'}]
];

export class WebJobs {
  constructor(dir,driver,changed=()=>{}){
    this.base=ensureAllowedDirectory(path.join(dir,'web-collection'));
    this.exports=path.join(dir,'exports','web');
    this.driver=driver;this.changed=changed;this.jobs=new Map();this.writes=new Map();this.unreadable=[];
  }
  folder(j){return path.join(this.base,j.id);}
  async init(){
    for(const entry of await fs.readdir(this.base,{withFileTypes:true})){
      if(!entry.isDirectory()||!uuid.test(entry.name))continue;
      let j;
      try{
        j=JSON.parse(await fs.readFile(path.join(this.base,entry.name,'job.json'),'utf8'));
        if(j.id!==entry.name||!['queue','seen','pages','issues','downloads'].every(k=>Array.isArray(j[k])))throw Error('任务文件的字段不完整。');
      }catch(error){if(error.code!=='ENOENT')this.unreadable.push(entry.name);continue;}
      this.jobs.set(j.id,j);
      if(j.status==='running'||paused.has(j.status)){
        j.status='interrupted';j.message='上次采集已中断，可从当前网址继续。';await this.save(j);
      }
    }
    return this;
  }
  state(){return {jobs:[...this.jobs.values()].map(summary).sort((a,b)=>b.created.localeCompare(a.created)),brave:!!process.env.BRAVE_SEARCH_API_KEY,extensionVersion:this.driver.extension?.version||null,extensionError:this.driver.startupError||(this.unreadable.length?'有 '+this.unreadable.length+' 个历史任务文件无法读取，原文件已保留。':null)};}
  save(j){
    j.updated=now();j.revision=(j.revision||0)+1;
    const snapshot=structuredClone(j),prev=this.writes.get(j.id)||Promise.resolve();
    const work=prev.catch(()=>{}).then(()=>atomic(path.join(this.folder(j),'job.json'),snapshot)).then(()=>this.changed());
    this.writes.set(j.id,work);return work;
  }
  job(id){const j=this.jobs.get(id);if(!j)throw Error('采集任务不存在。');return j;}
  page(j,id){
    const p=j.pages.find(p=>p.id===id);
    if(!p||!uuid.test(id))throw Error('找不到这篇已读网页。');
    return fs.readFile(path.join(this.folder(j),id+'.json'),'utf8').then(JSON.parse);
  }
  queue(j,items,origin){
    const known=new Set(j.seen),max=Math.min(120,j.limit*4+8);
    for(const item of items){
      if(j.seen.length>=max)break;
      let url;
      try{url=new URL(webUrl(item.url,this.driver.testOrigin));}catch{continue;}
      if(known.has(url.href)||(origin&&origin!==url.origin)||suffix.test(url.pathname))continue;
      known.add(url.href);j.seen.push(url.href);j.queue.push({url:url.href,title:plain(item.title).slice(0,240)});
    }
  }
  async start(a){
    if(this.active||this.viewing||this.closing)throw Error('浏览器正在使用，请先完成当前操作。');
    const input=plain(a.input),limit=a.limit??5,provider=a.provider||'exa';
    if(!['search','url'].includes(a.mode)||!['exa','community','github','brave'].includes(provider))throw Error('请选择有效的采集方式与搜索来源。');
    if(!Number.isInteger(limit)||limit<1||limit>30)throw Error('每次采集页数应为 1 至 30。');
    if(a.mode==='search'&&(!input||input.length>120))throw Error('请输入 1 至 120 字的关键词。');
    const j={id:randomUUID(),input:a.mode==='url'?webUrl(input,this.driver.testOrigin):input,mode:a.mode,provider,limit,follow:a.follow??a.mode==='url',
      created:now(),status:'running',revision:0,message:'正在准备任务',searched:false,queue:[],seen:[],issues:[],pages:[],downloads:[]};
    if(j.mode==='url'){j.queue.push({url:j.input,title:''});j.seen.push(j.input);}
    this.active=j;this.jobs.set(j.id,j);
    try{await fs.mkdir(this.folder(j),{recursive:true});await this.save(j);this.launch(j);return summary(j);}
    catch(error){this.active=null;this.jobs.delete(j.id);throw error;}
  }
  launch(j,landing){
    this.active=j;
    const control=new AbortController();
    this.control=control;
    this.work=this.run(j,control.signal,landing).catch(async error=>{
      if(control.signal.aborted){
        j.status=this.closing?'interrupted':'cancelled';j.message=this.closing?'应用已关闭，可继续此任务。':'采集已停止，已读网页已保存。';
      }else{j.status='failed';j.message=plain(error.message).slice(0,400);}
      await this.save(j);
    }).finally(()=>{
      if(!paused.has(j.status)){this.active=null;this.driver.release();}
      this.control=null;this.work=null;this.changed();
    });
    this.work.catch(error=>console.error('网页采集保存失败',error.message));
  }
  async run(j,signal,landing){
    signal.throwIfAborted();
    if(j.mode==='search'&&!j.searched){
      const candidates=await this.driver.search(j.input,j.provider,j.limit,signal);
      signal.throwIfAborted();this.queue(j,candidates);j.searched=true;j.message='已取得搜索候选';await this.save(j);
    }
    while(j.queue.length&&j.pages.length<j.limit){
      signal.throwIfAborted();
      const item=j.queue[0];j.message='正在读取 '+new URL(item.url).hostname;await this.save(j);
      let p;
      try{
        p=landing?await this.driver.resume(item.url,landing,signal):await this.driver.open(item.url,signal);
        landing=null;signal.throwIfAborted();
        if(p.gate==='verification_required'||p.gate==='login_required'){
          j.landing=webUrl(p.url,this.driver.testOrigin);j.status=p.gate==='verification_required'?'verification':'login';
          j.message=j.status==='verification'?'网站要求人机验证，请打开原网页完成后继续。':'网站要求登录，请打开原网页完成后继续。';
          await this.save(j);return;
        }
        this.driver.hide();
        if(p.gate==='rate_limited'){
          j.status='limited';j.resumeAt=Date.now()+Math.max(60000,p.retryAfterMs||0);j.message='网站正在限流，已保留当前进度。';await this.save(j);return;
        }
        if(p.gate)throw Error(({access_denied:'网站拒绝访问',unavailable:'网页不可用',transient_failure:'网站暂时不可用'})[p.gate]||'网页无法读取');
        if(!p.text?.trim())throw Error('未读到正文。');
        p.url=webUrl(p.url,this.driver.testOrigin);
        if(j.pages.some(row=>row.url===p.url))throw Error('重定向至已经读取的网页。');
      }catch(error){
        if(signal.aborted)throw error;
        landing=null;j.issues.push({url:item.url,message:plain(error.message).slice(0,400)});j.queue.shift();await this.save(j);continue;
      }
      const id=randomUUID(),captured=now();
      const detail={id,url:p.url,requested:item.url,title:plain(p.title)||new URL(p.url).hostname,text:p.text,headings:p.headings,tables:p.tables,links:p.links,assets:p.assets,captured,extensionVersion:p.extensionVersion};
      await atomic(path.join(this.folder(j),id+'.json'),detail);
      j.pages.push({id,url:detail.url,title:detail.title,chars:detail.text.length,links:detail.links.length,assets:detail.assets.length,tables:detail.tables.length,captured});
      j.queue.shift();if(j.follow)this.queue(j,p.links,new URL(p.url).origin);await this.save(j);
    }
    signal.throwIfAborted();
    j.status=j.pages.length?(j.pages.length<j.limit&&j.issues.length?'partial':'completed'):(j.issues.length?'failed':'empty');
    j.message=j.pages.length?'已保存 '+j.pages.length+' 篇正文'+(j.issues.length?'，'+j.issues.length+' 个网址未采得。':'。'):(j.issues.length?'未取得正文，请查看未读原因。':'该关键词没有可读取的网页。');
    await this.save(j);
  }
  async resume(j){
    if(this.work||this.viewing||this.closing||(this.active&&this.active!==j))throw Error('其他采集操作尚在进行。');
    if(!paused.has(j.status)&&!retryable.has(j.status))throw Error('此任务无需继续。');
    if(j.resumeAt>Date.now())throw Error('请在限流等待时间结束后继续。');
    if(!j.queue.length&&(j.mode==='url'||j.searched))throw Error('当前队列已处理完毕，请新建任务重试。');
    const landing=paused.has(j.status)?j.landing:null;
    j.status='running';j.message='正在恢复任务';j.resumeAt=null;this.active=j;
    this.launch(j,landing);return summary(j);
  }
  async cancel(j){
    if(this.active!==j)throw Error('该任务当前没有运行。');
    if(this.control){this.control.abort();this.driver.stop();await this.work;}
    if(paused.has(j.status)){j.status='cancelled';j.message='已停止，已读网页已保存。';this.active=null;this.driver.release();await this.save(j);}
    return summary(j);
  }
  async export(j,format,signal){
    if(!['json','txt'].includes(format)||!j.pages.length)throw Error('需要已读网页并选择 TXT 或 JSON。');
    const pages=[];for(const item of [...j.pages]){signal?.throwIfAborted();pages.push(await this.page(j,item.id));}
    const file=path.join(ensureAllowedDirectory(this.exports),'网页采集-'+j.id.slice(0,8)+'-'+randomUUID().slice(0,8)+'.'+format);
    const body=format==='json'?JSON.stringify({input:j.input,exported:now(),pages},null,2):pages.map(p=>[p.title,p.url,p.captured,'',p.text].join('\r\n')).join('\r\n\r\n────────\r\n\r\n');
    signal?.throwIfAborted();
    await fs.writeFile(file,body,{flag:'wx',mode:0o600});return {path:file,pages:pages.length};
  }
  async execute(name,a,{signal}={}){
    if(name==='web_start')return this.start(a);
    const j=this.job(a.jobId);
    switch(name){
      case 'web_job':return {...summary(j),pages:j.pages,issues:j.issues,downloads:j.downloads,canResume:paused.has(j.status)||retryable.has(j.status)&&(j.queue.length>0||!j.searched&&j.mode==='search')};
      case 'web_page':return this.page(j,a.pageId);
      case 'web_original':{
        if(this.active||this.viewing||this.closing)throw Error('请在当前采集结束后查看原网页。');
        this.viewing=new AbortController();
        try{const p=await this.page(j,a.pageId);await this.driver.open(p.url,this.viewing.signal);this.driver.show(true);return {url:p.url};}
        finally{this.viewing=null;}
      }
      case 'web_cancel':return this.cancel(j);
      case 'web_resume':return this.resume(j);
      case 'web_show':if(this.active!==j||!paused.has(j.status))throw Error('当前没有等待人工处理的网页。');this.driver.show();return {shown:true};
      case 'web_export':return this.export(j,a.format,signal);
      case 'web_folder':{
        if(!['downloads','exports'].includes(a.folder))throw Error('请选择下载或导出目录。');
        const directory=ensureAllowedDirectory(a.folder==='downloads'?this.driver.downloadsDir:this.exports);
        await this.driver.openFolder(directory);return {path:directory};
      }
      case 'web_download':{
        const p=await this.page(j,a.pageId),asset=p.assets[a.asset];
        if(!Number.isInteger(a.asset)||a.asset<0||!asset)throw Error('请选择当前网页中实际发现的附件。');
        const receipt=await this.driver.download(webUrl(asset.url,this.driver.testOrigin));
        j.downloads.unshift({...receipt,pageId:p.id,url:asset.url,at:now()});await this.save(j);return receipt;
      }
    }
  }
  async close(){
    this.closing=true;
    this.viewing?.abort();
    if(this.active){this.control?.abort();this.driver.stop();await this.work;
      if(this.active&&paused.has(this.active.status)){this.active.status='interrupted';this.active.message='应用已关闭，可恢复任务。';await this.save(this.active);}}
    this.driver.close();await Promise.all(this.writes.values());
  }
}
