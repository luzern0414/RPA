window.ManagedAccountTable = {
  props:['configs','call'],
  setup(props) {
    const {ref,reactive,onMounted}=Vue;
    const query=ref(''),scope=ref('all');
    const rows=ref([]),error=ref(''),busy=ref(false),editing=ref(false),detail=ref(null);
    const visible=Vue.computed(()=>rows.value.filter(r=>(scope.value==='all'||r.enabled===(scope.value==='enabled'))&&r.username.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())).sort((a,b)=>a.username.localeCompare(b.username,'zh-CN')));
    const empty=()=>({id:'',username:'',password:'',configId:'',limit:null,localLogin:false});
    const form=reactive(empty()),actual=ref(null),receipt=ref('');
    async function refresh(){rows.value=(await props.call('accounts')).accounts;if(detail.value)detail.value=rows.value.find(r=>r.id===detail.value.id);}
    async function run(fn){if(busy.value)return;busy.value=true;error.value='';try{await fn();}catch(e){error.value=e.message;}finally{busy.value=false;}}
    function edit(r){error.value='';Object.assign(form,empty(),r?{id:r.id,username:r.username,configId:r.configId||'',limit:r.limit,localLogin:r.localLogin}:{});editing.value=true;}
    function save(){return run(async()=>{await props.call('account_save',{...form,limit:form.limit===''?null:form.limit});form.password='';await refresh();editing.value=false;});}
    function toggle(r){return run(async()=>{await props.call('account_save',{id:r.id,enabled:!r.enabled});await refresh();});}
    function usage(r){detail.value=r;receipt.value='';actual.value=null;error.value='';}
    function settle(){return run(async()=>{await props.call('account_settle',{id:detail.value.id,requestId:receipt.value,total:actual.value});await refresh();receipt.value='';actual.value=null;});}
    const number=n=>n===null?'不限':n.toLocaleString('zh-CN');
    onMounted(()=>run(refresh));
    return {rows,visible,query,scope,error,busy,editing,detail,form,actual,receipt,edit,save,toggle,usage,settle,number,refresh};
  },
  template:`<section class="wb-card key-list"><div class="key-toolbar"><h2>客户端账号</h2><el-input v-model="query" aria-label="搜索客户端账号" clearable placeholder="搜索用户名"/><el-select v-model="scope" aria-label="账号状态"><el-option value="all" label="全部状态"/><el-option value="enabled" label="启用"/><el-option value="disabled" label="禁用"/></el-select><el-button type="primary" @click="edit()" :disabled="busy">新增账号</el-button></div>
  <p v-if="error&&!editing&&!detail" class="error" role="alert">{{error}}</p>
  <div class="managed-table"><table><thead><tr><th>用户名</th><th>API 配置</th><th>总额度</th><th>已用 Token</th><th>预留</th><th>剩余</th><th>状态</th><th>操作</th></tr></thead>
  <tbody><tr v-for="r in visible" :key="r.id"><td>{{r.username}}</td><td>{{configs.find(c=>c.id===r.configId)?.name||(r.configId?.startsWith('desktop-key-')?'原有本机配置':'待分配')}}</td><td>{{number(r.limit)}}</td><td><button class="usage-link" @click="usage(r)">{{number(r.used)}}</button></td><td>{{number(r.reserved)}}</td><td>{{number(r.remaining)}}</td><td>{{r.enabled?'启用':'禁用'}}</td><td><el-button link @click="edit(r)">编辑</el-button><el-button link :disabled="busy" @click="toggle(r)">{{r.enabled?'禁用':'启用'}}</el-button></td></tr></tbody></table></div>
  <p v-if="!visible.length&&!busy">{{rows.length?'没有匹配的账号':'暂无客户端账号'}}</p>
  <el-dialog v-model="editing" :title="form.id?'编辑账号':'新增账号'" width="510px" @closed="form.password=''"><form class="settings-form" @submit.prevent="save">
  <label>用户名<el-input aria-label="客户端用户名" v-model="form.username" :disabled="!!form.id" maxlength="40" /></label>
  <label v-if="!form.localLogin">{{form.id?'重设密码':'初始密码'}}<el-input aria-label="客户端密码" v-model="form.password" type="password" show-password autocomplete="new-password" :placeholder="form.id?'留空保留密码':'至少 12 个字符'" /></label>
  <label>API 配置<el-select aria-label="分配 API 配置" v-model="form.configId" clearable placeholder="选择配置"><el-option v-if="form.configId?.startsWith('desktop-key-')" :value="form.configId" label="原有本机配置"/><el-option v-for="c in configs" :key="c.id" :value="c.id" :label="c.name+' · '+c.model" :disabled="!c.enabled||(c.ownerAccountId&&c.ownerAccountId!==form.id)" /></el-select></label>
  <label>累计 Token 额度<input aria-label="累计 Token 额度" v-model.number="form.limit" type="number" step="1" min="0" placeholder="不限" /></label>
  <p v-if="error" class="error" role="alert">{{error}}</p><el-button native-type="submit" type="primary" :disabled="busy||!form.username||(!form.id&&!form.password)">保存账号</el-button></form></el-dialog>
  <el-dialog :model-value="!!detail" title="Token 用量" width="600px" @close="detail=null"><template v-if="detail"><p>{{detail.username}} · 已用 {{number(detail.used)}} · 预留 {{number(detail.reserved)}}</p>
  <div v-for="h in detail.holds" :key="h.id" class="quota-row"><span>{{h.at.replace('T',' ').slice(0,19)}} UTC · {{number(h.amount)}} 预留</span><el-button link @click="receipt=h.id">核账</el-button></div>
  <form v-if="receipt" class="settings-form" @submit.prevent="settle"><label>上游账单实际 Token<input v-model.number="actual" type="number" step="1" min="0" /></label><el-button native-type="submit" :disabled="busy||!Number.isSafeInteger(actual)">确认入账</el-button></form>
  <div v-for="r in detail.recent" :key="r.id" class="quota-row"><time>{{new Date(r.at).toLocaleString('zh-CN')}}</time><span>{{r.model}}</span><span>{{r.usage?.total??0}} Token</span></div><p v-if="error" class="error">{{error}}</p></template></el-dialog></section>`
};
