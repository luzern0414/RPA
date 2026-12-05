import {resolveCustomerIdentity} from './customer-identity.mjs';
import {recordActivity,timeActivity} from './acquisition-activity.mjs';
import {storedCommentType} from './acquisition-comment-types.mjs';
import {AcquisitionPool,concurrencyLimit} from './acquisition-pool.mjs';
import {IntentModelBatcher,intentBatchSize,intentRequests} from './intent-batching.mjs';

const modelFailureCodes=new Set(['model_upstream','quota_exhausted','manager_offline','ai_http_error',
 'ai_network','ai_timeout','ai_not_configured','ai_analysis_incomplete','ai_response_invalid','ai_content_filter']);

// Collection owns the browser. Independent posts classify concurrently; all
// batches for the same post share one writer so checkpoints cannot overwrite.
export class AcquisitionIntent {
  constructor(acquisition, job, signal) {
    this.acquisition = acquisition;
    this.progress = job.progress;
    this.job = job;
    this.signal = signal;
    this.posts = new Map();
    this.customers = new Set();
    this.searchSamples = new Map();
    if(this.progress.customerTarget){
      const existing=acquisition.publicState().customers.filter(c=>c.campaignIds.includes(job.campaignId));
      this.existingCustomers=new Set(existing.map(c=>c.id));
      this.existingLeads=new Set(existing.flatMap(c=>c.leadIds));
      this.targetCustomers=new Set();
    }
    this.pool = new AcquisitionPool({
      concurrency:concurrencyLimit(acquisition.s.config?.acquisition?.intentConcurrency,5,5),signal,
      onChange:pool=>{this.progress.intentActive=pool.active>0;this.progress.intentRunning=pool.active;this.progress.intentQueued=pool.queue.length;}
    });
    try {
      this.useModel = !!acquisition.s.ai?.status?.()?.configured;
      this.progress.intentMode = this.useModel ? 'model' : 'rules';
    } catch {
      this.useModel = false;
      this.progress.intentMode = 'fallback';
    }
    if(this.useModel)this.modelBatcher=new IntentModelBatcher({
      complete:(...args)=>acquisition.s.ai.complete(...args),progress:this.progress,signal,
      maxRows:intentBatchSize(acquisition.s.config.acquisition.analysisBatchSize),requests:intentRequests(acquisition.s),
      onChange:()=>acquisition.s.changed('acquisition-progress'),
    });
  }

  get tail(){return this.pool.idle();}
  get pending(){return this.pool.pending;}
  get targetReached(){return !!this.targetCustomers&&this.targetCustomers.size>=this.progress.customerTarget;}
  finishReading(){this.modelBatcher?.drain();}
  resumeReading(){if(this.modelBatcher)this.modelBatcher.draining=false;}

  observe(post, ids) {
    if (ids.length===0 || this.signal.aborted) return;
    let row = this.posts.get(post.id);
    if (!row) {
      row = {seen:new Set(),checked:new Set(),typed:new Set(),skipped:new Set(),waiting:new Set(),buyers:new Set(),scheduled:false};
      this.posts.set(post.id,row);
    }
    for (const id of ids) {
      if (!row.seen.has(id)) row.waiting.add(id);
      row.seen.add(id);
    }
    if (!row.waiting.size || row.scheduled) return;
    this.keywordProgress?.updatePost(post.id,{identifying:true});
    this.schedule(post,row);
  }

