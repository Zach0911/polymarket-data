#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP server for official Polymarket public live data.
 * Official bases:
 *   Gamma  https://gamma-api.polymarket.com
 *   CLOB   https://clob.polymarket.com
 *   Data   https://data-api.polymarket.com/v2
 * No order placement, wallet auth, or trade advice.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VERSION = "0.3.0";
const PROTOCOL_VERSION = "2024-11-05";
const USER_AGENT = `polymarket-data-plugin/${VERSION}`;
const FETCH_TIMEOUT_MS = 20000;

const GAMMA = "https://gamma-api.polymarket.com";
const CLOB = "https://clob.polymarket.com";
const DATA = "https://data-api.polymarket.com/v2";

const LIST_MARKET_PARAMS = [
  "limit",
  "offset",
  "order",
  "ascending",
  "id",
  "slug",
  "clob_token_ids",
  "condition_ids",
  "closed",
  "tag_id",
  "related_tags",
  "include_tag",
  "liquidity_num_min",
  "liquidity_num_max",
  "volume_num_min",
  "volume_num_max",
  "start_date_min",
  "start_date_max",
  "end_date_min",
  "end_date_max",
];

const LIST_EVENT_PARAMS = [
  "limit",
  "after_cursor",
  "closed",
  "order",
  "ascending",
  "id",
  "slug",
  "tag_id",
  "tag_slug",
  "exclude_tag_id",
  "series_id",
  "title_search",
  "start_date_min",
  "start_date_max",
  "end_date_min",
  "end_date_max",
  "liquidity_min",
  "liquidity_max",
  "volume_min",
  "volume_max",
  "featured",
  "ended",
  "recurrence",
  "related_tags",
  "version",
  "parent_event_id",
];

// Gamma multi-value query keys: repeated params (id=1&id=2), not comma-joined.
const EVENT_MULTI_VALUE_PARAMS = [
  "id",
  "slug",
  "tag_id",
  "exclude_tag_id",
  "series_id",
  "version",
];

const SEARCH_PARAMS = [
  "q",
  "limit_per_type",
  "page",
  "sort",
  "ascending",
  "cache",
  "events_status",
  "events_tag",
  "exclude_tag_id",
  "keep_closed_markets",
  "optimized",
  "search_tags",
  "presets",
  "recurrence",
];

const TAG_PARAMS = [
  "limit",
  "offset",
  "order",
  "ascending",
  "is_carousel",
  "include_template",
];

const PRICE_HISTORY_INTERVALS = ["max", "1m", "1w", "1d", "6h", "1h"];
const MAX_PRICE_HISTORY_WINDOW_SECONDS = 15 * 24 * 60 * 60;

const TRADE_PARAMS = [
  "user",
  "limit",
  "cursor",
  "taker_only",
  "filter_type",
  "filter_amount",
  "start",
  "end",
  "condition",
  "event_id",
  "side",
];

function parseMaybeJson(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function asArray(value) {
  const parsed = parseMaybeJson(value);
  return Array.isArray(parsed) ? parsed : [];
}

function assetIdsForMarket(market) {
  // Official rule: version selects the identifier family. Presence of both
  // fields must not be used to choose the protocol.
  // https://docs.polymarket.com/market-data/market-details
  if (market.version === "v2") {
    const ids = asArray(market.positionIds);
    return ids.length ? ids.map(String) : [];
  }
  if (market.version === "v1") {
    const ids = asArray(market.clobTokenIds);
    return ids.length ? ids.map(String) : [];
  }
  return [];
}

function mapOutcomes(market) {
  const labels = asArray(market.outcomes);
  const prices = asArray(market.outcomePrices);
  const assetIds = assetIdsForMarket(market);
  const n = Math.max(labels.length, prices.length, assetIds.length);
  const outcomes = [];
  for (let i = 0; i < n; i++) {
    outcomes.push({
      label: labels[i] ?? null,
      price: prices[i] ?? null,
      assetId: assetIds[i] ?? null,
    });
  }
  return outcomes;
}

function mapEvents(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((event) => ({
    id: event?.id ?? null,
    slug: event?.slug ?? null,
    title: event?.title ?? null,
  }));
}

function mapMarket(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    id: raw.id ?? null,
    slug: raw.slug ?? null,
    question: raw.question ?? null,
    conditionId: raw.conditionId ?? null,
    version: raw.version ?? null,
    active: raw.active ?? null,
    closed: raw.closed ?? null,
    archived: raw.archived ?? null,
    acceptingOrders: raw.acceptingOrders ?? null,
    enableOrderBook: raw.enableOrderBook ?? null,
    endDate: raw.endDate ?? null,
    startDate: raw.startDate ?? null,
    volume: raw.volume ?? null,
    volume24hr: raw.volume24hr ?? null,
    liquidity: raw.liquidity ?? null,
    description: raw.description ?? null,
    resolutionSource: raw.resolutionSource ?? null,
    umaResolutionStatus: raw.umaResolutionStatus ?? null,
    outcomes: mapOutcomes(raw),
    events: mapEvents(raw.events),
    assetIdSource:
      raw.version === "v2"
        ? "positionIds"
        : raw.version === "v1"
          ? "clobTokenIds"
          : null,
  };
}

function mapOrderBook(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    market: raw.market ?? null,
    assetId: raw.asset_id ?? null,
    timestamp: raw.timestamp ?? null,
    hash: raw.hash ?? null,
    bids: Array.isArray(raw.bids) ? raw.bids : [],
    asks: Array.isArray(raw.asks) ? raw.asks : [],
    minOrderSize: raw.min_order_size ?? null,
    tickSize: raw.tick_size ?? null,
    negRisk: raw.neg_risk ?? null,
    lastTradePrice: raw.last_trade_price ?? null,
  };
}

function mapTrade(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    proxyWallet: raw.proxy_wallet ?? null,
    side: raw.side ?? null,
    tokenId: raw.token_id ?? null,
    conditionId: raw.condition_id ?? null,
    size: raw.size ?? null,
    price: raw.price ?? null,
    timestamp: raw.timestamp ?? null,
    transactionHash: raw.transaction_hash ?? null,
    title: raw.title ?? null,
    slug: raw.slug ?? null,
    eventSlug: raw.event_slug ?? null,
    outcome: raw.outcome ?? null,
    outcomeIndex: raw.outcome_index ?? null,
  };
}

