window.DealerResources={
  props:['state','call'],
  setup(props){
    const {ref,reactive,computed}=Vue;
    const tab=ref('knowledge'),filter=ref(''),editor=ref(false),schedule=ref(false),busy=ref(false),error=ref(''),notice=ref(''),picker=ref(null);
    const form=reactive({}),plan=reactive({}),previewId=ref(''),confirmImageId=ref('');
    const openCreator=Vue.inject('openCreatorPage');
    const currentProfile=computed(()=>profiles.value.find(p=>p.id===props.state.activeProfileId));
    const resourceProfile=r=>r.scope?profiles.value.find(p=>p.id===r.scope):currentProfile.value;
    const canOpen=r=>{const p=resourceProfile(r);return !!p&&window.dealerPlatformAccess(props.state,p).readAllowed;};
    const createFor=r=>canOpen(r)&&openCreator(resourceProfile(r),{...r,resourceId:r.id});
    const profiles=computed(()=>props.state.profiles.filter(p=>!p.archived&&!p.temporary&&p.platform!=='web'));
    const all=computed(()=>props.state.resources||[]),images=computed(()=>all.value.filter(r=>r.kind==='image'));
    const previewImage=computed(()=>images.value.find(image=>image.id===previewId.value));
    const imageUrl=image=>'/api/library/images/'+encodeURIComponent(image.id);
    const list=computed(()=>all.value.filter(r=>r.kind===tab.value&&(r.kind!=='copy'||!r.scope||!currentProfile.value?.id||r.scope===currentProfile.value.id)&&[r.title,r.body,r.tags].join(' ').toLowerCase().includes(filter.value.trim().toLowerCase())));
    const platforms=computed(()=>profiles.value.filter(p=>p.platform==='xhs'&&(!plan.scope||plan.scope===p.id)));
    const planAccess=computed(()=>window.dealerPlatformAccess(props.state,platforms.value.find(p=>p.id===plan.profileId)));
    function closePreview(){previewId.value='';confirmImageId.value='';}
    function select(k){tab.value=k;closePreview();error.value='';notice.value='';filter.value='';}
    function edit(r){Object.assign(form,{resourceId:r?.id,kind:tab.value,title:r?.title||'',body:r?.body||'',tags:r?.tags||'',scope:r?r.scope||'':tab.value==='copy'?currentProfile.value?.id||'':'',enabled:r?.enabled!==false,images:[...(r?.images||[])]});error.value='';editor.value=true;}
    async function run(fn){if(busy.value)return;busy.value=true;error.value='';notice.value='';try{await fn();}catch(e){error.value=e.message;}finally{busy.value=false;}}
    function save(){return run(async()=>{await props.call('resource_save',{...form,images:JSON.stringify(form.images)});editor.value=false;notice.value='已保存';});}
    function remove(r){return run(async()=>{await props.call('resource_remove',{resourceId:r.id});if(previewId.value===r.id)closePreview();notice.value='已移出资源库';});}
    function removePreview(){
      const image=previewImage.value;
      if(!image||busy.value)return;
      if(confirmImageId.value!==image.id){confirmImageId.value=image.id;return;}
      return remove(image);
    }
    function upload(e){const files=[...e.target.files];e.target.value='';return run(async()=>{try{for(const f of files){const res=await fetch('/api/library/images?name='+encodeURIComponent(f.name),{method:'POST',body:f});if(!res.ok){const j=await res.json();throw Error(j.message||j.error?.message||j.error||'上传失败');}}notice.value='图片已入库';}finally{await props.call('app_state',{});}});}
    function openPlan(r){Object.assign(plan,{resourceId:r.id,scope:r.scope,title:r.title,requestId:crypto.randomUUID(),at:'',profileId:''});plan.profileId=resourceProfile(r)?.id||'';error.value='';schedule.value=true;}
    function submitPlan(){if(plan.at&&!planAccess.value.writeAllowed)return;return run(async()=>{await props.call('resource_plan',{resourceId:plan.resourceId,profileId:plan.profileId,requestId:plan.requestId,at:plan.at?new Date(plan.at+':00+08:00').toISOString():''});schedule.value=false;notice.value=plan.at?'已安排发布':'已存为运营草稿';});}
    return {canOpen,currentProfile,resourceProfile,createFor,planAccess,tab,filter,editor,schedule,busy,error,notice,picker,form,plan,profiles,platforms,images,previewId,previewImage,confirmImageId,closePreview,removePreview,imageUrl,list,select,edit,save,remove,upload,openPlan,submitPlan};
  },
  template:`<section class="resource-page" aria-label="资源库"><header class="workspace-functions" aria-label="资源操作"><nav class="cockpit-switch resource-switch" aria-label="资源类型"><button v-for="item in [['knowledge','回复知识'],['image','图片'],['copy','运营文案']]" :key="item[0]" :aria-pressed="tab===item[0]" @click="select(item[0])">{{item[1]}}</button></nav>
<el-input v-model="filter" aria-label="搜索资源" class="filter-input" placeholder="搜索资源" clearable/><el-button type="primary" :disabled="busy" @click="tab==='image'?picker.click():edit()">{{tab==='image'?'上传图片':tab==='copy'?'新增文案':'新增知识'}}</el-button><input hidden ref="picker" type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="上传运营图片" @change="upload"></header>
  <p v-if="(error||notice)&&!editor&&!schedule" class="resource-feedback" :class="{error}" role="status">{{error||notice}}</p>
  <section v-if="tab==='image'" class="workspace-data dealer-surface-in" aria-label="图片资源">
   <transition-group v-if="list.length" tag="div" name="dealer-card" class="workspace-card-grid"><article v-for="r in list" :key="r.id" class="workspace-item-card workspace-media-card">
    <button type="button" class="workspace-media-trigger" :aria-label="'预览 '+r.title" @click="previewId=r.id"><img :src="imageUrl(r)" alt="" loading="lazy"></button>
    <h3>{{r.title}}</h3>
   </article></transition-group>
   <p v-else class="workspace-empty">{{filter?'没有匹配的图片':'暂无图片'}}</p>
  </section>
  <section v-else class="workspace-data dealer-surface-in" aria-label="资源数据">
   <div class="workspace-table-scroll" tabindex="0" role="region" aria-label="资源表格">
    <table class="workspace-data-table">
     <thead><tr><th scope="col">标题</th><th scope="col">正文</th><th scope="col">适用账号</th><th v-if="tab==='knowledge'" scope="col">使用状态</th><th scope="col">操作</th></tr></thead>
     <transition-group tag="tbody" name="dealer-row"><tr v-for="r in list" :key="r.id">
      <th scope="row">{{r.title}}</th>
      <td><details v-if="r.body" class="workspace-disclosure"><summary>查看正文</summary><p>{{r.body}}</p></details><span v-else>—</span></td>
      <td>{{profiles.find(p=>p.id===r.scope)?.displayName||(r.scope?'账号不可用':'全部账号')}}</td><td v-if="tab==='knowledge'">{{r.enabled?'参与回复':'已停用'}}</td>
      <td class="workspace-row-action"><div class="workspace-cell-tools"><el-button link @click="edit(r)">编辑</el-button><el-button v-if="r.kind==='copy'&&resourceProfile(r)?.platform==='xhs'" link @click="openPlan(r)">制作本地草稿</el-button><el-button v-if="r.kind==='copy'&&canOpen(r)" link @click="createFor(r)">打开创作页</el-button><el-popconfirm title="移出资源库？" confirm-button-text="移出" cancel-button-text="取消" @confirm="remove(r)"><template #reference><el-button link :disabled="busy">移除</el-button></template></el-popconfirm></div></td>
     </tr></transition-group>
    </table>
    <p v-if="!list.length" class="workspace-empty">{{filter?'没有匹配的资源':'暂无资源'}}</p>
   </div>
  </section>
  <el-dialog :model-value="!!previewImage" :title="previewImage?.title||'图片预览'" class="workspace-image-dialog" width="min(92vw, 720px)" @update:model-value="!$event&&closePreview()">
   <img v-if="previewImage" class="workspace-image-preview" :src="imageUrl(previewImage)" :alt="previewImage.title">
   <template v-if="previewImage" #footer><el-button :type="confirmImageId===previewImage.id?'danger':undefined" :disabled="busy" @click="removePreview">{{confirmImageId===previewImage.id?'确认移除':'移除图片'}}</el-button></template>
  </el-dialog>
  <el-dialog v-model="editor" :title="form.kind==='knowledge'?'回复知识':'运营文案'" width="620px" :close-on-click-modal="false"><form class="settings-form" @submit.prevent="save"><label>标题<el-input v-model="form.title" aria-label="资源标题" maxlength="120"/></label><label>正文<el-input v-model="form.body" type="textarea" :rows="5" aria-label="资源正文" maxlength="12000"/></label><label>{{form.kind==='copy'?'发布话题':'关键词'}}<el-input v-model="form.tags" aria-label="资源标签" placeholder="以空格分隔"/></label>
  <span v-if="form.kind==='copy'&&form.scope" class="pause-platform"><platform-badge :platform="profiles.find(p=>p.id===form.scope)?.platform" :icon-only="true"/>{{profiles.find(p=>p.id===form.scope)?.displayName}}</span><label v-else>适用账号<el-select v-model="form.scope" placeholder="全部账号" aria-label="适用账号"><el-option label="全部账号" value=""/><el-option v-for="p in profiles" :key="p.id" :value="p.id" :label="p.displayName+' · '+(p.platform==='xhs'?'小红书':'抖音')"/></el-select></label>
  <el-checkbox v-if="form.kind==='knowledge'" v-model="form.enabled">用于回复</el-checkbox><label v-else>配图<el-select multiple v-model="form.images" aria-label="选择配图" :multiple-limit="9"><el-option v-for="r in images" :key="r.id" :value="r.id" :label="r.title"/></el-select></label><p v-if="error" class="error" role="alert">{{error}}</p><el-button type="primary" native-type="submit" :disabled="busy||!form.title||!form.body">保存资源</el-button></form></el-dialog>
  <el-dialog v-model="schedule" title="制作本地草稿" width="520px" :close-on-click-modal="false"><form class="settings-form" @submit.prevent="submitPlan"><h2>{{plan.title}}</h2><span class="pause-platform" aria-label="稿件账号"><platform-badge platform="xhs" :icon-only="true"/>{{profiles.find(p=>p.id===plan.profileId)?.displayName}}</span><label v-if="planAccess.writeAllowed">发布时间（北京时间）<input v-model="plan.at" type="datetime-local" aria-label="发布时间"></label><p v-if="plan.at">到点需保持 Dealer 运行并登录该账号。</p><p v-if="error" class="error" role="alert">{{error}}</p><el-button type="primary" native-type="submit" :disabled="busy||!plan.profileId||(!planAccess.writeAllowed&&!!plan.at)">{{plan.at?'确认定时发布':'存为草稿'}}</el-button></form></el-dialog></section>`
};
