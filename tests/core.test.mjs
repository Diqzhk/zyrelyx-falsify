import { test } from "node:test";
import assert from "node:assert/strict";
import {
  verifySpan, planClaim, extractNumbers, runPipeline, baselineVerdict,
  runEval, claimKey, contentTerms,
} from "../js/core.js";
import { CORPUS, PRESETS, EVAL_SET } from "../js/data.js";

// ---------- span verification (the core guarantee) ----------
test("verifySpan accepts an exact substring", () => {
  const doc = CORPUS.find((d) => d.id === "gpt4-report");
  assert.equal(
    verifySpan("GPT-4 achieved a score that places it in the top 10% of test takers", doc.text),
    true
  );
});

test("verifySpan rejects an altered quote (number changed)", () => {
  const doc = CORPUS.find((d) => d.id === "gpt4-report");
  assert.equal(
    verifySpan("GPT-4 achieved a score that places it in the top 90% of test takers", doc.text),
    false
  );
});

test("verifySpan rejects a fabricated quote", () => {
  const doc = CORPUS.find((d) => d.id === "coffee-2022");
  assert.equal(verifySpan("coffee cures all disease in 30 days", doc.text), false);
});

test("verifySpan tolerates whitespace differences only", () => {
  assert.equal(verifySpan("capped at  21\nmillion coins", CORPUS[2].text), true);
  assert.equal(verifySpan("capped at 22 million coins", CORPUS[2].text), false);
});

test("verifySpan rejects non-strings and tiny spans", () => {
  assert.equal(verifySpan(null, "abc"), false);
  assert.equal(verifySpan("ab", "abc"), false);
  assert.equal(verifySpan("abc", null), false);
});

// ---------- planner ----------
test("planner splits a compound claim into two atomic parts", () => {
  const parts = planClaim(
    "Bitcoin's supply is capped at 21 million coins and the final bitcoin will be mined around 2140."
  );
  assert.equal(parts.length, 2);
});

test("planner keeps a simple claim whole", () => {
  const parts = planClaim("GPT-4 scored in the top 10% on a simulated bar exam.");
  assert.equal(parts.length, 1);
});

test("planner returns [] for empty input", () => {
  assert.deepEqual(planClaim("   "), []);
});

// ---------- number extraction ----------
test("extractNumbers distinguishes % from percentage points", () => {
  const a = extractNumbers("fell by 0.6%");
  assert.equal(a[0].unit, "%");
  const b = extractNumbers("a decrease of 0.6 percentage points");
  assert.equal(b[0].unit, "pp");
});

test("contentTerms drops stopwords and numbers", () => {
  const t = contentTerms("The Transformer achieved 28.4 BLEU on the task");
  assert.ok(t.includes("transformer"));
  assert.ok(!t.includes("the"));
});

// ---------- pipeline: presets (the demo path must be flawless) ----------
for (const p of PRESETS) {
  test(`preset verdict: ${p.claim.slice(0, 48)}… -> ${p.expect}`, async () => {
    const res = await runPipeline(p.claim, CORPUS);
    assert.equal(res.ok, true);
    assert.equal(res.verdict, p.expect, JSON.stringify(res.subclaims.map((s) => [s.status, s.flags])));
  });
}

test("unverifiable claim is flagged unverified, never supported", async () => {
  const res = await runPipeline("Aliens landed in Bandung in 2019 and the government confirmed it.", CORPUS);
  assert.equal(res.verdict, "unclear");
  assert.ok(res.unverified.length >= 1);
  assert.equal(res.confidence, 0);
});

test("every evidence span in a result passes verifySpan against its doc", async () => {
  for (const p of PRESETS) {
    const res = await runPipeline(p.claim, CORPUS);
    for (const sc of res.subclaims) {
      for (const ev of [...sc.evidence, ...sc.refuting]) {
        const doc = CORPUS.find((d) => d.id === ev.docId);
        assert.ok(doc, "evidence references a real corpus doc");
        assert.equal(verifySpan(ev.span, doc.text), true, `span must verify: ${ev.span}`);
      }
    }
  }
});

