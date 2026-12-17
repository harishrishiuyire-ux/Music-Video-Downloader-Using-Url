// Vercel Serverless Function: /api/download
//
// Forwards the request to your own cobalt instance (https://github.com/imputnet/cobalt).
// Set these in Vercel → Project → Settings → Environment Variables:
//
//   DOWNLOADER_API_URL   your cobalt API address, e.g. https://api-production-xxxx.up.railway.app
//   DOWNLOADER_API_KEY   (optional) the API key, if your instance has API_AUTH_REQUIRED=1
//
// Returns to the browser: { title, author, thumbnail, links: [{ label, url }] }

const VIDEO_QUALITIES = new Set(["max", "2160", "1440", "1080", "720", "480", "360", "240", "144"]);
const AUDIO_BITRATES = new Set(["320", "256", "128", "96", "64"]);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { url, type = "video", quality = "max" } = req.query;

  let host;
  try { host = new URL(url).hostname; } catch { return res.status(400).json({ error: "A valid URL is required." }); }
  if (!/(^|\.)(instagram\.com|youtube\.com|youtu\.be)$/i.test(host)) {
    return res.status(400).json({ error: "Only Instagram and YouTube links are supported." });
  }

  const endpoint = process.env.DOWNLOADER_API_URL;
  if (!endpoint) {
    return res.status(501).json({
      error: "Set DOWNLOADER_API_URL (and DOWNLOADER_API_KEY if needed) in your Vercel environment variables, then redeploy.",
    });
  }

  // Build the cobalt request body
  const isAudio = type === "audio" || quality === "audio";
  const body = {
    url,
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
    if (/youtu/i.test(host)) body.youtubeVideoContainer = "mp4";
  }

  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (process.env.DOWNLOADER_API_KEY) headers.Authorization = `Api-Key ${process.env.DOWNLOADER_API_KEY}`;

  try {
    const upstream = await fetch(endpoint.replace(/\/+$/, "") + "/", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const data = await upstream.json().catch(() => ({}));
    return sendCobalt(res, data, isAudio);
  } catch {
    return res.status(502).json({ error: "Could not reach the downloader service." });
  }
}

function sendCobalt(res, d, isAudio) {
  switch (d.status) {
    case "tunnel":
    case "redirect":
      return res.status(200).json({
        title: (d.filename || "Your file is ready").replace(/\.\w{2,4}$/, ""),
        links: [{ label: isAudio ? "Download MP3" : "Download MP4", url: d.url, filename: d.filename || "" }],
      });

    case "picker": {
      const links = (d.picker || []).map((p, i) => ({
        label: `${p.type === "photo" ? "Photo" : "Video"} ${i + 1}`,
        url: p.url,
      }));
      if (d.audio) links.push({ label: "Audio", url: d.audio });
      return res.status(200).json({
        title: "Multiple files found",
        thumbnail: d.picker?.[0]?.thumb || "",
        links,
      });
    }

    case "local-processing":
      return res.status(502).json({
        error: "This video needs in-browser processing, which this site doesn't support. Try a different quality.",
      });

    case "error":
      return res.status(502).json({ error: friendlyError(d.error?.code) });

    default:
      return res.status(502).json({ error: "Unexpected response from the downloader service." });
  }
}

function friendlyError(code = "") {
  if (code.includes("youtube.login") || code.includes("youtube.token") || code.includes("youtube.decipher"))
    return "YouTube is blocking downloads from this server right now. Please try an Instagram link instead.";
  if (code.includes("auth")) return "The downloader rejected the API key. Check DOWNLOADER_API_KEY in Vercel.";
  if (code.includes("rate_exceeded")) return "Too many requests. Wait a minute and try again.";
  if (code.includes("content.too_long")) return "This video is too long for the downloader.";
  if (code.includes("content.video.private") || code.includes("content.post.private")) return "This post is private.";
  if (code.includes("unavailable") || code.includes("fetch")) return "Couldn't get this video. It may be private, removed or blocked.";
  if (code.includes("link")) return "That link isn't supported.";
  return `Downloader error: ${code || "unknown"}`;
}
