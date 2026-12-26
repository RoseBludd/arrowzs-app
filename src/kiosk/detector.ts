/**
 * Arrow tracker: pure frame-differencing engine, no DOM. Feed grayscale frames, get events.
 *
 * Model: a fixed camera watches the target face. While people or hands move the frame is "busy".
 * Once the scene has been still for `settleMs`, the frame is compared with the last settled
 * reference. Small new blobs inside the target disc are arrows that landed; small blobs sitting on
 * a known arrow are arrows that were pulled. The reference then advances to the settled frame.
 */

export type Gray = { w: number; h: number; data: Uint8Array };
/** `r` is the tracking radius. `half` (die targets only) is half the face side in frame px; r = half * DIE_TRACK_FACTOR. */
export type Disc = { cx: number; cy: number; r: number; half?: number };
export type TrackedArrow = { id: number; x: number; y: number; t: number };
export type TrackerEvent =
  | { type: "arrow"; arrow: TrackedArrow; count: number }
  | { type: "pull"; removed: number; remaining: number }
  | { type: "rebaseline"; reason: string };

export type TrackerConfig = {
  settleMs: number;
  motionThreshold: number;
  pixelDelta: number;
  minArea: number;
  maxAreaFrac: number;
  lightingFrac: number;
};

export const DEFAULT_CONFIG: TrackerConfig = {
  settleMs: 1200,
  motionThreshold: 0.01,
  pixelDelta: 28,
  minArea: 5,
  maxAreaFrac: 0.05,
  lightingFrac: 0.35,
};

function boxBlur(src: Gray): Uint8Array {
  const { w, h, data } = src;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += data[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = (s / n) | 0;
    }
  }
  return out;
}

type Blob = { area: number; cx: number; cy: number; pixels: number[] };

function blobsInDisc(diff: Uint8Array, w: number, h: number, disc: Disc, delta: number): Blob[] {
  const seen = new Uint8Array(w * h);
  const out: Blob[] = [];
  const r2 = disc.r * disc.r;
  const inDisc = (x: number, y: number) => (x - disc.cx) ** 2 + (y - disc.cy) ** 2 <= r2;
  for (let y0 = Math.max(0, Math.floor(disc.cy - disc.r)); y0 <= Math.min(h - 1, Math.ceil(disc.cy + disc.r)); y0++) {
    for (let x0 = Math.max(0, Math.floor(disc.cx - disc.r)); x0 <= Math.min(w - 1, Math.ceil(disc.cx + disc.r)); x0++) {
      const i0 = y0 * w + x0;
      if (seen[i0] || diff[i0] < delta || !inDisc(x0, y0)) continue;
      const stack = [i0];
      seen[i0] = 1;
      const pixels: number[] = [];
      let sx = 0, sy = 0;
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % w, y = (i / w) | 0;
        pixels.push(i);
        sx += x;
        sy += y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (seen[ni] || diff[ni] < delta || !inDisc(nx, ny)) continue;
            seen[ni] = 1;
            stack.push(ni);
          }
        }
      }
      out.push({ area: pixels.length, cx: sx / pixels.length, cy: sy / pixels.length, pixels });
    }
  }
  return out;
}

export class ArrowTracker {
  private cfg: TrackerConfig;
  private disc: Disc;
  private ref: Uint8Array | null = null;
  private prev: Uint8Array | null = null;
  private lastMotionAt = 0;
  private nextId = 1;
  arrows: TrackedArrow[] = [];
  /** Epoch ms of the last arrow landing or pull, used for the idle auto-stop. */
  lastActivityAt = 0;

  constructor(disc: Disc, startMs: number, cfg: Partial<TrackerConfig> = {}) {
    this.disc = disc;
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
    this.lastActivityAt = startMs;
    this.lastMotionAt = startMs;
  }

  /** Manual correction from the UI. */
  addManual(x: number, y: number, t: number): TrackedArrow {
    const a = { id: this.nextId++, x, y, t };
    this.arrows.push(a);
    this.lastActivityAt = t;
    return a;
  }
  removeArrow(id: number) {
    this.arrows = this.arrows.filter((a) => a.id !== id);
  }

  process(frame: Gray, now: number): TrackerEvent[] {
    const { w, h } = frame;
    const cur = boxBlur(frame);
    const events: TrackerEvent[] = [];
    if (!this.ref || !this.prev) {
      this.ref = cur;
      this.prev = cur;
      return [{ type: "rebaseline", reason: "start" }];
    }

    let moved = 0;
    for (let i = 0; i < cur.length; i++) if (Math.abs(cur[i] - this.prev[i]) > 20) moved++;
    this.prev = cur;
    if (moved / cur.length > this.cfg.motionThreshold) {
      this.lastMotionAt = now;
      return events;
    }
    if (now - this.lastMotionAt < this.cfg.settleMs) return events;

    const diff = new Uint8Array(cur.length);
    let discPx = 0, changed = 0;
    const r2 = this.disc.r ** 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = Math.abs(cur[i] - this.ref[i]);
        diff[i] = d;
        if ((x - this.disc.cx) ** 2 + (y - this.disc.cy) ** 2 <= r2) {
          discPx++;
          if (d >= this.cfg.pixelDelta) changed++;
        }
      }
    }
    if (discPx && changed / discPx > this.cfg.lightingFrac) {
      this.ref = cur;
      return [{ type: "rebaseline", reason: "lighting or camera shift" }];
    }

    const maxArea = discPx * this.cfg.maxAreaFrac;
    const blobs = blobsInDisc(diff, w, h, this.disc, this.cfg.pixelDelta);
    if (blobs.some((b) => b.area > maxArea)) return events;

    let removed = 0;
    for (const b of blobs) {
      if (b.area < this.cfg.minArea) continue;
      const reach = Math.max(6, Math.sqrt(b.area) * 1.5 + 4);
      const near = this.arrows.filter((a) => Math.hypot(a.x - b.cx, a.y - b.cy) <= reach);
      if (near.length) {
        const ids = new Set(near.map((a) => a.id));
        this.arrows = this.arrows.filter((a) => !ids.has(a.id));
        removed += near.length;
      } else {
        const a = { id: this.nextId++, x: b.cx, y: b.cy, t: now };
        this.arrows.push(a);
        this.lastActivityAt = now;
        events.push({ type: "arrow", arrow: a, count: this.arrows.length });
      }
    }
    if (removed > 0) {
      this.lastActivityAt = now;
      events.push({ type: "pull", removed, remaining: this.arrows.length });
    }
    this.ref = cur;
    return events;
  }
}
