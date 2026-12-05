import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {journeyFixture} from './journey-fixture.mjs';
import {startKeyServer} from '../src/key-server.mjs';

const dir=await fs.mkdtemp(path.resolve('.cache/dashboard-ui-'));
const fixture=await journeyFixture(dir),keys=await startKeyServer({dir:path.join(dir,'central'),uiDir:path.resolve('ui'),port:0});
const browser=await chromium.launch(await fs.access(chromium.executablePath()).then(()=>({channel:'chromium'}),()=>({channel:'msedge'})));
const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
const mark=s=>console.log('PASS '+s),shot=s=>page.screenshot({path:path.join(dir,s+'.png')});
const button=s=>page.getByRole('button',{name:s,exact:true});
const login=async(name,creating=true)=>{
  await page.getByRole('textbox',{name:'用户名',exact:true}).fill(name);
  await page.getByRole('textbox',{name:'密码',exact:true}).fill('dashboard-fixture-only');
  if(creating)await page.getByRole('textbox',{name:'确认密码'}).fill('dashboard-fixture-only');
  await button(creating?'创建并登录':'登录').click();
};
try{
  await page.goto(fixture.api.uiUrl);await login('dashboard-user');await page.locator('.sidebar-profile').first().click();await page.getByRole('region',{name:'账号数据中心'}).waitFor();
  await page.locator('.cockpit-metrics article').first().waitFor();
  assert.equal(await page.locator('.cockpit-metrics article').count(),4);await shot('01-dashboard-desktop');
  await button('运营').click();await page.getByRole('heading',{name:'运营趋势'}).waitFor();const firstName=await page.locator('.center-title h1').innerText();await page.locator('.sidebar-profile').nth(1).click();await page.waitForFunction(old=>document.querySelector('.center-title h1')?.innerText!==old,firstName);assert.equal(await page.getByRole('combobox',{name:'驾驶舱账号'}).count(),0);mark('侧栏切换后只看所选平台账号');
  await page.locator('.sidebar-profile').first().click();
  const missing=fixture.store.data.profiles.find(p=>p.platform==='douyin');
  missing.nickname='';missing.profileSyncedAt=null;fixture.service.changed();
  await page.locator('.sidebar-profile').nth(1).getByText('待同步昵称',{exact:true}).waitFor();
  let syncAttempts=0;
  const syncRoute=async route=>{
    if(route.request().postDataJSON()?.name!=='profile_sync')return route.continue();
    assert.equal(route.request().postDataJSON().arguments.profileId,missing.id);
    ++syncAttempts;
    if(syncAttempts===1)return route.fulfill({json:{ok:false,error:{message:'本人页暂时未就绪'}}});
    missing.nickname='已核实的样例昵称';missing.profileSyncedAt=new Date().toISOString();
    await fixture.store.save();fixture.service.changed();
    return route.fulfill({json:{ok:true,result:{profileId:missing.id,nickname:missing.nickname}}});
  };
  await page.route('**/api/tool',syncRoute);
  await page.locator('.sidebar-profile').nth(1).click();await button('重试同步').click();
  await page.getByRole('heading',{name:'已核实的样例昵称',exact:true}).waitFor();
  assert.equal(syncAttempts,2);await page.unroute('**/api/tool',syncRoute);
  mark('缺失昵称时进入数据中心即读取资料，失败可在当前账号重试');

  await page.locator('.sidebar-profile').first().click();await page.getByRole('heading',{name:'咖啡小店日记',exact:true}).waitFor();
  await button('资源库').click();await button('新增知识').click();await page.getByLabel('资源标题').fill('预约与排期');await page.getByLabel('资源正文').fill('预约可提前一天。');await button('保存资源').click();await page.locator('.resource-card h2').getByText('预约与排期').waitFor();
  await page.reload();await page.getByRole('heading',{name:'预约与排期'}).waitFor();mark('知识保存后重载保留');
  await button('图片').click();await page.getByLabel('上传运营图片').setInputFiles(path.resolve('ui/assets/xhs-logo.png'));
  await page.locator('.resource-card img').waitFor();assert.ok(await page.locator('.resource-card img').evaluate(async el=>{await el.decode();return el.naturalWidth>0;}));mark('运营图片上传、本地预览');
  await button('运营文案').click();await button('新增文案').click();await page.getByLabel('资源标题').fill('营业时间');await page.getByLabel('资源正文').fill('周末可预约。');await page.getByLabel('资源标签').fill('门店');await page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:'选择配图'})}).click();await page.getByRole('option',{name:'xhs-logo.png'}).click();await page.keyboard.press('Escape');await button('保存资源').click();await page.getByRole('heading',{name:'营业时间'}).waitFor();
  await button('制作本地草稿').click();await page.getByLabel('稿件账号',{exact:true}).getByText('咖啡小店日记').waitFor();assert.equal(await page.getByLabel('发布时间',{exact:true}).count(),0);assert.equal(await button('确认定时发布').count(),0);assert.ok(await button('存为草稿').isEnabled());await page.keyboard.press('Escape');mark('小红书文案与图片可组合成本地草稿，定时发布入口关闭');
  await page.locator('.sidebar-profile').first().click();for(const width of [1024,390]){await page.setViewportSize({width,height:850});await page.waitForTimeout(150);const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);assert.ok(overflow<=1,'overflow '+overflow);await shot('02-dashboard-'+width);}
  mark('1024 和 390 像素无整页横溢');
  await page.setViewportSize({width:1440,height:900});await page.goto(keys.origin);await login('central-admin');await page.getByRole('heading',{name:'客户端账号'}).waitFor();
  await button('API 配置').click();await button('添加配置').click();await page.getByLabel('配置名称').fill('隔离模型');await page.getByLabel('管理 API Key').fill('fixture-model-key');await button('保存').click();await page.getByText('已保存',{exact:true}).waitFor();await button('关闭').last().click();
  await button('客户端账号').click();await button('新增账号').click();await page.getByLabel('客户端用户名').fill('fixture-member');await page.getByLabel('客户端密码').fill('fixture-password-2026');await page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:'分配 API 配置'})}).click();await page.getByRole('option',{name:/隔离模型/}).click();await page.getByLabel('累计 Token 额度').fill('8000');await button('保存账号').click();
  const row=page.getByRole('row').filter({hasText:'fixture-member'});await row.waitFor();assert.ok((await row.innerText()).includes('8,000'));await row.getByRole('button',{name:'禁用'}).click();await row.getByRole('button',{name:'启用'}).waitFor();await page.reload();await row.getByRole('button',{name:'启用'}).waitFor();await shot('03-central-accounts');mark('后台新增、分配模型、设置额度和禁用均可回读');
  assert.deepEqual(errors,[]);mark('新界面无前端异常');
}catch(e){await shot('failure').catch(()=>{});console.error(e);process.exitCode=1;}
finally{await browser.close();await fixture.close();await keys.close();console.log('EVIDENCE '+dir);}
