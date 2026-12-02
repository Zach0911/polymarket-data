# polymarket-data

[English](README.md) | 简体中文

Cursor/Agent Plugin，为 AI 的预测市场研究提供 **Polymarket 官方公开数据**：关键词搜索、事件与分类、市场列表、价格与盘口、流动性指标、价格历史、结算结果、持仓大户、未平仓量、taker 成交量、近期公开成交。

本插件提供数据与口径明确的派生指标，供投资研究使用。它不下单、不提交投注、不管理钱包，不发出买卖指令，也不承诺收益；最终决策由用户作出。

**本插件为非官方插件，与 Polymarket 没有隶属关系，也未获其背书。** 使用不需要 Polymarket 账号或 API key。MCP 服务端基于 Node.js 18+，无 npm 依赖。

**当前版本：v0.3.0** · 17 个 MCP 工具 · 离线测试 **35/35** · 实盘验证 **22/22**（2026-12-01）· [测试报告](docs/test-report-v0.3.0.md)

使用的官方接口：

- Gamma API：`https://gamma-api.polymarket.com` — 市场目录与元数据
- CLOB API：`https://clob.polymarket.com` — 价格与盘口
- Data API v2：`https://data-api.polymarket.com/v2` — 公开成交流、价格历史、持仓、未平仓量、结算结果、taker 成交量

