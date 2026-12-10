// Vercel serverless function: sends the drafter's prompt to Gemini and returns { text, model }.
// Environment variables (Vercel → Project → Settings → Environment Variables):
//   GEMINI_API_KEY  (required)  your key from https://aistudio.google.com/apikey
//   GEMINI_MODEL    (optional)  tried first, before the backup models
//   APP_PASSWORD    (optional)  if set, the page must send the same password

// Fast models first. "low" thinking keeps answers quick — a campaign mail needs no deep reasoning.
const BACKUP_MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest", "gemini-flash-lite-latest"];
const PER_TRY_TIMEOUT_MS = 20000; // give up on a stuck model after 20 s and move on
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGemini(model, key, prompt, withThinking) {
  const generationConfig = { temperature: 0.9, responseMimeType: "application/json", maxOutputTokens: 2048 };
  if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PER_TRY_TIMEOUT_MS);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
    });
    const data = await r.json().catch(() => ({}));
    return { r, data };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });

  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers["x-app-key"] !== pass) {
    return res.status(401).json({ error: "Wrong or missing access password" });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: "GEMINI_API_KEY is not set on the server" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const prompt = String(body.prompt || "").slice(0, 30000);
  if (!prompt) return res.status(400).json({ error: "Empty prompt" });

  const models = [...new Set([process.env.GEMINI_MODEL, ...BACKUP_MODELS].filter(Boolean))];
  let lastErr = "Gemini request failed";
  let quotaHit = false;

  for (const model of models) {
    let withThinking = true;
    for (let attempt = 0; attempt < 2; attempt++) {
      let r, data;
      try {
        ({ r, data } = await callGemini(model, key, prompt, withThinking));
      } catch (e) {
        lastErr = e.name === "AbortError" ? `${model} took too long` : "Couldn't reach Gemini";
        break; // slow or unreachable → next model straight away
      }

      if (r.ok) {
        const text = (data?.candidates?.[0]?.content?.parts || [])
          .filter((p) => !p.thought)
          .map((p) => p.text || "")
          .join("");
        if (text) return res.status(200).json({ text, model });
        lastErr = "Gemini returned an empty answer";
        break;
      }

      const msg = data?.error?.message || `Gemini error ${r.status}`;
      // this model doesn't accept the thinking setting → same model again without it
      if (r.status === 400 && withThinking && /think/i.test(msg)) { withThinking = false; attempt--; continue; }
      if (r.status === 404) { lastErr = `Model ${model} not available`; break; }
      if (r.status === 429) { quotaHit = true; lastErr = msg; break; }
      if (r.status === 503 || r.status === 500) { lastErr = msg; if (attempt === 0) await sleep(500); continue; }
      return res.status(502).json({ error: msg });
    }
  }

  if (quotaHit) return res.status(429).json({ error: "Gemini free limit reached" });
  return res.status(503).json({ error: "Gemini is busy right now — try again in a minute. (" + lastErr + ")" });
}