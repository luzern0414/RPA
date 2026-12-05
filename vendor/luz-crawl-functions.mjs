// Generated from the user-selected Luz-Crawl installation. See luz-crawl-source.json and LUZ-CRAWL-LICENSE.
export function extractPage({ platform, requestedURL, comments = false, includePresentation = true, readinessOnly = false, articleMedia = {}, observedVideos = [], isSearch = false, access_mode = 'public', timezone = 'Asia/Shanghai' }) {
  if (!document.body) return {url:location.href,title:document.title||'',platform,text:'',html:'',items:[],media:[],links:[],comments:[],transcript:[],article_links:[],target_present:false,gate:null,loading:true,login_notice:false,access_mode};
  const first = (selectors, parent = document) => selectors.map((selector) => parent?.querySelector(selector)).find(Boolean);
  const visible = (element) => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
  const text = (element) => {
    if (!element || getComputedStyle(element).visibility === 'hidden') return '';
    if (!element.getClientRects().length) {
      const range = document.createRange(); range.selectNodeContents(element);
      if (!range.getClientRects().length) return '';
    }
    return (typeof element.innerText === 'string' ? element.innerText : element.textContent || '').trim();
  };
  const selectors = {
    x: ['[data-testid="primaryColumn"]', 'main'],
    xhs: ['.note-container', '#noteContainer', '.note-detail-mask', 'main'],
    wechat: ['#js_article', '#img-content'],
    douyin: ['[data-e2e="video-detail"]', '[data-e2e="feed-active-video"]', 'main', '[data-e2e="detail-video-info"]'],
    youtube: ['ytd-watch-flexy', 'ytd-search', 'main'],
    bilibili: ['.video-page-v3', '#app', 'main'],
    tiktok: ['[data-e2e="browse-video"]', '[data-e2e="browse-video-desc"]', 'main'],
    reddit: ['main', '.content', 'shreddit-post', '#siteTable'],
    zhihu: ['.AnswerCard', '.Post-Main', '.Question-mainColumn', 'main'],
    douban: ['#content', '.article'],
    github: ['main', 'article.markdown-body', '.markdown-body'],
    csdn: ['main', '#article_content', '#content_views'],
    cnblogs: ['#cnblogs_post_body', '#mainContent'],
    juejin: ['.article-content', 'main'],
    stackoverflow: ['#question', '#answers', 'main'],
    web: ['article', 'main', '[role="main"]'],
  };
  const body = text(document.body);
  const primary = (selectors[platform] || selectors.web).flatMap(selector => [...document.querySelectorAll(selector)]).find(node => text(node)) || document.body || document.documentElement;
  // Portal cards can use <article>; keep a small first card from hiding the result list.
  const root = (platform === 'web' || !selectors[platform]) && (isSearch || text(primary).length < body.length / 2) ? document.body || primary : primary;
  const content = text(root);
  const pageURL = location.href;
  const wantedID = requestedURL.match(/\/status\/(\d+)/)?.[1];
  const parseJSON = (value) => { try { return JSON.parse(value); } catch { return null; } };
  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((node) => parseJSON(node.textContent || '')).flatMap((value) => Array.isArray(value) ? value : value ? [value] : []).find((value) => value && typeof value === 'object' && (value.datePublished || value.uploadDate || value.headline || value.description || value.author));
  const contentID = requestedURL.match(/\/(?:video|note|explore|discovery\/item|search_result)\/([^/?#]+)/)?.[1];
  const findStateRecord = (value, id, depth = 0) => {
    if (!value || depth > 6 || typeof value !== 'object') return null;
    if (String(value.noteId || value.note_id || value.aweme_id || value.awemeId || value.video_id || value.id || '') === String(id || '') && (value.desc || value.description || value.title || value.text || value.user || value.author || value.authorInfo)) return value;
    if (Array.isArray(value)) { for (const item of value) { const found = findStateRecord(item, id, depth + 1); if (found) return found; } return null; }
    for (const item of Object.values(value)) { const found = findStateRecord(item, id, depth + 1); if (found) return found; }
    return null;
  };
  let loadedTarget, statePost, playerData;
  if (!isSearch && platform === 'bilibili') {
    const id = requestedURL.match(/\/video\/(BV[a-zA-Z0-9]{10}|av\d+)/)?.[1];
    const video = window.__INITIAL_STATE__?.videoData;
    if (id && video && (video.bvid === id || `av${video.aid}` === id)) { loadedTarget = video; playerData = window.__playinfo__?.data; }
  }
  if (!isSearch && platform === 'xhs') {
    const id = requestedURL.match(/\/(?:explore|discovery\/item|search_result)\/([^/?#]+)/)?.[1];
    const note = id && window.__INITIAL_STATE__?.note?.noteDetailMap?.[id]?.note;
    if (note && (note.noteId || note.id) === id) { loadedTarget = note; statePost = note; }
  }
  if (!isSearch && platform === 'douyin') {
    const state = window.__INITIAL_STATE__ || window.__NEXT_DATA__ || window.__NUXT__;
    statePost = findStateRecord(state, contentID);
    if (statePost) loadedTarget = statePost;
  }
  if (!isSearch && platform === 'tiktok') {
    try {
      const data = JSON.parse(document.querySelector('#__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent || '{}');
      const video = data.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
      if (video?.id && video.id === requestedURL.match(/\/(?:video|photo)\/(\d+)/)?.[1]) loadedTarget = video;
    } catch {}
  }
  const items = [];
  const tweetArticles = platform === 'x' ? root.querySelectorAll('article[data-testid="tweet"], article:has([data-engagement-action])') : [];
  const tweetURL = article => article.querySelector('time')?.closest('a')?.href || [...article.querySelectorAll('a[href*="/status/"]')].filter(link => link.closest('article') === article && !link.closest('[data-article-part], .x-article-body, [dir="auto"]')).map(link => link.href).find(href => /\/status\/\d+$/.test(href));
  let targetArticle;
  let longformContainer;
  let bodyRoot;
  let articleTitle = '';
  let bodyConfirmed = Boolean(content || [...root.querySelectorAll('img,video,audio')].some(visible));
  if (platform === 'x') {
    for (const article of tweetArticles) {
      const time = article.querySelector('time');
      const permalink = tweetURL(article);
      const id = permalink?.match(/\/status\/(\d+)/)?.[1];
      if (!id) continue;
      if (id === wantedID) targetArticle = article;
      const value = text(article.querySelector('[data-testid="tweetText"], [dir="auto"].text-lead'));
      items.push({ id, url: permalink, author: permalink.match(/x\.com\/([^/]+)/)?.[1] || text(article.querySelector('[data-testid="User-Name"]')), time: time?.dateTime || '', text: value,
        kind: id === wantedID ? 'target_post' : 'thread_or_reply', truncated: Boolean(article.querySelector('[data-testid="tweet-text-show-more-link"]')), metrics_text: text(article.querySelector('[role="group"]')) });
    }
    longformContainer = root.querySelector('[data-testid="twitterArticleReadView"]') || targetArticle?.querySelector('[data-article-part="body"]')?.parentElement;
    articleTitle = text(root.querySelector('[data-testid="twitter-article-title"]') || longformContainer?.querySelector('[data-article-part="title"]'));
    const longform = first(['[data-testid="twitterArticleRichTextView"]', '[data-testid="longformRichTextComponent"]', '[data-article-part="body"]'], longformContainer || root) || (longformContainer && (longformContainer.querySelector('.DraftEditor-root') || longformContainer));
    bodyRoot = longform;
    const articleSourceID = [...(longformContainer?.querySelectorAll('a[href*="/status/"]') || [])].map((link) => link.href.match(/\/status\/(\d+)/)?.[1]).find((id) => id === wantedID);
    if (longform && text(longform)) items.unshift({ id: `article:${pageURL}`, url: pageURL, kind: 'article', text: text(longform), title: articleTitle, source_status_id: articleSourceID || (targetArticle ? wantedID : undefined), author: text(root.querySelector('[data-testid="User-Name"]')) || items.find(item => item.id === wantedID)?.author });
    if (/\/i\/article\//.test(pageURL) && !longform && root.querySelector('article:not([data-testid="tweet"])')) items.unshift({ id: `article:${pageURL}`, url: pageURL, kind: 'article', text: text(root.querySelector('article:not([data-testid="tweet"])')) });
  } else {
    const bodySelectors = {
      xhs: ['#detail-desc', '.note-text', '.desc'], wechat: ['#js_content'],
      youtube: ['#description-inline-expander', 'ytd-text-inline-expander', '#description'],
      bilibili: ['#v_desc .basic-desc-info', '.basic-desc-info', '.desc-info-text', '.video-desc'],
      tiktok: ['[data-e2e="browse-video-desc"]', '[data-e2e="video-desc"]'],
      reddit: ['[slot="text-body"]', '[data-post-click-location="text-body"]', '.usertext-body'],
      zhihu: ['.RichContent-inner .RichText', '.Post-RichText', '.RichText'],
      douban: ['.topic-content', '#link-report', '.review-content', '.article'],
      douyin: ['[data-e2e="video-desc"]', '[data-e2e="detail-video-info"]', 'h1'],
      web: ['article', 'main', '[role="main"]'],
      github: ['article.markdown-body', '.markdown-body', '.react-code-lines', 'pre'],
      csdn: ['#article_content', '#content_views'],
      cnblogs: ['#cnblogs_post_body'],
      juejin: ['.article-content'],
      stackoverflow: ['.js-post-body', '.s-prose'],
    };
    const postContext = platform === 'reddit' && !isSearch ? root.querySelector('shreddit-post, .thing.link') || root : root;
    const article = (bodySelectors[platform] || bodySelectors.web).flatMap(selector => [...postContext.querySelectorAll(selector)]).find(node => text(node) || visible(node)) || (platform === 'reddit' ? first(['[slot="title"]', '.top-matter .title'], postContext) || postContext : root);
    bodyRoot = article;
    const expectedDetail = !isSearch && (platform === 'xhs' && /\/(explore|discovery\/item|search_result)\/[^/?]+/.test(requestedURL) || platform === 'douyin' && /\/(?:video|note)\/[^/?]+/.test(requestedURL) || platform === 'wechat' && /mp\.weixin\.qq\.com\/s(?:[/?]|$)/.test(pageURL) || platform === 'youtube' && /watch\?v=|youtu\.be\//.test(requestedURL) || platform === 'zhihu' && /\/answer\/|zhuanlan\.zhihu\.com\/p\//.test(requestedURL));
    if (expectedDetail) bodyConfirmed = article !== root || (platform === 'wechat' && article.id === 'js_content') || Boolean(statePost && (statePost.desc || statePost.description || statePost.text || statePost.title));
    if (!isSearch && platform === 'bilibili' && /\/video\//.test(requestedURL)) bodyConfirmed = Boolean(loadedTarget && root.querySelector('h1.video-title') && root.querySelector('video, #bilibili-player, .bpx-player-container'));
    if (!isSearch && platform === 'tiktok' && /\/(?:video|photo)\//.test(requestedURL)) bodyConfirmed = Boolean(loadedTarget && (document.querySelector('video') || loadedTarget.imagePost));
    if (platform === 'reddit' && !isSearch) {
      const id = requestedURL.match(/\/comments\/([^/]+)/)?.[1];
      bodyConfirmed = postContext.matches('shreddit-post, .thing.link') && (!id || [postContext.id.replace(/^thing_/, ''), postContext.getAttribute('data-fullname')].includes(`t3_${id}`) || postContext.getAttribute('permalink')?.includes(`/comments/${id}/`));
    }
    const value = platform === 'bilibili' && loadedTarget ? [text(root.querySelector('h1.video-title')), text(article)].filter(value => value && value !== '-').join('\n\n') : platform === 'tiktok' && loadedTarget ? loadedTarget.desc || text(article) : text(article);
    if (value) items.push({ id: pageURL, url: pageURL, kind: !bodyConfirmed ? 'page_shell' : ['youtube', 'douyin', 'bilibili', 'tiktok'].includes(platform) ? 'video_description' : 'page_body', text: value,
      author: document.querySelector('meta[name="author"]')?.content || text(first(['#js_name', '.author .username', '[slot="authorName"]', '#channel-name'])),
      time: root.querySelector('time')?.dateTime || document.querySelector('meta[property="article:published_time"]')?.content || '' });
    if (comments) {
      const commentSelectors = { xhs: '.comment-item', reddit: 'shreddit-comment', youtube: 'ytd-comment-thread-renderer', zhihu: '.CommentItem, [class*="CommentItem"]', douban: '.comment-item, .reply-item, .topic-reply', douyin: '[data-e2e="comment-item"]', weibo: '[class*="CommentItem"], .list_li', github: '.timeline-comment', stackoverflow: '.comment' };
      if (commentSelectors[platform]) for (const item of root.querySelectorAll(commentSelectors[platform])) {
        if (visible(item) && text(item)) items.push({ id: item.id || item.getAttribute('thingid') || `comment:${text(item)}`, kind: 'comment', text: text(item), url: pageURL });
      }
    }
  }
  const transcript = [...document.querySelectorAll('ytd-transcript-segment-renderer')].map((item) => ({ time: text(item.querySelector('.segment-timestamp')), text: text(item.querySelector('.segment-text')) })).filter((item) => item.text);
  const sourceRoot = platform === 'x' && wantedID ? (longformContainer || targetArticle) : root;
  let presentation;
  if (includePresentation && sourceRoot && (platform !== 'x' || longformContainer || targetArticle)) {
    const styled = sourceRoot.cloneNode(true);
    const properties = ('display position top right bottom left z-index box-sizing width height min-width max-width min-height max-height margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left border-top border-right border-bottom border-left border-radius overflow overflow-x overflow-y flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self justify-content gap row-gap column-gap grid-template-columns grid-column grid-row font-family font-size font-weight font-style line-height letter-spacing text-align text-decoration text-transform text-indent white-space word-break overflow-wrap color background-color background-image background-size background-position background-repeat opacity object-fit object-position vertical-align list-style-type list-style-position list-style-image border-collapse border-spacing table-layout transform').split(' ');
    const css = (style) => properties.map((key) => `${key}:${style.getPropertyValue(key)}`).join(';');
    const assets = new Map();
    const pseudoCSS = [];
    const originalNodes = [sourceRoot, ...sourceRoot.querySelectorAll('*')];
    const cloneNodes = [styled, ...styled.querySelectorAll('*')];
    for (let index = 0; index < originalNodes.length; index++) {
      const source = originalNodes[index], clone = cloneNodes[index];
      clone.setAttribute('style', css(getComputedStyle(source)));
      for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(source, pseudo);
        if (style.content && !['none', 'normal', '""'].includes(style.content)) {
          clone.setAttribute('data-luz-node', String(index));
          pseudoCSS.push(`[data-luz-node="${index}"]${pseudo}{content:${style.content};${css(style)}}`);
        }
      }
      for (const key of ['href', 'src', 'poster']) if (source.hasAttribute(key)) {
        const value = source[key]?.baseVal || source[key];
        if (typeof value === 'string' && /^https?:\/\//.test(value)) clone.setAttribute(key, value);
        else if (!(source.tagName === 'IMG' && /^data:image\//.test(value))) clone.removeAttribute(key);
      }
      clone.removeAttribute('srcset'); clone.removeAttribute('loading');
      if (source.tagName === 'IMG' && /^https?:\/\//.test(source.currentSrc || source.src)) {
        clone.setAttribute('src', source.currentSrc || source.src);
        assets.set(source.currentSrc || source.src, { kind: 'image', url: source.currentSrc || source.src });
      }
      for (const match of getComputedStyle(source).backgroundImage.matchAll(/url\(["']?(https?:\/\/[^"')]+)["']?\)/g)) assets.set(match[1], { kind: 'image', url: match[1] });
    }
    // The page's own Article response contains media URLs even while its DOM has image placeholders.
    for (const link of styled.querySelectorAll('a[href*="/article/"][href*="/media/"]')) {
      const id = link.href.match(/\/media\/(\d+)/)?.[1];
      const asset = articleMedia[id];
      if (!asset || !/^https:\/\/pbs\.twimg\.com\//.test(asset.url) || link.querySelector('img[src],video,source')) continue;
      const image = document.createElement('img'); image.src = asset.url; image.alt = asset.alt || 'Image';
      image.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block');
      link.style.position = 'relative'; link.appendChild(image);
      assets.set(asset.url, { kind: 'image', url: asset.url });
    }
    for (const item of styled.querySelectorAll('script, style, noscript, iframe, object, embed, form, input, textarea, select, button, meta, link, base, foreignObject, animate, set')) item.remove();
    if (longformContainer) for (const group of styled.querySelectorAll('[role="group"]')) {
      if (!group.closest('[data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"]')) group.remove();
    }
    for (const item of [styled, ...styled.querySelectorAll('*')]) {
      for (const attribute of [...item.attributes]) if (/^on/i.test(attribute.name) || /^(value|srcdoc|nonce|autofocus|contenteditable|autoplay)$/i.test(attribute.name) || (/^(href|src|poster|xlink:href)$/i.test(attribute.name) && !/^(https?:\/\/|data:image\/|#)/i.test(attribute.value))) item.removeAttribute(attribute.name);
      if (item.tagName === 'A') { item.setAttribute('target', '_blank'); item.setAttribute('rel', 'noopener noreferrer'); }
    }
    const fonts = [];
    const fontRules = (rules) => { for (const rule of rules) { if (rule.type === CSSRule.FONT_FACE_RULE) fonts.push(rule.cssText); else if (rule.cssRules) fontRules(rule.cssRules); } };
    for (const sheet of document.styleSheets) { try { fontRules(sheet.cssRules); } catch {} }
    for (const rule of fonts) for (const match of rule.matchAll(/url\(["']?(https?:\/\/[^"')]+)["']?\)/g)) assets.set(match[1], { kind: 'font', url: match[1] });
    let background = 'rgb(255, 255, 255)';
    for (let element = sourceRoot; element; element = element.parentElement) {
      const color = getComputedStyle(element).backgroundColor;
      if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') { background = color; break; }
    }
    const viewerLinks = [...sourceRoot.querySelectorAll('a[href*="/article/"][href*="/media/"]')];
    presentation = { kind: longformContainer ? 'x_article' : 'rendered_dom', html: styled.outerHTML, styles: pseudoCSS.join('\n'), fonts, assets: [...assets.values()], width: Math.round(sourceRoot.getBoundingClientRect().width), background, color: getComputedStyle(sourceRoot).color, lang: document.documentElement.lang,
      text_chars: text(bodyRoot || sourceRoot).length, media_pending: viewerLinks.filter((link) => !link.querySelector('img[src],video[src],source[src]') && !articleMedia[link.href.match(/\/media\/(\d+)/)?.[1]]).length,
      ready: Boolean(longformContainer && text(bodyRoot).length && items.some((item) => item.kind === 'article' && (!wantedID || item.source_status_id === wantedID)) && !bodyRoot.querySelector('[aria-busy="true"], [role="progressbar"]') && !root.querySelector('[data-testid="tweet-text-show-more-link"]')) };
  }
  const media = [...(sourceRoot?.querySelectorAll('img, video, audio, source') || [])].map((item) => ({ kind: item.tagName.toLowerCase(), url: item.currentSrc || item.src || item.getAttribute('data-src') || '', alt: item.alt || '', poster: item.poster || '', viewer_url: item.closest('a[href*="/article/"][href*="/media/"]')?.href || '', loaded: item.tagName === 'IMG' ? item.complete && item.naturalWidth > 0 : item.readyState > 1 })).filter((item) => /^https?:\/\//.test(item.url));
  const searchResultContext = (node) => {
    if (!isSearch) return '';
    if (node.closest('header,nav,footer,[class*="recommend" i],[class*="trending" i]')) return '';
    const own = text(node) || String(node.innerText || node.textContent || '').trim();
    let best = '';
    const card = node.closest('li,[role="listitem"],article,[class*="b_algo" i],[class*="box-row" i],[class*="vrwrap" i],[class*="c-container" i],[class*="search-item" i],[class*="search_result" i],[class*="repo-card" i],[data-testid*="result" i],[data-testid*="item" i]');
    // Some portals wrap the entire card in one anchor. Its own text is the
    // card evidence too; do not discard it just because the strings match.
    if (card) return text(card).slice(0, 800);
    let current = node.parentElement;
    for (let depth = 0; current && depth < 7; depth++, current = current.parentElement) {
      if (current.matches('main,body,html,header,nav,footer') || current.querySelectorAll('a[href]').length > 1) break;
      const value = text(current) || String(current.innerText || current.textContent || '').trim();
      if (value.length >= own.length && value.length <= 800 && value.length > best.length) best = value;
      if (value.length > 800 && best) break;
    }
    return best && best !== own ? best.slice(0, 800) : '';
  };
  const links = [...(sourceRoot?.querySelectorAll('a[href]') || [])].map((item) => ({ url: item.href, text: text(item), context: searchResultContext(item), ...(isSearch && item.closest('header,nav,footer,[class*="recommend" i],[class*="trending" i]') ? {search_chrome:true} : {}) }))
    .concat([...(sourceRoot?.querySelectorAll('[onclick],[data-href],[data-url],[data-link],[lay-href]') || [])].flatMap((node) => {
      // 结果行用点击事件或 data 属性跳转时，从属性中解析地址
      if (node.matches('a[href]') && /^https?:/.test(node.href)) return [];
      let raw = node.getAttribute('data-href') || node.getAttribute('data-url') || node.getAttribute('data-link') || node.getAttribute('lay-href') || '';
      if (!raw) {
        const match = (node.getAttribute('onclick') || '').match(/["']((?:https?:)?\/\/[^"'\s]+|\/[^"'\s]+|[\w.\/-]+\.(?:s?html?|jsp|aspx?|php|do)(?:\?[^"'\s]*)?)["']/);
        raw = match ? match[1] : '';
      }
      if (!raw || /^javascript:/i.test(raw)) return [];
      try { return [{ url: new URL(raw, location.href).href, text: text(node), context: searchResultContext(node) }]; } catch { return []; }
    }))
    .filter((item) => /^https?:\/\//.test(item.url));
  if (platform === 'x') for (const link of links.filter((item) => /\/article\/\d+\/media\/\d+/.test(item.url))) {
    media.push({ kind: 'media_viewer', url: link.url, loaded: false, alt: '', note: 'Media viewer link observed; binary media URL not present in rendered DOM.' });
    const asset = articleMedia[link.url.match(/\/media\/(\d+)/)?.[1]];
    if (asset) media.push({ kind: 'img', url: asset.url, viewer_url: link.url, alt: asset.alt || '', loaded: false, source: 'observed_article_response' });
  }
  const articleLinks = platform === 'x' && wantedID ? links.filter((item) => /https:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/article\/\d+/.test(item.url)).map((item) => item.url) : [];
  const puzzlePrompt = [...document.querySelectorAll('div, span, p')].some(node => visible(node) && !node.closest('article') && /^(?:拖动下方拼图完成验证|请拖动滑块完成验证|请拖动(?:左侧|下方)?滑块(?:使图片为正)?|拖动左侧滑块使图片为正|请完成下方验证|为保证您的正常访问[,，]请进行如下验证)[。！!]*$/.test((node.innerText || '').replace(/\s+/g, '')));
  const gateDialog = [...document.querySelectorAll('[role="dialog"], .login-container, .login-modal, [class*="loginModal"], [class*="LoginModal"]')].filter(visible).map(text).join('\n');
  // A visible player on a video platform means the content loaded; a login prompt beside it is not a gate.
  const playableVideo = ['douyin', 'bilibili', 'tiktok', 'youtube'].includes(platform) && [...document.querySelectorAll('video')].some((node) => node.getClientRects().length > 0);
  let gate = null;
  if (platform === 'xhs' && /请打开小红书App扫码查看/i.test(body)) gate = 'verification_required';
  else if ((/\/(?:404|notfound|error)(?:\.\w+)?\/?$/i.test(location.pathname) && content.length < 1500) || /^(?:404|410)(?:页面|\s*[-:|]?\s*(?:page|not found|error))|你访问的页面不见了|页面不存在|page not found/i.test(document.title)) gate = 'unavailable';
  else if (puzzlePrompt || [...document.querySelectorAll('iframe[src*="captcha"], iframe[src*="challenge"], #challenge-running, .geetest_panel')].some(visible)
    || /^(验证|访问验证|安全验证|安全检查|Just a moment|Human verification)/i.test(document.title) || /\/nocaptcha(?:[/?]|$)/i.test(location.pathname)
    || (content.length < 2000 && !root.closest('article') && !root.querySelector('article')
      && (/^Security Verification$/i.test(document.title.trim())
        || /完成验证|拖动滑块|请进行安全验证|正在进行安全验证|验证您不是自动程序|verify you are human|checking your browser/i.test(content)))) gate = 'verification_required';
  // Login pages are recognised by path only (or a #/login hash route); a gate dialog or login text counts only
  // while the body has not loaded (500+ characters) and no video is playing.
  else if (/(?:\/(?:i\/flow\/login|login|signin|passport)(?:\.\w+)?\/?|^\/passport\/.*)$/i.test(location.pathname) || /^#\/?(?:login|signin)\b/i.test(location.hash) || (platform === 'x' && location.pathname === '/i/jf/onboarding/web' && new URLSearchParams(location.search).get('mode') === 'login')) gate = 'login_required';
  else if (gateDialog && /登录|登入|sign in|log in/i.test(gateDialog) && !(bodyRoot !== root && text(bodyRoot).length > 500) && !playableVideo) gate = 'login_required';
  else if ([...document.querySelectorAll('input[type="password"]')].some(visible) && !document.querySelector('article') && content.length < 3000) gate = 'login_required';
  else if (content.length < 1800 && /请(?:先)?登录后|登录后(?:查看|使用|访问)|扫码(?:即可)?登录|sign in to continue|log in to continue/i.test(content) && !(bodyRoot !== root && text(bodyRoot).length > 500) && !playableVideo) gate = 'login_required';
  else if (content.length < 1500 && /rate limit exceeded|too many requests|操作频繁|访问过于频繁|请求过于频繁/i.test(content)) gate = 'rate_limited';
  else if (body.length < 2000 && /^405\s*[:：]\s*异常访问\s+[\s\S]*访问(?:已)?被阻止/.test(body) && !document.querySelector('article')) gate = 'access_denied';
  else if (content.length < 4000 && /access denied|403 forbidden|^403 ERROR|HTTP ERROR\s*403|request rejected|拒绝访问|请求遭到拒绝|禁止访问|you(?:'ve| have) been blocked|blocked your request|request blocked/i.test(document.title + '\n' + content)) gate = 'access_denied';
  else if (content.length < 1500 && /^(?:502 Bad Gateway|503 Service (?:Unavailable|Temporarily Unavailable)|504 Gateway (?:Timeout|Time-out))(?:\s|$)/i.test(document.title)) gate = 'transient_failure';
  else if (content.length < 1000 && /this post was deleted|this post is unavailable|帖子已删除|内容已删除|笔记不存在|内容不存在|该内容无法查看|account suspended|this account doesn.t exist|page not found/i.test(content)) gate = 'unavailable';
  const cooldownText = gate === 'rate_limited' ? content.split('\n').map(value => value.trim()).find(value => /rate limit exceeded|too many requests|操作频繁|访问过于频繁|请求过于频繁/i.test(value))?.slice(0, 400) || content.slice(0, 400) : undefined;
  const metric = (node) => {
    const label = node?.getAttribute('aria-label') || '';
    const raw = (/\d/.test(label) ? label : text(node) || label).trim();
    const match = raw.match(/(-?[\d,]+(?:\.\d+)?)\s*(万|亿|[kmb](?![a-z]))?/i);
    const units = { 万: 1e4, 亿: 1e8, k: 1e3, m: 1e6, b: 1e9 };
    return { value: match ? Number(match[1].replaceAll(',', '')) * (units[(match[2] || '').toLowerCase()] || 1) : null, raw, approximate: Boolean(match?.[2]) };
  };
  const account = (node, fallback = '') => {
    const names = { x: ['[data-testid="User-Name"] a span'], xhs: ['.author-wrapper .name', '.author .name', '.author .username', '.author-container .username', '.user-name'], zhihu: ['.AuthorInfo-name .UserLink-link', '.AuthorInfo-name', '.UserLink-link', 'a[href*="/people/"]:not(:has(img))'], douban: ['.note-author a', '.topic-doc h3 a', '.from a', '.user-name a', 'h4 a', '.pubdate a'], youtube: ['#channel-name a', '#author-text'], reddit: ['[slot="authorName"]', '[data-testid="comment_author_link"]', 'a.author', 'a[href*="/user/"]:not(:has(img))'], douyin: ['[data-e2e="detail-user-name"]', '[data-e2e="user-title"]', '.user-name', 'a[href*="/user/"]:not([href*="/user/self"]):not(:has(img))'], weibo: ['a[class*="head_name"]', 'a[class*="Head_name"]', '.name'] };
    const authorHandle = platform === 'x' && /^[a-z\d_]+$/i.test(fallback) ? fallback : '';
    const element = first(names[platform] || ['[rel="author"]'], node) || (authorHandle ? node?.closest('article')?.querySelector(`a[href="/${authorHandle}"]:not(:has(img))`) : null);
    const link = element?.closest('a') || element?.querySelector('a');
    const fallbackHandle = fallback.match(/@([a-z\d_]+)/i)?.[1] || (/^[a-z\d_]+$/i.test(fallback) ? fallback : '');
    const handle = platform === 'x' ? link?.href?.match(/(?:x|twitter)\.com\/([^/?#]+)/)?.[1] || fallbackHandle : (platform === 'youtube' ? link?.href?.match(/\/@([^/?#]+)/)?.[1] : '') || link?.href?.match(/\/(?:user\/profile|people|u|channel|user)\/([^/?#]+)/)?.[1] || '';
    const nameElement = platform === 'douyin' ? element?.querySelector('[data-click-from="title"] > span') || element : element;
    return { name: text(nameElement).split('\n')[0] || String(fallback).split('\n')[0] || null, handle: handle || null, profile_url: link?.href && /^https?:\/\//.test(link.href) ? link.href : platform === 'x' && handle ? `https://x.com/${handle}` : null };
  };
  const stateAccount = (value) => {
    const source = typeof value === 'string' ? { name: value } : (value || {});
    const id = source.id || source.userId || source.user_id || source.uid || source.sec_uid || source.unique_id || null;
    const handle = source.handle || source.unique_id || source.uniqueId || source.short_id || null;
    const profile = source.profile_url || source.profileUrl || source.url || (id && platform === 'xhs' ? `https://www.xiaohongshu.com/user/profile/${id}` : id && platform === 'douyin' ? `https://www.douyin.com/user/${id}` : handle && platform === 'douyin' ? `https://www.douyin.com/user/${handle}` : null);
    return { id: id || null, name: source.name || source.nickname || source.nick_name || source.display_name || null, handle: handle || null, profile_url: profile || null };
  };
  const timeRecord = (value) => {
    if (value && typeof value === 'object' && typeof value.iso === 'string') return value;
    const raw = value ?? null;
    if (raw === null || raw === '') return { raw, iso: null, timezone, precision: null, source: 'dom', parse_error: 'unrecognized' };
    const textValue = String(raw).trim();
    let date;
    if (/^\d{4}-\d{2}-\d{2}T/i.test(textValue)) date = new Date(textValue);
    else if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}(?::\d{1,2}){0,2})?$/.test(textValue)) date = new Date(textValue.replace(/\//g, '-').replace(' ', 'T') + (textValue.includes(':') ? ':00+08:00' : 'T00:00:00+08:00'));
    if (!date || !Number.isFinite(date.getTime())) return { raw, iso: null, timezone, precision: null, source: 'dom', parse_error: 'unrecognized' };
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).reduce((out, part) => (out[part.type] = part.value, out), {});
    const offset = timezone === 'Asia/Shanghai' ? '+08:00' : 'Z';
    return { raw, iso: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`, timezone, precision: textValue.includes(':') ? 'minute' : 'day', source: 'dom', parse_error: null };
  };
  const engagementSelectors = {
    x: { likes: ['[data-testid="like"]', '[data-testid="unlike"]'], comments: ['[data-testid="reply"]'], favorites: ['[data-testid="bookmark"]', '[data-testid="removeBookmark"]'], shares: ['[data-testid="retweet"]', '[data-testid="unretweet"]'], views: ['a[href*="/analytics"]'] },
    xhs: { likes: ['.interact-container .like-wrapper .count', '.interact-container .like-container .count', '.like-wrapper .count'], favorites: ['.collect-wrapper .count', '.collect-container .count'], comments: ['.chat-wrapper .count', '.comment-wrapper .count'] },
    zhihu: { likes: ['.VoteButton--up', 'button.VoteButton:not(.VoteButton--down)'], comments: ['button[aria-label*="评论"]', '.ContentItem-action'], favorites: ['button[aria-label*="收藏"]'] },
    douban: { likes: ['.like-num', '.react-like .count', '.react-like', '.action-react-like'], favorites: ['.fav-num'], comments: ['.comments-count', '#comments .pl', '.topic-reply-count'] },
    youtube: { likes: ['ytd-segmented-like-dislike-button-renderer button[aria-label]', 'like-button-view-model button'], comments: ['ytd-comments-header-renderer #count'], views: ['#info-text'] },
    reddit: { likes: ['[score]', '.thing.link .score.unvoted'], comments: ['[comment-count]', '.thing.link .comments'] },
    douyin: { likes: ['[data-e2e="video-player-digg"]'], comments: ['[data-e2e="video-player-comment"]', '[data-e2e="feed-comment-icon"]'], favorites: ['[data-e2e="video-player-collect"]'], shares: ['[data-e2e="video-player-share"]'] },
    weibo: { likes: ['button[title*="赞"]', '[class*="woo-like-count"]'], comments: ['[aria-label*="评论"]'], shares: ['[aria-label*="转发"]'] },
  };
  const postRoot = platform === 'x' ? longformContainer?.matches('[data-testid="twitterArticleReadView"]') ? longformContainer : targetArticle || longformContainer : root;
  const bodyItem = items.find((item) => item.kind === 'article' || item.id === wantedID || item.kind === 'page_body' || item.kind === 'video_description') || (bodyConfirmed && ['xhs', 'youtube', 'douyin'].includes(platform) ? { text: '' } : null);
  let post = null;
  const extractedComments = [];
  if (!isSearch && postRoot && bodyConfirmed && bodyItem && !gate) {
    const mediaRoot = platform === 'youtube' ? postRoot.querySelector('#player') || bodyRoot : platform === 'reddit' ? postRoot.querySelector('shreddit-post, .thing.link') || bodyRoot : ['douyin', 'zhihu', 'douban', 'wechat', 'csdn', 'github', 'cnblogs', 'juejin', 'stackoverflow'].includes(platform) ? bodyRoot : postRoot;
    let imageSources;
    if (platform === 'bilibili' && loadedTarget) imageSources = [{ url: loadedTarget.pic, alt: loadedTarget.title, source: 'observed_video_cover' }];
    if (platform === 'xhs' && loadedTarget?.imageList?.length) imageSources = loadedTarget.imageList.map(image => ({url:image.urlDefault || image.urlPre,alt:loadedTarget.title,source:'observed_target_page_data'}));
    if (platform === 'tiktok' && loadedTarget) imageSources = loadedTarget.imagePost?.images?.map(image => ({url:image.imageURL?.urlList?.[0] || '',alt:loadedTarget.desc})) || [{url:loadedTarget.video?.cover || loadedTarget.video?.originCover || '',alt:loadedTarget.desc,source:'observed_video_cover'}];
    const images = (imageSources || (platform === 'youtube' ? [{ url: document.querySelector('meta[property="og:image"]')?.content || '', alt: document.title, source: 'observed_video_cover' }] : [...mediaRoot.querySelectorAll('img')].filter((node) => !node.closest('[data-testid*="UserAvatar"], [slot="credit-bar"], .x-avatar, .avatar, .author, .comment-item, .comments-list, .topic-reply, .reply-item')).map((node) => ({ url: node.currentSrc || node.src || node.dataset.src || '', alt: node.alt || '' })))).filter((item) => /^https?:\/\//.test(item.url || '') && !(platform === 'xhs' && /^https?:\/\/sns-avatar[^/]*\.xhscdn\.com\/avatar\//.test(item.url)) && !(platform === 'douban' && /^https?:\/\/[^/]*doubanio\.com\/icon\/up/.test(item.url))).map(item => ({...item,url:/^http:\/\/[^/]+\.xhscdn\.com\//.test(item.url) ? item.url.replace(/^http:/,'https:') : item.url}));
    for (const item of Object.values(articleMedia)) if (!images.some((image) => image.url === item.url)) images.push({ url: item.url, alt: item.alt || '', source: 'observed_article_response' });
    if (platform === 'x') {
      const identity = url => url.match(/^https?:\/\/pbs\.twimg\.com\/media\/([a-z\d_-]+)(?:[.?]|$)/i)?.[1] || url;
      const unique = new Map();
      for (const image of images) if (!unique.has(identity(image.url))) unique.set(identity(image.url), image);
      images.splice(0, images.length, ...unique.values());
      const order = new Map();
      for (const node of (sourceRoot || postRoot).querySelectorAll('img, a[href*="/article/"][href*="/media/"]')) {
        const url = node.tagName === 'IMG' ? node.currentSrc || node.src : articleMedia[node.href.match(/\/media\/(\d+)/)?.[1]]?.url;
        if (url && !order.has(identity(url))) order.set(identity(url), order.size);
      }
      images.sort((left, right) => (order.get(identity(left.url)) ?? Number.MAX_SAFE_INTEGER) - (order.get(identity(right.url)) ?? Number.MAX_SAFE_INTEGER));
    }
    const videos = [...(platform === 'douyin' ? postRoot : mediaRoot).querySelectorAll('video')].map((node) => ({ url: node.currentSrc || node.src || node.querySelector('source')?.src || '', poster: node.poster || '', direct: /^https?:\/\//.test(node.currentSrc || node.src || node.querySelector('source')?.src || '') })).filter(item => /^(https?:\/\/|blob:)/.test(item.url));
    const audios = [...mediaRoot.querySelectorAll('audio, audio source')].map((node) => ({ url: node.currentSrc || node.src || node.getAttribute('src') || '', mime: node.type || node.getAttribute('type') || '' })).filter(item => /^https?:\/\//.test(item.url));
    let targetVideo;
    if (platform === 'bilibili' && playerData?.dash && !playerData.is_drm) {
      const dash = playerData.dash;
      const video = (dash.video || []).filter(item => item.codecid === 7 && item.height <= 720).sort((a,b) => b.height - a.height)[0];
      const audio = (dash.audio || []).find(item => /mp4a/.test(item.codecs || ''));
      // The primary address can be a peer CDN; use an official fallback already supplied by this player.
      const streamURL = item => [item?.baseUrl, item?.base_url, ...(item?.backupUrl || item?.backup_url || [])].find(url => /^https:\/\/[^/]+\.bilivideo\.com\//.test(url || ''));
      const url = streamURL(video);
      const audioURL = streamURL(audio);
      if (/^https:\/\/[^/]+\.bilivideo\.com\//.test(url || '') && /^https:\/\/[^/]+\.bilivideo\.com\//.test(audioURL || '')) targetVideo = {url,audio_url:audioURL,mime:'video/mp4',height:video.height,source:'observed_target_player_streams'};
    }
    if (platform === 'xhs' && loadedTarget?.video?.media?.video?.drmType === 0) {
      const stream = loadedTarget.video.media.stream;
      const video = [...(stream?.h264 || []), ...(stream?.EF4 || [])].filter(item => item.format === 'mp4').sort((a,b) => b.height - a.height)[0];
      const url = video?.masterUrl;
      if (/^https?:\/\/[^/]+\.xhscdn\.com\//.test(url || '')) targetVideo = {url:url.replace(/^http:/,'https:'),height:video.height,source:'observed_target_player_streams'};
    }
    if (platform === 'tiktok' && loadedTarget?.video) {
      const url = loadedTarget.video.PlayAddrStruct?.UrlList?.[0] || loadedTarget.video.playAddr;
      if (/^https:\/\/[^/]+\.(?:tiktok\.com|tiktokcdn\.com)\//.test(url || '')) targetVideo = {url,height:loadedTarget.video.height,source:'observed_target_player_streams'};
    }
    if (targetVideo) videos.splice(0, videos.length, {...targetVideo,direct:true});
    for (const video of videos) if (/^https?:\/\//.test(video.poster) && !images.some(image => image.url === video.poster)) images.push({url:video.poster,alt:'',source:'observed_video_cover'});
    for (const item of observedVideos) if (!videos.some((video) => video.url === item.url)) videos.push({ ...item, direct: true });
    const engagement = Object.fromEntries(['likes', 'comments', 'favorites', 'shares', 'views'].map((key) => {
      const action = {likes:'like',comments:'reply',favorites:'bookmark',shares:'retweet'}[key];
      const element = first(engagementSelectors[platform]?.[key] || [], postRoot) || (platform === 'x' && (action ? postRoot.querySelector(`[data-engagement-action="${action}"]`) : [...postRoot.querySelectorAll('a[href*="/status/"]')].find(link => !link.closest('[data-article-part]') && /浏览量|\bviews\b/i.test(text(link))))) || null;
      if (platform === 'zhihu' && key === 'comments') {
        const count = text(postRoot.querySelector('.Comments-container')).match(/[\d,.万亿]+\s*条评论/)?.[0];
        if (count) return [key, metric({ getAttribute: () => count })];
      }
      if (key === 'likes' && element?.hasAttribute('score')) return [key, metric({ getAttribute: () => element.getAttribute('score') })];
      if (key === 'comments' && element?.hasAttribute('comment-count')) return [key, metric({ getAttribute: () => element.getAttribute('comment-count') })];
      return [key, metric(element)];
    }));
    const domAccount = account(postRoot, bodyItem.author || '');
    const stateAuthor = stateAccount(statePost?.user || statePost?.author || statePost?.authorInfo || statePost?.userInfo || statePost?.creator);
    const jsonAuthor = stateAccount(jsonLd?.author);
    const selectedAccount = stateAuthor.name || stateAuthor.id || stateAuthor.profile_url ? { ...domAccount, ...stateAuthor, profile_url: stateAuthor.profile_url || domAccount.profile_url } : jsonAuthor.name || jsonAuthor.id ? { ...domAccount, ...jsonAuthor, profile_url: jsonAuthor.profile_url || domAccount.profile_url } : domAccount;
    const stateTime = statePost?.time || statePost?.publish_time || statePost?.publishTime || statePost?.create_time || statePost?.createTime || statePost?.published_at || statePost?.datePublished;
    const domTime = postRoot.querySelector('time')?.dateTime || document.querySelector('meta[property="article:published_time"]')?.content || '';
    const rawPublished = stateTime || jsonLd?.datePublished || jsonLd?.uploadDate || domTime || '';
    const published = timeRecord(rawPublished);
    const publishedSource = stateTime ? 'page_state' : (jsonLd?.datePublished || jsonLd?.uploadDate) ? 'json_ld' : 'dom';
    const stateTitle = statePost?.title || statePost?.name || jsonLd?.headline || '';
    const stateText = statePost?.desc || statePost?.description || statePost?.text || statePost?.content || jsonLd?.articleBody || jsonLd?.description || '';
    const postID = statePost?.noteId || statePost?.note_id || statePost?.aweme_id || statePost?.awemeId || statePost?.video_id || statePost?.id || wantedID || pageURL.match(/\/(?:explore|search_result|answer|video|topic|note)\/([^/?#]+)/)?.[1] || pageURL;
    post = { id: postID, url: pageURL, title: stateTitle || articleTitle || document.title, text: stateText || bodyItem.text, account: selectedAccount, engagement, images, videos, audios, published, field_sources: { id: statePost ? 'page_state' : 'dom', title: stateTitle ? (statePost ? 'page_state' : 'json_ld') : 'dom', text: stateText ? (statePost ? 'page_state' : 'json_ld') : 'dom', account: stateAuthor.name || stateAuthor.id ? 'page_state' : jsonAuthor.name || jsonAuthor.id ? 'json_ld' : 'dom', published: publishedSource, engagement: 'dom' }, access_mode: access_mode === 'authorized_browser' ? 'authorized_browser' : 'public', content_present: Boolean((stateText || bodyItem.text)?.trim() || images.length || videos.length || audios.length), scope: videos.length || audios.length ? 'visible_post_and_media_metadata' : 'visible_post' };
    if (platform === 'bilibili' && loadedTarget) post.account = {name:loadedTarget.owner?.name || post.account.name,handle:String(loadedTarget.owner?.mid || '') || null,profile_url:loadedTarget.owner?.mid ? `https://space.bilibili.com/${loadedTarget.owner.mid}` : null};
    if (platform === 'tiktok' && loadedTarget) post.account = {name:loadedTarget.author?.nickname || null,handle:loadedTarget.author?.uniqueId || null,profile_url:loadedTarget.author?.uniqueId ? `https://www.tiktok.com/@${loadedTarget.author.uniqueId}` : null};
    const counts = platform === 'bilibili' ? loadedTarget?.stat : platform === 'tiktok' ? loadedTarget?.stats : null;
    if (counts) for (const [key, field] of Object.entries(platform === 'bilibili' ? {likes:'like',comments:'reply',favorites:'favorite',shares:'share',views:'view'} : {likes:'diggCount',comments:'commentCount',favorites:'collectCount',shares:'shareCount',views:'playCount'})) {
      if (counts[field] !== undefined && /^\d+$/.test(String(counts[field]))) post.engagement[key] = {...metric({getAttribute:()=>String(counts[field])}),source:'observed_target_page_data'};
    }
  }
  if (comments && platform === 'x') for (const node of tweetArticles) {
    const permalink = tweetURL(node);
    const id = permalink?.match(/\/status\/(\d+)/)?.[1];
    if (!id || id === wantedID) continue;
    const value = text(node.querySelector('[data-testid="tweetText"], [dir="auto"].text-lead'));
    if (value) extractedComments.push({ id, url: permalink, text: value, account: account(node, permalink.match(/(?:x|twitter)\.com\/([^/]+)/)?.[1] || ''), likes: metric(first(['[data-testid="like"]', '[data-testid="unlike"]'], node)), time: node.querySelector('time')?.dateTime || null, scope: 'loaded_thread_item' });
  }
  if (comments && platform !== 'x') {
    const selector = { xhs: '.comment-item', zhihu: '.CommentItem, [class*="CommentItem"], .Comments-container .CommentContent', douban: '.comment-item, .reply-item, .topic-reply', reddit: 'shreddit-comment, .thing.comment', youtube: 'ytd-comment-thread-renderer', douyin: '[data-e2e="comment-item"]', weibo: '[class*="CommentItem"], .list_li', github: '.timeline-comment', stackoverflow: '.comment' }[platform];
    const contentSelectors = { xhs: ['.content .note-text', '.note-text', '.content'], zhihu: ['.CommentRichText', '.CommentContent', '.RichText', '[class*="CommentContent"]'], douban: ['.reply-content', '.comment-text', '.content'], reddit: ['[slot="comment"]', '.usertext-body'], youtube: ['#content-text'], douyin: ['[data-e2e="comment-text"]', '.comment-item-content', '[class*="comment-content"]'], github: ['.comment-body'], stackoverflow: ['.comment-copy'] };
    const commentRoot = ['zhihu', 'youtube', 'reddit'].includes(platform) ? document : root;
    if (selector) for (const node of commentRoot.querySelectorAll(selector)) {
      if (!visible(node)) continue;
      if (platform === 'zhihu' && node.closest('[class*="CommentItem"]') && node.closest('[class*="CommentItem"]') !== node) continue;
      let container = node;
      if (platform === 'zhihu' && node.classList.contains('CommentContent')) for (let depth = 0; depth < 4 && container.parentElement && !container.querySelector('a[href*="/people/"]'); depth++) container = container.parentElement;
      const douyinBody = platform === 'douyin' ? container.querySelector('.comment-item-info-wrap')?.nextElementSibling : null;
      const value = text(first(contentSelectors[platform] || ['.content'], container) || douyinBody || node);
      if (value) extractedComments.push({ id: container.id || container.getAttribute('thingid') || (platform === 'douyin' ? container.querySelector('[id^="tooltip_"]')?.id.replace(/^tooltip_/, '') : null) || `comment:${value}`, url: pageURL, text: value, account: account(container), likes: metric(first(['.like-wrapper .count', '.like .count', '#vote-count-middle', '[aria-label*="赞"]', '.comment-item-stats-container p'], container)), time: container.querySelector('time')?.dateTime || text(first(['.date', '.time'], container) || douyinBody?.nextElementSibling) || null, scope: 'loaded_visible_comment' });
    }
  }
  for (const comment of extractedComments) {
    const raw = comment.time || null;
    comment.published = timeRecord(raw);
    comment.field_sources = { text: 'dom', account: 'dom', published: 'dom', likes: 'dom' };
  }
  if (post) {
    const displayed = post.engagement?.comments?.value ?? null;
    post.comments_coverage = { loaded: extractedComments.length, displayed_total: displayed, all_comments_verified: false, batches: extractedComments.length ? 1 : 0, stop_reason: null };
  }
  const searchNeedsItems = platform === 'x' && (isSearch || /\/\/(?:www\.)?(?:x|twitter)\.com\/search(?:[/?#]|$)/.test(requestedURL));
  const targetPresent = !gate && bodyConfirmed && (!searchNeedsItems || items.length > 0) && (!wantedID || items.some((item) => item.id === wantedID || item.source_status_id === wantedID));
  if (readinessOnly) return { target_present: targetPresent, text: content.trim().slice(0, 1), gate, post };
  const staticWeb = (platform === 'web' || !selectors[platform]) && !comments && document.readyState === 'complete'
    && !document.querySelector('script:not([type="application/ld+json"]):not([type="application/json"]), iframe, frame, object, embed, video, audio, [loading="lazy"], meta[http-equiv="refresh" i]')
    && ![...document.querySelectorAll('*')].some(node => node.localName.includes('-') || node.getAttributeNames().some(name => /^on/i.test(name)));
  const clone = root.cloneNode(true);
  for (const item of clone.querySelectorAll('script, style, noscript, iframe, object, embed, form, input, textarea, select, button, meta, link, base')) item.remove();
  for (const item of [clone, ...clone.querySelectorAll('*')]) for (const attribute of [...item.attributes]) {
    if (/^on/i.test(attribute.name) || /^(value|srcdoc|nonce)$/i.test(attribute.name) || /^(?:javascript|data):/i.test(attribute.value)) item.removeAttribute(attribute.name);
  }
  const scrollElement = document.scrollingElement || document.documentElement;
  const bodyTitle = platform === 'wechat' ? text(document.querySelector('#activity-name')) : platform === 'xhs' && bodyConfirmed && !isSearch ? text(root.querySelector('#detail-title, .title, h1')) : platform === 'zhihu' && !isSearch ? text(document.querySelector('.QuestionHeader-title,.Post-Title')) : platform === 'douyin' && !isSearch ? text(bodyRoot).split('\n')[0] : '';
  const commentContainerSelectors = { xhs: ['.comments-container', '.comments-list', '[class*="comment-list" i]', '[class*="comments-container" i]'], zhihu: ['.CommentListV2', '.CommentsV2-withPagination', '.Comments-container'], douyin: ['[data-e2e="comment-list"]', '[class*="comment-list" i]'] };
  const commentContainer = comments ? first(commentContainerSelectors[platform] || []) : null;
  const comments_container = comments ? { present: Boolean(commentContainer), selector: commentContainer ? commentContainer.getAttribute('data-e2e') || commentContainer.className || commentContainer.tagName : null, visible: Boolean(commentContainer && visible(commentContainer)), loaded_text_length: commentContainer ? text(commentContainer).length : 0 } : null;
  if (post) post.title = articleTitle || bodyTitle || document.title;
  // GitHub may keep a visible progress indicator in its application shell
  // after the repository README markdown is already fully rendered. Expose a
  // stable marker so capture() can finish on the README DOM instead of
  // waiting forever for the shell's scroll position/loading flag.
  const githubRepositoryReady = !isSearch && platform === 'github'
    && /^\/[^/?#]+\/[^/?#]+\/?$/.test(new URL(pageURL).pathname)
    && bodyRoot && bodyRoot !== root && text(bodyRoot).length >= 200;
  return { url: pageURL, title: articleTitle || bodyTitle || document.title, platform, text: content, body_text_length: body.length, html: clone.outerHTML, presentation,
    items, media, links, article_links: articleLinks, transcript, gate, gate_text: cooldownText, post, comments: extractedComments, comments_container, comments_coverage: post?.comments_coverage || { loaded: extractedComments.length, displayed_total: post?.engagement?.comments?.value ?? null, all_comments_verified: false, batches: extractedComments.length ? 1 : 0, stop_reason: null }, access_mode: access_mode === 'authorized_browser' ? 'authorized_browser' : 'public',
    target_present: targetPresent, static_web: staticWeb,
    github_repository_ready: githubRepositoryReady,
    login_notice: /登录|sign in|log in/i.test(gateDialog),
    loading: [...root.querySelectorAll('[aria-busy="true"], [role="progressbar"]')].some(visible),
    visible_expand_controls: [...root.querySelectorAll('[data-testid="tweet-text-show-more-link"], .RichContent-expandButton, .unfold, [class*="expand"]')].filter(visible).length,
    scroll: { top: scrollElement.scrollTop, height: scrollElement.scrollHeight, viewport: scrollElement.clientHeight } };
}

export function scrollPage({ move = true, comments = false, platform } = {}) {
  const commentSelectors = { xhs: '.comments-container, .comments-list, [class*="comment-list" i], [class*="comments-container" i]', zhihu: '.CommentListV2, .CommentsV2-withPagination, .Comments-container', douyin: '[data-e2e="comment-list"], [class*="comment-list" i]' };
  const commentRoot = comments && commentSelectors[platform] ? document.querySelector(commentSelectors[platform]) : null;
  const root = commentRoot || document.querySelector('[data-testid="primaryColumn"]') || document.querySelector('.note-container, #js_article, main, article, [role="main"]') || document.body || document.documentElement;
  if (!root || !document.scrollingElement) return {before:0,top:0,after:0,height:0,viewport:innerHeight,at_bottom:false,element:null};
  const ancestors = [];
  for (let item = root; item; item = item.parentElement) ancestors.push(item);
  const canScroll = (item) => Boolean(item && item.clientHeight > 100 && item.scrollHeight > item.clientHeight + 3 && (item === document.scrollingElement || /auto|scroll|overlay/.test(getComputedStyle(item).overflowY)));
  const element = ancestors.find(canScroll) || (canScroll(document.scrollingElement) ? document.scrollingElement : null) || [...root.querySelectorAll('*')].filter(canScroll).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0] || document.scrollingElement;
  const before = element.scrollTop;
  if (move) element.scrollBy(0, Math.max(200, Math.round(element.clientHeight * 0.8)));
  return { before, top: element.scrollTop, after: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight, at_bottom: element.scrollTop + element.clientHeight >= element.scrollHeight - 3, element: element.getAttribute('data-testid') || element.id || element.tagName };
}

export function expandPage({ platform, comments = false }) {
  const selectors = {
    x: ['[data-testid="tweet-text-show-more-link"]'],
    xhs: ['.note-content .expand', '.note-content .show-more'],
    youtube: ['ytd-text-inline-expander #expand', 'tp-yt-paper-button#expand', 'ytd-video-description-transcript-section-renderer button'],
    zhihu: ['.RichContent-expandButton'],
    douban: ['.unfold'],
  };
  for (const dialog of document.querySelectorAll('[role="dialog"], .login-container, .login-modal, [class*="loginModal"], [class*="LoginModal"]')) {
    if (!dialog.getClientRects().length || !/登录|sign in|log in/i.test(dialog.innerText || '')) continue;
    const close = [...dialog.querySelectorAll('button, [role="button"], [aria-label]')].find((node) => node.getClientRects().length && /^(关闭|稍后|稍后再说|暂不登录|暂不|以后再说|游客访问|跳过|取消|我知道了|继续浏览|先逛逛|Close|Not now|Skip|Maybe later|×|✕)$/i.test((node.getAttribute('aria-label') || node.innerText || '').trim()));
    if (close) { close.click(); return ['dismiss_optional_login']; }
  }
  for (const selector of selectors[platform] || []) for (const item of document.querySelectorAll(selector)) {
    if (item.getClientRects().length && !item.disabled && item.dataset.luzExpanded !== 'yes') {
      item.dataset.luzExpanded = 'yes'; item.click(); return [selector];
    }
  }
  if (comments && platform === 'reddit') for (const item of document.querySelectorAll('shreddit-comment-tree button')) {
    if (/^(view more comments|load more comments|more replies|更多回复)$/i.test(item.innerText.trim()) && item.getClientRects().length) { item.click(); return ['more_comments']; }
  }
  if (comments && ['xhs', 'zhihu', 'douyin'].includes(platform)) {
    const scope = platform === 'zhihu' ? document.querySelector('.AnswerCard') || document : document;
    const openList = (platform === 'douyin' && [...scope.querySelectorAll('[data-e2e="comment-list"], [class*="comment-list" i]')].some(node => node.getClientRects().length)) || (platform === 'xhs' && [...scope.querySelectorAll('.comments-container, .comments-list, [class*="comment-list" i]')].some(node => node.getClientRects().length));
    const selectors = platform === 'zhihu' ? 'button.ContentItem-action' : platform === 'xhs' ? '.interact-container [class*="comment" i], [aria-label*="评论"], [class*="comment" i][role="button"]' : '[data-e2e="video-player-comment"], [data-e2e="feed-comment-icon"]';
    const item = !openList && [...scope.querySelectorAll(selectors)].find((node) => node.getClientRects().length && node.dataset.luzComments !== 'yes' && (platform !== 'zhihu' || /评论/.test(node.innerText || node.getAttribute('aria-label') || '')));
    if (item) { item.dataset.luzComments = 'yes'; item.click(); return ['open_comments']; }
  }
  return [];
}

export function domOperation(step) {
  let root = document, doc = document, win = window, mutated = false;
  const storeKey=Symbol.for('luzcrawl.elementRefs.v1');
  const cleaned=new Set();
  const storeFor=owner=>{
    let store=owner.defaultView[storeKey];
    if(!store || store.document!==owner) {
      store={document:owner,epoch:[...crypto.getRandomValues(new Uint8Array(6))].map(n=>n.toString(16).padStart(2,'0')).join(''),next:1,nodes:new Map(),ids:new WeakMap()};
      owner.defaultView[storeKey]=store;
    }
    if(!cleaned.has(store)){for(const [id,node] of store.nodes)if(!node.isConnected)store.nodes.delete(id);cleaned.add(store);}
    return store;
  };
  const refFor=node=>{
    const store=storeFor(node.ownerDocument);
    let ref=store.ids.get(node);
    if(!ref || !store.nodes.has(ref)){ref=`@e${store.epoch}-${store.next++}`;store.ids.set(node,ref);store.nodes.set(ref,node);}
    return ref;
  };
  const visible = node => Boolean(node?.getClientRects().length && (node.ownerDocument?.defaultView || window).getComputedStyle?.(node)?.visibility !== 'hidden' && (typeof getComputedStyle !== 'function' || (node.ownerDocument?.defaultView?.getComputedStyle || getComputedStyle)(node).display !== 'none'));
  const label = node => node.getAttribute('aria-label') || (node.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => (node.getRootNode?.() || doc).getElementById?.(id)?.textContent || '').join(' ').trim() || [...(node.labels || [])].map(item => item.innerText).join(' ') || node.innerText || node.placeholder || node.title || '';
  const role = node => node.getAttribute('role') || ({ BUTTON: 'button', A: 'link', TEXTAREA: 'textbox', SELECT: 'combobox', FORM: 'form', ARTICLE: 'article', DIALOG: 'dialog' }[node.tagName]) || (/^H[1-6]$/.test(node.tagName) ? 'heading' : node.tagName === 'INPUT' ? /checkbox|radio/.test(node.type) ? node.type : /button|submit/.test(node.type) ? 'button' : 'textbox' : '');
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const selectorFor = node => {
    const candidates = [node.id && '#' + CSS.escape(node.id), ...['data-testid', 'name', 'aria-label'].map(key => node.getAttribute(key) && `${node.tagName.toLowerCase()}[${key}=${JSON.stringify(node.getAttribute(key))}]`)];
    const parts = [];
    for (let item = node; item && parts.length < 5; item = item.parentElement) {
      parts.unshift(item.id ? '#' + CSS.escape(item.id) : `${item.tagName.toLowerCase()}:nth-of-type(${[...(item.parentElement?.children || [item])].filter(peer => peer.tagName === item.tagName).indexOf(item) + 1})`);
      if (item.id) break;
    }
    candidates.push(parts.join(' > '));
    return candidates.find(candidate => candidate && (node.getRootNode?.() || root).querySelectorAll(candidate).length === 1) || null;
  };
  const describe = node => {
    const rect = node.getBoundingClientRect();
    return { ref:refFor(node), tag: node.tagName, role: role(node), label: label(node).trim().slice(0, 300), type: node.type || undefined, selector: selectorFor(node), ...(step.scope?.length ? {scope:step.scope} : {}), disabled: Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true'), requires_user: node.type === 'password' || node.autocomplete === 'one-time-code', rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, document_x: rect.x + win.scrollX, document_y: rect.y + win.scrollY }, in_view: rect.bottom > 0 && rect.right > 0 && rect.top < win.innerHeight && rect.left < win.innerWidth };
  };
  const resolve = (target, unique = true) => {
    let nodes;
    if(target.ref) {
      const node=storeFor(doc).nodes.get(target.ref);
      if(!node || !node.isConnected || node.ownerDocument!==doc || !(root===doc || root.contains(node))) fail('stale_ref','Element reference is no longer in this document/scope; read or locate again.');
      nodes=[node];
    } else {
    try {
      nodes = target.selector ? [...root.querySelectorAll(target.selector)] : [...root.querySelectorAll('button,a[href],input,textarea,select,form,h1,h2,h3,h4,h5,h6,article,dialog,[role]')].filter(node => (!target.target?.role || role(node) === target.target.role) && (!target.target?.name || (target.target.exact === false ? label(node).includes(target.target.name) : label(node).trim() === target.target.name)));
    } catch { fail('invalid_selector', 'Invalid CSS selector.'); }
    }
    nodes = nodes.filter(node=>visible(node) || ['upload_prepare','node_handle','files_read'].includes(step.action) && node.tagName==='INPUT' && node.type==='file');
    if (unique && nodes.length !== 1) fail(nodes.length ? 'selector_ambiguous' : 'target_not_found', 'Action selector must match exactly one visible element.');
    return unique ? nodes[0] : nodes;
  };
  const writable = node => {
    if (node.type === 'password' || node.autocomplete === 'one-time-code' || node.closest('form')?.querySelector('input[type="password"],input[autocomplete="one-time-code"]')) fail('login_required', 'Password and verification forms require manual login.');
    if (!node.isConnected || node.disabled || node.matches?.(':disabled') || node.readOnly || node.closest('[inert]') || root.host?.closest('[inert]') || node.getAttribute('aria-disabled') === 'true') fail('target_disabled', 'Action target is detached, inert, disabled or read-only.');
    return node;
  };
  const fieldPlan = (field, root) => {
    const node = writable(resolve(field));
    if (root && !root.contains(node)) fail('invalid_form', 'A field is outside the declared form container.');
    if (field.checked !== undefined && !['checkbox', 'radio'].includes(node.type)) fail('invalid_form', 'Checked requires a checkbox or radio input.');
    if (field.value !== undefined && !['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) && !node.isContentEditable) fail('invalid_form', 'The field does not support text or selection.');
    if (node.tagName === 'SELECT' && ![...node.options].some(option => option.value === field.value && !option.disabled)) fail('invalid_form', 'The requested select option is unavailable.');
    return { node, field };
  };
  const fill = ({ node, field }) => {
    writable(node);
    const owner = node.ownerDocument.defaultView;
    mutated = true;
    if (field.checked !== undefined) Object.getOwnPropertyDescriptor(owner.HTMLInputElement.prototype, 'checked').set.call(node, field.checked);
    else if (node.isContentEditable) node.textContent = field.value;
    else Object.getOwnPropertyDescriptor(({ INPUT: owner.HTMLInputElement, TEXTAREA: owner.HTMLTextAreaElement, SELECT: owner.HTMLSelectElement })[node.tagName].prototype, 'value').set.call(node, field.value);
    node.dispatchEvent(new owner.Event('input', { bubbles: true, composed:true })); node.dispatchEvent(new owner.Event('change', { bubbles: true, composed:true }));
    return { target: describe(node), filled: true };
  };
  const body = (document.body?.innerText || '').slice(0, 2000);
  const puzzlePrompt = [...document.querySelectorAll('div, span, p')].some(node => visible(node) && !node.closest('article') && /^(?:拖动下方拼图完成验证|请拖动滑块完成验证|请完成下方验证|为保证您的正常访问[,，]请进行如下验证)[。！!]*$/.test((node.innerText || '').replace(/\s+/g, '')));
  const verificationNotice = body.length < 1500
    && (/正在进行安全验证|验证您不是自动程序/i.test(body) || /^Security Verification$/i.test(document.title.trim()))
    && !document.querySelector('article');
  let gate = null;
  if (/^(?:429|too many requests|访问过于频繁|操作过于频繁)/i.test(document.title) || (body.length < 1500 && /^(?:too many requests|访问过于频繁|操作过于频繁)/i.test(body.trim()))) gate = 'rate_limited';
  else if (/^(?:访问验证|安全验证|安全检查|验证中心|Just a moment|Human verification|Verify you are human)/i.test(document.title)
    || [...document.querySelectorAll('iframe[src*="captcha"],iframe[src*="challenge"],#challenge-running,.geetest_panel')].some(visible)
    || puzzlePrompt || verificationNotice) gate = 'verification_required';
  else if (body.length < 2000 && /^405\s*[:：]\s*异常访问\s+[\s\S]*访问(?:已)?被阻止/.test(body.trim()) && !document.querySelector('article')) gate = 'access_denied';
  else if (/^(?:登录|登入|Sign in|Log in)(?:\s|$|[-|])/i.test(document.title) && [...document.querySelectorAll('input[type="password"]')].some(visible)) gate = 'login_required';
  try {
    for (const entry of step.scope || []) {
      const host = resolve({selector:entry.frame || entry.shadow});
      if (entry.frame) {
        try { root = host.contentDocument; } catch { root = null; }
        if (!root) fail('scope_inaccessible', 'Frame is cross-origin or unavailable; use an explicit frame-capable browser adapter.');
        doc = root; win = doc.defaultView;
      } else { root = host.shadowRoot; if (!root) fail('scope_inaccessible', 'No accessible open shadow root on this host.'); }
    }
    if (gate && !['read', 'locate', 'wait_for'].includes(step.action)) fail(gate, 'The page is restricted.');
    let value;
    if (step.action === 'read') {
      const node = !step.selector && !step.target && !step.ref ? root.body || root : resolve(step);
      const controls = [...node.querySelectorAll('button,a[href],input,textarea,select,[role="button"]')].filter(visible);
      const offset=step.offset || 0, limit=step.limit || 40, textOffset=step.text_offset || 0;
      const text=typeof node.innerText === 'string' ? node.innerText : [...node.children].filter(visible).map(n=>n.innerText || '').join('\n');
      const links=[...node.querySelectorAll('a[href]')].filter(visible);
      const frames=[...node.querySelectorAll('iframe,frame')].filter(visible);
      const shadows=[...node.querySelectorAll('*')].filter(n=>n.shadowRoot && visible(n));
      const tables=step.tables ? [...(node.tagName==='TABLE'?[node]:[]),...node.querySelectorAll('table')].filter(visible) : [];
      const rowOffset=step.row_offset || 0,rowLimit=step.row_limit || 20;
      const page = (items, cap=limit) => ({offset,limit:cap,total:items.length,truncated:offset+cap<items.length,next_offset:offset+cap<items.length?offset+cap:null});
      value = { text:text.slice(textOffset,textOffset+(step.max_chars || 30000)), text_offset:textOffset,text_total:text.length,text_truncated:textOffset+(step.max_chars || 30000)<text.length,
        controls:controls.slice(offset,offset+limit).map(describe), controls_total:controls.length,
        links:links.slice(offset,offset+limit).map(n=>({ref:refFor(n),text:label(n).trim().slice(0,300),url:n.href,selector:selectorFor(n)})),
        frames:frames.slice(offset,offset+limit).map(n=>({ref:refFor(n),selector:selectorFor(n),url:n.src,same_origin:Boolean(n.contentDocument)})),frames_total:frames.length,
        shadow_hosts:shadows.slice(offset,offset+limit).map(describe),shadow_hosts_total:shadows.length,
        tables:tables.slice(offset,offset+Math.min(limit,10)).map(n=>({selector:selectorFor(n),rows_total:n.rows.length,row_offset:rowOffset,next_row_offset:rowOffset+rowLimit<n.rows.length?rowOffset+rowLimit:null,truncated:rowOffset+rowLimit<n.rows.length || [...n.rows].some(r=>r.cells.length>10 || [...r.cells].some(c=>c.innerText.length>200)),rows:[...n.rows].slice(rowOffset,rowOffset+rowLimit).map(r=>[...r.cells].slice(0,10).map(c=>c.innerText.slice(0,200)))})),
        pagination:{controls:page(controls),links:page(links),frames:page(frames),shadow_hosts:page(shadows),tables:page(tables,Math.min(limit,10))}, target:node.getBoundingClientRect ? describe(node):null };
    } else if (step.action === 'locate') {
      const nodes = resolve(step, false), offset=step.offset||0,limit=step.limit||20; value = { matches: nodes.length, targets: nodes.slice(offset, offset+limit).map(describe), offset, truncated:offset+limit<nodes.length, viewport: { width: win.innerWidth, height: win.innerHeight, scroll_x: win.scrollX, scroll_y: win.scrollY } };
    } else if (step.action === 'wait_for') {
      const nodes = step.url ? [] : resolve(step, false); const node = nodes.length === 1 ? nodes[0] : null;
      const condition = step.condition || (step.url ? 'url' : step.checked !== undefined ? 'checked' : step.value !== undefined ? 'value' : step.text !== undefined || step.text_equals !== undefined ? 'text' : 'visible');
      const text = node ? typeof node.innerText === 'string' ? node.innerText : node.textContent || '' : '';
      if (node?.type === 'password') fail('login_required', 'Password values require manual login.');
      value = { satisfied: condition === 'url' ? (/^[\/?#]/.test(step.url) ? location.href.startsWith(new URL(step.url, location.href).href) : location.href === step.url) && document.readyState !== 'loading' && Boolean(document.body) && Boolean((document.body.innerText || '').trim()) : condition === 'hidden' ? nodes.length === 0 : condition === 'text' ? Boolean(node && (step.text_equals !== undefined ? text.trim() === step.text_equals : text.includes(step.text))) : condition === 'value' ? Boolean(node && node.value === step.value) : condition === 'checked' ? Boolean(node && typeof node.checked==='boolean' && node.checked===step.checked) : Boolean(node), matches: nodes.length, text: text.slice(0, 1000), target: node ? describe(node) : null };
    } else if(step.action==='node_handle') {
      return resolve(step);
    } else if(step.action==='upload_prepare' || step.action==='files_read') {
      const node=writable(resolve(step));
      if(node.tagName!=='INPUT' || node.type!=='file') fail('not_file_input','Upload requires a file input.');
      if(step.files?.length>1 && !node.multiple) fail('invalid_form','This file input does not accept multiple files.');
      value={target:describe(node),multiple:node.multiple,files:[...node.files].map(f=>({name:f.name,size:f.size,type:f.type,last_modified:f.lastModified}))};
    } else if(step.action==='html5_drag') {
      const source=writable(resolve(step)),destination=writable(resolve(step.to));
      const transfer=new win.DataTransfer();
      const dispatch=(node,type)=>node.dispatchEvent(new win.DragEvent(type,{bubbles:true,cancelable:true,composed:true,dataTransfer:transfer}));
      mutated=true;
      if(!dispatch(source,'dragstart')) fail('drag_cancelled','The page cancelled dragstart.');
      try {dispatch(destination,'dragenter');if(dispatch(destination,'dragover'))fail('drop_rejected','The drop target did not accept dragover.');dispatch(destination,'drop');}
      finally {dispatch(source,'dragend');}
      value={target:describe(source),destination:describe(destination),result:{input_method:'html5_synthetic',event_dispatched:true,effect_verified:false}};
    } else if (step.action === 'click' || step.action === 'native_prepare') {
      if (step.action === 'native_prepare' && (step.scope||[]).some(s=>s.frame)) fail('scope_unsupported', 'Native input currently supports the main frame and its open shadow roots only.');
      const node = writable(resolve(step)); if(step.scroll_target!==false)node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const rect = node.getBoundingClientRect(), x=Math.max(0, Math.min(win.innerWidth - 1, rect.x + rect.width / 2)), y=Math.max(0, Math.min(win.innerHeight - 1, rect.y + rect.height / 2));
      let hit=doc.elementFromPoint(x,y);
      while(hit?.shadowRoot) { const inner=hit.shadowRoot.elementFromPoint(x,y); if(!inner || inner===hit)break; hit=inner; }
      if (!hit || hit !== node && !node.contains(hit)) fail('target_obscured', 'The target is covered; inspect the overlay before clicking.');
      if (step.action === 'native_prepare') {
        if (step.kind === 'type' && (!['INPUT','TEXTAREA'].includes(node.tagName) || node.tagName === 'INPUT' && !['text','search','email','url','tel'].includes(node.type)) && !node.isContentEditable) fail('invalid_target','Native type supports text inputs, textarea and contenteditable.');
        if (step.kind === 'click' && node.tagName === 'A' && node.target && node.target !== '_self') fail('popup_unsupported','Inspect the destination and navigate explicitly; native popup clicks are not followed.');
        if (['type','press'].includes(step.kind)) { mutated=true; node.focus(); }
        return {ok:true,url:location.href,title:document.title,gate,target:describe(node),point:{x,y}};
      }
      if (typeof node.click !== 'function') fail('invalid_target', 'The target does not support DOM click.');
      if (node.tagName === 'A') node.target = '_self';
      const target = describe(node), opened = [], originalOpen = win.open;
      // shortcut: capture synchronous popups; asynchronous popup workflows still need manual inspection.
      win.open = url => { opened.push(new URL(String(url || ''), win.location.href).href); return null; };
      try { mutated=true; node.click(); } finally { win.open = originalOpen; }
      if (opened.length > 1) fail('invalid_target', 'The click requested multiple pages; inspect the workflow manually.');
      value = { target, ...(opened.length ? { navigation_url: opened[0] } : {}), result: { click_method: 'dom', event_dispatched: true, effect_verified: false } };
    } else if (step.action === 'type') {
      const plan = fieldPlan({ ...step, value: step.text }); value = { ...fill(plan), result: { event_dispatched: true, effect_verified: false } };
    } else if (step.action === 'check') {
      const plan=fieldPlan({ ...step, checked:step.checked });
      if(plan.node.type==='radio' && !step.checked) fail('invalid_form','Select a different radio option instead of clearing one.');
      const unchanged=plan.node.checked===step.checked;
      if(!unchanged) { mutated=true;plan.node.click();if(plan.node.checked!==step.checked)fail('condition_failed','The checkbox/radio did not retain the requested state.'); }
      value={target:describe(plan.node),checked:plan.node.checked,unchanged};
    } else if (step.action === 'select') {
      const node=writable(resolve(step));
      if(node.tagName!=='SELECT' || !node.multiple && step.values.length!==1) fail('invalid_form','Select requires a select element and compatible option count.');
      for(const selected of step.values) if(![...node.options].some(o=>o.value===selected && !o.disabled && !o.parentElement.disabled)) fail('invalid_form','Requested option is unavailable.');
      mutated=true; for(const option of node.options)option.selected=step.values.includes(option.value);
      node.dispatchEvent(new win.Event('input',{bubbles:true,composed:true})); node.dispatchEvent(new win.Event('change',{bubbles:true,composed:true}));
      value={target:describe(node),selected:[...node.selectedOptions].map(o=>o.value),effect_verified:false};
    } else if (step.action === 'form') {
      const root = writable(resolve(step)); const plans = step.fields.map(field => fieldPlan(field, root));
      if (new Set(plans.map(item => item.node)).size !== plans.length) fail('invalid_form', 'Form fields must identify distinct controls.');
      value = { target: describe(root), fields: plans.map(fill), submitted: false };
    } else if (step.action === 'submit') {
      const form = writable(resolve(step));
      if (form.tagName !== 'FORM' || form.querySelector('input[type="password"]')) fail('invalid_form', 'Submit requires a non-login form.');
      const submitter = step.submitter ? writable(resolve({ selector: step.submitter })) : undefined;
      if (submitter && (submitter.form !== form || !['submit', 'image'].includes(submitter.type))) fail('invalid_form', 'Submitter must belong to the declared form.');
      if (!form.checkValidity()) fail('invalid_form', 'Required form fields are not valid.');
      mutated=true; form.requestSubmit(submitter); value = { target: describe(form), submitted: true, effect_verified: false };
    } else if (step.action === 'scroll') {
      const root = step.selector || step.target || step.ref ? resolve(step) : doc.scrollingElement; const before = { x: root.scrollLeft, y: root.scrollTop };
      if (step.into_view) root.scrollIntoView({ block: step.block || 'center', inline: 'nearest', behavior: 'instant' });
      else { const amount = step.amount || 600; root.scrollBy(['left', 'right'].includes(step.direction) ? amount * (step.direction === 'left' ? -1 : 1) : 0, ['left', 'right'].includes(step.direction) ? 0 : amount * (step.direction === 'up' ? -1 : 1)); }
      value = { before, after: { x: root.scrollLeft, y: root.scrollTop }, target: describe(root), at_bottom: root.scrollTop + root.clientHeight >= root.scrollHeight - 3 };
    } else fail('invalid_action','Unsupported DOM operation.');
    return { ok: true, url: location.href, title: document.title, gate, ...value };
  } catch (error) { return { ok: false, url: location.href, title: document.title, error: { code: error.code || 'invalid_target', message: error.message, outcome_unknown:mutated } }; }
}

