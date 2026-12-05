import {verifyOwnPublication} from './creator-self-check.mjs';
import {assertPlatformAvailable,checkPlatformTool,platformAccess} from './platform-pause.mjs';
import {recordMetric} from './metric-history.mjs';
import {ensure,id,commentKey} from './policy.mjs';
import {CreatorMedia} from './creator-media.mjs';
import {generateNote,normalizeCopy,analyzeNotes} from './creator-content.mjs';
import {validateCategory} from './reply-style.mjs';

const stamp=()=>new Date().toISOString();
const emptyMetrics=()=>({reads:null,likes:null,comments:null,favorites:null});
const frozen=new Set(['sending','unknown','submitted','published']);
export const creatorTools=[
  ['creator_self_check','发布一篇仅自己可见的验证笔记并回读本人主评论',{profileId:'string',confirm:'boolean'}],
  ['creator_sync','同步本人笔记及每篇的创作者统计',{profileId:'string'}],
  ['creator_generate','根据选题生成标题、正文、平台话题和本地配图',{profileId:'string',topic:'string',images:'string?',requestId:'string'}],
  ['creator_edit','保存当前账号的图文草稿',{profileId:'string',draftId:'string',title:'string',body:'string',tags:'string',images:'string?'}],
  ['creator_publish','通过创作者后台一次发布指定草稿',{profileId:'string',draftId:'string',confirm:'boolean'}],
  ['creator_reconcile','只读回查已提交的草稿',{profileId:'string',draftId:'string'}],
  ['creator_schedule','安排指定草稿的发布时间，空时间取消排期',{profileId:'string',draftId:'string',at:'string'}],
  ['creator_plan','排期一个选题，到点生成图文、发布并同步表现',{profileId:'string',topic:'string',at:'string',images:'string?',requestId:'string'}],
  ['creator_cancel_plan','取消尚未执行的选题排期',{profileId:'string',planId:'string'}],
  ['creator_settings','配置本账号的定时同步、自动回复和偏好类别',{profileId:'string',sync:'boolean',reply:'boolean',minutes:'number',replyCategory:'string?'}],
  ['creator_comments','读取本人指定笔记的评论与已回复状态',{profileId:'string',noteId:'string'}],
  ['creator_reply','为本人笔记的一条评论生成回复并核实发送结果',{profileId:'string',noteId:'string',commentId:'string',confirm:'boolean'}],
  ['creator_cycle','立即同步数据并按当前设置处理待回复评论',{profileId:'string'}]
];
export function newCreatorState(){return {accounts:{},drafts:[]};}
export function recoverCreator(data){
  data.creator??=newCreatorState();
  for(const d of data.creator.drafts){if(d.selfComment?.status==='sending')d.selfComment.status='unknown';if(d.status==='sending'){d.status='unknown';d.message='上次退出时已开始提交，请回查笔记管理。';}if(d.status==='preparing'){d.status='draft';d.scheduleAt=null;d.message='填表中断，尚未点击发布。';}}
  for(const a of Object.values(data.creator.accounts))for(const task of a.plans||[])if(task.status==='running')task.status='queued';
}
export class Creator {
  constructor(service,driver){this.s=service;this.store=service.store;this.driver=driver;this.media=new CreatorMedia(this.store);this.pending=new Set();}
  get data(){return this.store.data.creator;}
  get social(){return this.s.backgroundReplies;}
  profile(pid){const p=this.s.profile(pid);this.media.directory(p);return p;}
  async save(){await this.store.save();this.s.changed();}
  async bound(p){
    assertPlatformAvailable(this.store.data,p.platform);
    const owner=await this.driver.identity(p);
    ensure(!p.publicHandle||!owner.handle||p.publicHandle===owner.handle,'creator_account_changed','创作者账号与当前平台账号不一致，请切回原账号。');
    let a=this.data.accounts[p.id];
    // Early 0.3 previews could hash the line after an empty creator handle while
    // the home page was loading. A verified publication in this private manager
    // establishes continuity even when the provisional hash cannot be reused.
    if(a&&!a.identityVersion&&a.key!==owner.key&&a.name===owner.name){
      const submitted=this.data.drafts.filter(d=>d.profileId===p.id&&d.ownerKey===a.key&&d.noteId&&d.verifiedAt);
      if(submitted.length){
        const live=await this.driver.inventory(p,owner);
        if(live.complete&&submitted.every(d=>live.notes.some(n=>n.id===d.noteId&&n.title===d.title))){
          const previous=a.key;a.key=owner.key;
          for(const d of this.data.drafts)if(d.profileId===p.id&&d.ownerKey===previous)d.ownerKey=owner.key;
          a.identityVersion=2;await this.save();
        }
      }
    }
    ensure(!a||a.key===owner.key,'creator_account_changed','该浏览器已切换小红书账号。请切回原账号，或在工作台新建独立账号。');
    if(!a){a={...owner,notes:[],settings:{sync:false,reply:false,minutes:30}};this.data.accounts[p.id]=a;}
    a.identityVersion=2;a.name=owner.name;p.nickname=owner.name;return a;
  }
  draft(p,did){const d=this.data.drafts.find(x=>x.id===did&&x.profileId===p.id);ensure(d,'creator_draft','当前账号下没有这篇草稿。');return d;}
  note(a,nid){const n=a.notes.find(x=>x.id===nid&&x.listed!==false);ensure(n,'creator_note','该笔记不在本账号最新的笔记管理列表中。');return n;}
  editable(d){ensure(['draft','scheduled','failed'].includes(d.status),'creator_locked','此笔记正在发布或已提交，仅可回查。');}
  async imageList(p,value){
    let entries;try{entries=JSON.parse(value||'[]');}catch{}
    ensure(Array.isArray(entries)&&entries.length<=18,'creator_images','每篇支持 1 到 18 张图片。');
    const result=[];
    for(const item of entries){ensure(item&&typeof item.id==='string'&&!result.some(x=>x.id===item.id),'creator_image','图片重复或无效。');const f=await this.media.file(p,item.id);result.push({id:item.id,name:String(item.name||'配图').slice(0,120),type:f.type,size:f.size});}
    return result;
  }
  reconcile(d,inventory) {
    if(!d.attempt||!['unknown','submitted','sending'].includes(d.status))return;
    const added=inventory.notes.filter(n=>n.title===d.title&&!d.attempt.beforeIds.includes(n.id));
    if(added.length!==1)return;
    const n=added[0],raw=String(n.published||'').trim().replaceAll('/','-').replace(' ','T');
    const local=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(raw);
    const dated=local||/(Z|[+-]\d{2}:\d{2})$/.test(raw);
    const published=dated?Date.parse(local?raw+'+08:00':raw):NaN,sent=Date.parse(d.attempt.at);
    if(!Number.isFinite(published)||published<sent-120000||published>sent+15*60000)return;
    d.noteId=n.id;d.status='published';d.platformStatus=n.status||'在笔记管理中';d.verifiedAt=stamp();d.message='已在本账号的笔记管理中核实新笔记。';
  }
  merge(a,inv){
    const known=new Map(a.notes.map(n=>[n.id,n]));
    if(inv.complete)for(const n of a.notes)n.listed=false;
    for(const row of inv.notes){
      let n=known.get(row.id);if(!n){n={id:row.id,metrics:emptyMetrics(),history:[],inbox:[]};a.notes.push(n);}
      n.listed=true;if(row.title)n.title=row.title;if(row.published)n.published=row.published;if(row.status)n.status=row.status;
    }
    a.coverage={read:inv.notes.length,total:inv.total,complete:inv.complete,unidentified:inv.unidentified||0};
    for(const d of this.data.drafts.filter(x=>x.ownerKey===a.key&&x.profileId===a.profileId))this.reconcile(d,inv);
    for(const plan of a.plans||[]){
      const draft=this.data.drafts.find(d=>d.id===plan.draftId&&d.profileId===a.profileId);
      if(draft?.noteId){plan.status='published';plan.noteId=draft.noteId;plan.message=draft.message;}
    }
  }
  async sync(p,bound){
    const a=bound||await this.bound(p);a.profileId=p.id;
    const inv=await this.driver.inventory(p,a);this.merge(a,inv);
    // Rotate old readings first so a long account advances on every synchronization.
    const ordered=a.notes.filter(n=>inv.notes.some(x=>x.id===n.id)).sort((x,y)=>(x.checkedAt||'').localeCompare(y.checkedAt||''));
    for(const n of ordered.slice(0,30)){
      try{
        const measurement=await this.driver.detail(p,a,n);
        if(Object.values(measurement.metrics).some(Number.isFinite)){
          const prev=n.history?.at(-1);n.history??=[];
          if(!prev||JSON.stringify(prev.metrics)!==JSON.stringify(measurement.metrics)){n.history.push({at:measurement.measuredAt,metrics:measurement.metrics});n.history=n.history.slice(-60);}
          const metrics={...n.metrics,...Object.fromEntries(Object.entries(measurement.metrics).filter(([,v])=>Number.isFinite(v)))};
          Object.assign(n,measurement,{metrics});n.metricError='';
        }else n.metricError='平台暂未显示阅读或互动数据。';
      }catch(e){n.metricError=e.message;if(['creator_identity','creator_gate'].includes(e.code))throw e;}
      n.checkedAt=stamp();
    }
    for(const d of this.data.drafts.filter(x=>x.profileId===p.id&&x.noteId)){const n=a.notes.find(n=>n.id===d.noteId);if(n?.status)d.platformStatus=n.status;}
    a.syncedAt=stamp();a.analysis=analyzeNotes(a.notes.filter(n=>n.listed!==false));recordMetric(a,'reads',a.analysis.totals.reads,a.syncedAt,a.analysis.coverage.reads);await this.save();
    return {total:a.coverage.total,read:a.coverage.read,complete:a.coverage.complete,analysis:a.analysis,syncedAt:a.syncedAt};
  }
  async generate(p,args){
    ensure(/^[a-zA-Z0-9_-]{1,100}$/.test(args.requestId),'creator_request','草稿请求标识无效。');
    const a=await this.bound(p);const old=this.data.drafts.find(d=>d.profileId===p.id&&d.requestId===args.requestId);
    if(old){ensure(old.topic===args.topic&&old.ownerKey===a.key,'creator_request','相同请求已绑定其他选题。');return old;}
    const media=await this.imageList(p,args.images);
    const recent=a.notes.filter(n=>n.listed!==false&&Number.isFinite(n.metrics?.comments)).sort((x,y)=>y.metrics.comments-x.metrics.comments).slice(0,3).map(n=>({标题:n.title,评论:n.metrics.comments,阅读:n.metrics.reads}));
    const copy=await generateNote(this.s.ai,args.topic,recent);
    if(!media.length)media.push(await this.media.import(p,await this.driver.cover(copy),'选题封面.png'));
    const d={id:id(),profileId:p.id,ownerKey:a.key,requestId:args.requestId,topic:args.topic,...copy,media,generatedCover:!args.images||args.images==='[]',status:'draft',createdAt:stamp()};
    this.data.drafts.unshift(d);await this.save();return d;
  }
  async publish(p,d){
    assertPlatformAvailable(this.store.data,p,'write');
    const a=await this.bound(p);
    ensure(d.ownerKey===a.key,'creator_account_changed','草稿绑定的创作者账号已发生变化。');
    if(frozen.has(d.status))return d;
    this.editable(d);const before=await this.driver.inventory(p,a);
    ensure(before.complete,'creator_partial','笔记列表读取不完整，无法建立发布前的核对记录。');
    const files=[];for(const m of d.media)files.push((await this.media.file(p,m.id)).file);
    ensure(files.length,'creator_image','请先为笔记添加图片。');
    d.status='preparing';d.scheduleAt=null;d.message='正在上传图片并填写话题';await this.save();
    let submitStarted=false;
    try{
      assertPlatformAvailable(this.store.data,p,'write');
      await this.driver.prepare(p,a,d,files);
      assertPlatformAvailable(this.store.data,p,'write');
      await this.driver.verifyOwner?.(p,a);
      assertPlatformAvailable(this.store.data,p,'write');
      d.status='sending';d.attempt={at:stamp(),...(d.visibility==='private'?{visibility:'private'}:{}),beforeIds:before.notes.map(n=>n.id)};await this.save();
      assertPlatformAvailable(this.store.data,p,'write');
      submitStarted=true;
      const receipt=await this.driver.submit(p,a,d);
      d.status=receipt?.success?'submitted':'unknown';d.receipt=receipt||null;d.message=receipt?.success?'平台已接收，等待笔记管理回查。':(receipt?.rejection||receipt?.message==='发布失败'?'平台提示发布失败，正在回查本人笔记。':'已点击发布，平台结果待核实。');
    }catch(e){
      if(!submitStarted&&!platformAccess(this.store.data,p.platform).writeAllowed){d.status='draft';delete d.attempt;}
      else d.status=submitStarted?'unknown':'failed';
      d.message=e.message;
    }
    await this.save();
    if(submitStarted&&platformAccess(this.store.data,p.platform).readAllowed){try{await this.refreshPublication(p,a);}catch(e){d.reconcileError=e.message;await this.save();}}
    return d;
  }
  async refreshPublication(p,a){
    const inventory=await this.driver.inventory(p,a);
    a.profileId=p.id;this.merge(a,inventory);
    for(const d of this.data.drafts){
      if(d.profileId===p.id&&d.ownerKey===a.key&&d.status==='unknown'&&d.receipt?.message==='发布失败'&&inventory.complete)d.message='平台提示发布失败，已回查本人作品，暂未发现新笔记。';
    }
    a.analysis=analyzeNotes(a.notes.filter(n=>n.listed!==false));await this.save();
  }
  async publicComments(p,a,n,expand){
    const live=await this.social.browser.ownedComments(p,n.id,expand);
    ensure(live.accountId&&live.authorId===live.accountId,'creator_public_owner','未能从本人主页和笔记作者栏核实作者，已停止评论操作。');
    if(a.publicId)ensure(a.publicId===live.accountId,'creator_account_changed','小红书网页的登录账号已发生变化。');
    a.publicId=live.accountId;
    const seen=new Map((n.inbox||[]).map(c=>[c.id,c]));const roots=live.comments.filter(c=>c.native_id&&!c.thread_id&&!c.parent_id&&c.author_id&&c.author_id!==live.accountId&&c.replySelector);
    for(const c of roots){
      const replies=live.comments.filter(x=>x.author_id===live.accountId&&(x.parent_id===c.id||x.thread_id===c.id));
      const key=commentKey('xhs',live.url,c.id);
      const attempts=this.store.data.drafts.filter(x=>x.profileId===p.id&&(x.key===key||commentKey('xhs',x.url,x.commentId)===key));
      const d=attempts.find(x=>['confirmed','sending','unknown'].includes(x.status));
      // Only an observed direct reply by the verified owner can become a voice example.
      const authored=replies.find(x=>x.parent_id===c.id&&x.native_id&&x.text?.trim()&&x.text.trim().length<=70&&
        !attempts.some(attempt=>attempt.replyId===x.id||attempt.text===x.text.trim()));
      const prev=seen.get(c.id)||{};
      const unresolved=live.unreadThreads?.includes(c.id);
      const completed=['sending','unknown','confirmed','failed'].includes(prev.status)||prev.status==='skipped'&&prev.text===c.text?prev.status:null;
      const status=replies.length?'confirmed':d?.status||completed||(unresolved?'unread_replies':'pending');
      seen.set(c.id,{...prev,id:c.id,author:c.author,text:c.text,status,authorReply:authored?.text.trim()||null,replyId:d?.replyId||prev.replyId});
    }
    n.inbox=[...seen.values()];n.commentsReadAt=stamp();n.loadedComments=live.comments.length;await this.save();return live;
  }
  async reply(p,a,n,cid,live){
    assertPlatformAvailable(this.store.data,p,'write');
    live=live||await this.publicComments(p,a,n,true);
    const c=n.inbox.find(x=>x.id===cid);ensure(c,'creator_comment','这条评论不在本人笔记的可回复清单中。');
    if(c.status!=='pending')return c;
    const target=live.comments.find(x=>x.id===cid&&!x.parent_id&&!x.thread_id);
    ensure(target&&target.author_id!==a.publicId,'creator_comment','未重新定位到该条读者评论。');
    const recent=n.inbox.filter(x=>x.id!==cid&&x.status==='confirmed'&&x.replyText).slice(-4).map(x=>x.replyText);
    const draftText=await this.social.aiDraft(p,{commentId:cid,scene:'own',post:n.title,category:a.settings.replyCategory||'auto',recent,
      instruction:'从笔记作者的角度回应。仅在对方明确咨询时使用已有的产品事实。'});
    if(draftText.status==='skipped'){c.status='skipped';c.message=draftText.message;await this.save();return c;}
    const ready=await this.social.execute('reply_prepare',{profileId:p.id,commentId:cid,text:draftText.text,styleId:draftText.styleId||p.replyStyleId||'natural'});
    ensure(ready.accountId===a.publicId&&commentKey('xhs',live.url,cid)===ready.key,'creator_public_owner','发送前账号或笔记发生变化。');
    ensure(!draftText.targetFingerprint||ready.targetFingerprint===draftText.targetFingerprint,'draft_stale','生成期间目标评论发生变化，请刷新评论。');
    ready.creatorNoteId=n.id;
    if(draftText.ruleVersion){ready.ruleVersion=draftText.ruleVersion;ready.ruleId=draftText.ruleId;ready.ruleKeyword=draftText.keyword;}
    if(draftText.styleSnapshot?.id===ready.styleId)ready.styleSnapshot=structuredClone(draftText.styleSnapshot);
    c.replyCategory=draftText.category;c.replySampleCount=draftText.sampleCount;c.replyModel=draftText.model;
    const result=await this.social.send(p,ready,true);c.status=result.status==='failed'||result.status==='stale'?'failed':result.status;c.message=result.error||'';c.replyText=ready.text;c.draftId=ready.id;c.replyId=result.replyId;await this.save();return c;
  }
  async cycle(p){
    const a=await this.bound(p);const result=await this.sync(p,a);let responses=0;
    if(a.settings.reply&&platformAccess(this.store.data,p.platform).writeAllowed){
      const notes=a.notes.filter(n=>n.listed!==false&&(n.metrics.comments===null||n.metrics.comments>0)).sort((x,y)=>(x.commentsReadAt||'').localeCompare(y.commentsReadAt||''));
      for(const n of notes.slice(0,3)){
        const live=await this.publicComments(p,a,n,true);
        const c=n.inbox.find(x=>x.status==='pending'&&live.comments.some(v=>v.id===x.id));
        if(c){const result=await this.reply(p,a,n,c.id,live);if(result.status!=='skipped'){responses++;break;}}
      }
    }
    return {...result,responses};
  }
  async execute(name,args){
    checkPlatformTool(this.store.data,name,args);
    const p=this.profile(args.profileId);
    if(name==='creator_self_check'){ensure(args.confirm,'confirmation_required','请确认验证当前账号。');return verifyOwnPublication(this,p);}
    if(name==='creator_sync')return this.sync(p);
    if(name==='creator_generate')return this.generate(p,args);
    if(name==='creator_cycle')return this.cycle(p);
    if(name==='creator_plan'){
      const a=await this.bound(p);const at=Date.parse(args.at);
      ensure(Number.isFinite(at)&&at>Date.now()&&args.topic.trim()&&args.topic.length<=1200&&/^[a-zA-Z0-9_-]{1,80}$/.test(args.requestId),'creator_schedule','请填写选题并选择未来的发布时间。');
      a.plans??=[];const previous=a.plans.find(t=>t.id===args.requestId);
      if(previous){ensure(previous.topic===args.topic&&Date.parse(previous.at)===at,'creator_request','选题排期请求已绑定其他内容。');return previous;}
      const task={id:args.requestId,topic:args.topic,images:await this.imageList(p,args.images),at:new Date(at).toISOString(),status:'queued'};
      a.plans.unshift(task);await this.save();return task;
    }
    if(name==='creator_cancel_plan'){
      const task=this.data.accounts[p.id]?.plans?.find(t=>t.id===args.planId);
      ensure(task?.status==='queued','creator_schedule','只能取消等待执行的选题。');task.status='cancelled';await this.save();return task;
    }
    if(name==='creator_settings'){
      if(!args.sync&&!args.reply&&!platformAccess(this.store.data,p.platform).writeAllowed){
        const account=this.data.accounts[p.id];if(account?.settings){account.settings.sync=false;account.settings.reply=false;await this.save();}
        return account?.settings||{sync:false,reply:false};
      }
      const a=await this.bound(p);ensure(Number.isInteger(args.minutes)&&args.minutes>=5&&args.minutes<=1440&&(!args.reply||args.sync),'creator_settings','同步间隔为 5 到 1440 分钟，启用回复时须同时同步。');
      const replyCategory=validateCategory(args.replyCategory??a.settings.replyCategory??'auto',true);
      a.settings={sync:args.sync,reply:args.reply,minutes:args.minutes,replyCategory};a.nextRun=Date.now()+args.minutes*60000;a.cycleError='';await this.save();return a.settings;
    }
    if(name==='creator_comments'||name==='creator_reply'){
      const a=await this.bound(p);a.profileId=p.id;const inv=await this.driver.inventory(p,a);this.merge(a,inv);
      ensure(inv.notes.some(n=>n.id===args.noteId),'creator_note','平台当前笔记管理未列出该笔记。');const n=this.note(a,args.noteId);
      if(name==='creator_comments'){await this.publicComments(p,a,n,true);return {loaded:n.loadedComments,items:n.inbox};}
      ensure(args.confirm,'confirmation_required','请确认回复此评论。');return this.reply(p,a,n,args.commentId);
    }
    const d=this.draft(p,args.draftId);
    ensure(d.purpose!=='self-check','creator_locked','请通过本人发布验证继续。');
    if(name==='creator_reconcile'){await this.sync(p);return d;}
    if(name==='creator_publish'){ensure(args.confirm,'confirmation_required','请确认发布这一篇笔记。');return this.publish(p,d);}
    this.editable(d);
    if(name==='creator_schedule'){
      const due=Date.parse(args.at);ensure(!args.at||Number.isFinite(due)&&due>Date.now(),'creator_schedule','请选择未来的发布时间。');
      d.status=args.at?'scheduled':'draft';d.scheduleAt=args.at?new Date(due).toISOString():null;
    }else if(name==='creator_edit'){
      const copy=normalizeCopy(args);const media=args.images!==undefined?await this.imageList(p,args.images):d.media;
      ensure(media.length,'creator_image','请至少保留一张配图。');
      if(d.generatedCover&&media.length===1&&media[0].id===d.media[0].id&&(copy.title!==d.title||copy.tags[0]!==d.tags[0]))media[0]=await this.media.import(p,await this.driver.cover({...copy,lines:d.lines}),'选题封面.png');
      else if(args.images!==undefined&&media[0].id!==d.media[0].id)d.generatedCover=false;
      Object.assign(d,copy,{media,message:''});
      if(d.status!=='scheduled'){d.status='draft';d.scheduleAt=null;}
    }
    await this.save();return d;
  }
  start(){
    if(this.timer)return;
    this.timer=setInterval(()=>this.tick().catch(()=>{}),15000);this.timer.unref?.();
  }
  async runPlan(p,task){
    if(task.status!=='queued')return;
    task.status='running';await this.save();
    try{
      const d=await this.generate(p,{topic:task.topic,images:JSON.stringify(task.images),requestId:'plan-'+task.id});
      task.draftId=d.id;await this.save();
      const posted=await this.publish(p,d);
      if(posted.status==='unknown'||posted.status==='submitted')await this.refreshPublication(p,await this.bound(p));
      task.status=posted.status;task.message=posted.message;task.noteId=posted.noteId;
    }catch(e){task.status='failed';task.message=e.message;}
    await this.save();
  }
  async tick(){
    for(const [pid,a] of Object.entries(this.data.accounts)){
      const profile=this.s.store.data.profiles.find(p=>p.id===pid);
      if(!profile||profile.archived||profile.platform!=='xhs')continue;
      const access=platformAccess(this.store.data,profile.platform);
      if(!access.readAllowed)continue;
      if(this.pending.has(pid))continue;
      const d=access.writeAllowed&&this.data.drafts.find(x=>x.profileId===pid&&x.status==='scheduled'&&Date.parse(x.scheduleAt)<=Date.now());
      const plan=access.writeAllowed&&(a.plans||[]).filter(x=>x.status==='queued'&&Date.parse(x.at)<=Date.now()).sort((x,y)=>x.at.localeCompare(y.at))[0];
      const sync=a.settings.sync&&Date.now()>=(a.nextRun||0);
      if(!d&&!plan&&!sync)continue;
      this.pending.add(pid);
      try{
        if(d)await this.s.queue.run(pid,'creator_publish',()=>d.status==='scheduled'&&Date.parse(d.scheduleAt)<=Date.now()?this.publish(this.profile(pid),d):null);
        else if(plan)await this.s.queue.run(pid,'creator_plan',()=>this.runPlan(this.profile(pid),plan));
        if(sync&&a.settings.sync){await this.s.queue.run(pid,'creator_cycle',()=>a.settings.sync?this.cycle(this.profile(pid)):null);a.cycleError='';}
      }catch(e){a.cycleError=e.message;if(d&&d.status==='scheduled'){d.status='failed';d.scheduleAt=null;d.message=e.message;}}
      finally{if(sync)a.nextRun=Date.now()+a.settings.minutes*60000;await this.save();this.pending.delete(pid);}
    }
  }
  async stop(){clearInterval(this.timer);this.timer=null;this.driver?.close();}
}

