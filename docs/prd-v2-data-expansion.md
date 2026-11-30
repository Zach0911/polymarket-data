# PRD：v2 数据扩展

- 状态：草稿
- 负责人：Zach0911
- 分支：`feat/v2-data-expansion`
- 最后更新：2026-11-30

## 1. 背景

v0.1.0 只提供 5 个工具，能回答"某个市场此刻的状态"，但回答不了：

- **趋势**：概率随时间怎么变化
- **发现**：按关键词或分类找市场（现在只能按 slug、id 精确查询）
- **聚合**：一个事件下的多个市场、一个市场的主要持仓者

## 2. 现状（v0.1.0）

| 工具 | 来源 | 返回 |
|---|---|---|
| `list_markets` | Gamma `GET /markets` | 市场列表：问题、状态、成交额、流动性、各选项价格与 assetId |
| `get_market` | Gamma `GET /markets/{id}`、`/markets/slug/{slug}` | 单个市场，字段同上 |
| `get_prices` | CLOB `/price`、`/midpoint`、`/spread`、`/last-trade-price` | 买价、卖价、中间价、价差、最近成交 |
| `get_order_book` | CLOB `GET /book` | 买卖盘各档价格与数量、tick size、最小下单量 |
| `list_trades` | Data API v2 `GET /trades` | 成交明细（方向、价格、数量、时间、钱包、交易哈希），游标分页 |

样例数据见 `prove-evidence/`（2026-11-29 快照）。

## 3. 候选需求

> ⚠️ 端点名称基于既有了解，**尚未对照最新官方文档核对**。开发前须逐个确认路径、参数、是否免认证。

| # | 数据 | 用户问题示例 | 候选端点 | 建议优先级 |
|---|---|---|---|---|
| 1 | 价格历史 | "这个市场近一个月概率怎么走的？" | CLOB `/prices-history` | P0 |
| 2 | 事件 | "2028 大选各候选人的市场" | Gamma `/events` | P0 |
| 3 | 搜索 | "有没有关于 AI 的市场？" | Gamma `/public-search` | P0 |
| 4 | 标签 / 分类 | 按政治、体育、加密浏览 | Gamma `/tags` | P1 |
| 5 | 持仓大户 | "这个市场谁押得最多？" | Data API `/holders` | P1 |
| 6 | 未平仓量 | 市场实际资金沉淀 | Data API `/oi` | P1 |
| 7 | 批量报价 | 一次查多个选项 | CLOB `/prices`、`/books` | P1 |
| 8 | 用户持仓 / 活动 | 公开钱包的持仓与历史 | Data API `/positions`、`/activity` | P2 |
| 9 | 排行榜 | 盈利最多的交易者 | Data API leaderboard | P2 |
| 10 | 评论 | 市场下的讨论 | Gamma `/comments` | P2 |

**不做**：WebSocket 实时推送（MCP 是一问一答模式，不适合长连接订阅）；任何下单、钱包认证、交易建议（保持只读定位）。

## 4. 待决定

- [ ] v2 范围：建议仅做 P0（#1–#3），还是包含 P1？
- [ ] 用户持仓、排行榜涉及具体钱包地址，是否纳入？（公开数据，但偏"盯人"，与插件定位是否相符）

## 5. 前置条件

- 开发与验证需能访问 `*.polymarket.com`（中国大陆需代理；Node `fetch` 默认不走系统代理，推荐 TUN 模式）
- 对照 `https://docs.polymarket.com` 核对第 3 节所有端点

## 6. 验收标准

- 每个新工具在 `scripts/prove-local.mjs` 中有实盘调用并通过
- `SKILL.md` 补充新工具的使用时机说明
- README 中英文同步更新工具列表
