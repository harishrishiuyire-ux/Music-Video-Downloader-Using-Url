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
`/api/download`, which passes the request on to a downloader service of your choice.

In **Vercel → Project → Settings → Environment Variables**, add:

| Variable | Required | Description |
|----------|----------|-------------|
| `DOWNLOADER_API_URL` | ✅ | Your downloader service's endpoint |
| `DOWNLOADER_API_KEY` | optional | Sent as `Authorization: Bearer <key>` |

Then **redeploy**. Until it's set, the page shows a *"Backend not configured yet"* notice.

### API contract

**Request** (from the browser):
```
GET /api/download?url=<link>&platform=instagram|youtube&type=video|audio&quality=<value>
```

**Request** (to your service):
```json
POST DOWNLOADER_API_URL
{ "url": "...", "platform": "youtube", "type": "video", "quality": "720" }
```

**Response** expected by the front end:
```json
{
  "title": "Video title",
  "author": "Channel or account",
  "thumbnail": "https://...",
  "links": [{ "label": "MP4 720p", "url": "https://..." }]
}
```

If your service sends back a different shape, edit the `normalize()` function in `api/download.js`.

---

## ⚠️ Disclaimer

This project is for learning purposes. Only download content you **own** or have **permission** to use.
YouTube's and Instagram's terms of service limit downloading outside their own features.
This project is not affiliated with Instagram, Meta, YouTube or Google.
