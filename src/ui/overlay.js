/*
 * Snare — in-page overlay: outlines each flagged element with a numbered pin,
 * shows a plain-language card on hover, and renders a findings panel.
 * Everything lives inside one Shadow DOM host so page CSS can't touch it
 * (and it can't touch the page).
 */
(function (root) {
  'use strict';

  const SEV = {
    high: { color: '#E5484D', label: 'High risk' },
    medium: { color: '#F59E0B', label: 'Watch out' },
    low: { color: '#3E63DD', label: 'Heads up' }
  };
  const CAT = { 'dark-pattern': 'Dark pattern', 'security-by-design': 'Security trap', terms: 'Fine print' };

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .layer { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 2147483646; pointer-events: none; }
  .box { position: absolute; border: 2px solid var(--c); border-radius: 6px; background: color-mix(in srgb, var(--c) 8%, transparent);
         pointer-events: none; transition: box-shadow .3s; }
  .box.pulse { animation: pulse 1.2s ease-out 2; }
  @keyframes pulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--c) 60%, transparent); } 100% { box-shadow: 0 0 0 14px transparent; } }
  .pin { position: absolute; top: -11px; left: -11px; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--c);
         color: #fff; font: 700 11px/22px ui-sans-serif, system-ui; text-align: center; pointer-events: auto; cursor: help;
         box-shadow: 0 2px 6px rgba(0,0,0,.25); }
  .tip { position: fixed; max-width: 320px; background: #111; color: #f5f5f5; border-radius: 10px; padding: 12px 14px; font-size: 13px; line-height: 1.45;
         box-shadow: 0 12px 32px rgba(0,0,0,.35); z-index: 2147483647; pointer-events: none; opacity: 0; transform: translateY(4px); transition: opacity .12s, transform .12s; }
  .tip.on { opacity: 1; transform: none; }
  .tip b { display: block; font-size: 13.5px; margin-bottom: 4px; color: #fff; }
  .tip .tag { display: inline-block; font-size: 10.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--c); margin-bottom: 6px; }
  .tip .adv { margin-top: 8px; padding-top: 8px; border-top: 1px solid #333; color: #cfcfcf; }

  .panel { position: fixed; right: 16px; bottom: 16px; width: 360px; max-height: min(72vh, 640px); display: flex; flex-direction: column;
           background: #fff; color: #111; border: 1px solid #e6e6e6; border-radius: 16px; box-shadow: 0 24px 60px rgba(0,0,0,.18);
           z-index: 2147483647; overflow: hidden; }
  .panel.min .body, .panel.min .filters { display: none; }
  .hd { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid #f0f0f0; }
  .grade { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; font-weight: 800; font-size: 22px; color: #fff; flex: none; }
  .hd h3 { margin: 0; font-size: 14px; font-weight: 700; }
  .hd p { margin: 2px 0 0; font-size: 12px; color: #666; }
  .hd .sp { flex: 1; }
  .icon { all: unset; cursor: pointer; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 8px; color: #555; font-size: 16px; }
  .icon:hover { background: #f3f3f3; }
  .icon:focus-visible, .item:focus-visible, .chip:focus-visible { outline: 2px solid #111; outline-offset: 2px; }
  .filters { display: flex; gap: 6px; padding: 10px 16px; border-bottom: 1px solid #f0f0f0; flex-wrap: wrap; }
  .chip { all: unset; cursor: pointer; font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid #e3e3e3; color: #333; }
  .chip[aria-pressed=true] { background: #111; border-color: #111; color: #fff; }
  .body { overflow: auto; padding: 6px; }
  .item { all: unset; display: grid; grid-template-columns: 26px 1fr; gap: 10px; padding: 10px; border-radius: 10px; cursor: pointer; width: 100%; box-sizing: border-box; }
  .item:hover { background: #f7f7f7; }
  .num { width: 22px; height: 22px; border-radius: 11px; background: var(--c); color: #fff; font-size: 11px; font-weight: 700; display: grid; place-items: center; margin-top: 1px; }
  .item .t { font-size: 13px; font-weight: 600; line-height: 1.35; }
  .item .m { font-size: 11px; color: #888; margin-top: 2px; text-transform: uppercase; letter-spacing: .04em; }
  .item .e { font-size: 12.5px; color: #444; margin-top: 4px; line-height: 1.45; display: none; }
  .item .q { font-size: 12px; color: #666; margin-top: 6px; padding: 6px 8px; background: #f6f6f6; border-radius: 6px; display: none; font-style: italic; }
  .item.open .e, .item.open .q { display: block; }
  .empty { padding: 28px 16px; text-align: center; color: #666; font-size: 13px; }
  .note { margin: 0 12px 10px; padding: 8px 10px; border-radius: 10px; background: #f6f6f6; color: #444; font-size: 12px; line-height: 1.45; }
  .scope { margin: 0 12px 12px; font-size: 12px; color: #444; }
  .scope summary { cursor: pointer; font-weight: 600; color: #111; }
  .scope-h { margin: 8px 0 3px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #888; }
  .scope ul { margin: 0; padding-left: 18px; }
  .scope li { margin: 2px 0; }
  `;

  let host, shadow, layer, tip, panel, state = { result: null, filter: 'all', boxes: [] };

  function gradeColor(g) {
    return { A: '#1E9E5A', B: '#5BAA3D', C: '#F59E0B', D: '#EA6A2B', F: '#E5484D' }[g] || '#111';
  }

  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement('snare-ui');
    host.setAttribute('data-snare-ui', '');
    shadow = host.attachShadow({ mode: 'open' });
    const st = document.createElement('style');
    st.textContent = CSS;
    shadow.appendChild(st);
    layer = document.createElement('div'); layer.className = 'layer';
    tip = document.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'tooltip');
    shadow.appendChild(layer); shadow.appendChild(tip);
    (document.body || document.documentElement).appendChild(host);
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function place() {
    state.boxes.forEach(function (b) {
      const r = b.el.getBoundingClientRect();
      const visible = r.width > 0 || r.height > 0;
      b.node.style.display = visible ? '' : 'none';
      b.node.style.left = (r.left + window.scrollX - 3) + 'px';
      b.node.style.top = (r.top + window.scrollY - 3) + 'px';
      b.node.style.width = (r.width + 6) + 'px';
      b.node.style.height = (r.height + 6) + 'px';
    });
  }

  function showTip(f, x, y) {
    tip.style.setProperty('--c', SEV[f.severity].color);
    tip.innerHTML = '<span class="tag">' + esc(SEV[f.severity].label) + ' · ' + esc(CAT[f.category] || f.category) + '</span><b>' + esc(f.title) + '</b>' + esc(f.explain) + '<div class="adv">' + esc(f.advice) + '</div>';
    const w = 320;
    tip.style.left = Math.min(x + 14, window.innerWidth - w - 12) + 'px';
    tip.style.top = Math.min(y + 14, window.innerHeight - 200) + 'px';
    tip.classList.add('on');
  }
  function hideTip() { tip.classList.remove('on'); }

  function drawBoxes(findings) {
    layer.innerHTML = '';
    state.boxes = [];
    const perEl = new Map();
    findings.forEach(function (f, i) {
      if (!f.el || !f.el.isConnected) return;
      const k = perEl.get(f.el) || 0;
      perEl.set(f.el, k + 1);
      if (state.filter !== 'all' && f.category !== state.filter) return;
      const n = document.createElement('div');
      n.className = 'box';
      n.style.setProperty('--c', SEV[f.severity].color);
      const pin = document.createElement('div');
      pin.className = 'pin';
      pin.textContent = String(i + 1);
      if (k) pin.style.left = (-11 + k * 26) + 'px'; // fan out pins that share an element
      pin.addEventListener('mouseenter', function (ev) { showTip(f, ev.clientX, ev.clientY); });
      pin.addEventListener('mouseleave', hideTip);
      n.appendChild(pin);
      layer.appendChild(n);
      state.boxes.push({ el: f.el, node: n, i: i });
    });
    place();
  }

  function focus(i) {
    const f = state.result && state.result.findings[i];
    if (!f || !f.el) return;
    f.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const b = state.boxes.find(function (x) { return x.i === i; });
    if (b) { b.node.classList.remove('pulse'); void b.node.offsetWidth; b.node.classList.add('pulse'); }
  }

  function drawPanel() {
    const r = state.result;
    if (panel) panel.remove();
    panel = document.createElement('section');
    panel.className = 'panel';
    panel.setAttribute('aria-label', 'Snare findings');
    const cats = ['all', 'dark-pattern', 'security-by-design', 'terms'].filter(function (c) {
      return c === 'all' || r.findings.some(function (f) { return f.category === c; });
    });
    const list = r.findings.map(function (f, i) { return { f: f, i: i }; })
      .filter(function (x) { return state.filter === 'all' || x.f.category === state.filter; });

    panel.innerHTML =
      '<div class="hd"><div class="grade" style="background:' + gradeColor(r.grade) + '">' + esc(r.grade) + '</div>' +
      '<div><h3>' + (r.findings.length ? r.findings.length + ' thing' + (r.findings.length > 1 ? 's' : '') + ' to watch' : 'Nothing matched Snare’s checks') + '</h3>' +
      '<p>Risk score ' + r.score + '/100 · ' + r.counts.high + ' high · ' + r.counts.medium + ' medium · ' + r.counts.low + ' low</p></div>' +
      '<span class="sp"></span><button class="icon" data-act="min" aria-label="Collapse panel">–</button><button class="icon" data-act="close" aria-label="Close Snare">×</button></div>' +
      (r.findings.length ? '<div class="filters" role="toolbar" aria-label="Filter findings">' + cats.map(function (c) {
        return '<button class="chip" data-f="' + c + '" aria-pressed="' + (state.filter === c) + '">' + (c === 'all' ? 'All' : CAT[c]) + '</button>';
      }).join('') + '</div>' : '') +
      '<div class="body">' + (list.length ? list.map(function (x) {
        const f = x.f;
        return '<button class="item" data-i="' + x.i + '" style="--c:' + SEV[f.severity].color + '" aria-expanded="false">' +
          '<span class="num">' + (x.i + 1) + '</span><span><div class="t">' + esc(f.title) + '</div>' +
          '<div class="m">' + esc(SEV[f.severity].label) + ' · ' + esc(CAT[f.category] || f.category) + (f.el ? '' : ' · page-wide') + '</div>' +
          '<div class="e">' + esc(f.explain) + '<br><br><b>What to do:</b> ' + esc(f.advice) + '</div>' +
          (f.evidence ? '<div class="q">“' + esc(f.evidence) + '”</div>' : '') + '</span></button>';
      }).join('') : '') + '</div>' +
      (r.gradeNote ? '<div class="note">' + esc(r.gradeNote) + '</div>' : '') +
      (r.coverage ? '<details class="scope"' + (r.findings.length ? '' : ' open') + '><summary>What Snare checked, and what it couldn’t</summary>' +
        '<p class="scope-h">Checked</p><ul>' + r.coverage.checked.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' +
        '<p class="scope-h">Couldn’t check here</p><ul>' + r.coverage.notChecked.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></details>' : '');

    panel.addEventListener('click', function (ev) {
      const t = ev.target.closest('button');
      if (!t) return;
      if (t.dataset.act === 'close') return clear();
      if (t.dataset.act === 'min') { panel.classList.toggle('min'); t.textContent = panel.classList.contains('min') ? '+' : '–'; return; }
      if (t.dataset.f) { state.filter = t.dataset.f; drawBoxes(state.result.findings); drawPanel(); return; }
      if (t.dataset.i) {
        const open = t.classList.toggle('open');
        t.setAttribute('aria-expanded', String(open));
        focus(Number(t.dataset.i));
      }
    });
    shadow.appendChild(panel);
  }

  function render(result, opts) {
    opts = opts || {};
    ensureHost();
    state.result = result;
    drawBoxes(result.findings);
    if (opts.panel !== false) drawPanel();
  }

  function clear() {
    if (host) host.remove();
    host = null; panel = null; state.boxes = [];
    window.removeEventListener('scroll', place);
    window.removeEventListener('resize', place);
  }

  root.SnareOverlay = { render: render, clear: clear, focus: focus, SEV: SEV, CAT: CAT };
})(typeof globalThis !== 'undefined' ? globalThis : this);
