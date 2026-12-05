import fs from 'node:fs/promises';
import path from 'node:path';

const topics = [
 ['美容门店', ['美容院预约', '美业会员卡 次卡']],
 ['餐饮门店', ['咖啡店 会员储值', '餐厅预订与排队']],
 ['创业合作', ['技术合伙人', '找创业项目合伙人']],
 ['服装零售', ['服装开单＋会员', '连锁门店 库存调拨']],
 ['仓储物流', ['仓库管理 WMS', '快递运单追踪']],
 ['制造业', ['车间报工 MES', '设备点检与维修']],
 ['工程服务', ['装修项目报价', '工程进度验收']],
 ['企业销售', ['ＣＲＭ 客户回访', '外贸询盘客户跟进']],
 ['物业管理', ['物业报修工单', '写字楼访客登记']],
 ['体育培训', ['健身房团课预约', '游泳馆 次卡+计时']],
 ['教育机构', ['培训机构排课', '教务系统 学员签到']],
 ['家政服务', ['上门保洁预约', '月嫂档期管理']],
 ['宠物服务', ['宠物医院预约', '宠物寄养 宠物档案']],
 ['汽修门店', ['汽车维修工单', '洗车店 🧼 储值会员']],
 ['内容运营', ['短视频 内容排期', '内容素材库（图片、文案）']],
 ['财务与人事', ['电子发票 进项抵扣', '人事考勤 远程办公']]
];

const cases = topics.flatMap(([topic, queries]) => queries.map(query => ({topic, query, kind:'match'})));
for (const [kind, words] of [
 ['empty', ['夜间花店库存核销', '海岛剧团器材租借', '老城文创样本编号 Q100', '领养回访试点校验']],
 ['unmatched', ['AI 客服售后', '跨境仓库退货', '血压记录设备采购', '停车场无感缴费']],
 ['pending', ['审批流 报表滞后', 'POS 收银支付等待']]
]) for (const query of words) cases.push({topic:'结果页异常', query, kind});

const profiles = {xhs:'local-red', douyin:'local-video'};

function expectedIds({kind, id, platform}) {
 if (kind !== 'match') return [];
 return [1,2,3,4,5].map(offset => {
  const key = String(id * 100 + offset);
  return platform === 'xhs' ? 'xhs:a913'+key.padStart(20,'0') : 'douyin:8520'+key.padStart(15,'0');
 });
}

function percentile(values, ratio) {
 const ordered=values.filter(Number.isFinite).sort((a,b)=>a-b);
 return ordered[Math.ceil(ordered.length*ratio)-1]??null;
}

export function searchGroups() {
 const all=cases.map((entry,index)=>({...entry,id:index+1,delay:[0,90,180,290][index%4]}));
 const groups=[];
 for(let start=0;start<all.length;start+=6) groups.push(all.slice(start,start+6));
 return groups;
}

