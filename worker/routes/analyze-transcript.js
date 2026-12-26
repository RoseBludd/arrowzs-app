/** Turn voice / spoken session notes into scores, pattern, optional dots, merged notes (OpenAI). */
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

  const transcript = typeof body?.transcript === "string" ? body.transcript.trim() : "";
  const currentNotes = typeof body?.currentNotes === "string" ? body.currentNotes.trim() : "";
  const arrows = Math.min(30, Math.max(1, Number(body?.arrows) || 6));
  const targetSize = 160;

  if (!transcript || transcript.length > 12000) {
    res.status(400).json({ error: "Missing or oversized transcript" });
    return;
  }

  const varList = Array.isArray(body?.variables)
    ? body.variables.filter((v) => v && typeof v.id === "string" && typeof v.label === "string")
    : [
        { id: "stance", label: "Stance" },
        { id: "grip", label: "Grip" },
        { id: "anchor", label: "Anchor" },
        { id: "alignment", label: "Alignment" },
        { id: "aim", label: "Aim" },
        { id: "release", label: "Release" },
      ];

  const prompt = `You are an archery form coach. The archer spoke this right after a session (transcript may be informal):

"""${transcript}"""

${currentNotes ? `They also typed notes: """${currentNotes}"""` : ""}

Infer integer scores 1-5 for each variable (1=major issue, 5=excellent) based ONLY on what they said. If not mentioned, estimate neutrally (use 3).
Classify shot grouping pattern as ONE of: center, left, right, high, low, scattered — from their words about where arrows went.
Optionally include "dots": up to ${arrows} points {x,y} on a ${targetSize}x${targetSize} target (center ${targetSize / 2},${targetSize / 2}) matching their description; if you cannot infer positions, use empty array [] and rely on pattern only.

Respond with ONLY valid JSON (no markdown):
{
  "scores": { ${varList.map((v) => `"${v.id}": 3`).join(", ")} },
  "pattern": "center",
  "dots": [],
  "sessionNotes": "Concise coach-style paragraph to save as session notes (combine transcript insights; do not repeat transcript verbatim)"
}

Use these exact score keys: ${varList.map((v) => v.id).join(", ")}.`;

  try {
    const raw = await chatCompletion([{ role: "user", content: prompt }], { maxTokens: 1200 });
    let parsed;
    try {
      parsed = parseJsonFromModel(raw);
    } catch {
      res.status(502).json({ error: "Could not parse AI response", raw: raw.slice(0, 500) });
      return;
    }

    const allowed = new Set(["center", "left", "right", "high", "low", "scattered"]);
    const pattern = allowed.has(parsed?.pattern) ? parsed.pattern : "center";

    const scores = {};
    for (const v of varList) {
      const n = Number(parsed?.scores?.[v.id]);
      scores[v.id] = Number.isFinite(n) ? Math.min(5, Math.max(1, Math.round(n))) : 3;
    }

    let dots = Array.isArray(parsed?.dots) ? parsed.dots : [];
    dots = dots
      .filter((d) => d && typeof d.x === "number" && typeof d.y === "number")
      .map((d) => ({
        x: Math.max(0, Math.min(targetSize, d.x)),
        y: Math.max(0, Math.min(targetSize, d.y)),
      }))
      .slice(0, arrows);

    const sessionNotes = typeof parsed?.sessionNotes === "string" ? parsed.sessionNotes : "";

    res.status(200).json({ scores, pattern, dots, sessionNotes });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    res.status(502).json({ error: message });
  }
}
