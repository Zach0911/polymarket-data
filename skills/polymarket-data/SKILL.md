---
name: polymarket-data
description: "Use when the user asks about Polymarket prediction markets: finding markets by topic, live prices, order books, price history and trends, events, categories, top holders, open interest, or recent public trades. Call this plugin's MCP tools for official public data. Do not place orders, authenticate a wallet, or give betting or trade advice."
---

# Polymarket public data

Call the `polymarket-data` MCP tools when the user wants official Polymarket live data. These tools are read-only wrappers around official public HTTP APIs. They do not place orders, submit bets, or recommend trades.

Do not invent prices, books, trades, market IDs, or endpoints. If a tool errors or returns empty data, say so.

## When to call which tool

Discover:

- `search_markets` — keyword search when the user names a topic but no slug or id ("any markets about AI?"). Returns events with their markets, plus matching tags.
- `list_events` — browse events, optionally by tag (`tag_slug` / `tag_id`), title substring, volume, or date. An event groups related markets (e.g. one election, one market per candidate). Sort with `order` such as `volume24hr`.
- `get_event` — one event by `id` or `slug` (the slug in `polymarket.com/event/{slug}`), with all its markets.
- `list_tags` — available categories; feed `id` / `slug` into `list_events`.
- `list_markets` — browse or filter the market catalog (Gamma `GET /markets`). Use official filters such as `closed`, `slug`, `condition_ids`, `limit`, and `offset`.
- `get_market` — fetch one market by Gamma `id` or `slug`.

Prices and depth:

- `get_prices` — live CLOB prices for one outcome `token_id`: buy-side price, sell-side price, midpoint, spread, and last trade.
- `get_batch_prices` — buy/sell prices for many `token_ids` in one call. Prefer this over repeated `get_prices` when comparing outcomes.
- `get_order_book` — resting bids and asks for one outcome `token_id`.
- `get_batch_order_books` — order books for many `token_ids` in one call.
- `get_price_history` — how an outcome's price moved over time. Use exactly one mode: `interval` (`1h`, `6h`, `1d`, `1w`, `1m`, `max`), or `start`/`end` epoch seconds (at most 15 days apart), or `as_of` for one instant. Price is implied probability (0–1).

Market activity:

- `list_trades` — recent public trades (Data API v2). Filter with `condition` (the market's `conditionId`), `event_id`, or `user`. Follow `pagination.next_cursor` for later pages.
- `get_open_interest` — USDC value of outstanding positions for given `condition` ids; omit `condition` for the platform-wide total.
- `list_holders` — largest holders per outcome for given `condition` ids; `amount` is in shares. `include_pnl` adds cost basis and PnL for a single market.

## Identifiers

- **assetId / token_id** — one outcome of one market. Take it from `Market.outcomes[].assetId` (also inside `events[].markets[]`). Used by price, book, and history tools. Official Gamma mapping: use `positionIds` when `version` is `v2`, and parse `clobTokenIds` when `version` is `v1`. Do not choose the protocol from which field is present. If `assetId` is missing, the identifier is not yet available; do not guess one.
- **conditionId** — one market. Used as `condition` by `list_trades`, `list_holders`, and `get_open_interest` (aliases `condition_id` / `conditionId`).
- **event id / slug** — a group of markets. Used by `get_event` and `list_trades` `event_id`.

Typical chain: `search_markets` or `list_events` → pick a market → its `outcomes[].assetId` for prices and history, its `conditionId` for trades, holders, and open interest.

## Scope

Public market data only. Official docs state public market data and Data API v2 routes do not require credentials. Do not call trading, wallet, or authenticated CLOB order endpoints. Do not give betting or investment advice.

Holder data lists public wallet addresses and optional public pseudonyms. Report it in aggregate, market-level terms ("the top holder of Yes holds about 15k shares"). Do not try to identify, profile, or track the real-world people behind wallets.
