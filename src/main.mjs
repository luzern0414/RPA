import {app,BrowserWindow,WebContentsView,ipcMain,session,dialog,shell,safeStorage} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ensureLocalManager} from './local-manager.mjs';
import {ManagedClient} from './managed-client.mjs';
import {Store} from './store.mjs';
import {EmbeddedBrowser} from './browser.mjs';
import {fillCreatorDraft} from './creator-editor.mjs';
import {RpaService} from './service.mjs';
import {CreatorBrowser} from './creator-browser.mjs';
import {ResearchBrowser} from './web-host.mjs';
import {WebJobs} from './web-jobs.mjs';
import {startServer} from './server.mjs';
import {keyCandidates} from './ai.mjs';
import {storagePaths,prepareStorage,storageEnvironment} from './storage.mjs';
import {AccessControl} from './access.mjs';
import {RpaError} from './policy.mjs';
import './runtime-output.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const executable=app.getPath('exe');
let storage;
try{storage=prepareStorage(storagePaths({root,packaged:app.isPackaged,exeDir:path.dirname(executable),exeName:path.basename(executable)}));}
catch(e){dialog.showErrorBox('无法打开工作台数据',e.message);app.exit(1);}
if(!storage)throw Error('RPA storage configuration rejected');
const dataDir=storage.data;
Object.assign(process.env,storageEnvironment(storage));
for(const [name,value] of Object.entries({appData:storage.appData,userData:storage.browser,sessionData:storage.browser,temp:storage.temp,crashDumps:storage.crashDumps,downloads:storage.downloads}))app.setPath(name,value);
app.setAppLogsPath(storage.logs);
app.commandLine.appendSwitch('log-file',path.join(storage.logs,'chromium.log'));
app.commandLine.appendSwitch('crash-dumps-dir',storage.crashDumps);
if(!app.requestSingleInstanceLock()){app.quit();}else{
 let win,browser,server,store,service,managerView,managerReady;let managerBounds;
 function closeManager(){
   managerBounds=null;managerReady=null;
   if(!managerView)return;
   win.contentView.removeChildView(managerView);
   if(!managerView.webContents.isDestroyed())managerView.webContents.close();
   managerView=null;
 }
 function layoutManager(){
   if(!managerView)return;
   const b=managerBounds;
   if(!b?.visible){managerView.setVisible(false);return;}
   const area=win.getContentBounds();
   const x=Math.max(0,Math.min(Math.round(b.x),area.width)),y=Math.max(0,Math.min(Math.round(b.y),area.height));
   const width=Math.max(0,Math.min(Math.round(b.width),area.width-x)),height=Math.max(0,Math.min(Math.round(b.height),area.height-y));
   managerView.setBounds({x,y,width,height});managerView.setVisible(width>0&&height>0);
 }
 const hiddenFixture=!app.isPackaged && process.env.RPA_TEST_MODE==='1' && process.env.RPA_TEST_HIDE_WINDOW==='1';
 let shutting=false,managementRequested=process.argv.includes('--management');
 app.on('second-instance',(_event,args)=>{
   if(args.includes('--management')){
     managementRequested=true;
     if(win&&!win.webContents.isLoadingMainFrame())win.webContents.send('open-management-page');
   }
   if(win&&!hiddenFixture){if(win.isMinimized())win.restore();win.show();win.focus();}
 });
 app.on('window-all-closed',()=>app.quit());
 app.on('before-quit',event=>{if(shutting)return;event.preventDefault();shutting=true;closeManager();(async()=>{await service?.tasks.close();await service?.platformLogin.close();await service?.messages.stop();await service?.automation.stop();await service?.acquisition.stopAccounts();await service?.acquisition.categories.stop();await service?.web?.close().catch(e=>console.error(e.message));await service?.creator.stop().catch(e=>console.error(e.message));await service?.workerService?.browser.closeAll().catch(e=>console.error(e.message));await browser?.closeAll().catch(e=>console.error(e.message));await store?.save();await server?.close();await fs.rm(path.join(dataDir,'connection.json'),{force:true});})().catch(e=>console.error(e.message)).finally(()=>app.quit());});
 app.whenReady().then(async()=>{
  const defaults=JSON.parse(await fs.readFile(path.join(root,'config/config.json'),'utf8'));let local={};try{local=JSON.parse(await fs.readFile(path.join(dataDir,'config.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const config={...defaults,...local,ai:{...defaults.ai,...local.ai},acquisition:{...defaults.acquisition,...local.acquisition}};
  const keyServiceConfig=JSON.parse(await fs.readFile(path.join(root,'config/key-service.json'),'utf8'));config.keyManagementUrl=process.env.DEALER_MANAGER_URL||keyServiceConfig.publicOrigin||'http://127.0.0.1:'+(keyServiceConfig.accountPort||keyServiceConfig.port);
  if(process.env.RPA_PORT)config.port=Number(process.env.RPA_PORT);
  let testOrigin;if(!app.isPackaged&&process.env.RPA_TEST_MODE==='1'){const u=new URL(process.env.RPA_TEST_ORIGIN);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1')throw Error('Invalid fixture origin');testOrigin=u.origin;config.browseDelayMs=80;}
  store=await Store.open(dataDir);
  await fs.writeFile(path.join(dataDir,'storage-paths.json'),JSON.stringify({version:app.getVersion(),dataDir,...Object.fromEntries(['userData','sessionData','temp','logs','crashDumps','downloads'].map(name=>[name,app.getPath(name)])),executable:app.getPath('exe'),systemTemp:process.env.TEMP},null,2));
  win=new BrowserWindow({width:1480,height:960,minWidth:960,minHeight:640,show:false,title:'Dealer',icon:path.join(root,'ui','brand.png'),backgroundColor:'#ffffff',webPreferences:{preload:path.join(root,'src/preload.cjs'),partition:'rpa-workbench-ui',contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  win.setMenu(null);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.on('close',event=>{if(!shutting){event.preventDefault();app.quit();}});
  browser=new EmbeddedBrowser(win,config,(pid,change)=>{if(!store.data.profiles.some(p=>p.id===pid))return;store.data.snapshots[pid]={...(store.data.snapshots[pid]||{}),...change};service?.changed();},{testOrigin});
  const portableDir=app.isPackaged?(process.env.PORTABLE_EXECUTABLE_DIR||path.dirname(app.getPath('exe'))):undefined;
  const legacyStore=store,legacyKeys=[...new Set([...keyCandidates({portableDir,root,dataDir}),...keyCandidates({root:storage.home,dataDir})])];
  service=new RpaService(store,browser,structuredClone(config),{creatorDriver:new CreatorBrowser(win,{testOrigin}),keyFiles:legacyKeys});
  const researchFor=async(user,owner=service)=>{
   const dir=owner.store.dir;
   const research=new ResearchBrowser({extensionDir:path.join(app.isPackaged?process.resourcesPath:root,'integrations','luzcrawl-extension'),downloadsDir:user&&!user.legacy?path.join(dir,'downloads'):storage.downloads,testOrigin,testDir:dir,partition:user&&!user.legacy?'persist:dealer-web-'+user.id:'persist:luz-web-research'});
   owner.web=await new WebJobs(dir,research,()=>owner.changed()).init();return research;
  };
  let workspaceChanging=false;
  const changeWorkspace=async change=>{
   workspaceChanging=true;
   try{await change();}finally{workspaceChanging=false;}
  };
  const stopCurrent=async action=>{
   if(service.tasks.busy||service.queue.items.length||service.web?.active||service.acquisition.running||service.automationWorker?.acquisition.running){
    const message=action==='logout'?'有任务正在运行，请在工作台停止任务或等待结束后再退出。':'其他账号仍有任务在运行，请等任务结束后再登录此账号。';
    throw new RpaError('workspace_busy',message);
   }
   closeManager();await service.platformLogin.close();await service.messages.stop();await service.automation.stop();await service.acquisition.stopAccounts();await service.acquisition.categories.stop();await service.creator.stop();await service.web?.close();await service.workerService?.browser.closeAll();await browser.closeAll();await store.save();
  };
  let access;
  if(process.env.RPA_TEST_MODE!=='1')access=await AccessControl.open(dataDir,{
   manager:new ManagedClient(config.keyManagementUrl),
   localDirectory:!process.env.DEALER_MANAGER_URL&&await fs.stat(path.join(dataDir,'account-service/local-workspace.json')).then(()=>true,()=>false),
   seal:async text=>{if(!await safeStorage.isAsyncEncryptionAvailable())throw Error('系统加密服务不可用，API Key 未保存。');return safeStorage.encryptStringAsync(text);},
   unseal:async bytes=>(await safeStorage.decryptStringAsync(bytes)).result,
   activate:async user=>{
    if(service.userId!==user.id)await changeWorkspace(async()=>{
     await stopCurrent('login');const nextStore=user.legacy?legacyStore:await Store.open(path.join(dataDir,'users',user.id));
     const settings=structuredClone(config);let local={};try{local=JSON.parse(await fs.readFile(path.join(nextStore.dir,'config.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
     settings.ai={...settings.ai,...local.ai,...(user.ai?{baseUrl:user.ai.baseUrl,model:user.ai.model}:{})};
     const next=new RpaService(nextStore,browser,settings,{creatorDriver:new CreatorBrowser(win,{testOrigin}),keyFiles:user.legacy?legacyKeys:[]});
     next.userId=user.id;next.legacyUser=!!user.legacy;
     next.credentialProvider=user.managedId||user.ai?access.provider(user):user.legacy?undefined:()=>null;
     if(user.managedId)next.queue.authorize=()=>access.manager.verify(user.managedId);
     await researchFor(user,next);store=nextStore;service=next;server?.rebind();
    });
    service.credentialProvider=user.managedId||user.ai?access.provider(user):user.legacy?undefined:()=>null;
    service.creator.start();service.acquisition.categories.start();service.automation.start();service.messages.start();
   },
   deactivate:()=>changeWorkspace(async()=>{await stopCurrent('logout');service.credentialProvider=()=>null;service.userId=null;server?.rebind();}),
   applyAI:async(user,credential)=>{if(service.userId!==user.id)return;service.credentialProvider=user.managedId||user.ai?access.provider(user):()=>null;Object.assign(service.config.ai,user.ai?{baseUrl:user.ai.baseUrl,model:user.ai.model}:config.ai);service.aiLastCheck=null;service.changed();}
  });
  const startManager=()=>ensureLocalManager({url:config.keyManagementUrl,root,resources:process.resourcesPath,dataDir,packaged:app.isPackaged});
  if(access?.localDirectory)await startManager().catch(()=>{});
  server=await startServer(service,path.join(root,'ui'),{port:config.port,access,getService:()=>service,isWorkspaceChanging:()=>workspaceChanging});

  win.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==server.origin)event.preventDefault();});
  ipcMain.on('browser-bounds',(event,b)=>{if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||!event.senderFrame.url.startsWith(server.origin+'/'))return;if(!b||!['x','y','width','height'].every(k=>Number.isFinite(b[k])&&Math.abs(b[k])<20000))return;managerBounds=b.manager?b:null;layoutManager();browser.layout({...b,visible:!b.manager&&b.visible===true});});
  const trustedUI=event=>event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&new URL(event.senderFrame.url).origin===server.origin;
  ipcMain.handle('fill-douyin-draft',async(event,input)=>{
   if(!trustedUI(event)||(access&&!service.userId))throw Error('请在已登录的桌面工作台填写官网稿件。');
   const owner=service,user=service.userId;
   await owner.queue.authorize?.();
   if(service!==owner||service.userId!==user)throw Error('登录账号已切换，请重新选择稿件。');
   return fillCreatorDraft(owner,input);
  });
  const rememberedFile=path.join(dataDir,'remembered-login.json');
  ipcMain.handle('login-remember-read',async event=>{
   if(!trustedUI(event)||!await safeStorage.isAsyncEncryptionAvailable())return null;
   try{const saved=JSON.parse(await fs.readFile(rememberedFile,'utf8'));return {username:saved.username,password:(await safeStorage.decryptStringAsync(Buffer.from(saved.sealed,'base64'))).result};}catch{return null;}
  });
  ipcMain.handle('login-remember-save',async(event,input)=>{
   if(!trustedUI(event))return;
   if(!input?.remember){await fs.rm(rememberedFile,{force:true});return {saved:false};}
   if(typeof input.username!=='string'||input.username.length>40||typeof input.password!=='string'||input.password.length>128)throw Error('登录信息无效');
   if(!await safeStorage.isAsyncEncryptionAvailable())throw Error('系统加密不可用，密码未记住');
   const sealed=(await safeStorage.encryptStringAsync(input.password)).toString('base64');
   await fs.writeFile(rememberedFile+'.tmp',JSON.stringify({username:input.username,sealed}),{mode:0o600});await fs.rename(rememberedFile+'.tmp',rememberedFile);return {saved:true};
  });
  ipcMain.handle('choose-extension',async event=>{if(!trustedUI(event))return null;const result=await dialog.showOpenDialog(win,{title:'选择已解压插件目录',properties:['openDirectory']});return result.canceled?null:result.filePaths[0];});
  ipcMain.handle('open-key-management',async event=>{
   if(!trustedUI(event))throw Error('管理后台需从当前工作台打开。');
   const adminId=service.userId;
   const authorized=()=>!!adminId&&adminId===service.userId&&access?.data.users.some(u=>u.id===adminId&&u.enabled&&u.role==='admin');
   if(!authorized())throw Error('需要管理员账号。');
   await startManager();
   if(!authorized())throw Error('登录状态已变更。');
   if(managerView)return managerReady;
   const origin=new URL(config.keyManagementUrl).origin;
   const view=new WebContentsView({webPreferences:{partition:'dealer-admin-'+crypto.randomUUID(),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
   const wc=view.webContents;
   wc.session.setPermissionRequestHandler((_w,_p,answer)=>answer(false));
   wc.session.setPermissionCheckHandler(()=>false);
   wc.session.on('will-download',e=>e.preventDefault());
   const guard=(e,url)=>{try{if(new URL(url).origin===origin)return;}catch{}e.preventDefault();};
   wc.on('will-navigate',guard);wc.on('will-redirect',guard);wc.setWindowOpenHandler(()=>({action:'deny'}));
   managerView=view;win.contentView.addChildView(view);view.setVisible(false);layoutManager();
   managerReady=wc.loadURL(origin+'/').catch(()=>{if(managerView===view)closeManager();throw Error('管理后台加载失败，请重新连接。');});
   return managerReady;
  });
  ipcMain.handle('open-external',async(event,value)=>{if(!trustedUI(event))return;const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('无效的网页链接');await shell.openExternal(url.href);});
  await win.webContents.session.cookies.set({url:server.origin,name:'rpa_session',value:server.token,httpOnly:true,sameSite:'strict',path:'/'});
  await fs.writeFile(path.join(dataDir,'connection.json'),JSON.stringify({url:server.origin,token:server.token,uiUrl:server.uiUrl,pid:process.pid},null,2),{mode:0o600});
  if(!access)await researchFor();
  await win.loadURL(server.origin+(managementRequested?'#admin':process.argv.includes('--web-collection')?'#web':''));
  if(managementRequested)win.webContents.send('open-management-page');
  if(!hiddenFixture)win.show();
  if(!access){service.creator.start();service.acquisition.categories.start();service.automation.start();service.messages.start();}
  win.on('resize',()=>{browser.layout();layoutManager();});
  if(!app.isPackaged&&process.env.RPA_TEST_MODE==='1')globalThis.rpaTest={browser,service,server,store,window:win};
  const active=store.data.profiles.find(p=>p.id===store.data.activeProfileId);if(active&&!access)service.call('profile_select',{profileId:active.id}).catch(()=>{});
 }).catch(async e=>{await fs.writeFile(path.join(dataDir,'startup-error.log'),`${new Date().toISOString()} ${e.stack}\n`);dialog.showErrorBox('Dealer 启动失败',e.code==='EADDRINUSE'?'本地端口被占用，请关闭已有实例或修改数据目录 config.json 中的 port。':e.message);app.quit();});
}
