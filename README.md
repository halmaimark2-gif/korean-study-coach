# Korean study coach: setup guide

A website where anyone signs in with **their own Google account**. They pick their Korean notes (Google Docs or Sheets) from their Drive, and the app turns them into 5, 15, 30 or 60-minute study sessions: spaced-repetition review, reading, writing with corrections, speaking, and a wrap-up with resources and a note for the teacher.

- Each person only gives the app access to the files they pick (Google's `drive.file` permission). The app can't see the rest of their Drive.
- Each person's progress is saved in a hidden app folder in **their own** Google Drive (`drive.appdata`), so it follows them between computers.
- The AI tutor is **Google Gemini on its free tier**, reached through a small server function that keeps your Gemini key secret.

**Cost: $0.** GitHub, Vercel's free plan, Google Cloud (for sign-in and Drive) and Gemini's free tier don't need a credit card.

> **Two things to know about Gemini's free tier**
> - **Daily limits.** Google caps free requests per minute and per day (see yours at aistudio.google.com → your project → rate limits). That's plenty for one or a few people. If the limit is hit, the app says so and the AI parts work again after the daily reset. Flashcard review never uses the AI.
> - **Your text may be used by Google.** On the free tier, Google may use what's sent (your notes and writing) to improve its products. Don't put anything private in your notes files.

---

## Step 1: Put the files on GitHub

1. Unzip `Korean-study-coach.zip`.
2. Go to **github.com**, then sign in or sign up.
3. Click **New repository**, name it `korean-study-coach`, and click **Create repository**.
4. Click **uploading an existing file**, then drag in **everything inside** the `korean-study-web` folder, including the `api` folder. Click **Commit changes**.

## Step 2: Put the app online (Vercel)

1. Go to **vercel.com** and sign up with your GitHub account.
2. Click **Add New → Project**, pick `korean-study-coach`, and click **Deploy**.
3. Copy your web address (like `https://korean-study-coach.vercel.app`).

It will say "This app isn't set up yet" for now. That's expected.

## Step 3: Create a Google Cloud project

1. Go to **console.cloud.google.com** and sign in.
2. Top bar → project picker → **New project** → name it `Korean study coach` → **Create**. Make sure it's selected.
3. Go to **APIs & Services → Library**, then search for and **Enable** both **Google Drive API** and **Google Picker API**.

## Step 4: Set up "Sign in with Google"

1. Go to **APIs & Services → OAuth consent screen** (it may be called **Google Auth Platform**) → **Get started**. Fill in the app name and your email, and choose **External**.
2. **Data access** → **Add or remove scopes**, then tick `drive.file`, `drive.appdata`, `openid`, `userinfo.email` and `userinfo.profile` → **Update** → **Save**.
3. **Audience** → **Test users** → add every Gmail address that will use the app (up to 100).

> While the app is in "Testing", people see a "Google hasn't verified this app" screen and click **Continue**. That's normal.

## Step 5: Make your 3 Google codes

1. **Clients → Create client → Web application.** Under **Authorized JavaScript origins**, paste your Vercel address (no slash at the end) → **Create** → copy the **Client ID**.
2. **Credentials → Create credentials → API key** → copy it. *(Optional but safer: edit the key, restrict it to **Google Picker API**, and to websites `https://YOUR-APP.vercel.app/*`.)*
3. From the **Dashboard**, copy the **Project number**.

## Step 6: Get your free Gemini key

1. Go to **aistudio.google.com** and sign in with the same Google account.
2. Click **Get API key** → **Create API key** → choose your **Korean study coach** project → copy the key.
3. Don't add billing. Without billing, it stays on the free tier and can never charge you.

**Keep this key secret.** It only goes into Vercel, never into `config.js`.

## Step 7: Paste the codes in

**On GitHub:** open `config.js` → click the pencil (edit) → replace the three `PASTE_` values → **Commit changes**.

```js
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abc123.apps.googleusercontent.com",  // Step 5.1
  GOOGLE_API_KEY: "AIza...",                                          // Step 5.2 (the Picker key)
  GOOGLE_APP_ID: "1234567890"                                         // Step 5.3
};
```

**On Vercel:** your project → **Settings → Environment Variables**, then add:

| Name | Value |
|---|---|
| `GEMINI_API_KEY` | your Gemini key from Step 6 |
| `GOOGLE_CLIENT_ID` | the same Client ID as in `config.js` |
| `ALLOWED_EMAILS` | *(recommended)* the Gmail addresses allowed to use the AI, separated by commas, e.g. `you@gmail.com,other@gmail.com`. This stops strangers using up your free daily limit. |
| `GEMINI_MODEL` | *(optional)* defaults to `gemini-3.6-flash` |
| `GEMINI_FALLBACK_MODEL` | *(optional)* used when the main model is at its limit; defaults to `gemini-3.5-flash-lite` |

## Step 8: Redeploy and sign in

1. In Vercel, go to **Deployments** → **⋯** on the newest one → **Redeploy**.
2. Open your web address → **Sign in with Google** → pick your account → **Continue** on the "not verified" screen.
3. Go to **Sources → Choose files from Google Drive** → **Sync now**, then start studying.

---

## Using it

- **Study:** pick 5 / 15 / 30 / 60 minutes. Each part has a timer, and you move on with **Next part**.
- **Settings:** your level, the time split between parts, voice speed, and standing instructions for the AI tutor (e.g. "use 해요체, include clinic vocab").
- **Switch Google account:** **Sign out**, then sign in and choose the other account. Each account has its own notes and progress.
- **Install on your PC:** in Chrome or Edge, use the install icon in the address bar (or menu → **Install app**).

### Good to know

- **Voice** uses your computer's Korean voice. On Windows, go to **Settings → Time & language → Language & region → Add a language → Korean** (include speech). **Microsoft Edge** has very natural Korean voices built in.
- **Speaking check** (🎙) works in **Chrome and Edge**. In other browsers, use *Nailed it / Struggled*.
- **Sheets:** only the first tab is read.
- **Sign-in lasts about an hour.** After that, Google's window may pop up briefly to refresh it, so allow pop-ups for your site.
- **Two devices at once:** progress saves to Drive a second or two after each change. If you study on two computers at the same time, the last save wins.
- **Model names:** Google renames Gemini models from time to time. If the AI suddenly stops with a "model not found" error, check the current model list on aistudio.google.com and set `GEMINI_MODEL` in Vercel.

## Testing on your own computer (optional)

```bash
npm i -g vercel
cp .env.example .env.local   # then fill in the values
vercel dev                   # opens http://localhost:3000
```

(Add `http://localhost:3000` to your OAuth client's JavaScript origins.)

## Changing things later

- Look and wording: `index.html`.
- What the AI is asked: search `index.html` for `ask(`. Each session part has its own prompt.
- Which AI and model: `api/ai.js`.
