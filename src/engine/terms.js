/*
 * Snare — Terms of Service / Privacy Policy reader.
 * Finds the clauses people most often agree to without noticing and
 * rewrites each one in plain language.
 */
(function (root) {
  'use strict';

  const D = (typeof module !== 'undefined' && module.exports) ? require('./dom-utils.js') : root.SnareDom;

  // Each clause: patterns that must match (any), optional "unless" patterns that
  // cancel a match (e.g. an explicit opt-out), and the plain-language translation.
  const CLAUSES = [
    {
      id: 'forced-arbitration',
      severity: 'high',
      title: 'You give up the right to go to court',
      plain: 'Disputes go to a private arbitrator the company picks a process for, not a judge or jury. Arbitration is usually confidential and very hard to appeal.',
      any: [/\bbinding (individual )?arbitration\b/i, /\bresolved (exclusively )?(by|through) arbitration\b/i, /\bagree to arbitrate\b/i],
      unless: []
    },
    {
      id: 'class-action-waiver',
      severity: 'high',
      title: 'You can’t join a class action',
      plain: 'If the company wrongs thousands of users in a small way each, you can only sue alone — which is rarely worth it. This is how small harms stay unpunished.',
      any: [/\bclass[- ]action waiver\b/i, /\bwaive (any|your)? ?(right|ability) to (participate in|bring|join) (a )?class/i, /\bnot (as|act as) a (plaintiff or )?class (member|representative)\b/i, /\bon an individual basis(,)? (and )?not (on a|in a|as a) class/i],
      unless: []
    },
    {
      id: 'auto-renewal',
      severity: 'high',
      title: 'It renews and charges you automatically',
      plain: 'Your plan keeps billing you until you actively cancel. Note when the renewal date is and how to cancel before you sign up.',
      any: [/\bautomatically renew/i, /\bauto[- ]?renew/i, /\brenew(s)? (automatically|until (you )?cancel)/i, /\brecurring (charge|billing|payment)/i, /\bwill be charged (on a )?(monthly|annual|recurring)/i, /\bunless you cancel\b/i],
      unless: []
    },
    {
      id: 'sell-data',
      severity: 'high',
      title: 'Your data may be sold or shared for advertising',
      plain: 'Your personal information can be passed to other companies (advertisers, data brokers, “partners”) who can use it for their own purposes.',
      any: [/\bsell (your )?(personal )?(information|data)\b/i, /\bshare (your )?(personal )?(information|data) with (our )?([\w-]+ ){0,2}(third[- ]part(y|ies)|partners|advertisers|affiliates)/i, /\b(third[- ]party|partner) (advertis|marketing)/i, /\bdata brokers?\b/i],
      unless: [/\b(we )?(do not|don['’]t|never) (sell|share)\b/i]
    },
    {
      id: 'unilateral-changes',
      severity: 'medium',
      title: 'They can change the rules without really telling you',
      plain: 'The company can rewrite these terms whenever it wants, and simply continuing to use the service counts as you agreeing.',
      any: [/\b(we )?(may|can|reserve the right to) (modify|change|update|amend) (these|this|the) (terms|agreement|policy)[^.]{0,80}(at any time|without (prior )?notice|sole discretion)/i, /\bcontinued use[^.]{0,60}(constitutes|means|signifies) (your )?(acceptance|agreement)/i],
      unless: []
    },
    {
      id: 'content-license',
      severity: 'medium',
      title: 'They get broad rights to what you upload',
      plain: 'Anything you post can be copied, modified and used by the company (and often passed on to others), possibly forever and without paying you.',
      any: [/\b(perpetual|irrevocable|worldwide|royalty[- ]free)[^.]{0,80}licen[cs]e\b/i, /\blicen[cs]e[^.]{0,60}(perpetual|irrevocable|sublicensable|transferable)/i],
      unless: []
    },
    {
      id: 'indefinite-retention',
      severity: 'medium',
      title: 'They may keep your data indefinitely',
      plain: 'There’s no clear deadline for deleting your information, even after you close your account.',
      any: [/\bretain[^.]{0,80}(indefinitely|as long as (we|necessary)|for an? (unlimited|indefinite))/i, /\b(even )?after (you )?(delete|close|terminate) (your )?account[^.]{0,80}(retain|keep|store)/i],
      unless: []
    },
    {
      id: 'termination-at-will',
      severity: 'low',
      title: 'They can shut your account down for any reason',
      plain: 'Your account (and anything you paid for or stored in it) can be suspended or deleted without a reason or warning.',
      any: [/\b(terminate|suspend)[^.]{0,60}(at any time|for any reason|without (prior )?notice|sole discretion)/i],
      unless: []
    },
    {
      id: 'no-refunds',
      severity: 'low',
      title: 'No refunds',
      plain: 'Money you pay is non-refundable, including partial months if you cancel early.',
      any: [/\bnon[- ]?refundable\b/i, /\bno refunds?\b/i, /\ball (sales|payments|fees) are final\b/i],
      unless: []
    },
    {
      id: 'liability-cap',
      severity: 'low',
      title: 'Their responsibility is capped at almost nothing',
      plain: 'If the service causes you harm (e.g. a data breach), the most they agree to owe you is tiny — often what you paid in the last few months or a fixed small amount.',
      any: [/\b(liability|liable)[^.]{0,120}\b(exceed|limited to)\b[^.]{0,60}(\$|USD|€|£|amount (you )?paid)/i],
      unless: []
    }
  ];

  /**
   * analyze(text) → [{ id, severity, title, plain, quote }]
   * One entry per clause type (first, most specific sentence wins).
   */
  function analyze(text) {
    const out = [];
    const sents = D.sentences(text || '');
    CLAUSES.forEach(function (c) {
      for (let i = 0; i < sents.length; i++) {
        const s = sents[i];
        if (!c.any.some(function (r) { return r.test(s); })) continue;
        if (c.unless.some(function (r) { return r.test(s); })) continue;
        out.push({ id: c.id, severity: c.severity, title: c.title, plain: c.plain, quote: D.snippet(s, 260), sentence: s });
        break;
      }
    });
    return out;
  }

  /** Heuristic: does this page look like legal terms / a privacy policy? */
  function looksLikeTerms(doc) {
    const head = ((doc.title || '') + ' ' + Array.from(doc.querySelectorAll('h1,h2')).slice(0, 4).map(D.textOf).join(' ')).toLowerCase();
    return /(terms|conditions|privacy|user agreement|eula|legal|subscription agreement|cookie policy)/.test(head);
  }

  const api = { analyze: analyze, looksLikeTerms: looksLikeTerms, CLAUSES: CLAUSES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SnareTerms = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
