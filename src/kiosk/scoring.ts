import type { Disc, TrackedArrow } from "./detector.ts";

export const TARGET_SIZE = 160;

export type TargetKind = "ring" | "die";
export type DieFace = 1 | 2 | 3 | 4 | 5 | 6;
export const DIE_FACES: DieFace[] = [1, 2, 3, 4, 5, 6];
export const DIE_TRACK_FACTOR = 1.42;
/** Die geometry on the 160-unit map used by the Log tab (face square is 94% of the map). */
const DIE_HALF = TARGET_SIZE * 0.47;
const PIP_HIT = TARGET_SIZE * 0.0875;

/** Standard die pip layout for faces 1-6 on a 3x3 grid, in `size` units (same layout the Log tab draws). */
export function diePipPositions(face: DieFace, size: number): { x: number; y: number }[] {
  const at = (gx: number, gy: number) => ({ x: size * (0.2 + gx * 0.3), y: size * (0.2 + gy * 0.3) });
  switch (face) {
    case 1: return [at(1, 1)];
    case 2: return [at(0, 0), at(2, 2)];
    case 3: return [at(0, 0), at(1, 1), at(2, 2)];
    case 4: return [at(0, 0), at(2, 0), at(0, 2), at(2, 2)];
    case 5: return [at(0, 0), at(2, 0), at(1, 1), at(0, 2), at(2, 2)];
    case 6: return [at(0, 0), at(0, 1), at(0, 2), at(2, 0), at(2, 1), at(2, 2)];
  }
}

/** Die scoring on the 160 map: 10 on a pip, 5 elsewhere on the face, 0 off the face. */
export function dieScoreDot(d: { x: number; y: number }, face: DieFace): number {
  if (Math.abs(d.x - TARGET_SIZE / 2) > DIE_HALF || Math.abs(d.y - TARGET_SIZE / 2) > DIE_HALF) return 0;
  return diePipPositions(face, TARGET_SIZE).some((p) => Math.hypot(p.x - d.x, p.y - d.y) <= PIP_HIT) ? 10 : 5;
}

export function ringScore(a: { x: number; y: number }, disc: Disc): number {
  const d = Math.hypot(a.x - disc.cx, a.y - disc.cy) / disc.r;
  if (d >= 1) return 0;
  return 10 - Math.floor(d * 10);
}

/** Maps frame pixels to the 160-unit target map the History view draws (center 80,80, radius 80). */
export function toDot(a: { x: number; y: number }, disc: Disc) {
  if (disc.half) {
    const k = DIE_HALF / disc.half;
    const c = (v: number) => Math.min(TARGET_SIZE, Math.max(0, v));
    return { x: c(TARGET_SIZE / 2 + (a.x - disc.cx) * k), y: c(TARGET_SIZE / 2 + (a.y - disc.cy) * k) };
  }
  const clamp = (v: number) => Math.min(TARGET_SIZE, Math.max(0, v));
  return { x: clamp(TARGET_SIZE / 2 + ((a.x - disc.cx) / disc.r) * (TARGET_SIZE / 2)), y: clamp(TARGET_SIZE / 2 + ((a.y - disc.cy) / disc.r) * (TARGET_SIZE / 2)) };
}

/** Scores one arrow in frame px for the disc's target (die when disc.half is set, otherwise rings). */
export function scoreArrow(a: { x: number; y: number }, disc: Disc, face: DieFace = 1): number {
  return disc.half ? dieScoreDot(toDot(a, disc), face) : ringScore(a, disc);
}

export type KioskEnd = { n: number; startedAt: number; arrows: { x: number; y: number; score: number; face?: DieFace }[] };

/** Same rule as the Log tab's calcPattern: average offset of the dots from center. */
export function patternFromDots(dots: { x: number; y: number }[]): "center" | "left" | "right" | "high" | "low" | "scattered" {
  if (!dots.length) return "center";
  const mx = dots.reduce((s, d) => s + d.x, 0) / dots.length - TARGET_SIZE / 2;
  const my = dots.reduce((s, d) => s + d.y, 0) / dots.length - TARGET_SIZE / 2;
  const spread = Math.sqrt(dots.reduce((s, d) => s + (d.x - TARGET_SIZE / 2 - mx) ** 2 + (d.y - TARGET_SIZE / 2 - my) ** 2, 0) / dots.length);
  if (spread > 32) return "scattered";
  if (Math.abs(mx) < 14 && Math.abs(my) < 14) return "center";
  return Math.abs(mx) > Math.abs(my) ? (mx < 0 ? "left" : "right") : my < 0 ? "high" : "low";
}

