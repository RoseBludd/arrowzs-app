import { useState, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

const STORAGE_KEY_V5 = "arrowzs-sight-v5";
const STORAGE_KEY_V4 = "arrowzs-sight-v4";

const DEFAULT_BOW_ID = "bow-grey-genesis";
const DEFAULT_BOW_NAME = "Grey Genesis compound bow";

const DISTANCES = ["10 yd", "15 yd", "20 yd", "25 yd", "30 yd"] as const;

/** Matches App.tsx palette */
const C = {
  bg: "#07101a",
  card: "#0d1b2a",
  card2: "#111f30",
  border: "#1a2d40",
  accent: "#7c3aed",
  accentL: "#a78bfa",
  cyan: "#22d3ee",
  yellow: "#f59e0b",
  text: "#f0f6ff",
  muted: "#64748b",
  green: "#10b981",
};

type Dist = (typeof DISTANCES)[number];
type Mark = { x: number; y: number };
type Marks = Partial<Record<Dist, Mark>>;

type Bow = { id: string; name: string };

type SightStore = {
  bows: Bow[];
  selectedBowId: string;
  marksByBow: Record<string, Marks>;
};

function defaultStore(): SightStore {
  return {
    bows: [{ id: DEFAULT_BOW_ID, name: DEFAULT_BOW_NAME }],
    selectedBowId: DEFAULT_BOW_ID,
    marksByBow: { [DEFAULT_BOW_ID]: {} },
  };
}

function normalizeStore(s: SightStore): SightStore {
  const bows = s.bows.length ? s.bows : defaultStore().bows;
  const marksByBow = { ...s.marksByBow };
  for (const b of bows) {
    if (!marksByBow[b.id] || typeof marksByBow[b.id] !== "object") marksByBow[b.id] = {};
  }
  let selectedBowId = s.selectedBowId;
  if (!bows.some((b) => b.id === selectedBowId)) selectedBowId = bows[0].id;
  return { bows, selectedBowId, marksByBow };
}

function migrateFromUnknown(raw: unknown): SightStore {
  if (!raw || typeof raw !== "object") return defaultStore();
  const o = raw as Record<string, unknown>;

  if (o.version === 5 && Array.isArray(o.bows)) {
    const bows = o.bows as Bow[];
    const selectedBowId = typeof o.selectedBowId === "string" ? o.selectedBowId : DEFAULT_BOW_ID;
    const marksByBow =
      o.marksByBow && typeof o.marksByBow === "object" ? (o.marksByBow as Record<string, Marks>) : {};
    return normalizeStore({ bows, selectedBowId, marksByBow });
  }

  const legacy = o as Partial<Record<Dist, Mark>>;
  const def = defaultStore();
  const cleaned: Marks = {};
  for (const d of DISTANCES) {
    const m = legacy[d];
    if (m && typeof m === "object" && typeof m.x === "number" && typeof m.y === "number") cleaned[d] = m;
  }
  def.marksByBow[DEFAULT_BOW_ID] = cleaned;
  return def;
}

function loadSightStore(): SightStore {
  try {
    const v5 = localStorage.getItem(STORAGE_KEY_V5);
    if (v5) return migrateFromUnknown(JSON.parse(v5));

    const v4 = localStorage.getItem(STORAGE_KEY_V4);
    if (v4) {
      const s = migrateFromUnknown(JSON.parse(v4));
      persistSightStore(s);
      try {
        localStorage.removeItem(STORAGE_KEY_V4);
      } catch {
        /* ignore */
      }
      return s;
    }
  } catch {
    /* ignore */
  }
  return defaultStore();
}

function persistSightStore(store: SightStore) {
  try {
    const normalized = normalizeStore(store);
    localStorage.setItem(STORAGE_KEY_V5, JSON.stringify({ version: 5, ...normalized }));
  } catch {
    /* ignore */
  }
}

const SightPicture = ({
  mark,
  onTap,
  mode,
  dist,
  allMarks,
}: {
  mark: Mark | null;
  onTap: (m: Mark) => void;
  mode: string;
  dist: Dist;
  allMarks: Marks;
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const W = 360;
  const H = 360;

  const rim = { l: 22, r: 20, t: 22, b: 18 };
  const win = { x: rim.l, y: rim.t, w: W - rim.l - rim.r, h: H - rim.t - rim.b };

  const markPx = mark ? { x: (mark.x / 100) * W, y: (mark.y / 100) * H } : null;
  /** Lip / groove track the aim mark while placing or viewing, so the crosshair matches the green mark. */
  const defaultLipX = win.x + win.w * 0.62;
  const defaultGrooveY = win.y + win.h * 0.27;
  const lip = {
    x: markPx ? markPx.x : defaultLipX,
    y: win.y,
  };
  const groove = {
    x: win.x + win.w,
    y: markPx ? markPx.y : defaultGrooveY,
  };

  const applyClientToMark = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg || mode !== "calibrate") return;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = pt.matrixTransform(ctm.inverse());
    if (p.x < win.x + 2 || p.x > win.x + win.w - 2 || p.y < win.y + 2 || p.y > win.y + win.h - 2) return;
    onTap({ x: (p.x / W) * 100, y: (p.y / H) * 100 });
  };

  const onCalHitPointerDown = (e: ReactPointerEvent<SVGRectElement>) => {
    if (mode !== "calibrate") return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    applyClientToMark(e.clientX, e.clientY);
  };

  const onCalHitPointerMove = (e: ReactPointerEvent<SVGRectElement>) => {
    if (mode !== "calibrate") return;
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.preventDefault();
    applyClientToMark(e.clientX, e.clientY);
  };

  const onCalHitPointerUpOrCancel = (e: ReactPointerEvent<SVGRectElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
  };

  const tgtMap: Record<Dist, { r: number }> = {
    "10 yd": { r: 112 },
    "15 yd": { r: 90 },
    "20 yd": { r: 72 },
    "25 yd": { r: 57 },
    "30 yd": { r: 45 },
  };
  const tgt = tgtMap[dist];
  const tCx = win.x + win.w * 0.5;
  const tCy = win.y + win.h * 0.54;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      style={{
        cursor: mode === "calibrate" ? "crosshair" : "default",
        display: "block",
        touchAction: mode === "calibrate" ? "none" : "manipulation",
      }}
    >
      <defs>
        <pattern id="sightRt" x="0" y="0" width="3" height="3" patternUnits="userSpaceOnUse">
          <rect width="3" height="3" fill="#525c4a" />
          <circle cx="1.5" cy="1.5" r=".45" fill="#464f3f" opacity=".8" />
        </pattern>
        <radialGradient id="sightTglow" cx="50%" cy="50%">
          <stop offset="0%" stopColor="#1a1a2a" />
          <stop offset="100%" stopColor="#090912" />
        </radialGradient>
        <clipPath id="sightWc">
          <rect x={win.x} y={win.y} width={win.w} height={win.h} />
        </clipPath>
      </defs>

      <rect width={W} height={H} fill="url(#sightRt)" />

      <g clipPath="url(#sightWc)">
        <rect x={win.x} y={win.y} width={win.w} height={win.h} fill="url(#sightTglow)" />
        <rect x={win.x} y={win.y} width={win.w} height={win.h} fill="none" stroke="#000" strokeWidth="28" opacity=".45" />

        {Object.entries(allMarks)
          .filter(([d]) => d !== dist)
          .map(([d, pos]) => {
            if (!pos) return null;
            const px = (pos.x / 100) * W;
            const py = (pos.y / 100) * H;
            return (
              <g key={d} opacity=".2">
                <circle cx={px} cy={py} r="5" fill="none" stroke={C.muted} strokeWidth="1" />
                <text x={px} y={py + 12} textAnchor="middle" fontSize="7" fill={C.muted} fontFamily="Inter,system-ui,sans-serif">
                  {d}
                </text>
              </g>
            );
          })}

        {[1, 0.78, 0.56, 0.36, 0.18, 0.07].map((s, i) => {
          const cols = ["#1a3060", "#1a5898", "#bb1a1a", "#ccbb00", "#f5f5f5", "#111"];
          return (
            <circle
              key={i}
              cx={tCx}
              cy={tCy}
              r={tgt.r * s}
              fill={cols[i]}
              stroke="rgba(0,0,0,.3)"
              strokeWidth={i === 0 ? 0 : 0.5}
            />
          );
        })}
        {[0.78, 0.56, 0.36, 0.18].map((s, i) => (
          <circle key={i} cx={tCx} cy={tCy} r={tgt.r * s} fill="none" stroke="rgba(0,0,0,.4)" strokeWidth=".6" />
        ))}
      </g>

      <line x1={win.x} y1={win.y} x2={win.x} y2={win.y + win.h} stroke="#7a8a68" strokeWidth="1" opacity=".5" />
      <line x1={win.x + win.w} y1={win.y} x2={win.x + win.w} y2={win.y + win.h} stroke="#3a4230" strokeWidth="1" opacity=".6" />
      <line x1={win.x} y1={win.y} x2={win.x + win.w} y2={win.y} stroke="#7a8a68" strokeWidth="1" opacity=".4" />
      <line x1={win.x} y1={win.y + win.h} x2={win.x + win.w} y2={win.y + win.h} stroke="#3a4230" strokeWidth="1" opacity=".4" />

      <rect x={lip.x - 14} y={win.y - 7} width="28" height="9" rx="2" fill="#343d2e" />
      <rect x={lip.x - 9} y={win.y - 5} width="18" height="5" rx="1" fill="#1c2018" />

      <rect x={win.x + win.w - 2} y={groove.y - 8} width="12" height="16" rx="2" fill="#343d2e" />
      <rect x={win.x + win.w} y={groove.y - 5} width="8" height="10" rx="1" fill="#181c14" />

      <line x1={lip.x} y1={win.y + 3} x2={lip.x} y2={win.y + win.h - 3} stroke={C.cyan} strokeWidth="1" strokeDasharray="5 4" opacity=".6" />
      <line x1={win.x + 3} y1={groove.y} x2={win.x + win.w - 3} y2={groove.y} stroke={C.yellow} strokeWidth="1" strokeDasharray="5 4" opacity=".6" />

      <circle cx={lip.x} cy={groove.y} r="6" fill="none" stroke="#ffffff20" strokeWidth="1" />
      <circle cx={lip.x} cy={groove.y} r="2" fill="#ffffff30" />

      {markPx && (
        <g>
          <circle cx={markPx.x} cy={markPx.y} r="18" fill="none" stroke={C.green} strokeWidth="1.5" opacity=".9" />
          <circle cx={markPx.x} cy={markPx.y} r="4.5" fill={C.green} />
          <line x1={markPx.x - 14} y1={markPx.y} x2={markPx.x + 14} y2={markPx.y} stroke={C.green} strokeWidth="1.5" />
          <line x1={markPx.x} y1={markPx.y - 14} x2={markPx.x} y2={markPx.y + 14} stroke={C.green} strokeWidth="1.5" />
          <rect x={markPx.x - 18} y={markPx.y + 20} width="36" height="14" rx="3" fill="#000000CC" />
          <text
            x={markPx.x}
            y={markPx.y + 30}
            textAnchor="middle"
            fontSize="9"
            fill={C.green}
            fontWeight="800"
            fontFamily="Inter,system-ui,sans-serif"
          >
            {dist}
          </text>
        </g>
      )}

      {mode === "calibrate" && !mark && (
        <>
          <rect x={win.x} y={win.y} width={win.w} height={win.h} fill="none" stroke={C.cyan} strokeWidth="1.5" strokeDasharray="6 5" opacity=".45" />
          <rect x={win.x + win.w / 2 - 90} y={win.y + win.h / 2 - 14} width="180" height="26" rx="5" fill="#000000DD" />
          <text
            x={win.x + win.w / 2}
            y={win.y + win.h / 2 + 4}
            textAnchor="middle"
            fontSize="11"
            fill={C.cyan}
            fontWeight="600"
            fontFamily="Inter,system-ui,sans-serif"
          >
            Tap or drag aim, then Set aim point — {dist}
          </text>
        </>
      )}

      <line x1={win.x + win.w + 18} y1="0" x2={win.x + win.w + 14} y2={H} stroke="#88888840" strokeWidth="1.5" />

      {mode === "calibrate" && (
        <rect
          x={win.x}
          y={win.y}
          width={win.w}
          height={win.h}
          fill="transparent"
          style={{ touchAction: "none", cursor: "crosshair" }}
          onPointerDown={onCalHitPointerDown}
          onPointerMove={onCalHitPointerMove}
          onPointerUp={onCalHitPointerUpOrCancel}
          onPointerCancel={onCalHitPointerUpOrCancel}
        />
      )}
    </svg>
  );
};

