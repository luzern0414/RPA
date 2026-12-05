window.AutomationSettings={props:['state','call'],setup(props){
 const {ref,reactive,computed}=Vue;
 const editing=ref(false),busy=ref(false),error=ref(''),message=ref('');
 const defaults=()=>({name:'',profileId:props.state.activeProfileId||'',campaignId:'',mode:'interval',intervalSeconds:300,time:'09:00',search:true,reply:false,send:false,audience:'intent',styleId:props.state.automation?.styleId||'natural',duplicate:'refresh',commentLimit:500,replyLimit:10,query:'',enabled:false});
 const form=reactive(defaults()),accounts=computed(()=>props.state.profiles.filter(p=>!p.archived&&!p.temporary&&p.platform!=='web'));
 const accessFor=id=>window.dealerPlatformAccess(props.state,accounts.value.find(p=>p.id===id));
 const formAccess=computed(()=>accessFor(form.profileId));
 const runnable=t=>Boolean(t.profileId)&&(!t.search||accessFor(t.profileId).readAllowed)&&(!t.send||accessFor(t.profileId).writeAllowed);
 Vue.watch(()=>[form.profileId,formAccess.value.writeAllowed],()=>{if(!formAccess.value.writeAllowed)form.send=false;});
 function edit(t){for(const k of Object.keys(form))delete form[k];Object.assign(form,defaults(),t||{});if(!formAccess.value.writeAllowed)form.send=false;editing.value=true;error.value='';}
 async function act(name,args){if(name==='automation_cancel'){try{await props.call(name,args);message.value='已请求停止';}catch(e){error.value=e.message;}return;}if(busy.value)return;busy.value=true;error.value='';message.value='';try{const r=await props.call(name,args);message.value=name==='automation_run'?({completed:'本轮已完成',failed:'本轮失败',cancelled:'已停止'})[r.status]||'已结束':'已保存';return r;}catch(e){error.value=e.message;}finally{busy.value=false;}}
 async function save(){if(!formAccess.value.writeAllowed)form.send=false;const r=await act('automation_save',{task:JSON.stringify(form)});if(r)editing.value=false;}
 const time=v=>v?new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
 return {accessFor,formAccess,runnable,editing,busy,error,message,form,accounts,edit,act,save,time};
},template:`<section class="automation-settings"><template v-if="!editing">
 <header class="workspace-functions" aria-label="定时任务操作"><h2>自动化任务</h2><el-button type="primary" @click="edit()">新建任务</el-button></header>
 <section class="workspace-data" aria-label="定时任务数据"><div class="workspace-table-scroll" tabindex="0" role="region" aria-label="定时任务表格">
  <table class="workspace-data-table" style="--workspace-table-min:820px"><thead><tr><th scope="col">任务</th><th scope="col">账号</th><th scope="col">周期</th><th scope="col">执行内容</th><th scope="col">下次运行</th><th scope="col">启用</th><th scope="col">操作</th></tr></thead>
   <tbody><tr v-for="t in state.automation?.tasks||[]" :key="t.id">
    <th scope="row"><button type="button" class="text-link" @click="edit(t)">{{t.name}}</button></th><td>{{state.profiles.find(p=>p.id===t.profileId)?.displayName||'—'}}</td><td>{{t.mode==='continuous'?'连续':t.mode==='daily'?'每天 '+t.time:'间隔 '+t.intervalSeconds+' 秒'}}</td>
    <td>{{[t.search?'搜索并获取评论':'',t.reply?(t.send?(accessFor(t.profileId).writeAllowed?'自动回复':'发送已停用'):'生成草稿'):''].filter(Boolean).join(' · ')||'—'}}<p v-if="t.error" class="error">{{t.error}}</p></td><td>{{t.enabled?time(t.nextRun):'—'}}</td>
    <td><el-switch :model-value="t.enabled" :disabled="busy||(!t.enabled&&!runnable(t))" @change="act('automation_toggle',{taskId:t.id,enabled:$event})" :aria-label="t.name+'启用'"/></td>
    <td><div class="workspace-cell-tools"><el-button link :disabled="busy||!runnable(t)" @click="act('automation_run',{taskId:t.id})">执行一轮</el-button><el-button link @click="act('automation_cancel',{taskId:t.id})">停止</el-button><el-button link :disabled="busy" @click="act('automation_remove',{taskId:t.id})">删除</el-button></div></td>
   </tr></tbody>
  </table><p v-if="!state.automation?.tasks?.length" class="workspace-empty">暂无任务</p>
 </div></section>
 <section v-if="state.automation?.runs?.length" class="workspace-data" aria-label="运行记录"><h2>运行记录</h2><div class="workspace-table-scroll" tabindex="0" role="region" aria-label="任务运行记录表格">
  <table class="workspace-data-table"><thead><tr><th scope="col">任务</th><th scope="col">时间</th><th scope="col">状态</th><th scope="col">帖子</th><th scope="col">评论</th><th scope="col">回复</th></tr></thead><tbody><tr v-for="r in state.automation.runs.slice(0,15)" :key="r.id"><th scope="row">{{r.name}}</th><td>{{time(r.startedAt)}}</td><td>{{({running:'运行中',completed:'完成',cancelled:'已停止',failed:'失败',interrupted:'已中断'})[r.status]}}<span v-if="r.error" class="workspace-row-note">{{r.error}}</span></td><td>{{r.posts}}</td><td>{{r.comments}}</td><td>{{r.replies}}</td></tr></tbody></table>
 </div></section>
</template><form v-else class="automation-form" @submit.prevent="save"><div class="wb-card-head"><h2>{{form.id?'编辑任务':'新建任务'}}</h2><el-button text @click="editing=false">返回任务</el-button></div><label>任务名称<el-input v-model="form.name" maxlength="60" aria-label="任务名称"/></label><label>平台账号<el-select v-model="form.profileId" aria-label="任务账号"><el-option v-for="p in accounts" :key="p.id" :value="p.id" :label="(p.platform==='xhs'?'小红书':'抖音')+' · '+p.displayName"/></el-select></label><label>获客主题<el-select v-model="form.campaignId" aria-label="任务主题"><el-option v-for="c in state.acquisition?.campaigns||[]" :key="c.id" :value="c.id" :label="c.name||c.industry"/></el-select></label><label>运行方式<el-select v-model="form.mode" aria-label="运行方式"><el-option label="按间隔" value="interval"/><el-option label="每天定时" value="daily"/><el-option label="无限火力" value="continuous"/></el-select></label><label v-if="form.mode==='daily'">执行时间 · 北京时间<el-input v-model="form.time" type="time" aria-label="每天执行时间"/></label><label v-else>每轮间隔 · 秒<el-input-number v-model="form.intervalSeconds" :min="15" :max="86400" aria-label="每轮间隔秒"/></label><label class="setting-switch">搜索并获取评论<el-switch v-model="form.search" :disabled="!formAccess.readAllowed" aria-label="定时搜索"/></label><template v-if="form.search"><label>搜索词<el-input v-model="form.query" placeholder="留空使用主题关键词" maxlength="100" aria-label="任务搜索词"/></label><label>重复帖子<el-select v-model="form.duplicate" aria-label="重复帖子处理"><el-option value="refresh" label="更新评论"/><el-option value="skip" label="跳过已获取帖子"/></el-select></label><label>每帖本轮评论数<el-input-number v-model="form.commentLimit" :min="1" :max="3000" aria-label="每轮评论数"/></label></template><label class="setting-switch">{{formAccess.writeAllowed?'处理评论回复':'生成本地回复草稿'}}<el-switch v-model="form.reply" @change="!$event&&(form.send=false)" aria-label="定时回复"/></label><template v-if="form.reply"><label>回复对象<el-select v-model="form.audience" aria-label="回复对象"><el-option value="inquiry" label="询价评论"/><el-option value="intent" label="有意向的评论"/><el-option value="all" label="全部评论"/></el-select></label><label>回复语气<el-select v-model="form.styleId" aria-label="任务回复语气"><el-option v-for="s in state.replyStyles.filter(s=>s.enabled!==false)" :key="s.id" :value="s.id" :label="s.name"/></el-select></label><label>{{formAccess.writeAllowed?'每轮回复数':'每轮草稿数'}}<el-input-number v-model="form.replyLimit" :min="1" :max="100" aria-label="每轮回复数"/></label><label v-if="formAccess.writeAllowed">发送方式<el-radio-group v-model="form.send" aria-label="发送方式"><el-radio-button :value="false">只生成草稿</el-radio-button><el-radio-button :value="true">自动发送</el-radio-button></el-radio-group></label><span v-else>平台只读 · 仅起草</span></template><label class="setting-switch">保存后启用<el-switch v-model="form.enabled" :disabled="!runnable(form)" aria-label="保存后启用"/></label><el-button native-type="submit" type="primary" :loading="busy" :disabled="!form.name||!form.profileId||!form.campaignId">保存任务</el-button></form><p v-if="error" class="error" role="alert">{{error}}</p><p v-else-if="message" role="status">{{message}}</p></section>`};
window.ReplySettings={
 components:{DealerReplyRules:window.DealerReplyRules},
 props:['state','call'],
 setup(props){
  const {ref,computed,reactive,watch}=Vue;
  const autoClassify=ref(!!props.state.automation?.autoClassify), knowledge=ref(props.state.automation?.knowledge||''),styleId=ref(props.state.automation?.styleId||'natural');
  const busy=ref(false),message=ref(''),savingLimits=ref(false),limitsMessage=ref('');
  const profile=computed(()=>props.state.profiles.find(p=>p.id===props.state.activeProfileId&&!p.temporary&&!p.archived&&['xhs','douyin'].includes(p.platform)));
  const access=computed(()=>window.dealerPlatformAccess(props.state,profile.value));
  const saved=computed(()=>props.state.replyLimits?.settings?.[profile.value?.id]||props.state.replyLimits?.defaults||{minIntervalMinutes:30,dailyMax:10});
  const limits=reactive({minIntervalMinutes:30,dailyMax:10});
  const valid=computed(()=>Number.isInteger(limits.minIntervalMinutes)&&limits.minIntervalMinutes>=1&&limits.minIntervalMinutes<=1440&&Number.isInteger(limits.dailyMax)&&limits.dailyMax>=1&&limits.dailyMax<=100);
  watch([()=>profile.value?.id,()=>saved.value.minIntervalMinutes,()=>saved.value.dailyMax],()=>{
   Object.assign(limits,{minIntervalMinutes:saved.value.minIntervalMinutes,dailyMax:saved.value.dailyMax});limitsMessage.value='';
  },{immediate:true});
  async function saveLimits(){
   const id=profile.value?.id;
   if(!id||!access.value.writeAllowed||!valid.value||savingLimits.value)return;
   savingLimits.value=true;
   try{await props.call('reply_limits_save',{profileId:id,...limits});if(id===profile.value?.id)limitsMessage.value='已保存此账号的回复频率';}
   catch(e){if(id===profile.value?.id)limitsMessage.value=e.message;}
   finally{savingLimits.value=false;}
  }
  async function save(){
   busy.value=true;
   try{await props.call('reply_context_save',{knowledge:knowledge.value,styleId:styleId.value,autoClassify:autoClassify.value});message.value='已保存';}
   catch(e){message.value=e.message;}finally{busy.value=false;}
  }
  return {autoClassify,knowledge,styleId,busy,message,save,profile,access,limits,valid,savingLimits,limitsMessage,saveLimits};
 },
 template:`<section class="reply-settings-page">
  <form v-if="profile" class="settings-form reply-frequency" aria-label="账号回复频率" @submit.prevent="saveLimits">
   <header class="wb-card-head"><h2>账号回复频率</h2><span class="pause-platform"><platform-badge :platform="profile.platform" :icon-only="true"/>{{profile.displayName}}</span></header>
   <template v-if="access.writeAllowed"><div class="frequency-fields">
    <label>最短回复间隔（分钟）<el-input-number v-model="limits.minIntervalMinutes" :min="1" :max="1440" :precision="0" aria-label="最短回复间隔（分钟）"/></label>
    <label>每日回复上限（次）<el-input-number v-model="limits.dailyMax" :min="1" :max="100" :precision="0" aria-label="每日回复上限（次）"/></label></div>
    <div class="wb-actions"><el-button native-type="submit" :disabled="!valid||savingLimits" :loading="savingLimits">保存回复频率</el-button><span>每日按北京时间统计</span></div>
   </template><p v-else role="status">{{access.readAllowed?'小红书只读 · 可准备本地草稿':'平台自动操作已暂停'}}</p>
   <p v-if="limitsMessage" role="status">{{limitsMessage}}</p>
  </form>
  <dealer-reply-rules v-if="profile" :key="profile.id" :state="state" :profile="profile" :call="call"/>
  <form class="settings-form" @submit.prevent="save"><label>默认语气<el-select v-model="styleId" aria-label="默认回复语气"><el-option v-for="s in state.replyStyles.filter(s=>s.enabled!==false)" :key="s.id" :value="s.id" :label="s.name"/></el-select></label><label class="setting-switch">采集后由 AI 后台分类<el-switch v-model="autoClassify" aria-label="采集后后台分类"/></label><label>业务资料<el-input v-model="knowledge" type="textarea" :rows="8" maxlength="20000" aria-label="回复业务资料" placeholder="填写可核实的产品、价格与服务信息"/></label><el-button native-type="submit" type="primary" :loading="busy">保存回复设置</el-button><p v-if="message" role="status">{{message}}</p></form>
 </section>`
};
