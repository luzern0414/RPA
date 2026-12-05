window.DealerDouyinOpen={
  setup(){
    const {ref,computed,onMounted,onBeforeUnmount}=Vue;
    const login=ref(null),busy=ref(''),error=ref(''),profile=ref(null),works=ref(null),clock=ref(Date.now());
    const request=new AbortController();
    let checking=false,pollTimer,clockTimer;
    const secondsLeft=computed(()=>Math.max(0,Math.ceil((Date.parse(login.value?.expiresAt)-clock.value)/1000))||0);
    const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
    const count=value=>value==null?'—':value.toLocaleString('zh-CN');
    const connected=computed(()=>login.value?.status==='connected');
    const qr=computed(()=>secondsLeft.value?login.value?.qrImage:'');

    async function call(action){
      const method=['begin','complete'].includes(action)?'POST':'GET';
      let response;
      try{response=await fetch('/api/douyin-open/'+action,{method,signal:request.signal});}
      catch(e){if(e.name==='AbortError')throw e;throw Error('工作台连接中断，请恢复连接后重试。');}
      const data=await response.json();
      if(!response.ok)throw Object.assign(Error(data.message||'工作台暂时无法连接抖音开放平台。'),{code:data.error});
      return data;
    }
    function stopChecking(){checking=false;clearTimeout(pollTimer);}
    async function run(action,label){
      if(busy.value)return;
      busy.value=label;error.value='';
      try{
        const data=await call(action);
        if(request.signal.aborted)return;
        if(action==='profile')profile.value=data;
        else if(action==='works')works.value=data.works;
        else{
          clock.value=Date.now();login.value=data;
          if(data.status!=='pending')stopChecking();
        }
      }catch(e){
        if(request.signal.aborted)return;
        stopChecking();
        if(e.code==='AUTH_REQUIRED'){login.value={status:'disconnected'};profile.value=null;works.value=null;}
        if(e.code==='douyin_qr_expired')login.value={status:'expired'};
        error.value=e.message;
      }finally{busy.value='';}
    }
    async function confirm(){
      if(busy.value||!qr.value)return;
      checking=true;clearTimeout(pollTimer);
      await run('complete','正在检查扫码授权');
      if(checking&&qr.value&&!request.signal.aborted)pollTimer=setTimeout(confirm,login.value.retryAfterMs);
    }
    function begin(){return run('begin','正在获取二维码');}
    onMounted(()=>{
      begin();
      clockTimer=setInterval(()=>{
        clock.value=Date.now();
        if(login.value?.status==='pending'&&!secondsLeft.value){
          stopChecking();
          login.value={status:'expired'};
        }
      },1000);
    });
    onBeforeUnmount(()=>{request.abort();stopChecking();clearInterval(clockTimer);});
    return {login,busy,error,profile,works,connected,qr,secondsLeft,time,count,begin,confirm,run};
  },
  template:`
    <section class="wb-card cr-douyin-open" aria-labelledby="douyin-open-title">
      <header class="wb-card-head"><h2 id="douyin-open-title">抖音开放平台登录</h2></header>
      <p v-if="busy" class="cr-douyin-status" role="status"><span class="cr-douyin-spinner" aria-hidden="true"></span>{{busy}}…</p>
      <p v-if="error" class="cr-msg error" role="alert">{{error}}</p>
      <template v-if="connected">
        <p class="cr-douyin-connected" role="status">抖音授权已连接<span v-if="profile?.nickname"> · {{profile.nickname}}</span></p>
        <p v-if="profile?.signature" class="cr-muted">{{profile.signature}}</p>
        <div class="cr-actions workspace-functions" aria-label="抖音授权账号操作">
          <el-button :disabled="!!busy" @click="run('profile','正在读取授权账号')">查询授权账号</el-button>
          <el-button type="primary" :disabled="!!busy" @click="run('works','正在读取本人作品')">查询本人作品</el-button>
        </div>
        <section v-if="works" class="workspace-data" aria-label="授权账号作品数据">
          <div class="workspace-table-scroll" tabindex="0" role="region" aria-label="授权账号作品表格">
            <table class="workspace-data-table"><thead><tr><th scope="col">作品</th><th scope="col">发布时间</th><th scope="col" class="workspace-count">点赞</th><th scope="col" class="workspace-count">评论</th><th scope="col" class="workspace-count">收藏</th></tr></thead><tbody><tr v-for="(work,index) in works" :key="index"><th scope="row">{{work.title||'未返回作品文案'}}</th><td><time v-if="work.publishedAt" :datetime="work.publishedAt">{{time.format(new Date(work.publishedAt))}}</time><span v-else>—</span></td><td class="workspace-count">{{count(work.likes)}}</td><td class="workspace-count">{{count(work.comments)}}</td><td class="workspace-count">{{count(work.favorites)}}</td></tr></tbody></table>
            <p v-if="!works.length" class="workspace-empty">抖音暂未返回本人作品。</p>
          </div>
        </section>
      </template>
      <template v-else-if="qr">
        <p>请用抖音「扫一扫」扫描二维码，并在手机上确认授权。使用前请阅读<span> </span><named-link url="https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html" label="CLI 使用说明"></named-link>。</p>
        <div class="cr-douyin-code">
          <img :src="qr" width="224" height="224" alt="抖音 App 扫码授权二维码">
          <p class="cr-muted">二维码剩余 {{secondsLeft}} 秒</p>
          <el-button type="primary" :disabled="!!busy" @click="confirm">已扫码，检查授权</el-button>
        </div>
      </template>
      <template v-else-if="!busy">
        <p v-if="login?.status==='expired'" role="status">二维码已过期，请重新获取。</p>
        <el-button type="primary" @click="begin">获取登录二维码</el-button>
      </template>
    </section>`,
};
