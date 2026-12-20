const axios = require("axios");

const SEARCH = "/twitter/tweet/advanced_search";
const TIMELINE = "/twitter/user/last_tweets";

async function collect(searchURL, limit, path, apiKey, blipbirdKey, waitTime) {
  const key = blipbirdKey || apiKey;
  if (!key || !Number.isInteger(Number(limit)) || limit < 1 || limit > 200) {
    return [];
  }

  try {
    const url = new URL(searchURL);
    if (url.origin !== "https://api.twitterapi.io" || url.pathname !== path ||
        url.username || url.password) {
      return [];
    }
    if (blipbirdKey) url.hostname = "api.blipbird.com";

    const texts = [];
    const ids = new Set();
    const cursors = new Set();
    // Bound paid reads even when every response advertises another page.
    for (let page = 1; page <= 10; page++) {
      const { data } = await axios.get(url.href, {
        headers: { "X-API-Key": key },
        maxRedirects: 0,
        timeout: 30000,
      });
      const tweets = path === TIMELINE ? data.data?.tweets : data.tweets;
      if (data.status === "error" || !Array.isArray(tweets)) return [];

      for (const tweet of tweets) {
        if (!tweet?.text || (tweet.id && ids.has(tweet.id))) continue;
        if (tweet.id) ids.add(tweet.id);
        texts.push(tweet.text);
        if (texts.length >= limit) return texts;
      }

      const cursor = data.next_cursor;
      if (!data.has_next_page || !cursor || cursors.has(cursor) || page === 10) break;
      cursors.add(cursor);
      url.searchParams.set("cursor", cursor);
      await new Promise((resolve) => setTimeout(resolve, waitTime || 5000));
    }
    return texts;
  } catch (error) {
    console.error("Failed to fetch tweets:", error.message);
    return [];
  }
}

module.exports.getTweets = function getTweets(url, limit, insertedAPIkey, waitTime) {
  return collect(url, limit, SEARCH, insertedAPIkey || process.env.TWITTER_API_KEY,
    insertedAPIkey ? undefined : process.env.BLIPBIRD_API_KEY?.trim(), waitTime);
};

module.exports.getTweetsOfHandle = function getTweetsOfHandle(url, limit) {
  return collect(url, limit, TIMELINE, process.env.TWITTER_API_KEY,
    process.env.BLIPBIRD_API_KEY?.trim());
};

// Stock queries have their own budget. Do not reuse the article provider key.
module.exports.getStockTweets = function getStockTweets(url, limit) {
  return collect(url, limit, SEARCH, process.env.STOCKS_API_KEY || process.env.TWITTER_API_KEY,
    process.env.BLIPBIRD_STOCKS_API_KEY?.trim());
};
