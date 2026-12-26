import type { KioskEnd } from "./scoring.ts";
import { VARS } from "../shared.ts";

type Sess = Record<string, unknown> & { arrows: number; distance: number; notes: string; scores: Record<string, number>; pattern?: string; targetType?: string; dieFace?: number; focus?: number | null; stanceId?: string | null; voiceTranscript?: string; voiceAnalysisText?: string; aiDiagnosis?: string };

async function post<T>(url: string, body: unknown, ms = 25000): Promise<T | null> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    const j = (await r.json()) as T;
    return r.ok ? j : null;
  } catch {
    return null;
  }
}

/** Voice transcript (if any) is analyzed into scores + summary, then the coach writes the diagnosis. Never throws; each step is optional. */
export async function analyzeKioskSession<S extends Sess>(session: S, transcript: string, ends: KioskEnd[], avg: number, mode: "voice+coach" = "voice+coach"): Promise<S> {
  void mode;
  const out: S = { ...session };
  const t = transcript.trim();
  if (t) {
    out.voiceTranscript = t;
    const v = await post<{ scores?: Record<string, number>; sessionNotes?: string }>("/api/analyze-transcript", { transcript: t, currentNotes: session.notes, arrows: session.arrows, variables: VARS.map((v) => ({ id: v.id, label: v.label })) });
    if (v) {
      const scores = { ...session.scores };
      for (const x of VARS) {
        const n = v.scores?.[x.id];
        if (typeof n === "number" && Number.isFinite(n)) scores[x.id] = Math.min(5, Math.max(1, Math.round(n)));
      }
      out.scores = scores;
      const coach = (v.sessionNotes ?? "").trim();
      if (coach) out.voiceAnalysisText = coach;
      out.notes = [session.notes.trim(), `[Voice transcript]\n${t}`, coach ? `[AI from voice, session summary]\n${coach}` : ""].filter(Boolean).join("\n\n");
    } else {
      out.notes = `${session.notes.trim()}\n\n[Voice transcript]\n${t}`;
    }
  }
  const endLines = ends.map((e) => `End ${e.n}: ${e.arrows.map((a) => a.score).join(" ")}`).join("\n");
  const target = session.targetType === "die" ? `foam die target, face ${session.dieFace ?? 1} (10 pip hit, 5 face hit, 0 miss)` : "ring target (10 inner ring)";
  const prompt = `You are a precision archery coach reviewing an auto-tracked session from the Arrowzs kiosk camera.
Target: ${target}. ${session.arrows} arrows at ${session.distance}m, average ${avg.toFixed(1)} per arrow, grouping pattern "${session.pattern ?? "center"}".
${endLines}
Form scores (1-5, 3 = neutral, only moved by what the archer said aloud): ${VARS.map((v) => `${v.label} ${session.scores[v.id]}`).join(", ")}${session.focus ? `; mental focus ${session.focus}/5, derived from accuracy over the first two ends` : ""}${session.stanceId ? `; stance ${session.stanceId}` : ""}.
Archer's spoken notes: ${t || "none"}
Voice AI summary: ${out.voiceAnalysisText ?? "none"}
Judge from grouping, drift across ends (fatigue or improvement) and the spoken notes; do not default to a generic stance/grip checklist.
Respond in exactly this format, no extra text:
PRIMARY ISSUE: [1 crisp sentence]
ROOT CAUSE: [1 sentence]
NEXT SESSION: [1 concrete sentence]`;
  const c = await post<{ text?: string }>("/api/coach", { prompt });
  if (c?.text && !/offline|unavailable/i.test(c.text)) out.aiDiagnosis = c.text;
  return out;
}
