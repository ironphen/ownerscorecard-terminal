#!/usr/bin/env node
// probeFilingNotes.mjs — diagnostics, run from the Probes workflow. Reads a sample of annual
// reports as documents (filingBlocks.mjs) and prints what they hold, packed, so a reader can be
// designed and measured away from CI. Writes nothing.
import fs from "node:fs";
import zlib from "node:zlib";
import { fetch } from "undici";
import { blocksOf, factsOf } from "./filingBlocks.mjs";

const HEADERS = { "User-Agent": process.env.SEC_USER_AGENT || "OwnerScorecard research", "Accept-Encoding": "gzip, deflate" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (f) => JSON.parse(fs.readFileSync(new URL(`../src/data/${f}`, import.meta.url), "utf8")).companies;
const L = read("language.json");
const F = read("fundamentals.json").filter((c) => L[c.ticker]?.sourceUrl);
const N = Number(process.env.PROBE_N || 150);

let list = (process.env.TICKERS || "").split(",").map((s) => s.trim()).filter(Boolean);
if (!list.length) {
  // A fixed draw: two versions of a reader are compared on the same filings.
  let seed = 42;
  const r = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = new Set(["AAPL", "SWKS", "DKS", "KO", "NVDA", "CAT", "CMG", "HD", "MSFT", "QRVO", "BA", "F", "PG", "LMT", "DE", "COST"].filter((t) => L[t]));
  while (pick.size < Math.min(N, F.length)) pick.add(F[Math.floor(r() * F.length)].ticker);
  list = [...pick];
}

const WANT = /Concentration|LossContingenc|Litigation|RemainingPerformance|SubsequentEvent|EstimateOfPossibleLoss|PurchaseObligation/i;
for (const t of list) {
  try {
    const url = L[t].sourceUrl;
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${res.status}`); }
    const html = await res.text();
    const blocks = blocksOf(html).map((b) => (b.k === "t" ? { k: "t", x: "", rows: b.rows.slice(0, 60) } : b));
    const facts = factsOf(html).filter((f) => WANT.test(f.tag) || Object.entries(f.dims).some(([a, m]) => /SubsequentEvent|MajorCustomers|LitigationCase/i.test(a + m)));
    const packed = zlib.gzipSync(JSON.stringify({ t, url, size: html.length, blocks, facts }), { level: 9 }).toString("base64");
    const parts = packed.match(/.{1,20000}/g);
    parts.forEach((p, i) => console.log(`@@${t}|${i}|${parts.length}|${p}`));
  } catch (e) {
    console.log(`!! ${t} ${e.message}`);
  }
  await sleep(150);
}
