import {
  useState,
  useEffect,
  useRef,
  type ChangeEvent,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type TouchEvent,
} from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { ArrowzsLogo } from "./ArrowzsLogo";
import SightPicturePage from "./SightPicturePage";
import { diePipPositions } from "./kiosk/scoring.ts";
import { fetchRangeConditionsLine } from "./conditions.ts";
import { VARS, STANCE_OPTIONS, type StanceId } from "./shared.ts";

const STORAGE_KEY = "arrowzs-v2";
const CLIENT_ID_KEY = "arrowzs-client-id";



const PATTERNS = {
  center: { label: "Center", color: "#10b981", diag: "Excellent — form is locked in." },
  left: { label: "Grouping Left", color: "#f59e0b", diag: "Check grip torque or stance alignment." },
  right: { label: "Grouping Right", color: "#f59e0b", diag: "Check grip torque or bow arm rotation." },
  high: { label: "Grouping High", color: "#f59e0b", diag: "Review anchor point — anticipating release." },
  low: { label: "Grouping Low", color: "#f59e0b", diag: "Check draw length or dropping bow arm." },
  scattered: { label: "Scattered", color: "#ef4444", diag: "Isolate one variable — too many changing at once." },
} as const;

type PatternKey = keyof typeof PATTERNS;

const FELT_OPTIONS = ["Clean", "Loose", "Rushed", "Drifted", "Punched", "Uncertain", "Strong"] as const;
const POSITION_TAGS = ["Center", "Left", "Right", "High", "Low", "Flyer"] as const;
type FeltQuality = (typeof FELT_OPTIONS)[number];
type PositionTag = (typeof POSITION_TAGS)[number];

/** Which physical stance the archer shot from this session — distinct from the 1–5 "Stance" form-quality score in VARS. */


type PerShotEntry = {
  shot: number;
  /** true = full reset before shot, false = rushed / no reset, null = not logged */
  reset: boolean | null;
  felt: FeltQuality | null;
  position: PositionTag | null;
};

const C = {
  bg: "#07101a",
  card: "#0d1b2a",
  card2: "#111f30",
  border: "#1a2d40",
  accent: "#7c3aed",
  accentL: "#a78bfa",
  cyan: "#22d3ee",
  green: "#10b981",
  yellow: "#f59e0b",
  red: "#ef4444",
  text: "#f0f6ff",
  muted: "#64748b",
  muted2: "#3d5166",
};

type Dot = { x: number; y: number };

/** "ring" = classic bullseye boss (default, back-compat). "die" = 6-sided foam die target — archer picks a face to shoot at. */
type TargetType = "ring" | "die";
const DIE_FACES = [1, 2, 3, 4, 5, 6] as const;
type DieFace = (typeof DIE_FACES)[number];

type Session = {
  id: number;
  ts: number;
  date: string;
  time: string;
  scores: Record<string, number>;
  pattern: PatternKey;
  arrows: number;
  distance: number;
  /** 1–5 mental focus rating; omit or null if not logged */
  focus?: number | null;
  notes: string;
  dots: Dot[];
  shotLog?: PerShotEntry[];
  /** AI coach output — persisted with the session (local + server) */
  aiDiagnosis?: string;
  /** Public S3 URL for target photo (history loads from CDN) */
  targetPhotoUrl?: string;
  /** Small JPEG data URL when S3 is not configured */
  targetPhotoThumb?: string;
  /** AI description of grouping / L-R from photo */
  photoAnalysisText?: string;
  /** GPS + Open-Meteo wind/temp line */
  environment?: string;
  /** Raw speech-to-text before save */
  voiceTranscript?: string;
  /** AI-structured summary from voice note */
  voiceAnalysisText?: string;
  /** "ring" (default, omitted) or "die" — omit for classic bullseye sessions */
  targetType?: TargetType;
  /** Which die face (1–6) the archer aimed at — only set when targetType is "die" */
  dieFace?: DieFace;
  /** Which face the photo AI actually identified in the image — may differ from dieFace if the wrong face was hit */
  detectedDieFace?: DieFace | null;
  /** Which physical stance the archer shot from — optional, omit if not logged */
  stanceId?: StanceId | null;
};

const defShotLog = (n: number): PerShotEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    shot: i + 1,
    reset: null,
    felt: null,
    position: null,
  }));

const formatShotLogForPrompt = (rows: PerShotEntry[] | undefined): string => {
  if (!rows?.length) return "none logged";
  return rows
    .map((r) => {
      const rs = r.reset === true ? "Reset" : r.reset === false ? "No reset" : "—";
      return `Shot ${r.shot}: ${rs} | Felt: ${r.felt ?? "—"} | Position: ${r.position ?? "—"}`;
    })
    .join("\n");
};

/** Strip pasted blocks shown elsewhere so History notes are not duplicated. */
function notesWithoutStructuredDupes(raw: string, s: Session): string {
  if (!raw.trim()) return "";
  const chunks = raw.split(/\n\n+/);
  const kept = chunks.filter((block) => {
    const t = block.trim();
    if (s.environment && /^\[Range conditions\]/i.test(t)) return false;
    if (s.photoAnalysisText?.trim() && /^\[Target \/ placement AI\]/i.test(t)) return false;
    if (s.voiceTranscript?.trim() && /^\[Voice transcript\]/i.test(t)) return false;
    if (s.voiceAnalysisText?.trim() && /^\[AI from voice\b/i.test(t)) return false;
    return true;
  });
  return kept.join("\n\n").trim();
}

function shotLogHasManualData(rows: PerShotEntry[] | undefined): boolean {
  if (!rows?.length) return false;
  return rows.some((r) => r.reset !== null || r.felt !== null || r.position !== null);
}

function HistorySessionPhoto({
  photoUrl,
  thumb,
  style,
}: {
  photoUrl?: string | null;
  thumb?: string | null;
  style: CSSProperties;
}) {
  const [useThumb, setUseThumb] = useState(false);
  const primary = photoUrl?.trim();
  const fb = thumb?.trim();
  const src = !useThumb && primary ? primary : fb || primary || "";
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      style={style}
      onError={() => {
        if (!useThumb && primary && fb) setUseThumb(true);
      }}
    />
  );
}

function mergeSessions(a: Session[], b: Session[]): Session[] {
  const m = new Map<number, Session>();
  for (const s of [...b, ...a]) {
    const prev = m.get(s.id);
    if (!prev) m.set(s.id, { ...s });
    else
      m.set(s.id, {
        ...prev,
        ...s,
        aiDiagnosis: s.aiDiagnosis ?? prev.aiDiagnosis,
        targetPhotoUrl: s.targetPhotoUrl ?? prev.targetPhotoUrl,
        targetPhotoThumb: s.targetPhotoThumb ?? prev.targetPhotoThumb,
        photoAnalysisText: s.photoAnalysisText ?? prev.photoAnalysisText,
        voiceTranscript: s.voiceTranscript ?? prev.voiceTranscript,
        voiceAnalysisText: s.voiceAnalysisText ?? prev.voiceAnalysisText,
        environment: s.environment ?? prev.environment,
      });
  }
  return Array.from(m.values()).sort((x, y) => y.ts - x.ts);
}

/** Matches /api/analyze-photo coordinate system and Target default size */
const TARGET_SIZE = 160;

function defaultDotsForPattern(pattern: PatternKey, n: number, size: number): Dot[] {
  const cx = size / 2;
  const cy = size / 2;
  const clusters: Record<PatternKey, { dx: number; dy: number }> = {
    center: { dx: 0, dy: 0 },
    left: { dx: -26, dy: 0 },
    right: { dx: 26, dy: 0 },
    high: { dx: 0, dy: -26 },
    low: { dx: 0, dy: 26 },
    scattered: { dx: 0, dy: 0 },
  };
  const { dx, dy } = clusters[pattern];
  return Array.from({ length: n }, (_, i) => {
    const jitter = pattern === "scattered" ? ((i * 17) % 40) - 20 : (i % 3 - 1) * 6 + Math.sin(i) * 5;
    const jitterY = pattern === "scattered" ? ((i * 23) % 36) - 18 : (i % 2) * 5 - 2;
    return {
      x: Math.min(size, Math.max(0, cx + dx + jitter)),
      y: Math.min(size, Math.max(0, cy + dy + jitterY)),
    };
  });
}

