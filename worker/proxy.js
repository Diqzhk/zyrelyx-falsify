// Falsify — edge proxy (Cloudflare Worker).
//
// Purpose: let the static SPA fetch arbitrary source pages without CORS
// blocks, with edge caching to protect free-tier origins.
//   GET /health            -> {"ok":true}
//   GET /fetch?url=<https> -> the page as text/plain, CORS-open, cached 10 min
//
// Deploy: `npx wrangler deploy worker/proxy.js --name falsify-proxy`
// The app also works without this proxy (offline corpus + Wikipedia API,
// which is CORS-enabled); the proxy is the path for arbitrary source URLs.

const MAX_BYTES = 2_000_000;

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...extra,
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "falsify-proxy" }, { headers: corsHeaders() });
    }
    if (url.pathname !== "/fetch") {
      return new Response("not found", { status: 404, headers: corsHeaders() });
    }
    const target = url.searchParams.get("url");
    if (!target) {
      return new Response("missing ?url=", { status: 400, headers: corsHeaders() });
    }
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return new Response("invalid url", { status: 400, headers: corsHeaders() });
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return new Response("only http(s) urls are allowed", { status: 400, headers: corsHeaders() });
    }

    // Edge cache first (available on Cloudflare; ignored elsewhere).
    const cacheKey = new Request(url.toString(), request);
    try {
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
    } catch { /* cache API unavailable — proceed uncached */ }

    let upstream;
    try {
      upstream = await fetch(parsed.toString(), {
        headers: { "User-Agent": "FalsifyProxy/1.0 (+https://cloud9.devpost.com/)" },
        redirect: "follow",
      });
    } catch (e) {
      return new Response(`upstream fetch failed: ${e.message}`, { status: 502, headers: corsHeaders() });
    }
    if (!upstream.ok) {
      return new Response(`upstream returned HTTP ${upstream.status}`, {
        status: 502, headers: corsHeaders(),
      });
    }
    const buf = await upstream.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) {
      return new Response("upstream response too large", { status: 502, headers: corsHeaders() });
    }
    const body = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    const res = new Response(body, {
      headers: corsHeaders({
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=600",
        "X-Falsify-Source": parsed.toString(),
      }),
    });
    try {
      ctx.waitUntil(caches.default.put(cacheKey, res.clone()));
    } catch { /* cache API unavailable */ }
    return res;
  },
};
