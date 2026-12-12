/*
 * Snare — rule engine.
 *
 * scan(document, { hookEvents }) → { findings, score, grade, counts, gradeNote, coverage }
 *
 * Every rule returns findings shaped like:
 *   { rule, category, severity, title, explain, advice, evidence, el }
 * `el` is the DOM node to highlight (may be null for page-level findings).
 *
 * Two families of rules:
 *   - "dark-pattern": design that nudges people into choices they didn't mean
 *     to make (pre-ticked boxes, lopsided cookie banners, guilt-trip buttons…)
 *   - "security-by-design": design that tricks people into weakening their own
 *     security (fake "click Allow" prompts, permission requests with no user
 *     action, password forms that leak, invisible overlays that steal clicks).
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./dom-utils.js') : root.SnareDom;
  const T = isNode ? require('./terms.js') : root.SnareTerms;

  const SEVERITY_POINTS = { high: 18, medium: 9, low: 4 };

  // ---------- phrase banks ----------

  const RISKY_OPT_IN = /(newsletter|marketing|promotion|promotional|offers|special deals|partners?|third[- ]part|share my|sell my|personali[sz]ed ads|advertis|subscribe|auto[- ]?renew|recurring|membership|protection plan|insurance|warranty|donat|round up|premium|add .* to (my )?(order|cart)|sms|text messages|track|analytics|cookies)/i;
  const MONEY_OPT_IN = /(auto[- ]?renew|recurring|membership|protection plan|insurance|warranty|donat|round up|premium|\$|€|£|₹|rs\.?\s?\d|per month|\/mo|\/month|add .* to (my )?(order|cart))/i;

  const CONFIRMSHAME = [
    /\bno,? thanks?,? i\b/i,
    /\bi (don['’]t|do not) (want|like|care|need|deserve)/i,
    /\bi['’]?d rather (pay|miss|not|keep|stay)/i,
    /\bi (prefer|like) (to )?(pay(ing)? full price|missing out|being)/i,
    /\bi (hate|am not interested in) (saving|deals|money|free)/i,
    /\bno,? i['’]?m (fine|good|ok) (with )?(paying|missing|being)/i,
    /\bnah,? i\b/i,
    /\bi['’]?ll (pass|stay) (on|uninformed|unprotected)/i,
    /\bleave me (unprotected|vulnerable|behind)/i
  ];

  const URGENCY = [
    { re: /\b(only|just) \d{1,2} (left|remaining|in stock|seats? left|rooms? left)\b/i, title: 'Scarcity claim' },
    { re: /\b\d{1,4} (people|others|shoppers|users) (are )?(viewing|looking at|watching|bought|have this in)/i, title: 'Social-pressure counter' },
    { re: /\b(offer|deal|sale|price|discount|reservation|cart) (ends|expires|is reserved|held)( for| in)?\b/i, title: 'Countdown pressure' },
    { re: /\b\d{1,2}:\d{2}(:\d{2})?\b.{0,30}\b(left|remaining)\b|\b(ends|expires) in \d/i, title: 'Countdown timer' },
    { re: /\b(hurry|act now|last chance|selling fast|almost gone|limited time)\b/i, title: 'Urgency language' }
  ];

  const HIDDEN_COST = /\b(service|processing|convenience|booking|handling|admin(istration)?|platform|resort|cleaning|small order|regulatory recovery) fee\b/i;

  const TRIAL_TRAP = [
    /\bfree (trial|for \d+ (days|weeks|months))\b[^.]{0,120}\b(then|after which|thereafter|after that)\b[^.]{0,60}(\$|€|£|₹|\d+(\.\d{2})?\s?\/?\s?(mo|month|yr|year))/i,
    /\b(automatically |auto[- ]?)renew/i,
    /\bbilled (monthly|annually|yearly|every)\b[^.]{0,40}\b(until|unless) (you )?cancel/i,
    /\bwill be charged\b[^.]{0,80}\b(unless|until|after)\b/i,
    /\brecurring (charge|payment|billing)\b/i
  ];

  const OBSTRUCTION = [
    /\bto cancel,? (please )?(call|phone|contact|write to|mail|visit)\b/i,
    /\bcancell?ation (requests )?(must|can only) be (made|submitted) (by|via|over) (phone|mail|post|fax|in person)/i,
    /\bcancel (only )?(by|via) (phone|mail|post|fax)\b/i
  ];

  const FAKE_ALLOW = [
    /\b(click|press|tap|hit|select) ["“']?allow["”']?\b/i,
    /\ballow (notifications|this|access)? ?to (continue|verify|confirm|prove|watch|play|download|access|see)/i,
    /\b(verify|confirm|prove) (that )?you(['’]re| are) (not a robot|human|over 18)[^.]{0,60}\ballow\b/i,
    /\bif you are (not a robot|over 18|human),? (click|press|tap) /i
  ];

  const TRICK_DOUBLE_NEGATIVE = /\b(uncheck|untick|deselect)[^.]{0,40}\b(not|don['’]t|do not)\b|\b(not|don['’]t|do not)\b[^.]{0,30}\b(not|un|don['’]t|opt[- ]?out|no longer)\b[^.]{0,30}\b(receive|want|wish|send|share|email)/i;

  // ---------- helpers ----------

  function finding(rule, category, severity, title, explain, advice, el, evidence) {
    return {
      rule: rule,
      category: category,
      severity: severity,
      title: title,
      explain: explain,
      advice: advice,
      evidence: evidence ? D.snippet(evidence, 160) : '',
      el: el || null
    };
  }

  function visibleAll(doc, sel) {
    return Array.from(doc.querySelectorAll(sel)).filter(D.isVisible);
  }

  function controlText(el) {
    return D.cleanText(D.textOf(el) || el.value || el.getAttribute('aria-label') || '');
  }

  /** Smallest visible elements whose own text matches – avoids flagging <body>. */
  function leafMatches(doc, tester, opts) {
    opts = opts || {};
    const maxLen = opts.maxLen || 400;
    const out = [];
    const nodes = doc.body ? doc.body.querySelectorAll('p,span,div,li,small,label,td,strong,em,b,h1,h2,h3,h4,h5,h6,button,a,section,footer,aside') : [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.closest('[data-snare-ui]')) continue;
      const t = D.textOf(el);
      if (!t || t.length > maxLen) continue;
      if (!tester(t)) continue;
      // keep only the deepest matching element
      let childMatches = false;
      const kids = el.children;
      for (let k = 0; k < kids.length; k++) {
        const kt = D.textOf(kids[k]);
        if (kt && kt.length <= maxLen && tester(kt)) { childMatches = true; break; }
      }
      if (childMatches) continue;
      if (!D.isVisible(el)) continue;
      out.push(el);
    }
    return out;
  }

  // ---------- rules ----------

  /** 1. Pre-checked consent / paid add-ons. */
  function prechecked(doc) {
    const out = [];
    visibleAll(doc, 'input[type=checkbox], input[type=radio]').forEach(function (cb) {
      if (!cb.checked && !cb.hasAttribute('checked')) return;
      const label = D.labelFor(cb);
      if (!label) return;
      if (cb.type === 'radio') {
        if (!MONEY_OPT_IN.test(label) || !/(protect|insur|warrant|premium|donat|membership|renew)/i.test(label)) return;
      } else if (!RISKY_OPT_IN.test(label)) return;
      if (cb.type === 'radio') {
        out.push(finding('preselected-upsell', 'dark-pattern', 'medium',
          'The pricier option was chosen for you',
          'The more expensive / auto-renewing plan is selected by default, so “just clicking Next” upgrades you.',
          'Compare the options and pick the one you actually want.',
          cb.closest('label') || cb.parentElement || cb, label));
        return;
      }
      const paid = MONEY_OPT_IN.test(label);
      const doubleNeg = TRICK_DOUBLE_NEGATIVE.test(label);
      out.push(finding(
        paid ? 'sneak-into-basket' : 'prechecked-consent',
        'dark-pattern',
        paid ? 'high' : 'medium',
        paid ? 'Paid extra is already selected for you' : 'Box is pre-ticked to opt you in',
        paid
          ? 'This option costs money (or starts a subscription) but was selected before you touched it. Most people never notice and end up paying.'
          : 'You were opted in by default. Laws like GDPR say consent must be an active choice — a pre-ticked box doesn’t count.',
        'Untick it unless you actually want it.' + (doubleNeg ? ' Read the label carefully — it’s worded with a double negative.' : ''),
        cb.closest('label') || cb.parentElement || cb,
        label
      ));
    });
    return out;
  }

  /** 2. Trick-question wording (double negatives) on unchecked boxes. */
  function trickQuestions(doc) {
    const out = [];
    visibleAll(doc, 'input[type=checkbox]').forEach(function (cb) {
      if (cb.checked) return; // already covered by prechecked
      const label = D.labelFor(cb);
      if (label && TRICK_DOUBLE_NEGATIVE.test(label)) {
        out.push(finding('trick-question', 'dark-pattern', 'medium',
          'Confusingly worded opt-out',
          'The label uses a double negative, so ticking the box may do the opposite of what you expect.',
          'Read it twice. Ask: “If I tick this, do I get emails or not?”',
          cb.closest('label') || cb.parentElement || cb, label));
      }
    });
    return out;
  }

  /** 3. Cookie banners where "Reject" is missing, hidden or visually demoted. */
  function cookieBanner(doc) {
    const out = [];
    const candidates = visibleAll(doc, 'div,section,aside,dialog,form,footer').filter(function (el) {
      const t = D.textOf(el);
      if (!t || t.length > 1500) return false;
      if (!/\bcookie|\bconsent\b|\btracking technologies\b/i.test(t)) return false;
      return el.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit]').length > 0;
    });
    // deepest container only
    const banners = candidates.filter(function (el) {
      return !candidates.some(function (o) { return o !== el && el.contains(o); });
    });
    banners.forEach(function (banner) {
      const ctrls = Array.from(banner.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit]')).filter(D.isVisible);
      const accept = ctrls.find(function (c) { return /\b(accept|agree|allow|got it|ok(ay)?|i understand|continue|yes)\b/i.test(controlText(c)) && !/\b(only|necessary|essential|reject|decline|deny)\b/i.test(controlText(c)); });
      const reject = ctrls.find(function (c) { return /\b(reject|decline|deny|refuse|disagree|no,? thanks|necessary only|only (necessary|essential)|essential only|opt out)\b/i.test(controlText(c)); });
      const manage = ctrls.find(function (c) { return /\b(manage|settings|preferences|customi[sz]e|options|more choices|learn more)\b/i.test(controlText(c)); });
      if (!accept) return;
      if (!reject) {
        out.push(finding('cookie-no-reject', 'dark-pattern', 'high',
          'No “Reject” button on the cookie banner',
          manage
            ? 'Accepting takes one click, but refusing is buried behind “' + D.snippet(controlText(manage), 30) + '”. Making “no” harder than “yes” is a classic consent dark pattern (and is non-compliant under GDPR/CNIL guidance).'
            : 'You can accept tracking in one click but there is no way to refuse.',
          'Look for “Manage”/“Settings” and switch everything off, or use a browser that blocks third-party cookies.',
          banner, D.textOf(accept)));
        return;
      }
      const wa = D.visualWeight(accept), wr = D.visualWeight(reject);
      const lowContrast = D.textContrast(reject) < 3;
      if (wa - wr >= 2 || lowContrast) {
        out.push(finding('cookie-asymmetry', 'dark-pattern', 'medium',
          '“Accept” is loud, “Reject” is quiet',
          'Both options exist, but “' + D.snippet(controlText(reject), 30) + '” is styled to be easy to miss' + (lowContrast ? ' (its text contrast is below 3:1)' : '') + ' while “' + D.snippet(controlText(accept), 30) + '” is the big obvious button. Regulators call this “interface interference”.',
          'The quiet option is usually the privacy-friendly one.',
          reject, 'Accept weight ' + wa.toFixed(1) + ' vs Reject weight ' + wr.toFixed(1)));
      }
    });
    return out;
  }

  /** 4. Guilt-trip decline buttons. */
  function confirmshaming(doc) {
    const out = [];
    visibleAll(doc, 'button,a,[role=button],input[type=button],input[type=submit],label,span,p').forEach(function (el) {
      const t = controlText(el);
      if (!t || t.length > 120) return;
      if (!CONFIRMSHAME.some(function (r) { return r.test(t); })) return;
      if (el.querySelector && Array.from(el.querySelectorAll('button,a,[role=button]')).some(function (k) { return CONFIRMSHAME.some(function (r) { return r.test(controlText(k)); }); })) return;
      out.push(finding('confirmshaming', 'dark-pattern', 'medium',
        'Guilt-trip wording on the “no” option',
        'Declining is phrased to make you feel bad (“' + D.snippet(t, 60) + '”). It’s designed to make saying no uncomfortable, not to inform you.',
        'Ignore the wording — saying no is a normal choice.', el, t));
    });
    return out;
  }

  /** 5. False urgency / scarcity. */
  function urgency(doc) {
    const out = [];
    const seen = new Set();
    URGENCY.forEach(function (u) {
      leafMatches(doc, function (t) { return u.re.test(t); }, { maxLen: 200 }).forEach(function (el) {
        if (seen.has(el)) return;
        seen.add(el);
        out.push(finding('false-urgency', 'dark-pattern', 'low',
          u.title,
          'Timers and “only 2 left!” messages push you to decide fast. Studies of shopping sites have found many of these counters are fake or reset on refresh.',
          'Reload the page or come back later — if the “deadline” resets, it was never real.',
          el, D.textOf(el)));
      });
    });
    return out;
  }

  /** 6. Hidden subscription / free-trial trap — especially when in fine print. */
  function trialTrap(doc) {
    const out = [];
    leafMatches(doc, function (t) { return TRIAL_TRAP.some(function (r) { return r.test(t); }); }, { maxLen: 500 }).forEach(function (el) {
      const fs = D.fontSizePx(el);
      const cr = D.textContrast(el);
      const hidden = fs < 12 || cr < 4.5;
      out.push(finding('hidden-subscription', 'dark-pattern', hidden ? 'high' : 'medium',
        hidden ? 'Subscription terms hidden in fine print' : 'This signs you up for recurring payments',
        'This text says you’ll be charged again automatically' +
          (hidden ? ', but it’s set in ' + (fs < 12 ? fs.toFixed(0) + 'px type' : '') + (fs < 12 && cr < 4.5 ? ' with ' : '') + (cr < 4.5 ? 'low contrast (' + cr.toFixed(1) + ':1, WCAG asks for 4.5:1)' : '') + ' — easy to miss.' : '.'),
        'Set a calendar reminder a few days before the trial ends, or use a virtual card with a spending limit.',
        el, D.textOf(el)));
    });
    return out;
  }

  /** 7. Drip pricing / surprise fees. */
  function hiddenCosts(doc) {
    const out = [];
    leafMatches(doc, function (t) { return HIDDEN_COST.test(t); }, { maxLen: 160 }).forEach(function (el) {
      out.push(finding('hidden-costs', 'dark-pattern', 'medium',
        'Extra fee added late in checkout',
        'Fees like “' + (D.textOf(el).match(HIDDEN_COST) || [''])[0] + '” that only appear at the end make the headline price look cheaper than it is (“drip pricing” — the US FTC now requires all-in prices for event tickets and hotel stays).',
        'Compare the final total, not the advertised price.', el, D.textOf(el)));
    });
    return out;
  }

  /** 8. Roach motel: easy to join, hard to leave. */
  function obstruction(doc) {
    const out = [];
    leafMatches(doc, function (t) { return OBSTRUCTION.some(function (r) { return r.test(t); }); }, { maxLen: 400 }).forEach(function (el) {
      out.push(finding('hard-to-cancel', 'dark-pattern', 'high',
        'Signing up is online, cancelling isn’t',
        'You can join with a click but have to phone or write to leave. In the US the FTC’s “click-to-cancel” principle and several state laws say cancelling should be as easy as signing up.',
        'Screenshot this text. If they won’t let you cancel online, your card issuer can block future charges.',
        el, D.textOf(el)));
    });
    return out;
  }

  /** 9. SECURITY: pages that coach you to click “Allow” on a real browser prompt. */
  function fakeAllowPrompt(doc) {
    const out = [];
    leafMatches(doc, function (t) { return FAKE_ALLOW.some(function (r) { return r.test(t); }); }, { maxLen: 300 }).forEach(function (el) {
      out.push(finding('fake-allow-prompt', 'security-by-design', 'high',
        'Page is coaching you to click “Allow”',
        'A real CAPTCHA or video never needs browser permissions. This is a well-known scam: clicking Allow gives the site permission to push notifications (often fake virus alerts and phishing links) straight to your desktop, even after you close the tab.',
        'Click Block. If you already allowed it, remove the site in your browser’s Settings → Privacy → Site settings → Notifications.',
        el, D.textOf(el)));
    });
    return out;
  }

  /** 10. SECURITY: password fields that can leak. */
  function insecureForms(doc) {
    const out = [];
    const loc = doc.location || { protocol: 'https:', hostname: '' };
    visibleAll(doc, 'input[type=password]').forEach(function (pw) {
      const form = pw.form || pw.closest('form');
      let action = form && form.getAttribute('action');
      let target = null;
      try { target = action ? new URL(action, doc.baseURI) : null; } catch (_) { target = null; }
      if (loc.protocol === 'http:' && !/^(localhost|127\.)/.test(loc.hostname)) {
        out.push(finding('password-over-http', 'security-by-design', 'high',
          'Password field on an unencrypted page',
          'This page isn’t using HTTPS, so anyone on the same Wi-Fi can read what you type.',
          'Don’t enter a password here. Try the https:// version of the site.', pw, 'Page protocol: http'));
      } else if (target && target.protocol === 'http:') {
        out.push(finding('password-posts-http', 'security-by-design', 'high',
          'Form sends your password unencrypted',
          'The page is secure, but the form submits to an http:// address, so the password travels in plain text.',
          'Don’t submit this form.', pw, 'Submits to ' + target.href));
      } else if (target && loc.hostname && target.hostname && target.hostname !== loc.hostname && !target.hostname.endsWith('.' + loc.hostname.split('.').slice(-2).join('.'))) {
        out.push(finding('password-cross-origin', 'security-by-design', 'medium',
          'Password is sent to a different website',
          'You’re on ' + loc.hostname + ' but this login form submits to ' + target.hostname + '. Sometimes that’s a legit login provider — it’s also exactly what phishing kits do.',
          'Check the address bar. If you didn’t expect a different site, don’t sign in.', pw, 'Submits to ' + target.hostname));
      }
    });
    return out;
  }

  /** 11. SECURITY: invisible frames/elements laid over the page (clickjacking). */
  function invisibleOverlays(doc) {
    const out = [];
    visibleAll(doc, 'iframe, div, a, button').forEach(function (el) {
      const s = D.style(el);
      if (!s) return;
      const op = parseFloat(s.opacity);
      const invisible = !isNaN(op) && op < 0.1;
      if (!invisible) return;
      const positioned = s.position === 'absolute' || s.position === 'fixed';
      const clickable = s.pointerEvents !== 'none';
      if (!positioned || !clickable) return;
      const isFrame = el.tagName === 'IFRAME';
      const hasLink = isFrame || el.tagName === 'A' || el.tagName === 'BUTTON' || el.querySelector('a,button,iframe');
      if (!hasLink) return;
      out.push(finding('invisible-overlay', 'security-by-design', 'high',
        isFrame ? 'Invisible frame placed over the page' : 'Invisible clickable layer over the page',
        'Something you can’t see is sitting on top of the page and will catch your click. This is how “clickjacking” works — you think you’re pressing Play, you’re actually pressing Like, Buy or Allow on something else.',
        'Leave the page. Don’t click around on it.', el, (isFrame ? 'iframe ' + (el.getAttribute('src') || '') : el.tagName.toLowerCase()) + ' · opacity ' + op));
    });
    return out;
  }

  /** 12. SECURITY: runtime events captured by hooks.js (permission prompts etc). */
  const PERMISSION_COPY = {
    notifications: ['Notification permission requested', 'push notifications'],
    geolocation: ['Location requested', 'your precise location'],
    camera: ['Camera/microphone requested', 'your camera or microphone'],
    microphone: ['Camera/microphone requested', 'your camera or microphone'],
    'clipboard-read': ['Clipboard read attempted', 'whatever is on your clipboard (passwords, 2FA codes…)'],
    'clipboard-write': ['Clipboard was overwritten', 'your clipboard'],
    'persistent-storage': ['Persistent storage requested', 'storage on your device']
  };

  function hookFindings(events) {
    const out = [];
    const seen = {};
    (events || []).forEach(function (e) {
      const key = e.kind + ':' + e.permission + ':' + !!e.userGesture;
      if (seen[key]) return;
      seen[key] = true;
      if (e.kind === 'permission') {
        const copy = PERMISSION_COPY[e.permission] || ['Permission requested', e.permission];
        if (e.userGesture) {
          if (e.permission === 'notifications' || e.permission === 'clipboard-read') {
            out.push(finding('permission-request', 'security-by-design', 'low', copy[0],
              'The site asked for ' + copy[1] + ' after you clicked something. That can be legitimate — just make sure the button you clicked actually said so.',
              'Only allow it if you know why this site needs it.', null, e.api));
          }
          return;
        }
        out.push(finding('permission-no-gesture', 'security-by-design', e.permission === 'notifications' || e.permission === 'clipboard-read' ? 'high' : 'medium',
          copy[0] + ' without you doing anything',
          'The site asked for ' + copy[1] + ' the moment the page loaded, before you interacted with it. Good sites ask in context (“Enable alerts for this order?”). Asking up-front relies on reflex-clicking.',
          'Choose Block. You can always enable it later from the address-bar padlock.', null, e.api + (e.at ? ' at ' + e.at + 'ms' : '')));
      } else if (e.kind === 'clipboard-hijack') {
        out.push(finding('clipboard-hijack', 'security-by-design', 'high',
          'Page changed what you copied',
          'When you copied text, the site silently replaced or added to it. This is used to swap crypto wallet addresses or sneak commands into things you paste into a terminal.',
          'Check what you paste before pressing Enter or Send.', null, e.api));
      } else if (e.kind === 'beforeunload-trap') {
        out.push(finding('exit-trap', 'dark-pattern', 'low',
          'Page tries to stop you leaving',
          'The site registered a “Are you sure you want to leave?” trap without any unsaved work to protect.',
          'You can safely leave.', null, e.api));
      }
    });
    return out;
  }

  /** 13. Terms of service clauses (only when the page looks like legal text). */
  function termsFindings(doc, force) {
    if (!force && !T.looksLikeTerms(doc)) return [];
    // Analyse block by block so each clause can point at its own paragraph.
    const blocks = Array.from(doc.body.querySelectorAll('p,li,dd,blockquote,td,div'))
      .filter(function (el) {
        if (el.closest('[data-snare-ui]')) return false;
        if (el.tagName === 'DIV' && el.querySelector('p,li,div,dd,blockquote,table')) return false;
        return D.textOf(el).length > 20 && D.isVisible(el);
      });
    const found = {};
    const out = [];
    blocks.forEach(function (el) {
      T.analyze(D.textOf(el)).forEach(function (c) {
        if (found[c.id]) return;
        found[c.id] = true;
        out.push(finding('tos-' + c.id, 'terms', c.severity, c.title, c.plain,
          'This is buried in the legal text. Decide if you’re OK with it before agreeing.', el, c.quote));
      });
    });
    // anything only visible across blocks (unusual markup) → page-wide finding
    T.analyze(D.textOf(doc.body)).forEach(function (c) {
      if (found[c.id]) return;
      out.push(finding('tos-' + c.id, 'terms', c.severity, c.title, c.plain,
        'This is buried in the legal text. Decide if you’re OK with it before agreeing.', null, c.quote));
    });
    return out;
  }

  const RULES = [prechecked, trickQuestions, cookieBanner, confirmshaming, urgency, trialTrap, hiddenCosts, obstruction, fakeAllowPrompt, insecureForms, invisibleOverlays];

  function dedupe(findings) {
    // One finding per (element, rule); page-level findings dedupe on evidence.
    const byEl = new Map();
    const seenText = new Set();
    return findings.filter(function (f) {
      if (f.el) {
        let rules = byEl.get(f.el);
        if (!rules) { rules = new Set(); byEl.set(f.el, rules); }
        if (rules.has(f.rule)) return false;
        rules.add(f.rule);
        return true;
      }
      const k = f.rule + '|' + f.evidence;
      if (seenText.has(k)) return false;
      seenText.add(k);
      return true;
    });
  }

  function score(findings) {
    const raw = findings.reduce(function (s, f) { return s + (SEVERITY_POINTS[f.severity] || 0); }, 0);
    // diminishing returns so one terrible page doesn't saturate instantly
    const s = Math.round(100 * (1 - Math.exp(-raw / 45)));
    const grade = s === 0 ? 'A' : s < 20 ? 'B' : s < 45 ? 'C' : s < 70 ? 'D' : 'F';
    return { score: s, grade: grade };
  }

  // ---------- honest reporting ----------
  // A grade only measures what Snare's current rules can see. "Nothing found"
  // must never read as "this page is safe", so every result carries a note
  // about what was checked and what this page hid from the checks.

  const CHECKED = [
    'Pre-ticked boxes and pre-selected upsells',
    'Cookie banners (Accept vs Reject)',
    'Guilt-trip, urgency and hidden-cost wording (English only)',
    'Subscription and cancellation traps',
    'Permission prompts, clipboard swaps and invisible overlays',
    'Password forms and where they send data',
    'Terms of Service clauses (on ToS pages)'
  ];

  function coverage(doc) {
    const blind = [];
    try {
      const lang = (doc.documentElement.getAttribute('lang') || '').trim().toLowerCase();
      if (lang && lang.indexOf('en') !== 0) {
        blind.push('This page is not in English, and Snare’s wording checks are English-only.');
      }
      let frames = 0;
      Array.prototype.forEach.call(doc.querySelectorAll('iframe'), function (f) {
        try { if (!f.contentDocument) frames++; } catch (e) { frames++; }
      });
      if (frames) blind.push(frames + ' embedded frame' + (frames > 1 ? 's' : '') + ' from other sites could not be read.');
      const pics = doc.querySelectorAll('canvas, img').length;
      if (pics) blind.push('Text inside images or canvas (' + pics + ' on this page) can’t be read.');
      let unlabeled = 0;
      Array.prototype.forEach.call(doc.querySelectorAll('button, [role="button"], a'), function (el) {
        if (!D.cleanText(D.textOf(el) || el.getAttribute('aria-label') || el.getAttribute('title') || '')) unlabeled++;
      });
      if (unlabeled) blind.push(unlabeled + ' button' + (unlabeled > 1 ? 's or links have' : ' or link has') + ' no readable label, so Snare can’t tell what ' + (unlabeled > 1 ? 'they do' : 'it does') + '.');
    } catch (e) { /* coverage is best-effort */ }
    blind.push('Brand-new or reworded tricks that no rule describes yet.');
    return { checked: CHECKED.slice(), notChecked: blind };
  }

  function gradeNote(findingCount) {
    return findingCount === 0
      ? 'Nothing matched Snare’s current checks. This grade reflects only what Snare can detect today. It does not mean the page has no dark patterns.'
      : 'Based only on what Snare’s current checks can detect. There may be more that Snare can’t see.';
  }

  function scan(doc, opts) {
    opts = opts || {};
    let findings = [];
    RULES.forEach(function (rule) {
      try { findings = findings.concat(rule(doc)); } catch (e) { /* a broken rule must never break the page */ }
    });
    findings = findings.concat(hookFindings(opts.hookEvents));
    findings = findings.concat(termsFindings(doc, opts.forceTerms));
    findings = dedupe(findings);
    const order = { high: 0, medium: 1, low: 2 };
    findings.sort(function (a, b) { return order[a.severity] - order[b.severity]; });
    const s = score(findings);
    const counts = { high: 0, medium: 0, low: 0 };
    findings.forEach(function (f) { counts[f.severity]++; });
    return { findings: findings, score: s.score, grade: s.grade, counts: counts, gradeNote: gradeNote(findings.length), coverage: coverage(doc) };
  }

  const api = { scan: scan, score: score, gradeNote: gradeNote, coverage: coverage, hookFindings: hookFindings, _rules: { prechecked: prechecked, trickQuestions: trickQuestions, cookieBanner: cookieBanner, confirmshaming: confirmshaming, urgency: urgency, trialTrap: trialTrap, hiddenCosts: hiddenCosts, obstruction: obstruction, fakeAllowPrompt: fakeAllowPrompt, insecureForms: insecureForms, invisibleOverlays: invisibleOverlays } };
  if (isNode) module.exports = api;
  else root.SnareEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