export function buildSession(opts: {
  startedAt: number;
  endedAt: number;
  distance: number;
  ends: KioskEnd[];
  endReason: "manual" | "idle";
  photoUrl?: string;
  photoThumb?: string;
  tz?: string;
  target?: TargetKind;
  scores?: Record<string, number>;
  focus?: number | null;
  stanceId?: string | null;
  environment?: string;
  arrowsPerEnd?: number;
}) {
  const all = opts.ends.flatMap((e) => e.arrows);
  const dots = all.map((a) => ({ x: a.x, y: a.y }));
  const total = all.reduce((s, a) => s + a.score, 0);
  const mins = Math.max(1, Math.round((opts.endedAt - opts.startedAt) / 60000));
  const d = new Date(opts.startedAt);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: opts.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: opts.tz, hour: "numeric", minute: "2-digit" }).format(d);
  const isDie = opts.target === "die";
  const faces = all.map((a) => a.face ?? 1);
  const faceCounts = faces.reduce<Record<number, number>>((m, f) => ({ ...m, [f]: (m[f] ?? 0) + 1 }), {});
  const mainFace = (Number(Object.entries(faceCounts).sort((a, b) => b[1] - a[1])[0]?.[0]) || 1) as DieFace;
  const endLines = opts.ends.map((e) => `End ${e.n}: ${e.arrows.map((a) => a.score).join(" ")} (${e.arrows.reduce((s, a) => s + a.score, 0)})`);
  const avg = all.length ? (total / all.length).toFixed(1) : "0";
  const notes = [
    `[Kiosk auto-tracked] ${isDie ? `Die face ${mainFace}, ` : ""}${all.length} arrows in ${opts.ends.length} end${opts.ends.length === 1 ? "" : "s"}, ${mins} min, avg ${avg} per arrow, ${opts.endReason === "idle" ? "auto-stopped after 10 min idle" : "stopped by archer"}.`,
    ...endLines,
    ...(opts.environment ? [`[Range conditions]\n${opts.environment}`] : []),
  ].join("\n");
  return {
    session: {
      id: opts.startedAt,
      ts: opts.startedAt,
      date,
      time,
      scores: opts.scores ?? { stance: 3, grip: 3, anchor: 3, alignment: 3, aim: 3, release: 3 },
      pattern: patternFromDots(dots),
      arrows: all.length,
      distance: opts.distance,
      focus: opts.focus ?? null,
      ...(opts.stanceId ? { stanceId: opts.stanceId } : {}),
      ...(opts.environment ? { environment: opts.environment } : {}),
      notes,
      dots,
      ...(isDie ? { targetType: "die" as const, dieFace: mainFace, dotFaces: faces } : {}),
      ...(opts.photoUrl ? { targetPhotoUrl: opts.photoUrl } : {}),
      ...(opts.photoThumb ? { targetPhotoThumb: opts.photoThumb } : {}),
    },
    mirrorNote: `Archery: shot ${all.length} arrows${isDie ? ` at the die (face ${mainFace})` : ""} in ${opts.ends.length} end${opts.ends.length === 1 ? "" : "s"} at ${opts.distance}m over ${mins} min (avg ${avg}). Logged by the Arrowzs kiosk.`,
  };
}

export function arrowsToEnd(n: number, startedAt: number, arrows: (TrackedArrow & { face?: DieFace })[], disc: Disc, defaultFace: DieFace = 1): KioskEnd {
  return { n, startedAt, arrows: arrows.map((a) => ({ ...toDot(a, disc), score: scoreArrow(a, disc, a.face ?? defaultFace), ...(disc.half ? { face: a.face ?? defaultFace } : {}) })) };
}
