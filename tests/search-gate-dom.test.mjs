import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import test from 'node:test';
import {chromium} from 'playwright';
import {searchControls} from '../src/search-browser.mjs';

test('普通网页仅采信平台系统显示的受限提示',async t=>{
 const installed=await access(chromium.executablePath()).then(()=>true,()=>false);
 const browser=await chromium.launch({channel:installed?'chromium':'msedge'});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><body></body>'}));
 await page.goto('https://www.douyin.com/jingxuan/search/fixture');
 const rows=[
  ['<main><p>账号违规</p></main>','account_restricted'],
  ['<main>已被限制使用</main>','account_restricted'],
  ['<div role="alert">您的账号存在严重违规，已被限制使用</div>','account_restricted'],
  ['<div role="alert">平台通知：多次ai发文/互动</div>','account_restricted'],
  ['<div role="dialog">系统提醒：多次 AI 发文／互动</div>','account_restricted'],
  ['<main><article>正常作品</article></main><div role="alertdialog">当前账号已封禁</div>','account_restricted'],
  ['<main>请完成安全验证</main>','verification_required'],
  ['<div role="status">访问频繁，请稍后再试</div>','rate_limited'],
  ['<div class="toast">操作频繁</div>','rate_limited'],
  ['<main>暂时无法搜索，请稍后再试</main>','access_denied'],
  ['<main><article><h1>账号违规怎么办</h1><p>暂时无法搜索</p></article></main>',null],
  ['<main><div class="comment-item"><span role="status">多次ai发文/互动</span></div></main>',null],
  ['<main><article>多次ai发文/互动</article></main>',null],
  ['<main>暂无搜索结果</main><div hidden role="alert">你的账号已封禁</div>',null],
  ['<main>搜索结果加载中</main>',null],
 ];
 for(const [html,expected] of rows){
  await page.setContent(html);
  const state=await page.evaluate(searchControls,{platform:'douyin',gateOnly:true});
  assert.equal(state.gate,expected,html);
 }
 await page.goto('https://www.xiaohongshu.com/explore');
 const notices=[
  ['<div role="alert">小红书提示多次 AI 发文或互动</div>',null,true],
  ['<dialog open role="dialog">系统提醒：多次ai发文/互动</dialog>','platform_notice_review',true],
  ['<div role="alert">多次 AI 发文／互动，访问频繁</div>','rate_limited',true],
  ['<div role="alert">多次 AI 发文/互动，请完成安全验证</div>','verification_required',true],
  ['<div role="alert">多次 AI 发文/互动，暂时无法搜索</div>','access_denied',true],
  ['<div role="alert">多次 AI 发文/互动，账号已封禁</div>','account_restricted',true],
  ['<main class="comment-item">多次ai发文/互动</main>',null,false]
 ];
 for(const [html,gate,hasNotice] of notices){
  await page.setContent(html);
  const state=await page.evaluate(searchControls,{platform:'xhs',gateOnly:true});
  assert.equal(state.gate,gate,html);assert.equal(!!state.writeNotice,hasNotice,html);
 }
});