function mapTagRef(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    id: raw.id ?? null,
    label: raw.label ?? null,
    slug: raw.slug ?? null,
  };
}

function mapTag(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    ...mapTagRef(raw),
    activeEventsCount: raw.activeEventsCount ?? null,
    isCarousel: raw.isCarousel ?? null,
  };
}

function mapEventMarketSummary(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    id: raw.id ?? null,
    slug: raw.slug ?? null,
    question: raw.question ?? null,
    conditionId: raw.conditionId ?? null,
    closed: raw.closed ?? null,
    volume: raw.volume ?? null,
    volume24hr: raw.volume24hr ?? null,
    outcomes: mapOutcomes(raw),
  };
}

function mapEvent(raw, { marketDetail = "full", marketsLimit = 20, marketsOffset = 0 } = {}) {
  if (!raw || typeof raw !== "object") return raw;
  const allMarkets = Array.isArray(raw.markets) ? raw.markets : [];
  const visible = marketDetail === "none"
    ? []
    : allMarkets.slice(marketsOffset, marketsOffset + marketsLimit);
  const mapper = marketDetail === "full" ? mapMarket : mapEventMarketSummary;
  const markets = visible.map(mapper);
  return {
    id: raw.id ?? null,
    slug: raw.slug ?? null,
    title: raw.title ?? null,
    description: raw.description ?? null,
    resolutionSource: raw.resolutionSource ?? null,
    category: raw.category ?? null,
    active: raw.active ?? null,
    closed: raw.closed ?? null,
    archived: raw.archived ?? null,
    featured: raw.featured ?? null,
    startDate: raw.startDate ?? null,
    endDate: raw.endDate ?? null,
    closedTime: raw.closedTime ?? null,
    volume: raw.volume ?? null,
    volume24hr: raw.volume24hr ?? null,
    volume1wk: raw.volume1wk ?? null,
    volume1mo: raw.volume1mo ?? null,
    liquidity: raw.liquidity ?? null,
    openInterest: raw.openInterest ?? null,
    commentCount: raw.commentCount ?? null,
    negRisk: raw.negRisk ?? null,
    tags: Array.isArray(raw.tags) ? raw.tags.map(mapTagRef) : [],
    markets,
    marketsTotal: allMarkets.length,
    marketsReturned: markets.length,
    marketsTruncated: marketsOffset + markets.length < allMarkets.length,
  };
}

function mapPricePoint(raw) {
  if (!raw || typeof raw !== "object") return raw;
  const seconds = typeof raw.timestamp === "number" ? raw.timestamp : null;
  return {
    timestamp: raw.timestamp ?? null,
    time: seconds == null ? null : new Date(seconds * 1000).toISOString(),
    price: raw.price ?? null,
    resolutionSeconds: raw.resolution_seconds ?? null,
  };
}

function mapHolder(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    wallet: raw.proxy_wallet ?? null,
    assetId: raw.token_id ?? null,
    // Official API uses 999 as "unknown outcome index".
    outcomeIndex: raw.outcome_index === 999 ? null : (raw.outcome_index ?? null),
    amount: raw.amount ?? null,
    name: raw.name || null,
    pseudonym: raw.pseudonym || null,
    displayUsernamePublic: raw.display_username_public ?? null,
    verified: raw.verified ?? null,
    avgPrice: raw.avg_price ?? null,
    entryCostUsdc: raw.entry_cost_usdc ?? null,
    currentPrice: raw.current_price ?? null,
    currentValue: raw.current_value ?? null,
    realizedPnl: raw.realized_pnl ?? null,
    unrealizedPnl: raw.unrealized_pnl ?? null,
    totalPnl: raw.total_pnl ?? null,
  };
}

function mapHolderGroup(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    assetId: raw.token_id ?? null,
    holders: Array.isArray(raw.holders) ? raw.holders.map(mapHolder) : [],
  };
}

function mapOpenInterest(raw) {
  if (!raw || typeof raw !== "object") return raw;
  return {
    // Official API returns the literal "GLOBAL" for the platform-wide aggregate.
    conditionId: raw.condition_id === "GLOBAL" ? null : (raw.condition_id ?? null),
    scope: raw.condition_id === "GLOBAL" ? "global" : "market",
    valueUsdc: raw.value ?? null,
  };
}

function mapResolution(raw) {
  if (!raw || typeof raw !== "object") return raw;
  const payouts = Array.isArray(raw.payouts) ? raw.payouts : null;
  // Only a resolved binary market with an unambiguous all-or-nothing payout has a
  // winner. Official Data API may return 0/1 or scaled units such as 0/1e6.
  // Proposed prices, disputes, equal splits (e.g. 0.5/0.5), and both-nonzero
  // payouts must not be read as outcomes.
  let winningOutcomeIndex = null;
  if (raw.status === "resolved" && payouts?.length === 2) {
    const values = payouts.map(Number);
    if (values.every(Number.isFinite)) {
      const [a, b] = values;
      if (a > 0 && b === 0) winningOutcomeIndex = 0;
      else if (b > 0 && a === 0) winningOutcomeIndex = 1;
    }
  }
  return {
    conditionId: raw.condition_id ?? null,
    questionId: raw.question_id ?? null,
    marketType: raw.market_type ?? null,
    status: raw.status ?? null,
    payouts,
    winningOutcomeIndex,
    price: raw.price ?? null,
    proposedPrice: raw.proposed_price ?? null,
    reproposedPrice: raw.reproposed_price ?? null,
    resolvedAt: raw.resolved_at ?? null,
    expectedSettlementTime: raw.expected_settlement_time ?? null,
    wasDisputed: raw.was_disputed ?? null,
    extendedReview: raw.extended_review ?? null,
    wasArbitrated: raw.was_arbitrated ?? null,
    resolutionSource: raw.resolution_source ?? null,
    transactionHash: raw.transaction_hash || null,
    lastUpdatedAt: raw.last_update_timestamp ?? null,
  };
}

async function fetchJson(url, { method = "GET", json } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const headers = {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (json !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(url, {
      method,
      signal: controller.signal,
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
    });
    const text = await response.text();
    let body;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!response.ok) {
      const err = new Error(
        `HTTP ${response.status} ${response.statusText} for ${url}`,
      );
      err.status = response.status;
      err.body = body;
      throw err;
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function urlWithQuery(base, path, params) {
  const url = new URL(path, base.endsWith("/") ? base : base + "/");
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item));
      continue;
    }
    url.searchParams.set(key, String(value));
  }
  return url;
}

