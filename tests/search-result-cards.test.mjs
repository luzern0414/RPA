import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import test,{after,before} from 'node:test';
import {chromium} from 'playwright';
import {inspectPostLinks,inspectSocial} from '../src/social-dom.mjs';
import {snapshotPostIdentity} from '../src/collection.mjs';
import {searchControls,inspectResultPermalink} from '../src/search-browser.mjs';
import {inspectSearchSurface} from '../src/search-surface.mjs';
import {compileSearchQuery,SearchCandidates} from '../src/search-query.mjs';

let browser;
before(async()=>{
 const installed=await access(chromium.executablePath()).then(()=>true,()=>false);
 browser=await chromium.launch({channel:installed?'chromium':'msedge'});
});
after(async()=>{await browser?.close();});

async function localPage(t,url,html){
 const page=await browser.newPage({serviceWorkers:'block'});
 t.after(()=>page.close());
 await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await page.goto(url);
 return page;
}
async function readLocalResults(t,platform,url,html){
 const page=await localPage(t,url,html);
 return page.evaluate(inspectPostLinks,{platform,searchOnly:true});
}

test('通用列表行不能计作作品卡，只有作品内容出现后才改变计数',async t=>{
 const page=await localPage(t,'https://www.douyin.com/search/q','<main><ul data-e2e="scroll-list">'+
  '<li><div>载入中</div></li><li><svg height="24"></svg></li><li><a href="/user/reader">昵称</a></li></ul></main>');
 const measure=()=>page.evaluate(inspectSearchSurface);
 const empty=await measure();assert.equal(empty.resultSlots,3);assert.equal(empty.renderedCards,0);
 await page.locator('li').nth(0).evaluate(n=>{n.innerHTML='<div class="title">工厂巡检</div>';});
 await page.locator('li').nth(1).evaluate(n=>{n.innerHTML='<a href="/video/7220000000000000001">原帖</a>';});
 const loaded=await measure();assert.equal(loaded.resultSlots,3);assert.equal(loaded.renderedCards,2);
});

test('抖音结果区保留作品实际的弹层链接，合并直达和弹层链接并排除非作品',async t=>{
 const first='7100000000000000001',second='7100000000000000002',other='7100000000000000003';
 const html=`<!doctype html><meta charset=utf-8><div id="searchResultItems" hidden><a href="/video/${other}">旧版结果区</a></div>
  <main><ul data-e2e="search-result-list">
  <li><a href="?modal_id=${first}">第一条作品</a></li>
  <li><a href="/?modal_id=${second}">第二条作品</a><a href="/note/${second}">第二条作品原文</a></li>
  <li><a class="author" href="/user/another?modal_id=${other}">查看作者主页</a></li>
  <li><a href="/video/${other}?modal_id=${first}">目标不一致</a><a href="/?modal_id=${other}&modal_id=${first}">重复参数</a></li>
  <li><a href="https://outside.invalid/?modal_id=${other}">外站</a><a href="/passport/login?modal_id=${other}">登录</a><a href="/recommend?modal_id=${other}">推荐页</a></li>
  <li aria-hidden="true"><a href="/video/${other}">隐藏作品</a></li><li data-item-id="${other}">没有公开详情链接的卡片</li>
  </ul></main><aside><a href="/video/${other}">侧栏推荐</a></aside>`;
 const result=await readLocalResults(t,'douyin','https://www.douyin.com/jingxuan/search/fixture',html);
 assert.deepEqual(result.map(p=>[p.id,p.url]),[[first,'https://www.douyin.com/jingxuan/search/fixture?modal_id='+first],[second,'https://www.douyin.com/note/'+second]]);
});

