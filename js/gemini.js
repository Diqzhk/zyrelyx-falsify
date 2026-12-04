// Falsify — LIVE mode (bring-your-own-key).
//
// What live mode does, honestly:
//  * Planning: if the user pastes their own Gemini API key, Gemini proposes
//    the atomic sub-claim split. Without a key, the local deterministic
//    planner is used. The key is held in memory only and sent only to
//    generativelanguage.googleapis.com.
//  * Research: sub-claims are searched against the live Wikipedia API
//    (CORS-enabled, no key needed) and the returned plain-text extracts
//    become a *dynamic corpus*. The skeptic + synthesizer are the exact
//    same deterministic functions as offline mode, so every citation still
//    passes the exact-substring gate (verifySpan) against fetched text.
//  * Any failure (network, quota, bad key) throws a LiveError; the UI then
//    degrades gracefully to the offline corpus and says so, plainly.

import { planClaim, analyzeSubclaim, aggregateResults, normalizeWs } from "./core.js";

export class LiveError extends Error {
  constructor(message, stage) {
    super(message);
    this.stage = stage;
  }
}

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent";
const WIKI_API = "https://en.wikipedia.org/w/api.php";

async function fetchJson(url, opts = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Optional Gemini planning. Returns sub-claims or throws LiveError. */
export async function geminiPlan(claim, apiKey) {
  let data;
  try {
    data = await fetchJson(`${GEMINI_URL}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text:
              "Split this claim into atomic, independently checkable sub-claims. " +
              "Reply with ONLY a JSON array of strings, no prose.\nClaim: " + claim,
          }],
        }],
        generationConfig: { temperature: 0 },
      }),
    });
  } catch (e) {
    throw new LiveError(`Gemini planning failed (${e.message}). Check the key or network.`, "planner");
  }
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new LiveError("Gemini planning returned an unparseable response.", "planner");
  let arr;
  try { arr = JSON.parse(match[0]); } catch {
    throw new LiveError("Gemini planning returned invalid JSON.", "planner");
  }
  const subs = arr.filter((s) => typeof s === "string" && normalizeWs(s).length > 2)
    .map((s) => normalizeWs(s));
  if (subs.length === 0) throw new LiveError("Gemini planning returned no sub-claims.", "planner");
  return subs.slice(0, 6);
}

/** Fetch a dynamic corpus for the sub-claims from the live Wikipedia API. */
export async function fetchLiveCorpus(subclaims, perQuery = 2) {
  const docs = new Map();
  for (const sc of subclaims) {
    const searchUrl =
      `${WIKI_API}?action=query&list=search&srsearch=${encodeURIComponent(sc)}` +
      `&srlimit=${perQuery}&format=json&origin=*`;
    let search;
    try {
      search = await fetchJson(searchUrl);
    } catch (e) {
      throw new LiveError(`Live source search failed (${e.message}).`, "researcher");
    }
    const titles = (search?.query?.search || []).map((h) => h.title).filter(Boolean);
    for (const title of titles) {
      if (docs.has(title)) continue;
      const pageUrl =
        `${WIKI_API}?action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(title)}` +
        `&format=json&origin=*`;
      let page;
      try {
        page = await fetchJson(pageUrl);
      } catch {
        continue; // one bad page must not kill the run; absence is reported later
      }
      const pages = page?.query?.pages || {};
      for (const p of Object.values(pages)) {
        if (p.extract && p.extract.length > 200) {
          docs.set(title, {
            id: "wiki:" + title,
            title: `Wikipedia — ${title}`,
            url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_")),
            text: p.extract.slice(0, 20000),
          });
        }
      }
    }
  }
  if (docs.size === 0) {
    throw new LiveError("Live search returned no usable sources.", "researcher");
  }
  return [...docs.values()];
}

/** Full live run. Same gate, same skeptic, same synthesizer as offline. */
export async function runLive(claim, { apiKey = "", onStage = () => {} } = {}) {
  if (typeof claim !== "string" || normalizeWs(claim).length === 0) {
    return { ok: false, error: "empty-claim", verdict: "error", claim: String(claim ?? "") };
  }
  onStage("planner", "active", apiKey
    ? "Asking Gemini to decompose the claim…"
    : "Decomposing claim locally (no API key supplied)…");
  let subclaims;
  let plannerNote = "local planner";
  if (apiKey) {
    subclaims = await geminiPlan(claim, apiKey);
    plannerNote = "Gemini planner (user key)";
  } else {
    subclaims = planClaim(claim);
  }
  if (subclaims.length === 0) {
    return { ok: false, error: "empty-claim", verdict: "error", claim };
  }
  onStage("planner", "done", `${subclaims.length} atomic sub-claim(s) via ${plannerNote}`);

  onStage("researcher", "active", "Fetching live sources (Wikipedia API)…");
  const corpus = await fetchLiveCorpus(subclaims);
  onStage("researcher", "done", `${corpus.length} live source(s) fetched; verifying spans…`);

  onStage("skeptic", "active", "Hunting contradictions, unit traps and overreach…");
  const analyses = subclaims.map((sc) => analyzeSubclaim(sc, corpus));
  const flagCount = analyses.reduce(
    (acc, a) => acc + a.flags.filter((f) => f !== "no-evidence").length, 0);
  onStage("skeptic", flagCount > 0 ? "done-flagged" : "done",
    flagCount > 0 ? `${flagCount} skeptic flag(s) raised` : "No contradictions found");

  onStage("synthesizer", "active", "Composing verdict from verified evidence only…");
  const result = aggregateResults(claim, analyses, apiKey ? "live-gemini+wiki" : "live-wiki");
  result.liveSources = corpus.map((d) => ({ title: d.title, url: d.url }));
  onStage("synthesizer", "done", `Verdict: ${result.verdict}`);
  return result;
}
