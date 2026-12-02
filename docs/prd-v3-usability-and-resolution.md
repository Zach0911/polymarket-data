# PRD：v3 可用性治理与投资判断数据

- 状态：已确认
- 负责人：Zach0911
- 基线：v0.2.0（`main`，14 个工具，离线 24/24、实盘 17/17 通过）
- 最后更新：2026-12-01

## 1. 产品定位

本插件是**供 AI 进行投资判断的预测市场数据基础设施**：提供官方公开数据，以及少量口径明确、可复核的派生指标。

边界：

- 可以帮助用户比较市场、理解概率变化、流动性、持仓与结算结果。
- 不输出买卖指令、收益承诺、目标价或跟单建议；最终判断由用户作出。
- 派生指标必须说明计算口径，不能把计算结果包装成官方字段。
- v3 继续不做个人钱包查询与排行榜。

## 2. 为什么先做体积治理

v2 实盘证据（2026-12-01）：

| 调用 | 结果 |
|---|---|
| `list_events`，`limit=2` | 约 1.1 MB |
| 「Nuggets vs. Pistons」单个事件 | 560 个市场，约 1.08 MB |
| `search_markets`，`limit_per_type=2` | 约 28 KB |

一次工具调用返回 1 MB 文本会消耗数十万 token，可能直接超出模型上下文。根因是 `mapEvent` 无条件嵌套全部市场及长描述，而不是网络或上游接口异常。

## 3. P0：事件类工具响应治理

涉及 `list_events`、`get_event`、`search_markets`。

### 3.1 参数

三个工具统一支持：

- `market_detail`: `none` / `summary` / `full`
- `markets_limit`: 每个事件最多嵌套多少市场，默认 20（仅 `summary` / `full` 生效）
- `markets_offset`: 从第几个市场开始，默认 0，用于大事件分页

返回增加：`marketsTotal`、`marketsReturned`、`marketsTruncated`。

`markets_limit` 的含义是**每个事件内最多返回多少条市场**，不是事件数量，也不是 Polymarket 的官方参数；它由插件在本地截断。

### 3.2 默认值按调用场景区分

| 工具 | 默认 | 理由 |
|---|---|---|
| `list_events`、`search_markets` | `market_detail=none` | 用于发现和筛选事件，先看事件本身；选中后再调用 `get_event` |
| `get_event` | `market_detail=summary`，`markets_limit=20` | 用户已锁定一个事件，需要市场入口与基本状态 |

这比"所有工具一律 20 条"更合理：列表一次可能有 10 个事件，统一嵌套 20 条仍会累积到大响应。

调用方可显式传 `market_detail=summary` 或 `full` 覆盖默认值。`full` 等同 v0.2.0 完整结构，体积风险由显式选择承担。

### 3.3 20 的依据

不是理论最优值，而是基于实盘样本的工程默认值：

- 摘要市场平均约 **500–630 字节/条**
- 20 条约 **10 KB**；事件本体约 1.4–2.4 KB
- 默认输出约 12–15 KB，给模型保留较大余量
- 50 条在体育样本上约 25 KB，也可接受，但收益通常不如先给 20 条加分页

因此保留 20，同时新增 `markets_offset`，避免"默认更少却查不全"。返回官方原有顺序，不擅自按成交额重排。

### 3.4 summary 字段

`{ id, slug, question, conditionId, closed, volume, volume24hr, outcomes }`

保留 `outcomes[].assetId`，因为它是价格、盘口、历史工具的必需标识；删除长描述和展示性字段。

### 3.5 验收

- 600 市场 fixture：默认列表/搜索 < 50 KB；单事件默认摘要 < 50 KB。
- 测试三种 `market_detail`、`markets_limit` / `markets_offset` 边界、截断标志。
- 实盘验证体育大事件与政治小事件，确认字段和体积。

## 4. P1 新工具一：结算结果 `get_resolutions`

回答"最后谁赢了、是否结算、是否有争议"。现有 `closed: true` 不能说明结果。

接口已对照官方 SDK 核对（`@polymarket/client` 0.20.1 + `@polymarket/bindings` 0.18.2）：

