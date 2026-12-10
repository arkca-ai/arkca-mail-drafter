// Vercel serverless function: sends the drafter's prompt to Gemini and returns { text }.
// Environment variables (Vercel → Project → Settings → Environment Variables):
//   GEMINI_API_KEY  (required)  your key from https://aistudio.google.com/apikey
//   GEMINI_MODEL    (optional)  tried first, before the backup models
//   APP_PASSWORD    (optional)  if set, the page must send the same password

const BACKUP_MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest", "gemini-flash-lite-latest"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    // up to 2 tries per model when Google says it's busy
    for (let attempt = 0; attempt < 2; attempt++) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      let r, data;
      try {
        r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.9, responseMimeType: "application/json" },
          }),
        });
        data = await r.json().catch(() => ({}));
      } catch (e) {
        lastErr = "Couldn't reach Gemini";
        await sleep(800);
        continue;
      }

      if (r.ok) {
        const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
        if (text) return res.status(200).json({ text, model });
        lastErr = "Gemini returned an empty answer";
        break; // try next model
      }

      const msg = data?.error?.message || `Gemini error ${r.status}`;
      if (r.status === 404) { lastErr = `Model ${model} not available`; break; }      // next model
      if (r.status === 429) { quotaHit = true; lastErr = msg; break; }               // this model's quota used up → next model
      if (r.status === 503 || r.status === 500) { lastErr = msg; await sleep(1200); continue; } // busy → retry, then next model
      return res.status(502).json({ error: msg });                                    // other errors (bad key etc.)
    }
  }

  if (quotaHit) return res.status(429).json({ error: "Gemini free limit reached" });
  return res.status(503).json({ error: "Gemini is busy right now — try again in a minute. (" + lastErr + ")" });
}