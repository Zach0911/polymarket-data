#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP server for official Polymarket public live data.
 * Official bases:
 *   Gamma  https://gamma-api.polymarket.com
 *   CLOB   https://clob.polymarket.com
 *   Data   https://data-api.polymarket.com/v2
 * No order placement, wallet auth, or trade advice.
 */

const VERSION = "0.1.0";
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

async function fetchJson(url, { method = "GET" } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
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
    url.searchParams.set(key, String(value));
  }
  return url;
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
];

const TOOL_HANDLERS = {
  list_markets: listMarkets,
  get_market: getMarket,
  get_order_book: getOrderBook,
  get_prices: getPrices,
  list_trades: listTrades,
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

main();
