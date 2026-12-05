import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {app,BrowserWindow,session} from 'electron';
import {EmbeddedBrowser} from '../src/browser.mjs';
import {partitionFor} from '../src/policy.mjs';
import {journeyFixture} from '../scripts/journey-fixture.mjs';

const dir=process.env.RPA_NAV_FIXTURE;
for(const name of ['userData','sessionData','temp'])app.setPath(name,dir);
app.on('window-all-closed',()=>{});
await app.whenReady();
const f=await journeyFixture(dir),window=new BrowserWindow({width:900,height:720,show:false});
const reader=new EmbeddedBrowser(window,f.service.config);
// Keep the synthetic host offscreen while exercising the selected view and
// its genuine Chromium platform document. No verification service is contacted.
let presented=true;
window.isVisible=()=>presented;
reader.layout({x:0,y:0,width:850,height:680,visible:true});
f.service.browser=reader;
const red=f.service.profile('fixture-xhs'),douyin=f.service.profile('fixture-dy');
const owner='1'.repeat(24),other='2'.repeat(24),douyinId='MS4fixture-owner';
douyin.publicId=douyinId;
const xhs=session.fromPartition(partitionFor(red)),video=session.fromPartition(partitionFor(douyin));
const origin='https://www.xiaohongshu.com',profilePath='/user/profile/'+owner;
const nav='<nav><a href="/explore">发现</a><a href="/notification">通知</a><a href="'+profilePath+'">我</a></nav>';
const modal='<div class="xhsCaptcha_captcha-modal_fixture" style="position:fixed;inset:0">请完成安全验证</div>';
const html=body=>new Response('<!doctype html><meta charset="utf-8">'+body,{headers:{'Content-Type':'text/html; charset=utf-8'}});
let pages=0;
await xhs.protocol.handle('https',request=>{
 const url=new URL(request.url);
 assert.equal(url.origin,origin);pages++;
 const info='<main id="userPageContainer"><div class="user-info"><span class="user-redId">小红书号：coffee_diary</span></div></main>';
 return html(nav+(url.pathname==='/explore'?'首页':info)+(url.searchParams.has('challenge')?modal:''));
});
await video.protocol.handle('https',request=>{
 const url=new URL(request.url);
 assert.equal(url.origin,'https://www.douyin.com');pages++;
 return html('<link rel="canonical" href="https://www.douyin.com/user/'+douyinId+'"><div data-e2e="user-detail">'+
  '<div data-e2e="user-info"><h1>测试用户</h1><p>抖音号：azechuangye</p></div></div>');
});
const hold=platform=>f.service.call('platform_pause',{platform,reason:'平台要求完成安全验证'});
const resume=profile=>f.service.call('platform_resume',{profileId:profile.id,confirm:true});
const open=async(profile,url)=>{
 await reader.open(profile,url,{navigationOnly:true});
 const {wc}=await reader.get(profile);
 if(wc.isLoadingMainFrame())await once(wc,'did-stop-loading');
};
try{
 await hold('xhs');await hold('douyin');
 await open(red,origin+profilePath+'?challenge=1');
 await assert.rejects(resume(red),error=>{assert.equal(error.code,'verification_required',error.message);return true;});
 await open(red,origin+'/explore');
 await assert.rejects(resume(red),{code:'verification_tab'});
 await open(red,origin+'/user/profile/'+other);
 await assert.rejects(resume(red),{code:'verification_tab'});
 await open(red,origin+profilePath);
 presented=false;
 await assert.rejects(resume(red),{code:'verification_tab'});
 presented=true;
 const before=pages;
 assert.equal((await resume(red)).readAllowed,true);
 assert.equal(f.service.state().platformAccess.xhs.writeAllowed,false);
 assert.equal(pages,before,'核验不导航或发起新页面请求');
 assert.equal(f.service.state().platformAccess.douyin.readAllowed,false);
 await open(douyin,'https://www.douyin.com/user/self');
 assert.equal((await resume(douyin)).readAllowed,true);
 assert.equal(pages,before+1);
 await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({pausedGateRejected:true,visibleSelfRequired:true,
  xhsHandleMatched:true,douyinIdMatched:true,extraRequestsDuringVerification:0}));
}finally{
 xhs.protocol.unhandle('https');video.protocol.unhandle('https');
 await reader.closeAll();window.destroy();await f.close();
}
app.exit(0);
