import { test } from "node:test";
import assert from "node:assert/strict";
import { ArrowTracker } from "../src/kiosk/detector.ts";
import { buildSession, ringScore } from "../src/kiosk/scoring.ts";
import { mergeMirrorLog } from "../worker/mirror.js";

const W = 320, H = 240;
const disc = { cx: 160, cy: 120, r: 90 };
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function frame(blobs: { x: number; y: number; v: number }[] = [], hand = false) {
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ring = Math.floor(Math.hypot(x - 160, y - 120) / 18) % 2 ? 150 : 110;
    data[y * W + x] = ring + ((rnd() * 6) | 0);
  }
  for (const b of blobs) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) data[(b.y + dy) * W + b.x + dx] = b.v;
  if (hand) for (let y = 60; y < 200; y++) for (let x = 100; x < 220; x++) data[y * W + x] = 30;
  return { w: W, h: H, data };
}

function run(tr: ArrowTracker, f: () => ReturnType<typeof frame>, fromMs: number, ms: number) {
  const ev = [];
  for (let t = fromMs; t < fromMs + ms; t += 250) ev.push(...tr.process(f(), t));
  return ev;
}

test("detects landed arrows, ignores hand motion, detects pull", () => {
  const tr = new ArrowTracker(disc, 0);
  let ev = run(tr, () => frame(), 0, 3000);
  assert.equal(tr.arrows.length, 0);
  ev = run(tr, () => frame([], true), 3000, 1000);
  assert.equal(tr.arrows.length, 0);
  const a1 = [{ x: 170, y: 110, v: 20 }];
  ev = run(tr, () => frame(a1), 4000, 3000);
  assert.equal(ev.filter((e) => e.type === "arrow").length, 1);
  assert.equal(tr.arrows.length, 1);
  const a2 = [...a1, { x: 150, y: 140, v: 230 }];
  ev = run(tr, () => frame(a2), 7000, 3000);
  assert.equal(tr.arrows.length, 2);
  run(tr, () => frame([], true), 10000, 1000);
  ev = run(tr, () => frame(), 11000, 3000);
  assert.equal(tr.arrows.length, 0);
  assert.ok(ev.some((e) => e.type === "pull" && e.removed === 2));
});

test("lighting change rebaselines instead of counting arrows", () => {
  const tr = new ArrowTracker(disc, 0);
  run(tr, () => frame(), 0, 3000);
  const dark = () => { const f = frame(); for (let i = 0; i < f.data.length; i++) f.data[i] = Math.max(0, f.data[i] - 70); return f; };
  const ev = run(tr, dark, 3000, 4000);
  assert.equal(tr.arrows.length, 0);
  assert.ok(ev.some((e) => e.type === "rebaseline"));
});

test("scoring and session build", () => {
  assert.equal(ringScore({ x: 160, y: 120 }, disc), 10);
  assert.equal(ringScore({ x: 160 + 95, y: 120 }, disc), 0);
  const { session, mirrorNote } = buildSession({
    startedAt: Date.UTC(2026, 10, 15, 20), endedAt: Date.UTC(2026, 10, 15, 20, 30), distance: 10, tz: "America/Chicago", endReason: "idle",
    ends: [{ n: 1, startedAt: 0, arrows: [{ x: 80, y: 80, score: 10 }, { x: 90, y: 80, score: 9 }] }],
  });
  assert.equal(session.arrows, 2);
  assert.equal(session.date, "2026-11-15");
  assert.match(mirrorNote, /2 arrows/);
});

test("mirror merge never downgrades locked and keeps other fields", () => {
  const p = { logs: { "2026-11-15": { d: { archery: "locked", sleep: "showed" }, locked: true, disciplineNotes: { archery: "earlier" } } }, discs: [1] };
  const n = mergeMirrorLog(p, { date: "2026-11-15", disciplineId: "archery", note: "new", status: "showed" });
  assert.equal(n.logs["2026-11-15"].d.archery, "locked");
  assert.equal(n.logs["2026-11-15"].d.sleep, "showed");
  assert.equal(n.logs["2026-11-15"].locked, true);
  assert.equal(n.logs["2026-11-15"].disciplineNotes.archery, "earlier\n\nnew");
  assert.deepEqual(n.discs, [1]);
  const again = mergeMirrorLog(n, { date: "2026-11-15", disciplineId: "archery", note: "new", status: "showed" });
  assert.equal(again.logs["2026-11-15"].disciplineNotes.archery, "earlier\n\nnew");
  const m = mergeMirrorLog({ logs: {} }, { date: "2026-11-16", disciplineId: "archery", note: "x", status: "showed" });
  assert.equal(m.logs["2026-11-16"].d.archery, "showed");
});

import { summarize, biasLabel } from "../src/kiosk/dashboard.ts";

test("dashboard summary: scoring, streak, week totals, bias", () => {
  const ring = (n: number) => ({ x: 80 + (10 - n) * 8 + 1, y: 80 });
  const mk = (id: number, date: string, scores: number[]) => ({ id, date, arrows: scores.length, distance: 10, dots: scores.map(ring) });
  const s = summarize([mk(1, "2026-11-13", [10, 9, 8]), mk(2, "2026-11-14", [7, 7, 7, 7]), mk(3, "2026-11-15", [10, 10])], "2026-11-15");
  assert.equal(s.streak, 3);
  assert.equal(s.week.arrows, 9);
  assert.equal(s.today.arrows, 2);
  assert.equal(s.last?.points, 20);
  assert.equal(s.days.length, 14);
  assert.equal(s.days[13].arrows, 2);
  assert.equal(s.byDistance[0].arrows, 9);
  assert.equal(biasLabel(s.bias), "right");
  assert.equal(summarize([], "2026-11-15").streak, 0);
  assert.equal(summarize([mk(1, "2026-11-10", [5])], "2026-11-15").streak, 0);
});

import { dieScoreDot, scoreArrow, toDot } from "../src/kiosk/scoring.ts";

test("die scoring: pip 10, face 5, off 0, and session carries die metadata", () => {
  const dd = { cx: 160, cy: 120, r: 50 * 1.42, half: 50 };
  assert.equal(scoreArrow({ x: 160, y: 120 }, dd, 1), 10);
  assert.equal(scoreArrow({ x: 160, y: 120 }, dd, 2), 5);
  assert.equal(scoreArrow({ x: 160 + 60, y: 120 }, dd, 1), 0);
  assert.equal(dieScoreDot(toDot({ x: 160 - 30, y: 120 - 30 }, dd), 2), 10);
  const { session } = buildSession({ startedAt: 1e12, endedAt: 1e12 + 6e5, distance: 10, endReason: "manual", target: "die", ends: [{ n: 1, startedAt: 1e12, arrows: [{ x: 80, y: 80, score: 10, face: 3 }, { x: 80, y: 80, score: 10, face: 3 }] }] });
  assert.equal((session as { targetType?: string }).targetType, "die");
  assert.equal((session as { dieFace?: number }).dieFace, 3);
  const s = summarize([{ ...session, id: 1 } as never], "2026-11-15");
  assert.equal(s.target.type, "die");
  assert.equal(s.last?.points, 20);
});
