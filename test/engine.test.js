const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const Engine = require('../src/engine/rules.js');
const Terms = require('../src/engine/terms.js');

function dom(html, url = 'https://shop.example/checkout') {
  return new JSDOM(`<!doctype html><html><head><title>t</title></head><body>${html}</body></html>`, { url }).window.document;
}
const rules = (r) => r.findings.map((f) => f.rule);

test('pre-ticked paid add-on is flagged as sneak-into-basket (high)', () => {
  const r = Engine.scan(dom('<label><input type="checkbox" checked> Add protection plan ($4.99/month)</label>'));
  const f = r.findings.find((x) => x.rule === 'sneak-into-basket');
  assert.ok(f);
  assert.equal(f.severity, 'high');
});

test('pre-ticked marketing consent is flagged, harmless pre-ticked box is not', () => {
  const r = Engine.scan(dom(`
    <label><input type="checkbox" checked> Send me marketing emails from partners</label>
    <label><input type="checkbox" checked> Remember me on this device</label>`));
  assert.deepEqual(rules(r), ['prechecked-consent']);
});

test('unticked opt-in is not flagged', () => {
  const r = Engine.scan(dom('<label><input type="checkbox"> Send me the newsletter</label>'));
  assert.equal(r.findings.length, 0);
  assert.equal(r.grade, 'A');
});

test('double-negative opt-out is a trick question', () => {
  const r = Engine.scan(dom('<label><input type="checkbox"> Uncheck this box if you do not want to not receive emails</label>'));
  assert.ok(rules(r).includes('trick-question'));
});

test('cookie banner without any reject option', () => {
  const r = Engine.scan(dom('<div id="c">We use cookies to improve your experience. <button>Accept all</button> <a href="#">Manage settings</a></div>'));
  assert.ok(rules(r).includes('cookie-no-reject'));
});

test('cookie banner with styled-down reject is asymmetric', () => {
  const r = Engine.scan(dom(`
    <div>We use cookies for ads.
      <button style="background:#000;color:#fff;font-size:18px;font-weight:700">Accept all</button>
      <a href="#" style="color:#ddd;font-size:11px">Reject all</a>
    </div>`));
  assert.ok(rules(r).includes('cookie-asymmetry'));
});

test('cookie banner with equal buttons passes', () => {
  const r = Engine.scan(dom(`
    <div>We use cookies.
      <button style="background:#000;color:#fff">Accept all</button>
      <button style="background:#000;color:#fff">Reject all</button>
    </div>`));
  assert.ok(!rules(r).some((x) => x.startsWith('cookie')));
});

test('confirmshaming decline link', () => {
  const r = Engine.scan(dom('<a href="#">No thanks, I prefer paying full price</a>'));
  assert.ok(rules(r).includes('confirmshaming'));
});

test('subscription in fine print is high severity', () => {
  const r = Engine.scan(dom('<p style="font-size:10px;color:#ccc">Free trial for 7 days, then $17.99/month. Automatically renews.</p>'));
  const f = r.findings.find((x) => x.rule === 'hidden-subscription');
  assert.equal(f.severity, 'high');
});

test('subscription stated clearly is medium, not high', () => {
  const r = Engine.scan(dom('<p style="font-size:16px;color:#111">Your plan automatically renews every month.</p>'));
  assert.equal(r.findings.find((x) => x.rule === 'hidden-subscription').severity, 'medium');
});

test('urgency, fees and phone-only cancel', () => {
  const r = Engine.scan(dom(`
    <span>Only 2 left in stock!</span>
    <div>Service fee $3.00</div>
    <p>To cancel, please call 1-800-000-0000.</p>`));
  const got = rules(r);
  assert.ok(got.includes('false-urgency'));
  assert.ok(got.includes('hidden-costs'));
  assert.ok(got.includes('hard-to-cancel'));
});

test('SECURITY: fake "click Allow" coaching', () => {
  const r = Engine.scan(dom('<div>Click Allow to verify you are not a robot</div>'));
  const f = r.findings.find((x) => x.rule === 'fake-allow-prompt');
  assert.equal(f.category, 'security-by-design');
  assert.equal(f.severity, 'high');
});

test('SECURITY: password form posting to http', () => {
  const r = Engine.scan(dom('<form action="http://evil.example/login"><input type="password"></form>'));
  assert.ok(rules(r).includes('password-posts-http'));
});

test('SECURITY: password field on http page', () => {
  const r = Engine.scan(dom('<form><input type="password"></form>', 'http://shop.example/'));
  assert.ok(rules(r).includes('password-over-http'));
});

