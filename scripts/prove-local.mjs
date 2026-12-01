#!/usr/bin/env node
/**
 * Local prove: speak MCP stdio to server.mjs and hit official Polymarket
 * endpoints via the tools (market list, prices/book, trades).
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const evidenceDir = path.join(root, "prove-evidence");

function rpc(proc, message) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for response to ${message.method}`));
    }, 30000);
    let buf = "";
    const onData = (chunk) => {
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed;
        try {
          parsed = JSON.parse(trimmed);
        } catch (err) {
          cleanup();
          reject(new Error(`Invalid JSON from server: ${trimmed}`));
          return;
        }
        if (parsed.id === message.id) {
          cleanup();
          resolve(parsed);
          return;
        }
      }
    };
    const onExit = (code) => {
      cleanup();
      reject(new Error(`Server exited with code ${code} before responding`));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      proc.stdout.off("data", onData);
      proc.off("exit", onExit);
    };
    proc.stdout.on("data", onData);
    proc.on("exit", onExit);
    proc.stdin.write(JSON.stringify(message) + "\n");
  });
}

function parseToolPayload(response) {
  if (response.error) throw new Error(`RPC error: ${JSON.stringify(response.error)}`);
  const result = response.result;
  const text = result?.content?.[0]?.text;
  let body = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* keep text */
  }
  return { isError: Boolean(result?.isError), body };
}

function summarizeMarkets(payload) {
  const markets = payload?.markets ?? [];
  return {
    source: payload.source,
    count: payload.count,
    samples: markets.slice(0, 2).map((m) => ({
      id: m.id,
      slug: m.slug,
      question: m.question,
      conditionId: m.conditionId,
      version: m.version,
      closed: m.closed,
      acceptingOrders: m.acceptingOrders,
      outcomes: m.outcomes,
      events: m.events,
      assetIdSource: m.assetIdSource,
    })),
  };
}

function summarizeBook(payload) {
  const book = payload?.orderBook ?? {};
  return {
    source: payload.source,
    market: book.market,
    assetId: book.assetId,
    timestamp: book.timestamp,
    hash: book.hash,
    minOrderSize: book.minOrderSize,
    tickSize: book.tickSize,
    negRisk: book.negRisk,
    lastTradePrice: book.lastTradePrice,
    bidCount: Array.isArray(book.bids) ? book.bids.length : null,
    askCount: Array.isArray(book.asks) ? book.asks.length : null,
    bestBidLast: Array.isArray(book.bids) ? book.bids.at(-1) : null,
    bestAskLast: Array.isArray(book.asks) ? book.asks.at(-1) : null,
  };
}

function summarizeTrades(payload) {
  const trades = payload?.trades ?? [];
  return {
    source: payload.source,
    pagination: payload.pagination,
    count: trades.length,
    samples: trades.slice(0, 2).map((t) => ({
      side: t.side,
      tokenId: t.tokenId,
      conditionId: t.conditionId,
      size: t.size,
      price: t.price,
      timestamp: t.timestamp,
      transactionHash: t.transactionHash,
      title: t.title,
      outcome: t.outcome,
      proxyWallet: t.proxyWallet
        ? `${String(t.proxyWallet).slice(0, 6)}…${String(t.proxyWallet).slice(-4)}`
        : null,
    })),
  };
}