const cardStyle = {
  background: C.card,
  border: `1px solid ${C.border}`,
  borderRadius: 14,
  padding: 16,
} as const;

const labelStyle = {
  margin: "0 0 12px",
  fontWeight: 700,
  fontSize: 10,
  color: C.muted,
  textTransform: "uppercase" as const,
  letterSpacing: ".1em",
};

export default function SightPicturePage() {
  const [store, setStore] = useState<SightStore>(() => defaultStore());
  const [dist, setDist] = useState<Dist>("10 yd");
  const [mode, setMode] = useState<"view" | "calibrate">("view");
  const [pending, setPending] = useState<Mark | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [addingBow, setAddingBow] = useState(false);
  const [newBowName, setNewBowName] = useState("");

  useEffect(() => {
    setStore(loadSightStore());
  }, []);

  const commit = (next: SightStore) => {
    const n = normalizeStore(next);
    setStore(n);
    persistSightStore(n);
  };

  const selectedBow = store.bows.find((b) => b.id === store.selectedBowId);
  const marks = store.marksByBow[store.selectedBowId] ?? {};

  const saveMark = () => {
    if (!pending) return;
    const u = { ...marks, [dist]: pending };
    const marksByBow = { ...store.marksByBow, [store.selectedBowId]: u };
    commit({ ...store, marksByBow });
    setSavedFlash(true);
    setTimeout(() => {
      setSavedFlash(false);
      setMode("view");
      setPending(null);
    }, 1200);
  };

  const clearMark = () => {
    const u = { ...marks };
    delete u[dist];
    const marksByBow = { ...store.marksByBow, [store.selectedBowId]: u };
    commit({ ...store, marksByBow });
  };

  const onSelectBow = (bowId: string) => {
    setMode("view");
    setPending(null);
    commit({ ...store, selectedBowId: bowId });
  };

  const addBow = () => {
    const name = newBowName.trim();
    if (!name) return;
    const id = crypto.randomUUID();
    const bows = [...store.bows, { id, name }];
    const marksByBow = { ...store.marksByBow, [id]: {} };
    commit({ bows, selectedBowId: id, marksByBow });
    setNewBowName("");
    setAddingBow(false);
    setMode("view");
    setPending(null);
  };

  const display = pending ?? marks[dist] ?? null;
  const savedCount = Object.keys(marks).filter((k) => marks[k as Dist]).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={cardStyle}>
        <p style={labelStyle}>Sight picture</p>
        <p style={{ margin: 0, fontSize: 13, color: C.text, lineHeight: 1.45 }}>
          Genesis-style riser window: <span style={{ color: C.cyan }}>lip</span> and <span style={{ color: C.yellow }}>groove</span> references.
          Calibrate per <strong style={{ color: C.text }}>bow</strong> and yardage — stored on this device.
        </p>
        {savedCount > 0 && (
          <div
            style={{
              marginTop: 12,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              background: `${C.green}15`,
              border: `1px solid ${C.green}30`,
              borderRadius: 20,
              padding: "4px 10px",
              fontSize: 11,
              color: C.green,
              fontWeight: 700,
            }}
          >
            {savedCount} distance{savedCount === 1 ? "" : "es"} for {selectedBow?.name ?? "this bow"}
          </div>
        )}
      </div>

      <div style={{ ...cardStyle, padding: 14 }}>
        <p style={{ ...labelStyle, marginBottom: 8 }}>Bow</p>
        <select
          value={store.selectedBowId}
          onChange={(e) => onSelectBow(e.target.value)}
          style={{
            width: "100%",
            padding: "10px 12px",
            borderRadius: 10,
            border: `1px solid ${C.border}`,
            background: C.card2,
            color: C.text,
            fontSize: 14,
            fontWeight: 600,
            outline: "none",
            cursor: "pointer",
            marginBottom: 10,
          }}
        >
          {store.bows.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        {!addingBow ? (
          <button
            type="button"
            onClick={() => setAddingBow(true)}
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              border: `1px dashed ${C.accent}55`,
              background: `${C.accent}10`,
              color: C.accentL,
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            + Add another bow
          </button>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <input
              type="text"
              value={newBowName}
              onChange={(e) => setNewBowName(e.target.value)}
              placeholder="Bow name (e.g. backup hunting rig)"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "10px 12px",
                borderRadius: 10,
                border: `1px solid ${C.border}`,
                background: C.bg,
                color: C.text,
                fontSize: 14,
                outline: "none",
              }}
              autoFocus
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={() => {
                  setAddingBow(false);
                  setNewBowName("");
                }}
                style={{
                  flex: 1,
                  padding: 10,
                  borderRadius: 10,
                  border: `1px solid ${C.border}`,
                  background: C.card,
                  color: C.muted,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={addBow}
                disabled={!newBowName.trim()}
                style={{
                  flex: 2,
                  padding: 10,
                  borderRadius: 10,
                  border: "none",
                  background: newBowName.trim() ? `linear-gradient(135deg, ${C.accent}, #a78bfa)` : C.border,
                  color: "#fff",
                  fontWeight: 800,
                  cursor: newBowName.trim() ? "pointer" : "default",
                }}
              >
                Create & select
              </button>
            </div>
          </div>
        )}
      </div>

      <div style={{ display: "flex", gap: 5, overflowX: "auto", paddingBottom: 2 }}>
        {DISTANCES.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => {
              setDist(d);
              setMode("view");
              setPending(null);
            }}
            style={{
              padding: "6px 12px",
              borderRadius: 8,
              border: `1.5px solid ${dist === d ? C.cyan : C.border}`,
              background: dist === d ? `${C.cyan}18` : C.card2,
              color: dist === d ? C.cyan : C.muted,
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
              whiteSpace: "nowrap",
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            {d}
            {marks[d] && <span style={{ width: 5, height: 5, borderRadius: "50%", background: C.green, display: "inline-block" }} />}
          </button>
        ))}
      </div>

      <div
        style={{
          border: `1px solid ${mode === "calibrate" ? `${C.cyan}50` : C.border}`,
          borderRadius: 14,
          overflow: "hidden",
          background: "#040c14",
          transition: "border-color .2s",
        }}
      >
        <SightPicture mark={display} onTap={setPending} mode={mode} dist={dist} allMarks={marks} />
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        {[
          { color: C.cyan, label: "Lip — L/R" },
          { color: C.yellow, label: "Groove — height" },
          { color: C.green, label: "Aim mark" },
        ].map(({ color, label }) => (
          <div
            key={label}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              background: C.card2,
              border: `1px solid ${C.border}`,
              borderRadius: 8,
              padding: "5px 8px",
              flex: 1,
              minWidth: 0,
            }}
          >
            <div style={{ width: 14, height: 2, background: color, borderRadius: 1, flexShrink: 0 }} />
            <span style={{ fontSize: 9, color, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
          </div>
        ))}
      </div>

      {savedCount > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {DISTANCES.filter((d) => marks[d]).map((d) => (
            <div
              key={d}
              style={{
                background: d === dist ? `${C.green}15` : C.card2,
                border: `1px solid ${d === dist ? `${C.green}40` : C.border}`,
                borderRadius: 8,
                padding: "4px 10px",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <div style={{ width: 5, height: 5, borderRadius: "50%", background: C.green }} />
              <span style={{ fontSize: 11, fontWeight: 700, color: d === dist ? C.green : C.text }}>{d}</span>
            </div>
          ))}
        </div>
      )}

      {mode === "view" ? (
        <button
          type="button"
          onClick={() => {
            setMode("calibrate");
            const existing = marks[dist];
            setPending(existing ? { ...existing } : null);
          }}
          style={{
            width: "100%",
            padding: 13,
            borderRadius: 12,
            border: "none",
            background: `linear-gradient(135deg, ${C.accent}, #a78bfa)`,
            color: "#fff",
            fontSize: 14,
            fontWeight: 800,
            cursor: "pointer",
            boxShadow: `0 4px 16px ${C.accent}40`,
          }}
        >
          Pick aim on target — {dist}
        </button>
      ) : (
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() => {
              setMode("view");
              setPending(null);
            }}
            style={{
              flex: 1,
              padding: 12,
              borderRadius: 11,
              border: `1px solid ${C.border}`,
              background: C.card,
              color: C.muted,
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={saveMark}
            disabled={!pending}
            style={{
              flex: 2,
              padding: 12,
              borderRadius: 11,
              border: "none",
              background: savedFlash ? C.green : pending ? `linear-gradient(135deg,${C.accent},#a78bfa)` : C.border,
              color: "#fff",
              fontSize: 13,
              fontWeight: 800,
              cursor: pending ? "pointer" : "default",
            }}
          >
            {savedFlash ? "Saved" : pending ? `🎯 Set aim point — ${dist}` : "Place aim in window first"}
          </button>
        </div>
      )}

      {marks[dist] && mode === "view" && (
        <button
          type="button"
          onClick={clearMark}
          style={{
            width: "100%",
            padding: 8,
            borderRadius: 9,
            border: "1px solid #ef444425",
            background: "transparent",
            color: "#ef4444",
            fontSize: 11,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Clear {dist}
        </button>
      )}
    </div>
  );
}
