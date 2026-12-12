/*
 * Snare — isolated-world content script.
 * - collects runtime events from hooks.js
 * - scans quietly after load to set the toolbar badge
 * - draws the overlay when the user asks (popup) or when auto-highlight is on
 */
(function () {
  'use strict';
  if (window.__snareContent) return;
  window.__snareContent = true;

  const hookEvents = [];
  let last = null;
  let overlayOn = false;
  let forceTerms = false;
  let timer = null;

  window.addEventListener('message', function (ev) {
    if (ev.source !== window || !ev.data || !ev.data.__snare) return;
    hookEvents.push(ev.data.event);
    schedule(300);
  });

  function serialize(result) {
    return {
      score: result.score,
      grade: result.grade,
      counts: result.counts,
      gradeNote: result.gradeNote,
      coverage: result.coverage,
      url: location.href,
      findings: result.findings.map(function (f) {
        return { rule: f.rule, category: f.category, severity: f.severity, title: f.title, explain: f.explain, advice: f.advice, evidence: f.evidence, onPage: !!f.el };
      })
    };
  }

  function run() {
    last = SnareEngine.scan(document, { hookEvents: hookEvents, forceTerms: forceTerms });
    try { chrome.runtime.sendMessage({ type: 'snare:badge', count: last.findings.length, grade: last.grade, high: last.counts.high }); } catch (_) { /* extension reloaded */ }
    if (overlayOn) SnareOverlay.render(last);
    return last;
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  }

  // Re-scan when the page changes (cookie banners & checkout steps load late).
  const mo = new MutationObserver(function (muts) {
    const relevant = muts.some(function (m) {
      return !(m.target && m.target.closest && m.target.closest('[data-snare-ui]')) &&
        !Array.from(m.addedNodes).every(function (n) { return n.nodeType === 1 && n.hasAttribute && n.hasAttribute('data-snare-ui'); });
    });
    if (relevant) schedule(800);
  });

  function start() {
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['checked', 'class', 'style', 'hidden'] });
    chrome.storage.sync.get({ autoHighlight: false }, function (s) {
      overlayOn = !!s.autoHighlight;
      schedule(1200);
    });
  }

  chrome.runtime.onMessage.addListener(function (msg, _sender, reply) {
    if (!msg || !msg.type) return;
    if (msg.type === 'snare:scan') {
      overlayOn = msg.show !== false;
      forceTerms = !!msg.forceTerms;
      reply(serialize(run()));
    } else if (msg.type === 'snare:get') {
      reply(last ? serialize(last) : serialize(run()));
    } else if (msg.type === 'snare:focus') {
      if (!overlayOn) { overlayOn = true; run(); }
      SnareOverlay.focus(msg.index);
      reply({ ok: true });
    } else if (msg.type === 'snare:clear') {
      overlayOn = false;
      SnareOverlay.clear();
      reply({ ok: true });
    }
    return true;
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
