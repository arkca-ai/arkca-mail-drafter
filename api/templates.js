// Vercel serverless function: saved, named mail templates, kept in your Vercel Blob store
// so every computer and every staff member sees the same list.
//   GET               -> { templates: [ {id, name, subject, preheader, body, media, savedAt}, ... ] }
//   POST {id?, name, subject, preheader, body, media}  -> saves (new, or updates that id)
//   DELETE ?id=...    -> removes one
import { put, list, del } from "@vercel/blob";

const DIR = "templates/";

export default async function handler(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers["x-app-key"] !== pass) {
    return res.status(401).json({ error: "Wrong or missing access password" });
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: "Storage isn't connected: add a Blob store to this project" });
  }

  try {
    if (req.method === "GET") {
      const { blobs } = await list({ prefix: DIR, limit: 1000 });
      const items = await Promise.all(
        blobs.map(async (b) => {
          // ?t= skips the CDN cache so an updated template shows straight away
          const r = await fetch(`${b.url}?t=${Date.parse(b.uploadedAt) || Date.now()}`);
          return r.ok ? r.json() : null;
        })
      );
      const templates = items.filter(Boolean).sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || ""));
      return res.status(200).json({ templates });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const name = String(body.name || "").trim().slice(0, 120);
      if (!name) return res.status(400).json({ error: "Give the template a name" });
      const id = /^[a-z0-9]{6,20}$/.test(body.id || "") ? body.id : Math.random().toString(36).slice(2, 12);
      const t = {
        id,
        name,
        subject: String(body.subject || "").slice(0, 300),
        preheader: String(body.preheader || "").slice(0, 300),
        body: String(body.body || "").slice(0, 100000),
        media: Array.isArray(body.media) ? body.media.slice(0, 20) : [],
        savedAt: new Date().toISOString(),
      };
      await put(`${DIR}${id}.json`, JSON.stringify(t), {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/json",
        cacheControlMaxAge: 60,
      });
      return res.status(200).json({ template: t });
    }

    if (req.method === "DELETE") {
      const id = String(req.query?.id || "");
      if (!/^[a-z0-9]{6,20}$/.test(id)) return res.status(400).json({ error: "Bad id" });
      const { blobs } = await list({ prefix: `${DIR}${id}.json` });
      if (blobs.length) await del(blobs.map((b) => b.url));
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    return res.status(500).json({ error: e.message || "Template storage error" });
  }
}