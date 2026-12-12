/**
 * singaseong-visits: a tiny visit counter for singaseong.uk pages (Cloudflare Worker + D1).
 *
 *   POST /chatwithsingaseong/api/visits/hit?page=chat    counts one visit, returns { type: "count", page, today, total }
 *   GET  /chatwithsingaseong/api/visits/count?page=chat  returns the same numbers without counting (for checks)
 * It is served on singaseong.uk by a Workers route, so the page calls it on its own site.
 *
 * Only numbers are stored, per page and per Seoul date: no IP address, cookie, user agent or anything
 * else about the visitor. "today" resets at midnight in Korea.
 * D1 (not KV) on purpose: the free plan's 1,000 KV writes a day are shared with the chat's rate limit.
 */
const ALLOWED_ORIGINS = ["https://singaseong.uk", "https://www.singaseong.uk"];
const PAGES = new Set(["chat"]);

const UPSERT =
  "INSERT INTO visits (page, day, count) VALUES (?1, ?2, 1) " +
  "ON CONFLICT(page, day) DO UPDATE SET count = count + 1 RETURNING count";

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") {
      return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    }

    const url = new URL(request.url);
    const page = url.searchParams.get("page") || "";
    const path = url.pathname.replace(/^\/chatwithsingaseong\/api\/visits(?=\/)/, "");
    const hit = path === "/hit" && request.method === "POST";
    const read = path === "/count" && request.method === "GET";
    if (!hit && !read) return json({ type: "error", message: "Not found" }, 404, cors);
    if (!PAGES.has(page)) return json({ type: "error", message: "Unknown page" }, 400, cors);
    // Visits are counted only for pages on singaseong.uk (browsers always send Origin with a POST).
    if (hit && !allowed) return json({ type: "error", message: "Origin not allowed" }, 403, cors);

    const day = seoulDate();
    try {
      if (hit) {
        const [today, total] = await env.DB.batch([
          env.DB.prepare(UPSERT).bind(page, day),
          env.DB.prepare(UPSERT).bind(page, "total"),
        ]);
        return json({ type: "count", page, today: today.results[0].count, total: total.results[0].count }, 200, cors);
      }
      const { results } = await env.DB
        .prepare("SELECT day, count FROM visits WHERE page = ?1 AND day IN (?2, 'total')")
        .bind(page, day)
        .all();
      const get = (d) => (results.find((r) => r.day === d) || { count: 0 }).count;
      return json({ type: "count", page, today: get(day), total: get("total") }, 200, cors);
    } catch (err) {
      console.error("d1 error:", String((err && err.message) || err).slice(0, 200));
      return json({ type: "error", message: "Counter unavailable" }, 503, cors);
    }
  },
};

// Seoul date (UTC+9), so "today" resets at Korean midnight.
function seoulDate() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
