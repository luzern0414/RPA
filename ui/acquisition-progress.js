(() => {
  const segmenter = new Intl.Segmenter('zh-CN', {granularity:'grapheme'});
  function textPreview(value, limit, ellipsis = false) {
    const characters = [];
    for (const {segment} of segmenter.segment(String(value || '').trim())) {
      if (characters.length === limit) {
        if (ellipsis) characters[limit - 1] = '…';
        break;
      }
      characters.push(segment);
    }
    return characters.join('');
  }
  window.dealerPostPreview = value => textPreview(value, 20);
  window.dealerCommentPreview = (value, limit = 60) => textPreview(value, limit, true);

  window.useAcquisitionProgress = (data, call) => {
    // Persist just an opaque selection across renderer reloads. Job data remains in the signed-in store.
    const storageKey='dealer.activeAcquisition';
    const saved=sessionStorage.getItem(storageKey);
    const focus = Vue.ref(saved?{id:saved,requestId:saved}:null);
    const jobs = Vue.computed(() => data.value.jobs || []);
    const active = Vue.computed(() => jobs.value.find(j => j.progress && j.status === 'running'));
    Vue.watch(active, job => {
      if (job && (!focus.value?.pending || focus.value.requestId === job.requestId)) {
        focus.value = {id:job.id,requestId:job.requestId};
        sessionStorage.setItem(storageKey,job.requestId||job.id);
      }
    }, {immediate:true});
    const current = Vue.computed(() => {
      const selected = focus.value;
      if (!selected) return active.value;
      let job=jobs.value.find(j => j.id === selected.id || selected.requestId && j.requestId === selected.requestId) || selected.fallback;
      // Older batches stored a 192-character preview in the activity row.
      // Restore it from the saved post only when the title confirms the prefix.
      const legacy=job?.progress?.activity?.filter(row=>row.postId&&row.subject?.length===192&&row.subject.endsWith('…'));
      if(legacy?.length){
        const ids=new Set(legacy.map(row=>row.postId));
        const titles=new Map((data.value.posts||[]).filter(post=>ids.has(post.id)).map(post=>[post.id,post.title?.replace(/\s+/gu,' ').trim()]));
        const activity=job.progress.activity.map(row=>{
          const title=titles.get(row.postId);
          return title?.length>=192&&row.subject===title.slice(0,191)+'…'?{...row,subject:title}:row;
        });
        job={...job,progress:{...job.progress,activity}};
      }
      if(job?.progress&&job.progress.commentsAdded==null&&!activeJob(job)){
        const record=data.value.history?.find(r=>r.id===(job.recordId||job.id));
        if(record)return {...job,progress:{...job.progress,postsAdded:record.newPostIds?.length,commentsAdded:record.addedComments}};
      }
      return job;
    });
    async function execute(kind, tool, args) {
      const requestId = crypto.randomUUID(), startedAt = new Date().toISOString();
      const identifyIntent=kind==='comments'||!!args.collect;
      const fallback = {kind,requestId,startedAt,campaignId:args.campaignId,status:'queued',progress:{phase:'preparing',...(kind==='search'?{keywords:[]}:{}),collectRequested:identifyIntent,identifyIntent,customerTarget:args.customerTarget,targetCustomers:0}};
      sessionStorage.setItem(storageKey,requestId);
      focus.value = {requestId,pending:true,fallback};
      try {
        const result = await call(tool,{...args,requestId,identifyIntent});
        if (focus.value?.requestId === requestId) focus.value = {requestId,fallback:{...fallback,status:result.status || 'completed',message:result.message,platforms:result.platforms,finishedAt:new Date().toISOString(),
          progress:{...fallback.progress,targetCustomers:result.targetCustomers??0,customerTargetReached:result.customerTargetReached}}};
        return result;
      } catch (error) {
        if (focus.value?.requestId === requestId) focus.value = {requestId,fallback:{...fallback,status:error.task?.businessStatus||'failed',error:error.message,finishedAt:new Date().toISOString()}};
        throw error;
      }
    }
    return {current,execute,dismiss:() => {focus.value=null;sessionStorage.removeItem(storageKey);}};
  };

  // These two entry points read the currently opened page in one RPA call.
  // Until the platform returns, only elapsed time is known.
  window.usePageCommentProgress = () => {
    const current=Vue.ref(null);
    async function read(work){
      const entry={kind:'comments',startedAt:new Date().toISOString(),status:'running',progress:{phase:'visibleComments'}};
      current.value=entry;
      try{
        const result=await work();
        const count=result.loaded??result.comments?.length;
        if(!result.gate&&Number.isInteger(count))entry.progress.commentsRead=count;
        Object.assign(entry,{status:result.gate?'blocked':'completed',message:result.gate?'请在平台处理登录或验证':Number.isFinite(count)?'已读取 '+count+' 条评论':''});
        if(accountIssues.has(result.gate))entry.progress.accountIssue=result.gate;
        return result;
      }catch(error){
        Object.assign(entry,{status:'failed',error:error.message});throw error;
      }finally{
        entry.finishedAt=new Date().toISOString();
        if(Vue.toRaw(current.value)===entry)current.value={...entry};
      }
    }
    return {current,read,dismiss:()=>{current.value=null;}};
  };

  const stageNames={verify:'获取账号状态',search:'读取帖子',comments:'读取评论',intent:'识别意向'};
  const stateNames={waiting:'等待',working:'进行中',caughtUp:'已识别当前评论',done:'完成',inactive:'本轮未执行',skipped:'跳过',issue:'需处理',stopped:'已停止'};
  const accountIssues=new Set(['login_required','verification_required','account_restricted','platform_notice_review','profile_changed']);
  const readingPhases=['comments','pageFallback','visibleComments'];
  const hasIssue=status=>['failed','blocked','partial'].includes(status);
  const activeJob=job=>['queued','running'].includes(job.status);
  const stopped=job=>['cancelled','interrupted'].includes(job.status);
  function progressStages(job){
    const p=job.progress||{},rows=job.platforms||[],search=job.kind==='search',active=activeJob(job);
    const pending=active?'waiting':stopped(job)?'stopped':'skipped';
    const states={verify:p.accountIssue?'issue':'inactive',search:'inactive',comments:'inactive',intent:'inactive'};
    if(search){
      const ready=rows.filter(r=>r.session==='ready');
      const checking=active&&rows.some(r=>r.session==='checking');
      states.verify=checking?'working':ready.length?'done':rows.some(r=>r.status==='skipped')?'issue':pending;
      const searching=active&&ready.some(r=>r.searchStarted&&!r.searchFinished&&!r.searchIssue&&r.status==='running');
      const finished=ready.length&&ready.every(r=>r.searchFinished||['empty','completed'].includes(r.status));
      const issue=ready.some(r=>r.searchIssue||hasIssue(r.status)&&!r.searchFinished&&!r.commentsStarted&&!r.reading);
      states.search=searching?'working':issue?'issue':checking?'waiting':finished?'done':pending;
    }else if(job.kind==='comments'&&p.phase!=='visibleComments'){
      const platforms=p.commentPlatforms||(p.platform?[p.platform]:[]);
      const verified=platforms.length>0&&platforms.every(platform=>p.verifiedCommentPlatforms?.includes(platform));
      if(!p.accountIssue&&platforms.length)states.verify=verified?'done':active?'working':'inactive';
      states.search=active&&['current','opening'].includes(p.phase)?'working':
        p.accountIssue?'skipped':readingPhases.includes(p.phase)||p.postsFound>0||p.phase==='intent'?'done':hasIssue(job.status)?'issue':pending;
    }
    if(job.kind==='comments'||search&&p.collectRequested){
      const reading=p.commentsRunning>0||rows.some(r=>r.reading)||!search&&readingPhases.includes(p.phase);
      const planned=p.postsTotal>0||rows.some(r=>r.commentsPlanned>0);
      const finished=search?planned&&p.postsDone===p.postsTotal&&(!active||states.search==='done'):
        ['completed','limited','empty'].includes(job.status)||p.phase==='intent'&&p.postsDone===p.postsTotal&&planned;
      states.comments=active&&reading?'working':!search&&p.accountIssue&&!p.commentsRead?'skipped':
        p.commentsIssue||rows.some(r=>hasIssue(r.commentIssue))||!search&&hasIssue(job.status)&&reading?'issue':finished?'done':pending;
    }
    if(p.intentMode||p.identifyIntent||job.kind==='analysis'){
      const handled=(p.intentChecked||0)+(p.intentSkipped||0);
      states.intent=active&&(p.intentActive||p.phase==='intent')?'working':
        p.intentIssue||!active&&p.commentsRead>handled?'issue':
        p.commentsRead>0&&handled>=p.commentsRead?active&&states.comments!=='done'?'caughtUp':'done':pending;
    }
    return Object.entries(states).map(([key,state])=>({key,name:stageNames[key],state,status:stateNames[state]}));
  }
  const phaseText={preparing:'正在准备',verify:'正在核对平台登录',current:'正在读取当前作品',search:'正在搜索帖子',opening:'正在打开帖子',comments:'正在获取评论',visibleComments:'正在读取页面评论',pageFallback:'正在从网页补读评论',intent:'正在识别意向客户',targetWaiting:'等待下一轮搜索'};
  function jobStatus(job){
    const p=job.progress||{};
    if(activeJob(job))return p.stopping?'正在停止，等待当前读取结束':job.status==='queued'?'等待开始':job.platforms?.some(r=>r.session==='checking')&&!job.platforms.some(r=>r.reading||r.searchStarted&&!r.searchFinished&&r.status==='running')?'正在核对平台登录':phaseText[p.phase]||'正在获取';
    if(p.timedOut)return '已到本轮时限';
    if(job.status==='completed'&&p.customerTargetReached)return '客户目标已达成';
    if(job.status==='empty')return job.kind==='comments'?'获取完成，原帖暂无评论':job.platforms?.some(r=>r.unmatchedPosts)?'搜索完成，未找到相关帖子':'搜索完成，未找到帖子';
    return {completed:p.intentIssue?'采集完成，意向待复核':'获取完成',limited:'已达到读取上限',partial:'部分完成',skipped:'本次搜索已跳过',failed:'获取失败',blocked:'获取被阻止',cancelled:'获取已停止',interrupted:'上次获取中断'}[job.status]||'获取结束';
  }
  const duration=ms=>{const seconds=Math.max(0,Math.floor(ms/1000));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
  function liveRow(job){
    const p=job.progress||{},r=job.platforms?.find(r=>r.status==='running'),label=jobStatus(job);
    const start=Date.parse(job.startedAt),end=Date.parse(job.finishedAt);
    const subject=activeJob(job)?p.postTitle||r?.query||label:hasIssue(job.status)?job.error||job.message||label:label;
    const step={form_loading:'等待首页加载',video_tab:'读取视频分栏',verify_cover:'核实原帖地址',ordering:'应用最新发布排序'}[r?.searchStep]||label;
    return {key:'current',type:'current',subject,platform:p.platform||r?.platform,detail:subject===label||!activeJob(job)?'':step,
      timers:Number.isFinite(start)&&(activeJob(job)||Number.isFinite(end))?[{seq:0,label,start,...(!activeJob(job)?{end}:{})}]:[]};
  }
  function shortDetail(e){
    const d=e.detail||'';
    switch(e.type){
      case 'ready': return '已登录';
      case 'verify': return d==='未登录'?d:'核对中';
      case 'query': return d.includes('首页加载')?'等待首页加载':'打开搜索入口';
      case 'submit': return '等待搜索结果';
      case 'candidates':return d.replace(/^已核实/,'');
      case 'result': return d.replace(/^作者主页 · /,'').split(' · 本词收录')[0];
      case 'post': return d.split(' · ')[0];
      case 'open':return '核对原帖';
      case 'opened':return '已核实原帖';
      case 'source':return e.method?e.method==='网页补读'?'网页补读':'读取评论':d.includes('视频')?'读取视频分栏':d.includes('作者主页')?'读取作者主页':d;
      case 'intent':return e.brief||'识别意向中';
      case 'read':return e.brief||d.split(' · ').slice(0,2).join(' · ');
      default:return d;
    }
  }
  // The archive retains every event. The live view keeps one current entry for each work or query.
  function displayRows(job){
    const events=job.progress?.activity||[];
    if(!events.length)return [liveRow(job)];
    const running=activeJob(job);
    const groups=new Map(),accounts=new Map(),pair=e=>JSON.stringify([e.platform,e.subject]);
    const queries=new Set(events.filter(e=>['query','submit','candidates','result'].includes(e.type)).map(pair));
    const hasWork=events.some(e=>!['task','queue'].includes(e.type));
    for(const e of events){
      if(hasWork&&['task','queue'].includes(e.type))continue;
      let key='event:'+e.seq;
      if(e.postId)key='post:'+e.postId;
      else if(['verify','ready'].includes(e.type)){key='account:'+pair(e);accounts.set(e.platform,key);}
      else if(e.type==='skip')key=accounts.get(e.platform)||key;
      else if(queries.has(pair(e))&&['query','submit','candidates','result','source','issue'].includes(e.type))key='query:'+pair(e);
      else if(['task','queue'].includes(e.type))key='task';
      const row=groups.get(key)||{...e,key,timers:[]};groups.set(key,row);
      const hasTimer=Number.isFinite(e.timer?.start);
      const isCurrent=running&&hasTimer&&e.timer.end==null;
      if(hasTimer&&(e.timer.end!=null||isCurrent))row.timers.push({...e.timer,seq:e.seq});
      if(isCurrent)row.activeSeq=e.seq;
      if(e.type==='finish'){
        row.subject=jobStatus(job);
        row.detail=hasIssue(job.status)&&!events.some(x=>x.type==='issue'||x.type==='skip')?job.error||job.message||'':'';
        continue;
      }
      if(e.type==='task'||e.type==='queue'){row.subject=e.type==='task'&&e.detail&&e.detail!=='本次任务已开始'?e.detail:row.subject;row.detail='准备中';continue;}
      if(e.type==='skip'||e.type==='issue'){
        row.issueDetail=e.detail||'';
        row.showIssue=true;
      }else if(row.issueDetail!==undefined){
        if(!isCurrent)continue;
        row.showIssue=false;
      }
      row.type=e.postId?'post':e.type;
      row.detail=shortDetail(e);
      row.full=e.detail||row.detail;
    }
    // Keep work IDs in their original order except for the operations whose
    // clocks are running. The following viewport ends at the current work.
    const idle=[],current=[];
    for(const row of groups.values()){
      if(row.activeSeq!=null)current.push(row);else idle.push(row);
    }
    return idle.concat(current.sort((a,b)=>a.activeSeq-b.activeSeq));
  }
  const RowClocks={
    props:['timers'],
    setup(props){
      const now=Vue.inject('activityNow');
      const shown=Vue.computed(()=>{
        const timed=props.timers||[],active=timed.filter(t=>t.end==null);
        return active.length?active:timed.slice().sort((a,b)=>b.end-a.end||b.seq-a.seq).slice(0,1);
      });
      return {shown,format:t=>duration((t.end??now.value)-t.start),
        history:Vue.computed(()=>(props.timers||[]).map(t=>t.label+' '+(t.end==null?'进行中':duration(t.end-t.start))).join('\n'))};
    },
    template:`<span class="ap-row-clocks" :title="history"><span v-for="t in shown" :key="t.seq" class="ap-row-clock" :data-active="t.end==null" :data-operation="t.label" :aria-label="t.label+'，'+(t.end==null?'进行中':'用时')+' '+format(t)">
      <span v-if="shown.length>1" class="ap-clock-label">{{t.label}}</span><i v-if="t.end==null" class="ap-row-spinner" aria-hidden="true"></i><span>{{format(t)}}</span></span></span>`
  };
  const ActivityRow = {
    components:{RowClocks},
    props:['row','timers'],
    template:`<li :data-seq="row.seq" :data-key="row.key" :data-type="row.type" :data-issue="row.showIssue||undefined" :data-source="row.platform">
      <span class="ap-feed-step"><platform-badge v-if="row.platform==='xhs'||row.platform==='douyin'" :platform="row.platform" :icon-only="true"/><template v-else>本轮</template></span>
      <div class="ap-feed-content"><span class="ap-feed-subject">{{row.subject}}</span><span v-if="row.showIssue?row.issueDetail:row.full||row.detail" class="ap-feed-data" :class="{'ap-quality':row.type==='candidates'}">{{row.showIssue?row.issueDetail:row.full||row.detail}}</span></div>
      <row-clocks :timers="timers"/>
    </li>`
  };
  const ActivityFeed = {
    components:{ActivityRow},
    props:['job','expanded'],emits:['toggle','height-change'],
    setup(props,{emit}){
      const viewport=Vue.ref(null), listArea=Vue.ref(null), measureList=Vue.ref(null);
      const frozen=Vue.shallowRef(null), anchor=Vue.ref(null);
      const measured=Vue.shallowRef({capacity:0, heights:new Map()});
      const latest=Vue.computed(()=>displayRows(props.job));
      const total=Vue.computed(()=>props.job.progress?.activityTotal || 0);
      const rows=Vue.computed(()=>frozen.value?.rows || latest.value);
      const clocks=Vue.computed(()=>new Map(latest.value.map(row=>[row.key,row.timers])));
      const newestEnd=(timers=[])=>timers.reduce((last,t)=>
        t.end!=null&&(!last||t.end>last.end||t.end===last.end&&t.seq>last.seq)?t:last,null);
      const rowClocks=row=>{
        const current=clocks.value.get(row.key);
        const ended=frozen.value?.ended.get(row.key);
        if(current?.some(t=>t.end==null||t.seq===ended?.seq)||!ended)return current||[];
        return [ended];
      };
      const unread=Vue.computed(()=>frozen.value ? Math.max(0,total.value-frozen.value.cursor) : 0);
      const pages=Vue.computed(()=>{
        const {capacity,heights}=measured.value;
        const entries=rows.value;
        if(!capacity||!entries.length||entries.some(row=>!heights.has(row.key)))return [];
        const groups=[];
        let end=entries.length, height=0;
        // Start with the newest entry so the last page always shows the latest work.
        for(let i=end-1;i>=0;i--){
          const rowHeight=heights.get(entries[i].key);
          if(height&&height+rowHeight>capacity){
            groups.push({start:i+1,end,height});
            end=i+1;height=0;
          }
          height+=rowHeight;
        }
        groups.push({start:0,end,height});
        return groups.reverse();
      });
      const pageIndex=Vue.computed(()=>{
        if(!anchor.value)return Math.max(0,pages.value.length-1);
        const index=rows.value.findIndex(row=>row.key===anchor.value);
        return Math.max(0,pages.value.findIndex(({start,end})=>start<=index&&index<end));
      });
      const currentPage=Vue.computed(()=>pages.value[pageIndex.value]);
      const visibleRows=Vue.computed(()=>currentPage.value?rows.value.slice(currentPage.value.start,currentPage.value.end):[]);
      const extraHeight=Vue.computed(()=>Math.max(0,Math.ceil((currentPage.value?.height||0)-measured.value.capacity)));
      Vue.watch(extraHeight,height=>emit('height-change',height),{immediate:true});
      function resume(){anchor.value=null;frozen.value=null;}
      function pause(){
        if(!frozen.value&&latest.value.length){
          const rows=latest.value.slice();
          frozen.value={rows,cursor:total.value,ended:Vue.shallowReactive(new Map(
            rows.map(row=>[row.key,newestEnd(row.timers)])
          ))};
        }
      }
      function go(index){
        if(index<0||index>=pages.value.length||index===pageIndex.value)return false;
        if(index===pages.value.length-1)resume();
        else{
          const key=rows.value[pages.value[index].start].key;
          pause();anchor.value=key;
        }
        return true;
      }
      function move(delta){return go(pageIndex.value+delta);}
      function navigateKey(e){
        if(e.target!==viewport.value)return;
        const delta={ArrowUp:-1,PageUp:-1,ArrowDown:1,PageDown:1}[e.key];
        if(delta?move(delta):e.key==='Home'?go(0):e.key==='End'?go(pages.value.length-1):false)e.preventDefault();
      }
      let lastWheel=0;
      function wheel(e){
        if(e.ctrlKey||!e.deltaY||Math.abs(e.deltaX)>Math.abs(e.deltaY))return;
        const delta=Math.sign(e.deltaY), target=pageIndex.value+delta;
        if(target<0||target>=pages.value.length)return;
        e.preventDefault();
        if(performance.now()-lastWheel>220&&move(delta))lastWheel=performance.now();
      }
      function measurePages(){
        if(!props.expanded||!listArea.value||!measureList.value)return;
        const panel=listArea.value.closest('.acquisition-progress');
        const extra=parseFloat(getComputedStyle(panel).getPropertyValue('--ap-feed-extra'))||0;
        const capacity=Math.floor(listArea.value.getBoundingClientRect().height-extra);
        if(capacity<=0)return;
        const heights=new Map([...measureList.value.children].map(el=>[
          el.dataset.key,Math.ceil(el.getBoundingClientRect().height)
        ]));
        const previous=measured.value;
        if(capacity!==previous.capacity||heights.size!==previous.heights.size||
            [...heights].some(([key,height])=>previous.heights.get(key)!==height)){
          measured.value={capacity,heights};
        }
      }
      let resize;
      Vue.onMounted(()=>{
        resize=new ResizeObserver(measurePages);
        resize.observe(listArea.value);resize.observe(measureList.value);
        measurePages();
      });
      Vue.onBeforeUnmount(()=>resize?.disconnect());
      Vue.watch(clocks,current=>{
        if(!frozen.value)return;
        for(const [key,ended] of frozen.value.ended){
          const newest=newestEnd(current.get(key));
          if(newest&&(!ended||newest.end>ended.end||newest.end===ended.end&&newest.seq>ended.seq)){
            frozen.value.ended.set(key,newest);
          }
        }
      },{flush:'sync'});
      Vue.watch([rows,clocks,()=>props.expanded],measurePages,{flush:'post'});
      return {viewport,listArea,measureList,rows,visibleRows,pages,pageIndex,unread,frozen,resume,move,navigateKey,wheel,rowClocks};
    },
    template:`<section class="ap-activity" aria-label="实时动态">
      <div class="ap-feed-heading"><strong>实时动态</strong><div class="ap-feed-tools">
        <template v-if="expanded&&pages.length>1">
          <button class="workspace-link ap-feed-arrow ap-feed-older" type="button" title="上一页动态" aria-label="上一页动态" :disabled="pageIndex===0" @click="move(-1)"><ui-icon name="chevron"/></button>
          <button class="workspace-link ap-feed-arrow" type="button" title="下一页动态" aria-label="下一页动态" :disabled="pageIndex===pages.length-1" @click="move(1)"><ui-icon name="chevron"/></button>
        </template>
        <button v-if="expanded&&(pages.length>1||frozen)" class="workspace-link" type="button" :disabled="!frozen" :title="unread?'回到最新，另有 '+unread+' 条动态':'回到最新'" @click="resume">回到最新</button>
      </div></div>
      <div v-show="expanded" ref="viewport" class="ap-feed dealer-surface-in" role="region" aria-label="执行明细列表" tabindex="0" @keydown="navigateKey" @wheel="wheel">
        <div ref="listArea" class="ap-feed-window">
          <ol ref="measureList" class="ap-feed-measure" aria-hidden="true" inert><activity-row v-for="row in rows" :key="row.key" :row="row" :timers="rowClocks(row)"/></ol>
          <transition-group tag="ol" name="dealer-feed" class="ap-feed-display" :data-page="pageIndex+1" :data-pages="pages.length"><activity-row v-for="row in visibleRows" :key="row.key" :row="row" :timers="rowClocks(row)"/></transition-group>
        </div>
        <div class="ap-feed-actions"><slot/></div>
      </div></section>`
  };

  const keywordStates = {pending:'待搜索',searching:'搜索中',reading:'读取评论',identifying:'识别意向',
    completed:'已完成',empty:'无结果',unmatched:'无相关帖',partial:'部分完成',limited:'已达上限',
    failed:'搜索失败',blocked:'已暂停',skipped:'已跳过',cancelled:'已停止',interrupted:'已中断'};
  function keywordState(row,job){
    if(activeJob(job)){
      if(row.status==='searching')return row.status;
      if(row.reading)return 'reading';
      if(row.identifying)return 'identifying';
    }else if(['searching','pending'].includes(row.status)){
      if(stopped(job))return job.status;
      return row.status==='searching'&&job.status==='failed'?'failed':'skipped';
    }
    if(row.status==='completed'&&row.incomplete)return 'partial';
    if(row.status==='completed'&&row.limited)return 'limited';
    return row.status;
  }
  const KeywordFeed = {
    props:['job'],
    setup(props){
      const live=Vue.computed(()=>props.job.progress);
      const rows=Vue.computed(()=>live.value.keywords.map(row=>{
        const state=keywordState(row,props.job);
        return {...row,state,label:keywordStates[state]||keywordStates.pending};
      }));
      const currentPosts=Vue.computed(()=>{
        if(!activeJob(props.job))return [];
        const active=new Map();
        for(const row of live.value.keywords){
          if(row.checkingPost)active.set(row.key,{key:row.key,platform:row.platform,title:row.checkingPost,stage:'核实原帖'});
        }
        for(const e of live.value.activity||[]){
          if(e.postId&&e.subject&&e.timer&&e.timer.end==null&&['open','opened','read','source','recover'].includes(e.type)){
            active.set(e.postId,{key:e.postId,platform:e.platform,title:e.subject,stage:e.type==='open'?'打开原帖':'读取评论'});
          }
        }
        return [...active.values()];
      });
      return {live,rows,currentPosts};
    },
    template:`<section class="ap-activity ap-keywords" aria-label="实时动态">
      <div class="ap-feed-heading"><strong>实时动态</strong></div>
      <div class="ap-keyword-scroll" role="region" aria-label="关键词搜索结果" tabindex="0">
        <table class="ap-keyword-table" aria-label="本轮关键词进度">
          <colgroup><col><col class="ap-keyword-state-col"><col span="5" class="ap-keyword-number-col"></colgroup>
          <thead><tr>
            <th scope="col">搜索关键词</th><th scope="col">状态</th>
            <th scope="col">候选帖子</th><th scope="col">相关帖子</th><th scope="col">已获取帖子</th>
            <th scope="col">评论</th><th scope="col">意向客户</th>
          </tr></thead>
          <tbody>
            <tr v-for="r in rows" :key="r.key" :data-keyword="r.query" :data-platform="r.platform">
              <th scope="row"><span class="ap-keyword-name"><platform-badge :platform="r.platform" :icon-only="true"/><span>{{r.query}}</span></span></th>
              <td><span class="ap-keyword-state" :data-state="r.state">{{r.label}}</span></td>
              <td>{{r.candidates}}</td><td>{{r.related}}</td><td>{{r.posts}}</td>
              <td>{{live.collectRequested?r.comments:'—'}}</td><td>{{live.intentMode?r.customers:'—'}}</td>
            </tr>
            <tr v-if="!rows.length"><td colspan="7" class="ap-keyword-empty">{{['queued','running'].includes(job.status)?'正在准备关键词':'未执行搜索'}}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="ap-keyword-current">
        <strong>当前帖子</strong>
        <div class="ap-keyword-current-scroll" role="region" aria-label="当前帖子标题" tabindex="0">
          <div v-for="post in currentPosts" :key="post.key" class="ap-keyword-work">
            <platform-badge :platform="post.platform" :icon-only="true"/>
            <span class="ap-keyword-work-stage">{{post.stage}}</span><span>{{post.title}}</span>
          </div>
          <span v-if="!currentPosts.length" class="ap-keyword-work-stage">—</span>
        </div>
      </div>
      <div v-if="$slots.default" class="ap-feed-actions"><slot/></div>
    </section>`
  };

  window.AcquisitionProgress = {
    components:{ActivityFeed,KeywordFeed},
    props:{job:Object,linkPlatforms:Array,authorChoice:Object},emits:['stop','dismiss','import-original','search-author'],
    setup(props){
      const openLink=Vue.inject('openWorkspaceLink',null),now=Vue.ref(Date.now()),expanded=Vue.ref(true),feedExtra=Vue.ref(0);
      Vue.provide('activityNow',now);
      const running=Vue.computed(()=>activeJob(props.job));
      Vue.watch(()=>props.job.requestId||props.job.id,()=>{expanded.value=true;feedExtra.value=0;});
      Vue.watch(running,(active,_,onCleanup)=>{
        now.value=Date.now();
        if(active){const t=setInterval(()=>{now.value=Date.now();},1000);onCleanup(()=>clearInterval(t));}
      },{immediate:true});
      const live=Vue.computed(()=>props.job.progress||{});
      const feed=Vue.computed(()=>Array.isArray(live.value.keywords)?'KeywordFeed':'ActivityFeed');
      const counters=Vue.computed(()=>{
        const p=live.value,reading=props.job.kind==='comments'||p.collectRequested;
        return [['posts','帖子',p.postsFound,p.postsAdded,true],['comments','评论',p.commentsRead,p.commentsAdded,reading],['intent',p.customerTarget?'客户目标':'意向',p.intentCustomers,null,p.intentMode||p.identifyIntent||props.job.kind==='analysis']].map(([key,label,value,added,enabled])=>{
          if(key==='intent'&&p.customerTarget)return {key,label,value:(p.targetCustomers||0)+' / '+p.customerTarget,added:null,title:'本轮新增的去重意向客户'};
          const waiting=key==='intent'&&p.intentDeferred&&!p.intentChecked;
          const known=!!enabled&&!waiting&&Number.isInteger(value),split=known&&Number.isInteger(added)&&added>=0&&added<=value;
          const title=!enabled?(key==='intent'?'本轮未识别意向':'本轮未读取评论'):waiting?(running.value&&!p.intentStartedAt?'读完评论后识别意向':'本轮尚无已识别结果'):!known?'等待读取结果':split?'新增 '+added+'，已在库 '+(value-added):key==='intent'?'本轮意向客户 '+value+' 人':'本轮'+label+' '+value;
          return {key,label,value:known?value:'—',added:split?added:null,title};
        });
      });
      const actions=Vue.computed(()=>(props.job.platforms||[]).flatMap(r=>{
        const xhs=r.platform==='xhs',failed=r.session==='ready'&&r.searchIssue==='failed';
        const site=r.profileId&&openLink&&(failed||r.status==='skipped'&&['logged_out','verification','changed','unverified'].includes(r.session));
        const original=!running.value&&failed&&props.linkPlatforms?.includes(r.platform);
        const author=!running.value&&xhs&&props.authorChoice&&r.source!=='public_author_notes'&&(r.session==='cooldown'||failed&&r.failureCode==='search_navigation_failed'&&r.searchDiagnostics?.route==='home');
        return site||original||author?[{platform:r.platform,name:xhs?'小红书':'抖音',link:site&&{profileId:r.profileId,url:xhs?'https://www.xiaohongshu.com/explore':'https://www.douyin.com/'},original,author}]:[];
      }));
      return {live,feed,running,counters,actions,openLink,expanded,feedExtra,stages:Vue.computed(()=>progressStages(props.job)),heading:Vue.computed(()=>jobStatus(props.job))};
    },
    template:`<section class="acquisition-progress" :class="{'ap-expanded':expanded}" :style="{'--ap-feed-extra':feedExtra+'px'}" aria-label="本次获取进度" :data-kind="job.kind" :data-phase="live.phase" :data-status="job.status">
      <div class="ap-line">
        <div class="ap-summary workspace-inline-scroll" role="region" aria-label="采集状态与步骤" tabindex="0">
          <strong class="ap-status" role="status"><i class="ap-state-icon" :class="{'ap-busy':running}" :data-outcome="job.status" aria-hidden="true"></i>{{heading}}</strong>
          <ol class="ap-steps" aria-label="获取步骤"><li v-for="s in stages" :key="s.key" :data-state="s.state" :aria-current="s.state==='working'?'step':null" :title="s.status"><i class="ap-marker" aria-hidden="true"></i><span>{{s.name}}<span class="sr-only">，{{s.status}}</span></span></li></ol>
          <div class="ap-counts" role="group" aria-label="本轮采集统计"><span v-for="s in counters" :key="s.key" :data-stat="s.key" :data-added="s.added" :title="s.title" class="ap-stat-main">{{s.label}} <b :key="s.value" class="dealer-progress-value">{{s.value}}</b></span></div>
        </div>
        <div class="ap-line-actions" role="group" aria-label="采集操作">
          <button v-if="running&&job.id" class="workspace-link ap-stop" type="button" aria-label="停止获取" :disabled="live.stopping" @click="$emit('stop',job.id)">{{live.stopping?'停止中':'停止'}}</button>
          <button class="workspace-link ap-feed-toggle" type="button" :aria-expanded="expanded" :aria-label="expanded?'收起获取进度':'展开获取进度'" @click="expanded=!expanded">{{expanded?'收起':'展开'}}</button>
        </div>
      </div>
      <component :is="feed" v-show="expanded" :key="job.requestId||job.id||job.startedAt" :job="job" :expanded="expanded" @height-change="feedExtra=$event">
        <div v-for="a in actions" :key="a.platform" :data-platform="a.platform" class="ap-actions"><span>{{a.name}}</span>
          <a v-if="a.link" class="workspace-link" :href="a.link.url" :aria-label="'打开'+a.name" @click.prevent="openLink(a.link)">打开官网</a>
          <button v-if="a.original" type="button" class="workspace-link" :aria-label="'用'+a.name+'原帖链接获取'" @click="$emit('import-original')">导入原帖</button>
          <button v-if="a.author" type="button" class="workspace-link" aria-label="从原帖作者找笔记" :title="'从《'+authorChoice.title+'》筛选「'+authorChoice.term+'」'" @click="$emit('search-author',authorChoice)">作者主页</button>
        </div>
      </component>
    </section>`
  };
})();