test('小红书合并同一篇笔记的封面和标题，保留页面提供的原始作品链接',async t=>{
 const first='abcdef012345678900000001',second='abcdef012345678900000002';
 const html=`<!doctype html><main>
 <section class="note-item"><a href="/search_result/${first}?source=cover">笔记封面</a><a class="title" href="/explore/${first}?source=title">第一篇笔记</a></section>
 <section class="note-item"><a href="/discovery/item/${second}?source=card">第二篇笔记</a></section>
 </main>`;
 const result=await readLocalResults(t,'xhs','https://www.xiaohongshu.com/search_result?keyword=fixture',html);
 assert.deepEqual(result.map(p=>[p.id,p.url,p.title]),[
  [first,'https://www.xiaohongshu.com/search_result/'+first+'?source=cover','第一篇笔记'],
  [second,'https://www.xiaohongshu.com/discovery/item/'+second+'?source=card','第二篇笔记']
 ]);
});

const videoUrl='https://www.douyin.com/video/7100000000000000000/search/'+encodeURIComponent('美容院预约')+'?type=general';
const group='<div role="tablist"><button role="tab" aria-selected="true">综合</button><button role="tab">视频</button><button role="tab">用户</button></div>';
test('从作品进入搜索时只取前景结果，读取 display:contents 作品标题',async t=>{
 const background='<main><section data-e2e="video-detail"><a href="/video/7777777">身后仍在播放的作品</a></section></main>';
 const first='7100000000000000001';
 const html=`<!doctype html>${background}<section role="dialog">${group}<div role="tabpanel"><a style="display:contents" href="/video/${first}"><span>预约时段怎么选</span></a></div></section>`;
 const page=await localPage(t,videoUrl,html);
 const state=await page.evaluate(searchControls,{platform:'douyin',query:'美容院预约'});
 assert.equal(state.matches,true);assert.equal(state.route,'search');
 const rows=await page.evaluate(inspectPostLinks,{platform:'douyin',searchOnly:true});
 assert.deepEqual(rows.map(p=>p.title),['预约时段怎么选']);
 await page.locator('[role=dialog]').evaluate(n=>n.remove());
 assert.deepEqual(await page.evaluate(inspectPostLinks,{platform:'douyin',searchOnly:true}),[]);
});

test('当前词的综合搜索无 AI 文案时也可打开唯一视频分栏，受限和歧义时保持原页',async t=>{
 const page=await localPage(t,videoUrl,`<!doctype html><main>${group}<p>预约搜索结果</p><div id="results"></div></main>
 <script>document.querySelectorAll('button')[1].onclick=()=>{document.querySelector('#results').textContent='视频分栏已打开';}</script>`);
 const args={platform:'douyin',query:'美容院预约',videoResults:true};
 const click=()=>page.evaluate(searchControls,args);
 assert.equal((await page.evaluate(searchControls,{...args,query:'其他词'})).switched,false);
 await page.locator('main').evaluate((node,bar)=>node.insertAdjacentHTML('beforeend',bar),group);
 assert.equal((await click()).switched,false);
 await page.locator('[role=tablist]').last().evaluate(n=>n.remove());
 await page.locator('main').evaluate(node=>node.insertAdjacentHTML('beforeend','<div role="alert">访问频繁，请稍后再试</div>'));
 assert.equal((await click()).gate,'rate_limited');
 assert.equal(await page.locator('#results').innerText(),'');
 await page.locator('[role=alert]').evaluate(n=>n.remove());
 assert.equal((await click()).switched,true);
 assert.equal(await page.locator('#results').innerText(),'视频分栏已打开');
});

