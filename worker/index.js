import coach from "./routes/coach.js";
import analyzePhoto from "./routes/analyze-photo.js";
import analyzeTranscript from "./routes/analyze-transcript.js";
import { data } from "./data.js";
import { presign, photoPut } from "./photos.js";
import { haState } from "./ha.js";
import { kioskFinish, kioskPing } from "./kiosk.js";

/** Adapter so the original (req, res) AI handlers run unchanged on Workers. */
async function runLegacy(handler, request) {
  const url = new URL(request.url);
  const body = request.method === "GET" ? undefined : await request.text();
  const out = { status: 200, headers: { "content-type": "application/json" }, payload: "" };
  const res = {
    status(c) { out.status = c; return res; },
    json(o) { out.payload = JSON.stringify(o); },
    setHeader(k, v) { out.headers[k] = v; },
  };
  await handler({ method: request.method, query: Object.fromEntries(url.searchParams), body, headers: Object.fromEntries(request.headers) }, res);
  return new Response(out.payload, { status: out.status, headers: out.headers });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      switch (pathname) {
        case "/api/data": return await data(request, env);
        case "/api/coach": return await runLegacy(coach, request);
        case "/api/analyze-photo": return await runLegacy(analyzePhoto, request);
        case "/api/analyze-transcript": return await runLegacy(analyzeTranscript, request);
        case "/api/s3-presign": return await presign(request, env);
        case "/api/photo-put": return await photoPut(request, env);
        case "/api/kiosk/ping": return kioskPing(request, env);
        case "/api/kiosk/finish": return request.method === "POST" ? await kioskFinish(request, env) : Response.json({ error: "Method not allowed" }, { status: 405 });
        case "/api/ha/state": return await haState(request, env);
        case "/api/health": return Response.json({ ok: true, service: "arrowzs" });
      }
      if (pathname.startsWith("/api/")) return Response.json({ error: "not found" }, { status: 404 });
      return env.ASSETS.fetch(request);
    } catch (e) {
      return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  },
};
