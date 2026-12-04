// Falsify — UI controller. All rendering escapes user input; evidence spans
// shown here have already passed verifySpan() inside the engine.
import { runPipeline, runEval, claimKey } from "./core.js";
import { CORPUS, PRESETS, EVAL_SET } from "./data.js";
import { runLive, LiveError } from "./gemini.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const CACHE_KEY = "falsify:cache:v2";
let lastResult = null;
let lastEval = null;

// ---------- tabs ----------
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tabpage").forEach((p) =>
      p.classList.toggle("active", p.id === "tab-" + btn.dataset.tab));
  });
});

// ---------- presets ----------
const chipsBox = $("#presetChips");
for (const p of PRESETS) {
  const b = document.createElement("button");
  b.className = "chip";
  b.type = "button";
  b.textContent = p.claim;
  b.title = p.claim;
  b.addEventListener("click", () => {
    $("#claimInput").value = p.claim;
    runVerification();
  });
  chipsBox.appendChild(b);
}

// ---------- live mode toggle ----------
$("#liveToggle").addEventListener("change", (e) => {
  $("#liveFields").classList.toggle("hidden", !e.target.checked);
  const badge = $("#modeBadge");
  badge.textContent = e.target.checked ? "LIVE · fetched sources" : "OFFLINE · deterministic corpus";
  badge.classList.toggle("live", e.target.checked);
});

// ---------- agent graph ----------
const STAGE_LABEL = {
  planner: "Planner", researcher: "Researchers", skeptic: "Skeptic", synthesizer: "Synthesizer",
};
function setNode(stage, state, detail) {
  const node = document.querySelector(`.node[data-node="${stage}"]`);
  if (!node) return;
  node.classList.remove("active", "done", "done-flagged", "error");
  if (state !== "idle") node.classList.add(state === "done-flagged" ? "done-flagged" : state);
  node.querySelector(".node-status").textContent = detail || state;
}
function resetGraph() {
  for (const s of Object.keys(STAGE_LABEL)) setNode(s, "idle", "idle");
  $("#stageLog").innerHTML = "";
}
function logStage(stage, state, detail) {
  setNode(stage, state, state === "active" ? "working…" : detail || state);
  const li = document.createElement("li");
  li.className = "st-" + (state === "done-flagged" ? "flagged" : state);
  li.textContent = `${STAGE_LABEL[stage] || stage}: ${detail || state}`;
  $("#stageLog").appendChild(li);
}
const onStage = (stage, state, detail) => logStage(stage, state, detail);

// ---------- cache ----------
function cacheGet(key) {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw)[key] || null;
  } catch { return null; }
}
function cacheSet(key, result) {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    obj[key] = result;
    localStorage.setItem(CACHE_KEY, JSON.stringify(obj));
  } catch { /* storage full/blocked — caching is best-effort */ }
}
$("#clearCacheBtn").addEventListener("click", () => {
  try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
  $("#cacheNote").textContent = "Cache cleared.";
});

// ---------- notices ----------
function showNotice(msg, isError = false) {
  const n = $("#notice");
  n.textContent = msg;
  n.classList.remove("hidden", "error");
  if (isError) n.classList.add("error");
}
function hideNotice() { $("#notice").classList.add("hidden"); }

// ---------- rendering ----------
function spanBlock(ev, refuting) {
  return `<blockquote class="${refuting ? "refuting" : ""}">“${esc(ev.span)}”
    <span class="src">${refuting ? "Contradicting source" : "Source"}: ${esc(ev.title)} ·
    <a href="${esc(ev.url)}" target="_blank" rel="noopener">original</a> ·
    <span class="verified-tag">✓ span verified (exact substring)</span></span></blockquote>`;
}
function renderResult(res, fromCache) {
  lastResult = res;
  $("#resultEmpty").classList.add("hidden");
  const box = $("#result");
  box.classList.remove("hidden");
  const confPct = Math.round((res.confidence ?? 0) * 100);
  let html = `<div class="verdict-banner ${esc(res.verdict)}">
      <div class="v-word">${esc(res.verdict.toUpperCase())}</div>
      <div class="verdict-meta">evidence coverage ${confPct}% of atomic sub-claims<br>
      engine: ${esc(res.engine)}${fromCache ? " · served from cache" : ""}</div>
    </div>`;
  if (res.unverified && res.unverified.length > 0) {
    html += `<div class="unverified-banner">⚠ UNVERIFIED — no source evidence was found for ${res.unverified.length} sub-claim(s). They are listed below as unverified, not endorsed.</div>`;
  }
  if (res.conflict) {
    html += `<div class="unverified-banner">⚠ CONFLICTING SOURCES — the corpus contains both supporting and contradicting evidence; the contradicting evidence is shown in red.</div>`;
  }
  for (const sc of res.subclaims) {
    html += `<div class="subclaim"><h4>${esc(sc.subclaim)}<span class="status-chip ${esc(sc.status)}">${esc(sc.status)}</span></h4>`;
    if (sc.refuting && sc.refuting.length > 0) {
      html += `<div class="ev-label">Contradicting evidence</div>` +
        sc.refuting.map((e) => spanBlock(e, true)).join("");
    }
    if (sc.evidence && sc.evidence.length > 0) {
      html += `<div class="ev-label">Verified evidence</div>` +
        sc.evidence.map((e) => spanBlock(e, false)).join("");
    }
    if ((!sc.evidence || sc.evidence.length === 0) && (!sc.refuting || sc.refuting.length === 0)) {
      html += `<p class="hint">No evidence found in the available sources. This sub-claim is UNVERIFIED.</p>`;
    }
    const flags = (sc.flags || []).filter((f) => f !== "no-evidence");
    if (flags.length > 0) {
      html += `<div class="flags">${flags.map((f) => `<span class="flag">skeptic: ${esc(f)}</span>`).join("")}</div>`;
    }
    html += `</div>`;
  }
  if (res.liveSources && res.liveSources.length > 0) {
    html += `<p class="hint">Live sources fetched: ${res.liveSources.map((s) =>
      `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`).join(" · ")}</p>`;
  }
  box.innerHTML = html;
}

