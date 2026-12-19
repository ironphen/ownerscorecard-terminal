#!/usr/bin/env node
// recordSummaryTest.mjs: the record table's summary fold-out (lib/recordSummary.mjs, read by
// components/TenYear.astro). Synthetic series only, so no data refresh can stale it.
import { readFileSync } from "node:fs";
import { summaryWindows, summarize, pctSigned, pctPlain } from "../src/lib/recordSummary.mjs";

let failed = 0;
const t = (name, ok) => { if (!ok) { failed++; console.error(`✗ ${name}`); } else console.log(`ok ${name}`); };
const near = (a, b) => Math.abs(a - b) < 1e-9;
const years = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// Windows
const w10 = summaryWindows(years(2016, 2025));
t("a ten-column record gets 3-yr, 5-yr and its 9-yr full span", JSON.stringify(w10.map((w) => w.label)) === '["3-yr","5-yr","9-yr"]' && w10[2].full);
const w20 = summaryWindows(years(2007, 2026));
t("a twenty-year record adds 10-yr before its 19-yr span", JSON.stringify(w20.map((w) => w.label)) === '["3-yr","5-yr","10-yr","19-yr"]');
t("a 5-yr span is the full column, not twice", JSON.stringify(summaryWindows(years(2020, 2025)).map((w) => w.label)) === '["3-yr","5-yr"]');
t("a two-year span has no fold-out", summaryWindows([2024, 2025]).length === 0);

const fys = years(2016, 2025);
const [w3, w5, wFull] = w10;
// Revenue doubling over 5 years: 100 → 200 from FY2020 to FY2025
const rev = fys.map((fy) => ({ fy, v: 100 * Math.pow(2, (fy - 2020) / 5) }));
const g5 = summarize(rev, "g", w5, fys);
t("a 5-yr CAGR runs from FY2020 to FY2025", g5 && near(g5.value, Math.pow(2, 1 / 5) - 1) && g5.from === 2020 && g5.to === 2025 && g5.yrs === 5);
const gF = summarize(rev, "g", wFull, fys);
t("the full CAGR runs over the whole span", gF && gF.yrs === 9 && near(gF.value, Math.pow(2, 1 / 5) - 1));
t("a rate stops at the latest fiscal year: a blank latest year has none", summarize(rev.slice(0, -1), "g", w5, fys) === null);
t("a windowed rate needs its start year", summarize(rev.filter((p) => p.fy !== 2020), "g", w5, fys) === null);
const late = rev.filter((p) => p.fy >= 2021);
const gLate = summarize(late, "g", wFull, fys);
t("the full rate says its shorter span where the series starts late", gLate && gLate.yrs === 4 && gLate.from === 2021);
const lossy = rev.map((p) => (p.fy === 2020 ? { ...p, v: -5 } : p));
t("an endpoint at or below zero has no rate", summarize(lossy, "g", w5, fys)?.nm === true);
t("…but the other windows still read", summarize(lossy, "g", w3, fys)?.value > 0);

// Averages
const mgn = fys.map((fy) => ({ fy, v: (fy - 2015) / 100 })); // 1%..10%
const a3 = summarize(mgn, "a", w3, fys);
t("a 3-yr average is the mean of the latest three fiscal years", a3 && near(a3.value, 0.09) && a3.count === 3 && a3.from === 2023);
const aF = summarize(mgn, "a", wFull, fys);
t("the full average takes every year", aF && near(aF.value, 0.055) && aF.count === 10);
t("a windowed average needs every year in its window", summarize(mgn.filter((p) => p.fy !== 2024), "a", w3, fys) === null);
t("…while the full one takes the years printed", summarize(mgn.filter((p) => p.fy !== 2018), "a", wFull, fys)?.count === 9);

// Totals
const buy = fys.map((fy) => ({ fy, v: 10 }));
t("a 5-yr total adds the latest five years", near(summarize(buy, "t", w5, fys).value, 50));
const gw = [{ fy: 2019, v: 7 }, { fy: 2024, v: 3 }];
t("a write-down total counts a blank year as none", near(summarize(gw, "t0", w5, fys).value, 3) && near(summarize(gw, "t0", wFull, fys).value, 10));
t("…and reads zero over a window with none", summarize([{ fy: 2017, v: 7 }], "t0", w3, fys)?.value === 0);

t("formats", pctSigned(0.0832) === "+8.3%" && pctSigned(-0.05) === "−5.0%" && pctPlain(0.234) === "23.4%" && pctPlain(-0.01) === "−1.0%");

// Every summary mode the record names is one this module reads
const src = readFileSync("src/components/TenYear.astro", "utf8");
const modes = [...src.matchAll(/\bs: "(\w+)", n: \(L\) =>/g)].map((m) => m[1]);
t(`the record's rows name only known modes (${modes.length} rows)`, modes.length > 60 && modes.every((m) => ["g", "a", "ax", "t", "t0"].includes(m)));

if (failed) { console.error(`\n❌ recordSummaryTest: ${failed} failure(s).`); process.exit(1); }
console.log("\n✅ recordSummaryTest passed.");
