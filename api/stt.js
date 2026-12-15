// Vercel serverless function: turns a short voice recording into Korean text with Gemini.
// Used on phones, where the browser's own speech recognition often isn't available.

const MODEL = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";
const BACKUP = process.env.GEMINI_MODEL || "gemini-3.6-flash";

export const config = { api: { bodyParser: { sizeLimit: "4mb" } } };

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  const key = process.env.GEMINI_API_KEY;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!key || !clientId) return res.status(500).json({ error: "Server is missing GEMINI_API_KEY or GOOGLE_CLIENT_ID" });

  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Please sign in first." });
  let info;
  try {
    const r = await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(token));
    if (!r.ok) return res.status(401).json({ error: "Your Google sign-in has expired. Sign in again." });
    info = await r.json();
  } catch {
    return res.status(502).json({ error: "Could not reach Google to check your sign-in." });
  }
  if (info.aud !== clientId && info.azp !== clientId) return res.status(401).json({ error: "This sign-in isn't for this app." });
  const allowed = String(process.env.ALLOWED_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(String(info.email || "").toLowerCase())) {
    return res.status(403).json({ error: "This Google account isn't on the app's allowed list." });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const audio = String(body.audio || "");
  let mime = String(body.mime || "audio/webm").split(";")[0].toLowerCase();
  if (!audio || audio.length > 4_000_000) return res.status(413).json({ error: "That recording is too long. Keep it under about a minute." });
  if (!/^audio\/[\w.+-]+$/.test(mime)) mime = "audio/webm";
  if (mime === "audio/x-m4a" || mime === "audio/m4a") mime = "audio/mp4";

  const prompt = "Transcribe exactly what the speaker says in this short recording. The speaker is a learner of Korean and is speaking Korean (they may make mistakes; keep their mistakes, do not correct them). Write it in Hangul with normal spacing and punctuation. If it is silent or unclear, return an empty string.";
  for (const model of [MODEL, BACKUP]) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 25000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: audio } }, { text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", responseSchema: { type: "OBJECT", properties: { text: { type: "STRING" } }, required: ["text"] }, temperature: 0, maxOutputTokens: 512 }
        })
      });
      clearTimeout(timer);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (r.status === 429 || r.status >= 500 || r.status === 404) continue; return res.status(502).json({ error: j?.error?.message || "Transcription failed." }); }
      const t = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
      let text = "";
      try { text = JSON.parse(t).text || ""; } catch { text = t; }
      return res.status(200).json({ text: String(text).trim() });
    } catch { /* try the backup model */ }
  }
  return res.status(502).json({ error: "Couldn't turn your recording into text. Try again or type it." });
}
