window.DealerDashboard={
  props:['state','profile','accounts','busy','call'],emits:['select-account'],
  setup(props){
    const {ref,computed}=Vue,section=ref('acquisition'),account=computed(()=>props.profile.id),period=ref(7),metric=ref('posts');
    const syncing=ref(false),syncError=ref('');
    async function syncIdentity(){
      if(syncing.value||!window.dealerPlatformAccess(props.state,props.profile).readAllowed)return;
      syncing.value=true;syncError.value='';
      try{await props.call('profile_sync',{profileId:props.profile.id});}catch(e){syncError.value=window.dealerReadNotice(e,props.profile.profileSyncedAt);}
      finally{syncing.value=false;}
    }
    Vue.onMounted(()=>{if(!props.profile.nickname&&!props.profile.profileSyncedAt)void syncIdentity();});
    const data=computed(()=>window.dealerDashboardData(props.state,account.value,period.value));
    const fields={posts:['新增帖子','notebook'],comments:['获取评论','message'],leads:['意向用户','users'],replies:['已回复评论','send'],reads:['已测作品阅读量','browser'],followers:['已知粉丝数','users'],works:['已知作品数','notebook'],messages:['已回复私信','send']};
    const metrics=computed(()=>section.value==='acquisition'?['posts','comments','leads','replies']:['reads','followers','works','messages']);
    const series=computed(()=>data.value.days.map(d=>({day:d.day,value:d[metric.value]})));
    function choose(s){section.value=s;metric.value=s==='acquisition'?'posts':'reads';}
    const chart=computed(()=>{
      const values=series.value,known=values.filter(p=>Number.isFinite(p.value));
      const max=Math.max(1,...known.map(p=>p.value)),floor=0,padding=16;
      const points=values.map((p,i)=>({...p,x:padding+i*(700-2*padding)/Math.max(1,values.length-1),y:Number.isFinite(p.value)?116-(p.value-floor)/max*98:null}));
      let move=true,path='';for(const p of points){if(p.y===null){move=true;continue;}path+=(move?'M':'L')+p.x.toFixed(1)+' '+p.y.toFixed(1)+' ';move=false;}
      return {points:points.filter(p=>p.y!==null),path,max};
    });
    const fmt=n=>Number.isFinite(n)?n.toLocaleString('zh-CN'):'—';
    return {section,account,period,metric,syncing,syncError,syncIdentity,data,fields,metrics,series,choose,chart,fmt};
  },
  template:`<section class="cockpit" aria-label="账号数据中心"><header class="workspace-functions" aria-label="账号数据筛选"><el-select class="workspace-account-select" :model-value="profile.id" :disabled="busy" aria-label="切换数据账号" @update:model-value="$emit('select-account',$event)"><el-option v-for="p in accounts" :key="p.id" :value="p.id" :label="(p.platform==='xhs'?'小红书':'抖音')+' · '+p.displayName"/></el-select>
  <nav class="cockpit-switch" aria-label="账号中心业务"><button :aria-pressed="section==='acquisition'" @click="choose('acquisition')">获客</button><button :aria-pressed="section==='creator'" @click="choose('creator')">运营</button></nav>
  <div class="cockpit-filters"><el-select v-model="period" aria-label="统计周期"><el-option :value="7" label="近 7 天"/><el-option :value="30" label="近 30 天"/></el-select><el-select v-model="metric" aria-label="趋势指标"><el-option v-for="k in metrics.filter(k=>k!=='works')" :key="k" :value="k" :label="fields[k][0]"/></el-select></div></header>
  <p v-if="syncing||syncError" class="center-sync" role="status">{{syncing?'正在同步账号资料':syncError}} <button v-if="syncError" class="workspace-link" @click="syncIdentity">重试同步</button></p>
  <section class="workspace-data" aria-label="账号指标看板"><dl class="workspace-metrics">
   <div v-for="k in metrics" :key="k"><dt>{{fields[k][0]}}</dt><dd>{{fmt(data.totals[k])}}</dd></div>
  </dl></section>
  <article class="cockpit-chart workspace-data workspace-chart-panel" aria-label="账号趋势"><header><h2>{{fields[metric][0]}}趋势</h2></header>
  <template v-if="chart.points.length"><div class="plot-wrap"><div class="plot-axis"><span>{{fmt(chart.max)}}</span><span>0</span></div><svg viewBox="0 0 700 128" preserveAspectRatio="none" role="img" :aria-label="fields[metric][0]+'趋势'"><path class="plot-grid" d="M0 18H700 M0 67H700 M0 116H700"/><path class="plot-line" :d="chart.path"/><circle v-for="p in chart.points" :key="p.day" :cx="p.x" :cy="p.y" r="3.5"><title>{{p.day}} · {{fmt(p.value)}}</title></circle></svg></div><div class="plot-dates"><time>{{series[0].day}}</time><time>{{series.at(-1).day}}</time></div></template>
  <p v-else class="cockpit-empty">所选时段暂无读数</p></article></section>`
};
