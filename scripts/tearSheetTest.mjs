#!/usr/bin/env node
// tearSheetTest.mjs — holds the ten-year lines at the top of a company page (lib/tearSheet.mjs)
// to the record table beneath them (components/TenYear.astro).
//
// The sheet repeats a handful of the record's rows, so it has to read them by the record's own
// rules or the page shows one figure two ways. The record is an Astro component and cannot be
// imported here, so this gate reads its SOURCE: the row sets, the business-model key, and the
// cell expression of every row the sheet borrows. It then walks every company in all four pools
// and requires, cell by cell, that the sheet prints exactly what the record prints.
//
// Nothing here pins a company's figure, so a data refresh cannot stale it. What fails it is a
// change to the record's rules that the sheet has not followed (a row dropped from a business
// model's set, a new guard on a cell, a different share basis): fix lib/tearSheet.mjs to match.
import { readFileSync } from "node:fs";
import { TEAR_ROWS, TEAR_SETS, recordSetKey, resolveSetKey, tearSheetRows, fmtCount } from "../src/lib/tearSheet.mjs";
import { classify, financialKind, financialSubtype } from "../src/lib/archetype.mjs";
import { topLineRevenue, debtReliable, oiReliable, fmtMoney } from "../src/lib/fundamentals.mjs";
import { splitFactorsByFy } from "../src/lib/capital.mjs";

let failed = 0;
const t = (name, ok) => { if (!ok) { failed++; console.error(`✗ ${name}`); } else console.log(`ok ${name}`); };
const done = () => {
  if (failed) { console.error(`\n❌ tearSheetTest: ${failed} failure(s).`); process.exit(1); }
  console.log("\n✅ tearSheetTest passed.");
};

const src = readFileSync("src/components/TenYear.astro", "utf8");
const fm = src.split(/^---\s*$/m)[1] || "";
const noComments = (s) => s.replace(/^\s*\/\/.*$/gm, "");
const rowKeys = (s) => [...s.matchAll(/\bROW\.(\w+)/g)].map((m) => m[1]);

// ---- 1. The record's row sets, read from its source ----
const fullSrc = fm.match(/^const FULL = \[([\s\S]*?)^\];/m);
const utilSrc = fm.match(/^const UTILITY = \(\(\) => \{([\s\S]*?)^\}\)\(\);/m);
const setsSrc = fm.match(/^const SETS = \{([\s\S]*?)^\};/m);
t("the record's FULL, UTILITY and SETS are where this gate reads them", !!(fullSrc && utilSrc && setsSrc));
if (!(fullSrc && utilSrc && setsSrc)) done();
const FULL = rowKeys(noComments(fullSrc[1]));
const NAMED = { FULL, UTILITY: [...new Set([...FULL, ...rowKeys(noComments(utilSrc[1]))])] };
const SETS = {};
for (const m of noComments(setsSrc[1]).matchAll(/(\w+):\s*(\[[^\]]*\]|[A-Z]+)\s*,/g)) SETS[m[1]] = m[2][0] === "[" ? rowKeys(m[2]) : NAMED[m[2]];
const setNames = Object.keys(SETS).sort();
t(`the record's row sets parse (${setNames.length}: ${setNames.join(", ")})`, setNames.length >= 10 && setNames.every((k) => Array.isArray(SETS[k]) && SETS[k].length >= 10) && !!SETS.general);

t("every record row set has a sheet list, and no sheet list names a set the record lacks",
  JSON.stringify(Object.keys(TEAR_SETS).sort()) === JSON.stringify(setNames));
for (const k of Object.keys(TEAR_SETS)) {
  const stray = TEAR_SETS[k].filter((r) => !(SETS[k] || []).includes(r));
  t(`${k}: every sheet row is one of the record's rows for that business model${stray.length ? ` (not in the record: ${stray.join(", ")})` : ""}`, stray.length === 0);
  t(`${k}: no row twice, every row defined`, new Set(TEAR_SETS[k]).size === TEAR_SETS[k].length && TEAR_SETS[k].every((r) => TEAR_ROWS[r]));
}

