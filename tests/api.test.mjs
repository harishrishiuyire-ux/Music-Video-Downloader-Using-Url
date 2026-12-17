// Backend tests for api/download.js. Run with: npm test
// cobalt and YouTube oEmbed are mocked, so no network access is needed.
import test from "node:test";
import assert from "node:assert/strict";
import handler, { youtubeId, detectPlatform, classifyError } from "../api/download.js";

const ID = "dQw4w9WgXcQ";
let cobaltCalls = [];

function mockFetch({ cobalt, oembed = { status: 200, body: { title: "Test title", author_name: "Test channel", thumbnail_url: "https://i.ytimg.com/vi/x/hq.jpg" } } }) {
  cobaltCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes("youtube.com/oembed")) {
      return new Response(JSON.stringify(oembed.body || {}), { status: oembed.status });
    }
    cobaltCalls.push({ url, body: JSON.parse(opts.body), headers: opts.headers });
    if (typeof cobalt === "function") return cobalt(opts);
    return new Response(JSON.stringify(cobalt), { status: cobalt.status === "error" ? 400 : 200 });
  };
}

async function call(query) {
  const res = { code: 0, body: null, headers: {},
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; } };
  await handler({ method: "GET", query }, res);
  return res;
}

process.env.DOWNLOADER_API_URL = "https://cobalt.example.test/";

// ---------- URL validation ----------
test("youtubeId accepts every supported format", () => {
  for (const u of [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42s`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}&list=RD`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=aXgM38MryvHaCkWK`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://youtube.com/shorts/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `  https://youtu.be/${ID}  `,
  ]) assert.equal(youtubeId(u), ID, u);
});

test("youtubeId rejects invalid links", () => {
  for (const u of [
    "", "not a url", "youtube.com/watch?v=" + ID, `ftp://youtu.be/${ID}`,
    "https://www.youtube.com/watch?v=short", "https://www.youtube.com/watch",
    "https://www.youtube.com/@channel", "https://www.youtube.com/playlist?list=PL123",
    `https://evil-youtube.com/watch?v=${ID}`, `https://youtube.com.evil.com/watch?v=${ID}`,
    `https://youtu.be/${ID}extra`,
  ]) assert.equal(youtubeId(u), null, u);
});

test("detectPlatform", () => {
  assert.equal(detectPlatform(`https://youtu.be/${ID}`), "youtube");
  assert.equal(detectPlatform("https://www.instagram.com/reel/C1abcDEF/"), "instagram");
  assert.equal(detectPlatform("https://www.instagram.com/p/C1abcDEF/"), "instagram");
  assert.equal(detectPlatform("https://www.instagram.com/someuser/"), null);
  assert.equal(detectPlatform("https://vimeo.com/123"), null);
});

test("invalid URL → 400 invalid_url, cobalt not called", async () => {
  mockFetch({ cobalt: { status: "tunnel", url: "x" } });
  const r = await call({ url: "https://www.youtube.com/@channel" });
  assert.equal(r.code, 400);
  assert.equal(r.body.kind, "invalid_url");
  assert.equal(cobaltCalls.length, 0);
});

test("missing DOWNLOADER_API_URL → 501", async () => {
  const saved = process.env.DOWNLOADER_API_URL;
  delete process.env.DOWNLOADER_API_URL;
  const r = await call({ url: `https://youtu.be/${ID}` });
  process.env.DOWNLOADER_API_URL = saved;
  assert.equal(r.code, 501);
  assert.equal(r.body.kind, "not_configured");
});

