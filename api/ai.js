// Vercel serverless function: forwards study prompts to Google Gemini (free tier).
// Your Gemini API key stays here on the server and is never sent to the browser.
// Every request must carry the signed-in user's Google access token, which is checked with Google.

const SYSTEM =
  "You are a warm, precise Korean language tutor inside a study app. " +
  "Always reply with a single valid JSON object and nothing else: no markdown fences, no commentary.";

const PRIMARY = process.env.GEMINI_MODEL || "gemini-3.6-flash";
const FALLBACK = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });

  const key = process.env.GEMINI_API_KEY;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!key || !clientId) return res.status(500).json({ error: "Server is missing GEMINI_API_KEY or GOOGLE_CLIENT_ID" });

  // 1. Check who is asking, using their Google sign-in.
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

  const allowed = String(process.env.ALLOWED_EMAILS || "")
    .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(String(info.email || "").toLowerCase())) {
    return res.status(403).json({ error: "This Google account isn't on the app's allowed list. Ask the app owner to add it." });
  }

  // 2. Check the request.
  const body = typeof req.body === "string" ? safeParse(req.body) : req.body || {};
  const prompt = body.prompt;
  if (typeof prompt !== "string" || !prompt.trim()) return res.status(400).json({ error: "Missing prompt" });
  if (prompt.length > 60000) return res.status(413).json({ error: "Those notes are too long to send at once. Split them up." });

  // 3. Ask Gemini, falling back to a lighter model if the main one is busy or over its free limit.
  const temp = Number.isFinite(+body.temperature) && body.temperature !== null ? Math.min(1, Math.max(0, +body.temperature)) : 0.7;
  // The site allows 60 s per request, so give the main model ~38 s, then switch to the faster model.
  // "fast" requests (quick word lookups) go to the lighter model first with minimal thinking.
  const fast = !!body.fast;
  const [first, second] = fast ? [FALLBACK || PRIMARY, PRIMARY] : [PRIMARY, FALLBACK];
  const started = Date.now();
  let out = await callGemini(first, prompt, key, temp, fast ? 15000 : 38000, true, fast);
  if (!out.ok && (out.status === 429 || out.status === 404 || out.status >= 500) && second && second !== first) {
    out = await callGemini(second, prompt, key, temp, Math.max(8000, 55000 - (Date.now() - started)), true, fast);
  }
  if (!out.ok) {
    const msg = out.status === 429
      ? "Today's free AI limit has been reached. Try again later (it resets daily), or do a review-only session."
      : out.error || `The AI returned an error (${out.status})`;
    return res.status(out.status === 429 ? 429 : 502).json({ error: msg });
  }
  return res.status(200).json({ text: out.text });
}

async function callGemini(model, prompt, key, temperature = 0.7, timeoutMs = 50000, lowThinking = true, fast = false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const generationConfig = { responseMimeType: "application/json", maxOutputTokens: 8192, temperature };
  // Keep "thinking" short so answers come back quickly (Gemini 3 uses thinkingLevel, 2.x uses thinkingBudget).
  if (lowThinking) generationConfig.thinkingConfig = /gemini-3/.test(model) ? { thinkingLevel: fast ? "minimal" : "low" } : { thinkingBudget: fast ? 0 : 512 };
  if (fast) generationConfig.maxOutputTokens = 1024;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig
      }),
      signal: ctrl.signal
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && r.status === 400 && lowThinking && /think/i.test(j?.error?.message || "")) {
      clearTimeout(timer);
      return callGemini(model, prompt, key, temperature, timeoutMs, false, fast); // model doesn't support the setting
    }
    if (!r.ok) return { ok: false, status: r.status, error: j?.error?.message };
    const cand = (j.candidates || [])[0];
    const text = (cand?.content?.parts || []).filter(p => typeof p.text === "string" && !p.thought).map(p => p.text).join("");
    if (!text) return { ok: false, status: 502, error: cand?.finishReason === "SAFETY" ? "The AI declined to answer that. Try rewording." : "The AI sent an empty answer. Try again." };
    return { ok: true, text };
  } catch (e) {
    if (e?.name === "AbortError") return { ok: false, status: 504, error: "The AI took too long to answer. Try again." };
    return { ok: false, status: 503, error: "Could not reach the AI. Try again." };
  } finally {
    clearTimeout(timer);
  }
}

function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }
