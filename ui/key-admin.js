const keyApp=Vue.createApp({setup(){
 const {ref,reactive,computed,onMounted}=Vue,ready=ref(false),setup=ref(false),user=ref(null),records=ref([]),query=ref(''),error=ref(''),busy=ref(false),editor=ref(false),formMessage=ref(''),formError=ref(false),codeOpen=ref(false),issuedCode=ref(''),copyMessage=ref(''),passwordOpen=ref(false),passwordMessage=ref('');
 const section=ref('accounts');
 const empty=()=>({id:'',name:'',baseUrl:'https://api.deepseek.com',model:'deepseek-chat',apiKey:''}),form=reactive(empty()),passwordForm=reactive({currentPassword:'',password:''});
 const filtered=computed(()=>records.value.filter(r=>(r.name+' '+r.model+' '+r.baseUrl).toLowerCase().includes(query.value.toLowerCase())));
 const host=url=>{try{return new URL(url).host;}catch{return '查看接口';}};
 async function call(route,input={}){const response=await fetch('/api/keys/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});const data=await response.json();if(response.status===401){user.value=null;records.value=[];}if(!response.ok)throw Error(data.message||'操作失败');return data;}
 async function refresh(){records.value=(await call('list')).records;}
 async function run(fn){if(busy.value)return;busy.value=true;error.value='';try{await fn();}catch(e){error.value=e.message;}finally{busy.value=false;}}
 async function signedIn(value){user.value=value;setup.value=false;await run(refresh);}
 function clearForm(){Object.assign(form,empty());formMessage.value='';formError.value=false;}
 function edit(record){clearForm();if(record)Object.assign(form,record,{apiKey:''});editor.value=true;}
 async function save(){if(busy.value)return;busy.value=true;formMessage.value='';formError.value=false;try{const result=await call('save',{...form});Object.assign(form,result.record,{apiKey:''});await refresh();formMessage.value='已保存';}catch(e){formError.value=true;formMessage.value=e.message;}finally{busy.value=false;}}
 function toggle(record){return run(async()=>{await call('toggle',{id:record.id,enabled:!record.enabled});await refresh();});}
 async function issue(record){if(record.hasCode){try{await ElementPlus.ElMessageBox.confirm('重新生成后，旧配置码立即失效。','重新生成配置码',{confirmButtonText:'重新生成',cancelButtonText:'取消',type:'warning'});}catch{return;}}await run(async()=>{const value=await call('issue',{id:record.id});issuedCode.value=value.code;copyMessage.value='';codeOpen.value=true;await refresh();});}
 async function copyCode(){try{await navigator.clipboard.writeText(issuedCode.value);copyMessage.value='已复制';}catch{copyMessage.value='请选中上方配置码复制';}}
 async function password(){await run(async()=>{await window.dealerAccess('password',{...passwordForm});passwordForm.currentPassword='';passwordForm.password='';passwordMessage.value='密码已更新';});if(error.value)passwordMessage.value=error.value;}
 function logout(){return run(async()=>{await window.dealerAccess('logout',{});user.value=null;records.value=[];issuedCode.value='';codeOpen.value=false;});}
 onMounted(async()=>{try{const state=await window.dealerAccess('status');setup.value=state.setup;user.value=state.user;if(user.value)await refresh();}catch(e){error.value=e.message;}finally{ready.value=true;}});
 return {section,call,ready,setup,user,records,query,error,busy,editor,form,formMessage,formError,codeOpen,issuedCode,copyMessage,passwordOpen,passwordForm,passwordMessage,filtered,host,signedIn,edit,save,toggle,issue,copyCode,clearForm,password,logout};
}});keyApp.component('managed-account-table',window.ManagedAccountTable);keyApp.component('dealer-login',window.DealerLogin);keyApp.use(ElementPlus,{locale:window.ElementPlusLocaleZhCn});keyApp.mount('#key-app');
