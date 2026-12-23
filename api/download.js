// Vercel Serverless Function: /api/download
//
// Forwards the request to your own cobalt instance (https://github.com/imputnet/cobalt).
// Set these in Vercel → Project → Settings → Environment Variables:
//
//   DOWNLOADER_API_URL   your cobalt API address, e.g. https://api-production-xxxx.up.railway.app
//   DOWNLOADER_API_KEY   (optional) the API key, if your instance has API_AUTH_REQUIRED=1
//
// Instagram only (reels, posts, IGTV). YouTube links are rejected with a clear message.
//
// Success → 200 { title, platform, thumbnail, links: [{ label, url, filename }] }
// Failure → 4xx/5xx { error, kind, code? }

const VIDEO_QUALITIES = new Set(["max", "2160", "1440", "1080", "720", "480", "360", "240", "144"]);
const AUDIO_BITRATES = new Set(["320", "256", "128", "96", "64"]);
const COBALT_TIMEOUT_MS = 25000;

// ---------- URL parsing ----------

const IG_HOSTS = /(^|\.)instagram\.com$/i;
const YT_HOSTS = /(^|\.)(youtube\.com|youtu\.be)$/i;
// /reel/ID, /reels/ID, /p/ID, /tv/ID, and /username/reel/ID
const IG_POST_PATH = /^\/([\w.]+\/)?(reel|reels|p|tv)\/[\w-]+/i;
// share links from the Instagram app: /share/ID, /share/reel/ID, /share/p/ID
const IG_SHARE_PATH = /^\/share\/((reel|reels|p|tv)\/)?[\w-]+/i;
const SHARE_TIMEOUT_MS = 6000;

/**
 * Instagram share links (instagram.com/share/…) redirect to the real post.
 * Follow up to 3 redirects to find /reel/ID or /p/ID. Returns null if it can't.
 */
export async function resolveInstagramShare(raw) {
  let current = String(raw).trim();
  for (let hop = 0; hop < 3; hop++) {
    let r;
    try {
      r = await fetchWithTimeout(current, { method: "GET", redirect: "manual", headers: { "User-Agent": "Mozilla/5.0" } }, SHARE_TIMEOUT_MS);
    } catch {
      return null;
    }
    const loc = r.headers.get("location");
    if (!loc || r.status < 300 || r.status >= 400) return null;
    let next;
    try { next = new URL(loc, current); } catch { return null; }
    if (!IG_HOSTS.test(next.hostname)) return null;
    const m = next.pathname.match(/^\/(?:(?!share\/)[\w.]+\/)?(reel|reels|p|tv)\/([\w-]+)/i);
    if (m) return `https://www.instagram.com/${m[1].toLowerCase() === "reels" ? "reel" : m[1].toLowerCase()}/${m[2]}/`;
    current = next.href;
  }
  return null;
}

export function detectPlatform(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (IG_HOSTS.test(u.hostname) && (IG_POST_PATH.test(u.pathname) || IG_SHARE_PATH.test(u.pathname))) return "instagram";
  if (YT_HOSTS.test(u.hostname)) return "youtube";
  return null;
}

// ---------- helpers ----------

async function fetchWithTimeout(url, opts = {}, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function fail(res, status, kind, error, extra = {}) {
  return res.status(status).json({ error, kind, ...extra });
}

// ---------- handler ----------

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") return fail(res, 405, "method", "Method not allowed.");

  const { url = "", type = "video", quality = "max" } = req.query;
  const platform = detectPlatform(url);

  if (platform === "youtube") {
    return fail(res, 400, "unsupported_site", "YouTube links aren't supported. Paste an Instagram reel or post link.");
  }
  if (!platform) {
    return fail(res, 400, "invalid_url", "That link isn't supported. Paste an Instagram link: instagram.com/reel/…, /p/…, /tv/… or a /share/… link.");
  }

  const endpoint = process.env.DOWNLOADER_API_URL;
  if (!endpoint) {
    return fail(res, 501, "not_configured",
      "Set DOWNLOADER_API_URL (and DOWNLOADER_API_KEY if needed) in your Vercel environment variables, then redeploy.");
  }

  let sourceUrl = String(url).trim();
  // Turn share links into the real post link; if that fails, let cobalt try the share link itself.
  if (IG_SHARE_PATH.test(new URL(sourceUrl).pathname)) {
    sourceUrl = (await resolveInstagramShare(sourceUrl)) || sourceUrl;
  }

  const isAudio = type === "audio";
  const body = {
    url: sourceUrl,
    downloadMode: isAudio ? "audio" : "auto",
    filenameStyle: "pretty",
    // Always send the file through cobalt's tunnel. The tunnel serves it as an
    // attachment, so the browser downloads it instead of opening a new tab.
    alwaysProxy: true,
  };
  if (isAudio) {
    body.audioFormat = "mp3";
    body.audioBitrate = AUDIO_BITRATES.has(quality) ? quality : "320";
  } else {
    body.videoQuality = VIDEO_QUALITIES.has(quality) ? quality : "max";
  }

  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (process.env.DOWNLOADER_API_KEY) headers.Authorization = `Api-Key ${process.env.DOWNLOADER_API_KEY}`;

  let data;
  try {
    const upstream = await fetchWithTimeout(endpoint.replace(/\/+$/, "") + "/", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }, COBALT_TIMEOUT_MS);
    data = await upstream.json().catch(() => null);
    if (!data) {
      return fail(res, 502, "bad_response",
        `The download server replied with something unexpected (HTTP ${upstream.status}). Check that DOWNLOADER_API_URL points to the cobalt "api" service.`);
    }
  } catch (e) {
    if (e.name === "AbortError") {
      return fail(res, 504, "timeout", "The download server took too long to respond. Try again, or pick a lower quality.");
    }
    return fail(res, 502, "network", "Couldn't reach the download server. Check that your cobalt service is online.");
  }

  return sendCobalt(res, data, { isAudio, platform });
}

