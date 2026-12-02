/**
 * Offline tests for server.mjs: no network. A mock fetch records each request
 * and replies with fixtures shaped like the official wire responses
 * (cross-checked against @polymarket/client 0.20.1 / @polymarket/bindings 0.18.2).
 *
 * Run: node --test tests/
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { TOOLS, TOOL_HANDLERS, handleRequest, toList } from "../server.mjs";

// ─── mock fetch ───

let calls;
let nextResponse;
const realFetch = globalThis.fetch;

function respondWith(body, status = 200) {
  nextResponse = { body, status };
}

beforeEach(() => {
  calls = [];
  nextResponse = { body: {}, status: 200 };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({
      url: new URL(String(url)),
      method: init.method ?? "GET",
      body: init.body === undefined ? undefined : JSON.parse(init.body),
      headers: init.headers ?? {},
    });
    const { body, status } = nextResponse;
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? "OK" : "Error",
      text: async () => JSON.stringify(body),
    };
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const call = (name, args) => TOOL_HANDLERS[name](args);
const lastCall = () => calls.at(-1);

const TOKEN = "32338220190071351435772801779725302244575775216413325951443816017994629993401";
const TOKEN_B = "25659310674993675562345759665114759892400026242514633218387667107987341231962";
const COND = "0xa467b14d51f01b957109d9cbb1d6c124fab2a089d52ed8f471d23c2812e743b7";
const COND_B = "0xe546672750517f62c45a5a00067481981e62b9c20fa8220203232c9dc8fd2093";

// ─── registry ───

test("tools/list exposes every handler, and every handler is listed", () => {
  const listed = TOOLS.map((tool) => tool.name).sort();
  assert.deepEqual(listed, Object.keys(TOOL_HANDLERS).sort());
  assert.equal(listed.length, 17);
});

test("tools/call wraps handler errors as isError results instead of throwing", async () => {
  const response = await handleRequest({
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "get_price_history", arguments: {} },
  });
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /requires token_id/);
});

test("toList accepts comma strings, arrays, and empties", () => {
  assert.deepEqual(toList("a, b,,c"), ["a", "b", "c"]);
  assert.deepEqual(toList(["x", " y "]), ["x", "y"]);
  assert.deepEqual(toList(5), ["5"]);
  assert.deepEqual(toList(undefined), []);
  assert.deepEqual(toList(""), []);
});

// ─── get_price_history ───

test("get_price_history: interval mode hits Data API v2 with token_id", async () => {
  respondWith({
    data: [{ timestamp: 1795917300, price: "0.017", resolution_seconds: 600 }],
    pagination: { limit: 10000, offset: 0, has_more: false, next_cursor: null },
  });
  const result = await call("get_price_history", { token_id: TOKEN, interval: "1w" });

  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://data-api.polymarket.com/v2/prices-history");
  assert.equal(url.searchParams.get("token_id"), TOKEN);
  assert.equal(url.searchParams.get("interval"), "1w");
  assert.equal(url.searchParams.has("start"), false);

  assert.equal(result.count, 1);
  assert.deepEqual(result.points[0], {
    timestamp: 1795917300,
    // Cross-checked with: date -u -r 1795917300
    time: "2026-11-29T01:55:00.000Z",
    price: "0.017",
    resolutionSeconds: 600,
  });
  assert.equal(result.pagination.has_more, false);
});

test("get_price_history: start/end range within 15 days passes through", async () => {
  respondWith({ data: [], pagination: { limit: 10, offset: 0, has_more: false, next_cursor: null } });
  const start = 1_790_000_000;
  await call("get_price_history", { token_id: TOKEN, start, end: start + 86400, bucket_seconds: 3600 });
  const { searchParams } = lastCall().url;
  assert.equal(searchParams.get("start"), String(start));
  assert.equal(searchParams.get("end"), String(start + 86400));
  assert.equal(searchParams.get("bucket_seconds"), "3600");
});

test("get_price_history: rejects invalid mode combinations before any request", async () => {
  const cases = [
    [{ token_id: TOKEN }, /exactly one of/],
    [{ token_id: TOKEN, interval: "1d", start: 1 }, /exactly one of/],
    [{ token_id: TOKEN, interval: "2y" }, /interval must be one of/],
    [{ token_id: TOKEN, start: 2000, end: 1000 }, /must not precede/],
    [{ token_id: TOKEN, start: 1, end: 1 + 16 * 86400 }, /at most 15 days/],
    [{ token_id: TOKEN, as_of: 1, bucket_seconds: 60 }, /as_of cannot be combined/],
    [{ interval: "1d" }, /requires token_id/],
  ];
  for (const [args, pattern] of cases) {
    await assert.rejects(call("get_price_history", args), pattern, JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
});

test("get_price_history: end without start is rejected (counts as no mode, not range)", async () => {
  await assert.rejects(call("get_price_history", { token_id: TOKEN, end: 100 }), /exactly one of/);
  await assert.rejects(call("get_price_history", { token_id: TOKEN, interval: "1d", end: 100 }), /end requires start/);
});

// ─── list_events / get_event ───

const RAW_EVENT = {
  id: "16085",
  slug: "presidential-election-winner-2028",
  title: "Presidential Election Winner 2028",
  volume: 1234567.8,
  openInterest: 456.7,
  negRisk: true,
  tags: [{ id: "2", label: "Politics", slug: "politics", forceShow: true }],
  markets: [
    {
      id: "559651",
      question: "Will X win?",
      conditionId: COND,
      version: "v1",
      outcomes: '["Yes","No"]',
      outcomePrices: '["0.3","0.7"]',
      clobTokenIds: `["${TOKEN}","${TOKEN_B}"]`,
    },
  ],
  sortBy: "price",
};

test("list_events: uses /events/keyset, repeats multi-value keys, maps cursor alias", async () => {
  respondWith({ events: [RAW_EVENT], next_cursor: "abc" });
  const result = await call("list_events", {
    tag_id: "2,21",
    closed: false,
    order: "volume24hr",
    cursor: "prev",
  });

  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://gamma-api.polymarket.com/events/keyset");
  assert.deepEqual(url.searchParams.getAll("tag_id"), ["2", "21"]);
  assert.equal(url.searchParams.get("after_cursor"), "prev");
  assert.equal(url.searchParams.has("cursor"), false);
  assert.equal(url.searchParams.get("closed"), "false");
  assert.equal(url.searchParams.get("limit"), "10");

  assert.equal(result.nextCursor, "abc");
  assert.equal(result.count, 1);
});

test("mapEvent keeps key fields, drops display noise, and maps nested markets", async () => {
  respondWith({ events: [RAW_EVENT] });
  const { events, nextCursor } = await call("list_events", { market_detail: "full" });
  const [event] = events;

  assert.equal(nextCursor, null);
  assert.equal(event.title, "Presidential Election Winner 2028");
  assert.equal(event.openInterest, 456.7);
  assert.equal(event.negRisk, true);
  assert.equal("sortBy" in event, false);
  assert.deepEqual(event.tags, [{ id: "2", label: "Politics", slug: "politics" }]);
  // Nested markets reuse mapMarket: outcomes carry asset IDs for follow-up calls.
  assert.deepEqual(event.markets[0].outcomes[0], { label: "Yes", price: "0.3", assetId: TOKEN });
});

test("get_event: id and slug paths; requires one of them", async () => {
  respondWith(RAW_EVENT);
  await call("get_event", { id: "16085" });
  assert.equal(lastCall().url.pathname, "/events/16085");

  const { event } = await call("get_event", { slug: "presidential-election-winner-2028" });
  assert.equal(lastCall().url.pathname, "/events/slug/presidential-election-winner-2028");
  assert.equal(event.id, "16085");

  await assert.rejects(call("get_event", {}), /requires id or slug/);
});

// ─── search_markets / list_tags ───

test("search_markets: defaults page=1 and limit_per_type=10, maps events and tags", async () => {
  respondWith({
    events: [RAW_EVENT],
    tags: [{ id: "101", label: "AI", slug: "ai", event_count: 42 }],
    profiles: [{ name: "should be dropped" }],
    pagination: { hasMore: true, totalResults: 57 },
  });
  const result = await call("search_markets", { q: "  election  ", events_tag: "politics,us" });

  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://gamma-api.polymarket.com/public-search");
  assert.equal(url.searchParams.get("q"), "election");
  assert.equal(url.searchParams.get("page"), "1");
  assert.equal(url.searchParams.get("limit_per_type"), "10");
  assert.deepEqual(url.searchParams.getAll("events_tag"), ["politics", "us"]);

  assert.equal(result.events[0].slug, "presidential-election-winner-2028");
  assert.deepEqual(result.tags[0], { id: "101", label: "AI", slug: "ai", eventCount: 42 });
  assert.equal("profiles" in result, false);
  assert.deepEqual(result.pagination, { page: 1, hasMore: true, totalResults: 57 });
});

test("search_markets: blank q is rejected without a request", async () => {
  await assert.rejects(call("search_markets", { q: "   " }), /non-empty q/);
  await assert.rejects(call("search_markets", {}), /non-empty q/);
  assert.equal(calls.length, 0);
});

test("search_markets: tolerates missing arrays and pagination", async () => {
  respondWith({});
  const result = await call("search_markets", { q: "nothing" });
  assert.deepEqual(result.events, []);
  assert.deepEqual(result.tags, []);
  assert.deepEqual(result.pagination, { page: 1, hasMore: false, totalResults: null });
});

test("list_tags: default limit 20 and compact tag shape", async () => {
  respondWith([{ id: "2", label: "Politics", slug: "politics", activeEventsCount: 812, createdBy: 7 }]);
  const result = await call("list_tags", { offset: 20 });
  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://gamma-api.polymarket.com/tags");
  assert.equal(url.searchParams.get("limit"), "20");
  assert.equal(url.searchParams.get("offset"), "20");
  assert.deepEqual(result.tags[0], {
    id: "2",
    label: "Politics",
    slug: "politics",
    activeEventsCount: 812,
    isCarousel: null,
  });
});

// ─── list_holders ───

const RAW_HOLDER = {
  proxy_wallet: "0xe85b9286e05a8942e6d84d2d8217a8b23d406d4b",
  token_id: TOKEN,
  amount: "15000.5",
  outcome_index: 0,
  name: "",
  pseudonym: "Happy-Otter",
  bio: "",
  display_username_public: true,
  verified: false,
  profile_image: "",
};

test("list_holders: comma-joins conditions (Data API style) and maps holders", async () => {
  respondWith({
    data: [{ token_id: TOKEN, holders: [RAW_HOLDER, { ...RAW_HOLDER, outcome_index: 999 }] }],
    pagination: { limit: 20, offset: 0, has_more: true, next_cursor: "n1" },
  });
  const result = await call("list_holders", { condition: [COND, COND_B] });

  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://data-api.polymarket.com/v2/holders");
  assert.equal(url.searchParams.get("condition"), `${COND},${COND_B}`);
  assert.equal(url.searchParams.get("limit"), "20");
  assert.equal(url.searchParams.has("include_pnl"), false);

  assert.equal(result.amountUnit, "shares");
  const [first, unknownIndex] = result.outcomes[0].holders;
  assert.equal(first.wallet, RAW_HOLDER.proxy_wallet);
  assert.equal(first.amount, "15000.5");
  assert.equal(first.name, null, "empty string normalizes to null");
  assert.equal(first.pseudonym, "Happy-Otter");
  assert.equal("bio" in first, false, "profile text beyond name is not exposed");
  assert.equal(unknownIndex.outcomeIndex, null, "999 sentinel normalizes to null");
  assert.equal(result.pagination.next_cursor, "n1");
});

test("list_holders: dedupes conditions case-insensitively and enforces limits", async () => {
  respondWith({ data: [], pagination: null });
  await call("list_holders", { condition: `${COND},${COND.toUpperCase().replace("0X", "0x")}` });
  assert.equal(lastCall().url.searchParams.get("condition"), COND);

  const many = Array.from({ length: 21 }, (_, i) => `0x${String(i).padStart(64, "0")}`);
  await assert.rejects(call("list_holders", { condition: many }), /at most 20/);
  await assert.rejects(call("list_holders", {}), /requires condition/);
  await assert.rejects(
    call("list_holders", { condition: [COND, COND_B], include_pnl: true }),
    /exactly one condition/,
  );
  await assert.rejects(
    call("list_holders", { condition: COND, include_pnl: true, limit: 101 }),
    /at most 100/,
  );
});

test("list_holders: include_pnl sends flag and exposes PnL fields", async () => {
  respondWith({
    data: [{ token_id: TOKEN, holders: [{ ...RAW_HOLDER, avg_price: "0.02", total_pnl: "-12.5" }] }],
  });
  const result = await call("list_holders", { condition_id: COND, include_pnl: true });
  assert.equal(lastCall().url.searchParams.get("include_pnl"), "true");
  const holder = result.outcomes[0].holders[0];
  assert.equal(holder.avgPrice, "0.02");
  assert.equal(holder.totalPnl, "-12.5");
});

// ─── get_open_interest ───

test("get_open_interest: no condition queries the global aggregate", async () => {
  respondWith({ data: [{ condition_id: "GLOBAL", value: "123456789.12" }] });
  const result = await call("get_open_interest", {});
  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://data-api.polymarket.com/v2/oi");
  assert.equal(url.searchParams.has("condition"), false);
  assert.deepEqual(result.openInterest, [{ conditionId: null, scope: "global", valueUsdc: "123456789.12" }]);
});

test("get_open_interest: per-market rows", async () => {
  respondWith({ data: [{ condition_id: COND, value: "274942.8" }] });
  const result = await call("get_open_interest", { condition: COND });
  assert.equal(lastCall().url.searchParams.get("condition"), COND);
  assert.deepEqual(result.openInterest, [{ conditionId: COND, scope: "market", valueUsdc: "274942.8" }]);
});

// ─── batch CLOB ───

test("get_batch_prices: POSTs token_id/side pairs and reshapes the keyed response", async () => {
  respondWith({ [TOKEN]: { BUY: "0.016", SELL: "0.018" }, [TOKEN_B]: { BUY: "0.982" } });
  const result = await call("get_batch_prices", { token_ids: `${TOKEN},${TOKEN_B},${TOKEN}` });

  const { url, method, body, headers } = lastCall();
  assert.equal(method, "POST");
  assert.equal(url.toString(), "https://clob.polymarket.com/prices");
  assert.equal(headers["Content-Type"], "application/json");
  assert.deepEqual(body, [
    { token_id: TOKEN, side: "BUY" },
    { token_id: TOKEN, side: "SELL" },
    { token_id: TOKEN_B, side: "BUY" },
    { token_id: TOKEN_B, side: "SELL" },
  ]);
  assert.deepEqual(result.prices, [
    { assetId: TOKEN, buyPrice: "0.016", sellPrice: "0.018" },
    { assetId: TOKEN_B, buyPrice: "0.982", sellPrice: null },
  ]);
});

test("get_batch_prices: single side and validation", async () => {
  respondWith({});
  await call("get_batch_prices", { token_ids: [TOKEN], side: "sell" });
  assert.deepEqual(lastCall().body, [{ token_id: TOKEN, side: "SELL" }]);

  await assert.rejects(call("get_batch_prices", { token_ids: [TOKEN], side: "HOLD" }), /BUY or SELL/);
  await assert.rejects(call("get_batch_prices", {}), /requires token_ids/);
});

test("get_batch_order_books: POSTs token list and maps each book", async () => {
  respondWith([
    { market: COND, asset_id: TOKEN, bids: [{ price: "0.016", size: "10" }], asks: [], tick_size: "0.001", min_order_size: "5" },
  ]);
  const result = await call("get_batch_order_books", { token_ids: [TOKEN] });
  const { method, body, url } = lastCall();
  assert.equal(method, "POST");
  assert.equal(url.toString(), "https://clob.polymarket.com/books");
  assert.deepEqual(body, [{ token_id: TOKEN }]);
  assert.equal(result.count, 1);
  assert.equal(result.orderBooks[0].assetId, TOKEN);
  assert.equal(result.orderBooks[0].tickSize, "0.001");
});

// ─── HTTP errors ───

test("HTTP errors surface status and body through tools/call", async () => {
  respondWith({ error: "invalid token id" }, 400);
  const response = await handleRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "get_batch_order_books", arguments: { token_ids: ["bad"] } },
  });
  assert.equal(response.result.isError, true);
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.status, 400);
  assert.deepEqual(payload.body, { error: "invalid token id" });
});

// ─── v0.1 regression: GET requests still send no body ───

test("existing GET tools send no body or content-type", async () => {
  respondWith([]);
  await call("list_markets", {});
  const { method, body, headers } = lastCall();
  assert.equal(method, "GET");
  assert.equal(body, undefined);
  assert.equal(headers["Content-Type"], undefined);
});

// ─── v3: bounded event responses ───

function makeMarket(id, description = "A long market description. ".repeat(30)) {
  return {
    id: String(id),
    slug: `market-${id}`,
    question: `Question ${id}?`,
    conditionId: COND,
    closed: false,
    volume: "1000",
    volume24hr: 20,
    description,
    outcomes: '["Yes","No"]',
    outcomePrices: '["0.4","0.6"]',
    clobTokenIds: `["${TOKEN}","${TOKEN_B}"]`,
    version: "v1",
  };
}

test("list_events defaults to no markets but retains total and truncation metadata", async () => {
  respondWith({ events: [{ ...RAW_EVENT, markets: [makeMarket(1), makeMarket(2)] }] });
  const { events } = await call("list_events", {});
  const event = events[0];
  assert.deepEqual(event.markets, []);
  assert.equal(event.marketsTotal, 2);
  assert.equal(event.marketsReturned, 0);
  assert.equal(event.marketsTruncated, true);
});

test("get_event defaults to 20 summary markets and supports offset pagination", async () => {
  const raw = { ...RAW_EVENT, markets: Array.from({ length: 25 }, (_, i) => makeMarket(i + 1)) };
  respondWith(raw);
  const first = await call("get_event", { id: "1" });
  assert.equal(first.event.markets.length, 20);
  assert.equal(first.event.marketsTotal, 25);
  assert.equal(first.event.marketsTruncated, true);
  assert.equal(first.event.markets[0].id, "1");
  assert.equal(first.event.markets[0].outcomes[0].assetId, TOKEN);
  assert.equal("description" in first.event.markets[0], false);

  respondWith(raw);
  const second = await call("get_event", { id: "1", markets_offset: 20 });
  assert.equal(second.event.markets.length, 5);
  assert.equal(second.event.markets[0].id, "21");
  assert.equal(second.event.marketsTruncated, false);
});

test("market_detail=full preserves descriptions; invalid options are rejected", async () => {
  respondWith({ ...RAW_EVENT, markets: [makeMarket(1)] });
  const { event } = await call("get_event", { id: "1", market_detail: "full" });
  assert.match(event.markets[0].description, /long market description/);

  await assert.rejects(call("get_event", { id: "1", market_detail: "everything" }), /market_detail/);
  await assert.rejects(call("get_event", { id: "1", markets_limit: 0 }), /markets_limit/);
  await assert.rejects(call("get_event", { id: "1", markets_offset: -1 }), /markets_offset/);
});

test("600-market event stays below 50KB in both discovery and default detail modes", async () => {
  const raw = { ...RAW_EVENT, markets: Array.from({ length: 600 }, (_, i) => makeMarket(i + 1)) };
  respondWith({ events: [raw] });
  const listed = await call("list_events", {});
  assert.ok(JSON.stringify(listed).length < 50_000);

  respondWith(raw);
  const detail = await call("get_event", { id: "1" });
  assert.ok(JSON.stringify(detail).length < 50_000);
  assert.equal(detail.event.marketsTotal, 600);
  assert.equal(detail.event.marketsReturned, 20);
});

// ─── v3: resolutions ───

test("get_resolutions maps lifecycle fields and derives a winner only when resolved", async () => {
  respondWith({
    data: [{
      condition_id: COND,
      question_id: "0xabc",
      market_type: "BINARY",
      status: "resolved",
      payouts: ["0", "1"],
      price: "1",
      resolved_at: "2026-11-30T00:00:00Z",
      was_disputed: false,
      extended_review: false,
      was_arbitrated: false,
      transaction_hash: "",
      last_update_timestamp: "2026-11-30T00:00:00Z",
    }],
  });
  const result = await call("get_resolutions", { condition: COND });
  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://data-api.polymarket.com/v2/resolutions");
  assert.equal(url.searchParams.get("condition"), COND);
  const row = result.resolutions[0];
  assert.equal(row.winningOutcomeIndex, 1);
  assert.equal(row.status, "resolved");
  assert.equal(row.transactionHash, null);
  assert.equal(row.marketType, "BINARY");

  // Live Data API often returns scaled all-or-nothing payouts (e.g. 0 / 1e6).
  respondWith({ data: [{ condition_id: COND, status: "resolved", payouts: [0, 1000000] }] });
  const scaled = await call("get_resolutions", { condition: COND });
  assert.equal(scaled.resolutions[0].winningOutcomeIndex, 1);
});

test("get_resolutions never infers winners from proposed, disputed, or void payouts", async () => {
  for (const [status, payouts] of [
    ["proposed", ["1", "0"]],
    ["disputed", ["1", "0"]],
    ["resolved", ["0.5", "0.5"]],
    ["resolved", [500000, 500000]],
    ["resolved", [1, 2]],
  ]) {
    respondWith({ data: [{ condition_id: COND, status, payouts }] });
    const { resolutions } = await call("get_resolutions", { event_id: "123" });
    assert.equal(resolutions[0].winningOutcomeIndex, null, `${status} ${payouts}`);
  }
});

test("get_resolutions enforces exactly one selector and handles no records", async () => {
  await assert.rejects(call("get_resolutions", {}), /exactly one selector/);
  await assert.rejects(call("get_resolutions", { condition: COND, event_id: "1" }), /exactly one selector/);
  respondWith({ data: [] });
  const result = await call("get_resolutions", { question_id: "0xabc" });
  assert.equal(lastCall().url.searchParams.get("question_id"), "0xabc");
  assert.deepEqual(result.resolutions, []);
});

// ─── v3: order-book summary ───

const SUMMARY_BOOK = {
  market: COND,
  asset_id: TOKEN,
  timestamp: "123",
  tick_size: "0.001",
  min_order_size: "5",
  // Deliberately unordered: best prices must be computed, not positional.
  bids: [{ price: "0.47", size: "100" }, { price: "0.49", size: "200" }, { price: "0.40", size: "50" }],
  asks: [{ price: "0.60", size: "70" }, { price: "0.51", size: "100" }, { price: "0.53", size: "200" }],
};

test("get_order_book_summary computes best prices, spread, depth, and imbalance", async () => {
  respondWith(SUMMARY_BOOK);
  const result = await call("get_order_book_summary", { token_id: TOKEN, depth_percent: [5] });
  assert.equal(lastCall().url.origin + lastCall().url.pathname, "https://clob.polymarket.com/book");
  assert.equal(result.bestBid, 0.49);
  assert.equal(result.bestAsk, 0.51);
  assert.equal(result.midpoint, 0.5);
  assert.equal(result.spread, 0.02);
  assert.equal(result.spreadPercent, 4);
  assert.equal(result.derived, true);
  // 5% around midpoint 0.5 means bids >= 0.475 and asks <= 0.525.
  // The 0.47 bid and the 0.53/0.60 asks are therefore outside the band.
  assert.deepEqual(result.depth, [{
    percent: 5,
    bidShares: 200,
    bidUsdc: 98,
    bidLevels: 1,
    askShares: 100,
    askUsdc: 51,
    askLevels: 1,
    imbalance: 0.315436,
  }]);
});

test("get_order_book_summary handles empty and one-sided books", async () => {
  respondWith({ asset_id: TOKEN, bids: [], asks: [] });
  const empty = await call("get_order_book_summary", { token_id: TOKEN });
  assert.equal(empty.midpoint, null);
  assert.equal(empty.spread, null);
  assert.deepEqual(empty.depth, []);

  respondWith({ asset_id: TOKEN, bids: [{ price: "0.4", size: "10" }], asks: [] });
  const oneSided = await call("get_order_book_summary", { token_id: TOKEN });
  assert.equal(oneSided.bestBid, 0.4);
  assert.equal(oneSided.bestAsk, null);
  assert.deepEqual(oneSided.depth, []);

  await assert.rejects(
    call("get_order_book_summary", { token_id: TOKEN, depth_percent: "0,101" }),
    /depth_percent/,
  );
});

// ─── v3: live volume ───

test("get_live_volume maps shares, preserves ordering, and truncates locally", async () => {
  respondWith({
    data: {
      taker_volume_total: "600",
      conditions: [
        { condition_id: COND, taker_volume: "500" },
        { condition_id: COND_B, taker_volume: "100" },
        { condition_id: "", taker_volume: "0" },
      ],
    },
  });
  const result = await call("get_live_volume", { event_id: "16085,16086", limit: 2 });
  const { url } = lastCall();
  assert.equal(url.origin + url.pathname, "https://data-api.polymarket.com/v2/live-volume");
  assert.equal(url.searchParams.get("event_id"), "16085,16086");
  assert.equal(result.unit, "shares");
  assert.equal(result.metric, "cumulative taker volume");
  assert.equal(result.takerVolumeTotalShares, "600");
  assert.equal(result.marketsTotal, 3);
  assert.equal(result.marketsTruncated, true);
  assert.deepEqual(result.markets, [
    { conditionId: COND, takerVolumeShares: "500" },
    { conditionId: COND_B, takerVolumeShares: "100" },
  ]);
});

test("get_live_volume requires an event id", async () => {
  await assert.rejects(call("get_live_volume", {}), /requires event_id/);
});
