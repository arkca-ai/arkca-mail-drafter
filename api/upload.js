// Vercel serverless function: gives the browser a short-lived token to upload
// an image or video straight to your Vercel Blob store (public links for emails).
// Needs a Blob store connected to this project (adds BLOB_READ_WRITE_TOKEN automatically).
import { handleUpload } from "@vercel/blob/client";

const TYPES = [
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "video/mp4", "video/webm", "video/quicktime",
];

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

  // Token requests come from the page; check the app password on those.
  const pass = process.env.APP_PASSWORD;
  if (body.type === "blob.generate-client-token" && pass && req.headers["x-app-key"] !== pass) {
    return res.status(401).json({ error: "Wrong or missing access password" });
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: "BLOB_READ_WRITE_TOKEN missing: connect a Blob store to this project" });
  }

  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: TYPES,
        maximumSizeInBytes: 50 * 1024 * 1024,
        addRandomSuffix: true,
      }),
    });
    return res.status(200).json(result);
  } catch (e) {
    return res.status(400).json({ error: e.message || "Upload not allowed" });
  }
}