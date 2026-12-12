// Snare — service worker: keeps the toolbar badge in sync with the latest scan.
const COLORS = { A: '#1E9E5A', B: '#5BAA3D', C: '#F59E0B', D: '#EA6A2B', F: '#E5484D' };

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'snare:badge' || !sender.tab) return;
  const tabId = sender.tab.id;
  chrome.action.setBadgeText({ tabId, text: msg.count ? String(msg.count) : '' });
  chrome.action.setBadgeBackgroundColor({ tabId, color: COLORS[msg.grade] || '#111111' });
  chrome.action.setTitle({ tabId, title: msg.count ? `Snare: ${msg.count} finding${msg.count > 1 ? 's' : ''} (${msg.high} high risk)` : 'Snare: nothing matched its current checks (not a guarantee the page is clean)' });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get({ autoHighlight: false }, (s) => chrome.storage.sync.set(s));
});
