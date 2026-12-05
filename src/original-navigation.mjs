import {searchControls} from './search-browser.mjs';
import {inspectSocial} from './social-dom.mjs';
import {postIdentity} from './collection.mjs';
import {RpaError} from './policy.mjs';
import {extractPage} from '../vendor/luz-crawl-functions.mjs';

// Douyin can render the description outside the dedicated player node.
export function isDouyinDetail(page,url,nativeId){
 return !!nativeId&&page?.target_present&&page.post?.url===url&&String(page.post.id)===nativeId&&page.post.content_present;
}

const douyinDetailProof=`if(!own.noteBody){
  const work=new URL(location.href),parts=work.pathname.split('/').filter(Boolean);
  const id=parts.length===2&&['video','note'].includes(parts[0])?parts[1]:work.searchParams.get('modal_id');
  if(id&&/^[0-9]+$/.test(id)){
   const page=(${extractPage})({platform:'douyin',requestedURL:location.href,readinessOnly:true,includePresentation:false,access_mode:'authorized_browser'});
   if(page.gate)return {gate:page.gate};
   return {owner:own.accountId||null,body:!!(${isDouyinDetail})(page,location.href,id)};
  }
 }`;
// Execute only our ordinary, read-only page inspections in the committed top document.
// Keep the request location exact and use the visible self entry or confirmed reader session.
const proofScript=(platform,url)=>`(()=>{if(location.href!==${JSON.stringify(url)})return null;
 const state=(${searchControls})({platform:${JSON.stringify(platform)},workDetail:true});
 if(state.gate||state.login)return {gate:state.gate||'login_required'};
 const own=(${inspectSocial})({platform:${JSON.stringify(platform)},limit:0,fixtureIdentity:false,requireVisibleSelf:true});
 ${platform==='douyin'?douyinDetailProof:''}
 return {owner:own.accountId||null,body:!!own.noteBody&&!own.postUnconfirmed};})()`;
export const originalAccess=(frame,platform,url)=>frame.executeJavaScript(proofScript(platform,url)).catch(()=>null);

export async function navigateOriginal(entry,profile,url,expected,read,{timeout,signal}){
 const {wc}=entry;
 const origin=new URL(url).origin,stats={probes:0,sameWork:false,ownerSeen:false,bodySeen:false};
 const outcome=(page,path)=>({...page,originalNavigation:{path,...stats}});
 let ready,complete=false,failure,timeoutId,wake,interrupt;
 const interrupted=new Promise(resolve=>{interrupt=resolve;});
 const changed=()=>{wake?.();wake=null;};
 const committed=()=>{ready=true;changed();};
 const stop=()=>{if(!wc.isDestroyed())wc.stop();interrupt();changed();};
 const interval=ms=>new Promise(resolve=>{const t=setTimeout(()=>{wake=null;resolve();},ms);wake=()=>{clearTimeout(t);resolve();};});
 const check=()=>{signal?.throwIfAborted();if(failure)throw failure;};
 const guarded=async work=>{const result=await Promise.race([work,interrupted]);check();return result;};
 const blocked=gate=>({url:wc.getURL(),title:'',text:'',comments:[],items:[],posts:[],gate,coverage:{loaded:0,all_comments_verified:false}});
 const checkOwner=page=>page.gate?blocked(page.gate):profile.publicId&&page.accountId&&page.accountId!==profile.publicId?blocked('profile_changed'):page;
 signal?.throwIfAborted();
 wc.once('dom-ready',committed);signal?.addEventListener('abort',stop,{once:true});
 timeoutId=setTimeout(()=>{failure=new RpaError('browser_timeout','原帖加载超时。');stop();},timeout);
 try{
  void wc.loadURL(url).then(()=>{complete=true;changed();},error=>{failure??=error;interrupt();changed();});
  while(!ready&&!complete){check();await interval(250);}
  let prior,priorURL,changedURL,changedAt;
  // A site's canonical redirect can start another load immediately after the
  // first load promise resolves. Always inspect the committed frame; executing
  // on webContents can wait for unrelated resources until the action times out.
  for(;;){
   check();const actual=wc.getURL();
   if(!actual||new URL(actual).origin!==origin){
    prior=null;priorURL=null;await interval(250);continue;
   }
   const sameWork=postIdentity(profile.platform,actual)===expected;
   stats.probes++;stats.sameWork||=sameWork;
   const frame=wc.mainFrame,proof=await guarded(originalAccess(frame,profile.platform,actual));
   check();if(wc.getURL()!==actual||wc.mainFrame!==frame){prior=null;continue;}
   const sessionOwner=profile.platform==='douyin'?entry.verifiedDouyinOwner:null;
   const owner=proof?.owner||sessionOwner;
   stats.bodySeen||=!!proof?.body;stats.ownerSeen||=!!owner;
   if(proof?.gate||proof?.owner&&profile.publicId&&proof.owner!==profile.publicId)
    return outcome(blocked(proof.gate||'profile_changed'),'blocked');
   if(!sameWork){
    if(changedURL!==actual||wc.isLoadingMainFrame()){changedURL=actual;changedAt=Date.now();}
    if(complete&&!wc.isLoadingMainFrame()&&Date.now()-changedAt>=1000)
     throw new RpaError('page_changed','当前地址需要重新核对原帖。');
    prior=null;priorURL=null;await interval(250);continue;
   }
   changedURL=null;
   if(proof?.body&&owner&&prior===owner&&priorURL===actual){
    const mark={frame,url:actual,owner,verifiedSession:!!sessionOwner};entry.readingOriginal=mark;
    let accepted=false;
    try{
     const page=await guarded(read());
     if(wc.getURL()===actual&&wc.mainFrame===frame&&(page.gate||
        page.accountId===mark.owner&&page.originalContent?.postId===expected&&!page.postUnconfirmed)){
      accepted=true;
      return outcome(checkOwner(page),complete?'loaded':'document');
     }
    }catch(error){
     if(error.code!=='page_changed')throw error;
     stats.settleRetries=(stats.settleRetries||0)+1;
     prior=null;priorURL=null;
    }finally{if(!accepted&&entry.readingOriginal===mark)entry.readingOriginal=null;}
    prior=null;priorURL=null;
    await interval(300);continue;
   }
   prior=proof?.body&&owner;priorURL=actual;
   await interval(prior?300:Math.min(1500,250*stats.probes));
  }
 }catch(error){
  if(!signal?.aborted)error.readDiagnostics={stage:'original_navigation',...stats,documentReady:!!ready,loadComplete:complete,
   ...(typeof error.code==='string'&&/^ERR_[A-Z_0-9]+$/u.test(error.code)?{navigationCode:error.code}:{}),
   mainFrameLoading:!wc.isDestroyed()&&wc.isLoadingMainFrame(),sameWorkNow:!wc.isDestroyed()&&postIdentity(profile.platform,wc.getURL())===expected};
  throw error;
 }finally{clearTimeout(timeoutId);wc.removeListener('dom-ready',committed);signal?.removeEventListener('abort',stop);}
}
