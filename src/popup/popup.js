const SEV = { high: 'High risk', medium: 'Watch out', low: 'Heads up' };
const CAT = { 'dark-pattern': 'Dark pattern', 'security-by-design': 'Security trap', terms: 'Fine print' };
const GRADE_COLOR = { A: '#1E9E5A', B: '#5BAA3D', C: '#F59E0B', D: '#EA6A2B', F: '#E5484D' };

const $ = (id) => document.getElementById(id);
let tabId = null;

function send(msg) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(res);
    });
  });
}

function render(r) {
  if (!r) {
    $('headline').textContent = 'Can’t scan this page';
    $('sub').textContent = 'Browser pages (chrome://, the Web Store) are off-limits to extensions. Try a regular website.';
    $('show').disabled = $('terms').disabled = true;
    return;
  }
  const n = r.findings.length;
  $('grade').textContent = r.grade;
  $('ring').style.setProperty('--p', Math.max(r.score, 4));
  $('ring').style.setProperty('--c', GRADE_COLOR[r.grade]);
  $('headline').textContent = n ? `${n} thing${n > 1 ? 's' : ''} to watch on this page` : 'Nothing matched Snare’s checks';
  $('sub').textContent = n
    ? `Risk ${r.score}/100 · ${r.counts.high} high · ${r.counts.medium} medium · ${r.counts.low} low`
    : 'Grade A from Snare’s current checks only.';
  $('note').textContent = r.gradeNote || '';
  $('note').hidden = !r.gradeNote;
  if (r.coverage) {
    const fill = (id, items) => {
      $(id).innerHTML = '';
      items.forEach((t) => { const li = document.createElement('li'); li.textContent = t; $(id).appendChild(li); });
    };
    fill('checked', r.coverage.checked);
    fill('blind', r.coverage.notChecked);
    $('scope').hidden = false;
    $('scope').open = !n;
  }

  const list = $('list');
  list.innerHTML = '';
  if (!n) {
    list.innerHTML = '<li class="empty">Tip: open a checkout, sign-up or cookie banner and scan again.</li>';
    return;
  }
  r.findings.forEach((f, i) => {
    const li = document.createElement('li');
    li.className = 'item';
    li.tabIndex = 0;
    li.style.setProperty('--c', `var(--${f.severity})`);
    li.innerHTML = `<span class="dot"></span><div><div class="t"></div><div class="m"></div><div class="e"></div></div>`;
    li.querySelector('.t').textContent = f.title;
    li.querySelector('.m').textContent = `${SEV[f.severity]} · ${CAT[f.category] || f.category}${f.onPage ? '' : ' · page-wide'}`;
    li.querySelector('.e').textContent = `${f.explain} — ${f.advice}`;
    const open = () => {
      li.classList.toggle('open');
      if (f.onPage) send({ type: 'snare:focus', index: i });
    };
    li.addEventListener('click', open);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    list.appendChild(li);
  });
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab && tab.id;
  chrome.storage.sync.get({ autoHighlight: false }, (s) => { $('auto').checked = s.autoHighlight; });
  render(await send({ type: 'snare:get' }));
}

$('show').addEventListener('click', async () => render(await send({ type: 'snare:scan', show: true })));
$('terms').addEventListener('click', async () => render(await send({ type: 'snare:scan', show: true, forceTerms: true })));
$('auto').addEventListener('change', (e) => chrome.storage.sync.set({ autoHighlight: e.target.checked }));

init();