/** Accept "a,b", ["a","b"], or a single value; return trimmed non-empty strings. */
function toList(value) {
  if (value === undefined || value === null || value === "") return [];
  const items = Array.isArray(value) ? value : String(value).split(",");
  return items.map((item) => String(item).trim()).filter(Boolean);
}

function requireTokenId(args, toolName) {
  const tokenId = args?.token_id ?? args?.tokenId ?? args?.asset_id ?? args?.assetId;
  if (!tokenId) throw new Error(`${toolName} requires token_id (CLOB asset / outcome ID)`);
  return String(tokenId);
}

function integerOption(value, fallback, name, { min = 0 } = {}) {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min) {
    throw new Error(`${name} must be an integer >= ${min}`);
  }
  return number;
}

function eventMarketOptions(args, defaultDetail) {
  const marketDetail = args?.market_detail ?? defaultDetail;
  if (!["none", "summary", "full"].includes(marketDetail)) {
    throw new Error("market_detail must be one of: none, summary, full");
  }
  return {
    marketDetail,
    marketsLimit: integerOption(args?.markets_limit, 20, "markets_limit", { min: 1 }),
    marketsOffset: integerOption(args?.markets_offset, 0, "markets_offset"),
  };
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value, digits = 8) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function pickParams(args, allowed) {
  const out = {};
  if (!args || typeof args !== "object") return out;
  for (const key of allowed) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== "") {
      out[key] = args[key];
    }
  }
  // Official Data API aliases for condition
  if (allowed.includes("condition")) {
    if (out.condition == null && args.condition_id) out.condition = args.condition_id;
    if (out.condition == null && args.conditionId) out.condition = args.conditionId;
  }
  return out;
}

async function listMarkets(args) {
  const params = pickParams(args, LIST_MARKET_PARAMS);
  if (params.limit == null) params.limit = 10;
  const url = urlWithQuery(GAMMA, "markets", params);
  const body = await fetchJson(url);
  const markets = Array.isArray(body) ? body.map(mapMarket) : body;
  return { source: url.toString(), count: Array.isArray(markets) ? markets.length : null, markets };
}

async function getMarket(args) {
  if (args?.id) {
    const url = urlWithQuery(GAMMA, `markets/${encodeURIComponent(String(args.id))}`, {
      include_tag: args.include_tag,
    });
    const body = await fetchJson(url);
    return { source: url.toString(), market: mapMarket(body) };
  }
  if (args?.slug) {
    const url = urlWithQuery(
      GAMMA,
      `markets/slug/${encodeURIComponent(String(args.slug))}`,
      { include_tag: args.include_tag },
    );
    const body = await fetchJson(url);
    return { source: url.toString(), market: mapMarket(body) };
  }
  throw new Error("get_market requires id or slug");
}

async function getOrderBook(args) {
  const tokenId = args?.token_id ?? args?.tokenId ?? args?.asset_id ?? args?.assetId;
  if (!tokenId) throw new Error("get_order_book requires token_id (CLOB asset / outcome ID)");
  const url = urlWithQuery(CLOB, "book", { token_id: tokenId });
  const body = await fetchJson(url);
  return { source: url.toString(), orderBook: mapOrderBook(body) };
}

async function getPrices(args) {
  const tokenId = args?.token_id ?? args?.tokenId ?? args?.asset_id ?? args?.assetId;
  if (!tokenId) throw new Error("get_prices requires token_id (CLOB asset / outcome ID)");
  const buyUrl = urlWithQuery(CLOB, "price", { token_id: tokenId, side: "BUY" });
  const sellUrl = urlWithQuery(CLOB, "price", { token_id: tokenId, side: "SELL" });
  const midUrl = urlWithQuery(CLOB, "midpoint", { token_id: tokenId });
  const spreadUrl = urlWithQuery(CLOB, "spread", { token_id: tokenId });
  const lastUrl = urlWithQuery(CLOB, "last-trade-price", { token_id: tokenId });
  const [buy, sell, mid, spread, last] = await Promise.all([
    fetchJson(buyUrl),
    fetchJson(sellUrl),
    fetchJson(midUrl),
    fetchJson(spreadUrl),
    fetchJson(lastUrl),
  ]);
  return {
    sources: {
      buy: buyUrl.toString(),
      sell: sellUrl.toString(),
      midpoint: midUrl.toString(),
      spread: spreadUrl.toString(),
      lastTrade: lastUrl.toString(),
    },
    priceQuote: {
      assetId: String(tokenId),
      buyPrice: buy?.price ?? null,
      sellPrice: sell?.price ?? null,
      midpoint: mid?.mid ?? null,
      spread: spread?.spread ?? null,
      lastTradePrice: last?.price ?? null,
      lastTradeSide: last?.side ?? null,
    },
  };
}

async function listTrades(args) {
  const params = pickParams(args, TRADE_PARAMS);
  if (params.limit == null) params.limit = 10;
  const url = urlWithQuery(DATA, "trades", params);
  const body = await fetchJson(url);
  const data = Array.isArray(body?.data) ? body.data.map(mapTrade) : body?.data;
  return {
    source: url.toString(),
    trades: data,
    pagination: body?.pagination ?? null,
  };
}

// ─── v2: price history (Data API v2) ───

async function getPriceHistory(args) {
  const tokenId = requireTokenId(args, "get_price_history");
  const { interval, start, end, as_of: asOf, bucket_seconds: bucketSeconds } = args ?? {};

  // Official modes are mutually exclusive: interval | start(+end) | as_of.
  const modes = [interval != null, start != null, asOf != null].filter(Boolean).length;
  if (modes !== 1) {
    throw new Error("get_price_history requires exactly one of: interval, start, as_of");
  }
  if (end != null && start == null) {
    throw new Error("get_price_history: end requires start");
  }
  if (interval != null && !PRICE_HISTORY_INTERVALS.includes(interval)) {
    throw new Error(`get_price_history: interval must be one of ${PRICE_HISTORY_INTERVALS.join(", ")}`);
  }
  if (start != null) {
    const upper = end ?? Math.floor(Date.now() / 1000);
    if (upper < start) throw new Error("get_price_history: end must not precede start");
    if (upper - start > MAX_PRICE_HISTORY_WINDOW_SECONDS) {
      throw new Error("get_price_history: start to end must span at most 15 days; use interval for longer ranges");
    }
  }
  if (asOf != null && (bucketSeconds != null || args.cursor != null || args.limit != null)) {
    throw new Error("get_price_history: as_of cannot be combined with bucket_seconds, cursor, or limit");
  }

  const url = urlWithQuery(DATA, "prices-history", {
    token_id: tokenId,
    interval,
    start,
    end,
    as_of: asOf,
    bucket_seconds: bucketSeconds,
    limit: args.limit,
    cursor: args.cursor,
  });
  const body = await fetchJson(url);
  const points = Array.isArray(body?.data) ? body.data.map(mapPricePoint) : [];
  return {
    source: url.toString(),
    assetId: tokenId,
    count: points.length,
    points,
    pagination: body?.pagination ?? null,
  };
}

