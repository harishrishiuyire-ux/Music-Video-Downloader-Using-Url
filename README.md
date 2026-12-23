# Music-Video-Downloader-Using-Url

**GrabWave** – a responsive web app for saving **Instagram videos (MP4)** and **Instagram audio (MP3)** from a link, plus **Listen Together** rooms where one person plays songs and everyone hears them at the same time.

🔗 **Live site:** https://music-video-downloader-using-url.vercel.app
👤 **Created by Harish** ([@harishrishiuyire-ux](https://github.com/harishrishiuyire-ux))

Built with **HTML, CSS (Bootstrap 5) and vanilla JavaScript**, with one serverless API route, ready to host on **Vercel**.

---

## ✨ Features

- 🎬 **Instagram Video** – save reels and posts as MP4
- 🎵 **Instagram Audio** – save the sound of a reel as MP3 (320 / 256 / 128 kbps)
- 🖼️ **Carousels** – posts with several photos or videos list every file
- ⬇️ **Direct download** – files save straight to your Downloads folder, with a progress bar and file size
- 🔗 Works with every Instagram link type: `/reel/`, `/p/`, `/tv/`, `/username/reel/` and app **share links** (`/share/…`)
- 🔍 Link checking, with a clear message if a non-Instagram link is pasted
- 📋 **Paste to download** – paste a link (Ctrl+V, right-click → Paste, long-press on a phone, the Paste button, or drag & drop) and the download starts by itself
- 🔗 Open `/?url=<instagram link>` (add `&type=audio` for MP3) to start a download straight from a link
- 🕘 **Recent history** of your last 6 links (saved in the browser with localStorage)
- 👋 **Opening banner** with the creator's photo and *“Created by Harish”*, which fades into the site (or click **Enter site**)
- 🧑‍💻 **Meet the creator** section with photo, tech stack and GitHub link
- 🌌 Dark design with moving gradient blobs, frosted-glass cards, cursor spotlight, scroll animations and toasts
- 📱 Works on phones, tablets and desktops

---

## 🎧 Listen Together (`/listen.html`)

- **Create a room** → get a 6-character code and an invite link (`/listen.html?room=CODE`).
- **The host controls the music**: search songs, play now, add to the queue, pause, skip. Songs play through YouTube's official embedded player.
- **Listeners hear the same song at the same moment.** They tap *Start listening* once (browsers need a tap before playing sound), can change their own volume, and can **suggest songs** to the host.
- Live member list, automatic re-sync if someone drifts more than 2 seconds, and a clear message if a video's owner doesn't allow embedding.
- Search uses the **YouTube Data API** through `/api/search`, so the key never reaches the browser. Pasting a YouTube link works without search.
- Live sync uses **Supabase Realtime** (broadcast + presence). No database tables are used.

**Limitation:** anyone with a room's code can join it. Rooms aren't password-protected.

---

## 🧱 Tech stack

| Layer | Tech |
|-------|------|
| Markup | HTML5 |
| Styling | **Bootstrap 5.3** (CSS framework), Bootstrap Icons, Google Font *Outfit*, custom CSS |
| Logic | Vanilla JavaScript (ES6+) |
| Backend | Vercel Serverless Functions (Node.js 22) + self-hosted [cobalt](https://github.com/imputnet/cobalt) |
| Live sync | Supabase Realtime |
| Music | YouTube IFrame Player API + YouTube Data API v3 |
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
├── index.html        # Downloader page (internal <style> + inline styles)
├── listen.html       # Listen Together page
├── favicon.svg       # Tab icon
├── css/
│   └── style.css     # External stylesheet
├── images/
│   └── harish.jpg    # Creator photo (opening banner, hero badge, creator section)
├── js/
│   ├── script.js     # Downloader: banner, tabs, link checking, download + progress, history
│   └── listen.js     # Listen Together: rooms, sync, player, queue, search
├── api/
│   ├── download.js   # Downloader API → cobalt
│   └── search.js     # Song search API → YouTube Data API
├── tests/
│   ├── api.test.mjs     # Downloader API tests
│   └── search.test.mjs  # Search API tests
├── vercel.json       # Vercel config (headers, function time limit)
├── .vercelignore     # Keeps tests/README off the live site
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

Web pages can't fetch media straight from Instagram, so the front end calls
`/api/download`, which passes the request on to your own
[cobalt](https://github.com/imputnet/cobalt) instance (for example, one deployed with Railway's cobalt template).
Use the address of cobalt's **api** service, not its web service.

In **Vercel → Project → Settings → Environment Variables**, add:

| Variable | Required | Description |
|----------|----------|-------------|
| `DOWNLOADER_API_URL` | ✅ | Your cobalt API address, e.g. `https://api-production-xxxx.up.railway.app` |
| `DOWNLOADER_API_KEY` | optional | Your cobalt API key, sent as `Authorization: Api-Key <key>` |
| `YT_API_KEY` | for song search | A YouTube Data API v3 key. Restrict it to the YouTube Data API in Google Cloud. Never commit it. |

Then **redeploy**. Until it's set, the page shows a *"Backend not configured yet"* notice.

### How a request flows

```
Browser  →  GET /api/download?url=<link>&type=video|audio&quality=<value>
Vercel   →  POST <DOWNLOADER_API_URL>/   { url, downloadMode, videoQuality | audioFormat + audioBitrate }
cobalt   →  { status: "tunnel" | "redirect" | "picker" | "error", ... }
Browser  ←  { title, thumbnail, links: [{ label, url, filename }] }
```

---

## 🧪 Tests

```bash
npm test
```

Runs `tests/api.test.mjs` with Node's built-in test runner (no extra packages). cobalt is mocked, so the tests cover
link checking, MP4/MP3 requests, carousels, every cobalt error code, network failures and timeouts.

### Why no YouTube?
YouTube asks servers in cloud data centres (Railway, Render, Vercel, AWS…) to sign in to prove they aren't bots,
so downloads from a hosted server are blocked. The site supports Instagram only and tells visitors when they paste a YouTube link.

---

## ⚠️ Disclaimer

This project was built by Harish for learning purposes. Only download content you **own** or have **permission** to use.
Instagram's terms of service limit downloading outside its own features.
This project is not affiliated with Instagram or Meta.
