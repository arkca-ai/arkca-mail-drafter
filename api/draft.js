// Vercel serverless function: sends the drafter's prompt to Gemini and returns { text }.
// Environment variables (Vercel → Project → Settings → Environment Variables):
//   GEMINI_API_KEY  (required)  your key from https://aistudio.google.com/apikey
//   GEMINI_MODEL    (optional)  defaults to gemini-3.8-flash
//   APP_PASSWORD    (optional)  if set, the page must send the same password

const FALLBACK_MODELS = ["gemini-3.8-flash", "gemini-flash-latest"];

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

  const models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : FALLBACK_MODELS;
  let lastErr = "Gemini request failed";

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.9, responseMimeType: "application/json" },
      }),
    });
    const data = await r.json().catch(() => ({}));

    if (r.status === 429) return res.status(429).json({ error: "Gemini rate limit reached" });
    if (r.status === 404) { lastErr = `Model ${model} not found`; continue; } // try next model
    if (!r.ok) return res.status(502).json({ error: data?.error?.message || `Gemini error ${r.status}` });

    const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
    if (!text) return res.status(502).json({ error: "Gemini returned an empty answer" });
    return res.status(200).json({ text });
  }
  return res.status(502).json({ error: lastErr });
}
