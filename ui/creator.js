window.CreatorWorkbench={
  components:{DealerDouyinOpen:window.DealerDouyinOpen,TransitionRows:Vue.TransitionGroup},
  props:['state','call','active'],emits:['navigate','create-account','phrases'],
  setup(props,{emit}){
    const {ref,computed,watch,nextTick}=Vue;
    const profiles=computed(()=>props.state.profiles.filter(p=>['xhs','douyin'].includes(p.platform)&&!p.temporary&&!p.archived));
    const accountLabel=p=>(p.platform==='xhs'?'小红书':'抖音')+' · '+(p.displayName||p.name);
    const pid=ref(''),section=ref('分析'),selected=ref(''),topic=ref(''),files=ref([]),draftFiles=ref([]),edit=ref({}),scheduled=ref(null);
    const busy=ref(''),message=ref(''),error=ref(false),expanded=ref(''),autoSync=ref(false),autoReply=ref(false),minutes=ref(30),replyCategory=ref('auto');
    const confirmation=ref(null),dialogOpen=ref(false),actionDone=ref(false),cancelButton=ref(null);
    const planTime=ref(null);let planKey='',planInput='';
    const douyinOpen=ref(false);
    const pageRead=window.usePageCommentProgress();watch(pid,pageRead.dismiss);
    const currentProfile=computed(()=>profiles.value.find(p=>p.id===pid.value));
    const access=computed(()=>window.dealerPlatformAccess(props.state,currentProfile.value));
    const sections=['分析','创作','评论','自动运行'];
    const availableSections=computed(()=>currentProfile.value?.platform==='douyin'?sections.slice(0,2):sections);
    const openCreator=Vue.inject('openCreatorPage');
    const copyResources=computed(()=>(props.state.resources||[]).filter(r=>r.kind==='copy'&&(!r.scope||r.scope===pid.value)));
    function openOfficial(source){if(!access.value.readAllowed)return;return openCreator(currentProfile.value,source?.kind==='copy'?{...source,resourceId:source.id}:source?{title:source.title,body:source.body,tags:source.tags}:{});}
    const account=computed(()=>props.state.creator?.accounts?.[pid.value]);
    const notes=computed(()=>(account.value?.notes||[]).filter(n=>n.listed!==false).slice().sort((a,b)=>(b.published||'').localeCompare(a.published||'')));
    const analysis=computed(()=>account.value?.analysis||{});
    const drafts=computed(()=>(props.state.creator?.drafts||[]).filter(d=>d.profileId===pid.value&&d.purpose!=='self-check'));
    const ownTest=computed(()=>props.state.creator?.drafts?.find(d=>d.profileId===pid.value&&d.purpose==='self-check'));
    async function verifyOwn(){
      await run('本人验证',async()=>{
        const d=await call('self_check',{confirm:true});
        message.value=d.selfComment?.status==='confirmed'?'已核实私密笔记和本人评论。':d.selfComment?.status==='unknown'?'评论已提交，等待读回。':d.message||'验证笔记正在等待平台确认。';
      });
    }
    const draft=computed(()=>drafts.value.find(d=>d.id===selected.value));
    const canEdit=computed(()=>['draft','scheduled','failed'].includes(draft.value?.status));
    const labels={queued:'等待执行',running:'执行中',cancelled:'已取消',unread_replies:'仍有折叠回复',draft:'草稿',scheduled:'已排期',preparing:'正在填表',sending:'正在提交',unknown:'结果待核实',submitted:'平台已接收',published:'已在笔记管理核实',failed:'执行失败',confirmed:'已回复',pending:'待回复',skipped:'已略过'};
    const stats=[['reads','阅读'],['likes','点赞'],['comments','评论'],['favorites','收藏']];
    const beijingTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
    const status=x=>labels[x]||x||'—', fmt=x=>x==null?'—':Number(x).toLocaleString('zh-CN'), time=x=>x?beijingTime.format(new Date(x)):'—';
    const img=m=>'/api/creator/media/'+pid.value+'/'+m.id;
    function populate(d){scheduled.value=d?.scheduleAt?new Date(d.scheduleAt):null;if(!d){edit.value={};draftFiles.value=[];return;}edit.value={title:d.title,body:d.body,tags:d.tags.join(' ')};draftFiles.value=[...d.media];}
    watch(profiles,rows=>{if(!rows.some(p=>p.id===pid.value))pid.value=rows.find(p=>p.id===props.state.activeProfileId)?.id||rows[0]?.id||'';},{immediate:true});
    watch(()=>props.state.activeProfileId,id=>{if(profiles.value.some(p=>p.id===id))pid.value=id;});
    watch(pid,()=>{section.value='分析';selected.value='';expanded.value='';message.value='';topic.value='';files.value=[];planTime.value=null;dialogOpen.value=false;});
    watch(drafts,rows=>{if(!rows.some(d=>d.id===selected.value))selected.value=rows[0]?.id||'';},{immediate:true});
    watch([pid,()=>draft.value?.id],()=>{if(draft.value||!selected.value)populate(draft.value);},{immediate:true});
    watch([pid,()=>access.value.readAllowed,()=>access.value.writeAllowed,()=>account.value?.settings?.sync,()=>account.value?.settings?.reply,()=>account.value?.settings?.minutes,()=>account.value?.settings?.replyCategory],
      ()=>{const s=account.value?.settings;autoSync.value=access.value.readAllowed&&!!s?.sync;autoReply.value=access.value.writeAllowed&&!!s?.reply;minutes.value=s?.minutes||30;replyCategory.value=window.ReplyPhrases.normalizeCategory(s?.replyCategory||'auto')||'auto';},{immediate:true});
    const categoryName=id=>id?props.state.replyCatalog?.find(c=>c.id===window.ReplyPhrases.normalizeCategory(id))?.name:undefined;
    function learnReply(note,comment){
      emit('phrases',{kind:'history',id:comment.id,profileId:pid.value,noteId:note.id,post:note.title,
        draft:comment.authorReply,comment:comment.text,limit:70});
    }
    const call=(name,args={})=>props.call('creator_'+name,{profileId:pid.value,...args});
    async function run(label,fn){if(busy.value||!pid.value)return;busy.value=label;pageRead.dismiss();message.value='';error.value=false;try{await fn();}catch(e){error.value=true;message.value=['同步数据','读取评论'].includes(label)?window.dealerReadNotice(e,label==='同步数据'?account.value?.syncedAt:notes.value.find(n=>n.id===expanded.value)?.commentsReadAt):e.message;}finally{busy.value='';}}
    async function upload(event,isDraft){
      const input=event.target,chosen=[...input.files];input.value='';
      await run('上传配图',async()=>{const target=isDraft?draftFiles:files;if(chosen.length+target.value.length>18)throw Error('每篇最多 18 张图片。');
        for(const file of chosen){if(file.size>32*1024*1024)throw Error('单张配图不能超过 32 MB。');
          const res=await fetch('/api/creator/media/'+pid.value+'?name='+encodeURIComponent(file.name),{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});
          const v=await res.json();if(!res.ok)throw Error(v.error||'图片导入失败');if(!target.value.some(m=>m.id===v.id))target.value.push(v);}
        message.value='已导入所选图片。';});
    }
    let requestId='',lastInput='';
    async function generate(){await run('生成图文',async()=>{const input=JSON.stringify([pid.value,topic.value,files.value.map(f=>f.id)]);if(input!==lastInput||!requestId){requestId=crypto.randomUUID();lastInput=input;}
      const d=await call('generate',{topic:topic.value,images:JSON.stringify(files.value),requestId});selected.value=d.id;populate(d);requestId='';message.value='本地草稿已保存。';});}
    async function save(){const d=await call('edit',{draftId:selected.value,...edit.value,images:JSON.stringify(draftFiles.value)});populate(d);return d;}
    function askPublish(){
      confirmation.value={action:'publish',heading:'发布这篇笔记',profileId:pid.value,draftId:selected.value,title:edit.value.title,author:account.value?.name};
      showConfirmation();
    }
    function askReply(note,comment){
      confirmation.value={action:'reply',heading:'回复这条评论',profileId:pid.value,noteId:note.id,commentId:comment.id,title:note.title,comment:comment.text,author:account.value?.name};
      showConfirmation();
    }
    function showConfirmation(){actionDone.value=false;error.value=false;message.value='';dialogOpen.value=true;}
    function focusCancel(){nextTick(()=>cancelButton.value?.$el?.focus());}
    async function submitConfirmation(){
      const target=confirmation.value;
      if(!access.value.writeAllowed||!target||actionDone.value||!dialogOpen.value)return;
      await run(target.heading,async()=>{
        if(target.profileId!==pid.value)throw Error('当前账号已变更，请重新确认。');
        let result;
        if(target.action==='reply'){
          result=await call('reply',{noteId:target.noteId,commentId:target.commentId,confirm:true});
        }else{
          if(target.draftId!==selected.value||!canEdit.value)throw Error('草稿已变更，请关闭后重新选择。');
          const saved=await save();
          result=await call('publish',{draftId:saved.id,confirm:true});
        }
        actionDone.value=true;
        message.value=result.message||status(result.status);
        error.value=['failed','unknown'].includes(result.status);
      });
    }
    async function scheduleDraft(){
      const at=scheduled.value.toISOString();
      await run('设置排期',async()=>{
        const saved=await save();
        const result=await call('schedule',{draftId:saved.id,at});
        scheduled.value=new Date(result.scheduleAt);
        message.value='已排期，应用运行时会自动发布。';
      });
    }
    async function cancelSchedule(){
      await run('取消排期',async()=>{
        await call('schedule',{draftId:selected.value,at:''});
        scheduled.value=null;
        message.value='已取消草稿排期。';
      });
    }
    async function sync(){await run('同步数据',async()=>{const s=await props.call('operations_sync',{profileId:pid.value});if(currentProfile.value?.platform==='xhs')await props.call('profile_sync',{profileId:pid.value});message.value='已读取 '+s.read+' 篇，平台总数 '+(s.total??'暂缺')+' 篇。';});}
    const openLink=Vue.inject('openWorkspaceLink');
    async function loadComments(n){await run('读取评论',async()=>{const result=await pageRead.read(()=>call('comments',{noteId:n.id}));expanded.value=n.id;message.value='本次读到 '+result.loaded+' 条评论和回复。';});}
    async function plan(){await run('排期选题',async()=>{const at=planTime.value.toISOString(),inputs=JSON.stringify([pid.value,topic.value,files.value.map(m=>m.id),at]);if(inputs!==planInput||!planKey){planKey=crypto.randomUUID();planInput=inputs;}await call('plan',{topic:topic.value,at,images:JSON.stringify(files.value),requestId:planKey});planTime.value=null;planKey='';message.value='已加入选题排期，到点会自动生成图文并发布。';});}
    return {douyinOpen,copyResources,openOfficial,access,pageCommentProgress:pageRead.current,dismissPageComments:pageRead.dismiss,currentProfile,ownTest,verifyOwn,sections,availableSections,plan,planTime,profiles,accountLabel,pid,section,selected,topic,files,draftFiles,edit,scheduled,busy,message,error,expanded,autoSync,autoReply,minutes,replyCategory,categoryName,learnReply,confirmation,dialogOpen,actionDone,cancelButton,focusCancel,account,notes,analysis,drafts,draft,canEdit,status,fmt,time,stats,img,upload,generate,save,askPublish,askReply,submitConfirmation,scheduleDraft,cancelSchedule,sync,loadComments,run,call,emit,pickerLocale:window.ElementPlusLocaleZhCn};
  },
  template:document.getElementById('creator-template').innerHTML
};

