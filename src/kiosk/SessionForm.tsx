import { C } from "./Dashboard.tsx";
import { STANCE_OPTIONS, VARS, type StanceId } from "../shared.ts";

export type FormState = { stanceId: StanceId | null; arrowsPerEnd: number; goal: number; indoor: boolean };
export const DEFAULT_FORM: FormState = { stanceId: "open", arrowsPerEnd: 7, goal: 14, indoor: true };
export const defaultScores = () => Object.fromEntries(VARS.map((v) => [v.id, 3])) as Record<string, number>;
const KEY = "arrowzs-kiosk-form-v2";

export function loadForm(): FormState {
  try {
    const f = JSON.parse(localStorage.getItem(KEY) || "{}");
    return {
      stanceId: "stanceId" in f ? f.stanceId : DEFAULT_FORM.stanceId,
      arrowsPerEnd: Number(f.arrowsPerEnd) || DEFAULT_FORM.arrowsPerEnd,
      goal: "goal" in f ? Number(f.goal) || 0 : DEFAULT_FORM.goal,
      indoor: "indoor" in f ? !!f.indoor : DEFAULT_FORM.indoor,
    };
  } catch {
    return { ...DEFAULT_FORM };
  }
}
export const saveForm = (f: FormState) => localStorage.setItem(KEY, JSON.stringify(f));

/** Mental focus (1-5) is derived from accuracy over the first two ends, never entered by hand. */
export function focusFromEnds(ends: { arrows: { score: number }[] }[]): number | null {
  const arrows = ends.slice(0, 2).flatMap((e) => e.arrows);
  if (!arrows.length) return null;
  const avg = arrows.reduce((s, a) => s + a.score, 0) / arrows.length;
  return Math.min(5, Math.max(1, Math.round(1 + (avg / 10) * 4)));
}

const chip = (on: boolean) => ({ padding: "10px 14px", borderRadius: 12, border: `1px solid ${on ? C.accent : C.border}`, background: on ? `${C.accent}33` : C.card2, color: on ? "#fff" : C.muted, fontSize: 14, fontWeight: 700, cursor: "pointer" } as const);
export const lbl = { fontSize: 12, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "14px 0 6px" } as const;

export default function SessionForm({ value, onChange }: { value: FormState; onChange: (f: FormState) => void }) {
  const set = (p: Partial<FormState>) => { const n = { ...value, ...p }; saveForm(n); onChange(n); };
  const num = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  return (
    <div>
      <div style={{ ...lbl, marginTop: 0 }}>Arrows per end</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <button onClick={() => set({ arrowsPerEnd: num(value.arrowsPerEnd - 1, 1, 12) })} style={chip(false)}>−</button>
        <span style={{ fontSize: 28, fontWeight: 800, minWidth: 36, textAlign: "center" }}>{value.arrowsPerEnd}</span>
        <button onClick={() => set({ arrowsPerEnd: num(value.arrowsPerEnd + 1, 1, 12) })} style={chip(false)}>+</button>
      </div>
      <div style={lbl}>Session goal (arrows, 0 = none)</div>
      <input type="number" min={0} max={300} value={value.goal} onChange={(e) => set({ goal: num(Number(e.target.value) || 0, 0, 300) })} style={{ width: 100, padding: 10, fontSize: 16, borderRadius: 10, border: `1px solid ${C.border}`, background: C.bg, color: C.text }} />
      <div style={lbl}>Stance</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {STANCE_OPTIONS.map((s) => <button key={s.id} title={s.tip} onClick={() => set({ stanceId: value.stanceId === s.id ? null : s.id })} style={chip(value.stanceId === s.id)}>{s.icon} {s.label}</button>)}
      </div>
      <div style={lbl}>Where</div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => set({ indoor: true })} style={chip(value.indoor)}>Indoors</button>
        <button onClick={() => set({ indoor: false })} style={chip(!value.indoor)}>Outdoors (wind and weather)</button>
      </div>
    </div>
  );
}
