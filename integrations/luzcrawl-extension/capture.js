'use strict';
(() => {
  const port = chrome.runtime.connect({name: 'current-document'});
  const clean = (s, limit) => String(s || '').trim().slice(0, limit);
  const publicLink = raw => {
    if (!raw) return '';
    try {
      const u = new URL(raw, location.href);
      if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.href.length > 4096) return '';
      u.hash = '';
      return u.href;
    } catch { return ''; }
  };
  function capture(search) {
    const data = luzExtractPage({platform: search ? 'bing' : 'web', requestedURL: location.href, isSearch: search, includePresentation: false, comments: false});
    const content = document.querySelector('main,article,[role="main"]') || document.body;
    const gate = data.gate || null;
    const links = [], assets = [], seen = new Set(), seenAssets = new Set();
    const addAsset = (href, title, kind) => {
      if (!href || seenAssets.has(href) || assets.length >= 180) return;
      seenAssets.add(href);
      assets.push({url: href, title: clean(title, 220), kind});
    };
    const elements = search ? document.querySelectorAll('li.b_algo h2 a, #b_results h2 a, a.result__a') : content.querySelectorAll('a[href]');
    for (const a of elements) {
      if (links.length >= 240) break;
      const url = publicLink(a.href);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const label = clean(a.innerText || a.getAttribute('aria-label') || a.title, 240);
      if (a.hasAttribute('download') || /\.(?:pdf|csv|txt|json|png|jpe?g|webp|gif|mp[34]|webm|docx|xlsx|pptx)$/i.test(new URL(url).pathname)) addAsset(url, label || a.download, '附件');
      if (label) links.push({url, title: label});
    }
    if (!search) {
      for (const a of document.querySelectorAll('a[href]')) {
        if (assets.length >= 180) break;
        const url = publicLink(a.href);
        if (url && (a.hasAttribute('download') || /\.(?:pdf|csv|txt|json|png|jpe?g|webp|gif|mp[34]|webm|docx|xlsx|pptx)$/i.test(new URL(url).pathname))) addAsset(url, a.innerText || a.title || a.download, '附件');
      }
      for (const img of content.querySelectorAll('img[src],img[srcset]')) {
        if (assets.length >= 180) break;
        addAsset(publicLink(img.currentSrc || img.src), img.alt, '图片');
      }
      for (const media of content.querySelectorAll('video[src],audio[src],source[src]')) {
        if (assets.length >= 180) break;
        addAsset(publicLink(media.src), media.getAttribute('title'), '媒体');
      }
    }
    const headings = [...content.querySelectorAll('h1,h2,h3')].slice(0,80).map(el => ({level:Number(el.tagName.slice(1)),text:clean(el.innerText,240)})).filter(h=>h.text);
    const tables = [...content.querySelectorAll('table')].slice(0,12).map(t => ({
      caption: clean(t.caption?.innerText, 240),
      rows: [...t.rows].slice(0,60).map(r=>[...r.cells].slice(0,16).map(c=>clean(c.innerText,240)))
    }));
    // Documents that explain CAPTCHA or login are content; the control must be on a challenge page.
    const gateSurface = document.querySelector('iframe[src*="challenges.cloudflare.com"],iframe[src*="recaptcha"],iframe[src*="hcaptcha"],#challenge-running,#challenge-stage');
    const visible = gateSurface && gateSurface.getBoundingClientRect().height > 0;
    const short = (document.body?.innerText || '').length < 1800;
    const challenge = short && (visible || /^(?:just a moment|security verification|人机验证|安全验证|verify (?:you are|that you are) human|checking your browser)/i.test(document.title.trim()));
    return {url:location.href,title:clean(document.title || data.title,450),text:clean(data.text,100000),headings,tables,links,assets,
      gate:challenge ? 'verification_required' : gate,gateText:clean(data.gate_text,240),
      extensionId:chrome.runtime.id,extensionVersion:chrome.runtime.getManifest().version};
  }
  port.onMessage.addListener(message => {
    if (message?.action !== 'read' || typeof message.requestId !== 'string') return;
    try { port.postMessage({requestId:message.requestId,page:capture(message.isSearch === true)}); }
    catch (error) { port.postMessage({requestId:message.requestId,error:clean(error.message,280)}); }
  });
})();
