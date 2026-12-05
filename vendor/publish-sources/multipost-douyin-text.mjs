// Adapted from leaperone/MultiPost-Extension, src/sync/dynamic/douyin.ts
// at 5522ca01100a58572de3a652aebd7851f5fa648a (Apache-2.0).
// This excerpt transfers only title and content. Dealer checks the destination,
// preserves existing edits and reads both values back from the official form.
export async function fillDouyinText({title, content, owner}) {
  const titleSelector = 'input[placeholder="添加作品标题"]';
  const bodySelector = 'div.zone-container.editor-kit-container.editor.editor-comp-publish[contenteditable="true"]';
  if (location.origin !== 'https://creator.douyin.com' || location.hash ||
      !/^\/creator-micro\/content\/(?:upload|post\/image)\/?$/u.test(location.pathname)) {
    return 'destination';
  }
  const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  if (/\/upload\/?$/u.test(location.pathname)) {
    const selected = Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"]')).filter(visible);
    const imageTab = selected.some(tab => /^(?:发布图文|图文发布|图文)$/u.test(tab.innerText.trim()));
    if (selected.some(tab => /视频|文章/u.test(tab.innerText)) || (!imageTab && new URLSearchParams(location.search).get('default-tab') !== '3')) return 'destination';
  }
  const accountAreas = Array.from(document.querySelectorAll('header,[data-e2e="creator-user-info"],[data-e2e="creator-account-menu"],[data-e2e="user-menu"],[role="menu"][aria-label="账号菜单"]')).filter(visible);
  const handles = new Set(), ids = new Set();
  for (const area of accountAreas) {
    for (const match of area.innerText.matchAll(/抖音号\s*[:：]\s*([\w.-]{1,80})(?![\w.-])/gu)) handles.add(match[1]);
    for (const link of area.querySelectorAll('a[href]')) {
      if (!visible(link) || !/^(?:我的主页|我的抖音主页|个人主页|账号主页)$/u.test((link.getAttribute('aria-label') || link.innerText).trim())) continue;
      const url = new URL(link.href);
      const match = url.origin === 'https://www.douyin.com' && /^\/user\/(MS4[\w-]+)\/?$/u.exec(url.pathname);
      if (match) ids.add(match[1]);
    }
  }
  if (handles.size > 1 || ids.size > 1) return 'ownerConflict';
  if (ids.size && owner.id) {
    if (!ids.has(owner.id)) return 'ownerConflict';
  } else {
    if (!handles.size || !owner.handle) return 'ownerMissing';
    if (!handles.has(owner.handle)) return 'ownerConflict';
  }
  const singleField = selector => {
    const fields = Array.from(document.querySelectorAll(selector)).filter(visible);
    return fields.length === 1 ? fields[0] : null;
  };
  const readBody = element => element.innerText.replace(/\r\n?/gu, '\n').replace(/\u00a0/gu, ' ').trimEnd();
  const titleInput = singleField(titleSelector);
  const contentEditor = singleField(bodySelector);
  if (!titleInput || !contentEditor || titleInput.disabled || titleInput.readOnly || !contentEditor.isContentEditable) return 'unsupported';
  if (titleInput.maxLength >= 0 && title.length > titleInput.maxLength) return 'length';
  const currentTitle = titleInput.value, currentBody = readBody(contentEditor);
  const expectedBody = content.replace(/\r\n?/gu, '\n').replace(/\u00a0/gu, ' ').trimEnd();
  if ((currentTitle && currentTitle !== title) || (currentBody && currentBody !== expectedBody)) return 'conflict';
  if (currentTitle === title && currentBody === expectedBody) return 'already';
  if (!currentBody) {
    contentEditor.focus();
    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    pasteEvent.clipboardData.setData('text/plain', content);
    contentEditor.dispatchEvent(pasteEvent);
    await Promise.resolve();
    const updated = singleField(bodySelector);
    if (!updated || readBody(updated) !== expectedBody) return 'unconfirmed';
  }
  const remainingTitle = singleField(titleSelector);
  if (!remainingTitle || remainingTitle.disabled || remainingTitle.readOnly) return 'unsupported';
  if (remainingTitle.value && remainingTitle.value !== title) return 'conflict';
  if (!remainingTitle.value) {
    remainingTitle.value = title;
    remainingTitle.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await Promise.resolve();
  const confirmedBody = singleField(bodySelector);
  return singleField(titleSelector)?.value === title && confirmedBody && readBody(confirmedBody) === expectedBody ? 'filled' : 'unconfirmed';
}
