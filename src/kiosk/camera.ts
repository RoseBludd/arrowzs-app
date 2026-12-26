import type { Gray } from "./detector.ts";

export const FRAME_W = 320;

export type CameraHandle = {
  video: HTMLVideoElement;
  frameH: number;
  grab: () => Gray;
  snapshot: () => Promise<{ blob: Blob; thumb: string }>;
  stop: () => void;
};

/** Opens the rear camera (a tablet on the table facing the target). */
export async function openCamera(video: HTMLVideoElement): Promise<CameraHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  video.srcObject = stream;
  video.muted = true;
  await video.play();
  await new Promise<void>((r) => (video.videoWidth ? r() : video.addEventListener("loadedmetadata", () => r(), { once: true })));
  const frameH = Math.round((FRAME_W * video.videoHeight) / video.videoWidth);
  const c = document.createElement("canvas");
  c.width = FRAME_W;
  c.height = frameH;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  let wake: WakeLockSentinel | null = null;
  try {
    wake = (await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinel> } }).wakeLock?.request("screen")) ?? null;
  } catch {
    /* wake lock is best effort */
  }
  return {
    video,
    frameH,
    grab() {
      ctx.drawImage(video, 0, 0, FRAME_W, frameH);
      const { data } = ctx.getImageData(0, 0, FRAME_W, frameH);
      const g = new Uint8Array(FRAME_W * frameH);
      for (let i = 0, j = 0; i < data.length; i += 4, j++) g[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      return { w: FRAME_W, h: frameH, data: g };
    },
    async snapshot() {
      const full = document.createElement("canvas");
      const scale = Math.min(1, 960 / video.videoWidth);
      full.width = Math.round(video.videoWidth * scale);
      full.height = Math.round(video.videoHeight * scale);
      full.getContext("2d")!.drawImage(video, 0, 0, full.width, full.height);
      const blob: Blob = await new Promise((res, rej) => full.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.8));
      const t = document.createElement("canvas");
      t.width = 360;
      t.height = Math.round((360 * full.height) / full.width);
      t.getContext("2d")!.drawImage(full, 0, 0, t.width, t.height);
      return { blob, thumb: t.toDataURL("image/jpeg", 0.68) };
    },
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      void wake?.release().catch(() => {});
    },
  };
}
