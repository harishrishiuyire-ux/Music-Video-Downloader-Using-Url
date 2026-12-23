// Vercel Serverless Function: /api/search?q=<song name>
//
// Searches YouTube for songs that can be played in the embedded YouTube player.
// The YouTube Data API key stays on the server: set it in
// Vercel → Project → Settings → Environment Variables as  YT_API_KEY
//
// Success → 200 { results: [{ id, title, channel, thumbnail }] }
// Failure → 4xx/5xx { error, kind }

const TIMEOUT_MS = 8000;

function fail(res, status, kind, error) {
  return res.status(status).json({ error, kind });
}

// YouTube returns titles with HTML entities (&amp;, &#39; …)
export function decodeEntities(s = "") {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export default async function handler(req, res) {
  if (req.method !== "GET") return fail(res, 405, "method", "Method not allowed.");

  const q = String(req.query.q || "").trim();
  if (q.length < 2) return fail(res, 400, "bad_query", "Type at least 2 characters to search.");
  if (q.length > 100) return fail(res, 400, "bad_query", "That search is too long.");

  const key = process.env.YT_API_KEY;
  if (!key) {
    return fail(res, 501, "not_configured", "Song search isn't set up yet. Add YT_API_KEY in your Vercel environment variables, then redeploy.");
  }

  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoEmbeddable: "true",   // only videos that can play in the embedded player
    videoSyndicated: "true",   // only videos that can play outside youtube.com
    maxResults: "12",
    safeSearch: "moderate",
    q,
    key,
  });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let r, data;
  try {
    r = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, { signal: ctrl.signal });
    data = await r.json().catch(() => ({}));
  } catch (e) {
    return e.name === "AbortError"
      ? fail(res, 504, "timeout", "Search took too long. Try again.")
      : fail(res, 502, "network", "Couldn't reach YouTube search. Try again.");
  } finally {
    clearTimeout(timer);
  }

  if (!r.ok) {
    const reason = data?.error?.errors?.[0]?.reason || "";
    if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
      return fail(res, 429, "quota", "Today's search limit for this site has been reached. You can still paste a YouTube link.");
    }
    if (r.status === 400 || r.status === 403) {
      return fail(res, 502, "bad_key", "YouTube rejected the search key. Check YT_API_KEY in Vercel.");
    }
    return fail(res, 502, "search_failed", "YouTube search failed. Try again.");
  }

  const results = (data.items || [])
    .filter((it) => it?.id?.videoId)
    .map((it) => ({
      id: it.id.videoId,
      title: decodeEntities(it.snippet?.title),
      channel: decodeEntities(it.snippet?.channelTitle),
      thumbnail: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || "",
    }));

  // Same search → same answer for 10 minutes; saves API quota.
  res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
  return res.status(200).json({ results });
}