// ---- 2. The record's label and cell expression for every row the sheet borrows ----
// Each borrowed row is a one-line entry in the record's ROW catalog:  key: { label: …, short: …, get: (L) => … },
const recRow = {};
for (const key of Object.keys(TEAR_ROWS)) {
  const m = fm.match(new RegExp(`^\\s+${key}: \\{ label: (.+?), short: .*?get: (\\(L\\) => .+) \\},\\s*$`, "m"));
  t(`the record's ${key} row is a one-line entry this gate can read`, !!m);
  if (m) recRow[key] = new Function("company", "money", "fmtCount", "topLineRevenue", "oiOk", "debtOk", `return { label: ${m[1]}, get: ${m[2]} };`);
}
// The pieces of the record's frame the sheet restates. If one of these lines changes, the cell
// comparison below is no longer comparing against the record: update both, deliberately.
const FRAME = [
  ["years: history rows that carry revenue", "const hist = (company.history || []).filter((h) => h?.lines?.revenue != null);"],
  ["debt guard", "const debtOk = debtReliable(company.lines || {}) && debtReliable(company.ttm?.lines || {});"],
  ["operating-line guard", "const oiOk = oiReliable(company);"],
  ["currency", 'const ccy = company.currency || "USD";'],
  ["money cell", 'const money = (v) => (v == null ? "—" : fmtMoney(v, ccy));'],
  ["share basis: split factors over the fiscal years plus TTM", "const pts = cols.map((c, i) => ({ fy: i, shares: c.lines?.sharesDiluted > 0 ? c.lines.sharesDiluted : null, revenue: c.lines?.revenue, dividendsPaid: c.lines?.dividendsPaid, totalAssets: c.lines?.totalAssets }));"],
  ["share basis: rescale where the factor is not 1", "c.lines = { ...c.lines, sharesDiluted: c.lines.sharesDiluted * f };"],
  ["sparse-row floor", "const minFill = cols.length >= 6 ? 3 : 2;"],
  ["row set fallback", "const chosen = SETS[setKey] || SETS.general;"],
];
for (const [what, line] of FRAME) t(`the record still reads its ${what} the way the sheet mirrors`, fm.includes(line));
// The count format is the record's own, character for character.
{
  const m = fm.match(/^const fmtCount = \(v\) => \{[\s\S]*?^\};/m);
  const rec = m ? new Function(`${m[0]} return fmtCount;`)() : null;
  const probes = [null, 0, 999, 12_345, 4_560_000, 99_999_999, 100_000_000, 721_000_000, 999_500_000, 1_000_000_000, 15_204_137_000, -3_200_000];
  t("the share-count format is the record's", !!rec && probes.every((v) => rec(v) === fmtCount(v)));
}
// The business-model key: the record's own expression, evaluated beside the sheet's mirror.
const keySrc = fm.match(/^const setKey = (.+);\s*$/m);
t("the record's business-model key is a one-line expression this gate can read", !!keySrc);
let recSetKey = null;
if (keySrc) recSetKey = new Function("company", "fk", "financialSubtype", "sector", `return ${keySrc[1]};`);
// Every combination of the inputs the key is decided on, not only those today's pools contain:
// a mirror that agrees on the data by luck (a branch order no present company exercises) would
// otherwise pass here and fail on some later refresh.
if (recSetKey) {
  const diff = [];
  for (const curated of [undefined, "", "capital", "retail"])
    for (const fk of [null, undefined, "bank", "insurer", "reit", "managedCare", "fee", "somethingNew"])
      for (const life of [false, true])
        for (const rateRegulated of [undefined, false, true]) {
          const company = { sector: curated, rateRegulated };
          const want = recSetKey(company, fk, () => (life ? "life-insurer" : "pc-insurer"), { key: "shape" });
          const got = resolveSetKey({ curated, fk, life: fk === "insurer" && life, rateRegulated, shape: "shape" });
          if (want !== got) diff.push(`${JSON.stringify({ curated, fk, life, rateRegulated })}: sheet ${got} vs record ${want}`);
        }
  t(`the sheet decides the business-model key exactly as the record's expression does, on every combination of inputs${diff.length ? ` — ${diff.slice(0, 4).join("; ")}` : ""}`, diff.length === 0);
}

