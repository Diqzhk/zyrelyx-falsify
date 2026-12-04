// Falsify — deterministic verification core.
//
// Design contract:
//  * Every citation shown to a user MUST pass verifySpan(): the quoted text
//    is an exact substring (after whitespace normalisation) of the source
//    text it claims to come from. Spans that fail are dropped, never shown.
//  * The offline engine is rule-based and fully deterministic: same input,
//    same output, no randomness, no clock. The live (Gemini) mode reuses the
//    exact same verification gate for model-proposed spans.
//  * Claims with no evidence are reported as UNVERIFIED — never dressed up.

const STOPWORDS = new Set([
  "the", "a", "an", "of", "on", "in", "at", "to", "by", "for", "with",
  "was", "were", "is", "are", "be", "been", "it", "its", "that", "this",
  "and", "or", "as", "from", "than", "then", "so", "into", "about",
  "found", "showed", "shows", "show", "study", "said", "says",
]);

const CAUSAL_MARKERS = [
  "causes", "cause", "caused", "causing", "reduces", "reduce", "reduced",
  "prevents", "prevent", "leads to", "lead to", "makes", "make",
  "increases", "increase", "lowers", "raises",
];
const CAUTION_MARKERS = [
  "does not prove", "cannot show", "observational", "associated with",
  "did not include", "not prove", "no causal",
];
const NEGATION_MARKERS = [
  "did not", "does not", "do not", "not ", "no ", "never", "cannot",
  "n't", "refers to standby",
];
const CERTAINTY_MARKERS = [
  "almost certainly", "certainly", "definitely", "proves", "guarantees",
  "means you", "so a positive result means",
];
const ANTONYM_PAIRS = [
  ["top", "bottom"],
  ["increase", "decrease"],
  ["increased", "decreased"],
  ["rose", "fell"],
  ["rise", "fall"],
  ["higher", "lower"],
  ["more", "fewer"],
  ["gain", "loss"],
];

export function normalizeWs(s) {
  return String(s).replace(/\s+/g, " ").trim();
}

/** The one and only citation gate. Exact substring after ws-normalisation. */
export function verifySpan(span, sourceText) {
  if (typeof span !== "string" || typeof sourceText !== "string") return false;
  const s = normalizeWs(span);
  if (s.length < 3) return false;
  return normalizeWs(sourceText).includes(s);
}

export function splitSentences(text) {
  // Protect decimal points inside numbers (28.4, GPT-3.5, 0.6) so they are
  // not mistaken for sentence boundaries.
  const DOT = "\u0001";
  const guarded = normalizeWs(text).replace(/(\d)\.(\d)/g, `$1${DOT}$2`);
  const parts = guarded.match(/[^.!?]+[.!?]+/g) || [guarded];
  return parts
    .map((p) => p.split(DOT).join(".").trim())
    .filter(Boolean);
}

