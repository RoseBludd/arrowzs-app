import { withDb } from "./db.js";

/** GET/POST /api/data — cross-device session sync keyed by clientId (same contract as before). */
export async function data(request, env) {
  const url = new URL(request.url);
  const bad = (status, error) => Response.json({ error }, { status });
  if (request.method === "GET") {
    const clientId = (url.searchParams.get("clientId") || "").trim();
    if (clientId.length < 8 || clientId.length > 128) return bad(400, "invalid clientId");
    const out = await withDb(env, async (c) => (await c.query("SELECT sessions FROM arrowzs_data WHERE client_id = $1", [clientId])).rows[0]?.sessions ?? []);
    if (out.error) return Response.json({ ok: false, reason: out.error, sessions: [] }, { status: 503 });
    return Response.json({ ok: true, sessions: Array.isArray(out.value) ? out.value : [] });
  }
  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return bad(400, "Invalid JSON"); }
    const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
    if (clientId.length < 8 || clientId.length > 128) return bad(400, "invalid clientId");
    if (!Array.isArray(body?.sessions)) return bad(400, "sessions must be an array");
    const str = JSON.stringify(body.sessions);
    if (str.length > 6_000_000) return bad(413, "payload too large");
    const out = await withDb(env, (c) =>
      c.query(
        `INSERT INTO arrowzs_data (client_id, sessions, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (client_id) DO UPDATE SET sessions = EXCLUDED.sessions, updated_at = NOW()`,
        [clientId, str],
      ),
    );
    if (out.error) return Response.json({ ok: false, reason: out.error }, { status: 503 });
    return Response.json({ ok: true });
  }
  return bad(405, "Method not allowed");
}
