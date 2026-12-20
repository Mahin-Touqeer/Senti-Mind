const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { createHashtagURL } = require("../utils/URL_generator");

const search = createHashtagURL("market", { startDate: "2026-01-01", endDate: "2026-01-01" });
const handle = "https://api.twitterapi.io/twitter/user/last_tweets?userName=example";

function scraper(env, ...pages) {
  const calls = [];
  const logs = [];
  const axios = {
    get: async (url, options) => {
      calls.push({ url: new URL(url), ...options });
      if (!pages.length) throw new Error("unexpected page");
      return { data: pages.shift() };
    },
  };
  const module = { exports: {} };
  runInNewContext(readFileSync(require.resolve("../src/tweetScrapper"), "utf8"), {
    module, URL, process: { env }, require: () => axios, setTimeout: (fn) => fn(),
    console: { log: (...args) => logs.push(...args), error() {} },
  });
  return { ...module.exports, calls, logs };
}

test("preserves hashtag and opaque cursor, stops exactly at plan limit", async () => {
  const s = scraper({ BLIPBIRD_API_KEY: "new", TWITTER_API_KEY: "legacy" },
    { tweets: [{ text: "first" }], has_next_page: true, next_cursor: "+/&=" },
    { tweets: [{ text: "second" }, { text: "third" }] });
  assert.deepEqual([...await s.getTweets(search, 2)], ["first", "second"]);
  assert.equal(s.calls.length, 2);
  const request = s.calls[1];
  assert.equal(request.url.origin, "https://api.blipbird.com");
  assert.equal(request.url.searchParams.get("query"), "#market");
  assert.equal(request.url.searchParams.get("cursor"), "+/&=");
  assert.equal(request.headers["X-API-Key"], "new");
  assert.equal(request.maxRedirects, 0);
  assert.ok(!s.logs.includes("new") && !s.logs.includes("legacy"));
});

test("handle timelines read nested tweets and break a repeated cursor", async () => {
  const page = { data: { tweets: [{ id: "1", text: "hello" }] }, has_next_page: true, next_cursor: "same" };
  const s = scraper({ BLIPBIRD_API_KEY: "new" }, page, page);
  assert.deepEqual([...await s.getTweetsOfHandle(handle, 10)], ["hello"]);
  assert.equal(s.calls.length, 2);
  assert.equal(s.calls[0].url.pathname, "/twitter/user/last_tweets");
  assert.equal(s.calls[0].url.searchParams.get("userName"), "example");
});

test("explicit stock credentials stay on the original endpoint", async () => {
  const s = scraper({ BLIPBIRD_API_KEY: "new" }, { tweets: [{ text: "stock" }] });
  await s.getTweets(search, 1, "stocks");
  assert.equal(s.calls[0].url.origin, "https://api.twitterapi.io");
  assert.equal(s.calls[0].headers["X-API-Key"], "stocks");
});

test("no request to a foreign origin, wrong path or without a key", async () => {
  const s = scraper({ BLIPBIRD_API_KEY: "new" });
  await s.getTweets("https://example.org/twitter/tweet/advanced_search", 5);
  await s.getTweets(handle, 5);
  assert.equal(s.calls.length, 0);
  const empty = scraper({});
  await empty.getTweets(search, 1);
  assert.equal(empty.calls.length, 0);
});

test("an error envelope cannot produce an article or trigger fallback", async () => {
  const s = scraper({ BLIPBIRD_API_KEY: "new", TWITTER_API_KEY: "old" },
    { status: "error", tweets: [{ text: "ignored" }] });
  assert.deepEqual([...await s.getTweets(search, 1)], []);
  assert.equal(s.calls.length, 1);
});

test("stock requests require a separate opt-in even if STOCKS_API_KEY is absent", async () => {
  const s = scraper({ BLIPBIRD_API_KEY: "articles", TWITTER_API_KEY: "original" }, { tweets: [] });
  await s.getStockTweets(search, 200);
  assert.equal(s.calls[0].url.origin, "https://api.twitterapi.io");
  assert.equal(s.calls[0].headers["X-API-Key"], "original");

  const stock = scraper({ BLIPBIRD_STOCKS_API_KEY: "stock" }, { tweets: [] });
  await stock.getStockTweets(search, 200);
  assert.equal(stock.calls[0].url.origin, "https://api.blipbird.com");
  assert.equal(stock.calls[0].headers["X-API-Key"], "stock");
});

test("even distinct cursors cannot exceed ten page requests", async () => {
  const pages = Array.from({ length: 11 }, (_, i) => ({
    tweets: [{ text: String(i) }], next_cursor: String(i), has_next_page: true,
  }));
  const s = scraper({ BLIPBIRD_API_KEY: "new" }, ...pages);
  assert.equal((await s.getTweets(search, 200)).length, 10);
  assert.equal(s.calls.length, 10);
});
