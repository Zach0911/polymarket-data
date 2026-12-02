# polymarket-data

English | [简体中文](README.zh-CN.md)

Cursor/Agent Plugin for AI-assisted prediction-market research using **official Polymarket public data**: keyword search, events and categories, market listings, prices and order books, liquidity metrics, price history, resolution outcomes, top holders, open interest, taker volume, and recent trades.

It provides data and clearly defined derived metrics for investment research. It does not place orders, submit bets, manage wallets, issue buy/sell instructions, or promise returns. Final decisions remain with the user.

**This is an unofficial plugin. It is not developed or endorsed by Polymarket.** No Polymarket account or API key is required. The MCP server runs on Node.js 18+ and has no npm dependencies.

**Current version: v0.3.0** · 17 MCP tools · Offline tests **35/35** · Live prove **22/22** (2026-12-01) · [Test report](docs/test-report-v0.3.0.md)

Official API surfaces used:

- Gamma API: `https://gamma-api.polymarket.com` — market catalog and metadata
- CLOB API: `https://clob.polymarket.com` — prices and order books
- Data API v2: `https://data-api.polymarket.com/v2` — public trade feed, price history, holders, open interest, resolutions, taker volume

Sources: [Polymarket API](https://docs.polymarket.com/getting-started/api), [Discover Markets](https://docs.polymarket.com/market-data/discover-markets), [Prices and Order Books](https://docs.polymarket.com/market-data/prices-order-books), [Data API v2](https://docs.polymarket.com/api-reference/data-api/overview).

## Typical workflow

1. **Discover**: `search_markets` with `q`, or `list_events` with a tag, date, or volume filter.
2. **Inspect**: `get_event` returns up to 20 summary markets by default. Pick a market from `markets`.
3. **Analyze price and liquidity**: use the outcome's `outcomes[].assetId` with `get_prices`, `get_price_history`, and `get_order_book_summary`.
4. **Analyze activity**: use the market's `conditionId` with `list_trades`, `list_holders`, and `get_open_interest`.
5. **Check the final result**: use `get_resolutions` with `condition` or `event_id`. Only `winningOutcomeIndex` 0 or 1 identifies an unambiguous binary winner.

## Domain types
- `Market = { id, slug, question, conditionId, version, active, closed, archived, acceptingOrders, enableOrderBook, startDate, endDate, volume, volume24hr, liquidity, description, resolutionSource, umaResolutionStatus, outcomes: Outcome[], events: EventRef[], assetIdSource }`
- `Outcome = { label, price, assetId }` — label and price come from official `outcomes` / `outcomePrices` (JSON-encoded strings, combined by index); `assetId` is `positionIds[i]` when `version` is `v2`, or parsed `clobTokenIds[i]` when `version` is `v1`
- `EventRef = { id, slug, title }`
- `OrderBook = { market, assetId, timestamp, hash, bids: OrderBookLevel[], asks: OrderBookLevel[], minOrderSize, tickSize, negRisk, lastTradePrice }`
- `OrderBookLevel = { price, size }`
- `PriceQuote = { assetId, buyPrice, sellPrice, midpoint, spread, lastTradePrice, lastTradeSide }` — `buyPrice` / `sellPrice` are the official `price` fields from `GET /price?side=BUY` and `GET /price?side=SELL`
- `Trade = { proxyWallet, side, tokenId, conditionId, size, price, timestamp, transactionHash, title, slug, eventSlug, outcome, outcomeIndex }`
- `TradePage = { trades: Trade[], pagination: { limit, offset, has_more, next_cursor } }`
- `Event = { id, slug, title, description, resolutionSource, category, active, closed, archived, featured, startDate, endDate, closedTime, volume, volume24hr, volume1wk, volume1mo, liquidity, openInterest, commentCount, negRisk, tags: TagRef[], markets: Market[] }` — an event groups related markets (e.g. one election, one market per candidate)
- `TagRef = { id, label, slug }`
- `Tag = { ...TagRef, activeEventsCount, isCarousel }`
- `PricePoint = { timestamp, time, price, resolutionSeconds }` — `timestamp` is epoch seconds, `time` its ISO 8601 form; `price` is implied probability 0–1; `resolutionSeconds` is the bucket width
- `HolderGroup = { assetId, holders: Holder[] }`; `Holder = { wallet, assetId, outcomeIndex, amount, name, pseudonym, displayUsernamePublic, verified, avgPrice?, entryCostUsdc?, currentPrice?, currentValue?, realizedPnl?, unrealizedPnl?, totalPnl? }` — `amount` is in shares; PnL fields appear only with `include_pnl`
- `OpenInterestRow = { conditionId, scope, valueUsdc }` — the platform-wide row has `conditionId: null` and `scope: "global"`
- `BatchPrice = { assetId, buyPrice, sellPrice }`
- `Resolution = { conditionId, questionId, marketType, status, payouts, winningOutcomeIndex, price, proposedPrice, reproposedPrice, resolvedAt, expectedSettlementTime, wasDisputed, extendedReview, wasArbitrated, resolutionSource, transactionHash, lastUpdatedAt }`
- Event responses also include `marketsTotal`, `marketsReturned`, `marketsTruncated`; nested markets depend on `market_detail` (see below).

## Tools

| Tool | Official endpoints | Returns |
| --- | --- | --- |
| `list_markets` | `GET https://gamma-api.polymarket.com/markets` | `{ source, count, markets: Market[] }` |
| `get_market` | `GET /markets/{id}` or `GET /markets/slug/{slug}` | `{ source, market: Market }` |
| `get_order_book` | `GET https://clob.polymarket.com/book?token_id=` | `{ source, orderBook: OrderBook }` |
| `get_prices` | `GET /price?side=BUY`, `GET /price?side=SELL`, `GET /midpoint`, `GET /spread`, `GET /last-trade-price` | `{ sources, priceQuote: PriceQuote }` |
| `list_trades` | `GET https://data-api.polymarket.com/v2/trades` | `{ source, trades: Trade[], pagination }` |
| `get_price_history` | `GET https://data-api.polymarket.com/v2/prices-history?token_id=` | `{ source, assetId, count, points: PricePoint[], pagination }` |
| `list_events` | `GET https://gamma-api.polymarket.com/events/keyset` | `{ source, count, events: Event[], nextCursor }` |
| `get_event` | `GET /events/{id}` or `GET /events/slug/{slug}` | `{ source, event: Event }` |
| `search_markets` | `GET https://gamma-api.polymarket.com/public-search?q=` | `{ source, events: Event[], tags, pagination }` |
| `list_tags` | `GET https://gamma-api.polymarket.com/tags` | `{ source, count, tags: Tag[] }` |
| `list_holders` | `GET https://data-api.polymarket.com/v2/holders?condition=` | `{ source, amountUnit: "shares", outcomes: HolderGroup[], pagination }` |
| `get_open_interest` | `GET https://data-api.polymarket.com/v2/oi` | `{ source, openInterest: OpenInterestRow[] }` |
| `get_batch_prices` | `POST https://clob.polymarket.com/prices` | `{ source, prices: BatchPrice[] }` |
| `get_batch_order_books` | `POST https://clob.polymarket.com/books` | `{ source, count, orderBooks: OrderBook[] }` |
| `get_resolutions` | `GET https://data-api.polymarket.com/v2/resolutions` | `{ source, count, resolutions: Resolution[] }` |
| `get_order_book_summary` | `GET https://clob.polymarket.com/book?token_id=` | `{ source, assetId, bestBid, bestAsk, midpoint, spread, spreadPercent, depth, ... }` |
| `get_live_volume` | `GET https://data-api.polymarket.com/v2/live-volume?event_id=` | `{ source, unit, metric, takerVolumeTotalShares, markets, marketsTotal, marketsTruncated }` |

Notes:

- `get_price_history` takes exactly one mode: `interval` (`max`, `1m`, `1w`, `1d`, `6h`, `1h`), or `start`/`end` epoch seconds spanning at most 15 days, or `as_of`.
- `get_batch_prices` and `get_batch_order_books` use **POST** for batch reads. They are read-only; no orders are created.
- Multi-value query parameters differ by API: Gamma repeats the key (`tag_id=2&tag_id=21`), Data API joins with commas (`condition=0x…,0x…`).
- v0.2.0 added nine tools (search, events, tags, history, holders, open interest, batch reads). v0.3.0 adds resolutions, order-book summaries, and event taker volume. Interface details were cross-checked against the official `@polymarket/client` 0.20.1 and `@polymarket/bindings` 0.18.2 SDK sources; see `docs/`.

### v0.3.0 event response change

To prevent very large responses (one sports event can contain hundreds of markets), `list_events` and `search_markets` now default to `market_detail=none`. `get_event` defaults to `market_detail=summary` and 20 markets. Use `market_detail=full` for complete market fields, and `markets_limit` / `markets_offset` to paginate; `full` is also limited to 20 unless you override it. Responses include `marketsTotal`, `marketsReturned`, and `marketsTruncated`.

Summary markets retain `outcomes[].assetId` for follow-up price, book, and history calls, but omit long descriptions.

`get_order_book_summary` returns plugin-computed metrics, not official fields. Depth uses bands around midpoint; imbalance is `(bidUsdc - askUsdc) / (bidUsdc + askUsdc)`. `get_live_volume` reports cumulative taker volume in shares, not a verified 24h rate. `get_resolutions.winningOutcomeIndex` is set only for resolved binary markets with an all-or-nothing payout (one side positive, the other zero); scaled payouts such as `0/1000000` are supported. Equal or both-nonzero payouts return `null`.

## Authentication

**No account or API key is required** for these tools.

- [API](https://docs.polymarket.com/getting-started/api): "Public market data is available without credentials."
- [Discover Markets](https://docs.polymarket.com/market-data/discover-markets): "This data is public and does not require authentication."
- Gamma list/get market OpenAPI: `security: []`
- CLOB get order book OpenAPI: `security: []`
- [Data API v2](https://docs.polymarket.com/api-reference/data-api/overview): "No API key or authentication is required."

CLOB L1/L2 credentials are documented only for private CLOB requests (orders and account data). This plugin does not wrap those endpoints.

## Project status

This is an unofficial open-source project maintained by Zach0911 and released under the [MIT License](LICENSE). It is not developed or endorsed by Polymarket and has not been submitted to Cursor Marketplace or cursor.directory.

The plugin reads public Polymarket data only. It does not require or accept Polymarket credentials, private keys, or wallet authentication.

## Install (Cursor IDE)

This is an Agent Plugin with a root `plugin.json`, `mcp.json`, and `skills/` directory. Use a local copy for installation. Entering only a git URL in the IDE is not documented as a verified first-class installation path.

1. Install Node.js 18 or later and check it with `node --version`. No `npm install` is needed.
2. Make sure this machine can reach `gamma-api.polymarket.com`, `clob.polymarket.com`, and `data-api.polymarket.com`. These hosts are not reachable directly from mainland China, so a proxy is required. Node's `fetch` does **not** follow the OS system proxy, so use a TUN / enhanced-mode VPN (system-wide at the network layer) rather than a browser-only or system-proxy-only setup.
3. Clone this repository into a normal workspace:

   ```bash
   git clone https://github.com/Zach0911/polymarket-data.git
   ```

4. Copy the cloned plugin directory to `~/.cursor/plugins/local/polymarket-data`. This must be a real copy; do not symlink the directory from outside `~/.cursor/plugins/local`, because Cursor skips such symlinks.
5. Restart Cursor, or run `Developer: Reload Window`.
6. Open Customize and confirm that the `polymarket-data` skill and MCP server appear.

The included `mcp.json` intentionally uses `${CURSOR_PLUGIN_ROOT}` for both the server path and working directory. Do not replace it with `${PLUGIN_ROOT}`; Cursor's current documentation does not expand `${PLUGIN_ROOT}` in `mcp.json`.

### Known local-install limitations

- Grok Bot does not load plugins from `~/.cursor/plugins/local`; it loads plugins from the Cursor dashboard/marketplace only.
- Hosted Cloud Agents do not read the local plugin directory on your machine.
- An enterprise plan may disable **Allow Local Plugin Imports**. When disabled, Cursor skips the local plugin directory.
- If a marketplace plugin with the same name is also installed, Cursor may load both copies.

## Verification snapshot

The files in `prove-evidence/` preserve the local prove run from **2026-12-01 22:18 (Asia/Shanghai)**, started at `2026-12-01T14:18:21.949Z`. MCP initialization, tool discovery, and live calls for all **seventeen** v0.3.0 tools passed (including the thinner event defaults, open/closed resolutions, order-book summary, and live volume). See `docs/test-report-v0.3.0.md` for the full report.

`scripts/prove-local.mjs` repeats the live MCP calls and overwrites the evidence files. `scripts/validate-schema.py` validates the two manifests against schemas in `/tmp/agent-plugin-schemas` and requires the Python `jsonschema` package.

## Tests

```bash
node --test tests/*.test.mjs
```

Offline tests mock `fetch` and need no network. They check request URLs and methods, parameter validation, response field mapping, event-size budgets, and resolution/order-book edge cases. Current result: **35/35 passed**. Live MCP verification: **22/22 passed**; see [the v0.3.0 test report](docs/test-report-v0.3.0.md).

## Layout

```
plugin.json
LICENSE
mcp.json
server.mjs
skills/polymarket-data/SKILL.md
docs/
tests/
prove-evidence/
scripts/
README.md
README.zh-CN.md
```