if (failed) done();

// ---- 3. Every company, every sheet cell, against the record's own cell ----
const load = (f) => { try { return JSON.parse(readFileSync("src/data/" + f, "utf8")).companies || []; } catch { return []; } };
const pools = { US: load("fundamentals.json"), ADR: load("fundamentals.adr.json"), JP: load("fundamentals.jp.json"), EU: load("fundamentals.eu.json") };
const bad = { key: [], threw: [], set: [], pruned: [], label: [], cell: [], ends: [], geometry: [], short: [], order: [], latest: [] };
const note = (list, s) => { if (list.length < 6) list.push(s); else if (list.length === 6) list.push("…"); };
let companies = 0, sheets = 0, cells = 0, rowsSeen = 0;
const census = {};

for (const [pool, list] of Object.entries(pools)) {
  for (const company of list) {
    companies++;
    const id = `${pool}:${company.ticker}`;
    let sheet;
    try { sheet = tearSheetRows(company); } catch (e) { note(bad.threw, `${id} ${e.message}`); continue; }

    // The record's frame for this company, restated from the lines pinned above.
    const hist = (company.history || []).filter((h) => h?.lines?.revenue != null);
    if (hist.length < 3) { if (sheet.rows.length) note(bad.short, id); continue; }
    let wantKey;
    try { wantKey = recSetKey(company, financialKind(company), financialSubtype, classify(company).sector); } catch (e) { note(bad.threw, `${id} record key: ${e.message}`); continue; }
    if (recordSetKey(company) !== wantKey || sheet.setKey !== wantKey) { note(bad.key, `${id} sheet ${sheet.setKey} vs record ${wantKey}`); continue; }
    const ccy = company.currency || "USD";
    const money = (v) => (v == null ? "—" : fmtMoney(v, ccy));
    const oiOk = oiReliable(company);
    const debtOk = debtReliable(company.lines || {}) && debtReliable(company.ttm?.lines || {});
    const cols = hist.map((h) => ({ lines: h.lines }));
    if (company.ttm?.lines) cols.push({ lines: company.ttm.lines });
    const pts = cols.map((c, i) => ({ fy: i, shares: c.lines?.sharesDiluted > 0 ? c.lines.sharesDiluted : null, revenue: c.lines?.revenue, dividendsPaid: c.lines?.dividendsPaid, totalAssets: c.lines?.totalAssets }));
    const fac = splitFactorsByFy(pts);
    cols.forEach((c, i) => {
      const f = fac.get(i) ?? 1;
      if (c.lines && c.lines.sharesDiluted != null && f !== 1) c.lines = { ...c.lines, sharesDiluted: c.lines.sharesDiluted * f };
    });
    const minFill = cols.length >= 6 ? 3 : 2;
    const chosen = SETS[wantKey] || SETS.general;

    if (sheet.years.length !== hist.length || sheet.years.some((y, i) => y !== hist[i].fy)) note(bad.ends, `${id} years`);
    if (sheet.rows.length) { sheets++; census[wantKey] = (census[wantKey] || 0) + 1; }
    let at = -1;
    for (const row of sheet.rows) {
      rowsSeen++;
      if (!chosen.includes(row.key)) { note(bad.set, `${id} ${row.key} (${wantKey})`); continue; }
      const order = (TEAR_SETS[wantKey] || TEAR_SETS.general).indexOf(row.key);
      if (order <= at) note(bad.order, `${id} ${row.key}`);
      at = order;
      const rec = recRow[row.key](company, money, fmtCount, topLineRevenue, oiOk, debtOk);
      const recCells = cols.map((c) => rec.get(c.lines));
      // The record would itself print this row (its own sparse-row floor, TTM column included).
      if (recCells.filter((c) => c !== "—").length < minFill) note(bad.pruned, `${id} ${row.key}`);
      if (row.label !== rec.label) note(bad.label, `${id} ${row.key}: "${row.label}" vs "${rec.label}"`);
      if (row.bars.length !== hist.length) { note(bad.ends, `${id} ${row.key} bar count`); continue; }
      row.bars.forEach((b, i) => {
        cells++;
        const mine = b.none ? "—" : b.text;
        // A share count the record prints as zero or below is not a count: the sheet leaves the year blank.
        const blankOk = row.key === "shares" && b.none && !(hist[i].lines.sharesDiluted > 0);
        if (mine !== recCells[i] && !blankOk) note(bad.cell, `${id} ${row.key} FY${hist[i].fy}: sheet ${mine} vs record ${recCells[i]}`);
        if (!b.none) {
          const fits = b.h >= 0 && b.b >= 0 && b.b + b.h <= 100.05 && (b.neg ? Math.abs(b.b + b.h - row.zero) < 0.11 : b.b === row.zero) && (b.h > 0 || row.values[i] === 0);
          if (!fits) note(bad.geometry, `${id} ${row.key} FY${hist[i].fy}: h${b.h} b${b.b} zero${row.zero}`);
        }
      });
      const firstCell = row.bars[0].none ? "—" : row.bars[0].text, lastCell = row.bars[hist.length - 1].none ? "—" : row.bars[hist.length - 1].text;
      if (row.first !== firstCell || row.last !== lastCell) note(bad.ends, `${id} ${row.key}: ${row.first}…${row.last}`);
      if (row.last === "—" || row.values.filter((v) => v != null).length < 3) note(bad.latest, `${id} ${row.key}`);
      if (row.hasNeg !== row.values.some((v) => v != null && v < 0)) note(bad.geometry, `${id} ${row.key} hasNeg`);
    }
  }
}

