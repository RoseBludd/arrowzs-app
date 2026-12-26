/** coach via OpenAI (key stays off the client). */
import { chatCompletion, getOpenAiKey, missingKeyMessage } from "./lib/openai.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  if (!getOpenAiKey()) {
    res.status(503).json({ text: missingKeyMessage() });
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

  const prompt = body?.prompt;
  if (!prompt || typeof prompt !== "string") {
    res.status(400).json({ error: "Missing prompt" });
    return;
  }

  try {
    const text = await chatCompletion([{ role: "user", content: prompt }], { maxTokens: 1400 });
    res.status(200).json({ text: text || "Analysis unavailable." });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    res.status(502).json({ text: `Coach offline: ${message}` });
  }
}