// ─── v2: events (Gamma) ───

async function listEvents(args) {
  const params = pickParams(args, LIST_EVENT_PARAMS);
  if (params.limit == null) params.limit = 10;
  // Alias the public `cursor` name onto Gamma's keyset query key.
  if (params.after_cursor == null && args?.cursor) params.after_cursor = args.cursor;
  for (const key of EVENT_MULTI_VALUE_PARAMS) {
    if (params[key] != null) params[key] = toList(params[key]);
  }
  const options = eventMarketOptions(args, "none");
  const url = urlWithQuery(GAMMA, "events/keyset", params);
  const body = await fetchJson(url);
  // Discovery calls default to no nested markets; get_event defaults to summary.
  const events = Array.isArray(body?.events) ? body.events.map((event) => mapEvent(event, options)) : [];
  return {
    source: url.toString(),
    count: events.length,
    events,
    nextCursor: body?.next_cursor ?? null,
  };
}

async function getEvent(args) {
  let path;
  if (args?.id) path = `events/${encodeURIComponent(String(args.id))}`;
  else if (args?.slug) path = `events/slug/${encodeURIComponent(String(args.slug))}`;
  else throw new Error("get_event requires id or slug");
  const options = eventMarketOptions(args, "summary");
  const url = urlWithQuery(GAMMA, path, {});
  const body = await fetchJson(url);
  return { source: url.toString(), event: mapEvent(body, options) };
}

// ─── v2: search & tags (Gamma) ───

async function searchMarkets(args) {
  const q = typeof args?.q === "string" ? args.q.trim() : "";
  if (!q) throw new Error("search_markets requires a non-empty q");
  const params = pickParams(args, SEARCH_PARAMS);
  params.q = q;
  if (params.limit_per_type == null) params.limit_per_type = 10;
  if (params.page == null) params.page = 1;
  for (const key of ["events_tag", "exclude_tag_id", "presets"]) {
    if (params[key] != null) params[key] = toList(params[key]);
  }
  const options = eventMarketOptions(args, "none");
  const url = urlWithQuery(GAMMA, "public-search", params);
  const body = await fetchJson(url);
  const events = Array.isArray(body?.events) ? body.events.map((event) => mapEvent(event, options)) : [];
  const tags = Array.isArray(body?.tags)
    ? body.tags.map((tag) => ({ ...mapTagRef(tag), eventCount: tag?.event_count ?? null }))
    : [];
  return {
    source: url.toString(),
    events,
    tags,
    pagination: {
      page: Number(params.page),
      hasMore: body?.pagination?.hasMore ?? false,
      totalResults: body?.pagination?.totalResults ?? null,
    },
  };
}

async function listTags(args) {
  const params = pickParams(args, TAG_PARAMS);
  if (params.limit == null) params.limit = 20;
  const url = urlWithQuery(GAMMA, "tags", params);
  const body = await fetchJson(url);
  const tags = Array.isArray(body) ? body.map(mapTag) : [];
  return { source: url.toString(), count: tags.length, tags };
}

// ─── v2: holders & open interest (Data API v2) ───

function requireConditionList(args, toolName, { required }) {
  const ids = toList(args?.condition ?? args?.condition_id ?? args?.conditionId);
  // Official API dedupes case-insensitively and caps at 20 distinct ids.
  // Note: `new Map(entries)` would keep the LAST casing on duplicate keys;
  // we want first-seen casing, so dedupe explicitly.
  const seen = new Map();
  for (const id of ids) {
    const key = id.toLowerCase();
    if (!seen.has(key)) seen.set(key, id);
  }
  const distinct = [...seen.values()];
  if (required && distinct.length === 0) throw new Error(`${toolName} requires condition (market conditionId)`);
  if (distinct.length > 20) throw new Error(`${toolName}: at most 20 distinct condition ids`);
  return distinct;
}

async function listHolders(args) {
  const conditions = requireConditionList(args, "list_holders", { required: true });
  const includePnl = args?.include_pnl === true;
  if (includePnl && conditions.length !== 1) {
    throw new Error("list_holders: include_pnl requires exactly one condition");
  }
  // Smaller default than the API's 100 to keep MCP responses compact.
  const limit = args?.limit ?? 20;
  if (includePnl && limit > 100) {
    throw new Error("list_holders: include_pnl supports limit at most 100");
  }
  const url = urlWithQuery(DATA, "holders", {
    condition: conditions.join(","),
    limit,
    cursor: args?.cursor,
    min_balance: args?.min_balance,
    include_pnl: includePnl ? true : undefined,
  });
  const body = await fetchJson(url);
  const outcomes = Array.isArray(body?.data) ? body.data.map(mapHolderGroup) : [];
  return {
    source: url.toString(),
    amountUnit: "shares",
    outcomes,
    pagination: body?.pagination ?? null,
  };
}

async function getOpenInterest(args) {
  const conditions = requireConditionList(args, "get_open_interest", { required: false });
  const url = urlWithQuery(DATA, "oi", {
    condition: conditions.length ? conditions.join(",") : undefined,
  });
  const body = await fetchJson(url);
  const rows = Array.isArray(body?.data) ? body.data.map(mapOpenInterest) : [];
  return { source: url.toString(), openInterest: rows };
}

// ─── v2: batch CLOB reads ───

function requireTokenIdList(args, toolName) {
  const ids = toList(args?.token_ids ?? args?.tokenIds ?? args?.asset_ids ?? args?.assetIds);
  if (ids.length === 0) throw new Error(`${toolName} requires token_ids (one or more CLOB asset IDs)`);
  return [...new Set(ids)];
}