async function resizeImageForApi(file: File): Promise<{
  apiBase64: string;
  apiMediaType: string;
  thumbDataUrl: string;
  jpegBlob: Blob;
}> {
  const bitmap = await createImageBitmap(file);
  const maxApi = 1024;
  const maxThumb = 360;
  const apiScale = Math.min(1, maxApi / Math.max(bitmap.width, bitmap.height));
  const aw = Math.max(1, Math.round(bitmap.width * apiScale));
  const ah = Math.max(1, Math.round(bitmap.height * apiScale));
  const canvas = document.createElement("canvas");
  canvas.width = aw;
  canvas.height = ah;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Canvas unsupported");
  }
  ctx.drawImage(bitmap, 0, 0, aw, ah);
  const jpegBlob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("JPEG encode failed"))), "image/jpeg", 0.85);
  });
  const thumbScale = Math.min(1, maxThumb / Math.max(bitmap.width, bitmap.height));
  const tw = Math.max(1, Math.round(bitmap.width * thumbScale));
  const th = Math.max(1, Math.round(bitmap.height * thumbScale));
  const tc = document.createElement("canvas");
  tc.width = tw;
  tc.height = th;
  const tctx = tc.getContext("2d");
  if (!tctx) {
    bitmap.close();
    throw new Error("Canvas unsupported");
  }
  tctx.drawImage(bitmap, 0, 0, tw, th);
  const thumbDataUrl = tc.toDataURL("image/jpeg", 0.68);
  bitmap.close();
  const apiDataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === "string" ? r.result : "");
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(jpegBlob);
  });
  const comma = apiDataUrl.indexOf(",");
  const apiBase64 = comma >= 0 ? apiDataUrl.slice(comma + 1) : "";
  return { apiBase64, apiMediaType: "image/jpeg", thumbDataUrl, jpegBlob };
}

function getClientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

const defScores = (): Record<string, number> => Object.fromEntries(VARS.map((v) => [v.id, 3]));
/** All 3/5 — user may not have consciously filled the manual form; coach should not anchor on it. */
const scoresLookDefault = (scores: Record<string, number>) => VARS.every((v) => scores[v.id] === 3);
const avgScore = (s: Session) => VARS.reduce((a, v) => a + s.scores[v.id], 0) / VARS.length;
const scoreColor = (n: number) => (n <= 2 ? C.red : n === 3 ? C.yellow : C.green);

const calcStreak = (sessions: Session[]) => {
  if (!sessions.length) return 0;
  const dates = new Set(
    sessions.map((s) => {
      const d = new Date(s.ts);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }),
  );
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const t = today.getTime();
  const y = t - 86400000;
  const start = dates.has(t) ? t : dates.has(y) ? y : null;
  if (!start) return 0;
  let streak = 0;
  let check = start;
  while (dates.has(check)) {
    streak++;
    check -= 86400000;
  }
  return streak;
};

const calcPattern = (dots: Dot[]): PatternKey => {
  if (!dots.length) return "center";
  const cx = dots.reduce((a, d) => a + d.x, 0) / dots.length;
  const cy = dots.reduce((a, d) => a + d.y, 0) / dots.length;
  const spread = dots.reduce((a, d) => a + Math.sqrt((d.x - cx) ** 2 + (d.y - cy) ** 2), 0) / dots.length;
  if (spread > 30) return "scattered";
  if (cx < 60) return "left";
  if (cx > 100) return "right";
  if (cy < 60) return "high";
  if (cy > 100) return "low";
  return "center";
};

