import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowTracker, type Disc } from "./detector.ts";
import { openCamera, type CameraHandle } from "./camera.ts";
import { arrowsToEnd, buildSession, diePipPositions, DIE_TRACK_FACTOR, scoreArrow, type DieFace, type KioskEnd, type TargetKind } from "./scoring.ts";
import Dashboard, { C, FacePicker, useSummary } from "./Dashboard.tsx";
import SessionForm, { defaultScores, focusFromEnds, loadForm, type FormState } from "./SessionForm.tsx";
import { fetchRangeConditionsLine } from "../conditions.ts";
import { createVoice, type Voice } from "./voice.ts";
import { analyzeKioskSession } from "./analysis.ts";
import { finishSession, flushPending, getClientId, getKioskKey, pendingCount, setKioskKey, uploadPhoto, verifyKey } from "./api.ts";

const IDLE_MS = 10 * 60 * 1000;
const TICK_MS = 250;
const DISC_STORE = "arrowzs-kiosk-disc";

type Phase = "setup" | "aim" | "live" | "saving" | "done";
type Tracked = { id: number; x: number; y: number; face: DieFace };

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const btn = (bg: string, extra: object = {}) => ({ background: bg, color: "#fff", border: "none", borderRadius: 14, padding: "16px 22px", fontSize: 18, fontWeight: 800, cursor: "pointer", ...extra });

