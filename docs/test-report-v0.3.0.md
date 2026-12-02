# 测试报告：polymarket-data v0.3.0

- 分支：`feat/v3-usability-and-resolution`
- 版本：`0.3.0`（17 个工具）
- 对照 PRD：`docs/prd-v3-usability-and-resolution.md`
- 测试日期：2026-12-01（Asia/Shanghai）
- 测试执行：本地 `node --test` + `node scripts/prove-local.mjs` + 补充大事件体积抽检
- 结论：**通过**（离线 35/35，实盘 22/22；测试中发现并修复 1 个结算胜负映射问题后复测通过）

## 1. 范围

覆盖 v3 PRD 的验收项：

1. P0 事件响应治理：`list_events` / `get_event` / `search_markets` 的 `market_detail`、本地截断与体积预算
2. P1 新工具：`get_resolutions`、`get_order_book_summary`、`get_live_volume`
3. 回归：v0.1/v0.2 既有 14 个工具仍可用

基线提交（开发侧）：

| Commit | 说明 |
|---|---|
| `cc55a04` | 功能实现与离线测试 |
| `1e931d4` | 实盘验证脚本扩展 |
| `7105535` | 文档同步 |

本轮测试额外修改：

| 文件 | 变更 |
|---|---|
| `server.mjs` | `mapResolution` 兼容实盘 `payouts` 量纲（如 `0/1e6`） |
| `tests/offline.test.mjs` | 增补缩放 payout 与非全有/全无场景用例 |

## 2. 离线测试

命令：

```bash
node --test tests/*.test.mjs
```

结果：**35/35 通过**，约 55 ms。

重点用例：

| 主题 | 结果 |
|---|---|
| tools/list 与 handler 一一对应（含 3 个新工具） | 通过 |
| 600 市场 fixture：discovery / default detail < 50 KB | 通过 |
| `market_detail` / `markets_limit` / `markets_offset` / 截断标志 | 通过 |
| 结算胜负：仅 `resolved` + 二元全有/全无可推导 | 通过 |
| 盘口摘要：最优价、价差、深度、imbalance；空盘/单边 | 通过 |
| live volume：份额单位、本地截断、缺参校验 | 通过 |

## 3. 实盘 prove

命令：

```bash
node scripts/prove-local.mjs
```

- 起始：`2026-12-01T14:18:21.949Z`
- 结束：`2026-12-01T14:18:46.148Z`
- 结果：**22/22 通过**
- 服务端版本：`0.3.0`
- 证据目录：`prove-evidence/`

### 3.1 步骤清单

| 步骤 | 结果 |
|---|---|
| mcp initialize | PASS |
| mcp tools/list（17 工具齐全） | PASS |
| list_markets / get_market / get_order_book / get_prices / list_trades | PASS |
| get_price_history / list_events / get_event / search_markets / list_tags | PASS |
| list_holders / get_open_interest / get_open_interest_global | PASS |
| get_batch_prices / get_batch_order_books | PASS |
| get_order_book_summary | PASS |
| get_live_volume | PASS |
| get_resolutions_open（未结算） | PASS |
| list_markets_closed | PASS |
| get_resolutions_closed（已结算） | PASS |

### 3.2 默认响应体积（prove 默认样本）

| 证据文件 | 大小 |
|---|---|
| `list_events.json` | 7.8 KB |
| `get_event.json` | 7.5 KB |
| `search_markets.json` | 6.7 KB |
| `get_order_book_summary.json` | 0.9 KB |
| `get_live_volume.json` | 1.0 KB |
| `get_resolutions_open.json` | 0.9 KB |
| `get_resolutions_closed.json` | 0.9 KB |

默认列表/搜索返回 `marketsReturned=0`、`marketsTruncated=true`，符合 `market_detail=none`。  
`get_event` 默认 summary 市场字段为：`id/slug/question/conditionId/closed/volume/volume24hr/outcomes`。

### 3.3 补充体积抽检（PRD 体育大事件 / 政治事件）

经 MCP 实盘调用（非 prove 脚本默认样本）：

| 场景 | 结果 |
|---|---|
| 体育大事件 `get_event` 默认（Celtics vs. Mavericks，`marketsTotal=520`） | **16.4 KB**，返回 20 条 summary，`marketsTruncated=true` |
| 同事件 `market_detail=full&markets_limit=20` | **40.0 KB**（仍 < 50 KB） |
| 同事件 `list_events` 默认 | **2.3 KB**，不嵌套市场 |
| 政治事件 `get_event` 默认（Democratic Nominee 2028，`marketsTotal=128`） | **18.1 KB**，返回 20 条 |
| 体育大事件 `get_live_volume`（limit=20） | **3.1 KB**；`marketsTotal=153`，本地截断；`unit=shares`，`metric=cumulative taker volume` |

结论：常规默认调用满足 PRD「< 50 KB」目标；显式 `full` 体积由调用方承担。

### 3.4 新工具实盘字段抽查

**get_resolutions**

- 未结算样本：`status=posed`，`winningOutcomeIndex=null`
- 已结算样本：`status=resolved`，`payouts=[0,1000000]`，修复后 `winningOutcomeIndex=1`
- 未宣布争议胜负；空记录不作为错误

**get_order_book_summary**

- `derived=true`
- 含 `bestBid/bestAsk/midpoint/spread/spreadPercent/depth`
- 指标为插件派生，非官方字段

**get_live_volume**

- `unit=shares`
- `metric=cumulative taker volume`（累计 taker 量，不是 24h 热度）
- 支持本地 `marketsTotal` / `marketsTruncated`

## 4. 缺陷与修复

### BUG-1：已结算二元市场无法推导胜者（P1，已修复）

- **发现方式**：首次实盘 `get_resolutions_closed` 返回 `payouts=[0,1000000]`，但 `winningOutcomeIndex=null`
- **根因**：`mapResolution` 只识别 `0/1` 与 `1/0`，未兼容 Data API 实盘常见的缩放全有/全无 payout
- **修复**：一侧 `>0` 且另一侧 `===0` 时判定胜者；等分（如 `0.5/0.5`、`5e5/5e5`）或两侧均非零时仍返回 `null`
- **验证**：离线新增缩放用例后 35/35；复跑 prove 后已结算样本 `winningOutcomeIndex=1`

## 5. PRD 验收对照

| 验收项 | 状态 |
|---|---|
| 常规默认调用 < 50 KB | 通过（默认样本与 520 市场体育事件抽检） |
| 离线测试全过（体积、分页、结算、盘口边界） | 通过（35/35） |
| 实盘 prove 全过；结算覆盖已结算+未结算；盘口摘要与 live volume 有证据 | 通过（22/22） |
| README / SKILL 明示默认行为与指标口径 | 开发提交已同步；本报告后更新验证快照状态 |

## 6. 结论与建议

**v0.3.0 可视为离线 + 实盘验证通过。**

建议后续：

1. 将本轮修复（结算 payout 量纲）与更新后的 `prove-evidence/`、本报告一并提交到 `feat/v3-usability-and-resolution`
2. 合并前在 IDE 重载本地插件，确认 tools/list 出现 17 个工具
3. Grok Bot / Hosted Cloud Agent 需从仪表盘/市场刷新插件后才能用到 v0.3.0 新工具与默认瘦身行为

## 7. 复现命令

```bash
git checkout feat/v3-usability-and-resolution
node --test tests/*.test.mjs
node scripts/prove-local.mjs
```