const show = (l) => (l.length ? ` — ${l.join("; ")}` : "");
t(`the pools loaded (${Object.entries(pools).map(([p, l]) => `${p} ${l.length}`).join(", ")})`, pools.US.length > 1000 && pools.JP.length > 50);
t(`no company makes the sheet throw${show(bad.threw)}`, bad.threw.length === 0);
t(`the sheet resolves every company to the record's own business-model key${show(bad.key)}`, bad.key.length === 0);
t(`a record under three years draws no sheet${show(bad.short)}`, bad.short.length === 0);
t(`no sheet row falls outside the record's row set for that company${show(bad.set)}`, bad.set.length === 0);
t(`no sheet row is one the record itself prunes as too sparse${show(bad.pruned)}`, bad.pruned.length === 0);
t(`every sheet row carries the record's label${show(bad.label)}`, bad.label.length === 0);
t(`every sheet cell is the record's cell, character for character (${cells.toLocaleString("en-US")} cells, ${rowsSeen.toLocaleString("en-US")} rows, ${sheets.toLocaleString("en-US")} of ${companies.toLocaleString("en-US")} companies)${show(bad.cell)}`, bad.cell.length === 0 && cells > 100_000);
t(`first and latest figures are the first and latest fiscal-year cells${show(bad.ends)}`, bad.ends.length === 0);
t(`every sheet row has a figure in the latest fiscal year and at least three years in all${show(bad.latest)}`, bad.latest.length === 0);
t(`rows keep the sheet's order${show(bad.order)}`, bad.order.length === 0);
t(`every bar stays inside its cell and on its side of the zero line${show(bad.geometry)}`, bad.geometry.length === 0);
t(`every business model the record distinguishes draws a sheet somewhere (${Object.entries(census).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ")})`,
  ["financial", "insurer", "reit", "fee", "utility", "capital"].every((k) => census[k] > 0));

