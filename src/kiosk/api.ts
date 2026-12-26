const KEY_STORE = "arrowzs-kiosk-key";
const PENDING_STORE = "arrowzs-kiosk-pending";
export const CLIENT_ID_KEY = "arrowzs-client-id";

export const getKioskKey = () => localStorage.getItem(KEY_STORE) || "";
export const setKioskKey = (k: string) => localStorage.setItem(KEY_STORE, k.trim());

export function getClientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

export async function verifyKey(): Promise<boolean> {
  try {
    const r = await fetch("/api/kiosk/ping", { headers: { "x-arrowzs-key": getKioskKey() } });
    return r.ok;
  } catch {
    return false;
  }
}

export async function uploadPhoto(blob: Blob): Promise<string | null> {
  try {
    const pr = await fetch("/api/s3-presign", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const pj = (await pr.json()) as { uploadUrl?: string; publicUrl?: string };
    if (!pj.uploadUrl || !pj.publicUrl) return null;
    const put = await fetch(pj.uploadUrl, { method: "PUT", body: blob, headers: { "Content-Type": "image/jpeg" } });
    return put.ok ? pj.publicUrl : null;
  } catch {
    return null;
  }
}

export type FinishPayload = { clientId: string; session: { id: number } & Record<string, unknown>; mirrorNote: string };
export type FinishResult = { ok: boolean; mirror?: { ok: boolean; reason?: string }; error?: string };

async function post(p: FinishPayload): Promise<FinishResult> {
  try {
    const r = await fetch("/api/kiosk/finish", { method: "POST", headers: { "Content-Type": "application/json", "x-arrowzs-key": getKioskKey() }, body: JSON.stringify(p) });
    return (await r.json()) as FinishResult;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "offline" };
  }
}

const readPending = (): FinishPayload[] => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_STORE) || "[]");
  } catch {
    return [];
  }
};

/** Sends a finished session; if it fails it is queued locally and retried on the next call to flushPending. */
export async function finishSession(p: FinishPayload): Promise<FinishResult> {
  const res = await post(p);
  if (!res.ok) localStorage.setItem(PENDING_STORE, JSON.stringify([...readPending().filter((x) => x.session.id !== p.session.id), p]));
  return res;
}

export async function flushPending(): Promise<number> {
  let sent = 0;
  for (const p of readPending()) {
    if ((await post(p)).ok) {
      sent++;
      localStorage.setItem(PENDING_STORE, JSON.stringify(readPending().filter((x) => x.session.id !== p.session.id)));
    }
  }
  return sent;
}

export const pendingCount = () => readPending().length;