// ---------- run ----------
async function runVerification() {
  const claim = $("#claimInput").value.trim();
  hideNotice();
  if (!claim) {
    showNotice("Paste a claim first — an empty claim has nothing to verify.", true);
    return;
  }
  const live = $("#liveToggle").checked;
  const btn = $("#runBtn");
  btn.disabled = true;
  btn.textContent = "Swarm running…";
  resetGraph();
  try {
    if (!live) {
      const key = claimKey(claim);
      const cached = cacheGet(key);
      if (cached && cached.engine === "offline-deterministic") {
        for (const s of Object.keys(STAGE_LABEL)) setNode(s, "done", "cached");
        const li = document.createElement("li");
        li.className = "st-done";
        li.textContent = "Result cache: identical claim found — verdict served from cache (deterministic engine, same result).";
        $("#stageLog").appendChild(li);
        renderResult(cached, true);
        return;
      }
      const res = await runPipeline(claim, CORPUS, { onStage, delay: 450 });
      if (!res.ok) { showNotice(`Could not run: ${res.error}`, true); return; }
      cacheSet(key, res);
      renderResult(res, false);
    } else {
      const apiKey = $("#apiKey").value.trim();
      try {
        const res = await runLive(claim, { apiKey, onStage });
        if (!res.ok) { showNotice(`Could not run: ${res.error}`, true); return; }
        renderResult(res, false);
      } catch (e) {
        // Graceful degradation: say plainly what failed, then run offline.
        const stage = e instanceof LiveError ? e.stage : "researcher";
        setNode(stage, "error", "failed");
        showNotice(`Live mode failed: ${e.message} Degrading gracefully to the offline corpus — verdict below is offline-only.`);
        const res = await runPipeline(claim, CORPUS, { onStage, delay: 300 });
        if (res.ok) renderResult(res, false);
      }
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Run the swarm →";
  }
}
$("#runBtn").addEventListener("click", runVerification);

// ---------- eval tab ----------
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$("#evalBtn").addEventListener("click", async () => {
  const btn = $("#evalBtn");
  btn.disabled = true;
  btn.textContent = "Running both engines…";
  try {
    lastEval = await runEval(EVAL_SET, CORPUS);
    const s = $("#evalSummary");
    s.classList.remove("hidden");
    s.innerHTML = `
      <div class="score-card falsify"><div class="big">${lastEval.falsifyScore}/${lastEval.total}</div>
        FALSIFY accuracy · ${lastEval.falsifyAccuracy}%</div>
      <div class="score-card baseline"><div class="big">${lastEval.baselineScore}/${lastEval.total}</div>
        Single-shot baseline accuracy · ${lastEval.baselineAccuracy}%</div>`;
    $("#evalTable").innerHTML = `<table><thead><tr>
        <th>Claim</th><th>Trap</th><th>Truth</th><th>Falsify</th><th>Baseline</th></tr></thead>
      <tbody>${lastEval.rows.map((r) => `<tr>
        <td>${esc(r.claim)}</td><td class="hint">${esc(r.trap)}</td>
        <td><span class="pill ${esc(r.truth)}">${esc(r.truth)}</span></td>
        <td><span class="pill ${esc(r.falsify)}">${esc(r.falsify)}</span> <span class="${r.falsifyOk ? "ok" : "miss"}">${r.falsifyOk ? "✓" : "✗"}</span></td>
        <td><span class="pill ${esc(r.baseline)}">${esc(r.baseline)}</span> <span class="${r.baselineOk ? "ok" : "miss"}">${r.baselineOk ? "✓" : "✗"}</span></td>
      </tr>`).join("")}</tbody></table>`;
    $("#exportEvalJson").disabled = false;
    $("#exportEvalMd").disabled = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Run eval";
  }
});
$("#exportEvalJson").addEventListener("click", () => {
  if (!lastEval) return;
  download("falsify-eval-audit.json", JSON.stringify({
    generatedBy: "Falsify eval tab (live run, deterministic)",
    falsifyAccuracy: lastEval.falsifyAccuracy, baselineAccuracy: lastEval.baselineAccuracy,
    rows: lastEval.rows, lastVerification: lastResult,
  }, null, 2), "application/json");
});
$("#exportEvalMd").addEventListener("click", () => {
  if (!lastEval) return;
  const lines = [
    "# Falsify — eval audit trail", "",
    `Falsify accuracy: ${lastEval.falsifyScore}/${lastEval.total} (${lastEval.falsifyAccuracy}%)`,
    `Baseline accuracy: ${lastEval.baselineScore}/${lastEval.total} (${lastEval.baselineAccuracy}%)`, "",
    "| Claim | Truth | Falsify | Baseline |",
    "|---|---|---|---|",
    ...lastEval.rows.map((r) =>
      `| ${r.claim.replace(/\|/g, "\\|")} | ${r.truth} | ${r.falsify} ${r.falsifyOk ? "✓" : "✗"} | ${r.baseline} ${r.baselineOk ? "✓" : "✗"} |`),
  ];
  download("falsify-eval-audit.md", lines.join("\n"), "text/markdown");
});

// ---------- sources tab ----------
$("#sourceList").innerHTML = CORPUS.map((d) => `
  <div class="source-card"><h4>${esc(d.title)}</h4>
    <div class="pub">${esc(d.publisher)} · <a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.url)}</a></div>
    <p>${esc(d.text)}</p></div>`).join("");
