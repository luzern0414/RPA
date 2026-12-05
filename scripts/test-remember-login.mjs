import {startKeyServer} from '../src/key-server.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright';

const root=path.resolve('.');
const dir=await fs.mkdtemp(path.join(root,'.cache/remembered-login-'));
const secured=path.join(dir,'remembered-login.json');
const env={...process.env,RPA_HOME:dir,RPA_DATA_DIR:dir,RPA_PORT:'0'};
delete env.ELECTRON_RUN_AS_NODE;delete env.RPA_TEST_MODE;
const manager=await startKeyServer({dir:path.join(dir,'manager'),uiDir:path.join(root,'ui'),port:0});
env.DEALER_MANAGER_URL=manager.origin;
const password=randomBytes(24).toString('base64url');
const source=process.argv.includes('--source');
const username='remember-fixture';
let app;
async function checkRememberRow(page){
 const row=page.locator('.auth-card .el-checkbox');
 const positions=await row.evaluate(el=>{
  const box=el.querySelector('.el-checkbox__inner').getBoundingClientRect();
  const caption=el.querySelector('.el-checkbox__label').getBoundingClientRect();
  const form=el.closest('form');
  const field=form.querySelector('.el-input__wrapper').getBoundingClientRect();
  const button=form.querySelector('button[type=submit]').getBoundingClientRect();
  return {vertical:Math.abs(box.y+box.height/2-caption.y-caption.height/2),gap:caption.x-box.right,
   fieldOffset:Math.abs(box.x-field.x),buttonOffset:Math.abs(box.x-button.x)};
 });
 assert.ok(positions.vertical<=1&&positions.gap>=0&&positions.fieldOffset<=1&&positions.buttonOffset<=1,
  'Remember row geometry: '+JSON.stringify(positions));
 return positions;
}
async function launch(){
 app=await electron.launch({executablePath:source?createRequire(import.meta.url)('electron'):path.join(root,'release/win-unpacked/Dealer.exe'),args:source?[root]:[],env});
 const page=await app.firstWindow();await page.getByRole('textbox',{name:'用户名',exact:true}).waitFor();
 return page;
}
try{
 let page=await launch();
 await page.getByRole('textbox',{name:'用户名',exact:true}).fill(username);
 await page.getByRole('textbox',{name:'密码',exact:true}).fill(password);
 await page.getByRole('textbox',{name:'确认密码',exact:true}).fill(password);
 await page.getByRole('button',{name:'创建并登录'}).click();await page.locator('.current-user-card').waitFor();
 await app.close();app=null;
 page=await launch();
 const unchecked=await checkRememberRow(page);
 const widths={};
 for(const width of [390,960,1440]){
  await page.setViewportSize({width,height:900});
  widths[width]=await checkRememberRow(page);
 }
 await page.locator('.auth-card').screenshot({path:path.join(dir,'login-unchecked.png')});
 await page.getByRole('textbox',{name:'用户名',exact:true}).fill(username);
 await page.evaluate(()=>{
  const card=document.querySelector('.auth-card');
  const animate=card.animate.bind(card);
  window.loginShakes=[];
  card.animate=(frames,options)=>{
   if(Array.isArray(frames)&&frames.some(frame=>frame.transform?.startsWith('translateX(')))window.loginShakes.push(options.duration);
   return animate(frames,options);
  };
 });
 const passwordField=page.getByRole('textbox',{name:'密码',exact:true});
 const loginButton=page.getByRole('button',{name:'登录',exact:true});
 for(const reducedMotion of ['no-preference','reduce']){
  await page.emulateMedia({reducedMotion});
  await passwordField.fill(randomBytes(16).toString('hex'));
  await loginButton.click();
  await page.getByText('用户名或密码不正确。',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.activeElement===document.querySelector('input[type=password]')&&document.activeElement.value==='');
  assert.deepEqual(await page.evaluate(()=>window.loginShakes),[270]);
 }
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.getByRole('textbox',{name:'密码',exact:true}).fill(password);
 await page.getByText('记住密码',{exact:true}).click();
 const checked=await checkRememberRow(page);
 await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.current-user-card').waitFor();
 await page.locator('.el-notification').getByText('登录成功',{exact:true}).waitFor();
 await page.waitForFunction(()=>{const r=document.querySelector('.login-success-toast')?.getBoundingClientRect();return r&&Math.abs(r.x+r.width/2-innerWidth/2)<2&&r.top<50;});

 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'管理后台',exact:true}).click();
 const nativeState=()=>app.evaluate(({BrowserWindow},origin)=>{
  const main=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('127.0.0.1'));
  const v=main?.contentView.children.find(v=>v.webContents?.getURL()===origin+'/');
  return v?{visible:v.getVisible(),bounds:v.getBounds(),separate:v.webContents.session!==main.webContents.session}:null;
 },manager.origin);
 for(let i=0;i<70&&!(await nativeState())?.visible;i++)await page.waitForTimeout(75);
 const native=await nativeState();assert.ok(native?.visible&&native.separate&&native.bounds.width>250);
 await page.getByRole('button',{name:'消息',exact:true}).click();await page.getByRole('heading',{name:'消息'}).waitFor();await page.waitForTimeout(150);assert.equal((await nativeState()).visible,false);
 await app.evaluate(({app})=>app.emit('second-instance',{},['Dealer.exe','--management']));
 await page.waitForFunction(()=>location.hash==='#admin');
 for(let i=0;i<50&&!(await nativeState())?.visible;i++)await page.waitForTimeout(75);
 assert.equal((await nativeState()).visible,true);
 const saved=await fs.readFile(secured,'utf8');assert.ok(JSON.parse(saved).sealed);assert.ok(!saved.includes(password));
 await app.close();app=null;
 page=await launch();
 await page.waitForFunction(expected=>document.querySelector('input[aria-label="用户名"]')?.value===expected,username);
 assert.ok(await page.getByRole('textbox',{name:'密码',exact:true}).inputValue()===password,'stored credential was not restored');
 assert.equal(await page.getByRole('checkbox',{name:'记住密码'}).isChecked(),true);
 await fs.writeFile(path.join(dir,'alignment.json'),JSON.stringify({unchecked,widths,checked,restored:await checkRememberRow(page)},null,2));
 await page.locator('.auth-card .el-checkbox').click();await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('.current-user-card').waitFor();await assert.rejects(fs.stat(secured),{code:'ENOENT'});
 await page.locator('.current-user-card').click();
 const identity=page.getByRole('dialog',{name:'账号信息'});
 const replacement=randomBytes(24).toString('base64url');
 await identity.getByRole('textbox',{name:'当前密码',exact:true}).fill(password);
 await identity.getByRole('textbox',{name:'新密码',exact:true}).fill(replacement);
 await identity.getByRole('button',{name:'修改密码',exact:true}).click();
 await identity.getByText('密码已更新',{exact:true}).waitFor();
 await identity.getByRole('button',{name:'退出登录',exact:true}).click();
 await page.getByRole('textbox',{name:'用户名',exact:true}).fill(username);
 await page.getByRole('textbox',{name:'密码',exact:true}).fill(replacement);
 await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('.current-user-card').waitFor();
 console.log('PASS 账号弹窗可改密、退出并使用新密码重新登录；独立管理入口在内置浏览器显示');
 console.log('PASS '+(source?'source':'packaged')+' login alignment, error shake, reduced motion, success notice, encrypted recall and clear; evidence '+dir);
}finally{await app?.close();await manager.close();}
