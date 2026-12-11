/*
 * Snare — DOM helpers shared by every rule.
 * Pure functions, no extension APIs, so they run in the browser, in the
 * extension's content script, and in Node tests (via jsdom).
 */
(function (root) {
  'use strict';

  function win(el) {
    return (el && el.ownerDocument && el.ownerDocument.defaultView) || root;
  }

  function style(el) {
    try { return win(el).getComputedStyle(el); } catch (_) { return null; }
  }

  /** True when the element (and its ancestors) are not display:none / hidden. */
  function isVisible(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden) return false;
      const s = style(n);
      if (!s) continue;
      if (s.display === 'none' || s.visibility === 'hidden') return false;
    }
    return true;
  }

  function cleanText(t) {
    return (t || '').replace(/\s+/g, ' ').trim();
  }

  function textOf(el) {
    if (!el) return '';
    return cleanText(el.innerText !== undefined && el.innerText !== null && el.innerText !== ''
      ? el.innerText : el.textContent);
  }

  /** Best-effort accessible label for a form control. */
  function labelFor(input) {
    const doc = input.ownerDocument;
    const parts = [];
    if (input.id) {
      try {
        const l = doc.querySelector('label[for="' + cssEscape(input.id) + '"]');
        if (l) parts.push(textOf(l));
      } catch (_) { /* ignore bad ids */ }
    }
    const wrap = input.closest('label');
    if (wrap) parts.push(textOf(wrap));
    const aria = input.getAttribute('aria-label');
    if (aria) parts.push(aria);
    const by = input.getAttribute('aria-labelledby');
    if (by) by.split(/\s+/).forEach(function (id) {
      const n = doc.getElementById(id);
      if (n) parts.push(textOf(n));
    });
    if (!parts.length && input.parentElement) parts.push(textOf(input.parentElement));
    return cleanText(parts.join(' '));
  }

  function cssEscape(s) {
    return String(s).replace(/["\\]/g, '\\$&');
  }

  // ---------- colour / contrast ----------

  function parseColor(c) {
    if (!c) return null;
    c = c.trim().toLowerCase();
    if (c === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = c.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = c.match(/^#([0-9a-f]{3,8})$/);
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(function (x) { return x + x; }).join('');
      const n = parseInt(h.slice(0, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: a };
    }
    const named = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], gray: [128, 128, 128], grey: [128, 128, 128] };
    if (named[c]) return { r: named[c][0], g: named[c][1], b: named[c][2], a: 1 };
    return null;
  }

  function luminance(c) {
    const f = function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }

  function contrast(a, b) {
    const l1 = luminance(a), l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  /** Walks up the tree to find the first non-transparent background. */
  function effectiveBackground(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = style(n);
      const c = s && parseColor(s.backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function hasSolidBackground(el) {
    const s = style(el);
    const c = s && parseColor(s.backgroundColor);
    return !!(c && c.a > 0.5);
  }

  function textContrast(el) {
    const s = style(el);
    const fg = s && parseColor(s.color);
    if (!fg) return 21;
    return contrast(fg, effectiveBackground(el));
  }

  function fontSizePx(el) {
    const s = style(el);
    const v = s ? parseFloat(s.fontSize) : NaN;
    return isNaN(v) ? 16 : v;
  }

  function area(el) {
    try {
      const r = el.getBoundingClientRect();
      return Math.max(0, r.width) * Math.max(0, r.height);
    } catch (_) { return 0; }
  }

  /**
   * A rough "how loud is this control" score used to compare an Accept button
   * with its Reject sibling. Combines filled background, font size, weight,
   * on-screen area and whether it is styled as a bare link.
   */
  function visualWeight(el) {
    const s = style(el) || {};
    let w = 0;
    if (hasSolidBackground(el)) w += 3;
    const fs = fontSizePx(el);
    w += Math.min(fs, 24) / 8;
    const fw = parseInt(s.fontWeight, 10) || (s.fontWeight === 'bold' ? 700 : 400);
    if (fw >= 600) w += 1;
    const a = area(el);
    if (a > 0) w += Math.min(a / 4000, 3);
    if (el.tagName === 'A' && !hasSolidBackground(el)) w -= 1;
    if (textContrast(el) < 3) w -= 1.5;
    if (s.textDecorationLine && s.textDecorationLine.indexOf('underline') >= 0 && !hasSolidBackground(el)) w -= 0.5;
    return w;
  }

  function snippet(t, max) {
    t = cleanText(t);
    max = max || 140;
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }

  /** Splits text into sentences without losing short abbreviations too badly. */
  function sentences(text) {
    return cleanText(text)
      .split(/(?<=[.!?;])\s+(?=[A-Z(“"'])/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
  }

  const api = {
    style: style,
    isVisible: isVisible,
    cleanText: cleanText,
    textOf: textOf,
    labelFor: labelFor,
    parseColor: parseColor,
    contrast: contrast,
    effectiveBackground: effectiveBackground,
    hasSolidBackground: hasSolidBackground,
    textContrast: textContrast,
    fontSizePx: fontSizePx,
    area: area,
    visualWeight: visualWeight,
    snippet: snippet,
    sentences: sentences
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SnareDom = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