// ---------- YouTube success ----------
test("YouTube MP4: normalised URL, h264/mp4 request, title + thumbnail returned", async () => {
  mockFetch({ cobalt: { status: "tunnel", url: "https://cobalt.example.test/tunnel?id=1", filename: "Test title (1080p).mp4" } });
  const r = await call({ url: `https://youtu.be/${ID}?si=tracking`, type: "video", quality: "1080" });
  assert.equal(r.code, 200);
  assert.equal(cobaltCalls.length, 1);
  const b = cobaltCalls[0].body;
  assert.equal(b.url, `https://www.youtube.com/watch?v=${ID}`);
  assert.equal(b.downloadMode, "auto");
  assert.equal(b.videoQuality, "1080");
  assert.equal(b.youtubeVideoCodec, "h264");
  assert.equal(b.youtubeVideoContainer, "mp4");
  assert.equal(b.alwaysProxy, true);
  assert.equal(r.body.title, "Test title");
  assert.equal(r.body.author, "Test channel");
  assert.match(r.body.thumbnail, /^https:\/\/i\.ytimg\.com\//);
  assert.equal(r.body.links[0].label, "Download MP4");
  assert.equal(r.body.links[0].filename, "Test title (1080p).mp4");
});

test("YouTube Shorts MP3: audio request with bitrate", async () => {
  mockFetch({ cobalt: { status: "tunnel", url: "https://cobalt.example.test/tunnel?id=2", filename: "Test title.mp3" } });
  const r = await call({ url: `https://www.youtube.com/shorts/${ID}`, type: "video", quality: "audio" });
  assert.equal(r.code, 200);
  const b = cobaltCalls[0].body;
  assert.equal(b.downloadMode, "audio");
  assert.equal(b.audioFormat, "mp3");
  assert.equal(b.audioBitrate, "320");
  assert.equal(b.videoQuality, undefined);
  assert.equal(r.body.links[0].label, "Download MP3");
});

test("unknown quality falls back to max", async () => {
  mockFetch({ cobalt: { status: "tunnel", url: "u", filename: "f.mp4" } });
  await call({ url: `https://youtu.be/${ID}`, quality: "9999" });
  assert.equal(cobaltCalls[0].body.videoQuality, "max");
});

test("oEmbed failure still succeeds with fallback thumbnail", async () => {
  mockFetch({ cobalt: { status: "tunnel", url: "u", filename: "Name.mp4" }, oembed: { status: 401, body: {} } });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.equal(r.code, 200);
  assert.equal(r.body.title, "Name");
  assert.equal(r.body.thumbnail, `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
});

test("API key is sent as Api-Key header", async () => {
  process.env.DOWNLOADER_API_KEY = "k123";
  mockFetch({ cobalt: { status: "tunnel", url: "u", filename: "f.mp4" } });
  await call({ url: `https://youtu.be/${ID}` });
  delete process.env.DOWNLOADER_API_KEY;
  assert.equal(cobaltCalls[0].headers.Authorization, "Api-Key k123");
});

// ---------- YouTube errors ----------
test("youtube.login → 403 host_blocked, exactly one attempt, keeps preview", async () => {
  mockFetch({ cobalt: { status: "error", error: { code: "error.api.youtube.login" } } });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.equal(r.code, 403);
  assert.equal(r.body.kind, "host_blocked");
  assert.equal(r.body.code, "error.api.youtube.login");
  assert.equal(r.body.title, "Test title");
  assert.equal(cobaltCalls.length, 1, "must not retry");
});

const ERROR_CASES = [
  ["error.api.youtube.no_session_tokens", 403, "host_blocked"],
  ["error.api.youtube.token_expired", 403, "host_blocked"],
  ["error.api.content.video.private", 404, "private"],
  ["error.api.content.video.unavailable", 404, "unavailable"],
  ["error.api.content.video.age", 403, "age_restricted"],
  ["error.api.content.video.region", 451, "region_locked"],
  ["error.api.content.video.live", 422, "live"],
  ["error.api.content.paid", 402, "paid"],
  ["error.api.youtube.drm", 422, "protected"],
  ["error.api.content.too_long", 413, "too_long"],
  ["error.api.youtube.no_matching_format", 422, "unsupported_format"],
  ["error.api.youtube.decipher", 502, "service_changed"],
  ["error.api.link.unsupported", 400, "invalid_url"],
  ["error.api.fetch.rate", 429, "rate_limited"],
  ["error.api.rate_exceeded", 429, "rate_limited"],
  ["error.api.auth.key.invalid", 401, "auth"],
  ["error.api.fetch.fail", 502, "fetch_failed"],
  ["error.api.service.disabled", 403, "service_disabled"],
  ["error.api.something.new", 502, "unknown"],
];
for (const [code, status, kind] of ERROR_CASES) {
  test(`${code} → ${status} ${kind}`, async () => {
    mockFetch({ cobalt: { status: "error", error: { code } } });
    const r = await call({ url: `https://youtu.be/${ID}` });
    assert.equal(r.code, status);
    assert.equal(r.body.kind, kind);
    assert.ok(r.body.error.length > 10);
  });
}

test("rate limit message includes wait time from context", () => {
  const e = classifyError("error.api.rate_exceeded", "youtube", 0, { limit: 30 });
  assert.match(e.message, /30 seconds/);
});

test("unavailable + oEmbed 404 adds removed hint", async () => {
  mockFetch({ cobalt: { status: "error", error: { code: "error.api.content.video.unavailable" } }, oembed: { status: 404, body: {} } });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.match(r.body.error, /removed/);
});

test("local-processing → 422 unsupported_format", async () => {
  mockFetch({ cobalt: { status: "local-processing", type: "merge", tunnel: [] } });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.equal(r.code, 422);
  assert.equal(r.body.kind, "unsupported_format");
});

// ---------- network failures ----------
test("network failure → 502 network", async () => {
  mockFetch({ cobalt: () => { throw new TypeError("fetch failed"); } });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.equal(r.code, 502);
  assert.equal(r.body.kind, "network");
});

test("backend timeout → 504 timeout", async () => {
  mockFetch({ cobalt: () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; } });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.equal(r.code, 504);
  assert.equal(r.body.kind, "timeout");
});

test("non-JSON reply → 502 bad_response", async () => {
  mockFetch({ cobalt: () => new Response("<html>Railway</html>", { status: 404 }) });
  const r = await call({ url: `https://youtu.be/${ID}` });
  assert.equal(r.code, 502);
  assert.equal(r.body.kind, "bad_response");
});

// ---------- Instagram unchanged ----------
test("Instagram video: URL passed through as-is, no YouTube options, no oEmbed", async () => {
  let oembedHit = false;
  mockFetch({ cobalt: { status: "tunnel", url: "https://cobalt.example.test/tunnel?ig", filename: "reel.mp4" } });
  const orig = globalThis.fetch;
  globalThis.fetch = (u, o) => { if (String(u).includes("oembed")) oembedHit = true; return orig(u, o); };
  const url = "https://www.instagram.com/reel/C1abcDEF/?igsh=xyz";
  const r = await call({ url, type: "video", quality: "max" });
  assert.equal(r.code, 200);
  assert.equal(cobaltCalls[0].body.url, url);
  assert.equal(cobaltCalls[0].body.youtubeVideoCodec, undefined);
  assert.equal(oembedHit, false);
  assert.equal(r.body.title, "reel");
});

test("Instagram audio + private post", async () => {
  mockFetch({ cobalt: { status: "tunnel", url: "u", filename: "reel.mp3" } });
  let r = await call({ url: "https://www.instagram.com/reel/C1abcDEF/", type: "audio", quality: "256" });
  assert.equal(cobaltCalls[0].body.audioBitrate, "256");
  assert.equal(r.body.links[0].label, "Download MP3");
  mockFetch({ cobalt: { status: "error", error: { code: "error.api.content.post.private" } } });
  r = await call({ url: "https://www.instagram.com/p/C1abcDEF/" });
  assert.equal(r.code, 404);
  assert.equal(r.body.kind, "private");
  assert.match(r.body.error, /private account/);
});

test("Instagram carousel → picker links", async () => {
  mockFetch({ cobalt: { status: "picker", picker: [{ type: "photo", url: "a", thumb: "t" }, { type: "video", url: "b" }] } });
  const r = await call({ url: "https://www.instagram.com/p/C1abcDEF/" });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.links.map((l) => l.label), ["Photo 1", "Video 2"]);
});