test('SECURITY: password posting to another site, but same-site subdomain is fine', () => {
  const cross = Engine.scan(dom('<form action="https://login-shop.net/s"><input type="password"></form>'));
  assert.ok(rules(cross).includes('password-cross-origin'));
  const same = Engine.scan(dom('<form action="https://auth.shop.example/s"><input type="password"></form>'));
  assert.equal(same.findings.length, 0);
});

test('SECURITY: invisible positioned iframe (clickjacking)', () => {
  const r = Engine.scan(dom('<div style="position:relative"><button>Play</button><iframe style="position:absolute;opacity:0.01" src="about:blank"></iframe></div>'));
  assert.ok(rules(r).includes('invisible-overlay'));
});

test('SECURITY: permission requested without a user gesture vs with one', () => {
  const noGesture = Engine.hookFindings([{ kind: 'permission', permission: 'notifications', api: 'Notification.requestPermission()', userGesture: false }]);
  assert.equal(noGesture[0].rule, 'permission-no-gesture');
  assert.equal(noGesture[0].severity, 'high');
  const withGesture = Engine.hookFindings([{ kind: 'permission', permission: 'geolocation', api: 'x', userGesture: true }]);
  assert.equal(withGesture.length, 0);
});

test('SECURITY: clipboard hijack event', () => {
  const f = Engine.hookFindings([{ kind: 'clipboard-hijack', permission: 'clipboard-write', api: 'copy' }]);
  assert.equal(f[0].rule, 'clipboard-hijack');
});

test('hidden elements are ignored', () => {
  const r = Engine.scan(dom('<div style="display:none"><label><input type="checkbox" checked> Add insurance ($9)</label></div>'));
  assert.equal(r.findings.length, 0);
});

test('terms analyzer finds buried clauses and respects "we do not sell"', () => {
  const found = Terms.analyze('Any dispute will be resolved by binding individual arbitration. You waive any right to participate in a class action. We may share your personal information with advertising partners.').map((c) => c.id);
  assert.deepEqual(found.sort(), ['class-action-waiver', 'forced-arbitration', 'sell-data']);
  assert.equal(Terms.analyze('We do not sell your personal information to third parties.').length, 0);
});

test('a clean result never claims the page is safe', () => {
  const r = Engine.scan(dom('<html lang="fr"><body><p>Bonjour</p><button></button><img src="x.png"></body></html>'));
  assert.equal(r.findings.length, 0);
  assert.equal(r.grade, 'A');
  assert.match(r.gradeNote, /does not mean the page has no dark patterns/);
  assert.ok(r.coverage.checked.length > 0);
  const blind = r.coverage.notChecked.join(' ');
  assert.match(blind, /not in English/);
  assert.match(blind, /images or canvas/);
  assert.match(blind, /no readable label/);
  assert.match(blind, /reworded tricks/);
});

test('a result with findings says it may be incomplete', () => {
  const r = Engine.scan(dom('<label><input type="checkbox" checked> Send me marketing emails from partners</label>'));
  assert.match(r.gradeNote, /There may be more/);
});

test('score is 0/A for a clean page and grows with severity', () => {
  assert.deepEqual(Engine.score([]), { score: 0, grade: 'A' });
  const many = Array.from({ length: 6 }, () => ({ severity: 'high' }));
  assert.equal(Engine.score(many).grade, 'F');
});

test('demo checkout page trips every major rule family', () => {
  const html = fs.readFileSync(path.join(__dirname, '../demo/index.html'), 'utf8');
  const doc = new JSDOM(html, { url: 'https://demo.example/' }).window.document;
  const got = new Set(rules(Engine.scan(doc)));
  for (const r of ['sneak-into-basket', 'prechecked-consent', 'trick-question', 'cookie-asymmetry', 'confirmshaming', 'false-urgency', 'hidden-subscription', 'hidden-costs', 'hard-to-cancel', 'fake-allow-prompt', 'password-posts-http', 'invisible-overlay']) {
    assert.ok(got.has(r), 'missing ' + r + ' — got ' + [...got].join(', '));
  }
});

test('demo terms page surfaces all clause types', () => {
  const html = fs.readFileSync(path.join(__dirname, '../demo/terms.html'), 'utf8');
  const doc = new JSDOM(html, { url: 'https://demo.example/terms' }).window.document;
  const got = rules(Engine.scan(doc)).filter((r) => r.startsWith('tos-'));
  assert.equal(got.length, Terms.CLAUSES.length, got.join(', '));
});
