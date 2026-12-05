window.DealerReplyRules={
 props:['state','profile','call'],
 setup(props){
  const {computed,ref,reactive,watch}=Vue;
  const rows=computed(()=>(props.state.autoReplyRules||[]).filter(r=>r.profileId===props.profile.id));
  const access=computed(()=>window.dealerPlatformAccess(props.state,props.profile));
  const editing=ref(false),form=reactive({id:'',keyword:'',text:'',enabled:false}),busy=ref(false);
  const sample=ref(''),result=ref(null),message=ref(''),error=ref('');
  function edit(rule){Object.assign(form,{id:rule?.id||'',keyword:rule?.keyword||'',text:rule?.text||'',enabled:!!rule?.enabled});editing.value=true;message.value='';error.value='';}
  async function run(fn){
   if(busy.value)return;
   busy.value=true;error.value='';message.value='';
   try{await fn();}catch(e){error.value=e.message;}finally{busy.value=false;}
  }
  const save=(r,enabled)=>props.call('auto_reply_rule_save',{profileId:props.profile.id,...(r.id?{ruleId:r.id}:{}),keyword:r.keyword.trim(),text:r.text.trim(),enabled});
  function submit(){return run(async()=>{await save(form,form.id?form.enabled:false);editing.value=false;message.value='规则已保存';});}
  function toggle(row,enabled){return run(async()=>{await save(row,enabled);message.value=enabled?'规则已启用':'规则已停用';});}
  function remove(row){return run(async()=>{await props.call('auto_reply_rule_remove',{profileId:props.profile.id,ruleId:row.id});message.value='规则已移除';});}
  function preview(){
   const query=sample.value;
   return run(async()=>{const r=await props.call('auto_reply_preview',{profileId:props.profile.id,text:query});if(sample.value===query)result.value=r;});
  }
  watch([sample,()=>JSON.stringify(rows.value.map(r=>[r.id,r.keyword,r.text,r.enabled]))],()=>{result.value=null;},{flush:'sync'});
  return {rows,access,editing,form,busy,sample,result,message,error,edit,submit,toggle,remove,preview};
 },
 template:`<section class="settings-form reply-rules" aria-label="关键词回复规则">
  <header class="workspace-functions" aria-label="关键词规则操作"><h2>关键词回复</h2><el-button v-if="!editing" :disabled="busy" @click="edit()">添加规则</el-button></header>
  <p>{{access.writeAllowed?'自动回复开启后，命中关键词会使用对应内容。':'此账号仅生成本地回复建议。'}}</p>
  <form v-if="editing" class="settings-form" @submit.prevent="submit">
   <label>关键词<el-input v-model="form.keyword" aria-label="规则关键词" maxlength="64"/></label>
   <label>回复内容<el-input v-model="form.text" type="textarea" :rows="2" aria-label="规则回复内容" maxlength="70"/></label>
   <div class="wb-actions"><el-button type="primary" native-type="submit" :disabled="busy||!form.keyword.trim()||!form.text.trim()">保存规则</el-button><el-button :disabled="busy" @click="editing=false">取消</el-button></div>
  </form>
  <section class="workspace-data" aria-label="关键词规则数据"><div class="workspace-table-scroll" tabindex="0" role="region" aria-label="关键词回复表格">
   <table class="workspace-data-table" style="--workspace-table-min:510px"><thead><tr><th scope="col">关键词</th><th scope="col">回复内容</th><th scope="col">启用</th><th scope="col">操作</th></tr></thead><tbody>
    <tr v-for="row in rows" :key="row.id"><th scope="row">{{row.keyword}}</th><td>{{row.text}}</td>
    <td><el-switch :model-value="row.enabled" :disabled="busy||editing" :aria-label="'启用规则 '+row.keyword" @change="toggle(row,$event)"/></td><td><div class="workspace-cell-tools"><el-button link :disabled="busy" @click="edit(row)" :aria-label="'编辑规则 '+row.keyword">编辑</el-button><el-button link :disabled="busy||editing" @click="remove(row)" :aria-label="'移除规则 '+row.keyword">移除</el-button></div></td></tr>
   </tbody></table><p v-if="!rows.length" class="workspace-empty">暂无规则</p>
  </div></section>
  <form class="rule-preview" @submit.prevent="preview"><label>试匹配<el-input v-model="sample" aria-label="试匹配文本" maxlength="10000" placeholder="输入一条评论或私信"/></label><el-button native-type="submit" :disabled="busy||!sample.trim()">试匹配</el-button></form>
  <p v-if="result" class="rule-match" role="status"><template v-if="result.matched"><strong>命中{{result.keyword?'「'+result.keyword+'」':''}}</strong> {{result.reply}}</template><template v-else>未匹配启用的规则</template></p>
  <p v-if="error" class="error" role="alert">{{error}}</p><p v-else-if="message" role="status">{{message}}</p></section>`
};
