// Vercel Serverless Function: /api/download
//
// The browser cannot fetch Instagram/YouTube media directly (CORS + signed URLs),
// so the page calls this function. It forwards the request to a downloader
// service you choose and have the rights to use, configured with env variables
// in Vercel → Project → Settings → Environment Variables:
//
//   DOWNLOADER_API_URL   e.g. https://your-provider.example.com/v1/fetch
//   DOWNLOADER_API_KEY   (optional) your key for that provider
//
// Expected provider response shape (adapt `normalize()` to your provider):
//   { title, author, thumbnail, links: [{ label, url }] }

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { url, platform, type = "video", quality = "best" } = req.query;

  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: "A valid URL is required." });
  }
  const allowed = /(^|\.)(instagram\.com|youtube\.com|youtu\.be)$/i;
  let host;
  try { host = new URL(url).hostname; } catch { return res.status(400).json({ error: "Invalid URL." }); }
  if (!allowed.test(host)) {
    return res.status(400).json({ error: "Only Instagram and YouTube links are supported." });
  }

  const endpoint = process.env.DOWNLOADER_API_URL;
  if (!endpoint) {
    return res.status(501).json({
      error: "Set DOWNLOADER_API_URL (and DOWNLOADER_API_KEY if needed) in your Vercel environment variables, then redeploy.",
    });
  }

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.DOWNLOADER_API_KEY && { Authorization: `Bearer ${process.env.DOWNLOADER_API_KEY}` }),
      },
      body: JSON.stringify({ url, platform, type, quality }),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return res.status(502).json({ error: data.error || data.message || "Downloader service returned an error." });
    }
    return res.status(200).json(normalize(data));
  } catch (e) {
    return res.status(502).json({ error: "Could not reach the downloader service." });
  }
}

// Map your provider's response into the shape the front end expects.
function normalize(d) {
  const links = Array.isArray(d.links)
    ? d.links
    : Array.isArray(d.formats)
      ? d.formats.map((f) => ({ label: f.label || f.quality || f.ext || "Download", url: f.url }))
      : d.url ? [{ label: "Download", url: d.url }] : [];

  return {
    title: d.title || "",
    author: d.author || d.uploader || "",
    thumbnail: d.thumbnail || d.thumb || "",
    links: links.filter((l) => l && l.url),
  };
}
