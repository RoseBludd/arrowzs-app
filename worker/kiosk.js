import { withDb } from "./db.js";
import { logToMirrorzs } from "./mirror.js";

function constantTimeEqual(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export function kioskAuthorized(request, env) {
  const key = env.ARROWZS_KIOSK_KEY;
  const got = request.headers.get("x-arrowzs-key") || "";
  return Boolean(key) && constantTimeEqual(got, key);
}

/** POST /api/kiosk/finish { clientId, session, mirrorNote?, mirrorStatus? } — appends one session and logs the day in Mirrorzs. */
export async function kioskFinish(request, env) {
  if (!kioskAuthorized(request, env)) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const s = body?.session;
  if (clientId.length < 8 || clientId.length > 128) return Response.json({ error: "invalid clientId" }, { status: 400 });
  if (!s || typeof s.id !== "number" || typeof s.date !== "string") return Response.json({ error: "invalid session" }, { status: 400 });
  if (JSON.stringify(s).length > 1_000_000) return Response.json({ error: "payload too large" }, { status: 413 });

  const out = await withDb(env, async (client) => {
    await client.query(
      `INSERT INTO arrowzs_data (client_id, sessions, updated_at)
       VALUES ($1, jsonb_build_array($2::jsonb), NOW())
       ON CONFLICT (client_id) DO UPDATE SET
         sessions = CASE
           WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(arrowzs_data.sessions) e WHERE (e->>'id') = ($2::jsonb->>'id'))
           THEN (SELECT jsonb_agg(CASE WHEN (e->>'id') = ($2::jsonb->>'id') THEN $2::jsonb ELSE e END) FROM jsonb_array_elements(arrowzs_data.sessions) e)
           ELSE arrowzs_data.sessions || $2::jsonb END,
         updated_at = NOW()`,
      [clientId, JSON.stringify(s)],
    );
    let mirror = { ok: false, reason: "skipped" };
    if (typeof body.mirrorNote === "string" && body.mirrorNote.trim()) {
      try {
        mirror = await logToMirrorzs(client, env, {
          date: s.date,
          note: body.mirrorNote.slice(0, 2000),
          status: body.mirrorStatus === "locked" ? "locked" : "showed",
        });
      } catch (e) {
        mirror = { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    }
    return mirror;
  });
  if (out.error) return Response.json({ ok: false, error: out.error }, { status: 503 });
  return Response.json({ ok: true, mirror: out.value });
}

/** GET /api/kiosk/ping — lets the tablet verify its key. */
export function kioskPing(request, env) {
  return kioskAuthorized(request, env)
    ? Response.json({ ok: true })
    : Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
}