const Target = ({
  dots,
  onTap,
  size = 160,
  interactive = true,
  targetType = "ring",
  dieFace = 1,
}: {
  dots: Dot[];
  onTap: (d: Dot) => void;
  size?: number;
  interactive?: boolean;
  targetType?: TargetType;
  dieFace?: DieFace;
}) => {
  /** Touch then synthetic click would add two dots at the same spot — swallow the follow-up click. */
  const suppressClickRef = useRef(false);
  const cx = size / 2;
  const r = (i: number) => [size * 0.45, size * 0.36, size * 0.28, size * 0.19, size * 0.11, size * 0.05][i];
  const rings = ["#1a1a2e", "#16213e", "#1f2d5a", "#e6b800", "#dc2626", "#fff"];
  const isDie = targetType === "die";
  const pipR = size * 0.075;

  const pointFromEvent = (el: SVGSVGElement, e: MouseEvent<SVGSVGElement> | TouchEvent<SVGSVGElement>): Dot | null => {
    const rect = el.getBoundingClientRect();
    let clientX: number;
    let clientY: number;
    if ("touches" in e && e.touches.length > 0) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else if ("clientX" in e) {
      clientX = e.clientX;
      clientY = e.clientY;
    } else return null;
    return {
      x: ((clientX - rect.left) / rect.width) * size,
      y: ((clientY - rect.top) / rect.height) * size,
    };
  };

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      height={size}
      style={{ cursor: interactive ? "crosshair" : "default", flexShrink: 0, touchAction: "manipulation" }}
      onTouchStart={(e) => {
        if (!interactive) return;
        suppressClickRef.current = true;
        const p = pointFromEvent(e.currentTarget, e);
        if (p) onTap(p);
      }}
      onClick={(e) => {
        if (!interactive) return;
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        const p = pointFromEvent(e.currentTarget, e);
        if (p) onTap(p);
      }}
    >
      {isDie ? (
        <>
          <rect x={size * 0.03} y={size * 0.03} width={size * 0.94} height={size * 0.94} rx={size * 0.12} fill="#dc2626" stroke="#00000040" strokeWidth={1} />
          <rect x={size * 0.08} y={size * 0.08} width={size * 0.84} height={size * 0.84} rx={size * 0.08} fill="none" stroke="#ffffff25" strokeWidth={1} />
          {diePipPositions(dieFace, size).map((p, i) => (
            <circle key={`pip-${i}`} cx={p.x} cy={p.y} r={pipR} fill="#fff" stroke="#00000030" strokeWidth={0.5} />
          ))}
        </>
      ) : (
        <>
          {rings.map((fill, i) => (
            <circle key={i} cx={cx} cy={cx} r={r(i)} fill={fill} stroke="#00000040" strokeWidth={0.5} />
          ))}
          <line x1={cx} y1={size * 0.1} x2={cx} y2={size * 0.9} stroke="#ffffff15" strokeWidth={0.5} />
          <line x1={size * 0.1} y1={cx} x2={size * 0.9} y2={cx} stroke="#ffffff15" strokeWidth={0.5} />
        </>
      )}
      {dots.map((d, i) => (
        <g key={i}>
          <circle
            cx={d.x}
            cy={d.y}
            r={interactive ? 6 : 4}
            fill={C.accentL}
            stroke="#fff"
            strokeWidth={1.5}
            opacity={0.92}
          />
          {interactive && (
            <text x={d.x} y={d.y + 4} textAnchor="middle" fontSize="7" fill="#fff" fontWeight="bold">
              {i + 1}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
};

/** Small non-interactive die-face icon — used in the face picker and anywhere a face needs labeling. */
const DieFaceIcon = ({ face, size = 34, selected = false }: { face: DieFace; size?: number; selected?: boolean }) => (
  <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} style={{ flexShrink: 0 }}>
    <rect
      x={size * 0.03}
      y={size * 0.03}
      width={size * 0.94}
      height={size * 0.94}
      rx={size * 0.16}
      fill={selected ? "#dc2626" : "#7a1f1f"}
      stroke={selected ? "#fff" : "#00000040"}
      strokeWidth={selected ? 1.5 : 1}
    />
    {diePipPositions(face, size).map((p, i) => (
      <circle key={i} cx={p.x} cy={p.y} r={size * 0.09} fill="#fff" />
    ))}
  </svg>
);

/** Tap a face to pick which side of the die you're shooting at this end. */
const DieFacePicker = ({ value, onChange }: { value: DieFace; onChange: (f: DieFace) => void }) => (
  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
    {DIE_FACES.map((f) => (
      <button
        key={f}
        type="button"
        onClick={() => onChange(f)}
        title={`Face ${f}`}
        style={{
          padding: 3,
          borderRadius: 10,
          border: `1px solid ${value === f ? C.cyan : C.border}`,
          background: value === f ? `${C.cyan}18` : C.card2,
          cursor: "pointer",
          lineHeight: 0,
        }}
      >
        <DieFaceIcon face={f} selected={value === f} />
      </button>
    ))}
  </div>
);

const ScoreBtn = ({ n, selected, onClick }: { n: number; selected: boolean; onClick: (n: number) => void }) => (
  <button
    type="button"
    onClick={() => onClick(n)}
    style={{
      width: 28,
      height: 28,
      borderRadius: 6,
      border: "none",
      cursor: "pointer",
      background: selected ? scoreColor(n) : C.card2,
      color: selected ? "#fff" : C.muted,
      fontWeight: 700,
      fontSize: 12,
      transition: "all .15s",
    }}
  >
    {n}
  </button>
);

const Tab = ({
  id,
  icon,
  label,
  active,
  onClick,
}: {
  id: string;
  icon: string;
  label: string;
  active: boolean;
  onClick: (id: string) => void;
}) => (
  <button
    type="button"
    onClick={() => onClick(id)}
    style={{
      flex: 1,
      padding: "8px 0",
      background: active ? C.accent : "transparent",
      border: "none",
      color: active ? "#fff" : C.muted,
      fontWeight: 600,
      fontSize: 11,
      cursor: "pointer",
      borderRadius: 8,
      transition: "all .2s",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: 2,
    }}
  >
    <span style={{ fontSize: 15 }}>{icon}</span>
    <span>{label}</span>
  </button>
);

const Card = ({ children, style = {}, glow }: { children: ReactNode; style?: CSSProperties; glow?: string }) => (
  <div
    style={{
      background: C.card,
      border: `1px solid ${glow ? glow + "40" : C.border}`,
      borderRadius: 14,
      padding: 16,
      boxShadow: glow ? `0 0 20px ${glow}15` : "none",
      ...style,
    }}
  >
    {children}
  </div>
);

const Label = ({ children }: { children: ReactNode }) => (
  <p
    style={{
      margin: "0 0 12px",
      fontWeight: 700,
      fontSize: 10,
      color: C.muted,
      textTransform: "uppercase",
      letterSpacing: ".1em",
    }}
  >
    {children}
  </p>
);

export default function App() {
  const [view, setView] = useState("log");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [scores, setScores] = useState(defScores);
  const [arrows, setArrows] = useState(6);
  const [distance, setDistance] = useState(10);
  const [targetType, setTargetType] = useState<TargetType>("ring");
  const [dieFace, setDieFace] = useState<DieFace>(1);
  const [detectedDieFace, setDetectedDieFace] = useState<DieFace | null>(null);
  const [stanceId, setStanceId] = useState<StanceId | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [dots, setDots] = useState<Dot[]>([]);
  const [shotLog, setShotLog] = useState<PerShotEntry[]>(() => defShotLog(6));

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const [targetPhotoUrl, setTargetPhotoUrl] = useState<string | null>(null);
  const [targetPhotoThumb, setTargetPhotoThumb] = useState<string | null>(null);
  const [photoAnalysisText, setPhotoAnalysisText] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [showAdvancedLog, setShowAdvancedLog] = useState(false);
  const [environmentSummary, setEnvironmentSummary] = useState("");
  const [envLoading, setEnvLoading] = useState(false);
  const [envError, setEnvError] = useState("");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceAnalysisText, setVoiceAnalysisText] = useState<string | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const speechRef = useRef<SpeechRecognition | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      try {
        speechRef.current?.stop();
      } catch {
        /* ignore */
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let local: Session[] = [];
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) local = JSON.parse(raw) as Session[];
      } catch {
        /* ignore */
      }
      const cid = getClientId();
      try {
        const r = await fetch(`/api/data?clientId=${encodeURIComponent(cid)}`);
        const j = (await r.json()) as { ok?: boolean; sessions?: Session[] };
        if (cancelled) return;
        if (r.ok && Array.isArray(j.sessions)) {
          const merged = mergeSessions(local, j.sessions);
          setSessions(merged);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
          } catch {
            /* ignore */
          }
          try {
            await fetch("/api/data", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ clientId: cid, sessions: merged }),
            });
          } catch {
            /* offline */
          }
        } else {
          setSessions(local);
        }
      } catch {
        if (!cancelled) setSessions(local);
      }
      if (!cancelled) setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setShotLog((prev) =>
      Array.from({ length: arrows }, (_, i) => {
        const shot = i + 1;
        const existing = prev.find((p) => p.shot === shot);
        return existing ?? { shot, reset: null, felt: null, position: null };
      }),
    );
  }, [arrows]);

  const persistLocal = (data: Session[]) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* ignore */
    }
  };

  const syncToServer = async (data: Session[]) => {
    const cid = getClientId();
    try {
      await fetch("/api/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: cid, sessions: data }),
      });
    } catch {
      /* offline / no DB */
    }
  };

  const persistAll = (data: Session[]) => {
    persistLocal(data);
    void syncToServer(data);
  };

  const streak = calcStreak(sessions);
  const pattern = calcPattern(dots);

  const focusVar = (): (typeof VARS)[number] | null => {
    if (!sessions.length) return null;
    const recent = sessions.slice(0, Math.min(5, sessions.length));
    const totals = Object.fromEntries(VARS.map((v) => [v.id, 0])) as Record<string, number>;
    recent.forEach((s) => VARS.forEach((v) => (totals[v.id] += s.scores[v.id])));
    const id = Object.entries(totals).sort((a, b) => a[1] - b[1])[0][0];
    return VARS.find((v) => v.id === id) ?? null;
  };
  const fv = focusVar();

  const patchShot = (shot: number, patch: Partial<PerShotEntry>) => {
    setShotLog((rows) => rows.map((r) => (r.shot === shot ? { ...r, ...patch } : r)));
  };

  const chipBtn = (active: boolean, compact?: boolean): CSSProperties => ({
    padding: compact ? "4px 8px" : "5px 10px",
    borderRadius: 8,
    border: "none",
    cursor: "pointer",
    fontSize: compact ? 10 : 11,
    fontWeight: 600,
    background: active ? C.accent : C.card,
    color: active ? "#fff" : C.muted,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: active ? C.accent : C.border,
    transition: "background .15s, color .15s",
  });

  const getSpeechCtor = (): (new () => SpeechRecognition) | null => {
    if (typeof window === "undefined") return null;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognition;
      webkitSpeechRecognition?: new () => SpeechRecognition;
    };
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  };

  const startVoice = () => {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      window.alert("Voice dictation needs a supported browser (e.g. Chrome on desktop or Android).");
      return;
    }
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (ev: SpeechRecognitionEvent) => {
      let chunk = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) chunk += r[0]?.transcript ?? "";
      }
      const t = chunk.trim();
      if (t) setVoiceTranscript((prev) => (prev ? `${prev} ${t}` : t));
    };
    rec.onerror = () => setVoiceListening(false);
    rec.onend = () => {
      setVoiceListening(false);
      speechRef.current = null;
    };
    speechRef.current = rec;
    setVoiceListening(true);
    rec.start();
  };

  const stopVoice = () => {
    speechRef.current?.stop();
  };

  const applyVoiceAi = async () => {
    const t = voiceTranscript.trim();
    if (!t || voiceBusy) return;
    setVoiceBusy(true);
    try {
      const res = await fetch("/api/analyze-transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: t,
          currentNotes: notes,
          arrows,
          variables: VARS.map((v) => ({ id: v.id, label: v.label })),
        }),
      });
      const data = (await res.json()) as {
        scores?: Record<string, number>;
        pattern?: PatternKey;
        dots?: Dot[];
        sessionNotes?: string;
        error?: string;
      };
      if (!res.ok || data.error) throw new Error(data.error || "Analysis failed");
      setScores((prev) => {
        const next = { ...prev };
        for (const v of VARS) {
          const n = data.scores?.[v.id];
          if (typeof n === "number" && Number.isFinite(n)) next[v.id] = Math.min(5, Math.max(1, Math.round(n)));
        }
        return next;
      });
      const pat = data.pattern && data.pattern in PATTERNS ? data.pattern : "center";
      const nextDots =
        Array.isArray(data.dots) && data.dots.length > 0
          ? data.dots.slice(0, arrows)
          : defaultDotsForPattern(pat, arrows, TARGET_SIZE);
      setDots(nextDots);
      const coach = (data.sessionNotes ?? "").trim();
      setVoiceAnalysisText(coach || null);
      setNotes((prev) => {
        const coachBlock = coach ? `[AI from voice — session summary]\n${coach}` : "";
        const transBlock = `[Voice transcript]\n${t}`;
        const next = [prev.trim(), transBlock, coachBlock].filter(Boolean).join("\n\n");
        return next;
      });
    } catch (e) {
      setVoiceAnalysisText(`Error: ${e instanceof Error ? e.message : "request failed"}`);
    } finally {
      setVoiceBusy(false);
    }
  };

  const onPhotoInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file?.type.startsWith("image/")) return;
    setPhotoBusy(true);
    setPhotoAnalysisText(null);
    setTargetPhotoUrl(null);
    try {
      const { apiBase64, apiMediaType, thumbDataUrl, jpegBlob } = await resizeImageForApi(file);
      setTargetPhotoThumb(thumbDataUrl);

      let imageUrl: string | null = null;
      try {
        const pr = await fetch("/api/s3-presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contentType: "image/jpeg" }),
        });
        const pj = (await pr.json()) as { ok?: boolean; uploadUrl?: string; publicUrl?: string; error?: string };
        if (pr.ok && pj.uploadUrl && pj.publicUrl) {
          const put = await fetch(pj.uploadUrl, { method: "PUT", body: jpegBlob, headers: { "Content-Type": "image/jpeg" } });
          if (put.ok) {
            imageUrl = pj.publicUrl;
            setTargetPhotoUrl(pj.publicUrl);
          }
        }
      } catch {
        /* S3 optional */
      }

      const targetContext =
        targetType === "die" ? { targetType: "die" as const, dieFace } : { targetType: "ring" as const };
      const analyzeBody = imageUrl
        ? { imageUrl, maxDots: arrows, ...targetContext }
        : { imageBase64: apiBase64, mediaType: apiMediaType, maxDots: arrows, ...targetContext };
      const res = await fetch("/api/analyze-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(analyzeBody),
      });
      const data = (await res.json()) as {
        dots?: Dot[];
        pattern?: PatternKey;
        summary?: string;
        detectedFace?: number | null;
        error?: string;
      };
      if (!res.ok || data.error) throw new Error(data.error || "Analysis failed");
      const pat = data.pattern && data.pattern in PATTERNS ? data.pattern : "center";
      const nextDots =
        Array.isArray(data.dots) && data.dots.length > 0
          ? data.dots.slice(0, arrows)
          : defaultDotsForPattern(pat, arrows, TARGET_SIZE);
      setDots(nextDots);
      let summary = (data.summary ?? "").trim() || "Photo analyzed — adjust dots if needed.";
      const detected =
        targetType === "die" && DIE_FACES.includes(data.detectedFace as DieFace) ? (data.detectedFace as DieFace) : null;
      setDetectedDieFace(detected);
      if (targetType === "die") {
        if (detected && detected !== dieFace) {
          summary = `⚠️ You selected face ${dieFace}, but the photo shows face ${detected} was hit. ${summary}`;
        } else if (detected === dieFace) {
          summary = `✅ Confirmed hit on face ${dieFace}. ${summary}`;
        }
      }
      setPhotoAnalysisText(summary);
      setNotes((prev) => {
        const block = `[Target / placement AI]\n${summary}`;
        return prev.trim() ? `${prev}\n\n${block}` : block;
      });
    } catch (err) {
      setPhotoAnalysisText(`Could not analyze: ${err instanceof Error ? err.message : "error"}`);
      setTargetPhotoThumb(null);
      setTargetPhotoUrl(null);
    } finally {
      setPhotoBusy(false);
    }
  };

  const getAI = async (session: Session, all: Session[]) => {
    setAiLoading(true);
    try {
      const formDefault = scoresLookDefault(session.scores);
      const formLine = formDefault
        ? "Manual 6-variable form scores: all still at default 3/5 — treat as UNSET; do not diagnose from this checklist."
        : `Manual 6-variable scores (only use if they align with stronger signals below): ${VARS.map((v) => `${v.label}:${session.scores[v.id]}`).join(", ")}`;
      const dotCount = session.dots?.length ?? 0;
      const prompt = `You are a precision archery coach. This app now leans on AI + voice + target photo + conditions; the user often does NOT fill the manual form checklist.

PRIORITY (use in this order — do not invert):
1) Target grouping & placement: computed pattern "${PATTERNS[session.pattern]?.label}" — ${PATTERNS[session.pattern]?.diag}
   Dots on session map: ${dotCount} placements for ${session.arrows} arrows (if counts differ, grouping/visibility may explain it—address pattern and cluster, not "stance fundamentals" unless other data supports).
2) Target photo AI (holes / L-R / vertical): ${session.photoAnalysisText?.trim() || "none"}
3) Voice: raw transcript then structured AI-from-voice (they may repeat—infer intent once):
   Transcript: ${session.voiceTranscript?.trim() || "none"}
   Voice AI summary: ${session.voiceAnalysisText?.trim() || "none"}
4) Range / wind / weather: ${session.environment?.trim() || "none"}
5) Per-shot log (reset, felt quality, position tags — correlations, fatigue vs shot index):
${formatShotLogForPrompt(session.shotLog)}
6) Free notes (may overlap with pasted AI blocks—dedupe mentally): ${session.notes?.trim() ? JSON.stringify(session.notes) : "none"}

Session setup (context only): ${session.arrows} arrows · ${session.distance}m · mental focus ${session.focus != null && typeof session.focus === "number" ? `${session.focus}/5` : "not logged"} · stance ${session.stanceId ? STANCE_OPTIONS.find((s) => s.id === session.stanceId)?.label : "not logged"}
${formLine}
Career sessions logged (context): ${all.length}

RULES:
- Do NOT lead with or default to generic fundamentals (stance/grip/anchor/release checklist) unless the transcript, photo grouping, dots, environment, or non-default scores clearly demand it.
- Ground PRIMARY ISSUE and ROOT CAUSE in grouping, transcription, photo AI, wind, and placement pattern first.
- NEXT SESSION must be actionable for this shooter (drill for group, wind read process, cue from transcript, repeatability)—not automatically "isolate one biomechanical variable unless that's what the evidence says."

Respond in exactly this format — no extra text:
PRIMARY ISSUE: [1 crisp sentence]
ROOT CAUSE: [1 sentence tied to grouping / voice / conditions / dots as appropriate]
NEXT SESSION: [1 sentence — concrete next-step; may be tactical (group/wind/process) rather than naming a stance variable]`;

      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const data = (await res.json()) as { text?: string };
      const text = data.text || "Analysis unavailable.";
      setAiText(text);
      const nextOk = all.map((x) => (x.id === session.id ? { ...x, aiDiagnosis: text } : x));
      setSessions(nextOk);
      persistAll(nextOk);
    } catch {
      const fallback =
        "Coach offline. Review your latest grouping, voice note, and conditions when the service is back.";
      setAiText(fallback);
      const nextFb = all.map((x) => (x.id === session.id ? { ...x, aiDiagnosis: fallback } : x));
      setSessions(nextFb);
      persistAll(nextFb);
    }
    setAiLoading(false);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setEnvLoading(true);
    setEnvError("");
    const { line: envLine, error: envErr } = await fetchRangeConditionsLine();
    setEnvLoading(false);
    if (envErr) setEnvError(envErr);
    else setEnvError("");

    let envForSession = envLine?.trim() || "";
    let mergedNotes = notes;
    if (envForSession) {
      setEnvironmentSummary(envForSession);
      const block = `[Range conditions]\n${envForSession}`;
      mergedNotes = notes.trim()
        ? notes.includes(envForSession)
          ? notes
          : `${notes}\n\n${block}`
        : block;
      setNotes(mergedNotes);
    }

    const nArrows = arrows;
    const s: Session = {
      id: Date.now(),
      ts: Date.now(),
      date: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      time: new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
      scores: { ...scores },
      pattern,
      arrows,
      distance,
      ...(focus !== null ? { focus } : {}),
      notes: mergedNotes,
      dots: [...dots],
      shotLog: shotLog.map((r) => ({ ...r })),
      ...(targetPhotoUrl ? { targetPhotoUrl } : {}),
      ...(targetPhotoThumb ? { targetPhotoThumb } : {}),
      ...(photoAnalysisText?.trim() ? { photoAnalysisText: photoAnalysisText.trim() } : {}),
      ...(envForSession ? { environment: envForSession } : {}),
      ...(voiceTranscript.trim() ? { voiceTranscript: voiceTranscript.trim() } : {}),
      ...(voiceAnalysisText?.trim() ? { voiceAnalysisText: voiceAnalysisText.trim() } : {}),
      ...(targetType === "die" ? { targetType: "die" as const, dieFace, detectedDieFace } : {}),
      ...(stanceId ? { stanceId } : {}),
    };
    const updated = [s, ...sessions];
    setSessions(updated);
    persistAll(updated);
    setSaved(true);
    setSaving(false);
    await getAI(s, updated);
    setTimeout(() => {
      setSaved(false);
      setScores(defScores());
      setNotes("");
      setDots([]);
      setShotLog(defShotLog(nArrows));
      setAiText(null);
      setTargetPhotoThumb(null);
      setTargetPhotoUrl(null);
      setPhotoAnalysisText(null);
      setVoiceTranscript("");
      setVoiceAnalysisText(null);
      setEnvironmentSummary("");
      setEnvError("");
      setFocus(null);
      setDetectedDieFace(null);
    }, 10000);
  };

  const del = (id: number) => {
    const u = sessions.filter((s) => s.id !== id);
    setSessions(u);
    persistAll(u);
  };

  const chartData = (varId: string) =>
    [...sessions].reverse().map((s, i) => ({ n: `S${i + 1}`, v: s.scores[varId] }));
  const overallChart = [...sessions]
    .reverse()
    .map((s, i) => ({ n: `S${i + 1}`, v: parseFloat(avgScore(s).toFixed(2)) }));

  const insightsCoachSessions = sessions.filter((x) => x.aiDiagnosis?.trim()).slice(0, 8);
  const insightsConditionsSessions = sessions.filter((x) => x.environment?.trim()).slice(0, 8);
  const insightsPhotoAiSessions = sessions.filter((x) => x.photoAnalysisText?.trim()).slice(0, 8);
  const insightsVoiceAiSessions = sessions.filter((x) => x.voiceAnalysisText?.trim()).slice(0, 8);
  const coachedCount = sessions.filter((x) => x.aiDiagnosis?.trim()).length;

  return (
    <div
      style={{
        background: C.bg,
        minHeight: "100dvh",
        width: "100%",
        fontFamily: "'Inter',system-ui,sans-serif",
        color: C.text,
        paddingBottom: "calc(70px + env(safe-area-inset-bottom, 0px))",
        paddingLeft: "env(safe-area-inset-left, 0px)",
        paddingRight: "env(safe-area-inset-right, 0px)",
      }}
    >
      <div
        style={{
          background: "linear-gradient(135deg, #0d1b2a 0%, #1a0a2e 100%)",
          padding: "calc(12px + env(safe-area-inset-top, 0px)) 20px 16px",
          paddingLeft: "max(20px, env(safe-area-inset-left, 0px))",
          paddingRight: "max(20px, env(safe-area-inset-right, 0px))",
          borderBottom: `1px solid ${C.border}`,
        }}
      >
        <div style={{ maxWidth: 480, margin: "0 auto" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              marginBottom: 12,
              flexWrap: "wrap",
              rowGap: 10,
            }}
          >
            <div style={{ flex: "1 1 auto", minWidth: 0, maxWidth: "100%" }}>
              <ArrowzsLogo variant="header" />
            </div>
            <div style={{ display: "flex", gap: 6, flex: "0 0 auto" }}>
              {streak > 0 && (
                <div
                  style={{
                    background: `${C.yellow}15`,
                    border: `1px solid ${C.yellow}35`,
                    borderRadius: 20,
                    padding: "4px 10px",
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <span style={{ fontSize: 13 }}>🔥</span>
                  <span style={{ fontSize: 12, fontWeight: 800, color: C.yellow }}>{streak}d</span>
                </div>
              )}
              <div
                style={{
                  background: `${C.accent}15`,
                  border: `1px solid ${C.accent}35`,
                  borderRadius: 20,
                  padding: "4px 10px",
                }}
              >
                <span style={{ fontSize: 12, color: C.accentL, fontWeight: 600 }}>{sessions.length} sessions</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        style={{
          maxWidth: 480,
          margin: "0 auto",
          padding: "18px max(16px, env(safe-area-inset-left, 0px)) 18px max(16px, env(safe-area-inset-right, 0px))",
        }}
      >
        {view === "log" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Card>
              <Label>Session Setup</Label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div style={{ background: C.card2, borderRadius: 10, padding: "10px 12px" }}>
                  <p
                    style={{
                      margin: "0 0 4px",
                      fontSize: 10,
                      color: C.muted,
                      textTransform: "uppercase",
                      letterSpacing: ".05em",
                    }}
                  >
                    Arrows
                  </p>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={arrows}
                    onChange={(e) => setArrows(Number(e.target.value))}
                    style={{
                      width: "100%",
                      background: "transparent",
                      border: "none",
                      color: C.text,
                      fontSize: 22,
                      fontWeight: 900,
                      padding: 0,
                      outline: "none",
                    }}
                  />
                </div>
                <div style={{ background: C.card2, borderRadius: 10, padding: "10px 12px" }}>
                  <p
                    style={{
                      margin: "0 0 4px",
                      fontSize: 10,
                      color: C.muted,
                      textTransform: "uppercase",
                      letterSpacing: ".05em",
                    }}
                  >
                    Distance (m)
                  </p>
                  <input
                    type="number"
                    min={5}
                    max={90}
                    value={distance}
                    onChange={(e) => setDistance(Number(e.target.value))}
                    style={{
                      width: "100%",
                      background: "transparent",
                      border: "none",
                      color: C.text,
                      fontSize: 22,
                      fontWeight: 900,
                      padding: 0,
                      outline: "none",
                    }}
                  />
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <p
                  style={{
                    margin: "0 0 8px",
                    fontSize: 10,
                    color: C.muted,
                    textTransform: "uppercase",
                    letterSpacing: ".05em",
                  }}
                >
                  Target type
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setTargetType("ring")}
                    style={{
                      flex: 1,
                      padding: "8px 10px",
                      borderRadius: 10,
                      border: `1px solid ${targetType === "ring" ? C.accent : C.border}`,
                      background: targetType === "ring" ? `${C.accent}18` : C.card2,
                      color: targetType === "ring" ? C.accentL : C.muted,
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    🎯 Ring
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetType("die")}
                    style={{
                      flex: 1,
                      padding: "8px 10px",
                      borderRadius: 10,
                      border: `1px solid ${targetType === "die" ? C.accent : C.border}`,
                      background: targetType === "die" ? `${C.accent}18` : C.card2,
                      color: targetType === "die" ? C.accentL : C.muted,
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    🎲 Die
                  </button>
                </div>
                {targetType === "die" && (
                  <div style={{ marginTop: 10 }}>
                    <p style={{ margin: "0 0 8px", fontSize: 11, color: C.muted2 }}>
                      Pick the face you're shooting at — the AI checks your photo against this after you upload it.
                    </p>
                    <DieFacePicker value={dieFace} onChange={setDieFace} />
                  </div>
                )}
              </div>
              <div style={{ marginTop: 12 }}>
                <p
                  style={{
                    margin: "0 0 8px",
                    fontSize: 10,
                    color: C.muted,
                    textTransform: "uppercase",
                    letterSpacing: ".05em",
                  }}
                >
                  Stance (optional)
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {STANCE_OPTIONS.map((s) => {
                    const selected = stanceId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setStanceId(selected ? null : s.id)}
                        title={s.tip}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "8px 10px",
                          borderRadius: 10,
                          border: `1px solid ${selected ? C.cyan : C.border}`,
                          background: selected ? `${C.cyan}18` : C.card2,
                          cursor: "pointer",
                          textAlign: "left",
                        }}
                      >
                        <span style={{ fontSize: 16, flexShrink: 0 }}>{s.icon}</span>
                        <span style={{ minWidth: 0 }}>
                          <span
                            style={{
                              display: "block",
                              fontSize: 12,
                              fontWeight: 700,
                              color: selected ? C.cyan : C.text,
                            }}
                          >
                            {s.label}
                          </span>
                          <span style={{ display: "block", fontSize: 10, color: C.muted, lineHeight: 1.3 }}>{s.tip}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <p
                  style={{
                    margin: "0 0 8px",
                    fontSize: 10,
                    color: C.muted,
                    textTransform: "uppercase",
                    letterSpacing: ".05em",
                  }}
                >
                  Mental focus (optional, 1–5)
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => setFocus(null)}
                    title="Skip logging focus"
                    style={{
                      padding: "8px 12px",
                      borderRadius: 10,
                      border: `1px solid ${focus === null ? C.cyan : C.border}`,
                      background: focus === null ? `${C.cyan}18` : C.card2,
                      color: focus === null ? C.cyan : C.muted,
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    —
                  </button>
                  {([1, 2, 3, 4, 5] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setFocus(n)}
                      style={{
                        minWidth: 40,
                        padding: "8px 10px",
                        borderRadius: 10,
                        border: `1px solid ${focus === n ? C.cyan : C.border}`,
                        background: focus === n ? `${C.cyan}18` : C.card2,
                        color: focus === n ? C.cyan : C.text,
                        fontWeight: 800,
                        fontSize: 15,
                        cursor: "pointer",
                      }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              {(envLoading || environmentSummary || envError) && (
                <p
                  style={{
                    margin: "12px 0 0",
                    paddingTop: 10,
                    borderTop: `1px solid ${C.border}`,
                    fontSize: 11,
                    color: envError ? C.red : C.cyan,
                    lineHeight: 1.45,
                  }}
                >
                  {envLoading ? "Getting wind & conditions…" : envError || environmentSummary}
                </p>
              )}
            </Card>

            <Card>
              <Label>Photo & voice</Label>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => void onPhotoInputChange(e)}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: photoAnalysisText ? 10 : 0 }}>
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => photoInputRef.current?.click()}
                  style={{
                    padding: "10px 14px",
                    borderRadius: 10,
                    border: `1px solid ${C.border}`,
                    background: photoBusy ? C.card2 : `${C.cyan}12`,
                    color: photoBusy ? C.muted : C.cyan,
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: photoBusy ? "default" : "pointer",
                  }}
                >
                  {photoBusy ? "Analyzing…" : "📷 Upload / snap"}
                </button>
                {(targetPhotoUrl || targetPhotoThumb) && (
                  <img
                    src={targetPhotoUrl || targetPhotoThumb || ""}
                    alt="Target preview"
                    style={{
                      maxWidth: 120,
                      maxHeight: 120,
                      borderRadius: 10,
                      border: `1px solid ${C.border}`,
                      objectFit: "cover",
                    }}
                  />
                )}
              </div>
              {photoAnalysisText && (
                <p style={{ margin: "0 0 12px", fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{photoAnalysisText}</p>
              )}
              <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 12, marginTop: photoAnalysisText ? 0 : 0 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                {!voiceListening ? (
                  <button
                    type="button"
                    onClick={startVoice}
                    style={{
                      padding: "10px 14px",
                      borderRadius: 10,
                      border: `1px solid ${C.accent}55`,
                      background: `${C.accent}18`,
                      color: C.accentL,
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    🎙 Start dictation
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopVoice}
                    style={{
                      padding: "10px 14px",
                      borderRadius: 10,
                      border: `1px solid ${C.red}55`,
                      background: `${C.red}15`,
                      color: C.red,
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    Stop
                  </button>
                )}
                <button
                  type="button"
                  disabled={voiceBusy || !voiceTranscript.trim()}
                  onClick={() => void applyVoiceAi()}
                  style={{
                    padding: "10px 14px",
                    borderRadius: 10,
                    border: "none",
                    background: voiceBusy || !voiceTranscript.trim() ? C.border : `linear-gradient(135deg,${C.accent},${C.accentL})`,
                    color: "#fff",
                    fontWeight: 800,
                    fontSize: 13,
                    cursor: voiceBusy || !voiceTranscript.trim() ? "default" : "pointer",
                  }}
                >
                  {voiceBusy ? "AI working…" : "Apply AI to session"}
                </button>
                {voiceTranscript ? (
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceTranscript("");
                      setVoiceAnalysisText(null);
                    }}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: `1px solid ${C.border}`,
                      background: "transparent",
                      color: C.muted,
                      fontWeight: 600,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Clear transcript
                  </button>
                ) : null}
              </div>
              <textarea
                value={voiceTranscript}
                onChange={(e) => setVoiceTranscript(e.target.value)}
                placeholder="Voice or type here…"
                rows={2}
                style={{
                  width: "100%",
                  background: C.card2,
                  border: `1px solid ${C.border}`,
                  borderRadius: 10,
                  color: C.text,
                  fontSize: 13,
                  padding: "10px 12px",
                  resize: "none",
                  boxSizing: "border-box",
                  fontFamily: "inherit",
                  outline: "none",
                }}
              />
              {voiceAnalysisText?.startsWith("Error:") && (
                <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.45, color: C.red }}>{voiceAnalysisText}</p>
              )}
              </div>
            </Card>

            <Card>
              <Label>Notes</Label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Photo, voice, wind — merged on save. Edit anytime."
                rows={3}
                style={{
                  width: "100%",
                  background: C.card2,
                  border: `1px solid ${C.border}`,
                  borderRadius: 10,
                  color: C.text,
                  fontSize: 13,
                  padding: "10px 12px",
                  resize: "none",
                  boxSizing: "border-box",
                  fontFamily: "inherit",
                  outline: "none",
                }}
              />
            </Card>

            <Card>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <Label>Group map</Label>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                  <span style={{ fontSize: 11, color: C.muted }}>
                    {dots.length}/{arrows}
                  </span>
                  {dots.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDots([])}
                      style={{
                        background: "none",
                        border: `1px solid ${C.border}`,
                        color: C.muted,
                        borderRadius: 6,
                        padding: "2px 8px",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                <Target
                  dots={dots}
                  size={TARGET_SIZE}
                  targetType={targetType}
                  dieFace={dieFace}
                  onTap={(d) => {
                    setDots((prev) => {
                      if (prev.length >= arrows) return prev;
                      const minDist = 6;
                      if (prev.some((p) => Math.hypot(p.x - d.x, p.y - d.y) < minDist)) return prev;
                      return [...prev, d];
                    });
                  }}
                />
                <div style={{ flex: 1 }}>
                  {targetType === "die" && (
                    <p style={{ margin: "0 0 8px", fontSize: 11, color: C.muted2 }}>
                      Aiming at face {dieFace}
                      {detectedDieFace != null &&
                        (detectedDieFace === dieFace
                          ? " — photo confirms this face was hit ✅"
                          : ` — photo shows face ${detectedDieFace} was actually hit ⚠️`)}
                    </p>
                  )}
                  {dots.length === 0 ? (
                    <p style={{ margin: "0 0 8px", fontSize: 11, color: C.muted2 }}>Tap target to add arrows</p>
                  ) : null}
                  {dots.length > 0 ? (
                    <div
                      style={{
                        background: `${PATTERNS[pattern].color}12`,
                        border: `1px solid ${PATTERNS[pattern].color}35`,
                        borderRadius: 10,
                        padding: "10px 12px",
                      }}
                    >
                      <p style={{ margin: "0 0 3px", fontSize: 13, fontWeight: 700, color: PATTERNS[pattern].color }}>
                        {PATTERNS[pattern].label}
                      </p>
                      <p style={{ margin: 0, fontSize: 11, color: C.muted, lineHeight: 1.4 }}>{PATTERNS[pattern].diag}</p>
                    </div>
                  ) : null}
                </div>
              </div>
            </Card>

            <button
              type="button"
              onClick={() => setShowAdvancedLog((v) => !v)}
              style={{
                width: "100%",
                padding: "12px 14px",
                borderRadius: 12,
                border: `1px solid ${C.border}`,
                background: C.card2,
                color: C.muted,
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {showAdvancedLog ? "▲ Hide manual scoring & shot log" : "▼ Manual scoring & shot log"}
            </button>

            {showAdvancedLog ? (
              <>
                <Card>
                  <Label>Form variables — Rate 1 to 5</Label>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {VARS.map((v) => {
                      const isFocus = fv?.id === v.id;
                      return (
                        <div
                          key={v.id}
                          style={{
                            background: isFocus ? `${C.cyan}08` : C.card2,
                            border: `1px solid ${isFocus ? C.cyan + "30" : "transparent"}`,
                            borderRadius: 10,
                            padding: "10px 12px",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              marginBottom: 8,
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ fontSize: 14 }}>{v.icon}</span>
                              <span style={{ fontSize: 13, fontWeight: 600 }}>{v.label}</span>
                              {isFocus && (
                                <span
                                  style={{
                                    fontSize: 9,
                                    color: C.cyan,
                                    background: `${C.cyan}15`,
                                    borderRadius: 10,
                                    padding: "1px 6px",
                                    fontWeight: 700,
                                    textTransform: "uppercase",
                                    letterSpacing: ".05em",
                                  }}
                                >
                                  Focus
                                </span>
                              )}
                            </div>
                            <div style={{ display: "flex", gap: 3 }}>
                              {[1, 2, 3, 4, 5].map((n) => (
                                <ScoreBtn
                                  key={n}
                                  n={n}
                                  selected={scores[v.id] === n}
                                  onClick={(nv) => setScores((st) => ({ ...st, [v.id]: nv }))}
                                />
                              ))}
                            </div>
                          </div>
                          <div style={{ height: 4, background: "#1e293b", borderRadius: 99, overflow: "hidden" }}>
                            <div
                              style={{
                                width: `${((scores[v.id] - 1) / 4) * 100}%`,
                                height: "100%",
                                background: scoreColor(scores[v.id]),
                                borderRadius: 99,
                                transition: "width .3s",
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>

                <Card>
                  <Label>Per-shot log</Label>
                  <p style={{ margin: "0 0 10px", fontSize: 11, color: C.muted, lineHeight: 1.45 }}>
                    Optional detail — voice/photo AI already feeds the coach. Use this when you want shot-by-shot tags.
                  </p>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "32px 76px minmax(0,1fr) minmax(0,1fr)",
                      alignItems: "center",
                      gap: 6,
                      marginBottom: 8,
                      padding: "0 4px",
                      fontSize: 8,
                      color: C.muted2,
                      textTransform: "uppercase",
                      letterSpacing: ".06em",
                      fontWeight: 700,
                    }}
                  >
                    <span>#</span>
                    <span>Reset</span>
                    <span>Felt</span>
                    <span>Tag</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {shotLog.map((row) => (
                      <div
                        key={row.shot}
                        style={{
                          background: C.card2,
                          borderRadius: 10,
                          padding: "8px 8px",
                          border: `1px solid ${C.border}`,
                          display: "grid",
                          gridTemplateColumns: "32px 76px minmax(0,1fr) minmax(0,1fr)",
                          alignItems: "center",
                          gap: 6,
                          minWidth: 0,
                        }}
                      >
                        <span style={{ fontSize: 14, fontWeight: 900, color: C.text, textAlign: "center" }}>{row.shot}</span>
                        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                          <button type="button" onClick={() => patchShot(row.shot, { reset: true })} style={chipBtn(row.reset === true, true)}>
                            Y
                          </button>
                          <button type="button" onClick={() => patchShot(row.shot, { reset: false })} style={chipBtn(row.reset === false, true)}>
                            N
                          </button>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            gap: 4,
                            overflowX: "auto",
                            flexWrap: "nowrap",
                            minWidth: 0,
                            paddingBottom: 2,
                            WebkitOverflowScrolling: "touch",
                          }}
                        >
                          {FELT_OPTIONS.map((w) => (
                            <button
                              key={w}
                              type="button"
                              onClick={() => patchShot(row.shot, { felt: w })}
                              style={{ ...chipBtn(row.felt === w, true), whiteSpace: "nowrap", flex: "0 0 auto" }}
                            >
                              {w}
                            </button>
                          ))}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            gap: 4,
                            overflowX: "auto",
                            flexWrap: "nowrap",
                            minWidth: 0,
                            paddingBottom: 2,
                            WebkitOverflowScrolling: "touch",
                          }}
                        >
                          {POSITION_TAGS.map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => patchShot(row.shot, { position: p })}
                              style={{ ...chipBtn(row.position === p, true), whiteSpace: "nowrap", flex: "0 0 auto" }}
                            >
                              {p}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </>
            ) : null}

            {(aiLoading || aiText) && (
              <Card glow={C.accent}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                  <div style={{ width: 7, height: 7, borderRadius: 99, background: aiLoading ? C.yellow : C.green }} />
                  <p
                    style={{
                      margin: 0,
                      fontWeight: 700,
                      fontSize: 10,
                      color: C.accentL,
                      textTransform: "uppercase",
                      letterSpacing: ".1em",
                    }}
                  >
                    AI Coach Diagnosis
                  </p>
                </div>
                {aiLoading ? (
                  <p style={{ margin: 0, fontSize: 13, color: C.muted }}>Analyzing your session data...</p>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: C.text, lineHeight: 1.7, whiteSpace: "pre-line" }}>{aiText}</p>
                )}
              </Card>
            )}

            <button
              type="button"
              onClick={save}
              disabled={saving}
              style={{
                padding: 16,
                borderRadius: 14,
                border: "none",
                background: saved ? C.green : `linear-gradient(135deg,${C.accent},${C.accentL})`,
                color: "#fff",
                fontSize: 15,
                fontWeight: 800,
                cursor: "pointer",
                transition: "all .2s",
                letterSpacing: "-.3px",
                boxShadow: `0 8px 32px ${C.accent}35`,
              }}
            >
              {saved ? "✓ Saved" : saving ? "Saving…" : "Save + AI"}
            </button>
          </div>
        )}

        {view === "history" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {!loaded ? (
              <p style={{ color: C.muted, textAlign: "center", marginTop: 40 }}>Loading...</p>
            ) : sessions.length === 0 ? (
              <div style={{ textAlign: "center", marginTop: 60, color: C.muted }}>
                <div style={{ display: "flex", justifyContent: "center", marginBottom: 8, width: "100%" }}>
                  <ArrowzsLogo variant="hero" />
                </div>
                <p style={{ margin: 0, fontSize: 14 }}>No sessions logged yet.</p>
              </div>
            ) : (
              sessions.map((s) => {
                const pat = PATTERNS[s.pattern];
                const strippedNotes = notesWithoutStructuredDupes(s.notes, s);
                return (
                  <Card key={s.id}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                      <div>
                        <p style={{ margin: 0, fontWeight: 700, fontSize: 14 }}>
                          {s.date}{" "}
                          <span style={{ color: C.muted, fontWeight: 400, fontSize: 12 }}>{s.time}</span>
                        </p>
                        <p style={{ margin: "2px 0 0", fontSize: 11, color: C.muted }}>
                          {s.arrows} arrows · {s.distance}m
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => del(s.id)}
                        style={{ background: "none", border: "none", color: C.muted2, cursor: "pointer", fontSize: 16, padding: 0 }}
                      >
                        ✕
                      </button>
                    </div>
                    {s.environment && (
                      <div
                        style={{
                          marginBottom: 12,
                          padding: "8px 10px",
                          background: `${C.cyan}08`,
                          border: `1px solid ${C.cyan}25`,
                          borderRadius: 10,
                          fontSize: 11,
                          color: C.text,
                          lineHeight: 1.45,
                        }}
                      >
                        <span style={{ fontWeight: 700, color: C.cyan }}>Conditions · </span>
                        {s.environment}
                      </div>
                    )}
                    {(s.targetPhotoUrl || s.targetPhotoThumb || s.photoAnalysisText) && (
                      <div
                        style={{
                          marginBottom: 12,
                          borderTop: s.environment ? "none" : `1px solid ${C.border}`,
                          paddingTop: s.environment ? 0 : 10,
                          borderBottom: `1px solid ${C.border}`,
                          paddingBottom: 10,
                        }}
                      >
                        <p
                          style={{
                            margin: "0 0 8px",
                            fontSize: 10,
                            color: C.cyan,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            letterSpacing: ".08em",
                          }}
                        >
                          Target & placement AI
                        </p>
                        {(s.targetPhotoUrl || s.targetPhotoThumb) && (
                          <HistorySessionPhoto
                            photoUrl={s.targetPhotoUrl}
                            thumb={s.targetPhotoThumb}
                            style={{
                              maxWidth: "100%",
                              maxHeight: 200,
                              width: "100%",
                              borderRadius: 10,
                              border: `1px solid ${C.border}`,
                              objectFit: "contain",
                              marginBottom: s.photoAnalysisText ? 8 : 0,
                              display: "block",
                            }}
                          />
                        )}
                        {s.photoAnalysisText && (
                          <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.55, whiteSpace: "pre-line" }}>{s.photoAnalysisText}</p>
                        )}
                      </div>
                    )}
                    {s.dots && s.dots.length > 0 && (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          marginBottom: 12,
                        }}
                      >
                        <Target
                          dots={s.dots}
                          size={60}
                          interactive={false}
                          onTap={() => {}}
                          targetType={s.targetType ?? "ring"}
                          dieFace={s.dieFace ?? 1}
                        />
                        <div>
                          <p style={{ margin: "0 0 2px", fontSize: 12, fontWeight: 700, color: pat?.color }}>{pat?.label}</p>
                          <p style={{ margin: 0, fontSize: 11, color: C.muted }}>{pat?.diag}</p>
                          {s.targetType === "die" && (
                            <p style={{ margin: "2px 0 0", fontSize: 11, color: C.cyan }}>
                              Face {s.dieFace}
                              {s.detectedDieFace != null && s.detectedDieFace !== s.dieFace
                                ? ` (photo showed face ${s.detectedDieFace} hit)`
                                : ""}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                    {s.stanceId && (
                      <p style={{ margin: "0 0 12px", fontSize: 11, color: C.muted }}>
                        <span style={{ color: C.text, fontWeight: 700 }}>Stance · </span>
                        {STANCE_OPTIONS.find((o) => o.id === s.stanceId)?.icon}{" "}
                        {STANCE_OPTIONS.find((o) => o.id === s.stanceId)?.label}
                      </p>
                    )}
                    {shotLogHasManualData(s.shotLog) && (
                      <div style={{ marginBottom: 12 }}>
                        <p
                          style={{
                            margin: "0 0 8px",
                            fontSize: 10,
                            color: C.muted,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            letterSpacing: ".08em",
                          }}
                        >
                          Per-shot log
                        </p>
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          {s.shotLog.map((r) => (
                            <div
                              key={r.shot}
                              style={{
                                background: C.card2,
                                borderRadius: 8,
                                padding: "8px 10px",
                                fontSize: 11,
                                color: C.text,
                                lineHeight: 1.4,
                              }}
                            >
                              <strong>#{r.shot}</strong> · {r.reset === true ? "Reset" : r.reset === false ? "No reset" : "—"} ·{" "}
                              <span style={{ color: C.accentL }}>{r.felt ?? "—"}</span> ·{" "}
                              <span style={{ color: C.cyan }}>{r.position ?? "—"}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {s.voiceTranscript && (
                      <div
                        style={{
                          marginBottom: 12,
                          borderTop: `1px solid ${C.border}`,
                          paddingTop: 10,
                        }}
                      >
                        <p
                          style={{
                            margin: "0 0 6px",
                            fontSize: 10,
                            color: C.accentL,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            letterSpacing: ".08em",
                          }}
                        >
                          Voice transcript
                        </p>
                        <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.55, whiteSpace: "pre-line" }}>{s.voiceTranscript}</p>
                      </div>
                    )}
                    {s.voiceAnalysisText && (
                      <div
                        style={{
                          marginBottom: 12,
                          borderTop: `1px solid ${C.border}`,
                          paddingTop: 10,
                        }}
                      >
                        <p
                          style={{
                            margin: "0 0 6px",
                            fontSize: 10,
                            color: C.green,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            letterSpacing: ".08em",
                          }}
                        >
                          AI from voice
                        </p>
                        <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.55, whiteSpace: "pre-line" }}>{s.voiceAnalysisText}</p>
                      </div>
                    )}
                    {s.aiDiagnosis && (
                      <div
                        style={{
                          marginTop: 12,
                          borderTop: `1px solid ${C.border}`,
                          paddingTop: 10,
                        }}
                      >
                        <p
                          style={{
                            margin: "0 0 8px",
                            fontSize: 10,
                            color: C.accentL,
                            fontWeight: 700,
                            textTransform: "uppercase",
                            letterSpacing: ".1em",
                          }}
                        >
                          AI Coach Diagnosis
                        </p>
                        <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.65, whiteSpace: "pre-line" }}>{s.aiDiagnosis}</p>
                      </div>
                    )}
                    {strippedNotes && (
                      <p
                        style={{
                          margin: "8px 0 0",
                          fontSize: 12,
                          color: C.muted,
                          fontStyle: "italic",
                          borderTop: `1px solid ${C.border}`,
                          paddingTop: 8,
                        }}
                      >
                        &quot;{strippedNotes}&quot;
                      </p>
                    )}
                  </Card>
                );
              })
            )}
          </div>
        )}

        {view === "insights" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {sessions.length === 0 ? (
              <div style={{ textAlign: "center", marginTop: 60, color: C.muted }}>
                <p style={{ fontSize: 40, margin: "0 0 8px" }}>📊</p>
                <p style={{ margin: 0, fontSize: 14 }}>Log sessions to see insights.</p>
              </div>
            ) : (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                  {(
                    [
                      ["Sessions", String(sessions.length)],
                      ["AI coached", String(coachedCount)],
                      [`Streak 🔥`, `${streak}d`],
                    ] as const
                  ).map(([lbl, val]) => (
                    <Card key={lbl} style={{ textAlign: "center", padding: 14 }}>
                      <p
                        style={{
                          margin: "0 0 4px",
                          fontSize: 9,
                          color: C.muted,
                          textTransform: "uppercase",
                          letterSpacing: ".08em",
                        }}
                      >
                        {lbl}
                      </p>
                      <p style={{ margin: 0, fontWeight: 900, fontSize: 19, color: C.text }}>{val}</p>
                    </Card>
                  ))}
                </div>

                {insightsCoachSessions.length > 0 && (
                  <Card glow={C.accent}>
                    <Label>Recent AI Coach</Label>
                    {insightsCoachSessions.map((sess, idx, arr) => (
                      <div
                        key={`c-${sess.id}`}
                        style={{
                          marginBottom: idx === arr.length - 1 ? 0 : 14,
                          paddingBottom: idx === arr.length - 1 ? 0 : 12,
                          borderBottom: idx === arr.length - 1 ? "none" : `1px solid ${C.border}`,
                        }}
                      >
                        <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 700, color: C.muted }}>
                          {sess.date} · {sess.time}
                        </p>
                        <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.62, whiteSpace: "pre-line" }}>{sess.aiDiagnosis}</p>
                      </div>
                    ))}
                  </Card>
                )}

                {insightsConditionsSessions.length > 0 && (
                  <Card>
                    <Label>Range conditions · wind</Label>
                    {insightsConditionsSessions.map((sess, idx, arr) => (
                      <div
                        key={`e-${sess.id}`}
                        style={{
                          marginBottom: idx === arr.length - 1 ? 0 : 10,
                          padding: "8px 10px",
                          background: `${C.cyan}08`,
                          border: `1px solid ${C.cyan}22`,
                          borderRadius: 10,
                          fontSize: 11,
                          color: C.text,
                          lineHeight: 1.55,
                        }}
                      >
                        <span style={{ fontWeight: 700, color: C.cyan }}>{sess.date} · </span>
                        {sess.environment}
                      </div>
                    ))}
                  </Card>
                )}

                {insightsPhotoAiSessions.length > 0 && (
                  <Card>
                    <Label>Target photo AI summaries</Label>
                    {insightsPhotoAiSessions.map((sess, idx, arr) => (
                      <div
                        key={`p-${sess.id}`}
                        style={{
                          marginBottom: idx === arr.length - 1 ? 0 : 12,
                          paddingBottom: idx === arr.length - 1 ? 0 : 12,
                          borderBottom: idx === arr.length - 1 ? "none" : `1px solid ${C.border}`,
                        }}
                      >
                        <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 700, color: C.muted }}>
                          {sess.date} · {sess.time}
                        </p>
                        <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.58, whiteSpace: "pre-line" }}>{sess.photoAnalysisText}</p>
                      </div>
                    ))}
                  </Card>
                )}

                {insightsVoiceAiSessions.length > 0 && (
                  <Card>
                    <Label>Voice → AI summaries</Label>
                    {insightsVoiceAiSessions.map((sess, idx, arr) => (
                      <div
                        key={`vi-${sess.id}`}
                        style={{
                          marginBottom: idx === arr.length - 1 ? 0 : 12,
                          paddingBottom: idx === arr.length - 1 ? 0 : 12,
                          borderBottom: idx === arr.length - 1 ? "none" : `1px solid ${C.border}`,
                        }}
                      >
                        <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 700, color: C.muted }}>
                          {sess.date} · {sess.time}
                        </p>
                        <p style={{ margin: 0, fontSize: 12, color: C.text, lineHeight: 1.58, whiteSpace: "pre-line" }}>{sess.voiceAnalysisText}</p>
                      </div>
                    ))}
                  </Card>
                )}

                <Card>
                  <Label>Pattern Distribution</Label>
                  {Object.entries(PATTERNS).map(([id, p]) => {
                    const count = sessions.filter((s) => s.pattern === id).length;
                    if (!count) return null;
                    return (
                      <div key={id} style={{ marginBottom: 10 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                          <span style={{ fontSize: 12, color: p.color }}>{p.label}</span>
                          <span style={{ fontSize: 11, color: C.muted }}>
                            {count}x · {Math.round((count / sessions.length) * 100)}%
                          </span>
                        </div>
                        <div style={{ height: 5, background: "#1e293b", borderRadius: 99, overflow: "hidden" }}>
                          <div
                            style={{ width: `${(count / sessions.length) * 100}%`, height: "100%", background: p.color, borderRadius: 99 }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </Card>
              </>
            )}
          </div>
        )}

        {view === "sight" && <SightPicturePage />}

        {view === "progress" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {sessions.length < 2 ? (
              <div style={{ textAlign: "center", marginTop: 60, color: C.muted }}>
                <p style={{ fontSize: 40, margin: "0 0 8px" }}>📈</p>
                <p style={{ margin: 0, fontSize: 14 }}>Log 2+ sessions to see progress charts.</p>
              </div>
            ) : (
              <>
                <Card glow={C.accent}>
                  <Label>Overall Score Trend</Label>
                  <ResponsiveContainer width="100%" height={150}>
                    <LineChart data={overallChart}>
                      <XAxis dataKey="n" stroke={C.muted} tick={{ fontSize: 10, fill: C.muted }} />
                      <YAxis domain={[1, 5]} stroke={C.muted} tick={{ fontSize: 10, fill: C.muted }} width={20} />
                      <Tooltip
                        contentStyle={{
                          background: C.card2,
                          border: `1px solid ${C.border}`,
                          borderRadius: 8,
                          fontSize: 12,
                          color: C.text,
                        }}
                        cursor={{ stroke: C.accent + "40" }}
                      />
                      <Line type="monotone" dataKey="v" stroke={C.accentL} strokeWidth={2.5} dot={{ fill: C.accent, r: 4, strokeWidth: 0 }} name="Score" />
                    </LineChart>
                  </ResponsiveContainer>
                </Card>

                {VARS.map((v) => {
                  const isFocus = fv?.id === v.id;
                  const latest = sessions[0].scores[v.id];
                  const col = latest >= 4 ? C.green : latest >= 3 ? C.yellow : C.red;
                  return (
                    <Card key={v.id} glow={isFocus ? C.cyan : undefined}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                        <p style={{ margin: 0, fontWeight: 700, fontSize: 13 }}>
                          {v.icon} {v.label}{" "}
                          {isFocus && (
                            <span
                              style={{
                                fontSize: 9,
                                color: C.cyan,
                                background: `${C.cyan}15`,
                                borderRadius: 10,
                                padding: "1px 6px",
                                marginLeft: 4,
                              }}
                            >
                              FOCUS
                            </span>
                          )}
                        </p>
                        <span style={{ fontSize: 13, fontWeight: 800, color: col }}>{latest}/5</span>
                      </div>
                      <ResponsiveContainer width="100%" height={80}>
                        <LineChart data={chartData(v.id)}>
                          <XAxis dataKey="n" stroke={C.muted} tick={{ fontSize: 9, fill: C.muted }} />
                          <YAxis domain={[1, 5]} stroke={C.muted} tick={{ fontSize: 9, fill: C.muted }} width={18} />
                          <Tooltip
                            contentStyle={{
                              background: C.card2,
                              border: `1px solid ${C.border}`,
                              borderRadius: 8,
                              fontSize: 11,
                              color: C.text,
                            }}
                            cursor={{ stroke: col + "30" }}
                          />
                          <Line
                            type="monotone"
                            dataKey="v"
                            stroke={col}
                            strokeWidth={2}
                            dot={{ fill: col, r: 3, strokeWidth: 0 }}
                            name={v.label}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </Card>
                  );
                })}
              </>
            )}
          </div>
        )}
      </div>

      <div
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          background: C.card,
          borderTop: `1px solid ${C.border}`,
          padding: "6px 16px calc(10px + env(safe-area-inset-bottom, 0px))",
          paddingLeft: "max(16px, env(safe-area-inset-left, 0px))",
          paddingRight: "max(16px, env(safe-area-inset-right, 0px))",
        }}
      >
        <div style={{ maxWidth: 480, margin: "0 auto", display: "flex", gap: 2 }}>
          {(
            [
              ["log", "📋", "Log"],
              ["history", "📁", "History"],
              ["sight", "🎯", "Sight"],
              ["insights", "📊", "Insights"],
              ["progress", "📈", "Progress"],
              ["kiosk", "🏹", "Kiosk"],
            ] as const
          ).map(([id, icon, lbl]) => (
            <Tab key={id} id={id} icon={icon} label={lbl} active={view === id} onClick={(v: string) => (v === "kiosk" ? window.location.assign("/kiosk") : setView(v))} />
          ))}
        </div>
      </div>
    </div>
  );
}