出处：[Polymarket API](https://docs.polymarket.com/getting-started/api)、[Discover Markets](https://docs.polymarket.com/market-data/discover-markets)、[Prices and Order Books](https://docs.polymarket.com/market-data/prices-order-books)、[Data API v2](https://docs.polymarket.com/api-reference/data-api/overview)。

## 常用调用链

1. **发现事件**：用 `search_markets` 的 `q` 搜索，或用 `list_events` 按标签、日期、成交额筛选。
2. **查看市场**：`get_event` 默认返回最多 20 条摘要市场，从 `markets` 中选择目标。
3. **分析价格与流动性**：将选项的 `outcomes[].assetId` 传给 `get_prices`、`get_price_history`、`get_order_book_summary`。
4. **分析活跃度**：将市场的 `conditionId` 传给 `list_trades`、`list_holders`、`get_open_interest`。
5. **确认最终结果**：用 `get_resolutions` 的 `condition` 或 `event_id` 查询。只有 `winningOutcomeIndex` 为 0 或 1 时，才代表无歧义的二元市场胜负。

## 数据结构
- `Market = { id, slug, question, conditionId, version, active, closed, archived, acceptingOrders, enableOrderBook, startDate, endDate, volume, volume24hr, liquidity, description, resolutionSource, umaResolutionStatus, outcomes: Outcome[], events: EventRef[], assetIdSource }`
- `Outcome = { label, price, assetId }` — label 与 price 取自官方 `outcomes` / `outcomePrices`（JSON 编码字符串，按下标对应）；`assetId` 在 `version` 为 `v2` 时取 `positionIds[i]`，为 `v1` 时解析 `clobTokenIds[i]`
- `EventRef = { id, slug, title }`
- `OrderBook = { market, assetId, timestamp, hash, bids: OrderBookLevel[], asks: OrderBookLevel[], minOrderSize, tickSize, negRisk, lastTradePrice }`
- `OrderBookLevel = { price, size }`
- `PriceQuote = { assetId, buyPrice, sellPrice, midpoint, spread, lastTradePrice, lastTradeSide }` — `buyPrice` / `sellPrice` 取自官方 `GET /price?side=BUY` 与 `GET /price?side=SELL` 的 `price` 字段
- `Trade = { proxyWallet, side, tokenId, conditionId, size, price, timestamp, transactionHash, title, slug, eventSlug, outcome, outcomeIndex }`
- `TradePage = { trades: Trade[], pagination: { limit, offset, has_more, next_cursor } }`
- `Event = { id, slug, title, description, resolutionSource, category, active, closed, archived, featured, startDate, endDate, closedTime, volume, volume24hr, volume1wk, volume1mo, liquidity, openInterest, commentCount, negRisk, tags: TagRef[], markets: Market[] }` — 事件是一组相关市场的集合（例如一次大选，每位候选人一个市场）
- `TagRef = { id, label, slug }`
- `Tag = { ...TagRef, activeEventsCount, isCarousel }`
- `PricePoint = { timestamp, time, price, resolutionSeconds }` — `timestamp` 为 Unix 秒，`time` 为其 ISO 8601 形式；`price` 为 0–1 的隐含概率；`resolutionSeconds` 为该点的采样间隔
- `HolderGroup = { assetId, holders: Holder[] }`；`Holder = { wallet, assetId, outcomeIndex, amount, name, pseudonym, displayUsernamePublic, verified, avgPrice?, entryCostUsdc?, currentPrice?, currentValue?, realizedPnl?, unrealizedPnl?, totalPnl? }` — `amount` 单位为份额（shares）；盈亏字段仅在 `include_pnl` 时出现
- `OpenInterestRow = { conditionId, scope, valueUsdc }` — 全平台汇总行的 `conditionId` 为 `null`、`scope` 为 `"global"`
- `BatchPrice = { assetId, buyPrice, sellPrice }`
- `Resolution = { conditionId, questionId, marketType, status, payouts, winningOutcomeIndex, price, proposedPrice, reproposedPrice, resolvedAt, expectedSettlementTime, wasDisputed, extendedReview, wasArbitrated, resolutionSource, transactionHash, lastUpdatedAt }`
- 事件返回还包含 `marketsTotal`、`marketsReturned`、`marketsTruncated`；嵌套市场结构取决于 `market_detail`（见下文）。

## 工具

| 工具 | 官方接口 | 返回 |
| --- | --- | --- |
| `list_markets` | `GET https://gamma-api.polymarket.com/markets` | `{ source, count, markets: Market[] }` |
| `get_market` | `GET /markets/{id}` 或 `GET /markets/slug/{slug}` | `{ source, market: Market }` |
| `get_order_book` | `GET https://clob.polymarket.com/book?token_id=` | `{ source, orderBook: OrderBook }` |
| `get_prices` | `GET /price?side=BUY`、`GET /price?side=SELL`、`GET /midpoint`、`GET /spread`、`GET /last-trade-price` | `{ sources, priceQuote: PriceQuote }` |
| `list_trades` | `GET https://data-api.polymarket.com/v2/trades` | `{ source, trades: Trade[], pagination }` |
| `get_price_history` | `GET https://data-api.polymarket.com/v2/prices-history?token_id=` | `{ source, assetId, count, points: PricePoint[], pagination }` |
| `list_events` | `GET https://gamma-api.polymarket.com/events/keyset` | `{ source, count, events: Event[], nextCursor }` |
| `get_event` | `GET /events/{id}` 或 `GET /events/slug/{slug}` | `{ source, event: Event }` |
| `search_markets` | `GET https://gamma-api.polymarket.com/public-search?q=` | `{ source, events: Event[], tags, pagination }` |
| `list_tags` | `GET https://gamma-api.polymarket.com/tags` | `{ source, count, tags: Tag[] }` |
| `list_holders` | `GET https://data-api.polymarket.com/v2/holders?condition=` | `{ source, amountUnit: "shares", outcomes: HolderGroup[], pagination }` |
| `get_open_interest` | `GET https://data-api.polymarket.com/v2/oi` | `{ source, openInterest: OpenInterestRow[] }` |
| `get_batch_prices` | `POST https://clob.polymarket.com/prices` | `{ source, prices: BatchPrice[] }` |
| `get_batch_order_books` | `POST https://clob.polymarket.com/books` | `{ source, count, orderBooks: OrderBook[] }` |
| `get_resolutions` | `GET https://data-api.polymarket.com/v2/resolutions` | `{ source, count, resolutions: Resolution[] }` |
| `get_order_book_summary` | `GET https://clob.polymarket.com/book?token_id=` | `{ source, assetId, bestBid, bestAsk, midpoint, spread, spreadPercent, depth, ... }` |
| `get_live_volume` | `GET https://data-api.polymarket.com/v2/live-volume?event_id=` | `{ source, unit, metric, takerVolumeTotalShares, markets, marketsTotal, marketsTruncated }` |

补充说明：

- `get_price_history` 三种模式必须且只能选一种：`interval`（`max`、`1m`、`1w`、`1d`、`6h`、`1h`）、`start`/`end`（Unix 秒，跨度不超过 15 天）、`as_of`（某一时刻的价格）。
- `get_batch_prices` 与 `get_batch_order_books` 使用 **POST** 做批量读取。它们仍然是只读的，不会创建订单。
- 多值查询参数两套 API 写法不同：Gamma 重复键（`tag_id=2&tag_id=21`），Data API 逗号拼接（`condition=0x…,0x…`）。
- v0.2.0 新增 9 个工具；v0.3.0 新增结算结果、盘口摘要、事件 taker 成交量。接口细节已对照官方 `@polymarket/client` 0.20.1 与 `@polymarket/bindings` 0.18.2 的源码核对，见 `docs/`。

### v0.3.0 事件返回变更

为避免超大响应（一个体育事件可能含数百个市场），`list_events` 与 `search_markets` 现在默认 `market_detail=none`，不嵌套市场；`get_event` 默认 `market_detail=summary`，最多 20 个市场。传 `market_detail=full` 可返回完整市场字段；`markets_limit` / `markets_offset` 用于分页，`full` 模式默认同样只取 20 条，需要更多时请显式调整。返回包含 `marketsTotal`、`marketsReturned`、`marketsTruncated`。

摘要市场保留 `outcomes[].assetId`，便于继续查价格、盘口和历史，但不包含长描述。

`get_order_book_summary` 返回的是插件计算的指标，不是官方字段。深度按中间价上下百分比区间计算，不平衡度为 `(bidUsdc - askUsdc) / (bidUsdc + askUsdc)`。`get_live_volume` 是累计 taker 成交量（份额），不是已确认的 24 小时速率。`get_resolutions.winningOutcomeIndex` 只在已结算且为全有/全无赔付（一侧为正、另一侧为零）的二元市场给出胜负下标；兼容 `0/1000000` 等缩放赔付，等分或两侧均非零时返回 `null`。

## 认证

**这些工具不需要账号或 API key。**

- [API](https://docs.polymarket.com/getting-started/api)：“Public market data is available without credentials.”
- [Discover Markets](https://docs.polymarket.com/market-data/discover-markets)：“This data is public and does not require authentication.”
- Gamma 列表/详情 OpenAPI：`security: []`
- CLOB 盘口 OpenAPI：`security: []`
- [Data API v2](https://docs.polymarket.com/api-reference/data-api/overview)：“No API key or authentication is required.”

CLOB 的 L1/L2 凭证只用于私有请求（下单与账户数据）。本插件不封装这些接口。

## 项目状态

本项目是由 Zach0911 维护的非官方开源项目，采用 [MIT 许可证](LICENSE)。它不由 Polymarket 开发或背书，也尚未提交到 Cursor Marketplace 或 cursor.directory。

本插件只读取 Polymarket 公开数据，不需要也不接受 Polymarket 凭证、私钥或钱包认证。

## 安装（Cursor IDE）

本插件是一个 Agent Plugin，根目录包含 `plugin.json`、`mcp.json` 和 `skills/`。安装请使用本地副本。在 IDE 里只填 git URL 并非官方文档证实的标准安装方式。

1. 安装 Node.js 18 或更高版本，用 `node --version` 确认。不需要执行 `npm install`。
2. 确认本机能访问 `gamma-api.polymarket.com`、`clob.polymarket.com`、`data-api.polymarket.com`。中国大陆无法直连这些域名，需要代理。Node 的 `fetch` **不会**读取系统代理设置，所以要用 TUN 模式（也叫虚拟网卡/增强模式，在网络层全局接管），只开浏览器代理或系统代理不够。
3. 把本仓库克隆到普通工作目录：

   ```bash
   git clone https://github.com/Zach0911/polymarket-data.git
   ```

4. 将克隆出来的插件目录**复制**到 `~/.cursor/plugins/local/polymarket-data`。必须是真实复制；不要从该目录之外做符号链接，Cursor 会跳过这类符号链接。
5. 重启 Cursor，或执行 `Developer: Reload Window`。
6. 打开 Customize，确认 `polymarket-data` 的 skill 与 MCP 服务端都已出现。

仓库里的 `mcp.json` 有意使用 `${CURSOR_PLUGIN_ROOT}` 指定服务端路径与工作目录。不要换成 `${PLUGIN_ROOT}`；Cursor 当前文档不会在 `mcp.json` 中展开 `${PLUGIN_ROOT}`。

### 已知的本地安装限制

- Grok Bot 不会从 `~/.cursor/plugins/local` 加载插件，只加载 Cursor 仪表盘/市场里的插件。
- 托管的 Cloud Agent 不读取你机器上的本地插件目录。
- 企业计划可能关闭 **Allow Local Plugin Imports**；关闭时 Cursor 会跳过本地插件目录。
- 若市场上已安装同名插件，Cursor 可能两份都加载。

## 验证记录快照

`prove-evidence/` 当前保留的是 **2026-12-01 22:18（Asia/Shanghai）** 那次本地 prove 的结果，起始时间 `2026-12-01T14:18:21.949Z`。MCP 初始化、工具发现，以及 v0.3.0 全部 **17** 个工具的实盘调用均通过（含事件默认瘦身、结算已/未结算、盘口摘要、live volume）。完整说明见 `docs/test-report-v0.3.0.md`。

`scripts/prove-local.mjs` 可重跑实盘 MCP 调用，并覆盖这些证据文件。`scripts/validate-schema.py` 使用 `/tmp/agent-plugin-schemas` 下的 schema 校验两份清单，依赖 Python `jsonschema` 包。

## 测试

```bash
node --test tests/*.test.mjs
```

离线测试用 mock 替换 `fetch`，不需要联网。覆盖请求 URL 与方法、参数校验、返回字段映射、事件体积预算、结算与盘口边界。当前结果：**35/35 通过**；实盘 MCP 验证：**22/22 通过**，详见 [v0.3.0 测试报告](docs/test-report-v0.3.0.md)。

## 目录结构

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
