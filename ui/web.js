window.WebCollection={
  props:['state','call','active'],
  setup(props){
    const {ref,computed,watch}=Vue;
    const mode=ref('search'),input=ref(''),provider=ref('exa'),limit=ref(5),follow=ref(false);
    const chosen=ref(''),job=ref(null),page=ref(null),busy=ref(''),message=ref(''),error=ref(false),expanded=ref(''),savedFolder=ref('');
    const jobs=computed(()=>props.state.webResearch?.jobs||[]);
    const selected=computed(()=>jobs.value.find(j=>j.id===chosen.value)||jobs.value[0]);
    const activeJob=computed(()=>jobs.value.some(j=>['running','verification','login'].includes(j.status)));
    const gate=computed(()=>['verification','login'].includes(job.value?.status));
    const label=s=>({running:'采集中',verification:'等待验证',login:'等待登录',cancelled:'已停止',completed:'已完成',failed:'采集失败',empty:'无结果',partial:'部分完成',interrupted:'已中断',limited:'网站限流'})[s]||s;
    const time=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
    let request=0,detailRequest=0;
    async function refresh(){
      const id=selected.value?.id,seq=++request;
      if(!props.active||!id){if(!id)job.value=null;return;}
      if(job.value?.id!==id){job.value=null;expanded.value='';page.value=null;savedFolder.value='';}
      try{const v=await props.call('web_job',{jobId:id});if(seq===request&&selected.value?.id===id)job.value=v;}
      catch(e){if(seq===request){message.value=e.message;error.value=true;}}
    }
    watch([()=>props.active,()=>selected.value?.id,()=>selected.value?.revision],refresh,{immediate:true});
    watch(mode,v=>{input.value='';follow.value=v==='url';message.value='';});
    async function act(key,fn){
      if(busy.value)return;busy.value=key;message.value='';error.value=false;savedFolder.value='';
      try{await fn();}catch(e){error.value=true;message.value=e.message;}finally{busy.value='';}
    }
    function start(){
      return act('start',async()=>{
        const result=await props.call('web_start',{mode:mode.value,input:input.value.trim(),provider:provider.value,limit:limit.value,follow:follow.value});
        chosen.value=result.id;await refresh();
      });
    }
    function control(key){
      const id=job.value?.id;
      return act(key,async()=>{await props.call('web_'+key,{jobId:id});if(key==='show')message.value='原网页已打开，完成后回到此处继续。';await refresh();});
    }
    function exportJob(format){return act(format,async()=>{const r=await props.call('web_export',{jobId:job.value.id,format});message.value='已导出 '+r.pages+' 篇网页至 '+r.path;savedFolder.value='exports';});}
    function openFolder(folder){return act('folder',async()=>{const r=await props.call('web_folder',{jobId:job.value.id,folder});message.value='已打开 '+r.path;savedFolder.value=folder;});}
    function original(){return act('original',async()=>{await props.call('web_original',{jobId:job.value.id,pageId:page.value.id});message.value='原网页已在桌面采集浏览器打开。';});}
    async function togglePage(row){
      const seq=++detailRequest;
      if(expanded.value===row.id){expanded.value='';page.value=null;return;}
      const id=job.value.id;expanded.value=row.id;page.value=null;
      try{const result=await props.call('web_page',{jobId:id,pageId:row.id});if(detailRequest===seq&&job.value?.id===id&&expanded.value===row.id)page.value=result;}
      catch(e){if(detailRequest===seq){message.value=e.message;error.value=true;expanded.value='';}}
    }
    function download(index){
      const args={jobId:job.value.id,pageId:page.value.id,asset:index};
      return act('download',async()=>{const r=await props.call('web_download',args);message.value='已下载至 '+r.path;savedFolder.value='downloads';await refresh();});
    }
    const jobName=j=>/^https?:\/\//i.test(j.input||'')?'网页采集 · '+time(j.created||j.updated||Date.now()):j.input;
    return {jobName,mode,input,provider,limit,follow,chosen,job,page,busy,message,error,expanded,savedFolder,jobs,selected,activeJob,gate,label,time,start,control,exportJob,togglePage,download,openFolder,original};
  },
  template:'#web-template'
};
