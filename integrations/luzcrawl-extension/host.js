'use strict';
// Only this packaged extension page is called by the Electron main process.
const documents = new Map();
const pendingReads = new Map();
const canonical = raw => { const u = new URL(raw); u.hash = ''; return u.href; };
chrome.runtime.onConnect.addListener(port => {
  const sender = port.sender;
  if (port.name !== 'current-document' || sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.url) return;
  const record = {port, url: canonical(sender.url), tabId: sender.tab?.id};
  documents.set(port, record);
  port.onMessage.addListener(message => {
    const pending = pendingReads.get(message?.requestId);
    if (!pending || pending.port !== port) return;
    pending.finish(message.error ? {error: message.error} : {page: message.page});
  });
  port.onDisconnect.addListener(() => {
    documents.delete(port);
    for (const pending of [...pendingReads.values()]) if (pending.port === port) pending.finish({notReady: true});
  });
});
globalThis.readLuzDocument = (raw, isSearch) => {
  const url = canonical(raw);
  // There is one untrusted browsing window in this partition. A history API
  // transition keeps its port. The main process verifies the live URL again.
  const matches = documents.size === 1 ? [...documents.values()] : [...documents.values()].filter(doc => doc.url === url);
  if (matches.length !== 1) return {notReady: true};
  const {port} = matches[0], requestId = crypto.randomUUID();
  return new Promise(resolve => {
    const finish = result => { clearTimeout(timer); pendingReads.delete(requestId); resolve(result); };
    const timer = setTimeout(() => finish({error: '扩展读取网页超时。'}), 10000);
    pendingReads.set(requestId, {port, finish});
    try { port.postMessage({requestId, action: 'read', isSearch}); }
    catch { finish({notReady: true}); }
  });
};
