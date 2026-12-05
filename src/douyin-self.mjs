// Runs inside the platform document loaded from /user/self, without Node access.
export function inspectDouyinSelf({identityOnly=false}={}) {
  const visible = node => !!node?.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
  const text = node => (node?.innerText || '').trim();
  const field = name => document.querySelector('[data-e2e="' + name + '"]');
  const number = value => {
    const match = value.replaceAll(',','').match(/(\d+(?:\.\d+)?)\s*([万亿]?)/);
    return match ? Math.round(Number(match[1]) * ({万:1e4,亿:1e8}[match[2]] || 1)) : null;
  };
  const selfPath = location.pathname.replace(/\/$/,'') === '/user/self';
  const redirectedId = /^\/user\/(MS4[\w-]+)\/?$/.exec(location.pathname)?.[1];
  if (location.hostname !== 'www.douyin.com' || (!selfPath && !redirectedId)) return {status:'unrecognized'};
  if ([...document.querySelectorAll('iframe[src*="captcha"],[id*="captcha_container"]')].some(visible)) return {status:'verification'};
  const info = field('user-info'), detail = field('user-detail');
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const personal = !!field('user-watchlater-tab') && tabs.some(t => /^私密作品/.test(text(t)));
  if (!visible(info) || !detail?.contains(info) || (!selfPath && !personal)) {
    const login = [...document.querySelectorAll('[role=dialog],form,[data-e2e="login-modal"]')].some(n => visible(n) && /扫码登录|验证码登录|登录抖音/.test(text(n)));
    return {status:login ? 'login' : 'unrecognized'};
  }
  const nickname = text(info.querySelector('h1'));
  const handles = new Set([...info.querySelectorAll('p,span')].map(n => /^抖音号\s*[:：]\s*([\w.-]{1,80})$/.exec(text(n))?.[1]).filter(Boolean));
  if (!nickname || handles.size !== 1) return {status:'unrecognized'};
  let publicId = redirectedId || null;
  if (selfPath) {
    try { const url = new URL(document.querySelector('link[rel=canonical]')?.href);
      if (url.origin===location.origin) publicId = /^\/user\/(MS4[\w-]+)\/?$/.exec(url.pathname)?.[1] || null;
    } catch {}
  }
  const workTabs = tabs.filter(t => t.querySelector('[data-e2e="user-tab-count"]') && /^作品/.test(text(t)));
  const workTab = workTabs.length===1 ? workTabs[0] : null;
  const total = workTab ? number(text(workTab.querySelector('[data-e2e="user-tab-count"]'))) : null;
  const photos = [...detail.querySelectorAll('img')].filter(n => !n.closest('[role=tabpanel],[data-e2e="user-post-list"]') && n.src?.startsWith('https://'));
  const profile = {publicId,publicHandle:[...handles][0],nickname,
    followers:number(text(info.querySelector('[data-e2e="user-info-fans"]'))),
    following:number(text(info.querySelector('[data-e2e="user-info-follow"]'))),works:total,
    avatarURL:photos.length===1?photos[0].src:''};
  const ready = {status:'ready',profile}, panel = field('user-work-tab');
  if(identityOnly)return ready;
  if (!workTab || workTab.getAttribute('aria-selected') !== 'true' || !panel || panel.getAttribute('aria-hidden') === 'true') return ready;
  const controls = workTab.getAttribute('aria-controls');
  if (controls && controls !== panel.id) return ready;
  const subTabs = tabs.filter(t => t !== workTab && text(t) === '作品');
  if (subTabs.length && (subTabs.length !== 1 || subTabs[0].getAttribute('aria-selected') !== 'true')) return ready;
  const lists = [...detail.querySelectorAll('[data-e2e="user-post-list"]')].filter(n => visible(n) && !n.closest('[hidden],[aria-hidden="true"]'));
  if (lists.length !== 1) return ready;
  const list = lists[0], listPanel = list.closest('[role="tabpanel"]');
  // Douyin may render the public list beside its tabpanel inside the same self profile.
  if (listPanel && !panel.contains(list)) return ready;
  const notes = new Map();
  for (const a of list.querySelectorAll('a[href]')) {
    const url = new URL(a.href), item = /^\/(?:note|video)\/(\d+)\/?$/.exec(url.pathname);
    if (url.origin!==location.origin || !item) continue;
    const title=text(a.querySelector('[data-e2e="video-desc"]')) || a.querySelector('img')?.alt || a.getAttribute('title') || text(a);
    if (title) notes.set(item[1],{id:item[1],title,url:url.origin+url.pathname,metrics:{}});
  }
  const empty = /暂无内容|还没有作品|暂无作品|还没有发布作品/.test(text(list));
  return {status:'ready',profile,inventory:{notes:[...notes.values()],total,complete:total!==null&&notes.size===total&&(total>0||empty)}};
}