test('无 href 的公开作品卡仅点击能命中的封面，控件遮挡和平台提示都阻止打开',async t=>{
 const html='<!doctype html><style>.videoImage{width:200px;height:160px;background:#ddd}.hit{width:100%;height:100%}.cover-action{position:absolute;inset:0}</style><main><div class="search-result-card"><div class="videoImage"><div class="hit"></div></div><div class="title">预约排班怎么设置</div></div></main><script>document.querySelector(".videoImage").onclick=()=>history.pushState({}, "", "?type=general&modal_id=713001")</script>';
 const page=await localPage(t,videoUrl,html);
 const args={platform:'douyin',query:'美容院预约',coverAction:'open',expectedURL:videoUrl};
 assert.equal((await page.evaluate(searchControls,{...args,query:'别的关键词'})).clicked,false);
 await page.locator('.hit').evaluate(n=>n.innerHTML='<button class="cover-action" aria-label="点赞">喜欢</button>');
 assert.equal((await page.evaluate(searchControls,args)).clicked,false);
 await page.locator('button').evaluate(n=>n.remove());
 await page.locator('main').evaluate(n=>n.insertAdjacentHTML('beforeend','<div role="alert">访问频繁，请稍后再试</div>'));
 assert.equal((await page.evaluate(searchControls,args)).gate,'rate_limited');
 await page.locator('[role=alert]').evaluate(n=>n.remove());
 const probe=await page.evaluate(searchControls,{...args,coverAction:'check'});
 assert.equal(probe.eligible,true);assert.equal(page.url(),videoUrl);
 const opened=await page.evaluate(searchControls,args);
 assert.equal(opened.clicked,true);assert.equal(opened.title,'预约排班怎么设置');
 assert.equal(new URL(page.url()).searchParams.get('modal_id'),'713001');
});

test('作品页内搜索读取前景卡封面的透明链接，避开身后播放页和被遮挡的卡片链接',async t=>{
 const html='<!doctype html><style>.search-result-card{display:inline-block;position:relative;padding:5px}.videoImage,.videoImage a{width:140px;height:100px;background:#ddd;position:relative;display:block}.videoImage a{position:absolute;inset:0;background:none}.shield{position:absolute;inset:0;z-index:1}</style>'
  +'<main data-e2e="video-detail"><a href="/video/201">身后的推荐</a></main><div class="search-result-card"><div class="videoImage"><a href="/video/202"></a></div><h3>预约排班的作品</h3></div>'
  +'<div class="search-result-card"><div class="videoImage"><a href="/video/203"></a><div class="shield"></div></div><h3>封面被遮挡</h3></div>';
 const result=await readLocalResults(t,'douyin',videoUrl,html);
 assert.deepEqual(result.map(p=>[p.id,p.title]),[['202','预约排班的作品']]);
});

test('搜索分栏与筛选工具同一行时，只操作同组视频标签',async t=>{
 const html='<!doctype html><main><div role="tablist"><button role="tab" aria-selected="true">综合</button>'
  +'<button role="tab" id="result-video">视频</button><button role="tab">用户</button><button role="tab">直播</button>'
  +'<button>多列</button><button>单列</button><button>筛选</button></div><div class="search-result-card"><button>视频</button></div></main>'
  +'<script>document.querySelector("#result-video").onclick=()=>history.replaceState({}, "", "?type=video")</script>';
 const page=await localPage(t,videoUrl,html);
 const switched=await page.evaluate(searchControls,{platform:'douyin',query:'美容院预约',videoResults:true});
 assert.equal(switched.switched,true);
 assert.equal(new URL(page.url()).searchParams.get('type'),'video');
});

test('原网址的作品弹层只读显示的原文或同标题链接，评论、侧栏和隐藏内容无效',async t=>{
 const html='<!doctype html><main><div class="search-result-card"><a href="/video/10">背景作品</a></div></main>'
  +'<section role="dialog" hidden><a href="/video/20">查看原作品</a><a href="/video/21">相关推荐</a>'
  +'<div class="comment-item"><a href="/video/22">查看原作品</a></div><aside><a href="/video/23">打开原视频</a></aside>'
  +'<a aria-hidden="true" href="/video/24">查看原作品</a><a href="https://outside.invalid/video/25">查看原作品</a></section>';
 const page=await localPage(t,videoUrl,html);
 assert.deepEqual(await page.evaluate(inspectResultPermalink,{baseline:true}),{views:0,links:[]});
 await page.locator('[role=dialog]').evaluate(n=>{n.hidden=false;});
 assert.deepEqual(await page.evaluate(inspectResultPermalink,{title:'预约排班'}),{views:1,links:['https://www.douyin.com/video/20']});
});

