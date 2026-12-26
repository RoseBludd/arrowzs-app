import { withDb } from "./db.js";
import { kioskAuthorized } from "./kiosk.js";
import { summarize } from "../src/kiosk/dashboard.ts";

/** GET /api/ha/state?cid=<clientId> (header x-arrowzs-key). Home Assistant polls this; the Worker never calls the house. */
export async function haState(request, env) {
  if (!kioskAuthorized(request, env)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const cid = (new URL(request.url).searchParams.get("cid") || "").trim();
  if (cid.length < 8 || cid.length > 128) return Response.json({ error: "invalid cid" }, { status: 400 });
  const out = await withDb(env, async (c) => (await c.query("SELECT sessions FROM arrowzs_data WHERE client_id = $1", [cid])).rows[0]?.sessions ?? []);
  if (out.error) return Response.json({ error: out.error }, { status: 503 });
  const tz = env.ARROWZS_TZ || "America/Chicago";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const s = summarize(Array.isArray(out.value) ? out.value : [], today);
  return Response.json({
    state: s.today.arrows > 0 ? "shot_today" : "idle",
    last_session: s.last ? `${s.last.date} ${s.last.time}`.trim() : null,
    last_avg: s.last ? Number(s.last.avg.toFixed(2)) : null,
    arrows_today: s.today.arrows, arrows_7d: s.week.arrows, arrows_30d: s.month.arrows,
    sessions_7d: s.week.sessions, avg_7d: Number(s.week.avg.toFixed(2)), streak_days: s.streak,
  });
}
