import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { biasLabel, summarize, type Summary } from "./dashboard.ts";
import { getClientId } from "./api.ts";
import { DIE_FACES, diePipPositions, type DieFace } from "./scoring.ts";

export const C = { bg: "#0a0a0c", card: "#141418", card2: "#0f0f12", border: "#26262c", accent: "#7c3aed", green: "#10b981", yellow: "#f59e0b", red: "#ef4444", text: "#f0f6ff", muted: "#64748b" };
const CACHE = "arrowzs-kiosk-sessions";

export function useSummary(tz: string): { sum: Summary | null; offline: boolean; reload: () => void } {
  const [sum, setSum] = useState<Summary | null>(null);
  const [offline, setOffline] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const cached = () => { try { return JSON.parse(localStorage.getItem(CACHE) || "null"); } catch { return null; } };
    const c = cached();
    if (c && live) setSum(summarize(c, today));
    fetch(`/api/data?clientId=${encodeURIComponent(getClientId())}`)
      .then((r) => r.json())
      .then((j: { ok?: boolean; sessions?: never[] }) => {
        if (!live || !j.ok) throw new Error("bad");
        localStorage.setItem(CACHE, JSON.stringify(j.sessions));
        setSum(summarize(j.sessions ?? [], today));
        setOffline(false);
      })
      .catch(() => live && setOffline(true));
    return () => { live = false; };
  }, [tz, n]);
  return { sum, offline, reload: () => setN((x) => x + 1) };
}

function Card({ title, children, style }: { title: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <div style={{ background: `linear-gradient(180deg, ${C.card}, ${C.card2})`, border: `1px solid ${C.border}`, borderRadius: 18, padding: 18, minWidth: 0, ...style }}>
      <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.1em", color: C.muted, fontWeight: 700, marginBottom: 12 }}>{title}</div>
      {children}
    </div>
  );
}

const Stat = ({ v, l, color }: { v: string | number; l: string; color?: string }) => (
  <div style={{ flex: 1, background: C.card2, borderRadius: 12, padding: "10px 6px", textAlign: "center", minWidth: 0 }}>
    <div style={{ fontSize: 26, fontWeight: 800, color: color ?? C.text, fontVariantNumeric: "tabular-nums" }}>{v}</div>
    <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>{l}</div>
  </div>
);

function Delta({ cur, prev, digits = 1 }: { cur: number; prev: number | undefined; digits?: number }) {
  if (prev === undefined) return null;
  const d = cur - prev;
  if (Math.abs(d) < 0.05) return <span style={{ color: C.muted }}> same as before</span>;
  return <span style={{ color: d > 0 ? C.green : C.red }}> {d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(digits)} vs previous</span>;
}

