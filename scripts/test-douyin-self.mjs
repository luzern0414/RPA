import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {inspectDouyinSelf} from '../src/douyin-self.mjs';

const installed=await fs.access(chromium.executablePath()).then(()=>true,()=>false);
const browser=await chromium.launch({channel:installed?'chromium':'msedge'});
try{
  const page=await browser.newPage();
  const html='<!doctype html><meta charset=utf-8><main data-e2e="user-detail"><header data-e2e="user-info"><h1>样例作者</h1><p>抖音号：fixture_self</p><span data-e2e="user-info-fans">8</span></header>'
    +'<button role="tab" aria-selected="true" aria-controls="posts">作品<span data-e2e="user-tab-count">0</span></button>'
    +'<div role="tabpanel" data-e2e="user-work-tab" id="posts" aria-hidden="false"><button role="tab" id="public" aria-selected="true">作品</button><button role="tab">私密作品</button></div>'
    +'<section data-e2e="user-post-list">暂无内容</section></main>';
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  await page.goto('https://www.douyin.com/user/self');
  const observe=()=>page.evaluate(inspectDouyinSelf);
  let value=await observe();
  assert.equal(value.profile.nickname,'样例作者');
  assert.deepEqual(value.inventory,{notes:[],total:0,complete:true});
  await page.locator('#public').evaluate(el=>el.setAttribute('aria-selected','false'));
  assert.equal((await observe()).inventory,undefined);
  await page.locator('#public').evaluate(el=>el.setAttribute('aria-selected','true'));
  await page.locator('[data-e2e="user-post-list"]').evaluate(el=>el.insertAdjacentElement('afterend',el.cloneNode(true)));
  assert.equal((await observe()).inventory,undefined);
  await page.locator('[data-e2e="user-post-list"]').last().evaluate(el=>el.remove());
  await page.locator('[data-e2e="user-tab-count"]').evaluate(el=>el.textContent='2');
  await page.locator('[data-e2e="user-post-list"]').evaluate(el=>el.innerHTML='<a href="/video/12345">作品甲</a><a href="/note/67890">作品乙</a>');
  value=await observe();
  assert.equal(value.inventory.complete,true);assert.deepEqual(value.inventory.notes.map(n=>n.title),['作品甲','作品乙']);
  await page.locator('[data-e2e="user-post-list"]').evaluate(el=>{const panel=document.createElement('div');panel.setAttribute('role','tabpanel');el.replaceWith(panel);panel.append(el);});
  assert.equal((await observe()).inventory,undefined);
  await page.goto('https://www.douyin.com/user/unrelated');
  assert.equal((await observe()).status,'unrecognized');
  console.log('PASS 本人公开作品的独立列表、空列表、私密标签、歧义列表、其他面板及其他用户隔离');
}finally{await browser.close();}
