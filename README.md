# Snare — Dark Pattern & Design-Risk Scanner

**A Chrome extension that reads a page the way a skeptical UX designer would, and tells you, in plain language, where the design is working against you.**

**[Try the live demo →](https://noor-fatima-khb.github.io/Snare/)**

Snare flags two kinds of problem:

| | What it is | Examples |
|---|---|---|
| **Dark patterns** | Interface choices that nudge you into decisions you didn’t mean to make | pre-ticked add-ons, “Accept” huge / “Reject” tiny, guilt-trip “No thanks, I hate saving money”, subscriptions hidden in 10px grey text, fake countdown timers, phone-only cancellation |
| **Security traps created by design** | Interface choices that trick you into weakening your own security | “Click **Allow** to prove you’re not a robot” (notification-spam scams), permission prompts fired before you’ve touched the page, invisible iframes laid over buttons (clickjacking), password forms that post over `http://` or to another domain, copy handlers that swap what you copied |
| **Fine print** | Clauses in Terms/Privacy pages people agree to without reading | forced arbitration, class-action waivers, auto-renewal, data sold to “partners”, perpetual content licences, “we can change these terms without notice” |

Every finding comes with **what it is**, **why it matters**, and **what to do**, pinned directly on the element that caused it.

![Snare highlighting a fictional checkout page](docs/demo-checkout.png)

---

## Try it in 10 seconds (no install)

Open **`demo/index.html`** in a browser and click **Scan this page**. It runs the exact engine the extension ships, against “Loopflix”, a fictional checkout built with 15+ deliberate dark patterns.

`demo/terms.html` does the same for a Terms of Service page.

> Live demo: **[noor-fatima-khb.github.io/Snare](https://noor-fatima-khb.github.io/Snare/)**

## Install the extension

1. `git clone` this repo
2. Go to `chrome://extensions` → turn on **Developer mode**
3. **Load unpacked** → select the repo folder
4. Visit any checkout, sign-up flow or cookie banner. The toolbar badge shows how many issues Snare found; click it to see them and **Highlight on page**.

<img src="docs/popup.png" width="340" alt="Snare popup">

## How it works

```
                 page loads
                     │
   ┌─────────────────┴─────────────────┐
   │ hooks.js  (MAIN world, doc_start) │  wraps Notification / geolocation / getUserMedia /
   │                                   │  clipboard APIs; records whether a real user gesture
   └─────────────────┬─────────────────┘  was active (navigator.userActivation). Never blocks.
                     │ postMessage
   ┌─────────────────┴─────────────────┐
   │ content.js  (isolated world)      │  debounced re-scan on DOM mutations
   │   └─ SnareEngine.scan(document)   │  (cookie banners & checkout steps appear late)
   └─────────────────┬─────────────────┘
          ┌──────────┴──────────┐
   overlay.js (Shadow DOM)    background.js
   pins + tooltips + panel    toolbar badge colour = grade
```

The engine (`src/engine/`) is plain JavaScript with **no extension APIs**, so the same code runs in the extension, on the demo page, and in Node tests via jsdom.

### What the rules actually check

| Rule | Signal used |
|---|---|
| `sneak-into-basket` / `prechecked-consent` | checked boxes whose label mentions money, renewal, protection plans, partners, marketing |
| `preselected-upsell` | the pricier / auto-renewing radio option selected by default |
| `trick-question` | double-negative labels (“uncheck if you do **not** want to **not** receive…”) |
| `cookie-no-reject` / `cookie-asymmetry` | finds the consent banner, pairs Accept vs Reject, compares a **visual-weight score** (fill, font size, weight, on-screen area, link-vs-button, WCAG contrast) |
| `confirmshaming` | guilt phrasing on decline controls |
| `hidden-subscription` | renewal / “then $X/month” language; escalates to **high** when the text is < 12px or below 4.5:1 contrast |
| `false-urgency`, `hidden-costs`, `hard-to-cancel` | timers, scarcity counters, late fees, phone/mail-only cancellation |
| `fake-allow-prompt` | page copy coaching you to press “Allow” |
| `permission-no-gesture` | permission APIs called with no active user activation (from runtime hooks) |
| `clipboard-hijack` | a `copy` handler writes something other than the selection |
| `password-over-http` / `-posts-http` / `-cross-origin` | page protocol and form `action` target vs current site |
| `invisible-overlay` | positioned, clickable iframes/links with opacity < 0.1 |
| `tos-*` | 10 clause detectors, analysed paragraph-by-paragraph so each one is pinned to its source |

Scoring: high = 18, medium = 9, low = 4 points, passed through `100·(1 − e^(−x/45))` so one terrible page doesn’t instantly hit 100, then mapped to a grade A–F.

**A grade is not a safety certificate.** It only measures what Snare’s current rules can detect. Every result says so: an A reads *“Nothing matched Snare’s current checks… It does not mean the page has no dark patterns,”* and every scan lists what was checked and what this particular page hid from the checks (non-English text, text inside images, unlabeled buttons, cross-site frames, brand-new tricks).

## Design decisions

- **Plain language first.** Findings are written for the person being manipulated, not for a compliance auditor: *“You can’t join a class action”* instead of *“Class action waiver detected (§6)”*.
- **Never break the page.** Each rule runs in its own `try/catch`; hooks observe and pass through, they never block a call.
- **Privacy.** Only `storage` permission. No network requests, no analytics. Pages are analysed locally and nothing leaves the browser.
- **Overlay isolation.** The UI lives in a Shadow DOM so the page’s CSS can’t restyle it (and Snare can’t restyle the page).
- **Accessible.** Keyboard-navigable panel and popup, visible focus rings, ARIA labels, and colour is never the only signal (every finding is labelled High / Watch out / Heads up).

## Development

```bash
npm install
npm test        # 25 tests: every rule, both demo pages, scoring, honest grading
```

Add a rule: write a function `(document) → finding[]` in `src/engine/rules.js`, add it to `RULES`, add a test.

## Limitations (honest list)

- Heuristic and English-only. It will miss well-disguised patterns and occasionally flag something benign. A flag is a prompt to look closer, not a verdict.
- The visual-weight comparison needs a real layout, so a few checks are less precise in jsdom than in the browser.
- Cross-origin iframes (e.g. some third-party consent managers) can’t be read by a content script.

## Background reading

- Brignull, *Deceptive Patterns* — the original taxonomy (deceptive.design)
- Mathur et al., *Dark Patterns at Scale: Findings from a Crawl of 11K Shopping Websites* (CSCW 2019)
- US FTC staff report, *Bringing Dark Patterns to Light* (2022)
- CJEU, *Planet49* (C-673/17, 2019): a pre-ticked box is not valid consent
- EU Digital Services Act, Article 25: online platforms may not use deceptive interface design

## License

MIT