async function getBatchPrices(args) {
  const tokenIds = requireTokenIdList(args, "get_batch_prices");
  const sides = args?.side ? [String(args.side).toUpperCase()] : ["BUY", "SELL"];
  for (const side of sides) {
    if (side !== "BUY" && side !== "SELL") throw new Error("get_batch_prices: side must be BUY or SELL");
  }
  const payload = tokenIds.flatMap((tokenId) => sides.map((side) => ({ token_id: tokenId, side })));
  const url = urlWithQuery(CLOB, "prices", {});
  const body = await fetchJson(url, { method: "POST", json: payload });
  const prices = tokenIds.map((tokenId) => ({
    assetId: tokenId,
    buyPrice: body?.[tokenId]?.BUY ?? null,
    sellPrice: body?.[tokenId]?.SELL ?? null,
  }));
  return { source: `POST ${url.toString()}`, prices };
}

async function getBatchOrderBooks(args) {
  const tokenIds = requireTokenIdList(args, "get_batch_order_books");
  const url = urlWithQuery(CLOB, "books", {});
  const body = await fetchJson(url, {
    method: "POST",
    json: tokenIds.map((tokenId) => ({ token_id: tokenId })),
  });
  const orderBooks = Array.isArray(body) ? body.map(mapOrderBook) : [];
  return { source: `POST ${url.toString()}`, count: orderBooks.length, orderBooks };
}

// ─── v3: resolution, order-book summary, event taker volume ───

async function getResolutions(args) {
  const conditions = toList(args?.condition ?? args?.condition_id ?? args?.conditionId);
  const eventIds = toList(args?.event_id ?? args?.eventId);
  const questionId = args?.question_id ?? args?.questionId;
  const selectors = [conditions.length > 0, eventIds.length > 0, Boolean(questionId)].filter(Boolean).length;
  if (selectors !== 1) {
    throw new Error("get_resolutions requires exactly one selector: condition, event_id, or question_id");
  }
  if (conditions.length > 20 || eventIds.length > 20) {
    throw new Error("get_resolutions: at most 20 condition or event ids");
  }
  const url = urlWithQuery(DATA, "resolutions", {
    condition: conditions.length ? conditions.join(",") : undefined,
    event_id: eventIds.length ? eventIds.join(",") : undefined,
    question_id: questionId || undefined,
  });
  const body = await fetchJson(url);
  const resolutions = Array.isArray(body?.data) ? body.data.map(mapResolution) : [];
  return { source: url.toString(), count: resolutions.length, resolutions };
}

function summarizeBookSide(levels, predicate) {
  let shares = 0;
  let usdc = 0;
  let count = 0;
  for (const level of levels) {
    const price = finiteNumber(level?.price);
    const size = finiteNumber(level?.size);
    if (price == null || size == null || !predicate(price)) continue;
    shares += size;
    usdc += price * size;
    count += 1;
  }
  return { shares: round(shares), usdc: round(usdc), levels: count };
}

async function getOrderBookSummary(args) {
  const { source, orderBook } = await getOrderBook(args);
  const percentages = (args?.depth_percent == null ? [1, 5] : toList(args.depth_percent)).map(Number);
  if (percentages.length === 0 || percentages.some((p) => !Number.isFinite(p) || p <= 0 || p > 100)) {
    throw new Error("get_order_book_summary: depth_percent values must be numbers > 0 and <= 100");
  }

  const bids = (orderBook.bids ?? [])
    .map((level) => ({ ...level, numericPrice: finiteNumber(level?.price) }))
    .filter((level) => level.numericPrice != null);
  const asks = (orderBook.asks ?? [])
    .map((level) => ({ ...level, numericPrice: finiteNumber(level?.price) }))
    .filter((level) => level.numericPrice != null);
  // Compute best levels by price; the API's array order is not a contract here.
  const bestBidLevel = bids.reduce((best, level) => !best || level.numericPrice > best.numericPrice ? level : best, null);
  const bestAskLevel = asks.reduce((best, level) => !best || level.numericPrice < best.numericPrice ? level : best, null);
  const bestBid = bestBidLevel?.numericPrice ?? null;
  const bestAsk = bestAskLevel?.numericPrice ?? null;
  const midpoint = bestBid != null && bestAsk != null ? (bestBid + bestAsk) / 2 : null;
  const spread = midpoint == null ? null : bestAsk - bestBid;

  const depth = midpoint == null || midpoint <= 0 ? [] : percentages.map((percent) => {
    const bid = summarizeBookSide(bids, (price) => price >= midpoint * (1 - percent / 100));
    const ask = summarizeBookSide(asks, (price) => price <= midpoint * (1 + percent / 100));
    const denominator = bid.usdc + ask.usdc;
    return {
      percent,
      bidShares: bid.shares,
      bidUsdc: bid.usdc,
      bidLevels: bid.levels,
      askShares: ask.shares,
      askUsdc: ask.usdc,
      askLevels: ask.levels,
      imbalance: denominator > 0 ? round((bid.usdc - ask.usdc) / denominator, 6) : null,
    };
  });

  return {
    source,
    assetId: orderBook.assetId,
    timestamp: orderBook.timestamp,
    // These are plugin-computed metrics, not fields returned by Polymarket.
    derived: true,
    bestBid,
    bestAsk,
    midpoint: midpoint == null ? null : round(midpoint),
    spread: spread == null ? null : round(spread),
    spreadPercent: midpoint ? round((spread / midpoint) * 100, 6) : null,
    depth,
    tickSize: orderBook.tickSize,
    minOrderSize: orderBook.minOrderSize,
    lastTradePrice: orderBook.lastTradePrice,
  };
}

async function getLiveVolume(args) {
  const eventIds = toList(args?.event_id ?? args?.eventId);
  if (eventIds.length === 0) throw new Error("get_live_volume requires event_id (one or more Gamma event IDs)");
  const url = urlWithQuery(DATA, "live-volume", { event_id: eventIds.join(",") });
  const body = await fetchJson(url);
  const rows = Array.isArray(body?.data?.conditions) ? body.data.conditions : [];
  const markets = rows.map((row) => ({
    conditionId: row.condition_id || null,
    takerVolumeShares: row.taker_volume ?? null,
  }));
  const limit = integerOption(args?.limit, 20, "limit", { min: 1 });
  return {
    source: url.toString(),
    unit: "shares",
    metric: "cumulative taker volume",
    takerVolumeTotalShares: body?.data?.taker_volume_total ?? null,
    markets: markets.slice(0, limit),
    marketsTotal: markets.length,
    marketsTruncated: markets.length > limit,
  };
}

