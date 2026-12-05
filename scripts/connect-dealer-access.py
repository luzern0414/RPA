from pathlib import Path
p=Path(__file__).resolve().parents[1]/'ui/app.js';s=p.read_text(encoding='utf-8')
s=s.replace("const app=createApp({setup(){", "const app=createApp({setup(){\n const auth=reactive({ready:false,required:true,setup:false,user:null});")
s=s.replace("accounts:'账号管理'};", "accounts:'账号管理',settings:'设置',admin:'后台管理'};")
s=s.replace("'records','accounts'];", "'records','accounts','settings','admin'];")
s=s.replace("if (!routes.includes(to)) return;", "if (!routes.includes(to)||(to==='admin'&&auth.user?.role!=='admin')) return;")
s=s.replace("try{const r=await fetch('/api/state');if(!r.ok)", "try{const r=await fetch('/api/state');if(r.status===401&&auth.required){stream?.close();auth.user=null;window.desktop?.setBrowserBounds({x:0,y:0,width:0,height:0,visible:false});return;}if(!r.ok)")
start=s.index(' onMounted(async()=>');end=s.index('\n onBeforeUnmount(',start)
s=s[:start]+''' async function connectState(){
   await nextTick();await fetchState();stream?.close();
   stream=new EventSource('/api/events');stream.addEventListener('state',e=>{Object.assign(state,JSON.parse(e.data));connection.value='connected';});stream.addEventListener('changed',fetchState);stream.onerror=async()=>{connection.value='offline';if(auth.required){const current=await window.dealerAccess('status');if(!current.user){auth.user=null;stream?.close();scheduleBounds();}}};stream.onopen=()=>connection.value='connected';
   observer?.disconnect();observer=new ResizeObserver(scheduleBounds);if(browserHost.value)observer.observe(browserHost.value);scheduleBounds();
 }
 async function signedIn(user){auth.user=user;auth.setup=false;loadError.value='';go('acquisition');await connectState();}
 async function signOut(){await run('signout','access',async()=>{await window.dealerAccess('logout',{});stream?.close();auth.user=null;state.profiles=[];state.snapshots={};state.activeProfileId=null;state.drafts=[];scheduleBounds();});if(feedback.access?.type==='error')loadError.value=feedback.access.message;}
 onMounted(async()=>{window.addEventListener('comment-location',e=>{feedback.browse={type:e.detail.status==='failed'?'error':'info',locate:true,message:e.detail.message};});syncRoute();window.addEventListener('workbench-link',openNamedLink);window.addEventListener('hashchange',syncRoute);window.addEventListener('resize',scheduleBounds);window.addEventListener('scroll',scheduleBounds,true);
  try{Object.assign(auth,await window.dealerAccess('status'));}catch(e){loadError.value=e.message;}finally{auth.ready=true;}
  if(!auth.required||auth.user)await connectState();
 });''' + s[end:]
s=s.replace(' return {tool,state,',' return {auth,signedIn,signOut,tool,state,')
s=s.replace("app.use(ElementPlus);app.mount('#app');", "app.component('dealer-login',window.DealerLogin);app.component('dealer-settings',window.DealerSettings);app.use(ElementPlus);app.mount('#app');")
p.write_text(s,encoding='utf-8')
print('Dealer authentication UI connected')