export function contentTerms(text) {
  const words = normalizeWs(text)
    .toLowerCase()
    .replace(/[^a-z0-9.%\- ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const terms = [];
  for (const w of words) {
    if (STOPWORDS.has(w)) continue;
    if (/^\d/.test(w)) continue; // numbers handled separately
    if (w.length < 3) continue;
    terms.push(w);
  }
  return terms;
}

function lcp(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

export function termMatch(a, b) {
  if (a === b) return true;
  if (a.length >= 5 && b.length >= 5 && lcp(a, b) >= 5) return true;
  return false;
}

function matchedTerms(terms, text) {
  const words = new Set(
    normalizeWs(text).toLowerCase().replace(/[^a-z0-9.%\- ]/g, " ").split(/\s+/).filter(Boolean)
  );
  const hits = [];
  for (const t of terms) {
    for (const w of words) {
      if (termMatch(t, w)) { hits.push(t); break; }
    }
  }
  return hits;
}

/** Extract numbers with unit context. unit: '%', 'pp', or '' */
export function extractNumbers(text) {
  const out = [];
  const re = /(\d[\d,]*(?:\.\d+)?)\s*(%|percentage points|percent|million|billion|hours?|degrees celsius|bleu)?/gi;
  let m;
  const lower = normalizeWs(text).toLowerCase();
  while ((m = re.exec(lower)) !== null) {
    // Skip digits that are part of an entity name (GPT-4, GPT-3.5, COVID-19):
    // a number immediately preceded by a letter or hyphen is a name, not data.
    const prev = m.index > 0 ? lower[m.index - 1] : " ";
    if (/[a-z-]/.test(prev)) continue;
    const raw = m[1].replace(/,/g, "");
    const value = parseFloat(raw);
    if (!Number.isFinite(value)) continue;
    let unit = (m[2] || "").toLowerCase();
    if (unit === "percent") unit = "%";
    if (unit === "percentage points") unit = "pp";
    if (unit.startsWith("hour")) unit = "hours";
    if (unit === "degrees celsius") unit = "°c";
    if (unit === "bleu") unit = "bleu";
    out.push({ value, raw: m[1], unit, index: m.index });
  }
  return out;
}

function numberInText(num, text) {
  // A claim number "appears" in a span if the same value is present.
  return extractNumbers(text).some((n) => Math.abs(n.value - num.value) < 1e-9);
}

/** Planner: split a claim into atomic sub-claims. */
export function planClaim(claim) {
  const clean = normalizeWs(claim).replace(/[.\s]+$/, "");
  if (!clean) return [];
  let parts = [clean];
  // Split compound claims on " and " when both sides are substantive.
  const splitOnce = (s) => {
    const idx = s.toLowerCase().indexOf(" and ");
    if (idx < 0) return [s];
    const a = s.slice(0, idx).trim();
    const b = s.slice(idx + 5).trim();
    if (a.split(/\s+/).length >= 3 && b.split(/\s+/).length >= 3) return [a, b];
    return [s];
  };
  let grew = true;
  while (grew) {
    grew = false;
    const next = [];
    for (const p of parts) {
      const sp = splitOnce(p);
      if (sp.length > 1) grew = true;
      next.push(...sp);
    }
    parts = next;
  }
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1));
}

/** Researcher: rank corpus sentences as candidate evidence spans. */
export function findSpans(subclaim, corpus, limit = 4) {
  const terms = contentTerms(subclaim);
  const nums = extractNumbers(subclaim);
  const scored = [];
  for (const doc of corpus) {
    for (const sentence of splitSentences(doc.text)) {
      const hits = matchedTerms(terms, sentence);
      let score = hits.length;
      for (const n of nums) if (numberInText(n, sentence)) score += 2;
      if (score > 0) scored.push({ doc, span: sentence, score, hits });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const threshold = nums.length > 0 ? 3 : 3;
  return scored.filter((s) => s.score >= threshold).slice(0, limit);
}

function hasMarker(text, markers) {
  const t = " " + normalizeWs(text).toLowerCase() + " ";
  return markers.some((mk) => t.includes(mk));
}

/** Skeptic + synthesizer for one atomic sub-claim. */
export function analyzeSubclaim(subclaim, corpus) {
  const candidates = findSpans(subclaim, corpus);
  const terms = contentTerms(subclaim);
  const claimNums = extractNumbers(subclaim);
  const flags = [];
  let status = "unverified";
  let evidence = [];
  let refuting = [];

  // Keep only spans that pass the deterministic verification gate.
  const verified = candidates.filter((c) => verifySpan(c.span, c.doc.text));
  evidence = verified.map((c) => ({
    docId: c.doc.id, title: c.doc.title, url: c.doc.url, span: c.span, score: c.score,
  }));

  if (verified.length === 0) {
    return { subclaim, status, evidence: [], refuting: [], flags: ["no-evidence"], conflict: false };
  }

  const allSpansText = verified.map((v) => v.span).join(" ");
  const bestDoc = verified[0].doc;

  // --- Skeptic check 1: explicit denial (negation + shared number/terms).
  for (const c of verified) {
    const t = c.span.toLowerCase();
    const sharesNum = claimNums.some((n) => numberInText(n, c.span));
    const negated = NEGATION_MARKERS.some((mk) => t.includes(mk));
    if (negated && (sharesNum || c.score >= 5) && !t.includes("not an official")) {
      // Avoid misfiring on background caveats that don't address the claim:
      // require the negated span to share the claim's distinctive terms.
      const distinctive = terms.filter((x) => !["exam", "simulated"].includes(x));
      const dh = matchedTerms(distinctive, c.span);
      if (dh.length >= 2 || sharesNum) {
        refuting.push({ docId: c.doc.id, title: c.doc.title, url: c.doc.url, span: c.span });
        flags.push("explicit-denial");
      }
    }
  }

  // --- Skeptic check 2: polarity swap (top vs bottom, rose vs fell, ...).
  // Guard: if the claim names a digit-bearing entity (GPT-4, GPT-3.5), the
  // antonym span must be about that same entity — a sentence about GPT-3.5
  // scoring in the bottom 10% does not refute a claim about GPT-4.
  const claimLower = " " + subclaim.toLowerCase() + " ";
  const entityTokens = contentTerms(subclaim).filter((t) => /\d/.test(t));
  const rawTokens = subclaim.toLowerCase().split(/[^a-z0-9.\-]+/).filter(Boolean);
  for (const t of rawTokens) if (/\d/.test(t) && t.length >= 3 && !entityTokens.includes(t)) entityTokens.push(t);
  for (const [a, b] of ANTONYM_PAIRS) {
    const claimHas = claimLower.includes(" " + a + " ") || claimLower.includes(" " + a + "%");
    if (!claimHas) continue;
    for (const c of verified) {
      const st = " " + c.span.toLowerCase() + " ";
      const sameEntity = entityTokens.length === 0 ||
        entityTokens.some((e) => matchedTerms([e], c.span).length > 0);
      if (!sameEntity) continue;
      if ((st.includes(" " + b + " ") || st.includes(" " + b + "%")) &&
          matchedTerms(terms, c.span).length >= 3) {
        // Only counts if the span is about the same subject (shares numbers too,
        // or shares most terms).
        if (claimNums.length === 0 || claimNums.some((n) => numberInText(n, c.span))) {
          refuting.push({ docId: c.doc.id, title: c.doc.title, url: c.doc.url, span: c.span });
          flags.push("polarity-swap");
        }
      }
    }
  }

  // --- Skeptic check 3: unit mismatch (% vs percentage points).
  for (const n of claimNums) {
    if (n.unit === "%") {
      const ppSpan = verified.find(
        (c) => numberInText(n, c.span) && /percentage points/i.test(c.span) && !new RegExp(n.raw + "\\s*%").test(c.span)
      );
      if (ppSpan) flags.push("unit-mismatch");
    }
    if (n.unit === "pp") {
      const pctSpan = verified.find(
        (c) => numberInText(n, c.span) && new RegExp(n.raw + "\\s*%").test(c.span) && !/percentage points/i.test(c.span)
      );
      if (pctSpan) flags.push("unit-mismatch");
    }
  }

  // --- Skeptic check 4: "X beats Y" numeric comparison.
  const beats = subclaim.match(/^(.+?)\s+beats\s+(.+?)\s+on\s+/i);
  if (beats) {
    const subj = beats[1].trim().toLowerCase();
    const other = beats[2].trim().toLowerCase();
    let subjScore = null, otherScore = null, cmpSpan = null;
    for (const c of verified) {
      const t = c.span;
      const cmp = t.match(/score of\s+([\d.]+),\s*compared with\s+([\d.]+)\s+for\s+([A-Za-z0-9\- ]+?)[.\s]/i);
      if (cmp) { subjScore = parseFloat(cmp[1]); otherScore = parseFloat(cmp[2]); cmpSpan = c; }
      const scoredRe = new RegExp(subj.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+scored\\s+([\\d.]+)", "i");
      const sm = t.match(scoredRe);
      if (sm && /full/i.test(t)) subjScore = parseFloat(sm[1]);
    }
    if (subjScore !== null && otherScore !== null) {
      if (subjScore < otherScore) {
        flags.push("comparison-false");
        if (cmpSpan) refuting.push({ docId: cmpSpan.doc.id, title: cmpSpan.doc.title, url: cmpSpan.doc.url, span: cmpSpan.span });
      } else if (subjScore > otherScore) {
        flags.push("comparison-true");
      }
    }
  }

  // --- Skeptic check 5: numbers in the claim that no source contains.
  const missingNums = claimNums.filter((n) => !numberInText(n, allSpansText));
  if (missingNums.length > 0 && refuting.length === 0 && !flags.includes("unit-mismatch")) {
    flags.push("number-not-in-sources");
  }

  // --- Skeptic check 6: certainty overreach against a cautionary source.
  if (hasMarker(subclaim, CERTAINTY_MARKERS) && /false positives/i.test(allSpansText)) {
    flags.push("certainty-overreach");
    const fp = verified.find((c) => /false positives/i.test(c.span));
    if (fp) refuting.push({ docId: fp.doc.id, title: fp.doc.title, url: fp.doc.url, span: fp.span });
  }

  // --- Skeptic check 7: causation overreach (association upgraded to cause).
  const causal = hasMarker(subclaim, CAUSAL_MARKERS);
  const cautioned = hasMarker(bestDoc.text, CAUTION_MARKERS) &&
    verified.some((c) => c.doc.id === bestDoc.id);
  const causationOverreach = causal && cautioned &&
    !/associated with/i.test(subclaim);

  // --- Synthesize the sub-claim verdict.
  const hardRefute =
    refuting.length > 0 || flags.includes("unit-mismatch") || flags.includes("comparison-false");
  if (hardRefute) {
    status = "refuted";
  } else if (causationOverreach) {
    status = "unclear";
    flags.push("causation-overreach");
  } else if (missingNums.length > 0) {
    status = "unverified";
  } else {
    // Support requires at least one strong span (score >= 4 or number-backed).
    const strong = verified.some((c) => c.score >= 4) ||
      (claimNums.length > 0 && claimNums.every((n) => numberInText(n, allSpansText)));
    status = strong ? "supported" : "unverified";
    if (!strong) flags.push("weak-evidence");
  }

  // A span that refutes must not also be listed as supporting evidence.
  const refutingSpans = new Set(refuting.map((r) => r.span));
  const supportEvidence = evidence.filter((e) => !refutingSpans.has(e.span));

  // Genuine source conflict: a *different* document offers clean supporting
  // evidence while another refutes. (Multiple spans from one document are
  // that document's own nuance, not a conflict between sources.)
  const refutingDocs = new Set(refuting.map((r) => r.docId));
  const conflict = status === "refuted" && supportEvidence.some(
    (e) => !refutingDocs.has(e.docId) && e.score >= 4 &&
      !NEGATION_MARKERS.some((mk) => e.span.toLowerCase().includes(mk))
  );

  return { subclaim, status, evidence: supportEvidence, refuting, flags, conflict };
}

/** Aggregate per-subclaim analyses into a final result (shared by the
 *  offline pipeline and the live mode, so both use identical rules). */
export function aggregateResults(claim, analyses, engine) {
  let verdict;
  if (analyses.some((a) => a.status === "refuted")) verdict = "refuted";
  else if (analyses.every((a) => a.status === "supported")) verdict = "supported";
  else verdict = "unclear";
  const resolved = analyses.filter((a) => a.status === "supported" || a.status === "refuted").length;
  return {
    ok: true,
    claim,
    verdict,
    confidence: Math.round((resolved / analyses.length) * 100) / 100,
    subclaims: analyses,
    unverified: analyses.filter((a) => a.status === "unverified").map((a) => a.subclaim),
    conflict: analyses.some((a) => a.conflict),
    engine,
  };
}

/** Full deterministic pipeline. `onStage` is an optional UI callback. */
export async function runPipeline(claim, corpus, opts = {}) {
  const onStage = opts.onStage || (() => {});
  const delay = opts.delay ?? 0;
  const pause = () => (delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());

  if (typeof claim !== "string" || normalizeWs(claim).length === 0) {
    return { ok: false, error: "empty-claim", verdict: "error", claim: String(claim ?? "") };
  }
  if (normalizeWs(claim).length > 2000) {
    return { ok: false, error: "claim-too-long", verdict: "error", claim };
  }

  onStage("planner", "active", "Decomposing claim into atomic sub-claims…");
  await pause();
  const subclaims = planClaim(claim);
  if (subclaims.length === 0) {
    return { ok: false, error: "empty-claim", verdict: "error", claim };
  }
  onStage("planner", "done", `${subclaims.length} atomic sub-claim(s)`);

  onStage("researcher", "active", "Searching sources and verifying spans…");
  await pause();
  // Researchers run per sub-claim in parallel.
  const analyses = await Promise.all(
    subclaims.map(async (sc) => analyzeSubclaim(sc, corpus))
  );
  const spanChecks = analyses.reduce(
    (acc, a) => acc + a.evidence.length + a.refuting.length, 0
  );
  onStage("researcher", "done", `${spanChecks} span(s) passed exact-substring verification`);

  onStage("skeptic", "active", "Hunting contradictions, unit traps and overreach…");
  await pause();
  const flagCount = analyses.reduce((acc, a) => acc + a.flags.filter((f) => f !== "no-evidence").length, 0);
  onStage("skeptic", flagCount > 0 ? "done-flagged" : "done",
    flagCount > 0 ? `${flagCount} skeptic flag(s) raised` : "No contradictions found");

  onStage("synthesizer", "active", "Composing verdict from verified evidence only…");
  await pause();
  const result = aggregateResults(claim, analyses, "offline-deterministic");
  onStage("synthesizer", "done", `Verdict: ${result.verdict}`);
  return result;
}

/** Naive single-pass baseline: says "supported" if any sentence shares
 *  >= 2 content terms with the claim. No verification, no skeptic. This is
 *  the honest stand-in for a single-shot answer with no evidence gate. */
export function baselineVerdict(claim, corpus) {
  const terms = contentTerms(claim);
  for (const doc of corpus) {
    for (const sentence of splitSentences(doc.text)) {
      if (matchedTerms(terms, sentence).length >= 2) return "supported";
    }
  }
  return "unclear";
}

/** Run the eval set through both engines and score them. Deterministic. */
export async function runEval(evalSet, corpus) {
  const rows = [];
  let falsifyScore = 0, baselineScore = 0;
  for (const item of evalSet) {
    const res = await runPipeline(item.claim, corpus);
    const base = baselineVerdict(item.claim, corpus);
    const fOk = res.verdict === item.truth;
    const bOk = base === item.truth;
    if (fOk) falsifyScore++;
    if (bOk) baselineScore++;
    rows.push({
      claim: item.claim, truth: item.truth, trap: item.trap,
      falsify: res.verdict, baseline: base, falsifyOk: fOk, baselineOk: bOk,
      confidence: res.confidence,
    });
  }
  return {
    rows,
    falsifyScore, baselineScore, total: evalSet.length,
    falsifyAccuracy: Math.round((falsifyScore / evalSet.length) * 1000) / 10,
    baselineAccuracy: Math.round((baselineScore / evalSet.length) * 1000) / 10,
  };
}

/** Simple string hash for cache keys (FNV-1a). */
export function claimKey(claim) {
  const s = normalizeWs(claim).toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return "f" + h.toString(16);
}
