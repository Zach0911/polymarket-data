---
name: polymarket-data
description: "Use when the user asks about Polymarket prediction-market listings, live prices, order books, or recent public trades. Call this plugin's MCP tools for official public data. Do not place orders, authenticate a wallet, or give betting or trade advice."
---

# Polymarket public data

Call the `polymarket-data` MCP tools when the user wants official Polymarket live data. These tools are read-only wrappers around official public HTTP APIs. They do not place orders, submit bets, or recommend trades.

Do not invent prices, books, trades, market IDs, or endpoints. If a tool errors or returns empty data, say so.

## When to call which tool

- `list_markets` — browse or filter the market catalog (Gamma `GET /markets`). Use official filters such as `closed`, `slug`, `condition_ids`, `limit`, and `offset`.
- `get_market` — fetch one market by Gamma `id` or `slug` (`GET /markets/{id}` or `GET /markets/slug/{slug}`).
- `get_prices` — live CLOB prices for one outcome `token_id`: buy-side price, sell-side price, midpoint, spread, and last trade.
- `get_order_book` — resting bids and asks for one outcome `token_id` (`GET /book`).
- `list_trades` — recent public trades (Data API v2 `GET /v2/trades`). Filter with `condition` (the market's `conditionId`), `event_id`, or `user`. Follow `pagination.next_cursor` for later pages.

## Identifiers

Outcome book and price tools need a CLOB asset ID (`token_id`). Take it from `Market.outcomes[].assetId`. Official Gamma mapping: use `positionIds` when `version` is `v2`, and parse `clobTokenIds` when `version` is `v1`. Do not choose the protocol from which field is present. If `assetId` is missing, the identifier is not yet available; do not guess one.

`list_trades` uses the market `conditionId` as `condition` (aliases `condition_id` / `conditionId` are accepted by the official API).

## Scope

Public market data only. Official docs state public market data and Data API v2 routes do not require credentials. Do not call trading, wallet, or authenticated CLOB order endpoints. Do not give betting or investment advice.