// ---- 4. The rules on a made-up company, so the reasons stay legible when the pools change ----
{
  const mk = (over = {}, each = () => ({})) => ({
    ticker: "TEST", name: "Test Co", market: "US", sic: "3559", currency: "USD", fy: 2025,
    history: [2021, 2022, 2023, 2024, 2025].map((fy, i) => ({ fy, lines: { revenue: 100e6 + i * 10e6, operatingIncome: 20e6 + i * 1e6, netIncome: i === 1 ? -5e6 : 12e6 + i * 1e6, cashFromOps: 18e6 + i * 1e6, capex: -(6e6 + i * 1e6), dividendsPaid: -3e6, sharesDiluted: 50e6, totalDebt: 40e6, stockholdersEquity: 90e6 + i * 5e6, ...each(i, fy) } })),
    ...over,
  });
  const base = mk(); base.lines = base.history[4].lines;
  const s = tearSheetRows(base);
  const row = (sh, k) => sh.rows.find((r) => r.key === k);
  t("an operating company leads with revenue and ends on equity", s.rows[0]?.key === "revenue" && s.rows[s.rows.length - 1]?.key === "equity");
  t("capex and dividends print as magnitudes, as the record prints them", row(s, "capex")?.last === fmtMoney(10e6, "USD") && row(s, "dividendsPaidAbs")?.first === fmtMoney(3e6, "USD"));
  t("a loss year hangs below a drawn zero line", row(s, "netIncome")?.hasNeg === true && row(s, "netIncome").bars[1].neg === true && row(s, "netIncome").bars[1].b + row(s, "netIncome").bars[1].h <= row(s, "netIncome").zero + 0.11);
  t("a row with no loss year sits on the floor", row(s, "revenue")?.hasNeg === false && row(s, "revenue").zero === 0 && row(s, "revenue").bars.every((b) => b.b === 0));
  t("a line never filed (buybacks here) draws no row", !row(s, "buybacksAbs"));
  t("two years of record draw no sheet", tearSheetRows({ ...base, history: base.history.slice(0, 2) }).rows.length === 0);
  const gap = mk({}, (i) => (i === 0 ? { totalDebt: null } : {})); gap.lines = gap.history[4].lines;
  t("a year without a figure prints a dash, not a zero", row(tearSheetRows(gap), "totalDebt")?.first === "—" && row(tearSheetRows(gap), "totalDebt").bars[0].none === true);
  const lapsed = mk({}, (i) => (i === 4 ? { dividendsPaid: null } : {})); lapsed.lines = lapsed.history[4].lines;
  t("a line with no figure in the latest fiscal year is left to the record", !row(tearSheetRows(lapsed), "dividendsPaidAbs") && !!row(tearSheetRows(lapsed), "revenue"));
  // A 4-for-1 split the totals corroborate (revenue and assets carry on; the count quadruples).
  const split = mk({}, (i) => ({ sharesDiluted: i < 2 ? 50e6 : 200e6, totalAssets: 300e6 + i * 10e6 })); split.lines = split.history[4].lines;
  const sh = row(tearSheetRows(split), "shares");
  const facs = splitFactorsByFy(split.history.map((h, i) => ({ fy: i, shares: h.lines.sharesDiluted, revenue: h.lines.revenue, dividendsPaid: h.lines.dividendsPaid, totalAssets: h.lines.totalAssets })));
  t("share counts sit on the basis capital.mjs resolves, whatever it decides about a jump", !!sh && sh.values.every((v, i) => v === split.history[i].lines.sharesDiluted * (facs.get(i) ?? 1)));
}

done();
