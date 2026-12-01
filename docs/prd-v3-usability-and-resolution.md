# PRD：v3 响应体积治理与结算数据

- 状态：草稿
- 负责人：Zach0911
- 基线：v0.2.0（`main`，14 个工具，离线 24/24、实盘 17/17 通过）
- 最后更新：2026-12-01

## 1. 为什么 v3 不继续堆数据

v2 之后，"查得到"基本覆盖：搜索、事件、分类、实时价、盘口、历史、成交、持仓、未平仓量。实盘证据暴露的主要问题变成了**查出来的结果 AI 用不动**：

| 证据（2026-12-01 实盘） | 数值 |
|---|---|
| `list_events`，`limit=2` | 响应约 1.1 MB |
| 其中「Nuggets vs. Pistons」一个事件 | 含 **560 个市场**，约 1.08 MB |
| `search_markets`，`limit_per_type=2` | 约 28 KB（10 个市场，可接受） |

1 MB 文本约数十万 token，一次工具调用就可能超出模型上下文，表现为报错、截断或后续对话质量下降。问题不在网络或接口，而在我们的返回结构：`mapEvent` 无条件嵌套全部市场，且每个市场含完整 `description`。

因此 v3 的主线是：**先控制单次调用的上下文成本，再补一个真正缺失的数据维度——结算结果。**

## 2. 目标与非目标

目标：

1. 默认调用下，任何单个工具的响应保持在小体量（目标：常规调用 < 50 KB），大结果必须可由调用方显式展开。
2. 能回答"这个市场最后谁赢了 / 结算是否有争议 / 何时结算"。

非目标（延续 v2）：不做下单、钱包认证、交易建议、WebSocket 长连接、本地数据库或定时抓取。

## 3. P0：事件类工具的响应体积治理

涉及 `list_events`、`get_event`、`search_markets`（三者共用 `mapEvent`）。

### 3.1 候选方案

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| A（推荐） | 事件新增 `market_detail`（`none` / `summary` / `full`，默认 `summary`）与 `markets_limit`（默认 20）；返回 `marketsTotal`、`marketsTruncated` | 默认即安全；保留 assetId 等关键字段；调用方需要时可展开 | 改变默认返回内容，属于行为变更 |
| B | 仅删除/截断 `description`，其余照旧 | 改动最小 | 560 个市场即使精简仍可能数百 KB，治标不治本 |
| C | 旧工具不变，新增 `get_event_summary` | 完全兼容 | 工具更多；AI 仍可能调用旧工具，问题依旧 |

推荐 A 的理由：MCP 工具的默认输出应当"默认安全"。B 无法限制市场数量；C 把风险留给调用方记住该用哪个工具，实际使用中不可靠。

### 3.2 推荐行为

- `market_detail=summary`（默认）：每个市场只保留 `{ id, slug, question, conditionId, closed, volume, volume24hr, outcomes }`。保留 `outcomes[].assetId`，因为它是后续价格、历史、持仓调用的入口；删除 `description`、结算文案等长文本。
- `market_detail=full`：等同 v0.2.0 的完整 `Market`。
- `market_detail=none`：只返回事件本身和市场计数。
- `markets_limit` 默认 20；超出时返回前 N 个，并附 `marketsTotal` 与 `marketsTruncated: true`，提示可用 `get_market` / `list_markets` 继续查。
- `get_event` 与列表类工具使用同一套参数，避免三种工具三种行为。

### 3.3 验收

- 构造含 600 个市场的事件 fixture，默认调用输出 < 50 KB；`market_detail=full` 仍能取回完整字段。
- 离线测试覆盖三种 `market_detail`、截断标志、`markets_limit` 边界。
- 实盘重跑 `prove-local.mjs`，确认真实体育事件下默认输出体量与字段正确。
- 破坏性变更在 README 与 `SKILL.md` 明示；版本号按 0.3.0 处理。

## 4. P1：结算结果 `get_resolutions`

现状缺口：`closed: true` 只说明市场关闭，不说明结果。用户问"最后谁赢了"时，现有 14 个工具无法可靠回答。

接口已对照官方 SDK 核对（`@polymarket/client` 0.20.1 + `@polymarket/bindings` 0.18.2）：

- 端点：Data API v2 `GET /v2/resolutions`
- 选择器三选一：`condition`（市场 conditionId，≤20）、`event_id`（事件 id，≤20）、`question_id`
- 关键返回字段（线上 snake_case → 插件 camelCase）：
  - `status`、`resolved_at`、`expected_settlement_time`
  - `payouts`（二元结果赔付数组，判断胜负的直接依据）
  - `price` / `proposed_price` / `reproposed_price`
  - `was_disputed`、`extended_review`、`was_arbitrated`（争议与仲裁）
  - `resolution_source`、`transaction_hash`、`last_update_timestamp`
- 无记录返回空数组，不应当作错误。

落地注意：

- 不把 `price` 直接解释为"最终结果"；二元市场优先依据 `payouts`，未结算时明确说明状态。
- 多结果市场不套用二元解释，原样返回并注明。
- 工具描述要求 AI：未结算或争议中不得宣布胜负。

## 5. 候选，暂不承诺

| 候选 | 端点（SDK 已见） | 价值 | 顾虑 |
|---|---|---|---|
| 事件成交量 `get_live_volume` | Data `/v2/live-volume` | 按 taker 量排列事件内市场 | SDK 注释为**累计** taker 量（份额），不等于"此刻热度"；与 `volume24hr` 口径不同，需先实盘确认再决定 |
| 评论 `list_comments` | Gamma `/comments` | 了解市场讨论与争议线索 | 参数与分页尚未核对；用户生成内容需控制长度与噪声 |
| 用户持仓 / 活动 | Data `/v2/positions`、`/v2/activity` | 查询公开钱包 | 偏"盯人"，偏离看市场的定位；默认继续不做 |
| 排行榜 / 最大赢家 | Data `/v2/leaderboard`、`/v2/biggest-winners` | 发现高盈利钱包 | 同上，且容易诱导跟单，与"不给交易建议"边界冲突 |

## 6. 明确不做

- WebSocket 实时推送、自动监控与告警
- 下单、跟单、钱包认证、任何交易建议
- 本地缓存数据库、定时任务（超出当前零依赖 MCP 插件的职责）

## 7. 待决定

- [ ] P0 采用方案 A 吗？默认行为变更（0.3.0）可以接受吗？
- [ ] `markets_limit` 默认 20 是否合适？（体育赛事可能数百市场；政治事件通常很少）
- [ ] `get_resolutions` 是否确定为 v3 唯一的 P1 新数据工具？
- [ ] `get_live_volume`、评论是否留到 v4？个人钱包类数据是否继续排除？

## 8. 建议验收标准

1. `node --test tests/*.test.mjs` 全过，含响应体积预算测试。
2. `node scripts/prove-local.mjs` 全过，新增 `get_resolutions` 实盘证据（至少一个已结算市场 + 一个未结算市场）。
3. 默认 `list_events` 对实盘体育大事件的输出 < 50 KB。
4. README 中英文、SKILL.md、handoff 文档同步，明确行为变更与胜负解释规则。
