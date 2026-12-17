// Vercel Serverless Function: /api/download
//
// Forwards the request to your own cobalt instance (https://github.com/imputnet/cobalt).
// Set these in Vercel → Project → Settings → Environment Variables:
//
//   DOWNLOADER_API_URL   your cobalt API address, e.g. https://api-production-xxxx.up.railway.app
//   DOWNLOADER_API_KEY   (optional) the API key, if your instance has API_AUTH_REQUIRED=1
//
// Success → 200 { title, author, thumbnail, platform, links: [{ label, url, filename }] }
// Failure → 4xx/5xx { error, kind, code?, title?, author?, thumbnail? }
//
// Each request makes ONE attempt. If YouTube blocks the server (bot check / sign-in),
// that is reported as kind "host_blocked" and never retried or worked around.

const VIDEO_QUALITIES = new Set(["max", "2160", "1440", "1080", "720", "480", "360", "240", "144"]);
const AUDIO_BITRATES = new Set(["320", "256", "128", "96", "64"]);
const COBALT_TIMEOUT_MS = 25000;
const OEMBED_TIMEOUT_MS = 5000;

// ---------- URL parsing ----------

const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"]);
const IG_HOSTS = /(^|\.)instagram\.com$/i;
const YT_ID = /^[\w-]{11}$/;

/** Returns the 11-character YouTube video id, or null if the URL isn't a supported YouTube video link. */
export function youtubeId(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || !YT_HOSTS.has(host)) return null;

  const parts = u.pathname.split("/").filter(Boolean);
  let id = null;
  if (host.endsWith("youtu.be")) id = parts[0];                                         // youtu.be/ID
  else if (parts[0] === "watch") id = u.searchParams.get("v");                          // youtube.com/watch?v=ID
  else if (["shorts", "embed", "live", "v"].includes(parts[0])) id = parts[1];          // /shorts/ID, /embed/ID, /live/ID
  return id && YT_ID.test(id) ? id : null;
}

