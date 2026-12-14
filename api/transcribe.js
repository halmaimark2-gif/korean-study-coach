// Vercel serverless function: transcribes a teacher's Korean audio clip with Gemini
// and pulls out study items. The audio is fetched straight from the user's Google Drive
// using their own sign-in, so it never has to be uploaded through the browser.

const MAX_BYTES = 14 * 1024 * 1024; // Gemini accepts about 20 MB per request once encoded
const PRIMARY = process.env.GEMINI_MODEL || "gemini-3.6-flash";
const FALLBACK = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  const key = process.env.GEMINI_API_KEY;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!key || !clientId) return res.status(500).json({ error: "Server is missing GEMINI_API_KEY or GOOGLE_CLIENT_ID" });

  // 1. Check who is asking.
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

  // 2. Fetch the audio from the user's Drive (only works for files they picked in the app).
  const body = typeof req.body === "string" ? safeParse(req.body) : req.body || {};
  const fileId = String(body.fileId || "");
  const level = String(body.level || "").slice(0, 60);
  const about = String(body.about || "").slice(0, 500);
  if (!/^[\w-]{10,}$/.test(fileId)) return res.status(400).json({ error: "Missing file" });
  const auth = { Authorization: "Bearer " + token };
  let meta;
  try {
    const m = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size&supportsAllDrives=true`, { headers: auth });
    if (!m.ok) return res.status(m.status === 404 ? 404 : 502).json({ error: m.status === 404 ? "Couldn't open that audio file. Pick it again in Sources." : "Couldn't read the file from Google Drive." });
    meta = await m.json();
  } catch {
    return res.status(502).json({ error: "Could not reach Google Drive." });
  }
  if (+meta.size > MAX_BYTES) return res.status(413).json({ error: `“${meta.name}” is too long to transcribe (over 14 MB). Clips under about 10 minutes work best.` });
  let b64;
  try {
    const d = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, { headers: auth });
    if (!d.ok) return res.status(502).json({ error: "Couldn't download the audio from Google Drive." });
    b64 = Buffer.from(await d.arrayBuffer()).toString("base64");
  } catch {
    return res.status(502).json({ error: "Couldn't download the audio from Google Drive." });
  }
  let mime = String(meta.mimeType || "audio/mpeg").toLowerCase();
  if (mime === "audio/x-m4a" || mime === "audio/m4a") mime = "audio/mp4";
  if (mime === "audio/mp3") mime = "audio/mpeg";

  // 3. Ask Gemini to transcribe and extract study items.
  const prompt =
    `This audio comes from a Korean teacher's lesson slides for an English-speaking learner (level: ${level || "unknown"}). ` +
    `1) Transcribe every Korean phrase or sentence exactly as spoken, in Hangul, each with a natural English translation. Include any English the teacher says only if it explains something. ` +
    `2) List the concrete things the learner should study from it: vocabulary, grammar, pronunciation points and set expressions. ` +
    (about ? `The learner says about this file: "${about}". Follow this. ` : "") +
    `Reply with JSON only: {"transcript":[{"ko":"","en":""}],"items":[{"type":"grammar|vocab|pronunciation|expression","ko":"","en":"","note":""}]}`;
  let out = await callGemini(PRIMARY, mime, b64, prompt, key);
  if (!out.ok && (out.status === 429 || out.status === 404 || out.status >= 500) && FALLBACK !== PRIMARY) {
    out = await callGemini(FALLBACK, mime, b64, prompt, key);
  }
  if (!out.ok) {
    const msg = out.status === 429
      ? "Today's free AI limit has been reached. Try again later."
      : out.status === 400 ? `The AI couldn't read this audio format (${mime}). MP3 or WAV files work best.` : out.error || "The AI couldn't transcribe this audio.";
    return res.status(out.status === 429 ? 429 : 502).json({ error: msg });
  }
  return res.status(200).json({ text: out.text, name: meta.name });
}

async function callGemini(model, mime, b64, prompt, key) {
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: b64 } }, { text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192, temperature: 0.2 }
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, error: j?.error?.message };
    const text = ((j.candidates || [])[0]?.content?.parts || []).filter(p => typeof p.text === "string" && !p.thought).map(p => p.text).join("");
    return text ? { ok: true, text } : { ok: false, status: 502, error: "The AI sent an empty answer. Try again." };
  } catch {
    return { ok: false, status: 503, error: "Could not reach the AI. Try again." };
  }
}

function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }
