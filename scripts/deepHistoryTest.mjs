#!/usr/bin/env node
// deepHistoryTest.mjs — offline test for src/lib/deepHistory.mjs: a deepened record keeps the
// ten-year window in `history` (every median, sum and audit reads it) and only the record table
// sees the early rows and the hand-transcribed pre-XBRL years.
import assert from "node:assert/strict";
import fs from "node:fs";
import { HISTORY_WINDOW, historyDepth, splitDeepHistory, recordCompany } from "../src/lib/deepHistory.mjs";

const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ fy: from + i, lines: { revenue: 100 + i } }));

// Depth: TTWO reads twenty years, everyone else the window.
assert.equal(historyDepth("TTWO"), 20);
assert.equal(historyDepth("ttwo"), 20);
assert.equal(historyDepth("AAPL"), HISTORY_WINDOW);

// Split: the window stays ten years and newest-last; the rest moves to historyEarly.
const deep = splitDeepHistory({ ticker: "TTWO", history: rows(2009, 2026) });
assert.deepEqual(deep.history.map((h) => h.fy), rows(2017, 2026).map((h) => h.fy));
assert.deepEqual(deep.historyEarly.map((h) => h.fy), rows(2009, 2016).map((h) => h.fy));
const plain = splitDeepHistory({ ticker: "AAPL", history: rows(2017, 2026), historyEarly: [{ fy: 1 }] });
assert.equal(plain.history.length, 10);
assert.equal("historyEarly" in plain, false, "a ten-year record carries no early block");

// Record table: pre-XBRL years, then fetched early years, then the window, with no duplicates.
const pre = { companies: { TTWO: [{ fy: 2008, lines: { revenue: 2 } }, { fy: 2007, lines: { revenue: 1 } }, { fy: 2009, lines: { revenue: -1 } }] } };
const rec = recordCompany(deep, pre);
assert.deepEqual(rec.history.map((h) => h.fy), rows(2007, 2026).map((h) => h.fy));
assert.equal(rec.history.find((h) => h.fy === 2009).lines.revenue, 100, "a fetched year beats a transcribed one");
assert.equal(deep.history.length, 10, "the record table's copy never touches the company itself");
// Before its first deep refresh a record is still ten years deep: transcribed years that would
// leave a hole are not joined.
const notYet = { ticker: "TTWO", history: rows(2017, 2026) };
assert.equal(recordCompany(notYet, pre), notYet);
// A ten-year record with no supplement is returned as is.
const ten = { ticker: "AAPL", history: rows(2017, 2026) };
assert.equal(recordCompany(ten, pre), ten);
// A stale early block that overlaps the window is ignored where it overlaps.
const stale = recordCompany({ ticker: "X", history: rows(2017, 2026), historyEarly: rows(2014, 2018) }, null);
assert.deepEqual(stale.history.map((h) => h.fy), rows(2014, 2026).map((h) => h.fy));

// The shipped supplement: every row names its filings and carries the headline lines.
const file = JSON.parse(fs.readFileSync(new URL("../src/data/historyPreXbrl.json", import.meta.url), "utf8"));
for (const [t, list] of Object.entries(file.companies)) {
  for (const r of list) {
    assert.ok(Number.isInteger(r.fy) && r.periodEnd && r.sources?.flows && r.sources?.balance, `${t} ${r.fy}: fy, period end and sources`);
    for (const k of ["revenue", "operatingIncome", "netIncome", "cashFromOps", "capex", "sharesDiluted", "stockholdersEquity"]) assert.equal(typeof r.lines[k], "number", `${t} ${r.fy}: ${k}`);
    const L = r.lines;
    assert.equal(L.revenue - L.costOfRevenue, L.grossProfit, `${t} ${r.fy}: gross profit ties`);
    assert.equal(L.cashFromOps + L.cfInvesting + L.cfFinancing + L.fxEffect, L.deltaCash, `${t} ${r.fy}: cash walk ties`);
  }
}

console.log("deepHistoryTest: ok");
