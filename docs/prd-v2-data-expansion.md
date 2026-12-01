# PRD：v2 数据扩展

- 状态：已确认（P0 + P1）
- 负责人：Zach0911
- 分支：`feat/v2-data-expansion`
- 最后更新：2026-12-01

## 1. 背景

v0.1.0 只提供 5 个工具，能回答"某个市场此刻的状态"，但回答不了：

- **趋势**：概率随时间怎么变化
- **发现**：按关键词或分类找市场（现在只能按 slug、id 精确查询）
- **聚合**：一个事件下的多个市场、一个市场的主要持仓者

v2 范围：P0（#1–#3）+ P1（#4–#7），共 7 项，落地为 9 个新工具。

## 2. 接口依据

官方文档站（docs.polymarket.com）在开发环境不可访问。接口定义改为核对 Polymarket 官方 SDK 源码：

| 包 | 版本 | 发布时间 | 来源 |
|---|---|---|---|
| `@polymarket/client` | 0.20.1 | 2026-11-20 | npm 国内镜像 `registry.npmmirror.com` |
| `@polymarket/bindings` | 0.18.2 | 2026-11-20 | 同上（响应字段 schema） |

用法：下载 tarball 到临时目录，从 source map 还原 TypeScript 源码后**只读参考**，不引入为依赖、不复制代码。插件保持零依赖。

与既有认知的差异：

- 价格历史在 **Data API v2 `/v2/prices-history`**（参数 `token_id`），不是 CLOB `/prices-history`
- 事件列表用 **`/events/keyset`**（游标分页，返回 `{ events, next_cursor }`），不是 `/events`

**仍需实盘复核**：SDK 源码证明了客户端如何调用，但不能证明服务端当前行为与字段完整性。

## 3. 现状（v0.1.0）

| 工具 | 来源 | 返回 |
|---|---|---|
| `list_markets` | Gamma `GET /markets` | 市场列表：问题、状态、成交额、流动性、各选项价格与 assetId |
| `get_market` | Gamma `GET /markets/{id}`、`/markets/slug/{slug}` | 单个市场，字段同上 |
| `get_prices` | CLOB `/price`、`/midpoint`、`/spread`、`/last-trade-price` | 买价、卖价、中间价、价差、最近成交 |
| `get_order_book` | CLOB `GET /book` | 买卖盘各档价格与数量、tick size、最小下单量 |
| `list_trades` | Data API v2 `GET /trades` | 成交明细，游标分页 |

样例数据见 `prove-evidence/`（2026-11-29 快照）。

## 4. v2 新增工具

| # | 工具 | 端点 | 关键参数（snake_case，线上实际名称） | 返回要点 |
|---|---|---|---|---|
| 1 | `get_price_history` | Data `GET /v2/prices-history` | `token_id`；三种模式互斥：`interval`（max/1m/1w/1d/6h/1h）或 `start`+`end`（epoch 秒，跨度 ≤15 天）或 `as_of`；`bucket_seconds`（60–86400，1m/max 至少 600，1w 至少 300）、`limit`（≤10000）、`cursor` | `points: [{ timestamp, time, price, resolutionSeconds }]` + 分页 |
| 2a | `list_events` | Gamma `GET /events/keyset` | `limit`、`after_cursor`、`closed`、`order`、`ascending`、`id`、`slug`、`tag_id`、`tag_slug`、`title_search`、`start_date_min/max`、`end_date_min/max`、`volume_min/max`、`liquidity_min/max`、`featured`、`ended` 等 | `events` + `nextCursor` |
| 2b | `get_event` | Gamma `GET /events/{id}`、`/events/slug/{slug}` | id 或 slug | 单个事件，含其下市场 |
| 3 | `search_markets` | Gamma `GET /public-search` | `q`（必填）、`limit_per_type`（默认 10）、`page`（从 1 起）、`sort`、`ascending`、`events_status`、`events_tag`、`exclude_tag_id`、`keep_closed_markets`、`optimized`、`search_tags`、`recurrence` | `events`、`tags`、`pagination { hasMore, totalResults }`；不返回 profiles |
| 4 | `list_tags` | Gamma `GET /tags` | `limit`（≤100，默认 20）、`offset`、`order`、`ascending`、`is_carousel` | `tags: [{ id, label, slug, activeEventsCount, ... }]` |
| 5 | `list_holders` | Data `GET /v2/holders` | `condition`（必填，逗号分隔，≤20）、`limit`（≤1000；带 `include_pnl` 时 ≤100）、`cursor`、`min_balance`、`include_pnl`（需单个 condition） | 按 outcome 分组的持仓人：钱包、持仓份额、公开昵称；`include_pnl` 时含成本、现值、已实现/未实现盈亏 |
| 6 | `get_open_interest` | Data `GET /v2/oi` | `condition`（可选，逗号分隔，≤20；省略为全平台） | `[{ conditionId, valueUsdc }]`，全平台行 `conditionId: null` |
| 7a | `get_batch_prices` | CLOB `POST /prices` | body `[{ token_id, side }]`，side 为 BUY/SELL | 每个 token 各方向的报价 |
| 7b | `get_batch_order_books` | CLOB `POST /books` | body `[{ token_id }]` | 多个订单簿，结构同 `get_order_book` |

规则备忘：

- Gamma 的多值查询参数用**重复键**（`id=1&id=2`）；Data API 用**逗号拼接**（`condition=0x..,0x..`）
- Data API 分页信封统一为 `{ data, pagination: { limit, offset, has_more, next_cursor } }`，`has_more` 与 `next_cursor` 一致
- 持仓金额单位是**份额（shares）**；未平仓量单位是 **USDC**

## 5. 不做

- WebSocket 实时推送（MCP 一问一答模式，不适合长连接订阅）
- 下单、钱包认证、交易建议（保持只读定位）
- 用户持仓、活动、排行榜、评论（原 P2，涉及"盯具体钱包"，与看市场的定位不同，留待以后讨论）

## 6. 验证

- **离线**（无外网可做）：`tests/offline.test.mjs`，用 Node 内置 `node:test` + mock `fetch`，验证 URL 构造、参数互斥校验、字段映射、错误路径
- **实盘**（需要能访问 `*.polymarket.com`）：`node scripts/prove-local.mjs`，每个新工具至少一次真实调用，结果写入 `prove-evidence/`
- `SKILL.md` 补充新工具的使用时机；README 中英文同步

## 7. 待办

- [x] 核对 P0/P1 端点定义
- [x] 实现 9 个工具（`server.mjs`，版本 0.2.0）
- [x] 离线测试通过（`node --test tests/*.test.mjs`，24/24）
- [x] 实盘 prove 通过（`node scripts/prove-local.mjs`，14 工具 + MCP 初始化/列表共 17 步全过；证据见 `prove-evidence/`，2026-12-01）
- [x] 文档同步（SKILL.md、README 中英文、plugin.json）
