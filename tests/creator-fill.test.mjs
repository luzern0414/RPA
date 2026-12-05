import test from 'node:test';
import assert from 'node:assert/strict';
import {fillCreatorDraft} from '../src/creator-editor.mjs';

function fixture(platform='douyin') {
 const profile={id:'p1',platform,publicHandle:'verified_fixture'};
 let evaluations=0;
 const wc={
  isDestroyed:()=>false,isLoadingMainFrame:()=>false,
  getURL:()=> 'https://creator.douyin.com/creator-micro/content/upload?default-tab=3',
  executeJavaScriptInIsolatedWorld:async(world,scripts,userGesture)=>{
   assert.ok(world>=1000);assert.equal(userGesture,false);
   assert.ok(scripts[0].code.includes('这是自己的稿件。\\n#预约'));
   evaluations++;return 'filled';
  }
 };
 const tab={id:'tab1',profile,manualEditor:true,wc};
 const service={profile:()=>profile,store:{data:{activeProfileId:profile.id}},browser:{
  active:profile.id,bounds:{visible:true},views:new Map([[profile.id,tab]]),tabs:new Map([[tab.id,tab]])
 }};
 const input={profileId:profile.id,tabId:tab.id,title:'个人稿件',body:'这是自己的稿件。',tags:'#预约，＃预约'};
 return {service,input,wc,evaluations:()=>evaluations};
}

test('interactive draft fill uses the original topic formatter in the selected Douyin editor',async()=>{
 const {service,input,evaluations}=fixture();
 assert.deepEqual(await fillCreatorDraft(service,input),{status:'filled'});assert.equal(evaluations(),1);
});

test('read-only platforms, inactive tabs and redirected login pages never receive a draft',async()=>{
 const red=fixture('xhs');
 await assert.rejects(fillCreatorDraft(red.service,red.input),{code:'creator_fill_platform'});
 assert.equal(red.evaluations(),0);
 const dy=fixture();
 await assert.rejects(fillCreatorDraft(dy.service,{...dy.input,tabId:'old'}),{code:'creator_fill_tab'});
 dy.service.browser.bounds.visible=false;
 await assert.rejects(fillCreatorDraft(dy.service,dy.input),{code:'creator_fill_tab'});
 dy.service.browser.bounds.visible=true;dy.wc.getURL=()=> 'https://creator.douyin.com/login';
 await assert.rejects(fillCreatorDraft(dy.service,dy.input),{code:'creator_fill_destination'});
 assert.equal(dy.evaluations(),0);
});
