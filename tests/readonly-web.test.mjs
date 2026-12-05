import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {assertReadNavigation,platformForProfile} from '../src/platform-pause.mjs';

test('受控小红书网页保留普通搜索、阅读、登录和滚动，拦截社交提交与未知按钮',async t=>{
 const installed=await access(chromium.executablePath()).then(()=>true,()=>false);
 const browser=await chromium.launch({channel:installed?'chromium':'msedge'});t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.addInitScript({path:fileURLToPath(new URL('../src/readonly-web-preload.cjs',import.meta.url))});
 const html='<!doctype html><html><meta charset=utf-8><body style="min-height:2200px">'+
  '<form role="search"><input id="search-input" type="search"><button type="button" id="search">搜索</button></form>'+
  '<form role="search" class="wendian-wrapper search-input"><div class="xhs-single-line-row-with-reference"><textarea id="ordinary-search" class="textarea" role="combobox" aria-autocomplete="list"></textarea><textarea id="ask-ai" class="textarea" role="combobox" aria-autocomplete="list" aria-label="问点点"></textarea></div><button type="button" id="search-notes">搜索笔记</button><button type="button" class="wendian-btn" id="ask">问点点</button></form>'+
  '<div class="wendian-wrapper search-input"><div class="xhs-single-line-row-with-reference"><textarea id="topic-search" class="textarea" placeholder="今日话题"></textarea></div><button id="topic-notes" hidden>搜笔记</button></div>'+
  '<a id="notice" href="/notification">通知</a><a id="post" href="/explore/123456789012345678901234">原帖</a>'+
  '<button id="more">展开 3 条回复</button><div class="login-container"><input id="account"><button id="login">登录</button></div>'+
  '<button id="like">点赞</button><button id="follow">关注</button><button id="publish">发布</button>'+
  '<input id="reply" class="comment-input" placeholder="回复"><button id="send">发送</button><button id="other">其他动作</button>'+
  '<iframe id="embedded-post" srcdoc="<button>发布</button>"></iframe><section class="login-container"><iframe id="login-frame" srcdoc="<input>"></iframe></section>'+
  '<script>window.actions=[];for(const n of document.querySelectorAll("button,a"))n.onclick=e=>{e.preventDefault();window.actions.push(n.id)};</script></body></html>';
 await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await page.goto('https://www.xiaohongshu.com/explore');
 await page.locator('#search-input').pressSequentially('fixture');
 assert.equal(await page.locator('#search-input').inputValue(),'fixture');
 await page.locator('#account').pressSequentially('local');
 assert.equal(await page.locator('#account').inputValue(),'local');
 for(const id of ['search','notice','post','more','login','like','follow','publish','send','other'])await page.locator('#'+id).click();
 await page.locator('#reply').pressSequentially('reply');
 assert.equal(await page.locator('#reply').inputValue(),'');
 assert.deepEqual(await page.evaluate(()=>window.actions),['search','notice','post','more','login']);
 await page.locator('#ordinary-search').evaluate(el=>el.addEventListener('keydown',e=>{if(e.key==='Enter')window.actions.push('enter-composite');}));
 await page.locator('#ordinary-search').pressSequentially('keyword');
 assert.equal(await page.locator('#ordinary-search').inputValue(),'keyword');
 await page.locator('#ordinary-search').press('Enter');
 await page.locator('#search-notes').click();
 await page.locator('#ask-ai').pressSequentially('question');
 assert.equal(await page.locator('#ask-ai').inputValue(),'');
 await page.locator('#ask').click();
 assert.deepEqual(await page.evaluate(()=>window.actions),['search','notice','post','more','login','search-notes']);
 await page.locator('#topic-search').pressSequentially('unsafe');
 assert.equal(await page.locator('#topic-search').inputValue(),'');
 await page.locator('#topic-notes').evaluate(el=>{el.hidden=false;});
 await page.locator('#topic-search').pressSequentially('ordinary');
 assert.equal(await page.locator('#topic-search').inputValue(),'ordinary');
 await page.locator('#topic-notes').click();
 assert.equal(await page.evaluate(()=>window.actions.at(-1)),'topic-notes');
 await page.locator('#topic-notes').evaluate(n=>{
  const icon=document.createElement('span');icon.id='topic-icon';icon.title='搜索';icon.textContent='图标';
  icon.onclick=()=>window.actions.push(icon.id);
  const question=document.createElement('button');question.className='ai-input-action-btn';question.id='ai-icon';question.title='搜索';question.textContent='图标';
  question.onclick=()=>window.actions.push(question.id);n.replaceWith(icon,question);
 });
 await page.locator('#topic-icon').click();await page.locator('#ai-icon').click();
 assert.deepEqual(await page.evaluate(()=>window.actions.slice(-2)),['topic-notes','topic-icon']);
 assert.equal(await page.locator('#embedded-post').evaluate(n=>n.inert&&n.tabIndex===-1),true);
 assert.equal(await page.locator('#login-frame').evaluate(n=>n.inert),false);
 await page.frameLocator('#login-frame').locator('input').pressSequentially('fixture');
 assert.equal(await page.frameLocator('#login-frame').locator('input').inputValue(),'fixture');
 await page.mouse.wheel(0,550);await page.waitForFunction(()=>scrollY>0);
 await page.goto('https://www.xiaohongshu.com/explore/123456789012345678901234');
 await page.locator('body').evaluate(n=>{
  n.innerHTML='<main id="noteContainer"><div class="interact-container"><button class="chat-wrapper" id="count">12</button><button id="like" class="like-wrapper">12</button></div><button id="details">查看全部 12 条评论</button><div class="comment-input"><button id="send">查看全部 12 条评论</button></div></main><aside><button class="chat-wrapper" id="other">12</button></aside>';
  window.actions=[];for(const button of n.querySelectorAll('button'))button.onclick=()=>window.actions.push(button.id);
 });
 for(const id of ['count','details','like','send','other'])await page.locator('#'+id).click();
 assert.deepEqual(await page.evaluate(()=>window.actions),['count','details']);
 await page.goto('https://example.test/');
 await page.locator('#other').click();assert.deepEqual(await page.evaluate(()=>window.actions),['other']);
});

test('小红书创作写入路径受控，普通浏览器档案按实际站点执行平台规则',()=>{
 assert.throws(()=>assertReadNavigation('https://creator.xiaohongshu.com/publish/publish?target=image'),{code:'platform_read_only'});
 assert.doesNotThrow(()=>assertReadNavigation('https://creator.xiaohongshu.com/new/note-manager'));
 assert.doesNotThrow(()=>assertReadNavigation('https://example.test/publish/clock'));
 assert.equal(platformForProfile({platform:'web',homeUrl:'https://www.xiaohongshu.com./explore'}),'xhs');
 assert.equal(platformForProfile({platform:'web',homeUrl:'https://example.test'},'https://www.xhslink.com/a/note'),'xhs');
 assert.equal(platformForProfile({platform:'web',homeUrl:'https://www.iesdouyin.com/'}),'douyin');
 assert.equal(platformForProfile({platform:'web',homeUrl:'https://notxiaohongshu.com/'}),'web');
});