const TOOLS = [
  {
    name: "list_markets",
    description:
      "List Polymarket markets from the official Gamma API (GET https://gamma-api.polymarket.com/markets). Returns shaped Market objects, including outcomes with asset IDs needed for prices, books, and trades. Public, no auth. Default limit is 10 if omitted. Official docs: omitted or closed=false returns open markets; closed=true returns closed markets.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 0, description: "Official Gamma limit query parameter." },
        offset: { type: "integer", minimum: 0, description: "Official Gamma offset query parameter." },
        order: { type: "string", description: "Official Gamma order: comma-separated fields to order by." },
        ascending: { type: "boolean", description: "Official Gamma ascending flag." },
        closed: {
          description: "Official closed filter. Omitted or false: open markets; true: closed; any requires an identifier lookup.",
        },
        id: { description: "Official id filter (market id or list)." },
        slug: { description: "Official slug filter." },
        condition_ids: { description: "Official condition_ids filter." },
        clob_token_ids: { description: "Official clob_token_ids filter." },
        tag_id: { description: "Official tag_id filter." },
        related_tags: { type: "boolean", description: "Official related_tags flag." },
        include_tag: { type: "boolean", description: "Official include_tag flag." },
        liquidity_num_min: { type: "number" },
        liquidity_num_max: { type: "number" },
        volume_num_min: { type: "number" },
        volume_num_max: { type: "number" },
        start_date_min: { type: "string" },
        start_date_max: { type: "string" },
        end_date_min: { type: "string" },
        end_date_max: { type: "string" },
      },
    },
  },
  {
    name: "get_market",
    description:
      "Fetch one market from the official Gamma API: GET /markets/{id} or GET /markets/slug/{slug}. Returns a shaped Market with outcomes and asset IDs. Public, no auth. Provide id or slug.",
    inputSchema: {
      type: "object",
      properties: {
        id: { description: "Gamma market id (path on GET /markets/{id})." },
        slug: { description: "Market slug (path on GET /markets/slug/{slug})." },
        include_tag: { type: "boolean", description: "Official include_tag query flag." },
      },
    },
  },
  {
    name: "get_order_book",
    description:
      "Fetch the official CLOB order book for one outcome token (GET https://clob.polymarket.com/book?token_id=). Returns bids, asks, tick size, min size, and last trade price. token_id is the outcome asset ID from Market.outcomes[].assetId. Public, no auth (OpenAPI security: []).",
    inputSchema: {
      type: "object",
      required: ["token_id"],
      properties: {
        token_id: {
          type: "string",
          description: "Required. CLOB token / position ID (asset ID) for one market outcome.",
        },
      },
    },
  },
  {
    name: "get_prices",
    description:
      "Fetch live official CLOB prices for one outcome token: GET /price?side=BUY, GET /price?side=SELL, GET /midpoint, GET /spread, and GET /last-trade-price. Returns a PriceQuote. token_id is Market.outcomes[].assetId. Public, no auth. Does not recommend trades.",
    inputSchema: {
      type: "object",
      required: ["token_id"],
      properties: {
        token_id: {
          type: "string",
          description: "Required. CLOB token / position ID (asset ID) for one market outcome.",
        },
      },
    },
  },
  {
    name: "list_trades",
    description:
      "List recent public trades from the official Data API v2 (GET https://data-api.polymarket.com/v2/trades). Filter by condition, event_id, or user; paginate with cursor from pagination.next_cursor. Returns shaped Trade rows plus the official pagination envelope. Public; official docs: no API key or authentication is required. Default limit is 10 if omitted.",
    inputSchema: {
      type: "object",
      properties: {
        condition: {
          type: "string",
          description: "Condition id(s), comma-separated, at most 20. Aliases: condition_id, conditionId.",
        },
        condition_id: { type: "string", description: "Alias for condition." },
        event_id: {
          type: "string",
          description: "Event id(s), comma-separated, at most 20 (Gamma event ids).",
        },
        user: { type: "string", description: "Wallet address to filter by; omit for market/event/global feed." },
        side: { type: "string", description: "BUY or SELL." },
        limit: { type: "integer", description: "Page size for the first page. After a cursor, the cursor's page size wins." },
        cursor: { type: "string", description: "Opaque pagination.next_cursor from a prior page." },
        taker_only: { type: "boolean" },
        filter_type: { type: "string", description: "Official filter_type: CASH or TOKENS; defaults on the API to TOKENS." },
        filter_amount: { type: "number", description: "Official minimum trade size." },
        start: { type: "integer", description: "Window start, epoch seconds; honored on the user shape only." },
        end: { type: "integer", description: "Window end, epoch seconds; honored on the user shape only." },
      },
    },
  },
  {
    name: "get_price_history",
    description:
      "Fetch historical prices for one outcome token from the official Data API v2 (GET https://data-api.polymarket.com/v2/prices-history). Use exactly one mode: interval (relative window), start/end (absolute window, at most 15 days), or as_of (single price at an instant). Each point has timestamp (epoch seconds), ISO time, and price (implied probability 0–1). token_id is Market.outcomes[].assetId. Public, no auth.",
    inputSchema: {
      type: "object",
      required: ["token_id"],
      properties: {
        token_id: { type: "string", description: "Required. Outcome asset ID (Market.outcomes[].assetId)." },
        interval: {
          type: "string",
          enum: PRICE_HISTORY_INTERVALS,
          description: "Relative window: max, 1m (month), 1w, 1d, 6h, 1h. Exclusive with start and as_of.",
        },
        start: { type: "integer", description: "Window start, epoch seconds. Exclusive with interval and as_of." },
        end: { type: "integer", description: "Window end, epoch seconds; requires start. start to end must span at most 15 days." },
        as_of: { type: "integer", description: "Epoch seconds; returns the price at that instant. Exclusive with other modes." },
        bucket_seconds: {
          type: "integer",
          minimum: 60,
          maximum: 86400,
          description: "Point spacing in seconds. Minimum 600 for interval max/1m, 300 for 1w, otherwise 60.",
        },
        limit: { type: "integer", maximum: 10000, description: "Max points per page." },
        cursor: { type: "string", description: "pagination.next_cursor from a prior page." },
      },
    },
  },
  {
    name: "list_events",
    description:
      "List Polymarket events from the official Gamma API (GET https://gamma-api.polymarket.com/events/keyset). An event groups related markets, e.g. one election with a market per candidate. By default events do NOT include nested markets (market_detail=none); use get_event for details, or set market_detail explicitly. Paginate with nextCursor. Public, no auth. Default limit 10.",
    inputSchema: {
      type: "object",
      properties: {
        market_detail: { type: "string", enum: ["none", "summary", "full"], description: "Nested market detail per event. Default none for discovery." },
        markets_limit: { type: "integer", minimum: 1, description: "Max markets per event for summary/full. Default 20." },
        markets_offset: { type: "integer", minimum: 0, description: "Market offset within each event. Default 0." },
        limit: { type: "integer", minimum: 1, description: "Page size." },
        cursor: { type: "string", description: "nextCursor from a prior page (sent as after_cursor)." },
        closed: { description: "false (default on API) for open events, true for closed, or \"any\"." },
        order: { type: "string", description: "Field to order by, e.g. volume24hr, volume, liquidity, startDate, endDate." },
        ascending: { type: "boolean" },
        title_search: { type: "string", description: "Substring match on event title." },
        tag_id: { description: "Tag id or list (see list_tags)." },
        tag_slug: { type: "string", description: "Tag slug, e.g. politics, crypto, sports." },
        exclude_tag_id: { description: "Tag id or list to exclude." },
        id: { description: "Event id or list." },
        slug: { description: "Event slug or list." },
        featured: { type: "boolean" },
        ended: { type: "boolean" },
        volume_min: { type: "number" },
        volume_max: { type: "number" },
        liquidity_min: { type: "number" },
        liquidity_max: { type: "number" },
        start_date_min: { type: "string", description: "ISO 8601 datetime." },
        start_date_max: { type: "string", description: "ISO 8601 datetime." },
        end_date_min: { type: "string", description: "ISO 8601 datetime." },
        end_date_max: { type: "string", description: "ISO 8601 datetime." },
      },
    },
  },
  {
    name: "get_event",
    description:
      "Fetch one event from the official Gamma API: GET /events/{id} or GET /events/slug/{slug}. By default returns up to 20 summary markets (question, conditionId, outcomes with asset IDs) without long descriptions. Use market_detail=full for complete markets, or none for event metadata only. markets_offset paginates large events. Public, no auth. Provide id or slug.",
    inputSchema: {
      type: "object",
      properties: {
        id: { description: "Gamma event id." },
        slug: { description: "Event slug, as in polymarket.com/event/{slug}." },
        market_detail: { type: "string", enum: ["none", "summary", "full"], description: "Default summary: compact markets without descriptions." },
        markets_limit: { type: "integer", minimum: 1, description: "Max nested markets for summary/full. Default 20." },
        markets_offset: { type: "integer", minimum: 0, description: "Nested market offset. Default 0." },
      },
    },
  },
  {
    name: "search_markets",
    description:
      "Keyword search over Polymarket events and tags via the official Gamma API (GET https://gamma-api.polymarket.com/public-search). Use this to discover markets by topic when no slug or id is known. Events default to market_detail=none; call get_event on a result for its markets. Page numbers start at 1. Public, no auth.",
    inputSchema: {
      type: "object",
      required: ["q"],
      properties: {
        q: { type: "string", description: "Required. Search text." },
        market_detail: { type: "string", enum: ["none", "summary", "full"], description: "Nested market detail per event. Default none." },
        markets_limit: { type: "integer", minimum: 1, description: "Max markets per event for summary/full. Default 20." },
        markets_offset: { type: "integer", minimum: 0, description: "Market offset within each event. Default 0." },
        limit_per_type: { type: "integer", minimum: 1, description: "Results per type (events, tags). Default 10." },
        page: { type: "integer", minimum: 1, description: "1-based page number. Default 1." },
        sort: { type: "string", description: "Official sort field." },
        ascending: { type: "boolean" },
        events_status: { type: "string", description: "Event status filter, e.g. active." },
        events_tag: { description: "Tag slug or list to restrict events." },
        exclude_tag_id: { description: "Tag id or list to exclude." },
        keep_closed_markets: { type: "integer", description: "Official flag (0 or 1): keep closed markets inside returned events." },
        search_tags: { type: "boolean", description: "Also search tags." },
        recurrence: { type: "string", enum: ["daily", "weekly", "monthly"] },
      },
    },
  },
  {
    name: "list_tags",
    description:
      "List Polymarket tags (categories such as Politics, Crypto, Sports) from the official Gamma API (GET https://gamma-api.polymarket.com/tags). Use the returned id or slug with list_events tag_id / tag_slug. Public, no auth. Default limit 20, max 100.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 100 },
        offset: { type: "integer", minimum: 0 },
        order: { type: "string" },
        ascending: { type: "boolean" },
        is_carousel: { type: "boolean", description: "Only tags shown in the site carousel." },
      },
    },
  },
  {
    name: "list_holders",
    description:
      "List top holders per outcome for one or more markets from the official Data API v2 (GET https://data-api.polymarket.com/v2/holders). Holders are public wallets ordered by holding size; amount is in shares. include_pnl adds entry cost, current value, and PnL (requires exactly one condition, limit ≤ 100). Public, no auth. Default limit 20 per outcome. Do not use to profile or target individuals.",
    inputSchema: {
      type: "object",
      required: ["condition"],
      properties: {
        condition: {
          description: "Required. Market conditionId, or comma-separated list / array of at most 20. Aliases: condition_id, conditionId.",
        },
        limit: { type: "integer", minimum: 1, maximum: 1000, description: "Holders per outcome. Default 20." },
        cursor: { type: "string", description: "pagination.next_cursor from a prior page." },
        min_balance: { type: "number", minimum: 0, description: "Minimum holding in shares." },
        include_pnl: { type: "boolean", description: "Include position economics; one condition only." },
      },
    },
  },
  {
    name: "get_open_interest",
    description:
      "Fetch open interest (total value of outstanding positions, in USDC) from the official Data API v2 (GET https://data-api.polymarket.com/v2/oi). Pass condition for specific markets, or omit for the platform-wide total (returned with scope \"global\"). A missing row means the market is not served. Public, no auth.",
    inputSchema: {
      type: "object",
      properties: {
        condition: {
          description: "Market conditionId, or comma-separated list / array of at most 20. Omit for the global total.",
        },
      },
    },
  },
  {
    name: "get_batch_prices",
    description:
      "Fetch live buy and sell prices for many outcome tokens in one request from the official CLOB (POST https://clob.polymarket.com/prices). Use instead of calling get_prices repeatedly. Public read, no auth.",
    inputSchema: {
      type: "object",
      required: ["token_ids"],
      properties: {
        token_ids: {
          description: "Required. Outcome asset IDs: array or comma-separated string.",
        },
        side: { type: "string", enum: ["BUY", "SELL"], description: "Only one side. Omit for both." },
      },
    },
  },
  {
    name: "get_batch_order_books",
    description:
      "Fetch order books for many outcome tokens in one request from the official CLOB (POST https://clob.polymarket.com/books). Each book has the same shape as get_order_book. Public read, no auth.",
    inputSchema: {
      type: "object",
      required: ["token_ids"],
      properties: {
        token_ids: {
          description: "Required. Outcome asset IDs: array or comma-separated string.",
        },
      },
    },
  },
  {
    name: "get_resolutions",
    description:
      "Fetch market resolution lifecycle and final outcomes from the official Data API v2 (GET https://data-api.polymarket.com/v2/resolutions). Use exactly one selector: condition, event_id, or question_id. winningOutcomeIndex is set only for a resolved binary market with an unambiguous 1/0 payout; null means no safe winner to report. Never announce a winner from proposed prices or while disputed/review is ongoing. Public, no auth.",
    inputSchema: {
      type: "object",
      properties: {
        condition: { description: "Market conditionId or list of at most 20. Aliases: condition_id, conditionId." },
        event_id: { description: "Gamma event id or list of at most 20. Alias: eventId." },
        question_id: { type: "string", description: "Oracle question id. Alias: questionId." },
      },
    },
  },
  {
    name: "get_order_book_summary",
    description:
      "Compute liquidity metrics from the official CLOB order book for one outcome token: best bid/ask, midpoint, spread, and bid/ask depth and imbalance within percentage bands around midpoint. These are plugin-computed metrics, not official fields, and are not trade recommendations. Useful for assessing execution cost without returning every book level. Public, no auth.",
    inputSchema: {
      type: "object",
      required: ["token_id"],
      properties: {
        token_id: { type: "string", description: "Required. Outcome asset ID (Market.outcomes[].assetId)." },
        depth_percent: {
          description: "Percentage bands around midpoint, e.g. [1,5] or \"1,5\". Values >0 and <=100. Default [1,5].",
        },
      },
    },
  },
  {
    name: "get_live_volume",
    description:
      "Fetch cumulative taker volume by market for one or more events from the official Data API v2 (GET https://data-api.polymarket.com/v2/live-volume). Values are in shares, ordered by taker volume descending. This is cumulative taker volume, not necessarily 24h activity or a real-time rate. Public, no auth. Default returns 20 markets with truncation metadata.",
    inputSchema: {
      type: "object",
      required: ["event_id"],
      properties: {
        event_id: { description: "Required. Gamma event id or list. Alias: eventId." },
        limit: { type: "integer", minimum: 1, description: "Max market rows returned locally. Default 20." },
      },
    },
  },
];