function sendCobalt(res, d, { isAudio, platform }) {
  const ext = isAudio ? "MP3" : "MP4";

  switch (d.status) {
    case "tunnel":
    case "redirect":
      return res.status(200).json({
        platform,
        title: (d.filename || "Your file is ready").replace(/\.\w{2,4}$/, ""),
        links: [{ label: `Download ${ext}`, url: d.url, filename: d.filename || "" }],
      });

    case "picker": {
      const links = (d.picker || []).map((p, i) => ({
        label: `${p.type === "photo" ? "Photo" : "Video"} ${i + 1}`,
        url: p.url,
      }));
      if (d.audio) links.push({ label: "Audio", url: d.audio, filename: d.audioFilename || "" });
      return res.status(200).json({
        platform,
        title: "Multiple files found",
        thumbnail: d.picker?.[0]?.thumb || "",
        links,
      });
    }

    case "local-processing":
      return fail(res, 422, "unsupported_format",
        "This file needs in-browser processing, which this site doesn't support. Try a different quality or MP3.");

    case "error": {
      const code = String(d.error?.code || "");
      const e = classifyError(code, d.error?.context);
      return fail(res, e.status, e.kind, e.message, { code });
    }

    default:
      return fail(res, 502, "bad_response", "Unexpected response from the download server.");
  }
}

/** Maps cobalt error codes (error.api.*) to an HTTP status, a kind and a clear message. */
export function classifyError(code, context = {}) {
  const c = String(code).replace(/^error\.api\./, "");
  const is = (...keys) => keys.some((k) => c === k || c.startsWith(k + "."));

  if (is("content.post.private", "content.video.private")) return { status: 404, kind: "private", message: "This post is from a private account." };
  if (is("content.post.age", "content.video.age")) return { status: 403, kind: "age_restricted", message: "This post is age-restricted and can't be downloaded without signing in." };
  if (is("content.region", "content.video.region")) return { status: 451, kind: "region_locked", message: "This post isn't available in the download server's region." };
  if (is("content.too_long")) return { status: 413, kind: "too_long", message: "This video is longer than the download server allows." };
  if (is("content.post.unavailable", "content.video.unavailable", "fetch.empty")) return { status: 404, kind: "unavailable", message: "This post is unavailable. It may have been deleted, or its visibility is limited." };
  if (is("service.audio_not_supported")) return { status: 422, kind: "unsupported_format", message: "Audio-only download isn't supported for this post." };

  if (is("link.invalid", "link.unsupported", "service.unsupported", "fetch.short_link")) return { status: 400, kind: "invalid_url", message: "The download server doesn't recognise this link format." };
  if (is("service.disabled")) return { status: 403, kind: "service_disabled", message: "Instagram is disabled on your download server." };

  if (is("rate_exceeded", "fetch.rate", "capacity")) {
    const wait = context?.limit ? ` Wait ${context.limit} seconds and try again.` : " Wait a minute and try again.";
    return { status: 429, kind: "rate_limited", message: "Too many requests right now." + wait };
  }
  if (is("auth")) return { status: 401, kind: "auth", message: "The download server rejected the API key. Check DOWNLOADER_API_KEY in Vercel." };
  if (is("timed_out")) return { status: 504, kind: "timeout", message: "The download server timed out. Try again." };
  if (is("fetch.fail", "fetch.critical", "unreachable")) return { status: 502, kind: "fetch_failed", message: "The download server couldn't get this post from Instagram. Try again later." };
  if (is("invalid_body")) return { status: 400, kind: "bad_request", message: "The download server rejected the request. Update your cobalt server to the latest version." };

  return { status: 502, kind: "unknown", message: `Downloader error: ${code || "unknown"}` };
}