export function detectPlatform(raw) {
  if (youtubeId(raw)) return "youtube";
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (/^https?:$/.test(u.protocol) && IG_HOSTS.test(u.hostname) && /^\/(reel|reels|p|tv)\/[\w-]+/i.test(u.pathname)) return "instagram";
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

/** Title / channel / thumbnail from YouTube's public oEmbed endpoint. Never throws. */
async function youtubeMeta(id) {
  const fallback = { title: "", author: "", thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, status: 0 };
  try {
    const r = await fetchWithTimeout(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`,
      { headers: { Accept: "application/json" } },
      OEMBED_TIMEOUT_MS,
    );
    if (!r.ok) return { ...fallback, status: r.status };
    const d = await r.json();
    return { title: d.title || "", author: d.author_name || "", thumbnail: d.thumbnail_url || fallback.thumbnail, status: 200 };
  } catch {
    return fallback;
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

  if (!platform) {
    return fail(res, 400, "invalid_url",
      "That link isn't supported. Use a YouTube link (youtube.com/watch?v=…, youtu.be/…, /shorts/…, /embed/…) or an Instagram reel/post link.");
  }

  const endpoint = process.env.DOWNLOADER_API_URL;
  if (!endpoint) {
    return fail(res, 501, "not_configured",
      "Set DOWNLOADER_API_URL (and DOWNLOADER_API_KEY if needed) in your Vercel environment variables, then redeploy.");
  }

  // Normalise YouTube links (drops tracking params like ?si=, turns /shorts/ into /watch?v=)
  const ytId = platform === "youtube" ? youtubeId(url) : null;
  const sourceUrl = ytId ? `https://www.youtube.com/watch?v=${ytId}` : String(url).trim();

  const isAudio = type === "audio" || quality === "audio";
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
    if (ytId) {
      body.youtubeVideoCodec = "h264";      // plays everywhere
      body.youtubeVideoContainer = "mp4";
    }
  }

  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (process.env.DOWNLOADER_API_KEY) headers.Authorization = `Api-Key ${process.env.DOWNLOADER_API_KEY}`;

  // Metadata (YouTube only) runs alongside the cobalt request.
  const metaPromise = ytId ? youtubeMeta(ytId) : Promise.resolve(null);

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

  const meta = (await metaPromise) || {};
  const metaFields = ytId ? { title: meta.title, author: meta.author, thumbnail: meta.thumbnail } : {};

  return sendCobalt(res, data, { isAudio, platform, meta: metaFields, oembedStatus: meta.status });
}

function sendCobalt(res, d, { isAudio, platform, meta, oembedStatus }) {
  const ext = isAudio ? "MP3" : "MP4";

  switch (d.status) {
    case "tunnel":
    case "redirect":
      return res.status(200).json({
        platform,
        title: meta.title || (d.filename || "Your file is ready").replace(/\.\w{2,4}$/, ""),
        author: meta.author || "",
        thumbnail: meta.thumbnail || "",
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
        title: meta.title || "Multiple files found",
        author: meta.author || "",
        thumbnail: meta.thumbnail || d.picker?.[0]?.thumb || "",
        links,
      });
    }

    case "local-processing":
      return fail(res, 422, "unsupported_format",
        "This file needs in-browser processing, which this site doesn't support. Try a different quality or MP3.", meta);

    case "error": {
      const code = String(d.error?.code || "");
      const e = classifyError(code, platform, oembedStatus, d.error?.context);
      return fail(res, e.status, e.kind, e.message, { code, ...meta });
    }

    default:
      return fail(res, 502, "bad_response", "Unexpected response from the download server.", meta);
  }
}

/** Maps cobalt error codes (error.api.*) to an HTTP status, a kind and a clear message. */
export function classifyError(code, platform, oembedStatus = 0, context = {}) {
  const c = String(code).replace(/^error\.api\./, "");
  const yt = platform === "youtube";
  const is = (...keys) => keys.some((k) => c === k || c.startsWith(k + "."));

  // YouTube refused this server: bot verification / sign-in / session tokens.
  if (is("youtube.login", "youtube.no_session_tokens", "youtube.token_expired")) {
    return {
      status: 403, kind: "host_blocked",
      message: "YouTube asked the download server to sign in to confirm it isn't a bot. YouTube does this to cloud-hosted servers, so this video can't be downloaded from this host. Your link is fine.",
    };
  }
  if (is("youtube.disabled_main_instance")) {
    return { status: 403, kind: "host_blocked", message: "YouTube downloads are disabled on this download server." };
  }
  if (is("youtube.decipher", "youtube.api_error")) {
    return { status: 502, kind: "service_changed", message: "YouTube changed how its pages work and the download server can't read this video yet. Update your cobalt server to the latest version." };
  }
  if (is("youtube.drm")) return { status: 422, kind: "protected", message: "This video is DRM-protected and can't be downloaded." };
  if (is("youtube.no_matching_format", "youtube.no_hls_streams")) {
    return { status: 422, kind: "unsupported_format", message: "This video isn't available in the chosen quality or format. Try another quality or MP3." };
  }
  if (is("service.audio_not_supported")) return { status: 422, kind: "unsupported_format", message: "Audio-only download isn't supported for this link." };

  // Content problems
  if (is("content.video.private", "content.post.private")) {
    return { status: 404, kind: "private", message: yt ? "This video is private." : "This post is from a private account." };
  }
  if (is("content.video.age", "content.post.age")) return { status: 403, kind: "age_restricted", message: "This content is age-restricted and can't be downloaded without signing in." };
  if (is("content.video.region", "content.region")) return { status: 451, kind: "region_locked", message: "This content isn't available in the download server's region." };
  if (is("content.video.live")) return { status: 422, kind: "live", message: "This is a live stream. Try again after it has ended." };
  if (is("content.paid")) return { status: 402, kind: "paid", message: "This content requires a purchase or membership." };
  if (is("content.too_long")) return { status: 413, kind: "too_long", message: "This video is longer than the download server allows." };
  if (is("content.video.unavailable", "content.post.unavailable", "fetch.empty")) {
    const hint = yt && oembedStatus === 404 ? " YouTube reports it doesn't exist or was removed." : "";
    return { status: 404, kind: "unavailable", message: `This ${yt ? "video" : "post"} is unavailable.${hint}` };
  }

  // Link problems
  if (is("link.invalid", "link.unsupported", "service.unsupported", "fetch.short_link")) {
    return { status: 400, kind: "invalid_url", message: "The download server doesn't recognise this link format." };
  }
  if (is("service.disabled")) return { status: 403, kind: "service_disabled", message: `${yt ? "YouTube" : "Instagram"} is disabled on your download server.` };

  // Limits and server problems
  if (is("rate_exceeded", "fetch.rate", "capacity")) {
    const wait = context?.limit ? ` Wait ${context.limit} seconds and try again.` : " Wait a minute and try again.";
    return { status: 429, kind: "rate_limited", message: "Too many requests right now." + wait };
  }
  if (is("auth")) return { status: 401, kind: "auth", message: "The download server rejected the API key. Check DOWNLOADER_API_KEY in Vercel." };
  if (is("timed_out")) return { status: 504, kind: "timeout", message: "The download server timed out. Try again." };
  if (is("fetch.fail", "fetch.critical", "unreachable")) {
    return { status: 502, kind: "fetch_failed", message: `The download server couldn't get this ${yt ? "video" : "post"} from ${yt ? "YouTube" : "Instagram"}. Try again later.` };
  }
  if (is("invalid_body")) return { status: 400, kind: "bad_request", message: "The download server rejected the request. Update your cobalt server to the latest version." };

  return { status: 502, kind: "unknown", message: `Downloader error: ${code || "unknown"}` };
}
