# Handoff：polymarket-data v0.2.0 实盘验证结果

- 日期：2026-12-01（Asia/Shanghai）
- 分支：`feat/v2-data-expansion`
- 仓库：https://github.com/Zach0911/polymarket-data
- 版本：0.2.0

## 结论

v2 新增 9 个只读工具**无需代码修改**。离线 24/24 通过；实盘 `node scripts/prove-local.mjs` 17/17 步通过（MCP 初始化 + tools/list + 14 个工具）。证据在 `prove-evidence/`。

## 工具清单（Grok Bot 可用时）

发现：`search_markets`、`list_events`、`get_event`、`list_tags`、`list_markets`、`get_market`  
价格深度：`get_prices`、`get_batch_prices`、`get_order_book`、`get_batch_order_books`、`get_price_history`  
活跃度：`list_trades`、`list_holders`、`get_open_interest`

## 给 Grok Bot 的使用注意

1. Grok Bot **不会**加载 `~/.cursor/plugins/local`；需从 Cursor 仪表盘/市场安装或更新本插件后才会出现上述新工具。
2. 本插件只读公开数据：不下单、不给交易建议。预测市场价格仅作旁证。
3. 典型链路：`search_markets` / `list_events` → 取 `conditionId` / `outcomes[].assetId` → 价格、历史、持仓、未平仓量。
4. `get_price_history` 三模式互斥：`interval` 或 `start`+`end`（≤15 天）或 `as_of`。
5. 持仓 `amount` 单位是份额；未平仓量单位是 USDC。

## 验证命令

```bash
node --test tests/*.test.mjs
node scripts/prove-local.mjs
```

实盘起始时间：`2026-12-01T00:23:13.148Z`（见 `prove-evidence/summary.json`）。