const TOOL_HANDLERS = {
  list_markets: listMarkets,
  get_market: getMarket,
  get_order_book: getOrderBook,
  get_prices: getPrices,
  list_trades: listTrades,
  get_price_history: getPriceHistory,
  list_events: listEvents,
  get_event: getEvent,
  search_markets: searchMarkets,
  list_tags: listTags,
  list_holders: listHolders,
  get_open_interest: getOpenInterest,
  get_batch_prices: getBatchPrices,
  get_batch_order_books: getBatchOrderBooks,
  get_resolutions: getResolutions,
  get_order_book_summary: getOrderBookSummary,
  get_live_volume: getLiveVolume,
};

function ok(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id, error };
}

function toolResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

async function handleRequest(message) {
  const { id, method, params } = message;
  if (method === "initialize") {
    return ok(id, {
      protocolVersion: PROTOCOL_VERSION,
      serverInfo: { name: "polymarket-data", version: VERSION },
      capabilities: { tools: {} },
    });
  }
  if (method === "ping") {
    return ok(id, {});
  }
  if (method === "tools/list") {
    return ok(id, { tools: TOOLS });
  }
  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments ?? {};
    const handler = TOOL_HANDLERS[name];
    if (!handler) {
      return ok(id, toolResult({ error: `Unknown tool: ${name}` }, true));
    }
    try {
      const result = await handler(args);
      return ok(id, toolResult(result, false));
    } catch (err) {
      return ok(
        id,
        toolResult(
          {
            error: err.message || String(err),
            status: err.status ?? null,
            body: err.body ?? null,
          },
          true,
        ),
      );
    }
  }
  if (typeof id !== "undefined") {
    return rpcError(id, -32601, `Method not found: ${method}`);
  }
  return null;
}

