// Tests for api/search.js. YouTube is mocked, so no network or real key is needed.
import test from "node:test";
import assert from "node:assert/strict";
import handler, { decodeEntities } from "../api/search.js";

let lastUrl = "";
function mockFetch(status, body) {
  globalThis.fetch = async (url) => { lastUrl = String(url); return new Response(JSON.stringify(body), { status }); };
}
async function call(q) {
  const res = { code: 0, body: null, headers: {},
    status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; } };
  await handler({ method: "GET", query: { q } }, res);
  return res;
}

test("no key → 501 not_configured", async () => {
  delete process.env.YT_API_KEY;
  const r = await call("lofi");
  assert.equal(r.code, 501);
  assert.equal(r.body.kind, "not_configured");
});

test("short / long queries rejected", async () => {
  process.env.YT_API_KEY = "test-key";
  assert.equal((await call("a")).code, 400);
  assert.equal((await call("x".repeat(101))).code, 400);
});

test("results mapped, entities decoded, embeddable filter sent, key never returned", async () => {
  process.env.YT_API_KEY = "test-key";
  mockFetch(200, { items: [
    { id: { videoId: "abcdefghijk" }, snippet: { title: "Rock &amp; Roll &#39;Live&#39;", channelTitle: "Band", thumbnails: { medium: { url: "https://i.ytimg.com/m.jpg" } } } },
    { id: { channelId: "UCx" }, snippet: { title: "a channel" } },
  ] });
  const r = await call("rock");
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.results, [{ id: "abcdefghijk", title: "Rock & Roll 'Live'", channel: "Band", thumbnail: "https://i.ytimg.com/m.jpg" }]);
  const u = new URL(lastUrl);
  assert.equal(u.searchParams.get("videoEmbeddable"), "true");
  assert.equal(u.searchParams.get("type"), "video");
  assert.ok(!JSON.stringify(r.body).includes("test-key"));
  assert.match(r.headers["Cache-Control"], /s-maxage=600/);
});

test("quota exceeded → 429 quota", async () => {
  mockFetch(403, { error: { errors: [{ reason: "quotaExceeded" }] } });
  const r = await call("song");
  assert.equal(r.code, 429);
  assert.equal(r.body.kind, "quota");
});

test("bad key → 502 bad_key", async () => {
  mockFetch(400, { error: { errors: [{ reason: "keyInvalid" }] } });
  assert.equal((await call("song")).body.kind, "bad_key");
});

test("network failure and timeout", async () => {
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  assert.equal((await call("song")).body.kind, "network");
  globalThis.fetch = async () => { const e = new Error("x"); e.name = "AbortError"; throw e; };
  assert.equal((await call("song")).body.kind, "timeout");
});

test("decodeEntities", () => {
  assert.equal(decodeEntities("A &amp; B &quot;C&quot; &#x27;D&#x27;"), `A & B "C" 'D'`);
});
