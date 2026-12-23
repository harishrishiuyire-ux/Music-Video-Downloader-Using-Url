// Backend tests for api/download.js. Run with: npm test
// cobalt is mocked, so no network access is needed.
import test from "node:test";
import assert from "node:assert/strict";
import handler, { detectPlatform, classifyError, resolveInstagramShare } from "../api/download.js";

const REEL = "https://www.instagram.com/reel/C1abcDEF/";
let cobaltCalls = [];

let shareRedirect = null; // function(url) → Response, for instagram.com/share/… lookups

function mockFetch(cobalt) {
  cobaltCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (/instagram\.com\/share\//.test(String(url))) {
      if (!shareRedirect) throw new TypeError("no network in tests");
      return shareRedirect(String(url));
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
test("detectPlatform accepts Instagram reels, posts and IGTV", () => {
  for (const u of [REEL, "https://instagram.com/reels/C1abcDEF", "https://www.instagram.com/p/C1abcDEF/?igsh=x",
    "https://www.instagram.com/tv/C1abcDEF/", "  https://www.instagram.com/reel/C1abcDEF/  ",
    "https://www.instagram.com/share/JHiK37lIO", "https://www.instagram.com/share/reel/BAbc123xyz",
    "https://www.instagram.com/share/p/BAbc123xyz/", "https://m.instagram.com/reel/C1abcDEF/",
    "https://www.instagram.com/some.user_1/reel/C1abcDEF/"]) {
    assert.equal(detectPlatform(u), "instagram", u);
  }
});

test("detectPlatform rejects other links", () => {
  for (const u of ["", "not a url", "https://www.instagram.com/someuser/", "https://evil-instagram.com/reel/abc",
    "https://instagram.com.evil.com/reel/abc", "ftp://instagram.com/reel/abc", "https://vimeo.com/123"]) {
    assert.equal(detectPlatform(u), null, u);
  }
});

test("YouTube link → 400 unsupported_site, cobalt not called", async () => {
  mockFetch({ status: "tunnel", url: "x" });
  for (const u of ["https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]) {
    const r = await call({ url: u });
    assert.equal(r.code, 400);
    assert.equal(r.body.kind, "unsupported_site");
  }
  assert.equal(cobaltCalls.length, 0);
});

test("invalid URL → 400 invalid_url, cobalt not called", async () => {
  mockFetch({ status: "tunnel", url: "x" });
  const r = await call({ url: "https://www.instagram.com/someuser/" });
  assert.equal(r.code, 400);
  assert.equal(r.body.kind, "invalid_url");
  assert.equal(cobaltCalls.length, 0);
});

test("missing DOWNLOADER_API_URL → 501", async () => {
  const saved = process.env.DOWNLOADER_API_URL;
  delete process.env.DOWNLOADER_API_URL;
  const r = await call({ url: REEL });
  process.env.DOWNLOADER_API_URL = saved;
  assert.equal(r.code, 501);
  assert.equal(r.body.kind, "not_configured");
});

// ---------- success ----------
test("Instagram video: URL passed through, MP4 link returned", async () => {
  mockFetch({ status: "tunnel", url: "https://cobalt.example.test/tunnel?ig", filename: "reel.mp4" });
  const url = REEL + "?igsh=xyz";
  const r = await call({ url, type: "video", quality: "max" });
  assert.equal(r.code, 200);
  const b = cobaltCalls[0].body;
  assert.equal(b.url, url);
  assert.equal(b.downloadMode, "auto");
  assert.equal(b.videoQuality, "max");
  assert.equal(b.alwaysProxy, true);
  assert.equal(b.youtubeVideoCodec, undefined);
  assert.equal(r.body.title, "reel");
  assert.equal(r.body.links[0].label, "Download MP4");
  assert.equal(r.body.links[0].filename, "reel.mp4");
});

test("Instagram audio: MP3 with chosen bitrate", async () => {
  mockFetch({ status: "tunnel", url: "u", filename: "reel.mp3" });
  const r = await call({ url: REEL, type: "audio", quality: "256" });
  const b = cobaltCalls[0].body;
  assert.equal(b.downloadMode, "audio");
  assert.equal(b.audioFormat, "mp3");
  assert.equal(b.audioBitrate, "256");
  assert.equal(r.body.links[0].label, "Download MP3");
});

test("unknown quality/bitrate fall back to defaults", async () => {
  mockFetch({ status: "tunnel", url: "u", filename: "f.mp4" });
  await call({ url: REEL, quality: "9999" });
  assert.equal(cobaltCalls[0].body.videoQuality, "max");
  await call({ url: REEL, type: "audio", quality: "999" });
  assert.equal(cobaltCalls[1].body.audioBitrate, "320");
});

test("API key is sent as Api-Key header", async () => {
  process.env.DOWNLOADER_API_KEY = "k123";
  mockFetch({ status: "tunnel", url: "u", filename: "f.mp4" });
  await call({ url: REEL });
  delete process.env.DOWNLOADER_API_KEY;
  assert.equal(cobaltCalls[0].headers.Authorization, "Api-Key k123");
});

test("carousel → picker links", async () => {
  mockFetch({ status: "picker", picker: [{ type: "photo", url: "a", thumb: "t" }, { type: "video", url: "b" }] });
  const r = await call({ url: "https://www.instagram.com/p/C1abcDEF/" });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.links.map((l) => l.label), ["Photo 1", "Video 2"]);
  assert.equal(r.body.thumbnail, "t");
});

// ---------- errors ----------
const ERROR_CASES = [
  ["error.api.content.post.private", 404, "private"],
  ["error.api.content.post.unavailable", 404, "unavailable"],
  ["error.api.fetch.empty", 404, "unavailable"],
  ["error.api.content.post.age", 403, "age_restricted"],
  ["error.api.content.region", 451, "region_locked"],
  ["error.api.content.too_long", 413, "too_long"],
  ["error.api.link.unsupported", 400, "invalid_url"],
  ["error.api.service.disabled", 403, "service_disabled"],
  ["error.api.fetch.rate", 429, "rate_limited"],
  ["error.api.rate_exceeded", 429, "rate_limited"],
  ["error.api.auth.key.invalid", 401, "auth"],
  ["error.api.fetch.fail", 502, "fetch_failed"],
  ["error.api.something.new", 502, "unknown"],
];
for (const [code, status, kind] of ERROR_CASES) {
  test(`${code} → ${status} ${kind}`, async () => {
    mockFetch({ status: "error", error: { code } });
    const r = await call({ url: REEL });
    assert.equal(r.code, status);
    assert.equal(r.body.kind, kind);
    assert.equal(cobaltCalls.length, 1);
  });
}

test("rate limit message includes wait time", () => {
  assert.match(classifyError("error.api.rate_exceeded", { limit: 30 }).message, /30 seconds/);
});

test("local-processing → 422 unsupported_format", async () => {
  mockFetch({ status: "local-processing", type: "merge", tunnel: [] });
  const r = await call({ url: REEL });
  assert.equal(r.code, 422);
});

test("network failure → 502 network", async () => {
  mockFetch(() => { throw new TypeError("fetch failed"); });
  const r = await call({ url: REEL });
  assert.equal(r.code, 502);
  assert.equal(r.body.kind, "network");
});

test("backend timeout → 504 timeout", async () => {
  mockFetch(() => { const e = new Error("aborted"); e.name = "AbortError"; throw e; });
  const r = await call({ url: REEL });
  assert.equal(r.code, 504);
});

test("non-JSON reply → 502 bad_response", async () => {
  mockFetch(() => new Response("<html>Railway</html>", { status: 404 }));
  const r = await call({ url: REEL });
  assert.equal(r.body.kind, "bad_response");
});

// ---------- share links ----------
const SHARE = "https://www.instagram.com/share/JHiK37lIO";

test("share link is resolved to the real reel before calling cobalt", async () => {
  shareRedirect = () => new Response(null, { status: 302, headers: { location: "https://www.instagram.com/reel/DRealId123/?igsh=abc" } });
  mockFetch({ status: "tunnel", url: "u", filename: "reel.mp4" });
  const r = await call({ url: SHARE });
  shareRedirect = null;
  assert.equal(r.code, 200);
  assert.equal(cobaltCalls[0].body.url, "https://www.instagram.com/reel/DRealId123/");
});

test("share link with two redirects and a /username/p/ target", async () => {
  shareRedirect = (u) => u.includes("JHiK37lIO")
    ? new Response(null, { status: 301, headers: { location: "/share/p/StepTwo" } })
    : new Response(null, { status: 301, headers: { location: "https://www.instagram.com/some.user/p/DPost456/" } });
  mockFetch({ status: "tunnel", url: "u", filename: "post.mp4" });
  await call({ url: SHARE });
  shareRedirect = null;
  assert.equal(cobaltCalls[0].body.url, "https://www.instagram.com/p/DPost456/");
});

test("share link that can't be resolved is passed to cobalt unchanged", async () => {
  shareRedirect = null; // network error
  mockFetch({ status: "tunnel", url: "u", filename: "reel.mp4" });
  const r = await call({ url: SHARE });
  assert.equal(r.code, 200);
  assert.equal(cobaltCalls[0].body.url, SHARE);
});

test("share redirect to a login page or another site is ignored", async () => {
  shareRedirect = () => new Response(null, { status: 302, headers: { location: "https://www.instagram.com/accounts/login/" } });
  assert.equal(await resolveInstagramShare(SHARE), null);
  shareRedirect = () => new Response(null, { status: 302, headers: { location: "https://evil.example/reel/X/" } });
  assert.equal(await resolveInstagramShare(SHARE), null);
  shareRedirect = null;
});
