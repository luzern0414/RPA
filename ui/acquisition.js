import {intentSentence} from './shared/record-order.mjs';
import {AcquisitionAction,acquisitionBusyReason,readScopeReason} from './shared/acquisition-actions.mjs';
window.dealerAcquisitionCustomerGroups = (customers, leads) => {
  const byLead = new Map();
  for (const customer of customers || []) {
    for (const id of customer.leadIds || []) byLead.set(id, customer);
  }
  const groups = new Map();
  for (const lead of leads) {
    const customer = byLead.get(lead.id);
    if (!customer) continue;
    if (!groups.has(customer.id)) groups.set(customer.id, {customer, records:[]});
    groups.get(customer.id).records.push(lead);
  }
  return [...groups.values()];
};

window.dealerScoresByComment = (customers,leads) => {
  const scores = new Map();
  for (const customer of customers||[]) {
    if (Number.isInteger(customer.intentScore)) for (const id of customer.leadIds||[]) scores.set(id,customer.intentScore);
  }
  return new Map((leads||[]).filter(lead=>scores.has(lead.id)).map(lead=>[lead.postId+'|'+lead.commentId,scores.get(lead.id)]));
};

window.AcquisitionWorkbench = {
  components:{AcquisitionAction,DealerSortHeader:window.DealerSortHeader},
  props: ['state', 'call', 'initialCampaign', 'customersOnly', 'commentsOnly', 'commentRefs', 'toolbarTarget'],
  emits: ['navigate', 'create-account', 'phrases', 'comment-post'],
  setup(props, {emit, expose}) {
    const {ref, reactive, computed, watch, watchEffect, nextTick} = Vue;
    const {timeClass,timeLabel,postTimeValue,commentTime,dateTime} = window.DealerPublishedTime.use();
    const industry = ref('');
    const goal = ref('');
    const planName = ref('');
    const addingPlan = ref(false);
    const campaignId = ref(props.initialCampaign||'');
    const tab = ref(props.commentsOnly?'comments':props.customersOnly?'leads':'posts');
    const section=ref(props.customersOnly?'回复评论':'获客计划'),styleId=ref(''),planCreated=ref(false);
    const styles=computed(()=>(props.state.replyStyles||[]).filter(s=>s.enabled!==false));
    function switchSection(value){section.value=value;if(value==='回复评论')switchTab('leads');else if(value==='获客记录')switchTab('posts');}
    const all = 'all';
    const defaults = {
      posts:{query:'', category:all, platform:all},
      comments:{query:'', category:all, postId:all},
      leads:{query:'', category:all, intent:all, status:all, platform:all}
    };
    const filters = reactive(Object.fromEntries(Object.entries(defaults).map(([key, fields]) => [key, {...fields}])));
    const filter = computed({get:() => filters[tab.value].query, set:value => {filters[tab.value].query = value;}});
    const hasFilters = computed(() => Object.entries(filters[tab.value]).some(([key, value]) =>
      key === 'query' ? Boolean(value.trim()) : value !== all));
    const clearFilters = (key = tab.value) => Object.assign(filters[key], defaults[key]);
    const expanded = ref('');
    const expandedCustomer = ref('');
    const forms = reactive({});
    let followupAnchor = null;
    const pageSize = reactive({posts:10, comments:10, leads:10});
    const pages = reactive({posts:1, comments:1, leads:1});
    const commentOrigin = ref('');
    const limit = ref(500);
    const engine = ref('mediacrawler'), access=p=>window.dealerPlatformAccess(props.state,p);
    const readEngine=p=>p?.platform==='xhs'?'browser':engine.value;
    const singleXhs=computed(()=>profile.value?.platform==='xhs'&&(parallelId.value==='single'||!props.state.profiles.some(p=>p.platform==='douyin'&&!p.temporary&&!p.archived)));
    const parallelId = ref('both');
    const settings = ref(false);
    const message = ref('');
    const exportState = reactive({pending:false,result:null,error:''});
    const error = ref(false);
    const busy = ref(false);
    const drafts = reactive({});
    const confirmation = ref(null);
    const resultPane = ref(null);
    const positions = {posts:0, comments:0, leads:0};
    const data = computed(() => props.state.acquisition || {campaigns:[], posts:[], leads:[], jobs:[]});
    const profile = computed(() => props.state.profiles.find(p => p.id === props.state.activeProfileId));
    const campaign = computed(() => data.value.campaigns.find(c => c.id === campaignId.value));
    const job = computed(() => data.value.jobs?.find(j=>j.campaignId===campaignId.value));
    const searches=computed(()=>[...(campaign.value?.searches||[])].reverse());
    const activeJob=computed(() => data.value.jobs?.find(j => ['queued','running'].includes(j.status)));
    const running = computed(() => busy.value || !!activeJob.value || (props.state.runs || []).some(r => r.status === 'running'));
    const eligible = computed(() => profile.value && !profile.value.archived && !profile.value.temporary && ['xhs', 'douyin'].includes(profile.value.platform));
    const partners = computed(() => eligible.value ? props.state.profiles.filter(p =>
      !p.archived && !p.temporary && ['xhs','douyin'].includes(p.platform) && p.platform !== profile.value.platform) : []);
    const platform = value => ({xhs:'小红书', douyin:'抖音', web:'普通网站'})[value] || '未知平台';
    const busyReason=computed(()=>{
      const theme=data.value.campaigns.find(c=>c.id===activeJob.value?.campaignId);
      return acquisitionBusyReason(activeJob.value,theme?.name)||
        (running.value?'工作区有任务正在运行，请等待任务结束':'');
    });
    const accountReason=computed(()=>eligible.value?'':'请先选择小红书或抖音账号');
    const searchReason=computed(()=>{
      if(busyReason.value||accountReason.value)return busyReason.value||accountReason.value;
      const other=partners.value.find(p=>parallelId.value==='both'||p.id===parallelId.value);
      const readers=other&&parallelId.value!=='single'?[profile.value,other]:[profile.value];
      return readScopeReason(readers,access,platform);
    });
    const importReason=computed(()=>busyReason.value||accountReason.value||readScopeReason([profile.value],access,platform));
    const {timestamp:timestampMs,chinese,postLabel:postTimeText,commentLabel:commentTimeText} = window.DealerPublishedTime;
    const time = value => chinese(timestampMs(value));
    const commentAuthorId = comment => comment?.author_identity_conflict?'':comment?.author_id || comment?.authorId || comment?.user_id || comment?.userId || comment?.uid || '';
    const commentAuthorURL = comment => comment?.author_url || comment?.authorURL || comment?.authorUrl || comment?.profile_url || comment?.profileUrl || '';
    const match = (value, query) => !query.trim() || String(value).toLowerCase().includes(query.trim().toLowerCase());
    const inCampaign = row => !campaignId.value || (row.campaignIds || []).includes(campaignId.value);
    const campaignPosts = computed(() => data.value.posts.filter(inCampaign).slice().sort((a,b)=>
      postTimeValue(b)-postTimeValue(a) || String(a.id||'').localeCompare(String(b.id||''))));
    const campaignLeads = computed(() => data.value.leads.filter(inCampaign));
    const campaignCustomers = computed(() => {
      // The API orders leads by original comment time, including deterministic ties and unknown times last.
      return window.dealerAcquisitionCustomerGroups(data.value.customers, campaignLeads.value).map(group => {
        group.records.sort((a,b)=>leadTime(b)-leadTime(a)||String(a.id||'').localeCompare(String(b.id||'')));
        const ids = new Set(group.records.map(l => l.id));
        const history = (group.customer.followups || []).filter(event => event.retiredSource ?
          !campaignId.value || (event.sourceCampaignIds || []).includes(campaignId.value) : !event.leadId || ids.has(event.leadId));
        return {...group, history:history.sort((a,b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))};
      }).sort((a,b)=>leadTime(b.records[0])-leadTime(a.records[0])||String(a.customer.id||'').localeCompare(String(b.customer.id||'')));
    });
    const selected = computed(() => campaignPosts.value.find(p => p.id === filters.comments.postId));
    const sorted = rows => [...(rows || [])].sort((a,b) => commentTime(b) - commentTime(a));
    const leadTime = lead => timestampMs(lead.commentPublishedAt||lead.commentTime)||0;
    const leadTimeText = lead => {
      const comment=commentIndex.value.get(lead.postId+'|'+lead.commentId);
      return comment ? commentTimeText(comment) : chinese(leadTime(lead),lead.commentTime||lead.commentPublishedAt);
    };
    const commentIndex=computed(()=>new Map(campaignPosts.value.flatMap(post=>(post.comments||[]).map(c=>[post.id+'|'+c.id,c]))));
    const sourceScores=computed(()=>window.dealerScoresByComment(data.value.customers,campaignLeads.value));
    const commentScore=(post,c)=>sourceScores.value.get(post.id+'|'+c.id);
    const customerAvatar=(customer,lead)=>customer.authorId ?
      '/api/people-avatar?'+new URLSearchParams({postId:lead.postId,commentId:lead.commentId}) : '';
    const customerTime=row=>leadTime(row.primary)||null;
    const customerRegion=row=>commentIndex.value.get(row.primary.postId+'|'+row.primary.commentId)?.ipLocation||row.customer.ipLocation;
    const customerSort=window.dealerRecordSort({
      time:customerTime,post:row=>postMap.value.get(row.primary.postId)?.title,comment:row=>row.primary.comment,
      score:row=>row.customer.intentScore,ip:customerRegion
    },{time:customerTime,reset:()=>{pages.leads=1;resetPosition('leads');}});
    const sortCommentTime=row=>commentTime(row.comment)||null;
    const commentSort=window.dealerRecordSort({time:sortCommentTime,ip:row=>row.comment.ipLocation,score:row=>commentScore(row.post,row.comment)},
      {time:sortCommentTime,reset:()=>{commentHead.value='';pages.comments=1;resetPosition('comments');}});
    const openLink=Vue.inject('openWorkspaceLink');
    const batchKeys=computed(()=>Array.isArray(props.commentRefs)?new Set(props.commentRefs.map(c=>c.postId+'|'+c.commentId)):null);
    const commentRows = computed(() => {
      const scope = filters.comments.postId === all ? campaignPosts.value : (selected.value ? [selected.value] : []);
      return scope.flatMap(post => (post.comments || []).filter(c=>!batchKeys.value||batchKeys.value.has(post.id+'|'+c.id)).map(comment => ({post, comment})))
        .sort((a,b) => commentTime(b.comment) - commentTime(a.comment) || String(a.post.id||'').localeCompare(String(b.post.id||'')) || String(a.comment.id||'').localeCompare(String(b.comment.id||'')));
    });
    const totalComments = computed(() => campaignPosts.value.reduce((n,p) => n + (p.comments?.length || 0), 0));
    const includes = (choice, value) => choice === all || choice === value;
    const categoryOf = {
      posts:p => p.contentCategory || '待分类', leads:l => l.customerCategory || '待分类',
      comments:row => row.comment.commentCategory || '待分析'
    };
    const candidates = {
      posts:computed(() => campaignPosts.value.filter(p => includes(filters.posts.platform, p.platform) &&
        match([p.title, ...(p.keywords || [])].join(' '), filters.posts.query))),
      comments:computed(() => commentRows.value.filter(({post,comment}) =>
        match([comment.text,comment.author,commentAuthorId(comment),comment.ipLocation,window.dealerPublicHandle(props.state,post,comment)].join(' '), filters.comments.query))),
      leads:computed(() => {
        const f = filters.leads, rows = [];
        for (const group of campaignCustomers.value) {
          const c = group.customer;
          if (!includes(f.status,c.status) || !includes(f.platform,c.platform)) continue;
          const identityMatches = match([c.author,c.publicAccount,c.authorId,c.xhsUserId,c.xhsNumber,c.douyinNumber,c.ipLocation].join(' '),f.query);
          const matches = group.records.filter(l => includes(f.intent,l.intent) &&
            (identityMatches || match([l.author,l.comment,l.need].join(' '),f.query)));
          if (matches.length) rows.push({...group, matches});
        }
        return rows;
      })
    };
    const posts = computed(() => candidates.posts.value.filter(row => includes(filters.posts.category,categoryOf.posts(row)))
      .sort((a,b)=>postTimeValue(b)-postTimeValue(a)||String(a.id||'').localeCompare(String(b.id||''))));
    const comments = computed(() => commentSort.sorted(candidates.comments.value.filter(row => includes(filters.comments.category,categoryOf.comments(row)))));
    const leads = computed(() => customerSort.sorted(candidates.leads.value.flatMap(group => {
      const matches = group.matches.filter(l => includes(filters.leads.category,categoryOf.leads(l)));
      return matches.length ? [{...group,primary:matches[0],matches}] : [];
    })));
    const lists = {posts, comments, leads};
    const count = computed(() => lists[tab.value].value.length);
    const total = computed(() => tab.value === 'posts' ? campaignPosts.value.length :
      tab.value === 'comments' ? (batchKeys.value?.size??totalComments.value) : campaignCustomers.value.length);
    const categoryName = {posts:'内容类型', comments:'评论类别', leads:'客户类别'};
    const categoryTotal = computed(() => candidates[tab.value].value.length);
    const categoryChoices = computed(() => {
      const key = tab.value, options = data.value.categoryOptions || {};
      const labels = options[key];
      const extra = key === 'comments' ? ['待分析'] : ['待分类'];
      const counts = new Map([...(labels || []), ...extra].map(label => [label, 0]));
      if (filters[key].category !== all) counts.set(filters[key].category, 0);
      for (const row of candidates[key].value) {
        const categories = key === 'leads' ? new Set(row.matches.map(categoryOf.leads)) : [categoryOf[key](row)];
        for (const category of categories) counts.set(category, (counts.get(category) || 0) + 1);
      }
      return Array.from(counts, ([label, number]) => ({label, number}));
    });
    const categoryState = computed(() => data.value.categorization || {});
    const showCategoryState = computed(() => categoryState.value.pendingPosts > 0 || categoryState.value.pendingLeads > 0 ||
      ['running','partial','unavailable','failed'].includes(categoryState.value.status));
    const postMap = computed(() => new Map(data.value.posts.map(p => [p.id, p])));
    const paged = key => computed(() => lists[key].value.slice((pages[key]-1)*pageSize[key], pages[key]*pageSize[key]));
    const pagedPosts = paged('posts'), pagedLeads = paged('leads');
    const commentHead=ref('');
    const commentKey=row=>row?row.post.id+'|'+row.comment.id:'';
    const collectingComments=computed(()=>props.commentsOnly&&data.value.jobs?.some(j=>j.status==='running'&&j.kind==='comments'&&j.campaignId===campaignId.value));
    watch([collectingComments,()=>commentKey(comments.value[0])],([active,first])=>{
      if(active&&first&&!commentHead.value)commentHead.value=first;
    },{immediate:true});
    const incomingComments=computed(()=>commentSort.aria('time')==='descending'&&commentHead.value?Math.max(0,comments.value.findIndex(row=>commentKey(row)===commentHead.value)):0);
    const visibleCommentTotal=computed(()=>comments.value.length-incomingComments.value);
    const pagedComments=computed(()=>{
      const offset=incomingComments.value+(pages.comments-1)*pageSize.comments;
      return comments.value.slice(offset,offset+pageSize.comments);
    });
    function showNewComments(){
      commentHead.value=collectingComments.value?commentKey(comments.value[0]):'';
      pages.comments=1;resetPosition('comments');
    }
    watch([filters.comments,()=>pageSize.comments,campaignId],()=>{commentHead.value=collectingComments.value?commentKey(comments.value[0]):'';});
    const opened = computed(() => expandedCustomer.value ? pagedLeads.value.find(row => row.customer.id === expandedCustomer.value) : null);
    const sourceLeads = computed(() => opened.value?.records || []);
    const parent = (post,c) => post?.comments?.find(r => r.id === (c.parent_id || c.thread_id) && r.id !== c.id);
    function safeURL(value,p) {
      try {
        const u = new URL(value);
        const root = {xhs:'xiaohongshu.com', douyin:'douyin.com'}[p];
        return root && u.protocol === 'https:' && !u.username && !u.password &&
          (u.hostname === root || u.hostname.endsWith('.'+root)) ? u.href : null;
      } catch { return null; }
    }
    const status = s => ({running:'进行中', empty:'没有结果',skipped:'已跳过',completed:'已完成', partial:'部分完成', limited:'达到上限', blocked:'等待处理', failed:'失败',
      cancelled:'已停止', interrupted:'上次中断', confirmed:'已核实发送', unknown:'待回查', sending:'待回查', prepared:'待确认'})[s] || '尚未发送';
    const targetKey = l => JSON.stringify([profile.value?.id, l.id, l.postId, l.commentId, l.platform, l.author, l.comment]);
    const textFor = l => drafts[targetKey(l)] ?? l.replyText ?? '';
    const locked = l => ['confirmed','unknown','sending'].includes(l.replyStatus) || (props.state.drafts || []).some(d =>
      d.commentId === l.commentId && d.profileId === profile.value?.id && ['confirmed','unknown','sending'].includes(d.status));
    const setDraft = (l,value) => {drafts[targetKey(l)] = value; confirmation.value = null;};
    function openPhrases(l) {
      if (locked(l)) return;
      confirmation.value = null;
      emit('phrases',{kind:'lead',id:l.id,profileId:profile.value?.id,targetKey:targetKey(l),author:l.author || '当前用户',
        comment:l.comment,post:postMap.value.get(l.postId)?.title||'',draft:textFor(l),limit:70});
    }
    function applyPhrase(target,text) {
      const lead = sourceLeads.value.find(l => l.id === target.id);
      if (tab.value !== 'leads' || !lead || locked(lead) || targetKey(lead) !== target.targetKey) return false;
      setDraft(lead,text);
      message.value = '话术已带回，可以继续编辑';
      error.value = false;
      return true;
    }
    expose({applyPhrase});
    async function switchTab(next) {
      if (tab.value === next) return;
      positions[tab.value] = resultPane.value?.scrollTop || 0;
      tab.value = next;
      confirmation.value = null;
      await nextTick();
      if (tab.value !== next || !resultPane.value) return;
      resultPane.value.scrollTop = positions[next];
      if (next === 'posts' && commentOrigin.value) {
        const from = Array.from(resultPane.value.querySelectorAll('[data-comments-for]'))
          .find(button => button.dataset.commentsFor === commentOrigin.value);
        from?.focus({preventScroll:true});
        commentOrigin.value = '';
      }
    }
    function viewComments(post) {
      commentOrigin.value = post.id;
      clearFilters('comments');
      filters.comments.postId = post.id;
      pages.comments = 1;
      positions.comments = 0;
      switchTab('comments');
    }
    async function act(fn) {
      if (running.value) return;
      busy.value = true;
      error.value = false;
      message.value = '正在处理';
      try { await fn(); } catch (e) { error.value = true; message.value = e.message; }
      finally { busy.value = false; }
    }
    const beginNewPlan = () => {
      if (running.value) return;
      planName.value='';
      industry.value='';planCreated.value=false;
      goal.value='';
      addingPlan.value=true;
      settings.value=true;
      error.value=false;
      message.value='';
    };
    const cancelNewPlan = () => {addingPlan.value=false;message.value='';error.value=false;};
    const plan = () => act(async () => {
      settings.value = true;
      const result = await props.call('campaign_plan',{industry:industry.value,goal:goal.value,name:planName.value.trim()});
      campaignId.value = result.id;
      planCreated.value=true;
      message.value = ''; addingPlan.value=false;
    });
    const search = query => !searchReason.value&&act(async () => {
      const result = await props.call('campaign_search',{campaignId:campaign.value.id,profileId:profile.value.id,
        scope:parallelId.value==='single'?'account':'both',...(!['single','both'].includes(parallelId.value)?{parallelProfileId:parallelId.value}:{}), ...(query ? {query} : {}),collect:true,identifyIntent:true,limit:limit.value,engine:singleXhs.value?'browser':engine.value});
      const items = result.platforms || [];
      message.value = items.length ? items.map(i => platform(i.platform)+' '+i.posts+' 篇 · '+status(i.status)).join('　/　')
        : result.blocked ? '请打开浏览器处理登录或验证' : '已找到 '+result.posts+' 篇作品';
    });
    const refine = () => act(async () => {
      await props.call('campaign_refine',{campaignId:campaign.value.id});
      message.value = '已根据本计划的结果补充关键词';
    });
    const collect = post => act(async () => {
      const reader = accountFor(post);
      if (!reader) throw Error('请先添加'+platform(post.platform)+'账号');
      await props.call('post_collect',{postId:post.id,profileId:reader.id,...(campaign.value?{campaignId:campaign.value.id}:{}),limit:limit.value,engine:readEngine(reader),identifyIntent:true});
      message.value = '本次读取已结束，读取范围见作品记录';
    });
    const analyze = post => act(async () => {
      const r = await props.call('post_analyze',{postId:post.id,...(campaign.value?{campaignId:campaign.value.id}:{})});
      message.value = '已分析 '+r.analyzed+' / '+r.total+' 条，待分析 '+r.pending+' 条';
    });
    const importCurrent = () => !importReason.value&&act(async () => {
      await props.call('post_collect_current',{profileId:profile.value.id,...(campaign.value ? {campaignId:campaign.value.id} : {}),limit:limit.value,engine:readEngine(profile.value),identifyIntent:true});
      message.value = '当前作品已保存，读取范围见作品记录';
    });
    function accountFor(post) {
      const accounts = props.state.profiles.filter(other => other.platform === post.platform && !other.archived && !other.temporary);
      return accounts.find(other => other.id === post.profileId) ||
        accounts.find(other => other.id === profile.value?.id) || accounts[0];
    }
    function open(post){const p=accountFor(post);if(p)return openLink({profileId:p.id,url:post.url});message.value='请先添加平台账号';error.value=true;}
    function locate(post,c){const p=post&&accountFor(post);if(p)return openLink({profileId:p.id,url:post.url,postId:post.id,commentId:c.id});}
    async function stop() {
      try { await props.call('collection_cancel',{}); message.value = '已请求停止，已读内容会保留'; }
      catch (e) { error.value = true; message.value = e.message; }
    }
    const draft = l => act(async () => {
      const target = targetKey(l);
      const r = await props.call('lead_draft',{leadId:l.id,styleId:styleId.value||profile.value?.replyStyleId||'natural',...(eligible.value&&profile.value.platform===l.platform?{profileId:profile.value.id}:{})});
      const current = sourceLeads.value.find(row => targetKey(row) === target);
      if (tab.value === 'leads' && current && !locked(current)) setDraft(current,r.text);
      message.value = '已按「'+r.categoryName+'」生成短回复，可继续修改';
    });
    const send = l => act(async () => {
      const r = await props.call('lead_send',{leadId:l.id,profileId:profile.value.id,text:textFor(l).trim(),confirm:true,styleId:styleId.value||profile.value.replyStyleId||'natural'});
      message.value = status(r.status);
    });
    const autoSend = l => act(async () => {
      const target = targetKey(l);
      const result=await props.call('lead_auto_reply',{leadId:l.id,profileId:profile.value.id,confirm:true,styleId:styleId.value||profile.value.replyStyleId||'natural'});
      if(result.text && targetKey(l) === target) setDraft(l,result.text);
      message.value=result.error||status(result.status);
    });
    const canReply = (l,automatic) => eligible.value && access(l.platform).writeAllowed && profile.value?.platform === l.platform && !locked(l) &&
      (automatic ? props.state.ai.configured && !opened.value?.customer.hasUnconfirmedReply && !opened.value?.customer.hasConfirmedReply &&
        !['暂不跟进','已回复'].includes(l.status) &&
        !['暂不跟进','已回复'].includes(opened.value?.customer.status) : Boolean(textFor(l).trim()));
    function confirmReply(l,automatic) {
      const current = sourceLeads.value.find(row => row.id === l.id);
      if (running.value || tab.value !== 'leads' || !current || targetKey(current) !== targetKey(l) || !canReply(current,automatic)) {
        confirmation.value = null;
        return;
      }
      const key = targetKey(current), text = textFor(current), previous = confirmation.value;
      if (!previous || previous.key !== key || previous.automatic !== automatic || previous.text !== text || previous.status !== current.status) {
        confirmation.value = {id:current.id, key, automatic, text, status:current.status};
        return;
      }
      confirmation.value = null;
      return automatic ? autoSend(current) : send(current);
    }
    watchEffect(() => {
      const target = confirmation.value;
      if (!target) return;
      const current = sourceLeads.value.find(row => row.id === target.id);
      if (tab.value !== 'leads' || !current || targetKey(current) !== target.key || textFor(current) !== target.text ||
          current.status !== target.status || !canReply(current,target.automatic)) confirmation.value = null;
    });
    function toggleCustomer(c) {
      followupAnchor = null;
      confirmation.value = null;
      if (!forms[c.id]) forms[c.id] = {text:'',status:'',score:undefined,pending:false,receipt:'',error:false,request:null};
      expandedCustomer.value = expandedCustomer.value === c.id ? '' : c.id;
    }
    function editFollowup(c,key,value) {
      followupAnchor = null;
      const form = forms[c.id];
      form[key] = value; form.request = null; form.receipt = ''; form.error = false;
    }
    function restoreFollowupPosition() {
      const anchor = followupAnchor;
      if (!anchor || tab.value !== 'leads' || expandedCustomer.value !== anchor.id || !anchor.button.isConnected) return;
      // A deliberate scroll takes precedence over the operation's layout anchor.
      if (Math.abs(anchor.pane.scrollTop-anchor.scrollTop)>1) {followupAnchor = null;return;}
      const delta = anchor.button.getBoundingClientRect().top-anchor.top;
      if (Math.abs(delta)>0.5) anchor.pane.scrollTop += delta;
      anchor.scrollTop = anchor.pane.scrollTop;
    }
    watch(() => data.value.customers, async () => {
      await nextTick();restoreFollowupPosition();
    }, {flush:'post'});
    async function saveFollowup(c,event) {
      const form = forms[c.id];
      if (!form || form.pending || opened.value?.customer.id !== c.id) return;
      const text = form.text.trim(), status = form.status && form.status !== c.status ? form.status : '';
      const score = form.score!==c.intentScore ? form.score : undefined;
      if (!form.request && !text && !status && score===undefined) return;
      const button = event?.currentTarget || resultPane.value?.querySelector('.customer-save-followup');
      followupAnchor = button && resultPane.value ? {id:c.id,button,pane:resultPane.value,
        top:button.getBoundingClientRect().top,scrollTop:resultPane.value.scrollTop} : null;
      form.request ||= {customerId:c.id, requestId:crypto.randomUUID(), ...(text ? {text} : {}), ...(status ? {status} : {}),
        ...(score===null ? {clearScore:true} : score===undefined ? {} : {score})};
      form.pending = true; form.receipt = '正在保存'; form.error = false;
      try {
        await props.call('customer_followup',form.request);
        form.text = ''; form.status = ''; form.score = undefined; form.request = null; form.receipt = '跟进记录已保存';
        message.value = form.receipt; error.value = false;
      } catch (e) {form.receipt = e.message; form.error = true;}
      finally {form.pending = false;await nextTick();restoreFollowupPosition();}
    }
    const eventName = event => event.identityChanged?'历史身份待核对':event.type==='score'&&event.score===null?'清除评分':
      ({note:'跟进备注',score:'意向评分',status:'状态变更',reply:'回复记录',legacy:'历史记录'})[event.type] || '跟进记录';
    const knownAccounts = computed(() => campaignCustomers.value.filter(group => group.customer.publicAccount).length);
    const readAccounts = (customer,event) => {
      const button = customer && event?.currentTarget;
      followupAnchor = button && resultPane.value ? {id:customer.id,button,pane:resultPane.value,
        top:button.getBoundingClientRect().top,scrollTop:resultPane.value.scrollTop} : null;
      return act(async () => {
        const args = customer ? {customerId:customer.id} : campaignId.value ? {campaignId:campaignId.value} : {};
        const result = await props.call('customer_accounts',args);
        message.value = (result.status==='cancelled'?'已停止，':'')+'已读取 '+result.resolved+' 位公开账号'+
          (result.missing?' · 未获取 '+result.missing+' 位':'')+(result.blocked?' · 待处理 '+result.blocked+' 位，请在内置浏览器处理平台提示':'');
        await nextTick();restoreFollowupPosition();
      });
    };
    const exportCustomers = async () => {
      if(exportState.pending)return;
      Object.assign(exportState,{pending:true,result:null,error:''});
      const args = campaignId.value ? {campaignId:campaignId.value} : {};
      for (const [key, value] of Object.entries(filters.leads)) {
        if (key === 'query') {if (value.trim()) args.query = value.trim();}
        else if (value !== all) args[key] = value;
      }
      const topic=props.customersOnly&&args.campaignId;
      if(topic)Object.assign(args,{format:'topic-table',...customerSort.selection()});
      try{
        const result=await props.call('customer_export',args);
        if(args.campaignId===(campaignId.value||undefined))exportState.result=result;
      }catch(error){exportState.error=error.message;}
      finally{exportState.pending=false;}
    };
    const exportLeads = () => act(async () => {
      const r = await props.call('lead_export',{}); message.value = '已导出 '+r.count+' 条 · '+r.path;
    });
    const categorize = () => act(async () => {
      const result = await props.call('acquisition_categorize',{});
      message.value = result?.message || '已更新分类进度';
    });
    watch(() => data.value.campaigns[0]?.id, id => {if (!campaignId.value && id) campaignId.value = id;},{immediate:true});
    watch(campaignId, () => {
      Object.assign(exportState,{result:null,error:''});
      expanded.value = ''; expandedCustomer.value = ''; commentOrigin.value = ''; confirmation.value = null;
      for (const key of Object.keys(filters)) {
        clearFilters(key);
        pages[key] = 1;
        positions[key] = 0;
      }
      if (resultPane.value) resultPane.value.scrollTop = 0;
    });
    function resetPosition(key) {
      followupAnchor = null;
      positions[key] = 0;
      if (key === tab.value && resultPane.value) resultPane.value.scrollTop = 0;
      if (key === 'leads') confirmation.value = null;
    }
    for (const key of Object.keys(filters)) {
      watch(filters[key], () => {pages[key] = 1; resetPosition(key);});
      watch(() => pages[key], () => resetPosition(key));
      watch(() => pages[key] > 1 ? lists[key].value.length : 0, length => {
        const last = Math.max(1, Math.ceil(length/pageSize[key]));
        if (pages[key] > last) pages[key] = last;
      });
    }
    watch(() => filters.comments.postId,id=>{if(props.commentsOnly)emit('comment-post',id===all?'':id);},{immediate:true});
    watch(() => profile.value?.id, () => {parallelId.value = 'both'; styleId.value=profile.value?.replyStyleId||'natural';confirmation.value = null;});
    watch(opened, row => {if (!row) expandedCustomer.value = '';});
    watch(partners, rows => {if (!['single','both'].includes(parallelId.value)&&!rows.some(p => p.id === parallelId.value)) parallelId.value = 'both';});
    watch(() => props.state.collector?.available, value => {engine.value = value ? 'mediacrawler' : 'browser';},{immediate:true});
    const expandedPerson=ref('');
    return {access,singleXhs,expandedPerson,publicHandle:window.dealerPublicHandle,section,styles,styleId,planCreated,switchSection,searches,industry,goal,planName,addingPlan,beginNewPlan,cancelNewPlan,campaignId,tab,filter,all,filters,hasFilters,clearFilters,pages,pageSize,expanded,limit,engine,parallelId,
      settings,message,error,confirmation,resultPane,data,profile,campaign,job,running,eligible,partners,platform,time,searchReason,importReason,
      locate,customerSort,customerRegion,customerAvatar,commentSort,commentScore, timeClass,timeLabel,postTimeValue,commentTime,dateTime,postTimeText,postPreview:window.dealerPostPreview,commentPreview:window.dealerCommentPreview,commentAuthorId,commentAuthorURL,commentTimeText,leadTime,leadTimeText,intentSentence,
      count,total,categoryName,categoryChoices,categoryTotal,categoryOf,categoryState,showCategoryState,categorize,commentOrigin,
      campaignPosts,campaignCustomers,posts,selected,comments,pagedComments,visibleCommentTotal,incomingComments,showNewComments,pagedPosts,pagedLeads,leads,totalComments,postMap,
      sorted,parent,safeURL,status,textFor,locked,setDraft,openPhrases,switchTab,viewComments,plan,search,refine,
      collect,analyze,importCurrent,accountFor,open,stop,draft,confirmReply,canReply,exportLeads,exportCustomers,exportState,knownAccounts,readAccounts,
      expandedCustomer,forms,toggleCustomer,editFollowup,saveFollowup,eventName};
  },
  template: `<section class="acquisition-page" aria-label="获客工作台">
  <nav v-if="!customersOnly&&!commentsOnly" class="acquisition-subnav" aria-label="获客业务"><button v-for="name in ['获客计划','回复评论','获客记录']" :key="name" :aria-pressed="section===name" @click="switchSection(name)">{{name}}</button></nav>
  <section v-if="!customersOnly&&!commentsOnly" class="acquisition-plan" aria-label="搜索条件">
    <div class="plan-selection">
      <div class="plan-field plan-picker">
        
        <el-select v-model="campaignId" aria-label="获客计划" :disabled="running||!data.campaigns.length" placeholder="尚无获客计划">
          <el-option v-for="c in data.campaigns" :key="c.id" :label="c.name || c.industry+' · '+c.goal" :value="c.id"/>
        </el-select>
      </div>
      <div class="plan-field scope-picker" v-if="eligible && campaign">
        
        <el-select v-model="parallelId" aria-label="搜索范围" :disabled="running">
          <el-option label="小红书 + 抖音" value="both"/>
          <el-option :label="'仅'+platform(profile.platform)+' · '+profile.displayName" value="single"/>
          <el-option v-for="p in partners" :key="p.id" :label="'双平台 · '+profile.displayName+' / '+p.displayName" :value="p.id"/>
        </el-select>
      </div>
      <div class="plan-buttons" v-show="section==='获客计划'">
        <el-button :disabled="running" @click="beginNewPlan"><ui-icon name="plus"/>新增计划</el-button>
        <acquisition-action v-if="campaign" type="primary" reason-label="开始搜索" :disabled-reason="searchReason" @click="search()"><ui-icon name="search"/>开始搜索</acquisition-action>
        <el-button v-if="campaign" :aria-expanded="settings" @click="settings=!settings">{{settings?'收起设置':'搜索设置'}}</el-button>
        <el-button v-if="!eligible" @click="profile?$emit('navigate','browser'):$emit('create-account')">{{profile?'打开浏览器':'添加账号'}}</el-button>
        <el-button v-if="campaign" :disabled="job?.status!=='running'" @click="stop">停止采集</el-button>
      </div>
    </div>
    <div v-show="section==='获客计划' && (settings || !campaign)" class="search-settings">
      <div v-if="addingPlan || !campaign" class="plan-fields plan-create-fields">
        <label>计划名称<el-input v-model="planName" aria-label="计划名称" maxlength="80" :disabled="running" placeholder="如：寻找餐饮创业合伙人"/></label>
        <label>行业<el-select v-model="industry" aria-label="行业" :disabled="running" filterable allow-create default-first-option placeholder="选择或输入行业">
          <el-option v-for="s in ['创业','餐饮','美容院','商店','定制开发']" :key="s" :label="s" :value="s"/>
        </el-select></label>
        <label class="goal-field">寻找的需求<el-input v-model="goal" aria-label="寻找的需求" maxlength="600" :disabled="running"/></label>
        <el-button type="primary" :disabled="running || planCreated || !goal.trim() || !industry.trim()" @click="plan">创建计划并生成关键词</el-button>
        <el-button v-if="addingPlan && campaign" :disabled="running" @click="cancelNewPlan">{{planCreated?'收起':'取消'}}</el-button>
      </div>
      <div v-if="campaign && !addingPlan" class="collection-toolbar">
        <label>每篇读取上限<el-select v-model="limit" aria-label="每篇读取上限" :disabled="running"><el-option v-for="n in [100,500,1000,3000]" :key="n" :value="n" :label="n+' 条'"/></el-select></label>
        <span v-if="singleXhs" class="reader-method">网页读取</span><el-select v-else v-model="engine" aria-label="读取方式" :disabled="running"><el-option :label="parallelId==='single'?'后台分页读取':'小红书网页 · 抖音分页'" value="mediacrawler" :disabled="!state.collector?.available"/><el-option label="网页滚动读取" value="browser"/></el-select>
        <acquisition-action reason-label="获取当前帖子评论" :disabled-reason="importReason" @click="importCurrent">获取当前帖子评论</acquisition-action>
      </div>
      <div v-if="campaign && !addingPlan" class="keyword-list" aria-label="检索关键词">
        <acquisition-action v-for="word in campaign.keywords" :key="word.query" :reason-label="word.query" :hint-text="word.reason"
          :disabled-reason="searchReason" @click="search(word.query)">{{word.query}}</acquisition-action>
        <el-button text :disabled="running||!campaignPosts.length" @click="refine">优化关键词</el-button>
      </div>

    </div>
    <div v-if="error || job?.status==='running' || ['failed','blocked','partial','empty'].includes(job?.status)" class="acquisition-feedback" :class="{error}" role="status">
      <span><business-text :text="job?.status==='running' ? job.message : message || (job ? status(job.status)+' · '+job.message : campaign?.warning || (campaign ? (eligible?'选择关键词或搜索作品。':'选择平台账号后即可搜索。') : '选择行业，生成第一组搜索词。'))"/></span>
      <span v-if="job?.error && !message"><business-text :text="job.error"/></span>
      <span v-for="p in (job?.platforms || [])" :key="p.profileId">{{platform(p.platform)}} {{p.posts || 0}} 篇 · {{status(p.status)}}<business-text :text="p.status==='blocked'||p.status==='failed'?' · '+p.message:''"/></span>
    </div>
  </section>
  <section v-if="section==='获客记录'" class="plan-history"><div class="wb-card-head"><h2>搜索记录</h2><span class="wb-muted">{{searches.length}} 次</span></div><div v-for="(r,i) in searches" :key="i" class="plan-history-row"><time>{{time(r.at||r.time||r.createdAt)}}</time><span>{{r.query||r.keyword||'关键词搜索'}} · {{r.posts??r.found??0}} 篇</span><span>{{status(r.status||'completed')}}</span></div><p v-if="!searches.length" class="wb-muted">此计划尚无搜索记录</p></section>
  <section class="acquisition-results" aria-label="搜索结果">
    <div v-if="!customersOnly&&!commentsOnly" class="results-toolbar">
      <div class="records-tabs" role="group" aria-label="结果视图">
        <button type="button" :aria-pressed="tab==='posts'" @click="switchTab('posts')">相关帖子 <span>{{campaignPosts.length}}</span></button>
        <button type="button" :aria-pressed="tab==='comments'" @click="switchTab('comments')">评论 <span>{{totalComments}}</span></button>
        <button type="button" :aria-pressed="tab==='leads'" @click="switchTab('leads')">意向用户 <span>{{campaignCustomers.length}}</span></button>
      </div>

    </div>
    <teleport :to="toolbarTarget||'body'" :disabled="!toolbarTarget">
    <div class="workspace-functions acquisition-functions" :class="{'journey-inline-records':toolbarTarget}" aria-label="获客结果功能">
      <div :key="tab" class="record-filters" :class="{'comment-filter-row':tab==='comments'}" role="group" :aria-label="({posts:'帖子',comments:'评论',leads:'意向用户'})[tab]+'筛选条件'">
        <el-input v-model="filter" aria-label="筛选当前列表" :placeholder="tab==='posts'?'筛选标题或关键词':tab==='comments'?'筛选评论或作者':'昵称、小红书号、抖音号或需求'" clearable/>
        <label class="filter-field">
          <el-select v-model="filters[tab].category" :aria-label="categoryName[tab]">
            <el-option :value="all" label="全部类别"/>
            <el-option v-for="c in categoryChoices" :key="c.label" :value="c.label" :label="c.label+'（'+c.number+'）'"/>
          </el-select>
        </label>
        <label v-if="tab!=='comments'" class="filter-field">
          <el-select v-model="filters[tab].platform" :aria-label="tab==='posts'?'帖子平台':'客户平台'">
            <el-option :value="all" label="全部平台"/><el-option v-for="p in ['xhs','douyin']" :key="p" :value="p" :label="platform(p)"/>
          </el-select>
        </label>
        <template v-if="tab==='comments'">
          <label class="filter-field filter-work">
            <el-select v-model="filters.comments.postId" aria-label="查看哪篇作品的评论" popper-class="work-options" fit-input-width filterable>
              <el-option :value="all" label="全部作品"/>
              <el-option v-if="filters.comments.postId!==all && !selected" :value="filters.comments.postId" label="已移出的作品（0 条）"/>
              <el-option v-for="p in campaignPosts" :key="p.id" :label="(postPreview(p.title||p.summary) || '查看作品')+'（'+(p.comments?.length || 0)+' 条）'" :value="p.id"/>
            </el-select>
          </label>
        </template>
        <template v-if="tab==='leads'">
          <label class="filter-field">
            <el-select v-model="filters.leads.status" aria-label="筛选跟进状态">
              <el-option :value="all" label="全部状态"/><el-option v-for="s in ['待跟进','已联系','已回复','暂不跟进']" :key="s" :value="s" :label="s"/>
            </el-select>
          </label>
          <label class="filter-field">
            <el-select v-model="filters.leads.intent" aria-label="需求判断">
              <el-option :value="all" label="所有意向"/><el-option v-for="s in ['明确需求','需要了解']" :key="s" :value="s" :label="s"/>
            </el-select>
          </label>
        </template>
        <el-button text class="clear-record-filters" :disabled="!hasFilters" @click="clearFilters()">清除筛选</el-button>
        <template v-if="tab==='comments'"><el-select v-model="pageSize[tab]" aria-label="每页条数" class="page-size" @change="pages[tab]=1"><el-option v-for="n in [10,20,50]" :key="n" :value="n" :label="n+' 条 / 页'"/></el-select><span class="match-count" role="status">匹配 {{count}} / {{total}} {{tab==='posts'?'篇帖子':tab==='comments'?'条评论':'位客户'}}</span></template>
      </div>
      <label v-if="tab==='leads'" class="reply-style-picker">本次回复风格<el-select v-model="styleId" aria-label="获客回复风格" :placeholder="styles.find(s=>s.id===(profile?.replyStyleId||'natural'))?.name||'自然简短'"><el-option v-for="s in styles" :key="s.id" :value="s.id" :label="s.name"/></el-select></label>
      <div v-if="tab!=='comments'||commentOrigin" class="result-summary">
        <el-select v-if="tab!=='comments'" v-model="pageSize[tab]" aria-label="每页条数" class="page-size" @change="pages[tab]=1"><el-option v-for="n in [10,20,50]" :key="n" :value="n" :label="n+' 条 / 页'"/></el-select><span v-if="tab!=='comments'" class="match-count" role="status">匹配 {{count}} / {{total}} {{tab==='posts'?'篇帖子':tab==='comments'?'条评论':'位客户'}}</span>
        
        <div v-if="tab==='leads'" class="customer-exports">
          <span class="customer-account-count">账号已获取 {{knownAccounts}}/{{campaignCustomers.length}}</span>
          <el-button :disabled="running||!campaignCustomers.length" @click="readAccounts()" aria-description="补齐本计划全部客户的小红书号和抖音号">读取平台账号</el-button>
          <el-button :loading="exportState.pending" :disabled="customersOnly?!campaign:!leads.length" @click="exportCustomers" aria-description="导出当前筛选下的全部客户">{{customersOnly?'导出 Excel':'导出客户表'}}</el-button>
          <el-tooltip v-if="!customersOnly" content="所有计划的线索，每条原评论一行" placement="top">
            <el-button text :disabled="running||!data.leads.length" @click="exportLeads" aria-description="保存所有计划的逐条线索为 CSV 表格">导出全部线索</el-button>
          </el-tooltip>
        </div>
        <div v-if="tab==='leads'&&(exportState.result||exportState.error)" class="customer-export-receipt" role="status">
          <span v-if="exportState.error">{{exportState.error}}</span>
          <template v-else>
            <span>已导出 {{exportState.result.count}} 位客户</span>
            <a v-if="exportState.result.downloadUrl" class="workspace-link" :href="exportState.result.downloadUrl" download>下载 Excel</a>
            <span v-else>{{exportState.result.path}}</span>
          </template>
        </div>
        
        <el-button v-if="tab==='comments' && commentOrigin" text @click="switchTab('posts')">返回帖子列表</el-button>
      </div>
      <div v-if="showCategoryState&&state.ai.configured" class="category-progress" role="status">
        
        <el-button text :disabled="running || categoryState.status==='running' || !state.ai.configured" @click="categorize">补充分类</el-button>
      </div>
    </div>
    </teleport>
    <div ref="resultPane" class="result-pane workspace-data" tabindex="0" role="region" aria-label="获客结果数据">
      <div v-if="tab==='posts'" class="post-list">
        <div v-if="!posts.length" class="acquisition-empty"><ui-icon name="search"/><h2>{{hasFilters?'没有匹配的帖子':'还没有相关帖子'}}</h2><p>{{hasFilters?'调整或清除筛选条件查看其他帖子。':'搜索后，这里会显示作品、原帖链接和已读评论数。'}}</p></div>
        <div v-if="posts.length" class="acquisition-table-scroll" role="region" aria-label="相关帖子列表，可横向浏览" tabindex="0">
          <table class="acquisition-table post-table" aria-label="相关帖子">
            <thead><tr><th>发表时间</th><th>原帖</th><th>类型</th><th>评论</th></tr></thead>
            <tbody v-for="post in pagedPosts" :key="post.id">
              <tr>
                <td><time :class="timeClass(postTimeValue(post))" :title="timeLabel(postTimeValue(post))" :datetime="dateTime(postTimeValue(post))">{{postTimeText(post)}}</time></td><td class="post-identity-cell"><post-identity :platform="post.platform"><a v-if="safeURL(post.url,post.platform)" :href="safeURL(post.url,post.platform)" @click.prevent="open(post)">{{postPreview(post.title||post.summary) || '查看原帖'}}</a><span v-else>{{postPreview(post.title||post.summary) || '未获取标题'}}</span></post-identity></td>
                
                <td><el-tag size="small" effect="plain" :type="categoryOf.posts(post)==='待分类'?'info':'primary'">{{categoryOf.posts(post)}}</el-tag></td>
                <td><div class="table-actions">
                  <el-button text :aria-expanded="expanded===post.id" @click="expanded=expanded===post.id?'':post.id">{{expanded===post.id?'收起评论':'查看评论'}} {{post.comments?.length||0}}</el-button>
                  <el-button text :disabled="running||!accountFor(post)" :aria-description="accountFor(post)?'使用 '+accountFor(post).displayName+' 读取':'请先添加'+platform(post.platform)+'账号'" @click="collect(post)">读取评论</el-button>
                </div></td>
              </tr>
              <tr v-if="post.analysisError || post.analysisProgress?.pending"><td colspan="4"><div class="analysis-note"><span>{{post.analysisProgress?'已分析 '+post.analysisProgress.analyzed+' / '+(post.analysisProgress.total-(post.analysisProgress.skipped||0))+' 条':'需求分析未完成'}}</span><el-button text :disabled="running||!state.ai.configured" @click="analyze(post)">继续分析</el-button></div></td></tr>
              <tr v-if="expanded===post.id"><td colspan="4"><div class="post-expanded">
                <p class="collection-note">{{post.coverage?.message || '尚未读取评论'}} · 主评论 {{post.coverage?.roots || 0}} 条 · 回复 {{post.coverage?.replies || 0}} 条<span v-if="post.reportedComments!=null"> · 平台显示 {{post.reportedComments}} 条</span><span v-if="post.keywords?.length"> · 关键词 {{post.keywords.join('、')}}</span></p>
                <article v-for="c in sorted(post.comments).slice(0,6)" :key="c.id" class="collected-comment">
                  <div class="comment-byline"><strong>{{c.author}}</strong><el-tag size="small" effect="plain" type="info">{{c.commentCategory || '待分析'}}</el-tag><time :class="timeClass(commentTime(c))" :title="timeLabel(commentTime(c))">{{commentTimeText(c)}}</time></div>
                  <blockquote v-if="parent(post,c)">{{parent(post,c).author}}：{{parent(post,c).text}}</blockquote><p><a href="#browser" @click.prevent="locate(post,c)">{{c.text}}</a></p>
                </article>
                <el-button :data-comments-for="post.id" @click="viewComments(post)">查看全部已读评论</el-button>
              </div></td></tr>
            </tbody>
          </table>
        </div>
        <el-pagination v-if="posts.length>pageSize.posts" v-model:current-page="pages.posts" :page-size="pageSize.posts" :total="posts.length" :pager-count="5" layout="prev, pager, next"/>
      </div>
      <div v-if="tab==='comments'" class="all-comments dealer-surface-in">
        
        <div v-if="!comments.length" class="acquisition-empty"><ui-icon name="message"/><h2>{{hasFilters?'没有匹配的评论':'还没有已读评论'}}</h2><p>{{hasFilters?'调整或清除筛选条件查看其他评论。':'读取作品评论后，这里会显示主评论和回复。'}}</p></div>
        <div v-if="comments.length" class="acquisition-table-scroll" role="region" aria-label="评论列表，可横向浏览" tabindex="0">
          <table class="acquisition-table comment-table" aria-label="相关评论">
            <colgroup><col class="comment-published"/><col class="comment-source"/><col class="comment-content"/><col class="comment-user"/><col class="handle-col"/><col class="location-col"/><col class="record-score-col"/><col class="category-col"/><col class="actions-col"/></colgroup>
            <thead><tr><dealer-sort-header :sort="commentSort" column="time" label="发布时间"/><th scope="col">原帖</th><th scope="col">评论内容</th><th scope="col">用户</th><th scope="col">公开账号</th><dealer-sort-header :sort="commentSort" column="ip" label="IP 属地"/><dealer-sort-header :sort="commentSort" column="score" label="意向度"/><th scope="col">类型</th><th scope="col">操作</th></tr></thead>
            <transition-group tag="tbody" name="dealer-row">
              <template v-for="{post,comment:c} in pagedComments" :key="post.id+'|'+c.id"><tr class="comment-row">
                <td><time :class="timeClass(commentTime(c))" :title="timeLabel(commentTime(c))" :datetime="dateTime(commentTime(c))"><span v-for="(part,i) in commentTimeText(c).split(/\\s+/)" :key="i">{{part}}</span></time></td>
                <td class="post-identity-cell"><post-identity :platform="post.platform"><a v-if="safeURL(post.url,post.platform)" class="table-post-preview" :title="post.title||post.summary" :href="post.url" @click.prevent="open(post)">{{postPreview(post.title||post.summary)||'原帖'}}</a><span v-else class="table-post-preview">{{postPreview(post.title||post.summary)}}</span></post-identity></td>
                <td class="table-comment-text">
                  <a class="table-body-preview" :title="c.text" :href="post.url" @click.prevent="locate(post,c)">{{commentPreview(c.text)}}</a>
                  <blockquote v-if="parent(post,c)" class="table-quote-preview" :title="parent(post,c).author+'：'+parent(post,c).text">{{commentPreview(parent(post,c).author+'：'+parent(post,c).text,36)}}</blockquote>
                </td>
                <td><person-tools :show-id="true" field="name" :state="state" :call="call" :post="post" :comment="c" :profile-id="accountFor(post)?.id"/></td>
                <td><span class="table-single-line" :title="publicHandle(state,post,c)">{{publicHandle(state,post,c)||'—'}}</span></td><td><span class="table-single-line" :title="c.ipLocation">{{c.ipLocation||'—'}}</span></td>
                <td>{{commentScore(post,c)??'—'}}</td><td><span class="comment-type" :title="c.commentCategory||'待分析'">{{c.commentCategory||'待分析'}}</span></td>
                <td><person-tools field="actions" :details-open="expandedPerson===post.id+'|'+c.id" @details="expandedPerson=expandedPerson===post.id+'|'+c.id?'':post.id+'|'+c.id" :compact="true" :state="state" :call="call" :post="post" :comment="c" :profile-id="accountFor(post)?.id"/></td>
              </tr><tr v-if="expandedPerson===post.id+'|'+c.id"><td colspan="9"><person-tools field="details" :state="state" :call="call" :post="post" :comment="c" :profile-id="accountFor(post)?.id" @details="expandedPerson=''"/></td></tr></template>
            </transition-group>
          </table>
        </div>
        <button v-if="incomingComments" type="button" class="workspace-link" @click="showNewComments">查看新评论</button>
        <el-pagination v-if="visibleCommentTotal>pageSize.comments" v-model:current-page="pages.comments" :page-size="pageSize.comments" :total="visibleCommentTotal" :pager-count="5" layout="prev, pager, next"/>
      </div>
      <div v-if="tab==='leads'" class="lead-list dealer-surface-in">
        <div v-if="!leads.length" class="acquisition-empty"><ui-icon name="users"/><h2>{{hasFilters?'没有匹配的客户':'尚无已识别的意向用户'}}</h2><p>{{hasFilters?'调整或清除筛选条件查看其他客户。':'读取评论后，可在这里查看客户、需求和来源留言。'}}</p></div>
        <div v-if="leads.length" class="customer-table-scroll" role="region" aria-label="客户表，可横向浏览" tabindex="0">
          <table class="customer-table" aria-label="意向客户表">
            <colgroup><col class="customer-time-col"/><col class="customer-name-col"/><col class="customer-post-col"/><col/><col class="customer-intent-col"/><col class="record-score-col"/><col class="record-region-col"/><col class="customer-handle-col"/><col class="customer-status-col"/></colgroup>
            <thead><tr><dealer-sort-header :sort="customerSort" column="time" label="发布时间"/><th scope="col">客户</th><dealer-sort-header :sort="customerSort" column="post" label="原帖"/><dealer-sort-header :sort="customerSort" column="comment" label="来源留言"/><th scope="col">意向</th><dealer-sort-header :sort="customerSort" column="score" label="意向度"/><dealer-sort-header :sort="customerSort" column="ip" label="IP 属地"/><th scope="col">公开账号</th><th scope="col">跟进状态</th></tr></thead>
            <tbody v-for="{customer:c,records,primary,history} in pagedLeads" :key="c.id">
              <tr class="customer-row" @click="toggleCustomer(c)"><td><time :class="timeClass(leadTime(primary))" :title="timeLabel(leadTime(primary))" :datetime="primary.commentPublishedAt || primary.commentTime"><span v-for="(part,i) in leadTimeText(primary).split(/\\s+/)" :key="i">{{part}}</span></time></td>
                <th scope="row"><div class="customer-identity">
                  <button type="button" class="customer-toggle" :aria-expanded="expandedCustomer===c.id" :aria-label="(expandedCustomer===c.id?'收起':'展开')+(c.author || '未提供昵称')+'的客户详情'" @click.stop="toggleCustomer(c)"><ui-icon name="chevron" :class="{expanded:expandedCustomer===c.id}"/></button>
                  <a v-if="safeURL(c.authorURL||primary.authorURL,c.platform)" class="customer-name text-link" :title="c.author" :href="c.authorURL||primary.authorURL" @click.stop.prevent="open({platform:c.platform,url:c.authorURL||primary.authorURL})">{{c.author||'客户'}}</a><span v-else class="customer-name" :title="c.author">{{c.author || '未提供昵称'}}</span>
                  <span class="record-avatar customer-record-avatar" aria-hidden="true"><ui-icon name="person"/><observed-avatar :src="customerAvatar(c,primary)"/></span>
                  <code v-if="c.authorId" class="record-user-id" :aria-label="'用户 ID '+c.authorId">{{c.authorId}}</code>
                </div></th>

                <td class="customer-source post-identity-cell"><post-identity :platform="c.platform">
                  <a v-if="safeURL(primary.sourceURL || postMap.get(primary.postId)?.url,primary.platform)" class="table-post-preview" :title="postMap.get(primary.postId)?.title" :href="safeURL(primary.sourceURL || postMap.get(primary.postId)?.url,primary.platform)" @click.stop.prevent="open({platform:primary.platform,url:primary.sourceURL || postMap.get(primary.postId)?.url})">{{postPreview(postMap.get(primary.postId)?.title) || '打开原帖'}}</a>
                  <span v-else class="table-post-preview">{{postPreview(postMap.get(primary.postId)?.title) || '未获取原帖'}}</span>
                </post-identity></td><td><a class="table-body-preview customer-source-text" :title="primary.comment" href="#browser" @click.stop.prevent="locate(postMap.get(primary.postId),{id:primary.commentId})">{{commentPreview(primary.comment)}}</a>

                </td>
                
                <td class="customer-intent">{{intentSentence(primary)}}</td>
                <td>{{c.intentScore??'—'}}</td><td>{{customerRegion({customer:c,primary})||'—'}}</td>
                <td><span class="customer-identifier table-single-line" :title="c.publicAccount">{{c.publicAccount || '—'}}</span></td>
                <td class="customer-status">{{c.hasUnconfirmedReply?'回复待回查':c.status}}</td>

              </tr>
              <tr v-if="expandedCustomer===c.id" class="customer-detail-row"><td colspan="9">
                <section class="customer-detail dealer-surface-in" :aria-label="(c.author || '该客户')+'的客户详情'">
                  <h3>客户信息与跟进</h3>
                  <div class="customer-account-tools"><span>{{platform(c.platform)}}号：{{c.publicAccount || '未获取'}}</span><el-button :disabled="running||forms[c.id].pending" :aria-label="'读取账号 · '+(c.author || '该客户')" @click="readAccounts(c,$event)">读取账号</el-button><span v-if="c.accountSource">账号读取时间 {{time(c.accountSource.observedAt)}}</span></div>
                  <p v-if="c.hasUnconfirmedReply" class="customer-unconfirmed">回复待回查</p>
                  <div class="customer-followup-form">
                    <label class="filter-field">跟进状态
                      <el-select :model-value="forms[c.id].status || c.status" aria-label="客户跟进状态" :disabled="forms[c.id].pending" @update:model-value="editFollowup(c,'status',$event)">
                        <el-option v-for="s in ['待跟进','已联系','暂不跟进']" :key="s" :label="s" :value="s"/>
                        <el-option v-if="c.status==='已回复'" label="已回复" value="已回复" disabled/>
                      </el-select>
                    </label>
                    <label class="filter-field customer-score">意向度
                      <el-input-number :model-value="forms[c.id].score===undefined?c.intentScore:forms[c.id].score" aria-label="意向度 0 至 100 分" :min="0" :max="100" :step="1" :precision="0" :controls="false" :disabled="forms[c.id].pending" @update:model-value="editFollowup(c,'score',$event??null)"/>
                    </label>
                    <label class="customer-note">跟进备注<el-input :model-value="forms[c.id].text" @update:model-value="editFollowup(c,'text',$event)" type="textarea" :rows="2" maxlength="1000" show-word-limit aria-label="客户跟进备注" placeholder="记录沟通情况或下一步安排" :disabled="forms[c.id].pending"/></label>
                    <el-button class="customer-save-followup" type="primary" :disabled="forms[c.id].pending || (!forms[c.id].request && !forms[c.id].text.trim() && (!forms[c.id].status || forms[c.id].status===c.status) && (forms[c.id].score===undefined || forms[c.id].score===c.intentScore))" @click="saveFollowup(c,$event)">保存跟进</el-button>
                  </div>
                  <p class="customer-receipt" :class="{error:forms[c.id].error}" role="status">{{forms[c.id].receipt}}</p>
                  <ol v-if="history.length" class="customer-history" aria-label="跟进历史"><li v-for="event in history" :key="event.id"><time :datetime="event.at">{{time(event.at)}}</time><span>{{eventName(event)}}</span><b v-if="event.status">{{event.status}}</b><b v-if="event.score!=null">{{event.score}} 分</b><span v-if="event.identityChanged">原客户 {{event.previousCustomerId}} · 原状态 {{event.historicalStatus || '未变更'}}</span><p v-if="event.text">{{event.text}}</p></li></ol>
                  <p v-else class="collection-note">暂无跟进记录</p>
                  <h3>来源留言 <span>{{records.length}}</span></h3>
        <article v-for="l in records" :key="l.id" class="lead-card" :data-lead-id="l.id" :aria-label="'来源留言 · '+(postPreview(postMap.get(l.postId)?.title) || l.author || '未提供昵称')">
          <div class="lead-heading"><a v-if="safeURL(l.authorURL,l.platform)" :href="l.authorURL" @click.prevent="open({platform:l.platform,url:l.authorURL})">{{l.author}}</a><strong v-else>{{l.author}}</strong><el-tag size="small" effect="plain" :type="categoryOf.leads(l)==='待分类'?'info':'primary'">{{categoryOf.leads(l)}}</el-tag><span class="status-tag">{{l.intent}}</span><span>{{platform(l.platform)}}</span>
            <span v-if="l.commentPublishedAt">原评论时间 <time :datetime="l.commentPublishedAt">{{time(l.commentPublishedAt)}}</time></span><span v-else>原评论时间未提供</span>
            <a v-if="safeURL(l.sourceURL || postMap.get(l.postId)?.url,l.platform)" :href="safeURL(l.sourceURL || postMap.get(l.postId)?.url,l.platform)" @click.prevent="open({platform:l.platform,url:l.sourceURL || postMap.get(l.postId)?.url})">查看原帖</a>
            </div>
          <p class="lead-need">{{intentSentence(l)}}</p><blockquote><a v-if="postMap.get(l.postId)" :href="postMap.get(l.postId).url" @click.prevent="locate(postMap.get(l.postId),{id:l.commentId})">{{l.comment}}</a><span v-else>{{l.comment}}</span></blockquote>
          <p v-if="l.quote && l.comment!==l.quote" class="collection-note">判断依据 · {{l.quote}}</p><p v-if="postMap.get(l.postId)" class="collection-note">来自《{{postPreview(postMap.get(l.postId).title)}}》</p>
          <label class="reply-label">回复草稿<el-input :model-value="textFor(l)" @update:model-value="setDraft(l,$event)" type="textarea" :rows="2" maxlength="70" show-word-limit :disabled="running||locked(l)" :aria-label="'给'+l.author+'的回复'" placeholder="回应这条评论里的具体问题"/></label>
          <div class="lead-actions">
            <el-button :disabled="running||locked(l)||!state.ai.configured" @click="draft(l)">生成短回复</el-button>
            <el-button :disabled="running||locked(l)" @click="openPhrases(l)">选用话术</el-button>
            <el-button type="primary" class="lead-send" :disabled="running||!canReply(l,false)" @click="confirmReply(l,false)">{{confirmation?.id===l.id && !confirmation.automatic?'确认发送':'发送回复'}}</el-button>
            <el-button :disabled="running||!canReply(l,true)" @click="confirmReply(l,true)">{{confirmation?.id===l.id && confirmation.automatic?'确认自动回复':'自动回复此条'}}</el-button>
          </div>
          <div class="lead-confirm" role="status"><template v-if="confirmation?.id===l.id"><span>{{profile?.name}} 将{{confirmation.automatic?'按原评论重新写一句并发送':'发送当前草稿'}}</span><button type="button" @click="confirmation=null">取消</button></template><span v-else>{{status(l.replyStatus)}}</span></div>
        </article>
                </section>
              </td></tr>
            </tbody>
          </table>
        </div>
        <el-pagination v-if="leads.length>pageSize.leads" v-model:current-page="pages.leads" :page-size="pageSize.leads" :total="leads.length" :pager-count="5" layout="prev, pager, next"/>
      </div>
    </div>
  </section>
</section>`
};
