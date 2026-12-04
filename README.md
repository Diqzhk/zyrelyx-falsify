# FALSIFY

**Multi-agent claim verification for technical and statistical claims — with citations that are verified deterministically, character for character.**

Most "fact-checking" demos are an LLM debating itself in prose. The quotes can be
invented, the numbers rounded into different claims, and the verdict is whatever
the model felt like saying. Falsify is built around the opposite contract:

> **A citation is shown only if the quoted span is an exact substring of the
> source text it claims to come from. Anything that cannot be verified is
> flagged UNVERIFIED — never dressed up.**

## What it does

Paste a technical/statistical claim — a benchmark boast, a viral chart caption,
a line from a paper abstract — and a four-agent pipeline takes it apart:

1. **Planner** — decomposes the claim into atomic, independently checkable sub-claims.
2. **Researchers** (parallel, one per sub-claim) — retrieve candidate source
   sentences and run every one through the **span-verification gate**:
   `verifySpan(span, sourceText)` = exact substring match (after whitespace
   normalisation). Failing spans are dropped automatically.
3. **Skeptic** — hunts the ways claims lie without lying outright:
   explicit denials in the source, polarity swaps ("top 10%" vs "bottom 10%"),
   unit traps (% vs *percentage points*), false "X beats Y" comparisons
   (it extracts both scores and compares them), numbers that appear nowhere in
   the sources, certainty overreach against base rates, and correlation
   upgraded to causation.
4. **Synthesizer** — composes the verdict (**supported / refuted / unclear**)
   plus an *evidence-coverage* confidence: the share of atomic sub-claims that
   were resolved by verified evidence. Sub-claims with no evidence are listed
   as **UNVERIFIED**, in the open.

The agent graph lights up live as each stage works, including skeptic flags
and fallbacks — what you see in the demo is the real pipeline state.

## Three modes

| Mode | How it works | Needs |
|---|---|---|
| **Preset / offline** (default) | Full pipeline against a curated corpus of abridged source snapshots. Fully deterministic: same claim, same verdict, every run. This is the demo path. | Nothing — no network, no key |
| **Live** | Sub-claims are searched against the live **Wikipedia API**; fetched extracts become a dynamic corpus and pass through the *same* skeptic, synthesizer and span gate. | Network |
| **Live + Gemini (BYO key)** | Your own Gemini API key additionally powers the Planner (model-proposed sub-claim split). The key is held in memory only and sent only to Google. Verification stays deterministic regardless of what the model proposes. | Your Gemini API key |

If live fetching fails (network, quota, bad key), the app says so plainly and
degrades to the offline corpus — it never silently pretends a live check
happened.

## Eval tab — measured, not asserted

The in-app eval runs **both engines live** over 10 curated tricky claims and
scores them against ground-truth labels:

- **Falsify** (full pipeline): **10/10 (100%)** at time of writing.
- **Single-shot baseline** (naive single-pass matcher — the honest stand-in
  for one LLM answer with no evidence gate): **4/10 (40%)**.

The traps: a polarity swap, a cherry-picked benchmark subset presented as a
full-benchmark score, percentage-points-vs-percent, a base-rate fallacy,
correlation-as-causation, and survivorship bias. Nothing in the eval tab is
hard-coded; press the button and both engines actually run. The audit trail
exports to JSON or Markdown.

## Run it locally

No build step, no dependencies.

```bash
node server.mjs 8377          # or: npm run serve
# open http://localhost:8377/
```

Any static file server works too (`python3 -m http.server`, etc.) — the app is
a static SPA (`index.html` + `js/` + `styles.css`).

## Tests

```bash
npm test                      # node --test tests/core.test.mjs
```

30 tests covering: the span gate (exact match, altered-number rejection,
fabricated-quote rejection), the planner split, % vs percentage-points
extraction, all six preset verdicts, all eval rows (Falsify ≥ 9/10 required,
and strictly better than baseline), edge cases (empty / whitespace / non-string
/ overlong claims, no-source claims, contradictory sources surfacing a
conflict, single-document nuance *not* misreported as a conflict), determinism
(same input → same output), and the invariant that **every evidence span in
every result passes `verifySpan` against its source document**.

## Architecture

```
index.html / styles.css     static SPA shell, three tabs (Verify · Eval · Sources)
js/data.js                  curated offline corpus, preset claims, eval set (with trap notes)
js/core.js                  deterministic engine: planner, researchers, skeptic,
                            synthesizer, span gate, naive baseline, eval scorer
js/gemini.js                live mode: optional Gemini planning (BYO key) +
                            Wikipedia-API dynamic corpus, same core functions
js/app.js                   UI: live agent graph, result rendering, localStorage
                            result cache, audit export (JSON / Markdown)
worker/proxy.js             Cloudflare Worker edge proxy: /fetch?url= with CORS
                            + 10-minute edge cache, for arbitrary source URLs
server.mjs                  zero-dependency static server for local runs
tests/core.test.mjs         node:test suite (see above)
```

Design notes:

- **The gate is the product.** Live mode reuses `analyzeSubclaim` and
  `aggregateResults` from `core.js` verbatim — a model can *propose*, but only
  the deterministic gate can *dispose*. A Gemini-proposed span that does not
  substring-match the fetched page text is dropped, exactly like an offline one.
- **Offline-first honesty.** The curated corpus snapshots are abridged texts
  written for this demo, each labelled with the real publication it summarises
  (see the Sources tab). Verification is always against the snapshot text
  actually stored/fetched — quotes are never generated from memory.
- **Caching.** Identical offline claims are served from a versioned
  localStorage cache (the engine is deterministic, so a cached verdict is the
  verdict); the edge proxy caches fetched pages for 10 minutes.
- **Known limits.** The offline skeptic is a transparent rule system, not a
  general NLI model — it is deliberately conservative (weak evidence ⇒
  "unverified", not "supported"). Live mode's source pool is Wikipedia, which
  suits well-known claims; niche paper claims need the proxy path and primary
  PDFs, which is the documented next step, not a hidden gap.

## Third-party disclosures

- **Wikipedia API** (live mode source fetching) — content under CC BY-SA,
  attributed per-article in the UI with links to the original pages.
- **Google Gemini API** (optional, live planning only) — used solely with a
  user-supplied API key; no key is bundled or provided by this project.
- **Curated corpus snapshots** (`js/data.js`) — short abridged summaries
  written by the author for this demo, each naming and linking its source
  publication (OpenAI GPT-4 Technical Report, arXiv:2303.08774; Vaswani et
  al. 2017, arXiv:1706.03762; Bitcoin whitepaper; Annals of Internal
  Medicine 2022; NASA GISS GISTEMP; plus clearly-labelled illustrative
  snapshots). No third-party text is reproduced beyond short factual figures.
- **No third-party code** — the app is dependency-free vanilla JS/HTML/CSS;
  the test suite uses Node's built-in `node:test`.
- Fonts/icons: system font stack and Unicode glyphs only; nothing embedded.

## Hackathon provenance

Built entirely inside the Zyrelyx Global AI Hackathon sprint window
(1 Dec 2026 12:00 WIB – 7 Dec 2026 12:00 WIB) by a solo entrant. Concept
("Falsify") locked before the window opened; no core code predates the sprint.

## License

MIT — see [LICENSE](LICENSE).
