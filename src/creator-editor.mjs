// Image-post destinations adapted from MultiPost-Extension's src/sync/dynamic.ts
// (Apache-2.0, 5522ca01100a58572de3a652aebd7851f5fa648a).
import {ensure} from './policy.mjs';
import {assertPlatformAvailable,isCreatorEditorURL} from './platform-pause.mjs';
import {appendTagsToDescription} from '../ui/vendor/auto-publish-payload.js';
import {fillDouyinText} from '../vendor/publish-sources/multipost-douyin-text.mjs';

const imageEditors=new Map([
 ['douyin','https://creator.douyin.com/creator-micro/content/upload?default-tab=3'],
 ['xhs','https://creator.xiaohongshu.com/publish/publish?target=image']
]);

export async function openCreatorEditor(service,profileId){
 const profile=service.profile(profileId);
 const url=imageEditors.get(profile.platform);
 ensure(url&&!profile.archived&&!profile.temporary,'creator_editor_profile','请选择已添加的小红书或抖音账号。');
 assertPlatformAvailable(service.store.data,profile,'read');
 ensure(!service.browser.background&&service.browser.openCreatorEditor,'creator_editor_manual','请从桌面工作台打开官方创作页。');
 const target=await service.browser.openCreatorEditor(profile,url);
 if(service.store.data.activeProfileId!==profile.id){
  service.store.data.activeProfileId=profile.id;
  await service.store.save();
 }
 service.changed();
 return {...target,platform:profile.platform,tabs:service.browser.tabState()};
}

const fillErrors = {
 destination:'请在当前抖音图文创作页填写。',
 unsupported:'当前官网尚未显示可识别的图文标题和正文。可以使用旁边的复制按钮。',
 ownerMissing:'请打开官网账号菜单以显示抖音号，并确认已同步该账号。也可以逐项复制稿件。',
 ownerConflict:'官网显示的抖音账号与当前档案不一致，请在官网切回该账号。',
 length:'标题超过当前官网输入框的字数上限，请缩短后再填写。',
 conflict:'官网有其他内容，请在官网核对并保留需要的文字。',
 unconfirmed:'官网未确认全部字段，请核对当前内容，需要时可手动粘贴。'
};

// This action is only exposed by the trusted desktop renderer's native bridge.
export async function fillCreatorDraft(service,input){
 const {profileId,tabId,title,body,tags=''}=input||{};
 const profile=service.profile(profileId),browser=service.browser;
 ensure(profile.platform==='douyin'&&!profile.archived&&!profile.temporary,'creator_fill_platform','请选择已添加的抖音账号。');
 assertPlatformAvailable(service.store.data,profile,'write');
 ensure(typeof title==='string'&&title.trim()&&title.length<=120&&typeof body==='string'&&body.trim()&&body.length<=12000&&typeof tags==='string'&&tags.length<=280,'creator_fill_input','请检查本地稿件的标题、正文和话题。');
 const tab=browser.tabs.get(tabId);
 ensure(!browser.background&&browser.bounds?.visible&&browser.active===profile.id&&service.store.data.activeProfileId===profile.id&&tab&&tab.manualEditor&&tab.profile.id===profile.id&&browser.views.get(profile.id)===tab&&!tab.wc.isDestroyed(),'creator_fill_tab','请先选择对应账号的官方创作标签。');
 ensure(!tab.loading&&!tab.wc.isLoadingMainFrame()&&isCreatorEditorURL('douyin',tab.wc.getURL()),'creator_fill_destination',fillErrors.destination);
 const owner={id:profile.publicId||'',handle:profile.publicHandle||''};
 ensure(owner.id||owner.handle,'creator_fill_identity','请先在账号数据中心同步抖音资料，也可以逐项复制稿件。');
 const content=appendTagsToDescription(body,tags.replaceAll('＃','#'));
 const code='('+fillDouyinText.toString()+')('+JSON.stringify({title,content,owner})+')';
 let result;
 try{result=await tab.wc.executeJavaScriptInIsolatedWorld(1101,[{code}],false);}
 catch{ensure(false,'creator_fill_changed','创作页已改变，请重新查看当前稿件。');}
 if(result==='ownerConflict')browser.recordEditorOwner?.(tabId,'conflict');
 if(result==='filled'||result==='already')browser.recordEditorOwner?.(tabId,'match');
 ensure(result==='filled'||result==='already','creator_fill_incomplete',fillErrors[result]||fillErrors.unconfirmed);
 return {status:result};
}