  schedule(post,row){
    row.scheduled = true;
    let endStep;
    this.pool.run(post.id,async () => {
     try{
      const selected = row.waiting;
      row.waiting = new Set();
      if (this.signal.aborted) return;
      this.progress.intentStartedAt??=new Date().toISOString();
      this.progress.intentActive = true;
      row.intentSeq=recordActivity(this.progress,'intent',{post,detail:`已读 ${row.seen.size} 条 · 正在识别意向`},row.intentSeq);
      endStep=timeActivity(this.progress,row.intentSeq,'识别意向');this.acquisition.s.changed?.();
      const checked = new Set();
      let modelRequests=0;
      const update = (done, leads, comments, analysisProgress) => {
        modelRequests=analysisProgress.requests;
        for (const id of selected) {
          const comment=comments.get(id);
          if(comment?.attachmentOnly){
            if(!row.skipped.has(id)){
              row.skipped.add(id);this.progress.intentSkipped=(this.progress.intentSkipped||0)+1;
            }
            continue;
          }
          if(comment&&!row.typed.has(id)&&storedCommentType(comment)){
            row.typed.add(id);
            this.progress.commentTypesChecked=(this.progress.commentTypesChecked||0)+1;
          }
          if (checked.has(id) || !done.has(id)) continue;
          checked.add(id);
          row.checked.add(id);
          this.progress.intentChecked++;
          const platformState=this.job.platforms?.find(s=>s.platform===post.platform);
          if(platformState)platformState.checked=(platformState.checked||0)+1;
          const lead = leads.get(id);
          if (lead) {
            const person=resolveCustomerIdentity(lead,comment);
            row.buyers.add(person.id);this.customers.add(person.id);
            if(this.targetCustomers&&person.authorId&&!this.existingCustomers.has(person.id)&&!this.existingLeads.has(lead.id)){
              this.targetCustomers.add(person.id);
              this.progress.targetCustomers=this.targetCustomers.size;
              this.progress.customerTargetReached=this.targetReached;
            }
          }
        }
        this.progress.intentCustomers = this.customers.size;
        const pending=row.seen.size-row.checked.size-row.skipped.size;
        this.keywordProgress?.updatePost(post.id,{identifying:true,intentIssue:false},row.buyers);
        const brief=[row.buyers.size?`意向 ${row.buyers.size} 人`:'',pending?`待识别 ${pending} 条`:''].filter(Boolean).join(' · ');
        const detail=[`已分类 ${row.typed.size} 条`,`已识别 ${row.checked.size} 条`,`待复核 ${pending} 条`,
          ...(row.skipped.size?[`无文字 ${row.skipped.size} 条`]:[]),`意向客户 ${row.buyers.size} 人`].join(' · ');
        row.intentSeq=recordActivity(this.progress,'intent',{post,brief,detail},row.intentSeq);
      };
      const options = {selected, update, rulesOnly:!this.useModel, campaignId:this.job.campaignId,modelBatcher:this.modelBatcher};
      try {
        await this.acquisition.analyze(post,this.signal,null,options);
      } catch (error) {
        if (this.signal.aborted) return;
        if (options.rulesOnly) throw error;
        // A missing or unverifiable row only affects the current post. The
        // provider may still be able to judge the following posts normally.
        const incomplete = error.code === 'ai_analysis_incomplete';
        if (!incomplete) this.useModel = false;
        this.progress.intentMode = 'fallback';
        const modelFailure={code:modelFailureCodes.has(error.code)?error.code:'ai_unavailable',requests:modelRequests};
        const http=String(error.message||'').match(/\bHTTP (\d{3})\b/u);
        if(http)modelFailure.httpStatus=Number(http[1]);
        this.progress.intentModelFailure=modelFailure;
        recordActivity(this.progress,'fallback',{post,detail:incomplete?'本帖部分评论未获有效判定，已用本地规则补查':'模型暂不可用，已转本地规则识别'});
        await this.acquisition.analyze(post,this.signal,null,{...options,rulesOnly:true,modelFailure});
      }
     }catch{
      if(!this.signal.aborted){this.progress.intentIssue=true;recordActivity(this.progress,'issue',{post,detail:'本帖意向识别未完成，剩余评论待复核'});}
     }finally{
      endStep?.();row.scheduled=false;
      const identifying=row.waiting.size>0&&!this.signal.aborted;
      const intentIssue=row.seen.size>row.checked.size+row.skipped.size;
      this.keywordProgress?.updatePost(post.id,{identifying,intentIssue});
      if(row.waiting.size&&!this.signal.aborted)this.schedule(post,row);
      this.acquisition.s.changed?.();
     }
    }).catch(()=>{this.progress.intentIssue=true;});
  }

  finishSamples(close=true) {
    if(close)this.modelBatcher?.close();
    for(const [sample,posts] of this.searchSamples){
      const buyers=new Set();
      let observed=0,checked=0,categorized=0,skipped=0;
      for(const id of posts){
        const row=this.posts.get(id);
        if(!row)continue;
        observed+=row.seen.size;
        checked+=row.checked.size;
        categorized+=row.typed.size;
        skipped+=row.skipped.size;
        for(const person of row.buyers)buyers.add(person);
      }
      if(observed){
        sample.comments=observed;sample.checked=checked;sample.categorized=categorized;
        if(skipped)sample.skipped=skipped;
        if(checked+skipped===observed)sample.customers=buyers.size;
      }
    }
    this.searchSamples.clear();
  }
}
