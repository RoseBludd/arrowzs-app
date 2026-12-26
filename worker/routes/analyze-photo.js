/** Analyze archery target photo → dot positions + grouping (OpenAI vision). */
import { chatCompletion, getOpenAiKey, missingKeyMessage } from "./lib/openai.js";

function parseJsonFromModel(text) {
  let t = String(text).trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?\s*```\s*$/i, "");
  }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) t = t.slice(start, end + 1);
  return JSON.parse(t);
}

/** Matches both legacy S3-stored URLs (old rows) and current R2 URLs (r2.dev public dev domain / r2.cloudflarestorage.com). */
function isAllowedImageUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (h.endsWith(".r2.dev") || h.endsWith(".r2.cloudflarestorage.com")) return true;
    if (h.endsWith(".amazonaws.com") && (h.includes("s3") || h.startsWith("s3."))) return true;
    return false;
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  if (!getOpenAiKey()) {
    res.status(503).json({ error: missingKeyMessage() });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      res.status(400).json({ error: "Invalid JSON" });
      return;
    }
  }

  const imageUrl = typeof body?.imageUrl === "string" ? body.imageUrl.trim() : "";
  const imageBase64 =
    typeof body?.imageBase64 === "string" ? body.imageBase64.replace(/^data:image\/\w+;base64,/, "") : "";
  const mediaType = typeof body?.mediaType === "string" && body.mediaType.startsWith("image/") ? body.mediaType : "image/jpeg";
  const maxDots = Math.min(30, Math.max(1, Number(body?.maxDots) || 6));
  const targetSize = 160;
  const targetType = body?.targetType === "die" ? "die" : "ring";
  const dieFace = [1, 2, 3, 4, 5, 6].includes(Number(body?.dieFace)) ? Number(body.dieFace) : null;

  const useUrl = imageUrl && isAllowedImageUrl(imageUrl);
  if (!useUrl && (!imageBase64 || imageBase64.length > 6_000_000)) {
    res.status(400).json({ error: "Provide imageUrl (https S3) or imageBase64 (JPEG/PNG)." });
    return;
  }

  const prompt =
    targetType === "die"
      ? `You are an archery coach assistant. This image shows a 6-sided foam/cardboard archery die target — a cube with a standard die pip pattern (1–6 white dots) painted or printed on each face, shot with arrows. The archer was aiming at face ${dieFace ?? "an unspecified number"} (pip count ${dieFace ?? "?"}).

Task:
1. Identify which face of the die is most prominently facing the camera / was the intended target, by counting/reading its pip pattern (1 dot = center, 2 = diagonal corners, 3 = diagonal + center, 4 = four corners, 5 = four corners + center, 6 = two columns of three). Return this as "detectedFace" (1–6), or null if no face is clearly identifiable (e.g. photo shows an edge/corner between faces, or no die visible).
2. Locate arrow impacts (holes, tears, embedded shafts) on that identified (or intended) face, up to ${maxDots} placements. Use coordinates where the usable face is ${targetSize}×${targetSize} px, origin top-left, center (${targetSize / 2}, ${targetSize / 2}), x increases right and y increases down — treat the face like a flat square target regardless of the pip layout drawn on it.
   CRITICAL: Output one JSON dot per DISTINCT visible impact. Never merge clustered impacts into fewer dots. If an arrow struck a different face/edge of the die than the intended one, still place its dot using the same coordinate system relative to the face it actually hit (or the nearest visible face), and mention this clearly in the summary.
3. Classify placement pattern relative to that face as exactly one of: center, left, right, high, low, scattered
4. Short summary (1–3 sentences): confirm whether the intended face (${dieFace ?? "the aimed-for number"}) was actually hit, note if any arrows landed on a different face/edge instead, and describe placement on the face (e.g. "clustered near the top-left pip").

Respond with ONLY valid JSON (no markdown): {"dots":[{"x":number,"y":number}],"pattern":"center","summary":"...","detectedFace":5}

Rules:
- "pattern" ∈ center, left, right, high, low, scattered
- "detectedFace" is an integer 1–6, or null if not determinable
- dots: 0 to ${maxDots} entries when no impacts visible; otherwise match visible impact count without merging distinct hits
- Each x,y in [0, ${targetSize}]`
      : `You are an archery coach assistant. This image may show an archery target face with arrow holes/grouping (or a photo of a group on a boss).

Task:
1. Locate arrow impacts (holes, tears, or visible shaft ends) on the target face up to ${maxDots} placements. Use coordinates where the usable target face is ${targetSize}×${targetSize} px, origin top-left, center (${targetSize / 2}, ${targetSize / 2}), x increases right and y increases down.
   CRITICAL: Output one JSON dot per DISTINCT visible impact hole. Never merge clustered or overlapping impacts into fewer dots—the archer may have ${maxDots} shots grouped tightly; estimate separate impacts with at least 2–8 coordinate units spacing between neighboring dots whenever multiple holes are plausible. If you can discern N holes, return N dots (capped at ${maxDots}). Aim to match the user's shot count when holes are recognizable.
2. Classify grouping pattern as exactly one of: center, left, right, high, low, scattered
3. Short summary (1–3 sentences) on L/R bias and vertical bias.

Respond with ONLY valid JSON (no markdown): {"dots":[{"x":number,"y":number}],"pattern":"center","summary":"..."}

Rules:
- "pattern" ∈ center, left, right, high, low, scattered
- dots: 0 to ${maxDots} entries when no target visible; otherwise prefer matching visible hole count without merging distinct impacts
- dot count should equal min(${maxDots}, number of visibly distinct impacts)—do not arbitrarily cap at 5
- Each x,y in [0, ${targetSize}]`;

  const imageContent = useUrl
    ? { type: "image_url", image_url: { url: imageUrl, detail: "high" } }
    : {
        type: "image_url",
        image_url: { url: `data:${mediaType};base64,${imageBase64}`, detail: "high" },
      };

  try {
    const raw = await chatCompletion(
      [
        {
          role: "user",
          content: [{ type: "text", text: prompt }, imageContent],
        },
      ],
      { maxTokens: 4096 },
    );

    let parsed;
    try {
      parsed = parseJsonFromModel(raw);
    } catch {
      res.status(502).json({ error: "Could not parse AI response", raw: raw.slice(0, 500) });
      return;
    }

    const allowed = new Set(["center", "left", "right", "high", "low", "scattered"]);
    const pattern = allowed.has(parsed?.pattern) ? parsed.pattern : "center";
    const summary = typeof parsed?.summary === "string" ? parsed.summary : "";
    let dots = Array.isArray(parsed?.dots) ? parsed.dots : [];
    dots = dots
      .filter((d) => d && typeof d.x === "number" && typeof d.y === "number")
      .map((d) => ({
        x: Math.max(0, Math.min(targetSize, d.x)),
        y: Math.max(0, Math.min(targetSize, d.y)),
      }))
      .slice(0, maxDots);

    const detectedFace =
      targetType === "die" && [1, 2, 3, 4, 5, 6].includes(Number(parsed?.detectedFace))
        ? Number(parsed.detectedFace)
        : null;

    res.status(200).json({ dots, pattern, summary, ...(targetType === "die" ? { detectedFace } : {}) });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    res.status(502).json({ error: message });
  }
}
