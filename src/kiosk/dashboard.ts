import { dieScoreDot, type DieFace } from "./scoring.ts";

export type Dot = { x: number; y: number };
export type SessionLike = { id: number; ts?: number; date: string; time?: string; arrows: number; distance: number; dots?: Dot[]; pattern?: string; targetType?: "ring" | "die"; dieFace?: number; dotFaces?: number[]; targetPhotoUrl?: string; targetPhotoThumb?: string; notes?: string };

const C = 80;
export const dotScore = (d: Dot) => {
  const r = Math.hypot(d.x - C, d.y - C) / C;
  return r >= 1 ? 0 : 10 - Math.floor(r * 10);
};

export type SessionStat = { id: number; date: string; time: string; arrows: number; points: number; avg: number; distance: number; groupSize: number; bias: { x: number; y: number }; photo?: string; scored: boolean; target: "ring" | "die"; face?: number };

export function sessionStat(s: SessionLike): SessionStat {
  const dots = s.dots ?? [];
  const die = s.targetType === "die";
  const points = dots.reduce((a, d, i) => a + (die ? dieScoreDot(d, (s.dotFaces?.[i] ?? s.dieFace ?? 1) as DieFace) : dotScore(d)), 0);
  const cx = dots.length ? dots.reduce((a, d) => a + d.x, 0) / dots.length : C;
  const cy = dots.length ? dots.reduce((a, d) => a + d.y, 0) / dots.length : C;
  const spread = dots.length ? Math.sqrt(dots.reduce((a, d) => a + (d.x - cx) ** 2 + (d.y - cy) ** 2, 0) / dots.length) / C : 0;
  return {
    id: s.id, date: s.date, time: s.time ?? "", arrows: s.arrows || dots.length, points,
    avg: dots.length ? points / dots.length : 0, distance: s.distance, groupSize: spread,
    bias: { x: (cx - C) / C, y: (cy - C) / C }, photo: s.targetPhotoUrl || s.targetPhotoThumb, scored: dots.length > 0, target: die ? "die" : "ring", face: die ? s.dieFace : undefined,
  };
}

const dayMs = 864e5;
const dayNum = (iso: string) => Math.floor(Date.parse(iso + "T00:00:00Z") / dayMs);
export const shiftDay = (iso: string, n: number) => new Date((dayNum(iso) + n) * dayMs).toISOString().slice(0, 10);

export function biasLabel(b: { x: number; y: number }): string {
  const mag = Math.hypot(b.x, b.y);
  if (mag < 0.08) return "centered";
  const v = Math.abs(b.y) > 0.05 ? (b.y < 0 ? "high" : "low") : "";
  const h = Math.abs(b.x) > 0.05 ? (b.x < 0 ? "left" : "right") : "";
  return [v, h].filter(Boolean).join(" ");
}

export type Summary = {
  total: { sessions: number; arrows: number };
  last: SessionStat | null;
  prev: SessionStat | null;
  today: { arrows: number; sessions: number };
  week: { sessions: number; arrows: number; avg: number };
  month: { sessions: number; arrows: number; avg: number };
  streak: number;
  best: SessionStat | null;
  days: { date: string; arrows: number; avg: number }[];
  trend: { id: number; avg: number; date: string }[];
  recent: SessionStat[];
  byDistance: { distance: number; sessions: number; arrows: number; avg: number }[];
  impacts: Dot[];
  bias: { x: number; y: number };
  groupTrend: number | null;
  target: { type: "ring" | "die"; face: number };
};

const agg = (st: SessionStat[]) => {
  const scored = st.filter((s) => s.scored);
  const arrows = scored.reduce((a, s) => a + s.arrows, 0);
  return { sessions: st.length, arrows: st.reduce((a, s) => a + s.arrows, 0), avg: arrows ? scored.reduce((a, s) => a + s.points, 0) / arrows : 0 };
};

export function summarize(sessions: SessionLike[], today: string): Summary {
  const stats = sessions.map(sessionStat).sort((a, b) => a.id - b.id);
  const scoredStats = stats.filter((s) => s.scored);
  const inRange = (n: number) => stats.filter((s) => dayNum(s.date) > dayNum(today) - n && dayNum(s.date) <= dayNum(today));
  const dateSet = new Set(stats.map((s) => s.date));
  let streak = 0;
  let d = dateSet.has(today) ? today : shiftDay(today, -1);
  while (dateSet.has(d)) { streak++; d = shiftDay(d, -1); }
  const days = Array.from({ length: 14 }, (_, i) => {
    const date = shiftDay(today, i - 13);
    const a = agg(stats.filter((s) => s.date === date));
    return { date, arrows: a.arrows, avg: a.avg };
  });
  const byDist = new Map<number, SessionStat[]>();
  for (const s of stats) byDist.set(s.distance, [...(byDist.get(s.distance) ?? []), s]);
  const recentDots = sessions.filter((s) => dayNum(s.date) > dayNum(today) - 30).flatMap((s) => s.dots ?? []);
  const lastFive = scoredStats.slice(-5), prevFive = scoredStats.slice(-10, -5);
  const gm = (a: SessionStat[]) => (a.length ? a.reduce((x, s) => x + s.groupSize, 0) / a.length : null);
  const gl = gm(lastFive), gp = gm(prevFive);
  const nb = recentDots.length;
  return {
    total: { sessions: stats.length, arrows: stats.reduce((a, s) => a + s.arrows, 0) },
    last: stats.at(-1) ?? null,
    prev: stats.at(-2) ?? null,
    today: { arrows: agg(stats.filter((s) => s.date === today)).arrows, sessions: stats.filter((s) => s.date === today).length },
    week: agg(inRange(7)),
    month: agg(inRange(30)),
    streak,
    best: scoredStats.filter((s) => s.arrows >= 6).sort((a, b) => b.avg - a.avg)[0] ?? null,
    days,
    trend: scoredStats.slice(-20).map((s) => ({ id: s.id, avg: s.avg, date: s.date })),
    recent: stats.slice(-6).reverse(),
    byDistance: [...byDist].map(([distance, a]) => ({ distance, ...agg(a) })).sort((a, b) => a.distance - b.distance),
    impacts: recentDots.slice(-300),
    bias: nb ? { x: (recentDots.reduce((a, d) => a + d.x, 0) / nb - C) / C, y: (recentDots.reduce((a, d) => a + d.y, 0) / nb - C) / C } : { x: 0, y: 0 },
    target: { type: stats.at(-1)?.target ?? "die", face: stats.at(-1)?.face ?? 1 },
    groupTrend: gl !== null && gp !== null ? gl - gp : null,
  };
}