function Bars({ days }: { days: Summary["days"] }) {
  const max = Math.max(10, ...days.map((d) => d.arrows));
  return (
    <svg viewBox="0 0 280 110" style={{ width: "100%", height: "auto" }}>
      {days.map((d, i) => {
        const h = (d.arrows / max) * 80;
        return (
          <g key={d.date}>
            <rect x={i * 20 + 2} y={90 - h} width={15} height={Math.max(h, d.arrows ? 2 : 0)} rx={3} fill={d.arrows ? C.accent : C.border} />
            {d.arrows > 0 && <text x={i * 20 + 9.5} y={86 - h} textAnchor="middle" fontSize={8} fill={C.text}>{d.arrows}</text>}
            <text x={i * 20 + 9.5} y={104} textAnchor="middle" fontSize={8} fill={C.muted}>{d.date.slice(8)}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Line({ trend }: { trend: Summary["trend"] }) {
  if (trend.length < 2) return <div style={{ color: C.muted, fontSize: 14, padding: "18px 0" }}>Two scored sessions needed to draw a trend.</div>;
  const pts = trend.map((t, i) => [10 + (i / (trend.length - 1)) * 260, 90 - (t.avg / 10) * 80] as const);
  return (
    <svg viewBox="0 0 280 110" style={{ width: "100%", height: "auto" }}>
      {[0, 5, 10].map((v) => (
        <g key={v}><line x1={10} x2={270} y1={90 - v * 8} y2={90 - v * 8} stroke={C.border} /><text x={0} y={93 - v * 8} fontSize={8} fill={C.muted}>{v}</text></g>
      ))}
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={C.green} strokeWidth={2.2} strokeLinejoin="round" />
      {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={2.6} fill={C.green} />)}
      <text x={270} y={104} textAnchor="end" fontSize={8} fill={C.muted}>avg points per arrow, last {trend.length} sessions</text>
    </svg>
  );
}

function ImpactMap({ impacts, target }: { impacts: Summary["impacts"]; target: Summary["target"] }) {
  const cols = ["#1d2d44", "#15263a", "#10202f", "#0c1a27", "#0a1520"];
  if (target.type === "die") {
    return (
      <svg viewBox="0 0 160 160" style={{ width: "100%", maxWidth: 240, display: "block", margin: "0 auto" }}>
        <rect x={4.8} y={4.8} width={150.4} height={150.4} rx={19} fill="#dc2626" stroke="#00000040" />
        {diePipPositions(target.face as DieFace, 160).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={12} fill="#fff" />)}
        {impacts.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={2.4} fill="#111827" stroke={C.yellow} strokeWidth={0.8} fillOpacity={0.8} />)}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 160 160" style={{ width: "100%", maxWidth: 240, display: "block", margin: "0 auto" }}>
      {[80, 64, 48, 32, 16].map((r, i) => <circle key={r} cx={80} cy={80} r={r} fill={cols[i]} stroke={C.border} strokeWidth={0.6} />)}
      {impacts.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={2.2} fill={C.yellow} fillOpacity={0.55} />)}
    </svg>
  );
}

export function DieIcon({ face, size = 44, on = false }: { face: DieFace; size?: number; on?: boolean }) {
  return (
    <svg viewBox="0 0 44 44" width={size} height={size}>
      <rect x={2} y={2} width={40} height={40} rx={8} fill={on ? "#dc2626" : "#3a1a1f"} stroke={on ? "#fff" : C.border} strokeWidth={on ? 2 : 1} />
      {diePipPositions(face, 44).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={3.4} fill={on ? "#fff" : "#a8a8b3"} />)}
    </svg>
  );
}

export function FacePicker({ value, onChange }: { value: DieFace; onChange: (f: DieFace) => void }) {
  return (
    <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
      {DIE_FACES.map((f) => <button key={f} onClick={() => onChange(f)} aria-label={`Face ${f}`} style={{ background: "none", border: "none", padding: 2, cursor: "pointer" }}><DieIcon face={f} on={f === value} /></button>)}
    </div>
  );
}

function Clock() {
  const [t, setT] = useState(new Date());
  useEffect(() => { const i = setInterval(() => setT(new Date()), 1000); return () => clearInterval(i); }, []);
  return (
    <div>
      <div style={{ fontSize: 76, fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</div>
      <div style={{ color: C.muted, fontSize: 19, marginTop: 6 }}>{t.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div>
    </div>
  );
}

type Props = { target: "die" | "ring"; face: DieFace; onFace: (f: DieFace) => void; sum: Summary | null; offline: boolean; ready: boolean; hasDisc: boolean; onStart: (same: boolean) => void; onSettings: () => void; pending: number };

export default function Dashboard({ target, face, onFace, sum, offline, ready, hasDisc, onStart, onSettings, pending }: Props) {
  const bigBtn = (bg: string, extra: CSSProperties = {}): CSSProperties => ({ border: "none", borderRadius: 24, color: "#fff", background: bg, cursor: "pointer", fontWeight: 900, ...extra });
  const last = sum?.last;
  return (
    <>
    <style>{`@media (max-width: 900px){.az-dash{grid-template-columns:1fr!important}.az-dash>*{grid-column:auto!important}}`}</style>
    <div className="az-dash" style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(12, 1fr)", maxWidth: 1280, width: "100%", margin: "0 auto" }}>
      <Card title="Range" style={{ gridColumn: "span 5", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16, minHeight: 330 }}>
        <Clock />
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {target === "die" && (
            <div>
              <div style={{ fontSize: 12, color: C.muted, textTransform: "uppercase", letterSpacing: "0.1em", textAlign: "center", marginBottom: 4 }}>Die face on the target</div>
              <FacePicker value={face} onChange={onFace} />
            </div>
          )}
          <button disabled={!ready} onClick={() => onStart(hasDisc)} style={bigBtn(ready ? `linear-gradient(135deg, #a78bfa, ${C.accent})` : "#33354a", { minHeight: 120, fontSize: 38, boxShadow: ready ? "0 12px 40px rgba(124,58,237,.35)" : "none", opacity: ready ? 1 : 0.6 })}>
            🏹 {hasDisc ? "Start session" : "Aim and start"}{target === "die" ? ` · face ${face}` : ""}
          </button>
          <div style={{ display: "flex", gap: 10 }}>
            {hasDisc && <button disabled={!ready} onClick={() => onStart(false)} style={bigBtn(C.card2, { flex: 1, padding: 14, fontSize: 15, border: `1px solid ${C.border}`, borderRadius: 14, fontWeight: 700 })}>Re-aim target</button>}
            <button onClick={onSettings} style={bigBtn(C.card2, { flex: 1, padding: 14, fontSize: 15, border: `1px solid ${C.border}`, borderRadius: 14, fontWeight: 700 })}>{ready ? "Settings" : "Enter kiosk key"}</button>
          </div>
          {pending > 0 && <div style={{ color: C.yellow, fontSize: 13 }}>{pending} session(s) waiting to upload.</div>}
          {offline && <div style={{ color: C.yellow, fontSize: 13 }}>Offline, showing the last synced history.</div>}
        </div>
      </Card>

      <Card title="Last session" style={{ gridColumn: "span 4" }}>
        {last ? (
          <>
            <div style={{ display: "flex", gap: 12 }}>
              {last.photo && <img src={last.photo} alt="" style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 12 }} />}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 18 }}>{last.date} {last.time}</div>
                <div style={{ color: C.muted, fontSize: 14 }}>{last.arrows} arrows at {last.distance}m{last.target === "die" ? ` · die face ${last.face ?? 1}` : ""}</div>
                {last.scored && <div style={{ fontSize: 14, marginTop: 4 }}>Group {(last.groupSize * 100).toFixed(0)}% of face · drift {biasLabel(last.bias)}</div>}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <Stat v={last.arrows} l="Arrows" />
              <Stat v={last.points} l="Points" />
              <Stat v={last.avg.toFixed(1)} l="Avg / arrow" color={C.green} />
            </div>
            {last.scored && <div style={{ fontSize: 13, color: C.muted, marginTop: 10 }}>Avg <Delta cur={last.avg} prev={sum?.prev?.scored ? sum.prev.avg : undefined} /></div>}
          </>
        ) : <div style={{ color: C.muted, padding: "30px 0" }}>{sum ? "No sessions yet. Your first kiosk session shows up here." : "Loading history…"}</div>}
      </Card>

      <Card title="Streak and volume" style={{ gridColumn: "span 3" }}>
        <div style={{ display: "flex", gap: 8 }}>
          <Stat v={sum?.streak ?? 0} l="Day streak" color={sum && sum.streak > 0 ? C.yellow : C.text} />
          <Stat v={sum?.today.arrows ?? 0} l="Today" />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <Stat v={sum?.week.arrows ?? 0} l="Arrows 7d" />
          <Stat v={sum?.month.arrows ?? 0} l="Arrows 30d" />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <Stat v={sum?.week.avg ? sum.week.avg.toFixed(1) : "-"} l="Avg 7d" color={C.green} />
          <Stat v={sum?.total.sessions ?? 0} l="All sessions" />
        </div>
      </Card>

      <Card title="Arrows per day, last 14 days" style={{ gridColumn: "span 4" }}>{sum ? <Bars days={sum.days} /> : null}</Card>
      <Card title="Accuracy trend" style={{ gridColumn: "span 4" }}>{sum ? <Line trend={sum.trend} /> : null}
        {sum?.groupTrend !== null && sum?.groupTrend !== undefined && (
          <div style={{ fontSize: 13, color: C.muted, marginTop: 6 }}>Grouping {sum.groupTrend < -0.005 ? <span style={{ color: C.green }}>tightening</span> : sum.groupTrend > 0.005 ? <span style={{ color: C.red }}>loosening</span> : "steady"} over the last 5 sessions</div>
        )}
      </Card>
      <Card title="Impact map, last 30 days" style={{ gridColumn: "span 4" }}>
        {sum && sum.impacts.length ? (
          <>
            <ImpactMap impacts={sum.impacts} target={sum.target} />
            <div style={{ textAlign: "center", fontSize: 13, color: C.muted, marginTop: 6 }}>Drift: <b style={{ color: C.text }}>{biasLabel(sum.bias)}</b> · {sum.impacts.length} arrows</div>
          </>
        ) : <div style={{ color: C.muted, padding: "30px 0" }}>No scored arrows yet.</div>}
      </Card>

      <Card title="Recent sessions" style={{ gridColumn: "span 8" }}>
        {sum?.recent.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sum.recent.map((s) => (
              <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 14, padding: "10px 14px", background: C.card2, borderRadius: 12, borderLeft: `5px solid ${C.accent}` }}>
                <div style={{ fontWeight: 700, minWidth: 150 }}>{s.date} <span style={{ color: C.muted, fontWeight: 500 }}>{s.time}</span></div>
                <div style={{ color: C.muted, fontSize: 14, flex: 1 }}>{s.arrows} arrows · {s.distance}m{s.scored ? ` · ${s.points} pts · drift ${biasLabel(s.bias)}` : ""}</div>
                {s.scored && <div style={{ fontWeight: 800, color: C.green, fontSize: 20 }}>{s.avg.toFixed(1)}</div>}
              </div>
            ))}
          </div>
        ) : <div style={{ color: C.muted }}>Nothing yet.</div>}
      </Card>
      <Card title="Personal bests and distances" style={{ gridColumn: "span 4" }}>
        {sum?.best && <div style={{ marginBottom: 10, fontSize: 14 }}>Best average (6+ arrows): <b style={{ color: C.green }}>{sum.best.avg.toFixed(1)}</b> <span style={{ color: C.muted }}>on {sum.best.date} at {sum.best.distance}m</span></div>}
        {sum?.byDistance.length ? sum.byDistance.map((d) => (
          <div key={d.distance} style={{ display: "flex", justifyContent: "space-between", fontSize: 14, padding: "6px 0", borderTop: `1px solid ${C.border}` }}>
            <span>{d.distance}m</span><span style={{ color: C.muted }}>{d.sessions} sessions · {d.arrows} arrows{d.avg ? ` · avg ${d.avg.toFixed(1)}` : ""}</span>
          </div>
        )) : <div style={{ color: C.muted }}>No data yet.</div>}
      </Card>
    </div>
    </>
  );
}
