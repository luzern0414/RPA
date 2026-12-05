window.useCreatorManuscripts = (state, activeTab) => {
 const {reactive,computed,watch}=Vue;
 const copies=reactive(new Map());
 function attach(target,profile,source){
  const tags=window.DealerCreatorPayload.topicLine(source.tags||'');
  copies.set(target.tabId,{profileId:profile.id,platform:profile.platform,destination:target.url,
   title:String(source.title||''),body:String(source.body||''),tags,images:[...(source.images||[])],
   resourceId:source.scope===profile.id?source.resourceId:undefined,copied:{},message:'',saving:false});
 }
 function onCreationPage(url,copy){
  try {
   const current=new URL(url),destination=new URL(copy.destination);
   if(current.origin!==destination.origin)return false;
   if(current.pathname===destination.pathname)return true;
   if(copy.platform==='xhs')return /^\/(?:publish\/|new\/publish(?:\/|$))/.test(current.pathname);
   return /^\/creator-micro\/content\/(?:upload|publish|post)(?:\/|$)/.test(current.pathname);
  }catch{return false;}
 }
 const active=computed(()=>{
  const tab=activeTab.value,copy=tab&&copies.get(tab.id);
  return copy&&tab.manualEditor&&tab.profileId===copy.profileId&&onCreationPage(tab.url,copy)?copy:null;
 });
 watch(()=>state.browserTabs,tabs=>{
  if(!Array.isArray(tabs))return;
  const live=new Set(tabs.map(t=>t.id));
  for(const id of copies.keys())if(!live.has(id))copies.delete(id);
 });
 return {active,attach,clear:()=>copies.clear()};
};

window.CreatorManuscript={
 props:['copy','call','accountName','tabId','writeAllowed','tabLoading'],
 setup(props){
  const {ref,computed}=Vue,collapsed=ref(false),filling=ref(false);
  const fields=[['title','标题'],['body','正文'],['tags','话题']];
  const canFill=computed(()=>props.copy.platform==='douyin'&&props.writeAllowed&&window.desktop?.exists&&typeof window.desktop.fillDouyinDraft==='function'&&!!props.copy.title.trim()&&!!props.copy.body.trim());
  async function fill(){
   if(filling.value||props.tabLoading||!canFill.value)return;
   const draft=props.copy;
   filling.value=true;draft.message='';
   try{
    draft.tags=window.DealerCreatorPayload.topicLine(draft.tags);
    const result=await window.desktop.fillDouyinDraft({profileId:draft.profileId,tabId:props.tabId,title:draft.title,body:draft.body,tags:draft.tags});
    draft.message=result?.status==='filled'?'已填入官网，请核对原文':result?.status==='already'?'官网已有相同稿件':'未能核实填写结果，可逐项复制';
   }catch(error){
    const reason=String(error.message||'').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u,'');
    draft.message=/复制|粘贴/u.test(reason)?reason:(reason||'官网未完成填写').replace(/[。！]+$/u,'')+'。可逐项复制。';
   }finally{filling.value=false;}
  }
  async function copyField(key,label){
   const draft=props.copy,value=key==='tags'?window.DealerCreatorPayload.topicLine(draft.tags):draft[key];if(!value)return;
   if(key==='tags')draft.tags=value;
   try{
    try{await navigator.clipboard.writeText(value);}
    catch{
     const field=document.createElement('textarea'),focus=document.activeElement;
     field.value=value;field.style.position='fixed';field.style.opacity='0';document.body.append(field);
     let copied;
     try{field.select();copied=document.execCommand('copy');}finally{field.remove();focus?.focus({preventScroll:true});}
     if(!copied)throw Error('请选择稿件文字后手动复制。');
    }
    draft.copied[key]=value;draft.message=label+'已复制';
   }catch(error){draft.message=error.message||'复制未完成，请手动选中文字。';}
  }
  async function save(){
   const draft=props.copy;if(!draft.title.trim()||!draft.body.trim()||draft.saving)return;
   draft.saving=true;draft.message='';draft.tags=window.DealerCreatorPayload.topicLine(draft.tags);
   try{
    const resource=await props.call('resource_save',{resourceId:draft.resourceId,kind:'copy',scope:draft.profileId,
     title:draft.title,body:draft.body,tags:draft.tags,images:JSON.stringify(draft.images)});
    draft.resourceId=resource.id;draft.message='已保存到本账号资源库';
   }catch(error){draft.message=error.message;}finally{draft.saving=false;}
  }
  return {fields,collapsed,canFill,filling,fill,copyField,save};
 },
 template:`<aside class="creator-manuscript" :class="{folded:collapsed}" aria-label="本标签的本地稿件"><header><h2>本地稿件</h2><button type="button" class="workspace-link" :aria-expanded="!collapsed" @click="collapsed=!collapsed">{{collapsed?'展开':'收起'}}</button></header>
  <template v-if="!collapsed"><div class="pause-platform"><platform-badge :platform="copy.platform" :icon-only="true"/>{{accountName}}</div>
  <div v-for="[key,label] in fields" :key="key" class="manuscript-field"><div><label :for="'manuscript-'+key">{{label}}</label><button type="button" class="workspace-link" :aria-label="'复制'+label" :disabled="!copy[key]" @click="copyField(key,label)">{{copy[key] && copy.copied[key]===copy[key]?'已复制':'复制'}}</button></div>
   <textarea v-if="key==='body'" :id="'manuscript-'+key" v-model="copy[key]" @input="copy.message=''" rows="5" maxlength="12000" aria-label="本地稿件正文"></textarea><input v-else :id="'manuscript-'+key" v-model="copy[key]" @input="copy.message=''" :maxlength="key==='title'?120:280" :aria-label="'本地稿件'+label"/></div>
  <div class="wb-actions"><el-button v-if="canFill" type="primary" :disabled="tabLoading" :loading="filling" @click="fill">填入官网</el-button><el-button :disabled="!copy.title.trim()||!copy.body.trim()||copy.saving" @click="save">保存到资源库</el-button></div>
  <p>在官网填写并预览。</p><p v-if="copy.message" role="status">{{copy.message}}</p></template></aside>`
};