async function main() {
  process.stdin.setEncoding("utf8");
  let buffer = "";
  process.stdin.on("data", async (chunk) => {
    buffer += chunk;
    // MCP stdio: newline-delimited JSON-RPC. Process complete lines only.
    const parts = buffer.split("\n");
    buffer = parts.pop() ?? "";
    for (const line of parts) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        process.stdout.write(
          JSON.stringify(rpcError(null, -32700, "Parse error")) + "\n",
        );
        continue;
      }
      if (message.method && typeof message.id === "undefined") {
        // Notification; no response. initialized is a no-op.
        continue;
      }
      try {
        const response = await handleRequest(message);
        if (response) process.stdout.write(JSON.stringify(response) + "\n");
      } catch (err) {
        process.stdout.write(
          JSON.stringify(
            rpcError(message.id ?? null, -32603, err.message || String(err)),
          ) + "\n",
        );
      }
    }
  });
  process.stdin.on("end", () => process.exit(0));
}

// Only start stdio when run directly, so tests can import the handlers.
// Compare resolved real paths: mcp.json may launch via a symlinked plugin root.
function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) main();

export {
  TOOLS,
  TOOL_HANDLERS,
  handleRequest,
  mapEvent,
  mapHolder,
  mapOpenInterest,
  mapPricePoint,
  toList,
  urlWithQuery,
};
