import {chooseAuthorSource} from './shared/author-source-choice.mjs';
import {AcquisitionAction,acquisitionBusyReason,readScopeReason} from './shared/acquisition-actions.mjs';
/* Theme -> acquisition batch -> post -> selected comments. Stored records remain authoritative. */
window.AcquisitionJourney={
 components:{AcquisitionAction,AcquisitionProgress:window.AcquisitionProgress,DealerSortHeader:window.DealerSortHeader},
 props:['state','call'],emits:['navigate','phrases'],
 setup(props,{emit,expose}){
  const {ref,reactive,computed,watch,nextTick}=Vue;
  const {timeClass,timeLabel,postTimeValue,commentTime,dateTime}=window.DealerPublishedTime.use();
  const topicId=ref(''),themeQuery=ref(''),view=ref('posts'),detailId=ref(''),recordsView=ref(null),listRef=ref(null),lastScroll=ref(0);
  const journeyPage=ref(null),themeHeading=ref(null),topicHeading=ref(null),recordToolbar=ref(null);
  let themeScroll=0;
  const query=ref(''),platformFilter=ref('all'),dateField=ref('acquired'),start=ref(''),end=ref(''),dateOpen=ref(false),batchId=ref(''),page=ref(1),size=ref(10);
  watch([topicId,view,detailId],()=>{dateOpen.value=false;});
  const busy=ref(''),message=ref(''),error=ref(false),dialog=ref(false),creating=ref(false),created=ref(false),topicForm=reactive({name:'',industry:'',goal:''}),parallel=ref('both');
  const searchOrder=ref('latest');
  const customerTarget=ref(20);
  const validCustomerTarget=computed(()=>Number.isSafeInteger(customerTarget.value)&&customerTarget.value>0);
  const editForm=reactive({name:'',keywords:'',word:'',engine:'browser'});
  const presetsOpen=ref(false),presetNotice=ref(''),presetWorking=ref(''),addedPresets=reactive({}),searchWord=ref('');
  const selectedCommentPost=ref(''),linkForm=ref(false),urlInput=ref(null),originalUrl=ref(''),linkError=ref('');
  const engine=ref('mediacrawler'),commentQuery=ref(''),commentScope=ref('all'),selectedIds=ref([]),replyId=ref(''),replyTexts=reactive({}),styleId=ref('natural'),replyAccount=ref(''),confirmation=ref('');
  const data=computed(()=>props.state.acquisition||{campaigns:[],posts:[],history:[],jobs:[],leads:[]});
  const acquisitionProgress=window.useAcquisitionProgress(data,props.call);
  const currentProgress=acquisitionProgress.current;
  const allThemes=computed(()=>data.value.campaigns||[]);
  const title=c=>c?.name||[c?.industry,c?.goal].filter(Boolean).join(' · ')||'未命名主题';
  const themeTitlePreview=c=>window.dealerCommentPreview(title(c),16);
  const normalized=value=>String(value||'').normalize('NFKC').trim().toLowerCase();
  const topics=computed(()=>{
   const keyword=normalized(themeQuery.value);
   if(!keyword)return allThemes.value;
   return allThemes.value.filter(c=>normalized(title(c)).includes(keyword)||
    normalized([c.name,c.industry,c.goal,...(c.keywords||[]).map(word=>word.query)].join(' ')).includes(keyword));
  });
  const presets=computed(()=>data.value.topicPresets||[]);
  const topicKeywords=computed(()=>[...new Set((topic.value?.keywords||[]).map(word=>word.query).filter(Boolean))]);
  const editKeywords=computed(()=>[...new Set(editForm.keywords.split(/\r?\n/u).map(word=>word.trim()).filter(Boolean))]);
  const topic=computed(()=>allThemes.value.find(c=>c.id===topicId.value));
  const progressThemes=computed(()=>{
   const current=currentProgress.value;
   if(!current)return [];
   if(current.campaignId)return [current.campaignId];
   return current.postId?(data.value.posts||[]).find(p=>p.id===current.postId)?.campaignIds||[]:[];
  });
  const topicProgress=computed(()=>{
   const matches=job=>job?.progress&&(job.campaignId===topicId.value||job.postId&&allPosts.value.some(p=>p.id===job.postId));
   const current=currentProgress.value;
   if(matches(current))return current;
   return (data.value.jobs||[]).filter(matches).sort((a,b)=>(Date.parse(b.startedAt)||0)-(Date.parse(a.startedAt)||0))[0];
  });
  const runningThemes=computed(()=>['queued','running'].includes(currentProgress.value?.status)?progressThemes.value:[]);
  const platform=p=>({xhs:'小红书',douyin:'抖音',web:'普通网站'})[p]||'未知平台';
  const profile=computed(()=>props.state.profiles.find(p=>p.id===props.state.activeProfileId));
  const openLink=Vue.inject('openWorkspaceLink');
  const onlyReplied=ref(false);
  const favorites=computed(()=>{
   const people=new Map();
   for(const p of allPosts.value){
    const add=(uid,c)=>{
     const key=p.platform+':'+uid;
     if(!uid||!props.state.people?.[key]?.favorite)return;
     const previous=people.get(key), published=c?commentTime(c):postTimeValue(p);
     if(!previous||published>previous.published)people.set(key,{key,post:p,comment:c,published});
    };
    add(p.authorId);for(const c of p.comments||[])if(!c.author_identity_conflict)add(c.author_id,c);
   }
   return [...people.values()];
  });
  const favoriteTime=r=>r.published||null;
  const favoriteSort=window.dealerRecordSort({time:favoriteTime,ip:r=>(r.comment||r.post).ipLocation},{time:favoriteTime});
  const sortedFavorites=computed(()=>favoriteSort.sorted(favorites.value));
  const accounts=computed(()=>props.state.profiles.filter(p=>!p.archived&&!p.temporary&&['xhs','douyin'].includes(p.platform)));
  const eligible=computed(()=>accounts.value.some(p=>p.id===profile.value?.id));
  const partners=computed(()=>accounts.value.filter(p=>p.platform!==profile.value?.platform));
  const searchProfiles=computed(()=>{
   const first=eligible.value?profile.value:accounts.value[0];
   if(!first)return [];
   if(parallel.value.startsWith('account:'))return accounts.value.filter(p=>p.id===parallel.value.slice(8));
   if(parallel.value==='single')return [first];
   const other=accounts.value.find(p=>p.platform!==first.platform&&(parallel.value==='both'||p.id===parallel.value));
   return other?[first,other]:[first];
  });
  const access=p=>window.dealerPlatformAccess(props.state,p);
  const readsXhs=computed(()=>searchProfiles.value.some(p=>p.platform==='xhs'));
  const readsDouyin=computed(()=>searchProfiles.value.some(p=>p.platform==='douyin'));
  const scopeReason=computed(()=>readScopeReason(searchProfiles.value,access,platform));
  const readerEngine=p=>p?.platform==='xhs'?'browser':engine.value;
  const styles=computed(()=>(props.state.replyStyles||[]).filter(s=>s.enabled!==false));
  const activeJob=computed(()=>(data.value.jobs||[]).find(j=>['queued','running'].includes(j.status)));
  const busyReason=computed(()=>{
   const active=activeJob.value;
   if(!active)return busy.value?'正在提交或处理上一项操作，请稍候':'';
   const theme=allThemes.value.find(c=>c.id===active.campaignId);
   return acquisitionBusyReason(active,theme&&title(theme));
  });
  const running=computed(()=>!!busyReason.value);
  const searchReason=computed(()=>busyReason.value||scopeReason.value||
   (!validCustomerTarget.value?'请将意向客户目标填写为大于 0 的整数':''));
  const importReason=computed(()=>busyReason.value||scopeReason.value);
  const submitImportReason=computed(()=>importReason.value||(!originalUrl.value.trim()?'请先粘贴官方原帖链接':''));
  const job=computed(()=>(data.value.jobs||[]).find(j=>j.status==='running'&&j.campaignId===topicId.value));
  function number(value){
   if(value==null||String(value).trim()==='')return '—';
   const parsed=Number(value);
   return Number.isFinite(parsed)?parsed.toLocaleString('zh-CN'):'—';
  }
  const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  const day=v=>{const d=new Date(v);return v&&Number.isFinite(d.getTime())?dayFormat.format(d):'';};
  const {chinese,postLabel,commentLabel}=window.DealerPublishedTime;
  const time=v=>chinese(new Date(v||'').getTime());
  const sourceScores=computed(()=>window.dealerScoresByComment(data.value.customers,data.value.leads));
  const rangeError=computed(()=>start.value&&end.value&&start.value>end.value?'开始日期不能晚于结束日期':'');
  const inRange=v=>!rangeError.value&&(!start.value&&!end.value||!!v&&(!start.value||v>=start.value)&&(!end.value||v<=end.value));
  const status=s=>({running:'获取中',completed:'已完成',partial:'部分完成',empty:'没有结果',unmatched:'有候选，未命中',skipped:'已跳过',failed:'获取失败',blocked:'需要处理',interrupted:'已中断',cancelled:'已停止',limited:'达到上限',confirmed:'已核实',unknown:'待回查',sending:'待回查',prepared:'待发送',stale:'已失效'})[s]||'历史记录';
  function searchTrial(row, savedCounts=row.searchCounts) {
   const measured=Number.isInteger(row.observedMatched)&&Number.isInteger(row.observedPosts)&&row.observedMatched>=0&&row.observedMatched<=row.observedPosts;
   const previous=savedCounts?.query===row.query?savedCounts:null;
   const candidates=measured?row.observedPosts:previous?.candidates;
   const matched=measured?row.observedMatched:previous?.matched;
   const unreadable=(measured?row.observedUnreadable:previous?.unreadable)??0;
   const counted=[candidates,matched,unreadable].every(n=>Number.isSafeInteger(n)&&n>=0)&&matched+unreadable<=candidates;
   const stored=Number.isInteger(row.posts)&&row.posts>=0&&['completed','empty','unmatched','partial'].includes(row.status);
   return {...row,
    counts:counted?`候选 ${candidates} 篇 · 相关 ${matched} 篇`+(unreadable?` · 待判断 ${unreadable} 篇`:''):'',
    stored:stored?`收录 ${row.posts} 篇`:'',
    outcome:row.coverage==='verified_cover'?'已核实单篇 · 部分结果':status(row.status),
    duration:Number.isFinite(row.elapsedMs)?(row.elapsedMs/1000).toFixed(1)+' 秒':'',
    sourceLabel:row.source==='public_author_notes'?'作者主页':'关键词搜索'
   };
  }
  const searchFailureNotes={
   search_not_ready:'平台没有返回可核实的原帖地址。',
   search_navigation_failed:'平台跳转后未打开本次关键词的结果页。',
   search_submit_unavailable:'平台没有显示可用的普通搜索入口。',
   work_permalink_unverified:'已打开匹配封面，原帖地址尚未核实。',
   verification_required:'平台要求验证，请在内置浏览器确认。',
   rate_limited:'平台提示访问频繁，已暂停本次读取。'
  };
  const topicPosts=c=>(data.value.posts||[]).filter(p=>(p.campaignIds||[]).includes(c.id));
  const topicHistory=c=>(data.value.history||[]).filter(r=>(r.campaignIds||[]).includes(c.id));
  const themeMetrics=[['posts','帖子'],['comments','评论'],['customers','意向客户']];
  const themePlatforms=['xhs','douyin'];
  const themeCounts=computed(()=>{
   const counts=new Map();
   function totals(id,source){
    if(!counts.has(id))counts.set(id,{});
    const theme=counts.get(id);
    return theme[source] ??= {posts:0,comments:0,customers:0};
   }
   for(const post of data.value.posts||[]){
    if(!themePlatforms.includes(post.platform))continue;
    for(const id of new Set(post.campaignIds||[])){
     const count=totals(id,post.platform);
     count.posts++;
     count.comments+=post.comments?.length||0;
    }
   }
   for(const customer of data.value.customers||[]){
    if(!themePlatforms.includes(customer.platform))continue;
    for(const id of new Set(customer.campaignIds||[]))totals(id,customer.platform).customers++;
   }
   return counts;
  });
  const allPosts=computed(()=>topic.value?topicPosts(topic.value):[]);
  const commentTarget=computed(()=>view.value==='comments'&&selectedCommentPost.value?allPosts.value.find(p=>p.id===selectedCommentPost.value):null);
  const authorReader=computed(()=>searchProfiles.value.find(p=>p.platform==='xhs'&&access(p).readAllowed));
  function sourceFor(word,selected){
   return chooseAuthorSource({campaign:topic.value,posts:allPosts.value,fallbackPosts:data.value.posts||[],selected,query:word,readerId:authorReader.value?.id});
  }
  let lastSource;
  const authorChoice=computed(()=>{
   const key=JSON.stringify([topicId.value,authorReader.value?.id,searchWord.value,commentTarget.value?.id]);
   // The action is disabled while reading. Keep its label in place without rescanning
   // the whole topic for every count or elapsed-time update.
   if(running.value&&lastSource?.key===key)return lastSource.choice;
   const choice=sourceFor(searchWord.value,commentTarget.value);
   lastSource={key,choice};return choice;
  });
  const recoveryChoice=computed(()=>{
   const j=currentProgress.value;
   if(!authorReader.value||!j||j.campaignId!==topicId.value||['queued','running'].includes(j.status))return null;
   const row=j.platforms?.find(r=>r.platform==='xhs'&&r.profileId===authorReader.value.id&&r.source!=='public_author_notes'&&
    (r.session==='cooldown'||r.searchIssue==='failed'&&r.failureCode==='search_navigation_failed'&&r.searchDiagnostics?.route==='home'));
   if(!row)return null;
   const term=row.query||row.requestedQuery;
   return term?sourceFor(term,null):null;
  });
  function searchAuthor(choice){
   if(!choice||running.value)return;
   return act('search',()=>{
    if(page.value>1||listRef.value?.scrollTop>3)pausePostList();
    return acquisitionProgress.execute('search','campaign_search',{campaignId:topicId.value,profileId:choice.readerId,scope:'account',query:choice.term,authorSourcePostId:choice.id,collect:true,identifyIntent:true,background:true});
   });
  }
  const commentReaders=computed(()=>{
   const selected=commentTarget.value;
   const platforms=new Set((selected?[selected]:allPosts.value).map(p=>p.platform));
   return searchProfiles.value.filter(reader=>platforms.has(reader.platform));
  });
  const commentReason=computed(()=>busyReason.value||scopeReason.value||
   (commentReaders.value.length?readScopeReason(commentReaders.value,access,platform):'所选平台暂无可更新的帖子，请先获取帖子或切换平台'));
  const postCommentReason=computed(()=>{
   if(busyReason.value||!post.value)return busyReason.value;
   const reader=accountFor(post.value);
   return reader?readScopeReason([reader],access,platform):'请先添加'+platform(post.value.platform)+'账号';
  });
  const history=computed(()=>topic.value?topicHistory(topic.value):[]);
  const recordKind=ref('all');
  const historyRows=computed(()=>historySort.sorted(history.value.filter(r=>inRange(r.day||day(r.startedAt))&&(recordKind.value==='all'||r.kind===recordKind.value))));
  const historyPage=ref(1),historySize=20;
  const historyTime=r=>Date.parse(r.startedAt)||null;
  const historySort=window.dealerRecordSort({time:historyTime},{time:historyTime,reset:()=>{historyPage.value=1;}});
  const tabEntries=computed(()=>[
   ['posts','帖子',allPosts.value.length],
   ['comments','评论',allPosts.value.reduce((sum,p)=>sum+(p.comments?.length||0),0)],
   ['customers','意向客户',(data.value.customers||[]).filter(c=>c.campaignIds?.includes(topicId.value)).length],
   ['favorites','收藏用户',favorites.value.length],
   ['history','获取记录',history.value.length]
  ]);
  const pagedHistory=computed(()=>{
   const offset=(historyPage.value-1)*historySize;
   return historyRows.value.slice(offset,offset+historySize);
  });
  watch([topicId,start,end,recordKind],()=>{historyPage.value=1;});
  watch(()=>historyRows.value.length,count=>{historyPage.value=Math.min(historyPage.value,Math.max(1,Math.ceil(count/historySize)));});
  const searchTrialsByBatch=computed(()=>{
   const index=new Map();
   for(const trial of topic.value?.searches||[]){
    if(!trial.batchId||!trial.query||!trial.platform)continue;
    if(!index.has(trial.batchId))index.set(trial.batchId,[]);
    index.get(trial.batchId).push(trial);
   }
   return index;
  });
  function historyTrials(record) {
   const saved=searchTrialsByBatch.value.get(record.id)||[];
   if(record.legacy&&record.platform&&record.query)return [searchTrial(record)];
   const branches=record.platforms||[];
   const rows=saved.map(trial=>{
    const branch=branches.find(item=>item.platform===trial.platform&&item.query===trial.query);
    const message=branch?.status===trial.status?branch.message:searchFailureNotes[trial.reason];
    return searchTrial({...trial,message},branch?.searchCounts);
   });
   for(const branch of branches){
    if(branch.status==='skipped'||!saved.some(row=>row.platform===branch.platform)){
     rows.push(searchTrial({...branch,query:branch.query||record.queries?.join('、')||'',message:branch.message}));
    }
   }
   return rows;
  }
  const batch=computed(()=>history.value.find(r=>r.id===batchId.value));
  const acquisitions=computed(()=>{const map=new Map();for(const r of history.value.filter(r=>r.kind==='search'&&r.linked))for(const id of r.postIds||[]){if(!map.has(id))map.set(id,[]);map.get(id).push(r);}return map;});
  const acquiredDates=p=>{const records=acquisitions.value.get(p.id);return records?.length?records.map(r=>r.day||day(r.startedAt)):[day(p.createdAt)];};
  const postSort=window.dealerRecordSort({time:p=>postTimeValue(p)||null,ip:p=>p.ipLocation},{time:postTimeValue,reset:showNewPosts});
  const posts=computed(()=>postSort.sorted(allPosts.value.filter(p=>
   (!batchId.value||batch.value?.postIds?.includes(p.id))&&(platformFilter.value==='all'||p.platform===platformFilter.value)&&
   [p.title,p.summary,p.author,p.authorId,p.ipLocation,...(p.keywords||[])].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())&&
   (dateField.value==='published'?inRange(day(postTimeValue(p))):acquiredDates(p).some(inRange)))));
  // Keep a single row ID as the reading anchor while new results arrive above it.
  const readingHead=ref(null);
  const searchInTopic=computed(()=>currentProgress.value?.kind==='search' &&
   ['queued','running'].includes(currentProgress.value.status) && currentProgress.value.campaignId===topicId.value);
  function pausePostList(){if(!readingHead.value)readingHead.value=posts.value[0]?.id;}
  function scrollPosts(){
   if(listRef.value?.scrollTop>3)pausePostList();
   else if(page.value===1)readingHead.value=null;
  }
  watch(page,value=>{if(value>1)pausePostList();else readingHead.value=null;});
  const incomingPosts=computed(()=>readingHead.value ? Math.max(0,posts.value.findIndex(p=>p.id===readingHead.value)) : 0);
  const readingTotal=computed(()=>posts.value.length-incomingPosts.value);
  const pagedPosts=computed(()=>{
   const offset=incomingPosts.value+(page.value-1)*size.value;
   return posts.value.slice(offset,offset+size.value);
  });
  function showNewPosts(){
   page.value=1;
   readingHead.value=null;
   if(listRef.value)listRef.value.scrollTop=0;
  }
  const post=computed(()=>allPosts.value.find(p=>p.id===detailId.value));
  const postBody=p=>{const body=String(p?.body||p?.summary||p?.description||p?.content||'').trim();return body&&body!==String(p?.title||'').trim()?body:'';};
  const postText=computed(()=>postBody(post.value));
  const postIntro=computed(()=>{
   const lead=postText.value.split(/\r?\n/u).slice(0,3).join('\n').trimEnd();
   if(lead.length<=260)return lead;
   return lead.slice(0,260).match(/^.*[。！？!?]/su)?.[0]||'';
  });
  const postExpanded=ref(false),postAuthorOpen=ref(false),commentAuthorOpen=ref(''),postTitle=ref(null),postReplyPanel=ref(null),postBodyCopy=ref(null);
  function togglePostText(){
   postExpanded.value=!postExpanded.value;
   nextTick(()=>window.DealerMotion?.reveal(postBodyCopy.value));
  }
  watch(detailId,()=>{postExpanded.value=false;postAuthorOpen.value=false;commentAuthorOpen.value='';});
  function focusPostReply(){postReplyPanel.value?.focus();}
  const latestComments=p=>history.value.find(r=>r.kind==='comments'&&r.postIds?.includes(p.id));
  const commentState=p=>{const r=latestComments(p);return r?status(r.status):(p.comments?.length?'已获取 '+p.comments.length+' 条':'尚未获取');};
  const accountFor=p=>accounts.value.find(a=>a.id===replyAccount.value&&a.platform===p?.platform)||accounts.value.find(a=>a.id===profile.value?.id&&a.platform===p?.platform)||accounts.value.find(a=>a.id===p?.profileId&&a.platform===p?.platform)||accounts.value.find(a=>a.platform===p?.platform);
  const liked=computed(()=>props.state.socialActions?.find(a=>a.profileId===accountFor(post.value)?.id&&a.kind==='like'&&a.postId===post.value?.id)?.status);
  const replyAccounts=computed(()=>accounts.value.filter(p=>p.platform===post.value?.platform));
  const draftIndex=computed(()=>{
   const byComment=new Map(),current=post.value;
   if(!current)return byComment;
   const url=current.url?.split('?')[0];
   for(const d of props.state.drafts||[]){
    if(d.profileId!==replyAccount.value||!(d.acquisitionPostId===current.id||(url&&d.url?.split('?')[0]===url)))continue;
    if(!byComment.has(d.commentId))byComment.set(d.commentId,[]);
    byComment.get(d.commentId).push(d);
   }
   return byComment;
  });
  const draftsFor=c=>draftIndex.value.get(c.id)||[];
  const savedDraft=c=>draftsFor(c).at(-1);
  const locked=c=>draftsFor(c).some(d=>['confirmed','unknown','sending'].includes(d.status));
  const commentIndex=computed(()=>new Map((post.value?.comments||[]).map(c=>[c.id,c])));
  const chosen=computed(()=>new Set(selectedIds.value));
  const commentSort=window.dealerRecordSort({time:c=>commentTime(c)||null,ip:c=>c.ipLocation,
   score:c=>sourceScores.value.get(post.value?.id+'|'+c.id)},{time:commentTime,reset:()=>{
    commentPage.value=1;
    if(detailList.value)detailList.value.scrollTop=0;
   }});
  const comments=computed(()=>{const query=commentQuery.value.trim().toLowerCase(),all=post.value?.comments||[];
   const rows=query?all.filter(c=>[c.author,c.author_id,c.ipLocation,c.text,window.dealerPublicHandle(props.state,post.value,c)].join(' ').toLowerCase().includes(query)):all;return commentSort.sorted(rows.filter(c=>commentScope.value==='selected'?chosen.value.has(c.id):commentScope.value==='pending'?!locked(c):commentScope.value==='replied'?draftsFor(c).some(d=>d.status==='confirmed'):true));});
  const commentPage=ref(1),commentPageSize=50;
  const pagedComments=computed(()=>comments.value.slice((commentPage.value-1)*commentPageSize,commentPage.value*commentPageSize));
  watch([detailId,commentQuery,commentScope],()=>{commentPage.value=1;});
  watch(()=>comments.value.length,n=>{commentPage.value=Math.min(commentPage.value,Math.max(1,Math.ceil(n/commentPageSize)));});
  const detailList=ref(null);
  watch(commentPage,()=>{if(detailList.value)detailList.value.scrollTop=0;},{flush:'post'});
  const selected=computed(()=>(post.value?.comments||[]).filter(c=>chosen.value.has(c.id)));
  const replyComment=computed(()=>selected.value.find(c=>c.id===replyId.value)||selected.value[0]);
  const draftKey=c=>[topicId.value,detailId.value,replyAccount.value,c?.id].join('|');
  const textFor=c=>replyTexts[draftKey(c)]??savedDraft(c)?.text??props.state.automation?.drafts?.find(d=>d.postId===post.value?.id&&d.commentId===c.id&&d.profileId===replyAccount.value)?.text??'';
  function setText(c,value){replyTexts[draftKey(c)]=value;confirmation.value='';}
  function selectComment(c,value){if(value&&!selectedIds.value.includes(c.id))selectedIds.value.push(c.id);if(!value)selectedIds.value=selectedIds.value.filter(id=>id!==c.id);replyId.value=value?c.id:selectedIds.value[0]||'';confirmation.value='';}
  function parent(c){return commentIndex.value.get(c.parent_id||c.thread_id);}
  async function act(name,fn){if(running.value)return;busy.value=name;message.value='';error.value=false;try{return await fn();}catch(e){error.value=true;if(!['search','collect','import'].includes(name))message.value=e.message;}finally{busy.value='';}}
  async function enterTheme(c,focus=false){
   themeScroll=journeyPage.value?.scrollTop||0;
   linkForm.value=false;originalUrl.value='';linkError.value='';selectedCommentPost.value='';searchWord.value='';topicId.value=c.id;view.value='posts';detailId.value='';batchId.value='';query.value='';start.value='';end.value='';page.value=1;platformFilter.value='all';message.value='';
   await nextTick();
   if(topicId.value!==c.id)return;
   if(journeyPage.value)journeyPage.value.scrollTop=0;
   if(focus)topicHeading.value?.focus({preventScroll:true});
  }
  async function backThemes(){
   const from=topicId.value;
   topicId.value='';detailId.value='';confirmation.value='';message.value='';
   await nextTick();
   if(topicId.value||!journeyPage.value)return;
   journeyPage.value.scrollTop=themeScroll;
   const entry=journeyPage.value.querySelector('[data-theme-id="'+CSS.escape(from)+'"]');
   (entry||themeHeading.value)?.focus({preventScroll:true});
  }
  async function openPost(p){
   lastScroll.value=listRef.value?.scrollTop||0;detailId.value=p.id;selectedIds.value=[];replyId.value='';commentQuery.value='';commentScope.value='all';confirmation.value='';replyAccount.value=accountFor(p)?.id||'';styleId.value=accounts.value.find(a=>a.id===replyAccount.value)?.replyStyleId||props.state.automation?.styleId||'natural';message.value='';
   await nextTick();
   if(detailId.value===p.id){
    if(journeyPage.value)journeyPage.value.scrollTop=0;
    postTitle.value?.focus({preventScroll:true});
   }
  }
  async function backPosts(){
   const from=detailId.value;detailId.value='';confirmation.value='';await nextTick();
   if(listRef.value)listRef.value.scrollTop=lastScroll.value;
   journeyPage.value?.querySelector('[data-comments-for="'+CSS.escape(from)+'"]')?.focus({preventScroll:true});
  }
  function showBatch(r){batchId.value=r.id;view.value='posts';dateField.value='acquired';page.value=1;query.value='';platformFilter.value='all';}
  function showBatchComments(r,replies=false){batchId.value=r.id;onlyReplied.value=replies;view.value='comments';}
  function switchView(value){selectedCommentPost.value='';view.value=value;batchId.value='';onlyReplied.value=false;}
  function clearDates(){start.value='';end.value='';}
  function shortcut(days){end.value=day(Date.now());start.value=day(Date.now()-(days-1)*864e5);}
  function newTopic(){creating.value=true;created.value=false;Object.assign(topicForm,{name:'',industry:'',goal:''});dialog.value=true;message.value='';}
  function showPresets(){presetNotice.value='';presetsOpen.value=true;}
  async function addPreset(preset){
   if(running.value||presetWorking.value||preset.existingId||addedPresets[preset.id])return;
   presetWorking.value=preset.id;
   try{
    const campaign=await props.call('campaign_add_preset',{presetId:preset.id});
    addedPresets[preset.id]=campaign.id;
    presetNotice.value=campaign.name+' 已加入获客主题。';
   }catch(error){presetNotice.value=error.message;}
   finally{presetWorking.value='';}
  }
  function settings(){
   creating.value=false;created.value=false;message.value='';error.value=false;
   Object.assign(editForm,{name:title(topic.value),keywords:topicKeywords.value.join('\n'),word:searchWord.value,engine:engine.value});
   dialog.value=true;
  }
  function saveSettings(){return act('topic-settings',async()=>{
   await props.call('campaign_update',{campaignId:topicId.value,name:editForm.name,keywords:editForm.keywords});
   searchWord.value=editForm.word.trim();engine.value=editForm.engine;
   dialog.value=false;
  });}
  function create(){return act('create',async()=>{const c=await props.call('campaign_plan',{...topicForm});created.value=true;enterTheme(c);message.value='主题已创建，可以开始搜索。';});}
  function scopeArgs(){
   const [first,other]=searchProfiles.value;
   return {campaignId:topicId.value,profileId:first.id,scope:other?'both':'account',...(other&&parallel.value!=='both'?{parallelProfileId:other.id}:{})};
  }
  function search(word=searchWord.value){
   if(!topic.value||searchReason.value)return;
   return act('search',async()=>{
    if(page.value>1||listRef.value?.scrollTop>3)pausePostList();
    await acquisitionProgress.execute('search','campaign_search',{...scopeArgs(),...(word?{query:word}:{allKeywords:true}),searchOrder:searchOrder.value,customerTarget:customerTarget.value,collect:true,identifyIntent:true,background:true});
   });
  }
  function collectTopic(){
   if(commentReason.value)return;
   return act('collect',()=>acquisitionProgress.execute('comments','campaign_collect_comments',{
    ...scopeArgs(),untilEnd:true,...(commentTarget.value?{postId:commentTarget.value.id}:{}),engine:readsDouyin.value?engine.value:'browser',background:true
   }));
  }
  async function showLinkForm(){
   dialog.value=false;linkForm.value=true;linkError.value='';await nextTick();urlInput.value?.focus();
  }
  function importLink(){
   if(submitImportReason.value)return;
   const url=originalUrl.value.trim();let host;
   try{host=new URL(url).hostname.replace(/^www\./,'');}catch{}
   const platform=host==='xiaohongshu.com'?'xhs':host==='douyin.com'?'douyin':null;
   const reader=searchProfiles.value.find(p=>p.platform===platform);
   if(!reader||!access(reader).readAllowed){linkError.value=platform?'请在平台范围中选择原帖所属的可读账号。':'请粘贴小红书或抖音官网的原帖完整链接。';return;}
   linkError.value='';
   return act('import',async()=>{
    try{await acquisitionProgress.execute('comments','post_collect_current',{campaignId:topicId.value,profileId:reader.id,url,background:true,untilEnd:true,engine:readerEngine(reader)});}
    catch(e){linkError.value=e.message;return;}
    linkForm.value=false;originalUrl.value='';
   });
  }
  function collect(){const target=post.value;if(!target||postCommentReason.value)return;const reader=accountFor(target);return act('collect',async()=>{await acquisitionProgress.execute('comments','post_collect',{campaignId:topicId.value,postId:target.id,profileId:reader.id,untilEnd:true,engine:readerEngine(reader)});});}
  async function stop(jobId){try{await props.call('collection_cancel',typeof jobId==='string'?{jobId}:{});}catch(e){message.value=e.message;error.value=true;}}
  function openOriginal(p){const a=accountFor(p);if(a)return openLink({profileId:a.id,url:p.url});}
  function locate(c){const p=post.value,a=accountFor(p);if(a)return openLink({profileId:a.id,url:p.url,postId:p.id,commentId:c.id});}
  function generate(c){const key=draftKey(c),target={postId:post.value.id,commentId:c.id,profileId:replyAccount.value,styleId:styleId.value};return act('draft',async()=>{const r=await props.call('post_reply_draft',target);replyTexts[key]=r.text;confirmation.value='';message.value='草稿已生成，请核对后确认发送。';});}
  function confirmSend(c){if(!access(post.value?.platform).writeAllowed)return;const key=JSON.stringify([draftKey(c),textFor(c),styleId.value,c.text,c.author]);if(confirmation.value!==key){confirmation.value=key;return;}confirmation.value='';const args={postId:post.value.id,commentId:c.id,profileId:replyAccount.value,text:textFor(c).trim(),styleId:styleId.value,confirm:true};return act('send',async()=>{const r=await props.call('post_reply_send',args);message.value=r.error||status(r.status);});}
  function isConfirming(c){return confirmation.value===JSON.stringify([draftKey(c),textFor(c),styleId.value,c.text,c.author]);}
  function verify(c){return act('verify',async()=>{const r=await props.call('reply_verify',{draftId:savedDraft(c).id});message.value=r.error||status(r.status);});}
  const choosePhrase=c=>emit('phrases',{kind:'post-comment',id:c.id,postId:post.value.id,profileId:replyAccount.value,targetKey:draftKey(c),author:c.author,comment:c.text,post:post.value.title,draft:textFor(c),limit:70});
  function applyPhrase(target,text){if(target.kind==='post-comment'){const c=selected.value.find(c=>c.id===target.id);if(!c||draftKey(c)!==target.targetKey||locked(c))return false;setText(c,text);return true;}return recordsView.value?.applyPhrase(target,text)||false;}
  expose({applyPhrase});
  watch([topicId,query,platformFilter,dateField,start,end,batchId,size],()=>{page.value=1;readingHead.value=null;});
  watch(readingTotal,n=>{if((page.value-1)*size.value>=n)page.value=Math.max(1,Math.ceil(n/size.value));});
  watch([replyAccount,styleId],()=>{confirmation.value='';});
  watch(()=>profile.value?.id,()=>{parallel.value='both';confirmation.value='';});
  watch(()=>props.state.collector?.available,v=>{engine.value=v?'mediacrawler':'browser';},{immediate:true});
  const favoriteDetail=ref('');
  return {timeClass,timeLabel,postTimeValue,commentTime,dateTime,postLabel,commentLabel,sourceScores,postSort,commentSort,historySort,tabEntries,favoriteSort,sortedFavorites,recordToolbar,commentPage,commentPageSize,pagedComments,detailList,publicHandle:window.dealerPublicHandle,favoriteDetail,liked,switchView,onlyReplied,favorites,topicId,themeQuery,topics,topic,title,view,detailId,incomingPosts,readingTotal,showNewPosts,searchInTopic,recordsView,listRef,scrollPosts,query,platformFilter,dateField,start,end,dateOpen,batchId,batch,page,size,posts,pagedPosts,allPosts,history,historyRows,pagedHistory,recordKind,
   access,readsDouyin,readsXhs,searchReason,commentReason,postCommentReason,importReason,submitImportReason,topicProgress,runningThemes,postPreview:window.dealerPostPreview,busy,message,error,dialog,creating,created,topicForm,editForm,editKeywords,parallel,commentQuery,commentScope,selectedIds,replyId,replyTexts,styleId,replyAccount,confirmation,data,profile,accounts,eligible,partners,styles,running,job,number,day,time,rangeError,status,topicPosts,post,postBody,postText,postIntro,postExpanded,postBodyCopy,togglePostText,postAuthorOpen,commentAuthorOpen,postTitle,postReplyPanel,focusPostReply,latestComments,commentState,accountFor,act,replyAccounts,comments,selected,replyComment,savedDraft,locked,textFor,setText,selectComment,parent,
   presets,presetsOpen,presetNotice,presetWorking,addedPresets,showPresets,addPreset,themeTitlePreview,themePlatforms,themeMetrics,themeCounts,themeHeading,topicHeading,journeyPage,historyTrials,historyPage,historySize,
   searchProfiles,searchOrder,customerTarget,validCustomerTarget,searchAuthor,authorChoice,recoveryChoice,enterTheme,backThemes,openPost,backPosts,showBatch,showBatchComments,clearDates,shortcut,newTopic,settings,saveSettings,create,search,collect,collectTopic,importLink,showLinkForm,urlInput,originalUrl,linkForm,linkError,selectedCommentPost,commentTarget,stop,openOriginal,locate,generate,confirmSend,isConfirming,verify,choosePhrase,platform,emit};
 },
 template:`<section ref="journeyPage" class="journey-page" aria-label="获客工作台">
  <template v-if="!topic">
   <header class="workspace-functions" aria-label="获客主题操作">
    <h1 ref="themeHeading" tabindex="-1">获客主题</h1>
    <el-input v-model="themeQuery" class="filter-input" clearable placeholder="筛选主题" aria-label="筛选主题"><template #prefix><ui-icon name="search"/></template></el-input>
    <div class="journey-actions theme-actions"><el-button v-if="presets.length" @click="showPresets">主题模板</el-button><el-button type="primary" @click="newTopic" :disabled="running"><ui-icon name="plus"/>新建主题</el-button></div>
   </header>
   <section class="workspace-data" aria-label="主题数据">
    <transition-group v-if="topics.length" tag="div" name="dealer-card" class="workspace-card-grid theme-card-grid dealer-surface-in">
     <article v-for="c in topics" :key="c.id" class="theme-card">
      <button type="button" class="theme-card-button" :data-theme-id="c.id" :aria-label="title(c)"
       :aria-describedby="'theme-metrics-'+c.id+(runningThemes.includes(c.id)?' theme-status-'+c.id:'')" @click="enterTheme(c,true)">
       <span class="theme-card-heading">
        <span class="theme-card-title" :title="title(c)" aria-hidden="true">{{themeTitlePreview(c)}}</span>
        <span v-if="runningThemes.includes(c.id)" :id="'theme-status-'+c.id" class="theme-card-status">获取中</span>
        <ui-icon name="chevron"/>
       </span>
       <span :id="'theme-metrics-'+c.id" class="theme-card-metrics">
        <span v-for="source in themePlatforms" :key="source" class="theme-card-platform-row" :data-platform="source">
         <span class="theme-card-platform">{{platform(source)}}</span>
         <span v-for="[key,label] in themeMetrics" :key="key" class="theme-card-metric" :data-metric="key">
          <span class="theme-card-label">{{label}}</span><strong class="theme-card-value">{{number(themeCounts.get(c.id)?.[source]?.[key]??0)}}</strong>
         </span>
        </span>
       </span>
      </button>
     </article>
    </transition-group>
    <p v-else class="workspace-empty">{{themeQuery?'没有匹配的主题':'暂无主题'}}</p>
   </section>
  </template>
  <template v-else>
   <template v-if="!post">
    <section class="workspace-functions" aria-label="主题功能区">
    <div class="journey-topic-header function-wide">
     <div class="journey-topic-name"><el-button text aria-label="全部主题" title="全部主题" @click="backThemes"><ui-icon name="back"/></el-button><h1 ref="topicHeading" tabindex="-1" :title="title(topic)">{{title(topic)}}</h1></div>
     <el-button @click="settings">主题设置</el-button>
    </div>
    <div v-if="['posts','comments'].includes(view)" class="topic-collection-toolbar" aria-label="主题获取操作">
     <el-select v-if="accounts.length" v-model="parallel" aria-label="搜索平台范围" :disabled="running">
      <el-option value="both" label="小红书 + 抖音"/>
      <el-option v-if="eligible" value="single" :label="'仅'+platform(profile.platform)+' · '+profile.displayName"/>
      <el-option v-for="p in accounts.filter(p=>p.id!==profile?.id)" :key="'account:'+p.id" :value="'account:'+p.id" :label="'仅'+platform(p.platform)+' · '+p.displayName"/>
      <el-option v-for="p in eligible&&partners.length>1?partners:[]" :key="p.id" :value="p.id" :label="'双平台 · '+profile.displayName+' / '+p.displayName"/>
     </el-select>
     <el-button v-else @click="emit('navigate','accounts')">管理平台账号</el-button>
     <el-select v-if="view==='posts'&&accounts.length" v-model="searchOrder" class="topic-search-order" aria-label="获取帖子排序" :disabled="running">
      <el-option value="latest" label="最新发布"/>
      <el-option value="default" label="平台默认"/>
     </el-select>
     <div v-if="view==='posts'&&accounts.length" class="topic-customer-target">
      <label for="topic-customer-target">意向客户目标</label>
      <input id="topic-customer-target" v-model.number="customerTarget" type="number" min="1" step="1" :disabled="running" :aria-invalid="!validCustomerTarget" title="每轮累计新增的去重意向客户人数"/>
      <span aria-hidden="true">人</span>
     </div>
     <acquisition-action v-if="view==='posts'" type="primary" reason-label="获取帖子" :disabled-reason="searchReason" @click="search()"><ui-icon name="search"/>获取帖子</acquisition-action>
     <acquisition-action :type="view==='comments'?'primary':undefined" reason-label="更新评论" :disabled-reason="commentReason" @click="collectTopic"><ui-icon name="message"/>更新评论</acquisition-action>
    </div>
    </section>
    <acquisition-progress v-if="topicProgress" :job="topicProgress" :link-platforms="searchProfiles.filter(p=>access(p).readAllowed).map(p=>p.platform)" :author-choice="recoveryChoice" @search-author="searchAuthor" @import-original="showLinkForm" @stop="stop"/>
    <platform-pause-notice :state="state" :profiles="searchProfiles.filter(p=>!access(p).readAllowed)"/>
    <section class="workspace-functions journey-data-controls workspace-inline-scroll" aria-label="主题数据筛选" tabindex="0">
    <nav class="journey-tabs" aria-label="主题内容"><button v-for="[key,label,total] in tabEntries" :key="key" type="button" :aria-pressed="view===key" @click="switchView(key)">{{label}} <span class="journey-tab-count">{{number(total)}}</span></button></nav>
    <div v-if="view==='posts'||view==='history'" class="journey-filters" role="group" aria-label="筛选当前主题数据">
     <div v-if="view==='posts'" class="journey-query-filter"><el-input v-model="query" clearable placeholder="搜索帖子" aria-label="筛选帖子"/><el-select v-model="platformFilter" aria-label="帖子平台"><el-option value="all" label="全部平台"/><el-option value="xhs" label="小红书"/><el-option value="douyin" label="抖音"/></el-select></div>
     <el-select v-else v-model="recordKind" aria-label="获取记录类型"><el-option value="all" label="全部获取"/><el-option value="search" label="获取帖子"/><el-option value="comments" label="获取评论"/></el-select>
     <el-popover v-model:visible="dateOpen" transition="dealer-fade" role="dialog" trigger="click" placement="bottom-start" :width="332" popper-class="journey-date-popover">
      <template #reference><el-button text :type="start||end?'primary':undefined" :aria-expanded="dateOpen">日期筛选</el-button></template>
      <div class="journey-date-fields" role="group" aria-label="日期筛选选项" @keydown.esc="dateOpen=false">
       <el-select v-if="view==='posts'" v-model="dateField" aria-label="日期依据" :teleported="false"><el-option value="acquired" label="获取日期"/><el-option value="published" label="发布日期"/></el-select><span v-else>获取日期</span>
       <div class="journey-date-range">
        <label class="sr-only" for="journey-start-date">开始日期</label><el-date-picker data-business-date="true" id="journey-start-date" v-model="start" type="date" value-format="YYYY-MM-DD" placeholder="开始日期" aria-label="开始日期" :teleported="false"/>
        <span>至</span>
        <label class="sr-only" for="journey-end-date">结束日期</label><el-date-picker data-business-date="true" id="journey-end-date" v-model="end" type="date" value-format="YYYY-MM-DD" placeholder="结束日期" aria-label="结束日期" :teleported="false"/>
       </div>
       <div class="journey-date-shortcuts"><el-button text @click="shortcut(1)">今天</el-button><el-button text @click="shortcut(7)">近 7 天</el-button><el-button text @click="clearDates" :disabled="!start&&!end">全部日期</el-button></div>
       <p v-if="rangeError" class="journey-feedback error" role="alert">{{rangeError}}</p>
      </div>
     </el-popover>
    </div>
    <div v-show="view==='comments'||view==='customers'" ref="recordToolbar" class="journey-embedded-controls"></div>
    </section>
    <div v-if="batchId&&view==='posts'" class="journey-batch-summary"><span>本次获取 · {{time(batch?.startedAt)}} · {{batch?.postIds?.length||0}} 篇</span><el-button text @click="batchId=''">查看全部帖子</el-button></div>
    <section v-if="view==='posts'" class="journey-results workspace-data dealer-surface-in" aria-label="帖子数据">
     <div class="journey-table-scroll" ref="listRef" @scroll.passive="scrollPosts" tabindex="0" role="region" aria-label="主题帖子表格"><table class="journey-post-table" role="table"><thead role="rowgroup"><tr role="row"><dealer-sort-header :sort="postSort" column="time" label="发布时间"/><th scope="col">帖子</th><th scope="col">作者</th><dealer-sort-header :sort="postSort" column="ip" label="IP 属地"/><th scope="col" class="post-count">点赞</th><th scope="col" class="post-count">平台评论</th><th scope="col" class="post-count">已获取评论</th></tr></thead><transition-group tag="tbody" name="dealer-row" role="rowgroup"><tr role="row" v-for="p in pagedPosts" :key="p.id"><td role="cell" data-label="发布时间"><time class="post-date" :class="timeClass(postTimeValue(p))" :title="timeLabel(postTimeValue(p))" :datetime="dateTime(postTimeValue(p))"><span v-for="(part,i) in postLabel(p).split(' ')" :key="i">{{part}}</span></time></td><td role="cell" class="post-identity-cell"><post-identity :platform="p.platform"><a class="journey-post-title" :title="[p.title,p.contentCategory,...(p.keywords||[])].filter(Boolean).join(' · ')" :href="p.url" :data-post-id="p.id" @click.prevent="openOriginal(p)">{{(p.title||postPreview(postBody(p)))||'标题未获取'}}</a></post-identity></td><td role="cell" data-label="作者"><person-tools :show-id="true" field="name" :state="state" :call="call" :post="p" :compact="true" :profile-id="accountFor(p)?.id" @navigate="emit('navigate',$event)"/></td><td data-label="IP 属地">{{p.ipLocation||'—'}}</td><td role="cell" class="post-count" data-label="点赞">{{number(p.metrics?.likes)}}</td><td role="cell" class="post-count" data-label="平台评论">{{number(p.reportedComments)}}</td><td role="cell" class="post-count" data-label="已获取评论"><button class="text-link" :data-comments-for="p.id" :aria-label="'查看评论 · '+((p.title||postPreview(postBody(p)))||'帖子')" @click="openPost(p)">{{number(p.comments?.length||0)}}</button></td></tr></transition-group></table><div v-if="!posts.length" class="journey-empty"><ui-icon name="notebook"/><h2>{{allPosts.length?'没有符合条件的帖子':searchInTopic?'等待读取结果':'尚未获取帖子'}}</h2></div></div>
     <div class="journey-pagination"><span>{{posts.length}} 篇帖子</span><button v-if="incomingPosts" type="button" class="workspace-link" @click="showNewPosts">查看新帖子</button><el-select v-model="size" aria-label="每页帖子数"><el-option v-for="n in [10,20,50]" :value="n" :label="n+' 条'" :key="n"/></el-select><el-pagination v-model:current-page="page" :page-size="size" :total="readingTotal" :pager-count="5" layout="prev, pager, next"/></div>
    </section>
    <section v-if="view==='history'" class="workspace-data dealer-surface-in" aria-label="获取记录数据">
     <div class="workspace-table-scroll" tabindex="0" role="region" aria-label="获取记录表格">
      <table class="workspace-data-table" style="--workspace-table-min:740px">
       <thead><tr><dealer-sort-header :sort="historySort" column="time" label="获取时间"/><th scope="col">任务</th><th scope="col">状态</th><th scope="col">帖子</th><th scope="col">评论</th><th scope="col">已回复</th><th scope="col">明细</th></tr></thead>
       <transition-group tag="tbody" name="dealer-row"><tr v-for="r in pagedHistory" :key="r.id">
        <td><time>{{time(r.startedAt)}}</time></td><th scope="row">{{r.kind==='comments'?'获取评论':'搜索帖子'}}</th><td>{{status(r.status)}}</td>
        <td><button v-if="r.linked&&r.postIds?.length" class="text-link" type="button" @click="showBatch(r)">{{number(r.posts)}}</button><span v-else>{{number(r.posts)}}</span></td>
        <td><button v-if="r.commentRefs?.length" class="text-link" type="button" :title="r.addedComments?'本轮新增 '+number(r.addedComments)+' 条评论':undefined" @click="showBatchComments(r)">{{number(r.comments)}}</button><span v-else>{{number(r.comments)}}</span></td>
        <td><button v-if="r.replies" class="text-link" type="button" @click="showBatchComments(r,true)">{{number(r.replies)}}</button><span v-else>0</span></td>
        <td><details v-if="r.kind==='search'||r.message" class="workspace-disclosure"><summary>查看</summary>
         <table v-if="r.kind==='search'&&historyTrials(r).length" class="workspace-data-table" style="--workspace-table-min:330px" aria-label="本批搜索明细"><thead><tr><th scope="col">平台</th><th scope="col">关键词</th><th scope="col">结果</th></tr></thead><tbody><tr v-for="(trial,index) in historyTrials(r)" :key="index"><td>{{platform(trial.platform)}}</td><td>{{trial.query||trial.sourceLabel}}</td><td>{{[trial.outcome,trial.counts,trial.stored,trial.duration].filter(Boolean).join(' · ')}}<p v-if="trial.message&&(['skipped','failed','blocked'].includes(trial.status)||trial.reason==='work_permalink_unverified')">{{trial.message}}</p></td></tr></tbody></table>
         <p v-else-if="r.kind==='search'&&r.queries?.some(Boolean)">{{r.queries.filter(Boolean).join('、')}}</p>
         <p v-if="r.message">{{r.message}}</p>
        </details><span v-else>—</span></td>
       </tr></transition-group>
      </table>
      <p v-if="!historyRows.length" class="workspace-empty">暂无获取记录</p>
     </div>
     <div v-if="historyRows.length>historySize" class="workspace-data-footer"><el-pagination v-model:current-page="historyPage" :page-size="historySize" :total="historyRows.length" :pager-count="5" layout="prev, pager, next" aria-label="获取记录分页"/></div>
    </section>
    <template v-if="view==='comments'"><div v-if="batch" class="journey-batch-summary"><span>{{time(batch.startedAt)}} · {{onlyReplied?'已回复':'本次评论'}}</span><el-button text @click="switchView('history')">返回获取记录</el-button></div><acquisition-records v-if="recordToolbar" :toolbar-target="recordToolbar" :key="batchId+onlyReplied" :state="state" :call="call" :initial-campaign="topicId" :comments-only="true" @comment-post="selectedCommentPost=$event" :comment-refs="batch?(onlyReplied?batch.replyRefs:batch.commentRefs):null"/></template>
    <section v-if="view==='favorites'" class="favorites-list people-list workspace-data dealer-surface-in" aria-label="收藏用户数据">
      <div v-if="favorites.length" class="scroll-table" role="region" aria-label="收藏用户列表，可横向浏览" tabindex="0">
        <table><colgroup><col/><col/><col/><col/><col/><col/></colgroup>
          <thead><tr><dealer-sort-header :sort="favoriteSort" column="time" label="发布时间"/><th scope="col">平台</th><th scope="col">用户</th><th scope="col">公开账号</th><dealer-sort-header :sort="favoriteSort" column="ip" label="IP 属地"/><th scope="col">备注</th><th scope="col">操作</th></tr></thead>
          <tbody><template v-for="r in sortedFavorites" :key="r.key">
            <tr><td><time class="record-clock">{{r.comment?commentLabel(r.comment):postLabel(r.post)}}</time></td><td><platform-badge :platform="r.post.platform" :icon-only="true"/></td>
              <td><person-tools :show-id="true" field="name" :state="state" :call="call" :post="r.post" :comment="r.comment" :profile-id="accountFor(r.post)?.id"/></td>
              <td><span class="table-single-line" :title="publicHandle(state,r.post,r.comment)">{{publicHandle(state,r.post,r.comment)||'—'}}</span></td>
              <td>{{(r.comment||r.post).ipLocation||'—'}}</td><td><span class="favorite-note" :title="state.people[r.key]?.note">{{state.people[r.key]?.note||'—'}}</span></td>
              <td><person-tools field="actions" :compact="true" :state="state" :call="call" :post="r.post" :comment="r.comment" :profile-id="accountFor(r.post)?.id" :details-open="favoriteDetail===r.key" @details="favoriteDetail=favoriteDetail===r.key?'':r.key"/></td>
            </tr>
            <tr v-if="favoriteDetail===r.key"><td colspan="7"><person-tools field="details" :state="state" :call="call" :post="r.post" :comment="r.comment" :profile-id="accountFor(r.post)?.id" @details="favoriteDetail=''"/></td></tr>
          </template></tbody>
        </table>
      </div><el-empty v-else description="暂无收藏用户" :image-size="64"/>
    </section>
    <acquisition-records v-if="view==='customers'&&recordToolbar" ref="recordsView" :toolbar-target="recordToolbar" :state="state" :call="call" :initial-campaign="topicId" :customers-only="true" @navigate="emit('navigate',$event)" @phrases="emit('phrases',$event)"/>
   </template>
   <template v-else>
    <header class="workspace-functions post-detail-nav" aria-label="帖子详情操作">
     <div class="post-detail-location"><el-button text @click="backPosts"><ui-icon name="back"/>返回帖子</el-button><span>{{title(topic)}}</span></div>
     <div class="post-detail-actions">
      <el-button v-if="accountFor(post)&&access(post.platform).writeAllowed&&liked!=='confirmed'" text :disabled="running" @click="act('like',()=>call('social_like',{postId:post.id,profileId:accountFor(post).id,confirm:true}))"><ui-icon name="heart"/>{{liked?'核实点赞':'点赞'}}</el-button>
      <el-button v-if="post.url" @click="openOriginal(post)"><ui-icon name="link"/>打开原帖</el-button>
     </div>
    </header>
    <platform-pause-notice :state="state" :profiles="accountFor(post)?[accountFor(post)]:[]"/>
    <section class="workspace-data post-overview dealer-surface-in" aria-label="原帖详情">
     <header class="post-overview-head">
      <h1 ref="postTitle" class="post-overview-title" tabindex="-1">{{post.title||postPreview(postText)||'标题未获取'}}</h1>
      <div class="post-overview-meta">
       <platform-badge :platform="post.platform" :icon-only="true"/>
       <person-tools field="name" :compact="true" :state="state" :call="call" :post="post" :profile-id="accountFor(post)?.id"/>
       <time class="post-overview-time" :class="timeClass(postTimeValue(post))" :title="timeLabel(postTimeValue(post))" :datetime="dateTime(postTimeValue(post))">{{postTimeValue(post)?time(postTimeValue(post)):'发布时间未获取'}}</time>
       <person-tools class="post-overview-author-actions" field="actions" :compact="true" :state="state" :call="call" :post="post" :profile-id="accountFor(post)?.id" :details-open="postAuthorOpen" @details="postAuthorOpen=!postAuthorOpen"/>
      </div>
      <transition name="dealer-panel">
      <div v-if="postAuthorOpen" class="post-user-details">
       <div v-if="publicHandle(state,post)||post.ipLocation" class="post-user-fields"><span v-if="publicHandle(state,post)">公开账号 {{publicHandle(state,post)}}</span><span v-if="post.ipLocation">IP 属地 {{post.ipLocation}}</span></div>
       <person-tools field="details" :state="state" :call="call" :post="post" :profile-id="accountFor(post)?.id" @details="postAuthorOpen=false"/>
      </div>
      </transition>
     </header>
     <dl class="post-detail-metrics" aria-label="帖子指标">
      <div><dt>点赞</dt><dd>{{number(post.metrics?.likes)}}</dd></div>
      <div><dt>收藏</dt><dd>{{number(post.metrics?.favorites)}}</dd></div>
      <div><dt>平台评论</dt><dd>{{number(post.reportedComments)}}</dd></div>
      <div><dt>已获取评论</dt><dd>{{number(post.comments?.length||0)}}</dd></div>
     </dl>
     <div id="post-detail-body" class="post-overview-body" role="region" aria-label="作品正文">
      <p v-if="postExpanded||postIntro" ref="postBodyCopy">{{postExpanded?postText:postIntro}}</p>
      <p v-else-if="!postText" class="muted">暂无正文</p>
      <el-button v-if="postIntro!==postText" text type="primary" :aria-expanded="postExpanded" aria-controls="post-detail-body" @click="togglePostText">{{postExpanded?'收起正文':'展开正文'}}<ui-icon name="chevron"/></el-button>
     </div>
    </section>

    <section class="post-comments-area dealer-surface-in" aria-label="评论工作区">
     <header class="workspace-functions post-comments-toolbar" aria-label="帖子评论操作">
      <div class="post-comments-toolbar-heading">
       <h2>评论</h2>
       <div class="post-detail-actions">
        <el-button v-if="selected.length" @click="focusPostReply">处理已选 {{selected.length}} 条</el-button>
        <el-button v-if="job&&!job.progress" @click="stop">停止</el-button>
        <acquisition-action type="primary" :reason-label="post.comments?.length?'继续获取评论':'获取评论'" :disabled-reason="postCommentReason" @click="collect"><ui-icon name="message"/>{{post.comments?.length?'继续获取评论':'获取评论'}}</acquisition-action>
       </div>
      </div>
      <div class="post-comments-filters">
       <el-input v-model="commentQuery" placeholder="搜索评论或作者" aria-label="搜索帖子评论" clearable/>
       <el-radio-group v-model="commentScope" aria-label="评论处理范围">
        <el-radio-button value="all">全部</el-radio-button><el-radio-button value="pending">待回复</el-radio-button><el-radio-button value="replied">已回复</el-radio-button><el-radio-button v-if="selected.length||commentScope==='selected'" value="selected">已选</el-radio-button>
       </el-radio-group>
      </div>
      <p v-if="!topicProgress&&post.coverage?.message&&!['已读到本次可访问末页','尚未获取评论'].includes(post.coverage.message)" class="post-coverage" role="status">{{post.coverage.message}}</p>
     </header>
     <acquisition-progress v-if="topicProgress" :job="topicProgress" @stop="stop"/>
     <section class="workspace-data" aria-label="帖子评论数据">
      <div class="workspace-table-scroll post-detail-comment-scroll" ref="detailList" tabindex="0" role="region" aria-label="帖子评论表格">
       <table class="workspace-data-table post-detail-comment-table" role="table">
        <colgroup><col class="post-detail-date-col"/><col class="post-detail-select-col"/><col class="post-detail-author-col"/><col/><col class="record-region-col"/><col class="record-score-col"/><col class="post-detail-likes-col"/><col class="post-detail-type-col"/><col class="post-detail-status-col"/></colgroup>
        <thead role="rowgroup"><tr role="row"><dealer-sort-header :sort="commentSort" column="time" label="发布时间"/><th scope="col">选择</th><th scope="col">用户</th><th scope="col">评论内容</th><dealer-sort-header :sort="commentSort" column="ip" label="IP 属地"/><dealer-sort-header :sort="commentSort" column="score" label="意向度"/><th scope="col" class="workspace-count">点赞</th><th scope="col">类型</th><th scope="col">回复状态</th></tr></thead>
        <transition-group tag="tbody" name="dealer-row" role="rowgroup"><template v-for="c in pagedComments" :key="c.id">
         <tr role="row" class="post-detail-comment-row" :class="{selected:selectedIds.includes(c.id)}">
          <td class="post-detail-comment-date"><time class="record-clock" :class="timeClass(commentTime(c))" :title="c.time||timeLabel(commentTime(c))" :datetime="dateTime(commentTime(c))">{{commentLabel(c)}}</time></td>
          <td role="cell" class="post-detail-select"><el-checkbox :model-value="selectedIds.includes(c.id)" @update:model-value="selectComment(c,$event)" :aria-label="'选择 '+c.author+' 的评论'"/></td>
          <th scope="row" class="post-detail-comment-author">
           <person-tools :show-id="true" field="name" :compact="true" :state="state" :call="call" :post="post" :comment="c" :profile-id="accountFor(post)?.id"/>
           <person-tools field="actions" :compact="true" :state="state" :call="call" :post="post" :comment="c" :profile-id="accountFor(post)?.id" :details-open="commentAuthorOpen===c.id" @details="commentAuthorOpen=commentAuthorOpen===c.id?'':c.id"/>
          </th>
          <td role="cell" class="post-detail-comment-text"><blockquote v-if="parent(c)">{{parent(c).author}}：{{parent(c).text}}</blockquote><a class="text-link" :href="post.url" @click.prevent="locate(c)">{{c.text}}</a></td>
          <td>{{c.ipLocation||'—'}}</td><td>{{sourceScores.get(post.id+'|'+c.id)??'—'}}</td>
          <td role="cell" class="workspace-count" data-label="点赞">{{number(c.likes)}}</td>
          <td role="cell" data-label="类型">{{c.commentCategory||'未分析'}}</td>
          <td role="cell" data-label="回复状态">{{savedDraft(c)?status(savedDraft(c).status):'—'}}</td>
         </tr>
         <tr v-if="commentAuthorOpen===c.id" role="row" class="post-comment-user-details">
          <td role="cell" colspan="9"><div class="post-user-details">
           <div v-if="publicHandle(state,post,c)||c.ipLocation" class="post-user-fields"><span v-if="publicHandle(state,post,c)">公开账号 {{publicHandle(state,post,c)}}</span><span v-if="c.ipLocation">IP 属地 {{c.ipLocation}}</span></div>
           <person-tools field="details" :state="state" :call="call" :post="post" :comment="c" :profile-id="accountFor(post)?.id" @details="commentAuthorOpen=''"/>
          </div></td>
         </tr>
        </template></transition-group>
       </table>
       <p v-if="!comments.length" class="workspace-empty">{{post.comments?.length?'没有匹配的评论':'暂无评论'}}</p>
      </div>
      <div v-if="comments.length>commentPageSize" class="workspace-data-footer post-comments-pagination"><el-pagination v-model:current-page="commentPage" :page-size="commentPageSize" :total="comments.length" :pager-count="5" layout="prev, pager, next" aria-label="评论分页"/></div>
     </section>

     <transition name="dealer-panel">
     <aside v-if="replyComment" ref="postReplyPanel" class="workspace-data post-reply-card" aria-label="选中评论回复" tabindex="-1">
      <header class="post-reply-head">
       <h2>{{access(post.platform).writeAllowed?'回复评论':'本地回复草稿'}}</h2>
       <el-select v-if="selected.length>1" v-model="replyId" aria-label="当前处理的评论"><el-option v-for="c in selected" :value="c.id" :key="c.id" :label="c.author+' · '+postPreview(c.text)"/></el-select>
      </header>
      <div class="post-reply-grid">
       <blockquote class="post-reply-quote"><strong>{{replyComment.author}}</strong><p>{{replyComment.text}}</p></blockquote>
       <div class="post-reply-editor">
        <div class="post-reply-fields">
         <label v-if="replyAccounts.length>1">回复账号<el-select v-model="replyAccount" aria-label="帖子回复账号" :disabled="running"><el-option v-for="a in replyAccounts" :key="a.id" :value="a.id" :label="a.displayName"/></el-select></label>
         <label>回复风格<el-select v-model="styleId" aria-label="帖子回复风格" :disabled="running"><el-option v-for="s in styles" :key="s.id" :value="s.id" :label="s.name"/></el-select></label>
        </div>
        <label class="post-reply-text">回复内容<el-input :model-value="textFor(replyComment)" @update:model-value="setText(replyComment,$event)" type="textarea" :rows="4" maxlength="70" show-word-limit aria-label="选中评论的回复内容" :disabled="running||locked(replyComment)" placeholder="填写回复"/></label>
        <div class="post-detail-actions">
         <el-button :disabled="running||locked(replyComment)" @click="choosePhrase(replyComment)">选用话术</el-button>
         <el-button :disabled="running||!state.ai.configured||locked(replyComment)||!replyAccount" @click="generate(replyComment)">AI 起草</el-button>
         <el-button v-if="locked(replyComment)" :disabled="running" @click="verify(replyComment)">回查回复</el-button>
         <el-button v-else-if="access(post.platform).writeAllowed" type="primary" :disabled="running||!replyAccount||!textFor(replyComment).trim()" @click="confirmSend(replyComment)">{{isConfirming(replyComment)?'确认发送此条':'发送此条'}}</el-button>
        </div>
        <p v-if="isConfirming(replyComment)||savedDraft(replyComment)?.error" class="post-reply-status" role="status">{{isConfirming(replyComment)?'确认后发送当前回复。':savedDraft(replyComment)?.error}}</p>
       </div>
      </div>
     </aside>
     </transition>
    </section>
   </template>
  </template>
  <div v-if="message||(job&&!job.progress)" class="journey-feedback" :class="{error}" role="status"><business-text :text="job?.message||message"/></div>
  <el-dialog v-model="presetsOpen" aria-label="获客主题模板" title="获客主题模板" width="700px" class="journey-settings" :close-on-click-modal="false">
   <section class="workspace-data"><div class="workspace-table-scroll" tabindex="0" role="region" aria-label="获客主题模板表格">
    <table class="workspace-data-table"><thead><tr><th scope="col">模板</th><th scope="col">行业</th><th scope="col">关键词</th><th scope="col">操作</th></tr></thead>
     <tbody><tr v-for="preset in presets" :key="preset.id"><th scope="row">{{preset.name}}<span class="workspace-row-note">{{preset.goal}}</span></th><td>{{preset.industry}}</td><td>{{preset.queryCount}}</td><td><el-button :aria-label="'添加'+preset.name" :disabled="running||!!presetWorking||!!preset.existingId||!!addedPresets[preset.id]" @click="addPreset(preset)">{{preset.existingId||addedPresets[preset.id]?'已添加':presetWorking===preset.id?'添加中':'添加'}}</el-button></td></tr></tbody>
    </table>
   </div></section>
   <p class="preset-notice" role="status">{{presetNotice}}</p>
   <template #footer><el-button @click="presetsOpen=false">关闭</el-button></template>
  </el-dialog>
  <el-dialog v-model="dialog" :title="creating?'新建获客主题':'主题设置'" width="560px" :close-on-click-modal="false" class="journey-settings">
   <form v-if="creating" class="journey-topic-form" @submit.prevent="create">
    <label>主题名称<el-input v-model="topicForm.name" aria-label="主题名称" maxlength="80" placeholder="例如：创业合伙人" :disabled="running||created"/></label>
    <label>行业<el-select v-model="topicForm.industry" aria-label="主题行业" filterable allow-create default-first-option :disabled="running||created"><el-option v-for="n in ['创业','餐饮','美容院','商店','定制开发']" :label="n" :value="n" :key="n"/></el-select></label>
    <label>获客目标<el-input v-model="topicForm.goal" aria-label="获客目标" type="textarea" :rows="3" maxlength="600" placeholder="想找到哪些人，他们有哪些具体需求" :disabled="running||created"/></label>
    <el-button native-type="submit" type="primary" :disabled="running||created||!topicForm.industry.trim()||!topicForm.goal.trim()">{{created?'主题已创建':'创建主题并生成关键词'}}</el-button>
   </form>
   <form v-else-if="topic" id="journey-edit-topic" class="journey-topic-form" @submit.prevent="saveSettings">
    <label>主题名称<el-input v-model="editForm.name" aria-label="主题名称" maxlength="100" :disabled="running"/></label>
    <label>主题关键词<el-input v-model="editForm.keywords" type="textarea" aria-label="主题关键词" placeholder="每行一个关键词" :rows="4" :disabled="running"/></label>
    <label>本次关键词<el-select v-model="editForm.word" aria-label="搜索关键词" placeholder="自动选择或输入关键词" filterable allow-create default-first-option :disabled="running">
     <el-option value="" label="自动选择关键词"/>
     <el-option v-for="word in editKeywords" :key="word" :label="word" :value="word"/>
    </el-select></label>
    <label v-if="readsDouyin">评论读取方式<el-select v-model="editForm.engine" aria-label="读取方式" :disabled="running">
     <el-option :label="readsXhs?'小红书网页 · 抖音分页':'后台分页读取'" value="mediacrawler" :disabled="!state.collector?.available"/>
     <el-option :label="readsXhs?'双平台网页读取':'网页滚动读取'" value="browser"/>
    </el-select></label>
    <div class="journey-settings-actions">
     <acquisition-action text reason-label="从原帖链接获取" :disabled-reason="importReason" @click="showLinkForm">从原帖链接获取</acquisition-action>
     <el-button v-if="authorChoice" text :disabled="running" :title="(authorChoice.outsideTopic?'用已有原帖《':'从《')+authorChoice.title+'》的署名主页筛选「'+authorChoice.term+'」'" @click="dialog=false;searchAuthor(authorChoice)">作者主页内筛选「{{authorChoice.term}}」</el-button>
    </div>
   </form>
   <p v-if="message" class="journey-feedback" :class="{error}" role="status">{{message}}</p>
   <template #footer>
    <el-button @click="dialog=false">{{created?'完成':'关闭'}}</el-button>
    <el-button v-if="!creating" type="primary" native-type="submit" form="journey-edit-topic" :disabled="running||!editForm.name.trim()">保存</el-button>
   </template>
  </el-dialog>
  <el-dialog aria-label="从原帖链接获取" v-model="linkForm" title="从原帖链接获取" width="520px" @opened="urlInput?.focus()">
   <form id="journey-original-post" class="journey-topic-form" @submit.prevent="importLink">
    <label>官方原帖链接<el-input ref="urlInput" v-model="originalUrl" aria-label="官方原帖链接" placeholder="粘贴小红书笔记或抖音作品链接" maxlength="4096" :disabled="running"/></label>
    <span v-if="linkError" role="alert" class="error">{{linkError}}</span>
   </form>
   <template #footer>
    <el-button @click="linkForm=false">关闭</el-button>
    <acquisition-action type="primary" native-type="submit" form="journey-original-post" reason-label="读取原帖和评论" :disabled-reason="submitImportReason">读取原帖和评论</acquisition-action>
   </template>
  </el-dialog>
 </section>`
};
