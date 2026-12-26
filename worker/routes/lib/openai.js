/** Shared OpenAI Chat Completions helper for Vercel serverless routes. */

export function getOpenAiKey() {
  return (
    process.env.OPENAI_API_KEY ||
    process.env.OPENAI_API ||
    process.env.OpenAI_API ||
    ""
  ).trim();
}

export function getOpenAiModel() {
  return (process.env.OPENAI_MODEL || "cadis").trim();
}

export function getOpenAiBaseUrl() {
  return (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
}

export function missingKeyMessage() {
  return "AI unavailable: set OPENAI_API_KEY in the Worker secrets.";
}

/**
 * @param {Array<{ role: string, content: string | Array<{ type: string, text?: string, image_url?: { url: string, detail?: string } }> }>} messages
 * @param {{ maxTokens?: number, model?: string }} [opts]
 */
export async function chatCompletion(messages, opts = {}) {
  const apiKey = getOpenAiKey();
  if (!apiKey) {
    const err = new Error(missingKeyMessage());
    err.code = "missing_key";
    throw err;
  }

  const r = await fetch(`${getOpenAiBaseUrl()}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: opts.model || getOpenAiModel(),
      max_tokens: opts.maxTokens ?? 1400,
      messages,
    }),
  });

  const data = await r.json();
  if (!r.ok) {
    const msg = data?.error?.message || r.statusText || "API error";
    throw new Error(msg);
  }

  return data.choices?.[0]?.message?.content ?? "";
}