test('抖音搜索页正在装载时，main 作品推荐与通用滚动列表均不能成为搜索命中',async t=>{
 const page=await localPage(t,'https://www.douyin.com/search/fixture','<!doctype html><main><ul data-e2e="scroll-list"><li><a href="/video/41">Minecraft 免费模组</a></li></ul></main>');
 const read=()=>page.evaluate(inspectPostLinks,{platform:'douyin',searchOnly:true,expectedQuery:'fixture'});
 assert.deepEqual(await read(),[]);
 await page.locator('main').evaluate(n=>n.insertAdjacentHTML('beforeend','<section data-e2e="search-result-list"><a href="/video/42">作品标题</a></section>'));
 assert.deepEqual((await read()).map(p=>[p.id,p.resultRegion]),[['42','search-result-list']]);
});

test('实际选中的搜索面板优先于同屏背景卡；已标注的推荐区域与错误关键词不采入',async t=>{
 const behind='<div class="search-result-card"><a href="/video/51">Minecraft 免费模组</a></div>';
 const panel='<section role="dialog"><div role="tablist"><button role="tab" aria-selected="true" aria-controls="current">综合</button><button role="tab">视频</button><button role="tab">用户</button></div>'
  +'<div role="tabpanel" id="current"><a href="/video/52">当前面板公开作品</a><section aria-label="相关推荐"><div class="search-result-card"><a href="/video/53">同一面板的相关推荐</a></div></section></div></section>';
 const page=await localPage(t,videoUrl,'<!doctype html>'+behind+panel);
 const read=query=>page.evaluate(inspectPostLinks,{platform:'douyin',searchOnly:true,expectedQuery:query});
 assert.deepEqual((await read('美容院预约')).map(p=>[p.id,p.resultRegion]),[['52','search-tabpanel']]);
 assert.deepEqual(await read('技术合伙人'),[]);
 await page.locator('body').evaluate(n=>n.insertAdjacentHTML('afterbegin','<input data-e2e="searchbar-input" value="旧关键词">'));
 assert.deepEqual(await read('美容院预约'),[]);
});

test('搜索详情背景中的卡片不冒充前景，已显示的明确结果卡保留来源',async t=>{
 const html='<!doctype html><section data-e2e="video-detail"><div class="search-result-card"><a href="/video/61">身后的作品</a></div></section>'
  +'<div class="search-result-card"><a href="/video/62">在屏的搜索卡</a></div>';
 const result=await readLocalResults(t,'douyin',videoUrl,html);
 assert.deepEqual(result.map(p=>[p.id,p.resultRegion]),[['62','search-result-card']]);
});

test('抖音卡片兜底标题去掉独立的时长和计数，保留正文原句、数字和作者链接',async t=>{
 const body='为什么项目成功之后，最先被边缘化的，往往是技术合伙人？\n29 个真实案例。';
 const html='<!doctype html><div class="search-result-card"><a href="/video/71"><div class="videoImage"><div>04:43</div><div>29</div></div>'
  +'<div>为什么项目成功之后，最先被边缘化的，往往是技术合伙人？</div><div>29 个真实案例。</div></a>'
  +'<a class="author" href="/user/sample-author">样本作者</a></div>'
  +'<div class="search-result-card"><a href="/video/72"><div class="videoImage"><div>04:46</div><div>36</div></div></a>'
  +'<div>2026 年，不同环节跟客户做多次预约触达。</div><a class="author" href="/user/second-author">第二位作者</a></div>';
 const rows=await readLocalResults(t,'douyin','https://www.douyin.com/search/fixture',html);
 assert.deepEqual(rows.map(p=>[p.id,p.title,p.description]),[
  ['71',body,body],['72','2026 年，不同环节跟客户做多次预约触达。','2026 年，不同环节跟客户做多次预约触达。']
 ]);
 assert.equal(rows[0].url,'https://www.douyin.com/video/71');
 assert.equal(rows[0].author,'样本作者');assert.equal(rows[0].authorId,'sample-author');
 assert.equal(rows[1].author,'第二位作者');
 assert.equal(rows[0].titleSource,'搜索卡片');
});