// ---------- pipeline: edge cases ----------
test("empty claim returns an error result, not a verdict", async () => {
  const res = await runPipeline("", CORPUS);
  assert.equal(res.ok, false);
  assert.equal(res.error, "empty-claim");
});

test("whitespace-only claim returns an error result", async () => {
  const res = await runPipeline("   \n  ", CORPUS);
  assert.equal(res.ok, false);
});

test("non-string claim does not crash", async () => {
  const res = await runPipeline(null, CORPUS);
  assert.equal(res.ok, false);
});

test("overlong claim is rejected", async () => {
  const res = await runPipeline("x".repeat(3000), CORPUS);
  assert.equal(res.ok, false);
  assert.equal(res.error, "claim-too-long");
});

test("claim with no matching sources is unclear with zero confidence", async () => {
  const res = await runPipeline("The moon is made of green cheese, a 1977 survey confirmed.", CORPUS);
  assert.equal(res.verdict, "unclear");
  assert.equal(res.confidence, 0);
});

test("contradictory sources surface a conflict and never a clean support", async () => {
  const contra = [
    { id: "a", title: "A", url: "https://example.com/a", text: "The widget failure rate is 4% according to the lab report." },
    { id: "b", title: "B", url: "https://example.com/b", text: "The audit did not find a 4% failure rate for the widget; the measured failure rate is 9%." },
  ];
  const res = await runPipeline("The widget failure rate is 4%.", contra);
  assert.notEqual(res.verdict, "supported");
  assert.ok(res.subclaims[0].refuting.length >= 1 || res.subclaims[0].flags.length >= 1);
  assert.equal(res.conflict, true, "two different documents disagreeing must surface as a conflict");
});

test("nuance inside one document is NOT misreported as a source conflict", async () => {
  const res = await runPipeline("Model X beats GPT-4 on the full MMLU benchmark.", CORPUS);
  assert.equal(res.verdict, "refuted");
  assert.equal(res.conflict, false);
  // A refuting span must not be duplicated in the evidence list.
  for (const sc of res.subclaims) {
    const refSpans = new Set(sc.refuting.map((r) => r.span));
    assert.ok(sc.evidence.every((e) => !refSpans.has(e.span)));
  }
});

test("pipeline is deterministic: same claim, same verdict, twice", async () => {
  const c = "Model X beats GPT-4 on the full MMLU benchmark.";
  const r1 = await runPipeline(c, CORPUS);
  const r2 = await runPipeline(c, CORPUS);
  assert.equal(r1.verdict, r2.verdict);
  assert.equal(r1.confidence, r2.confidence);
});

// ---------- baseline + eval scoring ----------
test("baseline is naive: it rubber-stamps the polarity swap", () => {
  assert.equal(
    baselineVerdict("GPT-3.5 scored in the top 10% on the simulated bar exam.", CORPUS),
    "supported"
  );
});

test("eval: Falsify beats the naive baseline and scores at least 9/10", async () => {
  const out = await runEval(EVAL_SET, CORPUS);
  assert.equal(out.total, 10);
  assert.ok(out.falsifyScore >= 9, `falsify ${out.falsifyScore}/10: ` +
    out.rows.filter((r) => !r.falsifyOk).map((r) => `${r.claim} -> ${r.falsify} (truth ${r.truth})`).join(" | "));
  assert.ok(out.falsifyScore > out.baselineScore,
    `falsify ${out.falsifyScore} should beat baseline ${out.baselineScore}`);
});

test("eval rows carry matching accuracy math", async () => {
  const out = await runEval(EVAL_SET, CORPUS);
  assert.equal(out.falsifyAccuracy, Math.round((out.falsifyScore / out.total) * 1000) / 10);
});

// ---------- cache key ----------
test("claimKey is stable and whitespace/case-insensitive", () => {
  assert.equal(claimKey("Hello  World"), claimKey("hello world"));
  assert.notEqual(claimKey("hello world"), claimKey("hello worlds"));
});