export async function runSearchMatrix(app, dataDir, scenarios) {
 const replays = scenarios.filter(entry => entry.kind === 'match' && entry.id<=12).map(entry => ({...entry, replay:true}));
 const schedule = [...scenarios, ...replays].flatMap(entry => Object.entries(profiles).map(([platform, profileId]) => ({...entry, platform, profileId})));
 const setup = await app.evaluate(async ({app}, scenarios) => {
  const {browser, service, store, nativeSearchFixture} = globalThis.rpaTest;
  const campaigns = {};
  for (const {topic, query} of scenarios) {
   if (campaigns[topic]) continue;
   const plan = await service.call('campaign_plan', {name:topic, industry:topic, goal:query});
   campaigns[topic] = plan.id;
  }
  const config = service.config.acquisition;
  const prior = {browserReady:browser.config.acquisition.searchReadyTimeoutMs, cooldown:config.searchFailureCooldownMs};
  browser.config.acquisition.searchReadyTimeoutMs = 1800;
  const metrics = {samples:0,peakKiB:0};
  const sample = () => {
   const kib = app.getAppMetrics().reduce((sum, process) => sum + process.memory.workingSetSize,0);
   metrics.peakKiB = Math.max(metrics.peakKiB, kib);
   metrics.samples++;
   return kib;
  };
  nativeSearchFixture.memory = {metrics, sample, timer:setInterval(sample,500)};
  sample();
  config.searchFailureCooldownMs = 0;
  nativeSearchFixture.modes.matrix = new Map(scenarios.map(entry => [entry.query, entry]));
  nativeSearchFixture.modes.matrixRequests = [];
  return {prior, campaigns, file:store.file};
 }, scenarios);
 const elapsed = [], first = [], failures = [], counts = {};
 let uniqueStoredPosts = 0, platformSearches = 0, failureCount = 0, added = 0, replayAdded = 0, verified = 0, memory;
 const budgetMiB=Number(process.env.DEALER_TEST_MEMORY_MIB||1024);
 if (!Number.isFinite(budgetMiB)||budgetMiB<=0) throw new Error('无效的测试内存预算');
 try {
  if (path.dirname(setup.file) !== dataDir) throw new Error('回读目录与隔离工作台不一致');
  for (const [index, scenario] of schedule.entries()) {
   const {topic, query, kind, platform, profileId} = scenario;
   const campaignId = setup.campaigns[topic];
   const requestId = `matrix-${index+1}`;
   const call = await app.evaluate(async (_electron, {campaignId, profileId, query, requestId}) => {
    const {service, store, nativeSearchFixture} = globalThis.rpaTest;
    const requests = nativeSearchFixture.modes.matrixRequests;
    const before = requests.length, started = Date.now();
    let status, error;
    try {
     const batch = await service.call('campaign_search', {campaignId, profileId, query, requestId, scope:'account',
      collect:false, identifyIntent:false, engine:'browser'});
     status = batch.status;
    } catch (e) { error = e.code || e.message; }
    const job = store.data.acquisition.jobs.find(row => row.requestId === requestId);
    return {batchId:job?.id, status:status ?? job?.status, error, started, elapsedMs:Date.now()-started,
     memoryKiB:nativeSearchFixture.memory.sample(), requests:requests.slice(before)};
   }, {campaignId, profileId, query, requestId});
   if (call.memoryKiB>budgetMiB*1024) throw new Error(`Electron 工作集超出 ${budgetMiB} MiB，关闭隔离实例`);
   const {acquisition} = JSON.parse(await fs.readFile(setup.file, 'utf8'));
   const record = acquisition.history.find(row => row.id === call.batchId);
   const campaign = acquisition.campaigns.find(row => row.id === campaignId);
   const samples = campaign.searches.filter(row => row.batchId === call.batchId);
   const ids = (record?.postIds || []).toSorted();
   const saved = acquisition.posts.filter(post => ids.includes(post.id) && post.platform === platform && post.campaignIds.includes(campaignId));
   const branches = record?.platforms || [], branch = branches[0];
   const firstMs = branch?.firstPostAt ? Date.parse(branch.firstPostAt)-call.started : null;
   const desired = expectedIds(scenario);
   const status = kind === 'match' ? 'completed' : kind === 'pending' ? 'failed' : 'empty';
   const sampleStatus = kind === 'match' ? 'completed' : kind === 'pending' ? 'failed' : kind;
   const issues = [];
   if (call.status !== status || record?.status !== status || branch?.status !== status || branch?.session !== 'ready') issues.push('status');
   if (branches.length !== 1 || branch?.platform !== platform || record?.profileIds?.length !== 1 || record.profileIds[0] !== profileId) issues.push('platform');
   if (JSON.stringify(ids) !== JSON.stringify(desired) || record?.posts !== desired.length || saved.length !== desired.length) issues.push('originals');
   if (record?.added !== (scenario.replay ? 0 : desired.length)) issues.push('deduplication');
   if (samples.length !== 1 || samples[0].platform !== platform || samples[0].query !== query || samples[0].status !== sampleStatus) issues.push('history');
   if ((kind === 'pending' && (branch?.failureCode !== 'search_not_ready' || call.error !== 'search_not_ready')) || (kind !== 'pending' && call.error)) issues.push('error');
   if (JSON.stringify(call.requests) !== JSON.stringify([[query, platform]])) issues.push('submitted query');
   if (desired.length && (!Number.isFinite(firstMs) || firstMs < 0 || firstMs > call.elapsedMs)) issues.push('first post timing');
   if (issues.length) {
    failureCount++;
    if (failures.length<12) failures.push({query,platform,replay:!!scenario.replay,issues,status:call.status,error:call.error});
   }
   counts[sampleStatus]=(counts[sampleStatus]||0)+1;
   elapsed.push(call.elapsedMs);if (firstMs!==null) first.push(firstMs);
   uniqueStoredPosts=acquisition.posts.length;
   platformSearches+=call.requests.length;verified+=saved.length;added+=record?.added||0;
   if(scenario.replay) replayAdded+=record?.added||0;
   if ((index+1)%12 === 0) console.log(`搜索矩阵 ${index+1}/${schedule.length}，异常 ${failureCount}`);
  }
 } finally {
  memory=await app.evaluate((_electron, prior) => {
   const {browser,service,nativeSearchFixture} = globalThis.rpaTest;
   browser.config.acquisition.searchReadyTimeoutMs=prior.browserReady;
   service.config.acquisition.searchFailureCooldownMs=prior.cooldown;
   const {metrics,timer}=nativeSearchFixture.memory;
   clearInterval(timer);delete nativeSearchFixture.memory;
   delete nativeSearchFixture.modes.matrix;
   delete nativeSearchFixture.modes.matrixRequests;
   return {samples:metrics.samples, peakWorkingSetMiB:Math.round(metrics.peakKiB/1024)};
  }, setup.prior);
 }
 return {summary:{mode:'serial-account', topics:topics.length, keywords:scenarios.length, replays:replays.length*2,
  batches:elapsed.length, platformSearches, uniqueStoredPosts, verified, added, replayAdded, counts, memory,
  elapsedMs:{p50:percentile(elapsed,.5),p95:percentile(elapsed,.95)}, firstPostMs:{p50:percentile(first,.5),p95:percentile(first,.95)},
  failures:failureCount}, failures, elapsed, first};
}

export function summarizeGroups(groups) {
 const result={mode:'serial-account',topics:topics.length,keywords:cases.length,batches:0,platformSearches:0,
  uniqueStoredPosts:0,verified:0,added:0,replays:0,replayAdded:0,failures:0,counts:{},memory:{samples:0,peakWorkingSetMiB:0}};
 for(const {summary:s} of groups){
  for(const key of ['batches','platformSearches','uniqueStoredPosts','verified','added','replays','replayAdded','failures'])result[key]+=s[key];
  for(const [status,n] of Object.entries(s.counts))result.counts[status]=(result.counts[status]||0)+n;
  result.memory.samples+=s.memory.samples;
  result.memory.peakWorkingSetMiB=Math.max(result.memory.peakWorkingSetMiB,s.memory.peakWorkingSetMiB);
 }
 for(const [key,field] of [['elapsedMs','elapsed'],['firstPostMs','first']]){
  const times=groups.flatMap(g=>g[field]);result[key]={p50:percentile(times,.5),p95:percentile(times,.95)};
 }
 return {summary:result, failures:groups.flatMap(group=>group.failures)};
}