test('时长计数清理仅限抖音作品卡兜底，明确标题和普通数字标题逐字保留',async t=>{
 const html='<!doctype html><section data-e2e="search-result-list"><div class="search-result-card"><a href="/video/81"><div>2026</div><div>第 29 集技术合伙人</div></a></div>'
  +'<div class="search-result-card"><a href="/video/82"><div>04:43 29 个客户怎么预约</div></a></div>'
  +'<div class="search-result-card"><a href="/video/83"><div class="title">04:43<br>29<br>这就是作品原题</div></a></div>'
  +'<a href="/video/84"><div>04:43</div><div>29</div><div>没有单篇卡片归属</div></a>'
  +'<div class="search-result-card"><a href="/video/85"><div>04:43</div><div>预约时段的实际标题</div></a></div></section>';
 const rows=await readLocalResults(t,'douyin','https://www.douyin.com/search/fixture',html);
 assert.deepEqual(rows.map(p=>p.title),['2026\n第 29 集技术合伙人','04:43 29 个客户怎么预约','04:43\n29\n这就是作品原题','04:43\n29\n没有单篇卡片归属','04:43\n预约时段的实际标题']);
});

test('公开作者页面上的笔记卡保留作者路径和查询参数，忽略纯主页及多余路径',async t=>{
 const author='0123456789abcdef01234567',id='9876543210abcdef01234567',site='https://www.xiaohongshu.com';
 const path='/user/profile/'+author;
 const html=`<main><section class="note-item"><a href="${path}/${id}?source=profile">笔记封面</a><span class="title">美容院原帖</span><a href="${path}">作者</a></section><section class="note-item"><a href="${path}/${id}/extra">其他</a></section></main>`;
 const result=await readLocalResults(t,'xhs',site+path,html);
 assert.deepEqual(result.map(p=>[p.id,p.title,p.url]),[[id,'美容院原帖',site+path+'/'+id+'?source=profile']]);
});

test('作者路径必须打开同一作者的笔记详情才计入已获取，资料页标题不冒充原帖',async t=>{
 const author='0123456789abcdef01234567',id='9876543210abcdef01234567';
 const url=`https://www.xiaohongshu.com/user/profile/${author}/${id}`;
 const page=await localPage(t,url,'<main><section class="note-item">作者的其他笔记</section></main>');
 const read=async()=>{const state=await page.evaluate(inspectSocial,{platform:'xhs'});return {...state,url};};
 assert.equal(snapshotPostIdentity('xhs',await read()),null);
 await page.locator('main').evaluate((n,owner)=>n.insertAdjacentHTML('beforeend',`<article id="noteContainer"><div class="author-wrapper"><a href="/user/profile/${owner}">作者</a></div><h1 id="detail-title">美容院预约排班</h1></article>`),author);
 const verified=await read();assert.equal(snapshotPostIdentity('xhs',verified),'xhs:'+id);assert.equal(verified.noteTitle,'美容院预约排班');
 await page.locator('.author-wrapper a').evaluate(a=>{a.href='/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa';});
 const mismatch=await read();assert.equal(snapshotPostIdentity('xhs',mismatch),null);assert.deepEqual(mismatch.comments,[]);
});