export default function Kiosk() {
  const [phase, setPhase] = useState<Phase>("setup");
  const [distance, setDistance] = useState(() => Number(localStorage.getItem("arrowzs-kiosk-distance")) || 10);
  const [keyInput, setKeyInput] = useState(getKioskKey());
  const [keyOk, setKeyOk] = useState<boolean | null>(null);
  const [target, setTarget] = useState<TargetKind>(() => (localStorage.getItem("arrowzs-kiosk-target") === "ring" ? "ring" : "die"));
  const [face, setFaceState] = useState<DieFace>(() => (Number(localStorage.getItem("arrowzs-kiosk-face")) || 1) as DieFace);
  const faceRef = useRef<DieFace>(face);
  const setFace = (f: DieFace) => { faceRef.current = f; localStorage.setItem("arrowzs-kiosk-face", String(f)); setFaceState(f); };
  const pickTarget = (t: TargetKind) => { localStorage.setItem("arrowzs-kiosk-target", t); setTarget(t); setDisc((d) => (d && !!d.half === (t === "die") ? d : null)); };
  const [disc, setDisc] = useState<Disc | null>(() => {
    try {
      const d = JSON.parse(localStorage.getItem(DISC_STORE) || "null") as Disc | null;
      return d && !!d.half === (localStorage.getItem("arrowzs-kiosk-target") !== "ring") ? d : null;
    } catch { return null; }
  });
  const [picks, setPicks] = useState<{ x: number; y: number }[]>([]);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  const [onTarget, setOnTarget] = useState<Tracked[]>([]);
  const [ends, setEnds] = useState<KioskEnd[]>([]);
  const [status, setStatus] = useState("Waiting for the first arrow");
  const [result, setResult] = useState("");
  const [form, setForm] = useState<FormState>(loadForm);
  const [showSettings, setShowSettings] = useState(false);
  const envRef = useRef<Promise<string>>(Promise.resolve(""));
  const [listening, setListening] = useState(false);
  const [voiceOn, setVoiceOn] = useState(() => localStorage.getItem("arrowzs-kiosk-voice") !== "off");
  const [heard, setHeard] = useState("");
  const voiceRef = useRef<Voice | null>(null);
  const transcriptRef = useRef("");
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { sum, offline, reload } = useSummary(tz);

  const videoRef = useRef<HTMLVideoElement>(null);
  const camRef = useRef<CameraHandle | null>(null);
  const trackerRef = useRef<ArrowTracker | null>(null);
  const endsRef = useRef<KioskEnd[]>([]);
  const startedRef = useRef(0);
  const frameRef = useRef({ w: 320, h: 240 });
  const stoppingRef = useRef(false);
  const endArrowsRef = useRef<Tracked[]>([]);

  useEffect(() => {
    void flushPending();
    if (getKioskKey()) void verifyKey().then(setKeyOk);
    return () => camRef.current?.stop();
  }, []);

  const saveKey = async () => {
    setKioskKey(keyInput);
    setKeyOk(await verifyKey());
  };

  const startAim = async () => {
    setErr("");
    try {
      if (!camRef.current) {
        camRef.current = await openCamera(videoRef.current!);
        frameRef.current = { w: 320, h: camRef.current.frameH };
      }
      localStorage.setItem("arrowzs-kiosk-distance", String(distance));
      setPicks([]);
      setPhase("aim");
    } catch (e) {
      setErr(e instanceof Error ? `Camera unavailable: ${e.message}` : "Camera unavailable");
    }
  };

  const toFrame = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * frameRef.current.w, y: ((e.clientY - r.top) / r.height) * frameRef.current.h };
  };

  const startVoice = useCallback(() => {
    transcriptRef.current = "";
    setHeard("");
    if (!voiceRef.current) {
      voiceRef.current = createVoice((t) => { transcriptRef.current = transcriptRef.current ? `${transcriptRef.current} ${t}` : t; setHeard(t); }, setListening);
    }
    if (localStorage.getItem("arrowzs-kiosk-voice") !== "off") voiceRef.current.start();
  }, []);
  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    localStorage.setItem("arrowzs-kiosk-voice", next ? "on" : "off");
    if (next) voiceRef.current?.start(); else voiceRef.current?.stop();
  };

  const begin = useCallback((d: Disc) => {
    localStorage.setItem(DISC_STORE, JSON.stringify(d));
    setDisc(d);
    const t = Date.now();
    startedRef.current = t;
    trackerRef.current = new ArrowTracker(d, t);
    endsRef.current = [];
    endArrowsRef.current = [];
    stoppingRef.current = false;
    setEnds([]);
    setOnTarget([]);
    setStatus("Waiting for the first arrow");
    setPhase("live");
    startVoice();
    envRef.current = form.indoor ? Promise.resolve("Indoors") : fetchRangeConditionsLine().then((r) => r.line ?? "").catch(() => "");
  }, [startVoice, form.indoor]);

  const flushEnd = useCallback((d: Disc) => {
    if (!endArrowsRef.current.length) return;
    endsRef.current = [...endsRef.current, arrowsToEnd(endsRef.current.length + 1, Date.now(), endArrowsRef.current as never, d, faceRef.current)];
    endArrowsRef.current = [];
    setEnds(endsRef.current);
  }, []);

  const stop = useCallback(async (reason: "manual" | "idle") => {
    const tr = trackerRef.current;
    if (!tr || !disc || stoppingRef.current) return;
    stoppingRef.current = true;
    setPhase("saving");
    voiceRef.current?.stop();
    flushEnd(disc);
    const all = endsRef.current;
    const total = all.reduce((s, e) => s + e.arrows.length, 0);
    if (!total) {
      setResult("No arrows were shot, so nothing was logged.");
      setPhase("done");
      return;
    }
    let photoUrl: string | undefined, photoThumb: string | undefined;
    try {
      const snap = await camRef.current!.snapshot();
      photoThumb = snap.thumb;
      photoUrl = (await uploadPhoto(snap.blob)) ?? undefined;
    } catch { /* photo is optional */ }
    const environment = await Promise.race([envRef.current, new Promise<string>((r) => setTimeout(() => r(""), 4000))]);
    const built = buildSession({
      startedAt: startedRef.current, endedAt: reason === "idle" ? tr.lastActivityAt : Date.now(), distance, ends: all, endReason: reason, photoUrl, photoThumb,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, target, scores: defaultScores(), focus: focusFromEnds(all), stanceId: form.stanceId, environment, arrowsPerEnd: form.arrowsPerEnd,
    });
    const { mirrorNote } = built;
    const avg = total ? all.reduce((s, e) => s + e.arrows.reduce((a, x) => a + x.score, 0), 0) / total : 0;
    const session = await analyzeKioskSession(built.session as never, transcriptRef.current, all, avg);
    const res = await finishSession({ clientId: getClientId(), session, mirrorNote });
    setResult(
      res.ok
        ? `Saved ${total} arrows in ${all.length} end${all.length === 1 ? "" : "s"} to Arrowzs.${res.mirror?.ok ? " Logged in Mirrorzs." : ` Mirrorzs not logged (${res.mirror?.reason ?? "unknown"}).`}`
        : `Could not reach the server (${res.error}). Session is saved on this tablet and will be sent next time the kiosk opens.`,
    );
    setPhase("done");
  }, [disc, distance, flushEnd, form]);

  useEffect(() => {
    if (phase !== "live" || !disc) return;
    const id = window.setInterval(() => {
      const tr = trackerRef.current, cam = camRef.current;
      if (!tr || !cam) return;
      const t = Date.now();
      setNow(t);
      for (const ev of tr.process(cam.grab(), t)) {
        if (ev.type === "arrow") {
          endArrowsRef.current.push({ id: ev.arrow.id, x: ev.arrow.x, y: ev.arrow.y, face: faceRef.current });
          setStatus(`Arrow ${ev.count} landed, ${scoreArrow(ev.arrow, disc, faceRef.current)} pts`);
        }
        if (ev.type === "pull") {
          if (ev.remaining === 0) flushEnd(disc);
          setStatus(ev.remaining === 0 ? "Pulled. End complete" : `${ev.removed} pulled`);
        }
        if (ev.type === "rebaseline" && ev.reason !== "start") setStatus("Lighting changed, re-reading the target");
      }
      setOnTarget(tr.arrows.map(({ id, x, y }) => ({ id, x, y, face: endArrowsRef.current.find((e) => e.id === id)?.face ?? faceRef.current })));
      if (t - tr.lastActivityAt >= IDLE_MS) void stop("idle");
    }, TICK_MS);
    return () => clearInterval(id);
  }, [phase, disc, stop, flushEnd]);

  const onLiveTap = (e: React.PointerEvent<SVGSVGElement>) => {
    const tr = trackerRef.current;
    if (!tr || !disc) return;
    const p = toFrame(e);
    const hit = tr.arrows.find((a) => Math.hypot(a.x - p.x, a.y - p.y) < 10);
    if (hit) {
      tr.removeArrow(hit.id);
      endArrowsRef.current = endArrowsRef.current.filter((a) => a.id !== hit.id);
    } else if (Math.hypot(p.x - disc.cx, p.y - disc.cy) <= disc.r * 1.1) {
      const a = tr.addManual(p.x, p.y, Date.now());
      endArrowsRef.current.push({ id: a.id, x: a.x, y: a.y, face: faceRef.current });
    }
    setOnTarget(tr.arrows.map(({ id, x, y }) => ({ id, x, y, face: endArrowsRef.current.find((e) => e.id === id)?.face ?? faceRef.current })));
  };

  const onAimTap = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = toFrame(e);
    const next = [...picks, p].slice(-2);
    setPicks(next);
    if (next.length === 2) {
      const r = Math.hypot(next[1].x - next[0].x, next[1].y - next[0].y);
      if (target === "die" && r > 10) begin({ cx: next[0].x, cy: next[0].y, r: r * DIE_TRACK_FACTOR, half: r });
      else if (target === "ring" && r > 20) begin({ cx: next[0].x, cy: next[0].y, r });
      else setPicks([p]);
    }
  };

  const total = ends.reduce((s, e) => s + e.arrows.length, 0) + onTarget.length;
  const pts = ends.reduce((s, e) => s + e.arrows.reduce((a, x) => a + x.score, 0), 0) + (disc ? onTarget.reduce((s, a) => s + scoreArrow(a, disc, a.face), 0) : 0);
  const idleLeft = trackerRef.current ? Math.max(0, IDLE_MS - (now - trackerRef.current.lastActivityAt)) : IDLE_MS;
  const showCam = phase === "aim" || phase === "live";
  const { w: FW, h: FH } = frameRef.current;
  const half = disc?.half ?? 0;

  return (
    <div style={{ minHeight: "100dvh", background: C.bg, color: C.text, fontFamily: "Inter, system-ui, sans-serif", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 22, fontWeight: 900 }}>🏹 Arrowzs</div>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <a href="/" style={{ color: C.muted, fontSize: 14 }}>Back to log</a>
          <button aria-label="Settings" title="Settings" onClick={() => setShowSettings(true)} style={{ background: C.card, border: `1px solid ${C.border}`, color: C.text, borderRadius: 12, width: 44, height: 44, fontSize: 22, cursor: "pointer" }}>⚙</button>
        </div>
      </div>

      <div style={{ position: "relative", display: showCam ? "block" : "none", width: "100%", maxWidth: 960, aspectRatio: `${FW} / ${FH}`, margin: "0 auto", borderRadius: 14, overflow: "hidden", border: `1px solid ${C.border}`, background: "#000" }}>
        <video ref={videoRef} playsInline muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill" }} />
        <svg viewBox={`0 0 ${FW} ${FH}`} onPointerDown={phase === "aim" ? onAimTap : onLiveTap} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "manipulation" }}>
          {phase === "aim" && picks.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={4} fill={C.yellow} />)}
          {phase === "aim" && picks.length === 1 && <text x={10} y={20} fill="#fff" fontSize={12}>{target === "die" ? "Now tap the middle of one edge of the die face" : "Now tap the outer edge of the target"}</text>}
          {phase === "aim" && picks.length === 0 && <text x={10} y={20} fill="#fff" fontSize={12}>{target === "die" ? "Tap the center of the die face you are shooting" : "Tap the center of the target"}</text>}
          {disc && phase === "live" && half > 0 && (
            <g>
              <rect x={disc.cx - half} y={disc.cy - half} width={half * 2} height={half * 2} rx={half * 0.12} fill="rgba(220,38,38,0.12)" stroke="rgba(248,113,113,0.8)" strokeWidth={1} />
              {diePipPositions(face, 160).map((p, i) => <circle key={i} cx={disc.cx + ((p.x - 80) / 75.2) * half} cy={disc.cy + ((p.y - 80) / 75.2) * half} r={(12 / 75.2) * half} fill="rgba(255,255,255,0.35)" />)}
            </g>
          )}
          {disc && phase === "live" && !disc.half && [1, 0.8, 0.6, 0.4, 0.2].map((f) => <circle key={f} cx={disc.cx} cy={disc.cy} r={disc.r * f} fill="none" stroke="rgba(124,58,237,0.55)" strokeWidth={0.8} />)}
          {disc && phase === "live" && onTarget.map((a) => (
            <g key={a.id}>
              <circle cx={a.x} cy={a.y} r={5} fill="none" stroke={C.green} strokeWidth={1.6} />
              <text x={a.x + 7} y={a.y - 6} fill={C.green} fontSize={9} fontWeight={700}>{scoreArrow(a, disc, a.face)}</text>
            </g>
          ))}
        </svg>
      </div>

      {phase === "setup" && (
        <>
          <Dashboard
            sum={sum}
            offline={offline}
            ready={keyOk === true}
            hasDisc={!!disc}
            target={target}
            face={face}
            onFace={setFace}
            pending={pendingCount()}
            onStart={async (same) => { await startAim(); if (same && disc) begin(disc); }}
            onSettings={() => setShowSettings(true)}
          />
          {err && <div style={{ color: C.red, textAlign: "center" }}>{err}</div>}
        </>
      )}

      {phase === "live" && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, maxWidth: 960, width: "100%", margin: "0 auto" }}>
            {[["Arrows", form.goal ? `${total}/${form.goal}` : total], ["Ends", ends.length], ["Points", pts], ["Session", fmt(now - startedRef.current)]].map(([l, v]) => (
              <div key={String(l)} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: "10px 12px", textAlign: "center" }}>
                <div style={{ fontSize: 12, color: C.muted }}>{l}</div>
                <div style={{ fontSize: 30, fontWeight: 900 }}>{v}</div>
              </div>
            ))}
          </div>
          <div style={{ textAlign: "center", color: C.muted, fontSize: 14 }}>{status} · end {ends.length + 1}: {onTarget.length}/{form.arrowsPerEnd}{onTarget.length >= form.arrowsPerEnd ? " (full, pull them)" : ""} {ends.length >= 2 ? ` · focus ${focusFromEnds(ends)}/5` : ""} · auto-stop in {fmt(idleLeft)} · tap the target to add a missed arrow, tap a green ring to remove a false one</div>
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 10, fontSize: 14, color: C.muted }}>
            <button onClick={toggleVoice} style={btn(listening ? "#14532d" : C.card, { border: `1px solid ${C.border}`, padding: "8px 14px", fontSize: 14 })}>{listening ? "🎙 Listening" : voiceOn ? "🎙 Starting…" : "🎙 Voice off"}</button>
            <span style={{ maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{heard ? `"${heard}"` : "Say how shots felt, wind, anything. It is transcribed and analyzed when you stop."}</span>
          </div>
          {target === "die" && <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 10 }}><span style={{ color: C.muted, fontSize: 14 }}>Shooting face</span><FacePicker value={face} onChange={setFace} /></div>}
          <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
            <button onClick={() => setPhase("aim")} style={btn(C.card, { border: `1px solid ${C.border}`, fontSize: 15, padding: "12px 18px" })}>Re-aim target</button>
            <button onClick={() => void stop("manual")} style={btn(C.red)}>Stop session</button>
          </div>
          {ends.length > 0 && (
            <div style={{ maxWidth: 960, width: "100%", margin: "0 auto", fontSize: 14, color: C.muted }}>
              {ends.map((e) => <div key={e.n}>End {e.n}: {e.arrows.map((a) => a.score).join(" ")} ({e.arrows.reduce((s, a) => s + a.score, 0)})</div>)}
            </div>
          )}
        </>
      )}

      {phase === "saving" && <div style={{ textAlign: "center", fontSize: 20, padding: 40 }}>Saving and analyzing session…</div>}
      {phase === "done" && (
        <div style={{ textAlign: "center", padding: 30, display: "flex", flexDirection: "column", gap: 16, alignItems: "center" }}>
          <div style={{ fontSize: 20 }}>{result}</div>
          <button onClick={() => { camRef.current?.stop(); camRef.current = null; setPhase("setup"); reload(); }} style={btn(C.accent)}>Back to dashboard</button>
        </div>
      )}
      {showSettings && (
        <div onClick={() => setShowSettings(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", display: "flex", justifyContent: "flex-end", zIndex: 50 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "min(460px, 100%)", height: "100%", overflowY: "auto", background: C.bg, borderLeft: `1px solid ${C.border}`, padding: 20 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ fontSize: 20, fontWeight: 900 }}>Settings</div>
              <button onClick={() => setShowSettings(false)} style={btn(C.card, { border: `1px solid ${C.border}`, padding: "8px 16px", fontSize: 15 })}>Done</button>
            </div>
            <SessionForm value={form} onChange={setForm} />
            <div style={{ fontSize: 12, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "14px 0 6px" }}>Target</div>
            <div style={{ display: "flex", gap: 8 }}>
              {(["die", "ring"] as const).map((t) => <button key={t} onClick={() => pickTarget(t)} style={btn(target === t ? C.accent : C.card2, { flex: 1, padding: "10px 14px", fontSize: 15, border: `1px solid ${target === t ? C.accent : C.border}` })}>{t === "die" ? "🎲 Die" : "Rings"}</button>)}
            </div>
            <label style={{ display: "block", fontSize: 12, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "14px 0 6px" }}>Distance (m)
              <input type="number" min={3} max={90} value={distance} onChange={(e) => setDistance(Number(e.target.value) || 10)} style={{ width: "100%", marginTop: 6, padding: 12, fontSize: 20, borderRadius: 10, border: `1px solid ${C.border}`, background: C.bg, color: C.text }} />
            </label>
            <div style={{ fontSize: 12, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "14px 0 6px" }}>Voice notes</div>
            <button onClick={toggleVoice} style={btn(voiceOn ? "#14532d" : C.card, { border: `1px solid ${C.border}`, padding: "10px 16px", fontSize: 15 })}>{voiceOn ? "🎙 On" : "🎙 Off"}</button>
            <div style={{ fontSize: 13, color: C.muted, marginTop: 8 }}>Form and feel (grip, release, anything) are picked up from what you say. Mental focus is scored from your first two ends.</div>
            <label style={{ display: "block", fontSize: 12, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "14px 0 6px" }}>Kiosk key {keyOk === true && <span style={{ color: C.green }}>verified</span>}{keyOk === false && <span style={{ color: C.red }}>not accepted</span>}
              <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                <input type="password" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} placeholder="Enter once on this tablet" style={{ flex: 1, padding: 12, fontSize: 16, borderRadius: 10, border: `1px solid ${C.border}`, background: C.bg, color: C.text }} />
                <button onClick={saveKey} style={btn(C.card, { border: `1px solid ${C.border}`, padding: "10px 16px", fontSize: 15 })}>Save</button>
              </div>
            </label>
            <div style={{ fontSize: 12, color: C.muted, wordBreak: "break-all", marginTop: 14 }}>Other device: open <b>arrowzs.com/?cid={getClientId()}</b> once. Home Assistant: <b>/api/ha/state?cid={getClientId()}</b> with header x-arrowzs-key.</div>
          </div>
        </div>
      )}
    </div>
  );
}
