import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {chromium} from 'playwright';
import {inspectInbox} from '../src/messages.mjs';
import {inspectSocialAction} from '../src/social-actions.mjs';

test('message, follow and like adapters read scoped controls in a rendered local page',async t=>{
 const available=await access(chromium.executablePath()).then(()=>true,()=>false);
 const browser=await chromium.launch({channel:available?'chromium':'msedge'});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('http://127.0.0.1/**',route=>route.fulfill({contentType:'text/html',body:'<html lang="zh"><body></body></html>'}));
 await page.goto('http://127.0.0.1/user/reader');
 await page.setContent(`<nav><a href="/inbox">消息</a></nav><aside><button data-session-id="conv" data-unread="1">会话</button></aside>
 <main data-chat-id="conv" data-peer-id="reader">
 <p data-message-id="n1" data-sender-id="reader"><span data-message-text>询问营业时间</span></p>
 <p data-message-id="n2" data-sender-id="owner"><span data-message-text>昨天的回复</span></p>
 <p data-message-id="orphan">未知来源</p><textarea></textarea><button>发送</button></main>`);
 const inbox=await page.evaluate(inspectInbox);
 assert.equal(inbox.supported,true);assert.equal(inbox.peerId,'reader');assert.equal(inbox.conversations[0].unread,1);
 assert.deepEqual(inbox.messages.map(m=>[m.id,m.senderId]),[['n1','reader'],['n2','owner']]);
 assert.equal(await page.locator(inbox.editor).count(),1);assert.equal(await page.locator(inbox.send).count(),1);
 await page.locator('main').evaluate(n=>n.after(n.cloneNode(true)));
 assert.equal((await page.evaluate(inspectInbox)).supported,false);
 for(const platform of ['xhs','douyin']){
  const profile=platform==='xhs'?'<div id="userPageContainer"><div class="user-info"><button>关注</button></div></div>':'<div data-e2e="user-detail"><button>关注</button></div>';
  const work=platform==='xhs'?'<div id="noteContainer"><div class="interact-container"><button class="like-wrapper" aria-pressed="false">点赞</button></div></div>':'<div data-e2e="video-detail"><button data-e2e="video-player-digg" aria-pressed="false">点赞</button></div>';
  await page.setContent('<aside><button>关注</button></aside>'+profile+work);
  const follow=await page.evaluate(inspectSocialAction,{platform,kind:'follow',authorId:'reader'});
  assert.equal(follow.active,false);await page.locator(follow.selector).evaluate(n=>n.textContent='已关注');
  assert.equal((await page.evaluate(inspectSocialAction,{platform,kind:'follow',authorId:'reader'})).active,true);
  assert.ok((await page.evaluate(inspectSocialAction,{platform,kind:'follow',authorId:'different'})).error);
  const like=await page.evaluate(inspectSocialAction,{platform,kind:'like'});assert.equal(like.active,false);
  await page.locator(like.selector).evaluate(n=>n.setAttribute('aria-pressed','true'));
  assert.equal((await page.evaluate(inspectSocialAction,{platform,kind:'like'})).active,true);
 }
});