async function main() {
  await mkdir(evidenceDir, { recursive: true });
  const proc = spawn("node", [path.join(root, "server.mjs")], {
    cwd: root,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, PLUGIN_ROOT: root },
  });
  const stderrChunks = [];
  proc.stderr.on("data", (c) => stderrChunks.push(c.toString()));

  const evidence = { startedAt: new Date().toISOString(), steps: [] };
  const record = (name, ok, detail) => {
    evidence.steps.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
    if (!ok) console.error(typeof detail === "string" ? detail : JSON.stringify(detail, null, 2));
  };

  try {
    const init = await rpc(proc, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        clientInfo: { name: "prove-local", version: "0.1.0" },
        capabilities: {},
      },
    });
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
    );
    record("mcp initialize", Boolean(init.result?.serverInfo), init.result ?? init.error);

    const listed = await rpc(proc, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const toolNames = (listed.result?.tools ?? []).map((t) => t.name);
    const expected = [
      "list_markets",
      "get_market",
      "get_order_book",
      "get_prices",
      "list_trades",
      "get_price_history",
      "list_events",
      "get_event",
      "search_markets",
      "list_tags",
      "list_holders",
      "get_open_interest",
      "get_batch_prices",
      "get_batch_order_books",
      "get_resolutions",
      "get_order_book_summary",
      "get_live_volume",
    ];
    const missing = expected.filter((n) => !toolNames.includes(n));
    record("mcp tools/list", missing.length === 0, { toolNames, missing });

    const marketsRes = await rpc(proc, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "list_markets",
        arguments: { closed: false, limit: 5, enable_order_book_only: undefined },
      },
    });
    const marketsPayload = parseToolPayload(marketsRes);
    const first = marketsPayload.body?.markets?.[0];
    const assetId = first?.outcomes?.find((o) => o.assetId)?.assetId;
    const conditionId = first?.conditionId;
    const marketOk = !marketsPayload.isError && Boolean(first?.id) && Boolean(assetId);
    record("list_markets (Gamma live)", marketOk, summarizeMarkets(marketsPayload.body));
    await writeFile(
      path.join(evidenceDir, "list_markets.json"),
      JSON.stringify(marketsPayload.body, null, 2),
    );

    if (!assetId) throw new Error("No outcome assetId in listed markets; cannot prove book/prices");

    const bookRes = await rpc(proc, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_order_book", arguments: { token_id: assetId } },
    });
    const bookPayload = parseToolPayload(bookRes);
    const book = bookPayload.body?.orderBook;
    const bookOk =
      !bookPayload.isError &&
      Boolean(book?.assetId) &&
      Array.isArray(book?.bids) &&
      Array.isArray(book?.asks);
    record("get_order_book (CLOB live)", bookOk, summarizeBook(bookPayload.body));
    await writeFile(
      path.join(evidenceDir, "get_order_book.json"),
      JSON.stringify(bookPayload.body, null, 2),
    );

    const pricesRes = await rpc(proc, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "get_prices", arguments: { token_id: assetId } },
    });
    const pricesPayload = parseToolPayload(pricesRes);
    const quote = pricesPayload.body?.priceQuote;
    const pricesOk = !pricesPayload.isError && Boolean(quote?.assetId);
    record("get_prices (CLOB live)", pricesOk, pricesPayload.body);
    await writeFile(
      path.join(evidenceDir, "get_prices.json"),
      JSON.stringify(pricesPayload.body, null, 2),
    );

    const tradesArgs = conditionId
      ? { condition: conditionId, limit: 5 }
      : { limit: 5 };
    const tradesRes = await rpc(proc, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "list_trades", arguments: tradesArgs },
    });
    const tradesPayload = parseToolPayload(tradesRes);
    const tradesOk =
      !tradesPayload.isError &&
      Array.isArray(tradesPayload.body?.trades) &&
      Boolean(tradesPayload.body?.pagination);
    record("list_trades (Data API v2 live)", tradesOk, summarizeTrades(tradesPayload.body));
    await writeFile(
      path.join(evidenceDir, "list_trades.json"),
      JSON.stringify(tradesPayload.body, null, 2),
    );

    if (first?.id) {
      const oneRes = await rpc(proc, {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "get_market", arguments: { id: first.id } },
      });
      const onePayload = parseToolPayload(oneRes);
      record(
        "get_market (Gamma live)",
        !onePayload.isError && onePayload.body?.market?.id === first.id,
        {
          source: onePayload.body?.source,
          id: onePayload.body?.market?.id,
          slug: onePayload.body?.market?.slug,
          question: onePayload.body?.market?.question,
          conditionId: onePayload.body?.market?.conditionId,
          version: onePayload.body?.market?.version,
          outcomes: onePayload.body?.market?.outcomes,
        },
      );
    }

    // ─── v2 tools: same live MCP stdio transport, one call per tool ───

    let nextId = 100;
    async function proveV2(tool, args, check, evidenceName = tool) {
      const response = await rpc(proc, {
        jsonrpc: "2.0",
        id: nextId++,
        method: "tools/call",
        params: { name: tool, arguments: args },
      });
      const payload = parseToolPayload(response);
      record(`${evidenceName} (live)`, !payload.isError && check(payload.body), {
        source: payload.body?.source,
        ...summarizeV2(tool, payload.body),
      });
      await writeFile(
        path.join(evidenceDir, `${evidenceName}.json`),
        JSON.stringify(payload.body, null, 2),
      );
      return payload.body;
    }

    function summarizeV2(tool, body) {
      switch (tool) {
        case "get_price_history":
          return { count: body?.count, first: body?.points?.[0], last: body?.points?.at(-1) };
        case "list_events":
          return {
            count: body?.count,
            nextCursor: body?.nextCursor,
            first: body?.events?.[0]
              ? { id: body.events[0].id, slug: body.events[0].slug, title: body.events[0].title, markets: body.events[0].markets?.length }
              : null,
          };
        case "get_event":
          return { id: body?.event?.id, title: body?.event?.title, markets: body?.event?.markets?.length };
        case "search_markets":
          return { events: body?.events?.length, tags: body?.tags?.length, pagination: body?.pagination };
        case "list_tags":
          return { count: body?.count, samples: body?.tags?.slice(0, 3) };
        case "list_holders":
          return {
            outcomes: body?.outcomes?.length,
            top: body?.outcomes?.[0]?.holders?.slice(0, 2).map((h) => ({
              wallet: h.wallet ? `${h.wallet.slice(0, 6)}…${h.wallet.slice(-4)}` : null,
              amount: h.amount,
              pseudonym: h.pseudonym,
            })),
          };
        case "get_open_interest":
          return { rows: body?.openInterest };
        case "get_batch_prices":
          return { prices: body?.prices };
        case "get_batch_order_books":
          return {
            count: body?.count,
            books: body?.orderBooks?.map((book) => ({
              assetId: book.assetId,
              bids: book.bids?.length,
              asks: book.asks?.length,
            })),
          };
        case "get_resolutions":
          return {
            count: body?.count,
            rows: body?.resolutions?.slice(0, 2).map((row) => ({
              conditionId: row.conditionId,
              status: row.status,
              payouts: row.payouts,
              winningOutcomeIndex: row.winningOutcomeIndex,
            })),
          };
        case "get_order_book_summary":
          return {
            bestBid: body?.bestBid,
            bestAsk: body?.bestAsk,
            midpoint: body?.midpoint,
            spreadPercent: body?.spreadPercent,
            depth: body?.depth,
          };
        case "get_live_volume":
          return {
            totalShares: body?.takerVolumeTotalShares,
            marketsTotal: body?.marketsTotal,
            markets: body?.markets?.slice(0, 2),
          };
        default:
          return {};
      }
    }

    const assetIds = (first?.outcomes ?? []).map((o) => o.assetId).filter(Boolean).slice(0, 2);

    await proveV2(
      "get_price_history",
      { token_id: assetId, interval: "1d", limit: 5 },
      (body) => Array.isArray(body?.points) && body.points.length > 0,
    );

    const eventsBody = await proveV2(
      "list_events",
      { closed: false, limit: 2, order: "volume24hr", ascending: false },
      (body) => Array.isArray(body?.events) && body.events.length > 0,
    );
    const firstEvent = eventsBody?.events?.[0];

    if (firstEvent?.id) {
      await proveV2("get_event", { id: firstEvent.id }, (body) => body?.event?.id === firstEvent.id);
    }

    // Search a real term taken from live data rather than a hardcoded topic.
    const query = (firstEvent?.title ?? first?.question ?? "").split(/\s+/).slice(0, 3).join(" ");
    if (query) {
      await proveV2("search_markets", { q: query, limit_per_type: 2 }, (body) => Array.isArray(body?.events));
    }

    await proveV2("list_tags", { limit: 3 }, (body) => Array.isArray(body?.tags) && body.tags.length > 0);

    if (conditionId) {
      await proveV2(
        "list_holders",
        { condition: conditionId, limit: 3 },
        (body) => Array.isArray(body?.outcomes) && body.outcomes.length > 0,
      );
      await proveV2(
        "get_open_interest",
        { condition: conditionId },
        (body) => Array.isArray(body?.openInterest),
      );
    }
    await proveV2(
      "get_open_interest",
      {},
      (body) => (body?.openInterest ?? []).some((row) => row.scope === "global"),
      "get_open_interest_global",
    );

    if (assetIds.length) {
      await proveV2(
        "get_batch_prices",
        { token_ids: assetIds },
        (body) => body?.prices?.length === assetIds.length,
      );
      await proveV2(
        "get_batch_order_books",
        { token_ids: assetIds },
        (body) => body?.count === assetIds.length,
      );
      await proveV2(
        "get_order_book_summary",
        { token_id: assetId, depth_percent: [1, 5] },
        (body) => body?.derived === true && Array.isArray(body?.depth),
      );
    }

    if (firstEvent?.id) {
      await proveV2(
        "get_live_volume",
        { event_id: firstEvent.id, limit: 5 },
        (body) => Array.isArray(body?.markets) && typeof body?.marketsTotal === "number",
      );
    }

    // Resolution evidence should include both an open and a closed market.
    if (conditionId) {
      await proveV2(
        "get_resolutions",
        { condition: conditionId },
        (body) => Array.isArray(body?.resolutions),
        "get_resolutions_open",
      );
    }
    const closedBody = await proveV2(
      "list_markets",
      { closed: true, limit: 1 },
      (body) => Array.isArray(body?.markets),
      "list_markets_closed",
    );
    const closedCondition = closedBody?.markets?.[0]?.conditionId;
    if (closedCondition) {
      await proveV2(
        "get_resolutions",
        { condition: closedCondition },
        (body) => Array.isArray(body?.resolutions),
        "get_resolutions_closed",
      );
    }
  } catch (err) {
    record("prove runner", false, err.message);
  } finally {
    proc.stdin.end();
    proc.kill();
  }

  if (stderrChunks.length) {
    evidence.stderr = stderrChunks.join("");
  }
  evidence.finishedAt = new Date().toISOString();
  const failed = evidence.steps.filter((s) => !s.ok);
  evidence.passed = failed.length === 0;
  await writeFile(path.join(evidenceDir, "summary.json"), JSON.stringify(evidence, null, 2));
  console.log(`\n${evidence.passed ? "ALL PASSED" : `${failed.length} FAILED`}  evidence: ${evidenceDir}`);
  process.exit(evidence.passed ? 0 : 1);
}

main();
