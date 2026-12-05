window.dealerPlatformAccess = (state, profileOrPlatform) => {
 const profile = typeof profileOrPlatform === 'object' ? profileOrPlatform : null;
 let platform = profile?.platform || profileOrPlatform;
 if (profile && platform === 'web') {
  for (const address of [state?.snapshots?.[profile.id]?.url, profile.homeUrl]) {
   try {
    const host = new URL(address).hostname;
    if (/(^|\.)(xiaohongshu\.com|xhslink\.com)$/i.test(host)) { platform = 'xhs'; break; }
    if (/(^|\.)douyin\.com$/i.test(host)) { platform = 'douyin'; break; }
   } catch {}
  }
 }
 const policy = state?.platformAccess?.[platform], legacy = state?.platformPauses?.[platform];
 const historicalWrite = platform === 'xhs' && (legacy?.scope === 'write' ||
  (!legacy?.scope && /^(?:(?:小红书|平台通知|平台|系统)(?:平台)?(?:通知)?(?:提示|提醒)?[：:]?)?多次ai发文(?:或|[/／])互动[。！!]?$/iu.test(String(legacy?.reason||'').normalize('NFKC').replace(/\s/gu,''))));
 const block = historicalWrite ? legacy?.readRestriction : legacy;
 const readAllowed = policy?.readAllowed ?? !block;
 return {platform, readAllowed, writeAllowed:!!platform && platform !== 'xhs' && readAllowed && (policy?.writeAllowed ?? !block),
  reason:policy?.reason || block?.reason || legacy?.reason || '',verificationRequired:policy?.verificationRequired===true};
};
window.PlatformBadge = {
 props: ['platform', 'iconOnly'],
 template: `<span class="platform-chip" :class="[platform,{'icon-only':iconOnly}]" :title="platform==='xhs'?'小红书':platform==='douyin'?'抖音':'网站'"><img v-if="platform==='xhs'||platform==='douyin'" class="platform-logo" :src="'assets/'+platform+'-logo.png'" :alt="platform==='xhs'?'小红书':'抖音'"/><span v-if="!iconOnly">{{platform==='xhs'?'小红书':platform==='douyin'?'抖音':'网站'}}</span></span>`
};
window.PostIdentity = {
 props:['platform'],
 template:'<div class="post-identity"><platform-badge :platform="platform" :icon-only="true"/><div class="post-identity-copy"><slot/></div></div>'
};
window.PlatformPauseNotice={
 props:{state:Object,profiles:Array,needsWrite:Boolean},
 setup(props){
  const paused=Vue.computed(()=>{
   const result=new Map();
   for(const profile of props.profiles||[]){
    const platform=profile?.platform,access=window.dealerPlatformAccess(props.state,profile);
    const alreadyShown=access.verificationRequired&&props.state.platformLoginRequests?.some(row=>row.platform===platform&&row.status==='verification');
    if(!['xhs','douyin'].includes(platform)||alreadyShown||access.writeAllowed||(!props.needsWrite&&access.readAllowed)||result.has(platform))continue;
    const name=platform==='xhs'?'小红书':'抖音';
    result.set(platform,{profile,platform,readOnly:access.readAllowed,
     message:access.verificationRequired?name+'要求安全验证，请用原工作账号在官网手动完成。':
      access.readAllowed?name+'当前仅支持读取。':name+'暂无法读取。'});
   }
   return [...result.values()];
  });
  return {paused};
 },
 template:`<div v-for="row in paused" :key="row.platform" class="platform-pause-notice" :class="{'read-only':row.readOnly}" role="status">{{row.message}}</div>`
};
window.ObservedAvatar = {
 props:['src','revision'],
 template:'<img v-if="src" :key="[src,revision].join(\'|\')" :src="src" class="observed-avatar" alt="" decoding="async" @load="$event.target.dataset.ready=1" @error="delete $event.target.dataset.ready"/>'
};
window.dealerReadNotice = (error,stored) => {
 const raw=String(error?.message||'');
 const reason=/登录|验证|切换|身份|暂缓|频繁|已关闭/.test(raw)&&!/[\\/]{2}|net::/i.test(raw)?raw.replace(/[。！]+$/,''):'平台暂未返回数据，可稍后重试';
 return stored?reason+'。显示上次读取的数据。':reason+'。';
};
window.dealerSnapshotAvatar = (profileId,page,comment) => {
 if(!profileId||!page?.url||!comment?.avatar||comment.author_identity_conflict)return '';
 try{const url=new URL(page.url);return '/api/people-avatar?'+new URLSearchParams({profileId,pagePath:url.origin+url.pathname,commentId:comment.id});}catch{return '';}
};
window.dealerPublicHandle = (state,post,comment) => {
 if(!post||comment?.author_identity_conflict)return '';
 const id=comment?comment.author_id:post.authorId;
 const cached=id&&state.people?.[post.platform+':'+id]?.publicAccount;
 const observed=comment?(post.platform==='xhs'?comment.red_id:comment.douyin_number):post.authorHandle;
 const value=cached||observed;
 return value&&value!==id?value:'';
};
window.PersonTools = {
 props:['state','call','post','comment','profileId','compact','field','detailsOpen','showId'],emits:['details'],
 setup(props,{emit}){
  const {computed,ref,watch,inject}=Vue;
  const expanded=ref(false),note=ref(''),busy=ref(false),feedback=ref('');
  const openLink=inject('openWorkspaceLink');
  const uid=computed(()=>props.comment?(props.comment.author_identity_conflict?'':props.comment.author_id):props.post?.authorId);
  const key=computed(()=>props.post?.platform+':'+uid.value);
  const person=computed(()=>props.state.people?.[key.value]||{});
  const source=computed(()=>props.comment||props.post||{});
  const author=computed(()=>source.value.author||'昵称未获取');
  const handle=computed(()=>window.dealerPublicHandle(props.state,props.post,props.comment));
  const args=()=>({postId:props.post.id,...(props.comment?{commentId:props.comment.id}:{})});
  const avatar=computed(()=>!source.value.author_identity_conflict&&(source.value.avatar||person.value.avatar)?'/api/people-avatar?'+new URLSearchParams(args()):'');
  const home=computed(()=>uid.value?(props.post.platform==='xhs'?'https://www.xiaohongshu.com/user/profile/':'https://www.douyin.com/user/')+encodeURIComponent(uid.value):'');
  const following=computed(()=>props.state.socialActions?.find(a=>a.profileId===props.profileId&&a.kind==='follow'&&a.targetUserId===uid.value));
  const access=computed(()=>window.dealerPlatformAccess(props.state,props.post?.platform));
  watch([key,avatar],()=>{expanded.value=false;feedback.value='';});
  watch(()=>person.value.note,v=>{if(props.field==='details')note.value=v||'';},{immediate:true});
  async function act(name,data){
   if((name==='social_follow'&&!access.value.writeAllowed)||(name==='person_resolve'&&!access.value.readAllowed))return;
   busy.value=true;feedback.value='';
   try{const r=await props.call(name,{...args(),...data});if(r.status==='unknown')feedback.value='关注结果待核实';if(data.note!==undefined){expanded.value=false;if(props.field==='details')emit('details');}}
   catch(e){feedback.value=e.message;}finally{busy.value=false;}
  }
  function toggle(){if(props.field==='actions'){emit('details');return;}expanded.value=!expanded.value;if(expanded.value)note.value=person.value.note||'';}
  function open(){if(home.value&&props.profileId)return openLink({profileId:props.profileId,url:home.value});}
  return {access,expanded,note,busy,feedback,uid,person,author,handle,avatar,home,following,source,act,open,toggle};
 },
 template:`<div class="person-tools" :class="{compact}" @click.stop>
  <div v-if="!field||field==='name'" class="user-mark"><span class="record-avatar" aria-hidden="true"><ui-icon name="person"/><observed-avatar :src="avatar" :revision="source.avatar||person.avatar" class="user-avatar"/></span>
   <a v-if="home&&profileId" class="text-link person-name" :title="author" :href="home" @click.prevent="open">{{author}}</a><span v-else class="person-name" :title="author">{{author}}</span>
   <span v-if="!field&&handle" class="public-handle">{{handle}}</span><span v-if="!field&&source.ipLocation">IP 属地 {{source.ipLocation}}</span>
   <code v-if="showId&&uid" class="record-user-id" :aria-label="'用户 ID '+uid">{{uid}}</code>
  </div>
  <div v-if="uid&&(!field||field==='actions')"  class="user-mark person-actions"><el-button text :disabled="busy" :aria-pressed="!!person.favorite" :aria-label="(person.favorite?'取消收藏':'收藏')+' '+author" @click="act('person_mark',{favorite:!person.favorite})"><ui-icon name="heart"/><span v-if="!compact">{{person.favorite?'已收藏':'收藏'}}</span></el-button>
   <el-button text :aria-expanded="field==='actions'?!!detailsOpen:expanded" @click="toggle">{{(field==='actions'?detailsOpen:expanded)?'收起':compact?'更多':person.note?'查看备注':'备注'}}</el-button>
  </div>
  <div v-if="expanded||field==='details'" class="user-details">
   <button v-if="!handle&&profileId" class="text-link" :disabled="busy||!access.readAllowed" @click="act('person_resolve',{profileId})">获取公开账号</button>
   <el-button text :disabled="busy||!access.writeAllowed||!profileId||following?.status==='confirmed'" @click="act('social_follow',{profileId,confirm:true})">{{following?.status==='confirmed'?'已关注':following?'核实关注':'关注'}}</el-button>
   <form class="user-mark" @submit.prevent="act('person_mark',{note})"><el-input v-model="note" maxlength="2000" aria-label="用户备注" placeholder="用户备注"/><el-button native-type="submit" :loading="busy">保存</el-button></form>
  </div><p v-if="feedback" role="status">{{feedback}}</p>
 </div>`
};
