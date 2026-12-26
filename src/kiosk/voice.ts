export type Voice = { supported: boolean; start: () => void; stop: () => void };

/** Continuous speech-to-text that restarts itself (browsers end recognition after silence) until stop() is called. */
export function createVoice(onText: (t: string) => void, onState: (listening: boolean) => void): Voice {
  const w = window as unknown as Record<string, any>;
  const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SR) return { supported: false, start() {}, stop() {} };
  let rec: any = null;
  let want = false;
  const spin = () => {
    rec = new SR();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (ev: any) => {
      let chunk = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) chunk += ev.results[i][0]?.transcript ?? "";
      if (chunk.trim()) onText(chunk.trim());
    };
    rec.onerror = (e: any) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { want = false; onState(false); }
    };
    rec.onend = () => { if (want) setTimeout(spin, 300); else onState(false); };
    try { rec.start(); onState(true); } catch { /* already started */ }
  };
  return {
    supported: true,
    start() { if (!want) { want = true; spin(); } },
    stop() { want = false; try { rec?.stop(); } catch { /* ignore */ } onState(false); },
  };
}