- Data API v2 `GET /v2/resolutions`
- 选择器三选一：`condition`（≤20）、`event_id`（≤20）、`question_id`
- 返回重点：`status`、`resolved_at`、`expected_settlement_time`、`payouts`、`price` / `proposed_price` / `reproposed_price`、`was_disputed`、`extended_review`、`was_arbitrated`、`resolution_source`、`transaction_hash`
- 无记录返回空数组，不视为错误。

解释规则：二元市场优先依据 `payouts` 判断结果；未结算、审核中或争议中不得宣布胜负；多结果市场不套用二元解释。

## 5. P1 新工具二：盘口摘要 `get_order_book_summary`

服务投资判断中的**流动性与执行成本**分析，避免把数百档原始订单簿全部塞给模型。

- 数据源：现有 CLOB `GET /book`，无新增外部接口。
- 输入：`token_id`；可选 `depth_percent`（默认 `[1, 5]`，表示相对中间价的百分比范围）。
- 输出：
  - `bestBid`、`bestAsk`、`midpoint`、`spread`、`spreadPercent`
  - 每个深度区间的买/卖份额、按价格折算的 USDC、累计档数
  - `imbalance = (bidUsdc - askUsdc) / (bidUsdc + askUsdc)`；无深度时为 `null`
  - `tickSize`、`minOrderSize`、`lastTradePrice`
- 最优买卖价按价格计算（最高买价、最低卖价），不依赖数组位置。
- 明确这些是**插件计算的派生指标**，不是官方直接返回字段；不据此给出买卖建议。

## 6. P1 新工具三：事件成交活跃度 `get_live_volume`

用于比较事件内各市场的 taker 成交量。

- Data API v2 `GET /v2/live-volume`
- 参数：`event_id`（必填，可为列表）
- 返回：`takerVolumeTotal` 与市场行 `{ conditionId, takerVolume }`，单位均为**份额**
- SDK 注释为**累计 taker 量**，不能直接描述成"24 小时热度"或"当前实时成交速度"。开发时先用实盘核对口径；若无法确认时间窗口，字段和文档只写"taker 成交量"，不写"实时"。
- 市场很多时本地截断并返回总数，默认 20 条。

## 7. 候选，暂不纳入 v3

| 候选 | 处理 | 原因 |
|---|---|---|
| 评论 `list_comments` | 暂不做 | 噪声与长度控制成本高，且不能当作事实依据；参数尚未核对 |
| 个人持仓 / 活动 | 暂不做 | 用户已确认暂缓，且偏钱包画像 |
| 排行榜 / 最大赢家 | 暂不做 | 容易诱导跟单，偏离市场数据主线 |
| 跨市场综合评分、推荐买卖 | 不做 | 评分权重会变成隐性投资建议，且缺乏可靠依据 |

## 8. 非功能要求与验收

1. 常规默认调用目标 < 50 KB；显式 `full` 不受此目标限制。
2. `node --test tests/*.test.mjs` 全过：新增体积预算、分页、结算映射、盘口计算（含空盘口、单边盘口、零中间价）测试。
3. `node scripts/prove-local.mjs` 全过：结算至少覆盖一个已结算和一个未结算市场；盘口摘要与 live volume 留存实盘证据。
4. README 中英文、SKILL.md 明示 v0.3.0 默认行为变化、派生指标口径与胜负解释规则。

## 9. 待办

- [x] 确认方案 A 与按场景默认值
- [x] 确认 v3 新数据工具：结算、盘口摘要、事件 taker 成交量
- [x] 个人钱包与排行榜暂缓
- [x] 实现 P0 与三个 P1 工具（`server.mjs`，版本 0.3.0，共 17 个工具）
- [x] 离线测试通过（35/35，含 600 市场体积预算、结算胜负约束、盘口计算）
- [x] 实盘 prove 通过（`node scripts/prove-local.mjs`，22/22；含已结算/未结算、盘口摘要、live volume；证据见 `prove-evidence/`，2026-12-01）。测试中修复实盘 `payouts` 量纲（如 `0/1e6`）导致无法推导胜者的问题，详见 `docs/test-report-v0.3.0.md`
- [x] 文档同步（SKILL.md、README 中英文、plugin.json）
