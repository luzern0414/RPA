import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ensure,RpaError} from './policy.mjs';
import {observedAvatar} from './account-profile.mjs';
import {postIdentity,mergeComments,CommentObservations,collectionReasons} from './collection.mjs';
import {commentAuthorFields} from './customer-identity.mjs';

const sourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function collectorPaths(){
 const root=process.resourcesPath&&sourceRoot.includes('app.asar')?path.join(process.resourcesPath,'collector'):sourceRoot;
 return {root,python:path.join(root,'.runtime/python/cpython-3.11.15-windows-x86_64-none/python.exe'),packages:path.join(root,'.runtime/site-packages'),worker:path.join(root,'scripts/mediacrawler-worker.py'),source:path.join(root,'integrations/MediaCrawler')};
}
export function normalizeComment(platform,row,parent=null){
 const x=platform==='xhs',user=(x ? row.user_info || row.user : row.user || row.user_info) || {},rawId=String((x ? row.id || row.cid : row.cid || row.id) || '');
 if(!rawId)return null;
 const key=value=>value?x?'comment-'+String(value).replace(/^comment-/,''):String(value):null;
 const author=commentAuthorFields(platform,null,{
  id:key(rawId),rawCommentId:rawId,author:user.nickname,author_id:x ? user.user_id ?? user.userId : user.sec_uid ?? user.secUid,
  author_url:user.profile_url ?? user.profileUrl,red_id:x ? user.red_id ?? user.redId ?? user.redid ?? user.xhs_number : null,
  douyin_number:x?null:(user.unique_id || user.uniqueId || user.short_id || user.shortId || null)
 });
 const ms=Number(x?row.create_time:row.create_time*1000),date=Number.isFinite(ms)&&ms>0?new Date(ms).toISOString():null;
 const rawLikes=row.like_count??row.digg_count;
 const likes=typeof rawLikes==='number'||typeof rawLikes==='string'&&/^\d+$/u.test(rawLikes)?Number(rawLikes):null;
 return {id:key(rawId),...author,
 ...(!x&&/^\d+$/u.test(rawId)?{native_id:rawId}:{}),
 text:String(row.content??row.text??''),time:date||'',publishedAt:date,
 ...(Number.isSafeInteger(likes)&&likes>=0?{likes,likeCount:likes}:{}),
 parent_id:parent?key((x?row.target_comment?.id:row.reply_to_reply_id)||parent):null,thread_id:parent?key(parent):null,
 reply_count:Number(row.sub_comment_count??row.reply_comment_total??0),ipLocation:String(row.ip_location||row.ip_label||''),avatar:observedAvatar(user),source:'MediaCrawler',rawCommentId:rawId};
}
export function searchPosts(platform,data){
 const rows=platform==='xhs'?data.items||[]:data.data||[];
 return rows.flatMap(row=>{
  const card=platform==='xhs'?row.note_card:row.aweme_info||row.aweme_mix_info?.mix_items?.[0];
  const rid=String(platform==='xhs'?row.id||card?.note_id||'':card?.aweme_id||'');if(!card||!rid)return [];
  const url=platform==='xhs'?`https://www.xiaohongshu.com/explore/${rid}?xsec_token=${encodeURIComponent(row.xsec_token||card.xsec_token||'')}&xsec_source=pc_search`:`https://www.douyin.com/video/${rid}`;
  if(!postIdentity(platform,url))return [];
  const author=card.user||card.author||{},metrics=card.interact_info||card.statistics||{};
  const count=v=>{if(v==null||v==='')return null;const s=String(v).replaceAll(',',''),n=parseFloat(s);return Number.isFinite(n)?Math.round(n*(s.includes('万')?1e4:s.includes('亿')?1e8:1)):null;};
  const raw=Number(card.create_time||card.time),ms=raw>0?(raw<1e12?raw*1000:raw):NaN;
  return [{url,title:card.display_title||card.title||card.desc||'未显示标题',summary:card.desc||'',author:author.nickname||'',authorId:author.user_id||author.sec_uid||'',authorHandle:author.red_id||author.unique_id||author.short_id||'',avatar:observedAvatar(author),cover:card.cover?.url_default||card.video?.cover?.url_list?.[0]||'',ipLocation:String(card.ip_location||card.ip_label||''),publishedAt:Number.isFinite(ms)?new Date(ms).toISOString():null,reportedComments:count(metrics.comment_count),metrics:{likes:count(metrics.liked_count??metrics.digg_count),favorites:count(metrics.collected_count??metrics.collect_count),shares:count(metrics.share_count)}}];
 });
}
export class MediaCrawler {
 constructor(browser){this.browser=browser;}
 status(){const paths=collectorPaths();return {available:fs.existsSync(paths.python)&&fs.existsSync(paths.worker)&&fs.existsSync(paths.source),engine:'MediaCrawler',commit:'6b1f1693af27026be53044c6f091859c158e7c7b',license:'非商业学习使用许可证 1.1'};}
 async request(profile,operation,args={},signal){
  ensure(this.status().available,'collector_missing','采集组件未安装，请运行安装说明中的环境准备步骤。');
  ensure(!signal?.aborted,'cancelled','已停止采集。');const files=collectorPaths();
  let auth={};if(operation!=='doctor'){
   const {ses,wc}=await this.browser.get(profile),domain=profile.platform==='xhs'?'xiaohongshu.com':'douyin.com';
   const cookies=(await ses.cookies.get({})).filter(c=>c.domain===domain||c.domain.endsWith('.'+domain));
   const storage=await this.browser.evaluate(profile,()=>{try{return {xmst:localStorage.getItem('xmst')||'',HasUserLogin:localStorage.getItem('HasUserLogin')||''};}catch{return {};}});
   auth={cookies:Object.fromEntries(cookies.map(c=>[c.name,c.value])),userAgent:wc.getUserAgent(),storage};
  }
  return new Promise((resolve,reject)=>{
   const child=spawn(files.python,['-X','utf8','-B',files.worker],{cwd:files.source,env:{...process.env,PATH:path.join(files.root,'.runtime/node')+path.delimiter+process.env.PATH,PYTHONPATH:files.packages,PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1',PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe'],windowsHide:true});let output='',done=false;
   const finish=(error,data)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);if(error)reject(error);else resolve(data);};
   const cancel=()=>{child.kill();finish(new RpaError('cancelled','已停止采集。'));};
   const timer=setTimeout(()=>{child.kill();finish(new RpaError('collector_timeout','采集接口响应超时，已停止本次请求。'));},40000);
   signal?.addEventListener('abort',cancel,{once:true});child.on('error',()=>finish(new RpaError('collector_start','采集组件启动失败。')));
   child.stderr.resume(); // Never log upstream errors, which may contain signed URLs/cookies.
   child.stdout.setEncoding('utf8');child.stdout.on('data',part=>{output+=part;if(output.length>12*1024*1024){child.kill();finish(new RpaError('collector_size','接口数据超过单页上限。'));}});
   child.on('close',()=>{if(done)return;try{const value=JSON.parse(output);if(value.ok)finish(null,value.data);else finish(new RpaError(value.code,value.message));}catch{finish(new RpaError('collector_response','采集组件未返回有效结果。'));}});
   child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({source:files.source,platform:profile?.platform,operation,arguments:args,...auth})+'\n');
  });
 }
 async search(profile,query,signal){const data=await this.request(profile,'search',{query,sort:'latest'},signal);return {posts:searchPosts(profile.platform,data),hasMore:!!data.has_more};}
 async ownPosts(profile,owner){
  const found=new Map(),seen=new Set();let cursor='',complete=false;
  const number=value=>value===null||value===undefined||value===''?null:Number.isFinite(Number(value))?Number(value):null;
  for(let round=0;round<10;round++){
   const data=await this.request(profile,'own_posts',{owner,cursor});
   ensure(Array.isArray(data.aweme_list),'collector_schema','平台作品数据结构变化，请稍后重试。');
   for(const row of data.aweme_list){
    const id=String(row.aweme_id||'');if(!/^\d+$/.test(id))continue;
    const metrics=row.statistics||{};
    found.set(id,{id,authorId:row.author?.sec_uid||'',title:row.desc||'未显示标题',url:'https://www.douyin.com/video/'+id,
     published:Number(row.create_time)>0?new Date(Number(row.create_time)*1000).toISOString():null,
     metrics:{reads:number(metrics.play_count),likes:number(metrics.digg_count),comments:number(metrics.comment_count),favorites:number(metrics.collect_count)}});
   }
   if(!data.has_more){complete=true;break;}
   const next=String(data.max_cursor??'');if(!next||seen.has(next)||!data.aweme_list.length)break;
   seen.add(next);cursor=next;await this.browser.collectionPause();
  }
  return {notes:[...found.values()],complete,total:complete?found.size:null};
 }
 async collect({profile,post,limit,config,signal,onProgress}){
  ensure(limit===Infinity||Number.isInteger(limit)&&limit>=1&&limit<=config.maxCollectedComments,'invalid_limit','读取数量超出范围。');
  const started=Date.now(),x=profile.platform==='xhs',rid=post.id.split(':')[1],token=new URL(post.url).searchParams.get('xsec_token')||'';
  let rows=post.comments||[],cursor=x?'':0,rounds=0,rawCount=0,reason='running',rootsFinished=false,repliesFinished=true,seen=new Set(),observed=new Set();
  const publish=async()=>onProgress({comments:rows,observedIds:[...observed],coverage:{source:'MediaCrawler',loaded:rows.length,roots:rows.filter(c=>!c.thread_id&&!c.parent_id).length,replies:rows.filter(c=>c.thread_id||c.parent_id).length,rounds,reason,message:collectionReasons[reason],ordering:{applied:false,label:'平台默认顺序采集；已读评论按时间倒序'},all_comments_verified:false,pages_finished:rootsFinished&&repliesFinished,elapsedMs:Date.now()-started}});
  const check=()=>{if(signal?.aborted)return 'cancelled';if(Date.now()-started>=config.collectionTimeoutMs||rounds>=config.collectionMaxRounds)return 'time_limit';if(observed.size>=limit)return 'limit';return null;};
  const page=async(operation,args)=>{if(rounds)await this.browser.collectionPause();const result=await this.request(profile,operation,{id:rid,token,...args},signal);rounds++;ensure(Array.isArray(result?.comments),'collector_schema','平台返回的评论结构已变化。');rawCount+=result.comments.length;return result;};
  const morePages=value=>{
   ensure([true,false,1,0,'1','0'].includes(value),'collector_schema','评论分页未说明是否已到末页。');
   return value===true||value===1||value==='1';
  };
  const priorRows=new Map(rows.map(row=>[row.id,row]));
  const identities=new CommentObservations(priorRows,post.id);
  const add=(items,parent)=>{
   if(!items.length)return;
   const incoming=[];
   for(const raw of items){
    if(!raw||typeof (raw.content??raw.text)!=='string')continue;
    const c=normalizeComment(profile.platform,raw,parent);
    if(c?.text.trim())incoming.push(c);
   }
   const resolved=identities.resolve(incoming);
   const converted=[];
   for(const c of resolved.rows){
    if(observed.size<limit)observed.add(c.id);
    else if(!observed.has(c.id)&&!priorRows.has(c.id))continue;
    identities.remember(c);
    converted.push(c);
   }
   if(converted.length)rows=mergeComments(rows,converted,{postId:post.id,profileId:profile.id,capturedAt:new Date().toISOString()});
  };
  try{
   while(!(reason=check())){
    const marker=String(cursor);if(seen.has(marker)){reason='stalled';break;}seen.add(marker);
    const data=await page('comments',{cursor});add(data.comments);reason='running';await publish();
    if(observed.size>=limit){reason='limit';break;}
    for(const root of data.comments){
     if(!root||!(root.id||root.cid))continue;
     const parent=String(root.id||root.cid),children=root.sub_comments||root.reply_comment||[];add(children,parent);
     let more=x?!!root.sub_comment_has_more:Number(root.reply_comment_total||0)>children.length,sub=x?root.sub_comment_cursor||'':children.length,visited=new Set();
     while(more){const stop=check();if(stop){reason=stop;repliesFinished=false;break;}
      if(visited.has(String(sub))){reason='stalled';repliesFinished=false;break;}visited.add(String(sub));
      const part=await page('replies',{parent,cursor:sub});add(part.comments,parent);sub=part.cursor;reason='running';await publish();more=morePages(part.has_more);
     }
     if(reason!=='running')break;
    }
    if(reason!=='running')break;
    if(observed.size>=limit){reason='limit';break;}
    if(!morePages(data.has_more)){
     ensure(observed.size||!(rawCount||data.total>0||post.reportedComments>0||post.comments?.length),'collector_schema','分页返回的零条评论尚未与原帖核实。');
     rootsFinished=true;reason='end_observed';break;
    }
    if(!data.comments.length||data.cursor==null){reason='stalled';break;}cursor=data.cursor;
   }
  }catch(error){reason=signal?.aborted?'cancelled':error.code==='platform_gate'?'blocked':'failed';await publish();if(reason==='failed')throw error;}
  reason ||= 'time_limit';await publish();return {comments:rows,observedIds:[...observed],reason};
 }
}