test('作者笔记入口只认原帖署名和当前主页实际展示的同作者实链',async t=>{
 const {inspectAuthorSource}=await import('../src/xhs-author-notes.mjs');
 const a='a'.repeat(24),b='b'.repeat(24),n='c'.repeat(24),host='https://www.xiaohongshu.com',profile='/user/profile/'+a;
 const page=await localPage(t,host+'/explore/'+n,`<section id="noteContainer"><div class="author-wrapper"><a href="${profile}">署名</a></div><div class="comment-item"><div class="author"><a href="/user/profile/${b}">评论作者</a></div></div></section>`);
 assert.equal((await page.evaluate(inspectAuthorSource,{kind:'author'})).authorURL,host+profile);
 await page.locator('.author-wrapper').evaluate((el,url)=>el.insertAdjacentHTML('beforeend','<a href="'+url+'">另一署名</a>'),'/user/profile/'+b);
 assert.equal((await page.evaluate(inspectAuthorSource,{kind:'author'})).authorURL,null);
 const card=(url,title)=>`<section class="note-item"><a href="${url}">封面</a><div class="title">${title}</div></section>`;
 const cards=await localPage(t,host+profile,card(profile+'/'+n+'?from=card','作者笔记')+card(profile+'/'+n,'同一篇')+card('/user/profile/'+b+'/'+n,'他人推荐')+card('/explore/'+b,'未确证归属')+'<aside>'+card(profile+'/'+b,'侧栏')+'</aside>');
 const result=await cards.evaluate(inspectAuthorSource,{kind:'notes'});
 assert.deepEqual(result.posts.map(p=>[p.id,p.title,p.url]),[[n,'作者笔记',host+profile+'/'+n+'?from=card']]);
});

test('作者主页按已选笔记页签读取，核对原帖直链署名，排除推荐及歧义卡',async t=>{
 const {inspectAuthorSource,verifiedAuthorNotes}=await import('../src/xhs-author-notes.mjs');
 const owner='a'.repeat(24),other='b'.repeat(24),n='c'.repeat(24),m='d'.repeat(24);
 const host='https://www.xiaohongshu.com',profile='/user/profile/'+owner,url=host+profile;
 const card=(links,by=owner)=>'<section class="note-item"><div class="title">客房保洁交接</div>'+links.map(h=>'<a href="'+h+'">原帖</a>').join('')+'<span class="author"><a href="/user/profile/'+by+'">署名</a></span></section>';
 const page=await localPage(t,url,'<main class="user-page"><button role="tab" aria-selected="true" aria-controls="notes">笔记</button><div id="notes" role="tabpanel">'+
 card(['/explore/'+n+'?from=profile'])+card([profile+'/'+m],other)+card([profile+'/'+m,profile+'/'+n])+
 '<section aria-label="为你推荐">'+card([profile+'/'+m])+'<p class="end-container">没有更多了</p></section></div><div id="likes" role="tabpanel">'+card([profile+'/'+m])+'</div></main>');
 const inspect=()=>page.evaluate(inspectAuthorSource,{kind:'notes',expectedAuthor:owner});
 const result=await inspect();assert.deepEqual(result.posts.map(p=>p.url),[host+'/explore/'+n+'?from=profile']);assert.equal(result.end,false);
 const meta={...result,authorId:owner,sourcePostId:'xhs:'+m,source:'live_browser_dom',searchState:'author_notes',searchAction:'public_author_notes'},seed={id:'xhs:'+m,url:host+'/explore/'+m};
 assert.equal(verifiedAuthorNotes(meta,seed),true);assert.equal(verifiedAuthorNotes({...meta,posts:[{...result.posts[0],authorURL:host+'/user/profile/'+other}]},seed),false);
 await page.locator('[role=tab]').evaluate(el=>{el.textContent='收藏';el.setAttribute('aria-controls','likes');});
 const likes=await inspect();assert.deepEqual(likes.posts,[]);assert.equal(likes.tabMismatch,true);
});

test('原帖正文只取唯一可见的作品正文，排除评论、侧栏和已切换作品',async t=>{
 const id='d'.repeat(24),host='https://www.xiaohongshu.com',url=host+'/explore/'+id;
 const note='<div id="noteContainer"><div id="detail-title">会员预约</div><div id="detail-desc">原帖正文第一行<br>原帖正文第二行</div><div class="comments-container"><span class="desc">评论混入</span></div></div>';
 const page=await localPage(t,url,'<aside><div class="desc">旁栏</div></aside>'+note);
 const read=()=>page.evaluate(inspectSocial,{platform:'xhs',limit:0});
 assert.equal((await read()).noteBody,'原帖正文第一行\n原帖正文第二行');
 await page.locator('#detail-desc').evaluate(e=>e.hidden=true);assert.equal((await read()).noteBody,undefined);
 await page.locator('#detail-desc').evaluate(e=>e.hidden=false);
 await page.evaluate(()=>history.replaceState({},'','/explore'));assert.equal((await read()).noteBody,undefined);
 await page.evaluate(url=>history.replaceState({},'',url),url);await page.locator('body').evaluate((e,html)=>e.insertAdjacentHTML('beforeend',html),note);
 assert.equal((await read()).noteBody,undefined);
});

