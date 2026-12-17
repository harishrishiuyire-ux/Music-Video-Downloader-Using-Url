# Music-Video-Downloader-Using-Url

**GrabWave** – a responsive web app for saving **Instagram videos**, **Instagram audio (MP3)** and **YouTube videos** from a link.
Built with **HTML, CSS (Bootstrap 5) and vanilla JavaScript**, with one serverless API route, ready to host on **Vercel**.

---

## ✨ Features

- 🎬 **Instagram Video** – save reels and posts as MP4
- 🎵 **Instagram Audio** – save the sound of a reel as MP3 (320 / 192 / 128 kbps)
- ▶️ **YouTube Video** – videos and Shorts in 1080p / 720p / 480p / 360p, or audio only
- 🔍 Link checking for each platform, and the tab switches by itself when you paste a link from the other site
- 📋 One-click **Paste** button
- 🕘 **Recent history** of your last 5 links (saved in the browser with localStorage)
- 🌌 Dark design with moving gradient blobs, frosted-glass cards, gradient buttons and a toast message
- 📱 Works on phones, tablets and desktops

---

## 🧱 Tech stack

| Layer | Tech |
|-------|------|
| Markup | HTML5 |
| Styling | **Bootstrap 5.3** (CSS framework), Bootstrap Icons, Google Font *Outfit*, custom CSS |
| Logic | Vanilla JavaScript (ES6+) |
| Backend | Vercel Serverless Function (Node.js 18+) |
| Hosting | Vercel |

### CSS types used

| Type | Where |
|------|-------|
| **External** | Bootstrap 5 CDN, Bootstrap Icons, and `css/style.css` |
| **Internal** | The `<style>` block in the `<head>` of `index.html` (colour variables, hero title, gradient text animation) |
| **Inline** | `style="..."` attributes, e.g. the hero subtitle, the card `max-width` and the feature icon gradients |

---

## 📁 Project structure

```
.
├── index.html        # Page markup + internal <style> + inline styles
├── css/
│   └── style.css     # External stylesheet
├── js/
│   └── script.js     # Tabs, checking, paste, history, API call, results
├── api/
│   └── download.js   # Vercel serverless function → downloader service
├── vercel.json       # Vercel config (clean URLs, security headers)
├── package.json
└── README.md
```

---

## 🚀 Run locally

```bash
git clone https://github.com/harishrishiuyire-ux/Music-Video-Downloader-Using-Url.git
cd Music-Video-Downloader-Using-Url

# runs the page and the /api function together
npm i -g vercel
vercel dev
```

Then open http://localhost:3000.
(Opening `index.html` on its own shows the page, but the `/api/download` route only runs under `vercel dev` or on Vercel.)

---

## ☁️ Deploy to Vercel

**Option A – Vercel website**
1. Go to [vercel.com](https://vercel.com) → **Add New → Project**.
2. Import this GitHub repo.
3. Framework preset: **Other**. Leave the build command empty.
4. Click **Deploy**.

**Option B – CLI**
```bash
vercel          # preview deployment
vercel --prod   # production deployment
```

---

## 🔌 Connect a downloader backend

Web pages can't fetch media straight from Instagram or YouTube, so the front end calls
`/api/download`, which passes the request on to your own
[cobalt](https://github.com/imputnet/cobalt) instance (for example, one deployed with Railway's cobalt template).
Use the address of cobalt's **api** service, not its web service.

In **Vercel → Project → Settings → Environment Variables**, add:

| Variable | Required | Description |
|----------|----------|-------------|
| `DOWNLOADER_API_URL` | ✅ | Your cobalt API address, e.g. `https://api-production-xxxx.up.railway.app` |
| `DOWNLOADER_API_KEY` | optional | Your cobalt API key, sent as `Authorization: Api-Key <key>` |

Then **redeploy**. Until it's set, the page shows a *"Backend not configured yet"* notice.

### How a request flows

```
Browser  →  GET /api/download?url=<link>&type=video|audio&quality=<value>
Vercel   →  POST <DOWNLOADER_API_URL>/   { url, downloadMode, videoQuality | audioFormat + audioBitrate }
cobalt   →  { status: "tunnel" | "redirect" | "picker" | "error", ... }
Browser  ←  { title, thumbnail, links: [{ label, url }] }
```

---

## 🧪 Tests

```bash
npm test
```

Runs `tests/api.test.mjs` (Node's built-in test runner, no extra packages). cobalt and YouTube are mocked, so the tests cover:
URL validation for every supported link format, MP4/MP3 requests, title/thumbnail preview, every cobalt error code,
network failures, timeouts and Instagram. They can't prove that YouTube or Instagram will serve a given video to your server.

### Supported YouTube links
`youtube.com/watch?v=ID` · `youtu.be/ID` · `youtube.com/shorts/ID` · `youtube.com/embed/ID` · `youtube.com/live/ID`
(also `m.` and `music.` hosts; tracking parameters such as `?si=` are removed).

### Hosting limitation (YouTube)
YouTube often asks servers in cloud data centres (Railway, Vercel, AWS…) to sign in to prove they aren't bots.
cobalt reports this as `error.api.youtube.login`, and the site shows **"YouTube blocked the download server"**.
The app makes one attempt and reports it. It does not try to get around YouTube's sign-in or bot checks.

---

## ⚠️ Disclaimer

This project is for learning purposes. Only download content you **own** or have **permission** to use.
YouTube's and Instagram's terms of service limit downloading outside their own features.
This project is not affiliated with Instagram, Meta, YouTube or Google.
