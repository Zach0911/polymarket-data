# polymarket-data

English | [简体中文](README.zh-CN.md)

Cursor/Agent Plugin that queries **official Polymarket public live data** only: market listings, prices and order books, and recent trades.

It is data-query only. It does not place orders, submit bets, manage wallets, or give trading or investment advice.

**This is an unofficial plugin. It is not developed or endorsed by Polymarket.** No Polymarket account or API key is required. The MCP server runs on Node.js 18+ and has no npm dependencies.

Official API surfaces used:

- Gamma API: `https://gamma-api.polymarket.com` — market catalog and metadata
- CLOB API: `https://clob.polymarket.com` — prices and order books
- Data API v2: `https://data-api.polymarket.com/v2` — public trade feed

Sources: [Polymarket API](https://docs.polymarket.com/getting-started/api), [Discover Markets](https://docs.polymarket.com/market-data/discover-markets), [Prices and Order Books](https://docs.polymarket.com/market-data/prices-order-books), [Data API v2](https://docs.polymarket.com/api-reference/data-api/overview).

## Domain types

- `Market = { id, slug, question, conditionId, version, active, closed, archived, acceptingOrders, enableOrderBook, startDate, endDate, volume, volume24hr, liquidity, description, resolutionSource, umaResolutionStatus, outcomes: Outcome[], events: EventRef[], assetIdSource }`
- `Outcome = { label, price, assetId }` — label and price come from official `outcomes` / `outcomePrices` (JSON-encoded strings, combined by index); `assetId` is `positionIds[i]` when `version` is `v2`, or parsed `clobTokenIds[i]` when `version` is `v1`
- `EventRef = { id, slug, title }`
- `OrderBook = { market, assetId, timestamp, hash, bids: OrderBookLevel[], asks: OrderBookLevel[], minOrderSize, tickSize, negRisk, lastTradePrice }`
- `OrderBookLevel = { price, size }`
- `PriceQuote = { assetId, buyPrice, sellPrice, midpoint, spread, lastTradePrice, lastTradeSide }` — `buyPrice` / `sellPrice` are the official `price` fields from `GET /price?side=BUY` and `GET /price?side=SELL`
- `Trade = { proxyWallet, side, tokenId, conditionId, size, price, timestamp, transactionHash, title, slug, eventSlug, outcome, outcomeIndex }`
- `TradePage = { trades: Trade[], pagination: { limit, offset, has_more, next_cursor } }`

## Tools

| Tool | Official endpoints | Returns |
| --- | --- | --- |
| `list_markets` | `GET https://gamma-api.polymarket.com/markets` | `{ source, count, markets: Market[] }` |
| `get_market` | `GET /markets/{id}` or `GET /markets/slug/{slug}` | `{ source, market: Market }` |
| `get_order_book` | `GET https://clob.polymarket.com/book?token_id=` | `{ source, orderBook: OrderBook }` |
| `get_prices` | `GET /price?side=BUY`, `GET /price?side=SELL`, `GET /midpoint`, `GET /spread`, `GET /last-trade-price` | `{ sources, priceQuote: PriceQuote }` |
| `list_trades` | `GET https://data-api.polymarket.com/v2/trades` | `{ source, trades: Trade[], pagination }` |

## Authentication

**No account or API key is required** for these tools.

- [API](https://docs.polymarket.com/getting-started/api): "Public market data is available without credentials."
- [Discover Markets](https://docs.polymarket.com/market-data/discover-markets): "This data is public and does not require authentication."
- Gamma list/get market OpenAPI: `security: []`
- CLOB get order book OpenAPI: `security: []`
- [Data API v2](https://docs.polymarket.com/api-reference/data-api/overview): "No API key or authentication is required."

CLOB L1/L2 credentials are documented only for private CLOB requests (orders and account data). This plugin does not wrap those endpoints.

## Private backup status

This repository is a private backup for Zach0911 and others explicitly approved by the owner. It has not been submitted to Cursor Marketplace or cursor.directory. Do not make it public or publish these installation instructions without the owner's approval.

## Install (Cursor IDE)

This is an Agent Plugin with a root `plugin.json`, `mcp.json`, and `skills/` directory. Use a local copy for installation. Entering only a git URL in the IDE is not documented as a verified first-class installation path.

1. Install Node.js 18 or later and check it with `node --version`. No `npm install` is needed.
2. Clone this private repository into a normal workspace:

   ```bash
   git clone https://github.com/Zach0911/polymarket-data.git
   ```

3. Copy the cloned plugin directory to `~/.cursor/plugins/local/polymarket-data`. This must be a real copy; do not symlink the directory from outside `~/.cursor/plugins/local`, because Cursor skips such symlinks.
4. Restart Cursor, or run `Developer: Reload Window`.
5. Open Customize and confirm that the `polymarket-data` skill and MCP server appear.

The included `mcp.json` intentionally uses `${CURSOR_PLUGIN_ROOT}` for both the server path and working directory. Do not replace it with `${PLUGIN_ROOT}`; Cursor's current documentation does not expand `${PLUGIN_ROOT}` in `mcp.json`.

### Known local-install limitations

- Grok Bot does not load plugins from `~/.cursor/plugins/local`; it loads plugins from the Cursor dashboard/marketplace only.
- Hosted Cloud Agents do not read the local plugin directory on your machine.
- An enterprise plan may disable **Allow Local Plugin Imports**. When disabled, Cursor skips the local plugin directory.
- If a marketplace plugin with the same name is also installed, Cursor may load both copies.

## Verification snapshot

The files in `prove-evidence/` preserve the local prove run from **2026-11-29 09:57 (Asia/Shanghai)**, started at `2026-11-29T01:57:18.804Z`. MCP initialization, tool discovery, and live calls to all five tools passed. This is historical evidence, not a new verification performed during this backup.

`scripts/prove-local.mjs` repeats the live MCP calls and overwrites the evidence files. `scripts/validate-schema.py` validates the two manifests against schemas in `/tmp/agent-plugin-schemas` and requires the Python `jsonschema` package. Both scripts are preserved unchanged.

## Layout

```
plugin.json
mcp.json
server.mjs
skills/polymarket-data/SKILL.md
docs/
prove-evidence/
scripts/
README.md
README.zh-CN.md
```