test('小红书官方空评论占位须属于当前详情，作者正文和加载中都不能报为零',async t=>{
 const {inspectCollectionControls}=await import('../src/social-dom.mjs');
 const url='https://www.xiaohongshu.com/explore/'+'d'.repeat(24);
 const markup='<div class="comments-el"><div class="no-comments"><p class="no-comments-text">这是一片荒地<span class="focus-comments">点击评论</span></p></div></div>';
 const page=await localPage(t,url,'<div id="noteContainer"><div id="detail-desc">'+markup+'</div></div>');
 const read=()=>page.evaluate(inspectCollectionControls,{platform:'xhs',expectedURL:url,action:'open'});
 assert.equal((await read()).empty,false);
 await page.locator('#noteContainer').evaluate((el,html)=>el.insertAdjacentHTML('beforeend',html),markup);
 const empty=await read();assert.equal(empty.empty,true);assert.equal(empty.visible,true);assert.equal(empty.opened,false);
 await page.locator('#noteContainer > .comments-el').evaluate(el=>el.setAttribute('aria-busy','true'));
 const busy=await read();assert.equal(busy.loading,true);assert.equal(busy.empty,false);
});

test('综合栏瀑布流只采用同一作品卡的标题，并排除推荐区和旁边的作者署名',async t=>{
 const card=(caption,id)=>`<div class="search-result-card"><div class="videoImage" onclick="history.replaceState({},'','?type=general&modal_id=${id}')"></div>
   <div><div class="hu36PKCP">${caption}</div><a href="/user/partner">技术合伙人工作室</a></div></div>`;
 const page=await localPage(t,videoUrl,`<!doctype html><style>.videoImage{width:120px;height:64px}</style>
   <main><div data-e2e="search-result-container" style="display:contents"><div id="waterFallScrollContainer">
   ${card('美容院预约排班怎么设置',101)}
   ${card('一个无关的视频',102)}
   <section aria-label="相关推荐">${card('美容院预约流程推荐区',103)}</section>
   </div></div></main>`);
 const args={platform:'douyin',query:'美容院预约',expectedURL:videoUrl};
 const probe=await page.evaluate(searchControls,{...args,coverAction:'check'});
 assert.deepEqual(probe.captions,['美容院预约排班怎么设置','一个无关的视频']);
 const opened=await page.evaluate(searchControls,{...args,coverAction:'open',expectedCoverTitle:'美容院预约排班怎么设置'});
 assert.equal(opened.clicked,true);
 assert.equal(new URL(page.url()).searchParams.get('modal_id'),'101');
});

test('综合瀑布流直链使用独立正文补齐同一作品，合集指标和署名不作为检索依据',async t=>{
 const query='仓库库存盘点',url='https://www.douyin.com/search/'+encodeURIComponent(query)+'?type=general';
 const first='仓管必看！仓库里是如何盘库存的！#仓库管理 #盘点库存';
 const second='不同年代的仓管都是怎么盘点库存的，你们仓库现在是哪种呢？';
 const caption=text=>`<div class="hu36PKCP">${text}</div>`;
 const card=(id,details='',target='/video/'+id)=>`<div class="search-result-card"><div class="videoImage"><a href="${target}">合集<br>01:07<br>3803</a></div>${details}</div>`;
 const author='<a class="author" href="/user/example-author">仓库库存盘点</a>';
 const page=await localPage(t,url,`<!doctype html><style>.search-result-card{display:inline-block;width:29%;vertical-align:top}.videoImage a{display:block}</style>
  <main data-e2e="search-result-container"><div id="waterFallScrollContainer">
   ${card(101,author,'?type=general&modal_id=101')}${card(101,caption(first)+author)}${card(102,caption(second))}
   ${card(103,`<a href="/user/example-author">${caption(query)}</a>`)}
   ${card(104,caption(query)+caption('同卡出现两个正文'))}
   ${card(105,caption(query)+'<a href="/video/106">另一篇作品</a>')}
   ${card(107,'<div hidden>'+caption(query)+'</div>')}
   <aside>${card(108,caption(query))}</aside>
  </div>${card(109,caption(query))}</main>`);
 const posts=await page.evaluate(inspectPostLinks,{platform:'douyin',searchOnly:true,expectedQuery:query});
 assert.deepEqual(posts.map(p=>[p.id,p.description]),[['101',first],['102',second],['103',''],['104',''],['105',''],['106',''],['107',''],['109','']]);
 assert.equal(posts[0].url,'https://www.douyin.com/video/101');
 assert.equal(posts[0].title,first);
 assert.equal(posts[0].titleSource,'作品卡正文');
 const candidates=new SearchCandidates(compileSearchQuery(query));candidates.beginPage();
 assert.deepEqual(posts.filter(post=>candidates.observe(post.id,post)).map(post=>post.id),['101','102']);
 assert.deepEqual(candidates.quality(),{observedPosts:8,observedMatched:2,observedUnreadable:6});
});

test('同地址的新前景播放器用作品编号和同标题核对，拒绝背景、错标题和短标题',async t=>{
 const title='为什么创业项目需要一个技术合伙人';
 const markup=(id,caption)=>`<div class="dySwiperSlide"><div class="sliderVideo video_${id}">
  <div class="modalPlayer searchModal"><video></video></div><div data-e2e="video-desc">${caption}</div>
 </div></div>`;
 const page=await localPage(t,videoUrl,`<!doctype html><style>
 .dySwiperSlide {position:fixed;inset:0;background:#fff} .searchModal video{width:300px;height:180px}
 </style>${markup('7594828416658967860','背景里的其他视频')}`);
 const read=t=>page.evaluate(inspectResultPermalink,{title:t});
 assert.deepEqual((await read(title)).links,[]);
 await page.locator('body').evaluate((el,html)=>el.insertAdjacentHTML('beforeend',html),markup('7594828416658967861',title));
 assert.deepEqual((await read('技术合伙人')).links,[]);
 assert.deepEqual((await read(title)).links,['https://www.douyin.com/video/7594828416658967861']);
 const evidence=(await page.evaluate(inspectResultPermalink,{title,diagnostics:true})).playerEvidence;
 assert.deepEqual([evidence.foreground,evidence.workIds,evidence.captions],[1,1,1]);
 assert.equal(evidence.sharedPrefix,title.length);
 assert.deepEqual((await page.evaluate(inspectResultPermalink,{baseline:true})).links,['https://www.douyin.com/video/7594828416658967861']);
 const current=page.locator('.dySwiperSlide').last().locator('[data-e2e="video-desc"]');
 await current.evaluate((node,text)=>{node.textContent='第 ４７４ 集：'+text;},title);
 assert.deepEqual((await read(title)).links,['https://www.douyin.com/video/7594828416658967861']);
 assert.deepEqual((await read('第475集：'+title)).links,[]);
 await current.evaluate((node,text)=>{node.textContent='另一篇推荐：'+text;},title);
 assert.deepEqual((await read(title)).links,[]);
 const long=title.repeat(8);
 await current.evaluate((node,text)=>{node.textContent='第474集：'+text+'下篇';},long);
 assert.deepEqual((await read(long+'上篇')).links,[]);
 assert.deepEqual((await read(long+'下篇')).links,['https://www.douyin.com/video/7594828416658967861']);
});
