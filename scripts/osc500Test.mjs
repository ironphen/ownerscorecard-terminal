#!/usr/bin/env node
// osc500Test.mjs: the rules behind the OSC 500 (src/lib/osc500.mjs), and the check every refresh passes
// before it is published (problems, which fetchOsc500.mjs calls with the file it is about to replace).
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { companyQuarters, trailing, membersOf, readCompany, buildIndex, sectorOf, qNum, qName } from "../src/lib/osc500.mjs";

/** What is wrong with a built index, in sentences; empty when nothing is. */
export function problems(d, before) {
  const out = [];
  const Q = d.quarters.length;
  if (Q < 60) out.push(`only ${Q} quarters`);
  for (let i = 1; i < Q; i++) if (qNum(d.quarters[i]) !== qNum(d.quarters[i - 1]) + 1) out.push(`${d.quarters[i]} does not follow ${d.quarters[i - 1]}`);
  d.members.forEach((m, i) => {
    if (m.length !== d.size) out.push(`${d.quarters[i]} has ${m.length} members`);
    if (new Set(m.map((x) => x[0])).size !== m.length) out.push(`${d.quarters[i]} counts a company twice`);
    // One figure larger than any company has ever reported is a filer's slip.
    for (const x of m) if (Math.abs(x[2]) > 400_000 || Math.abs(x[3]) > 200_000) out.push(`${d.companies[x[0]][1]} ${d.quarters[i]}: revenue ${x[2]}M, net income ${x[3]}M`);
    if (d.estimated[i] > 15) out.push(`${d.quarters[i]} estimates or misses ${d.estimated[i]} companies`);
  });
  for (let i = 1; i < Q; i++) {
    const r = d.totals.revenue[i] / d.totals.revenue[i - 1];
    if (r < 0.8 || r > 1.2) out.push(`revenue moves ${((r - 1) * 100).toFixed(0)}% in ${d.quarters[i]}`);
  }
  // Quarters a year old are settled. A refresh that moves one has misread something, or the rules changed.
  if (before) {
    if (d.quarters[Q - 1] < before.quarters[before.quarters.length - 1]) out.push(`the newest quarter went back to ${d.quarters[Q - 1]}`);
    before.quarters.slice(0, -4).forEach((q, i) => {
      const j = d.quarters.indexOf(q);
      if (j < 0) return out.push(`${q} is gone`);
      const rev = d.totals.revenue[j] / before.totals.revenue[i] - 1, ni = d.totals.netIncome[j] - before.totals.netIncome[i];
      if (Math.abs(rev) > 0.01) out.push(`${q} revenue moved ${(rev * 100).toFixed(1)}% since the last refresh`);
      if (Math.abs(ni) > 5000) out.push(`${q} net income moved $${Math.round(ni / 1000)}B since the last refresh`);
    });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  let failed = 0;
  const t = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) { failed++; console.error(`✗ ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } else console.log(`ok ${name}`);
  };
  const B = 1e9;
  const usd = (o) => Object.fromEntries(Object.entries(o).map(([k, rows]) => [k, { USD: rows }]));
  const plus = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  // Three quarters and a year, as a filer tags them: quarters on their own for profit, only running totals for cash.
  const year = (y, rev, ni, cash) => {
    const e = [`${y}-03-31`, `${y}-06-30`, `${y}-09-30`, `${y}-12-31`], s = [`${y}-01-01`, `${y}-04-01`, `${y}-07-01`, `${y}-10-01`];
    const run = (a, k) => a.slice(0, k + 1).reduce((x, v) => x + v, 0);
    const rows = (a, own) => a.flatMap((v, k) => k === 3 ? [[s[0], e[3], run(a, 3), "10-K", plus(e[3], 50)]] : [
      ...(own ? [[s[k], e[k], v, "10-Q", plus(e[k], 35)]] : []), ...(k || !own ? [[s[0], e[k], run(a, k), "10-Q", plus(e[k], 35)]] : [])]);
    return { Revenues: rows(rev, true), NetIncomeLoss: rows(ni, true), NetCashProvidedByUsedInOperatingActivities: rows(cash, false) };
  };
  const join = (...ys) => ys.reduce((a, y) => { for (const k in y) a[k] = [...(a[k] || []), ...y[k]]; return a; }, {});
  const at = (q, k, n) => [1, 2, 3, 4].map((i) => (q.get(qNum(`${k}Q${i}`))?.[n] ?? NaN) / B);

  {
    const q = companyQuarters(usd(join(year(2020, [10 * B, 11 * B, 12 * B, 14 * B], [1 * B, 2 * B, 1 * B, -3 * B], [2 * B, 3 * B, 4 * B, 1 * B]))));
    t("the fourth quarter is the year less nine months", at(q, 2020, "revenue"), [10, 11, 12, 14]);
    t("a fourth-quarter loss comes out negative", at(q, 2020, "netIncome"), [1, 2, 1, -3]);
    t("cash flow, filed only as running totals, is taken apart", at(q, 2020, "operatingCash"), [2, 3, 4, 1]);
    t("the trailing year adds four quarters", trailing(q, qNum("2020Q4"), "netIncome"), 1 * B);
    t("a line nobody tags is absent, not zero, before the sums", q.get(qNum("2020Q2")).buybacks, null);
  }
  {
    // Costco: 12, 12, 12 and 16 weeks, the third ending in mid May. Midpoints alone put two in one quarter.
    const f = { Revenues: [
      ["2023-09-04", "2023-11-26", 57 * B, "10-Q", "2023-12-20"], ["2023-11-27", "2024-02-18", 58 * B, "10-Q", "2024-03-13"], ["2023-09-04", "2024-02-18", 115 * B, "10-Q", "2024-03-13"],
      ["2024-02-19", "2024-05-12", 58.5 * B, "10-Q", "2024-06-05"], ["2023-09-04", "2024-05-12", 173.5 * B, "10-Q", "2024-06-05"], ["2023-09-04", "2024-09-01", 253.5 * B, "10-K", "2024-10-08"]] };
    const q = companyQuarters(usd(f));
    t("a 12 and 16 week year gives one quarter to each calendar quarter", ["2023Q4", "2024Q1", "2024Q2", "2024Q3"].map((k) => q.get(qNum(k))?.revenue / B), [57, 58, 58.5, 80]);
  }
  {
    // A year ending in January belongs to the calendar year before.
    const f = { NetIncomeLoss: [["2025-02-01", "2025-04-30", 4 * B, "10-Q", "2025-06-01"], ["2025-05-01", "2025-07-31", 7 * B, "10-Q", "2025-09-01"], ["2025-08-01", "2025-10-31", 6 * B, "10-Q", "2025-12-01"], ["2025-02-01", "2025-10-31", 17 * B, "10-Q", "2025-12-01"], ["2025-02-01", "2026-01-31", 22 * B, "10-K", "2026-03-15"]] };
    t("November to January is the fourth quarter", at(companyQuarters(usd(f)), 2025, "netIncome"), [4, 7, 6, 5]);
  }
  {
    const y = year(2020, [10 * B, 11 * B, 12 * B, 14 * B], [1 * B, 1 * B, 1 * B, 1 * B], [B, B, B, B]);
    y.Revenues[0] = ["2020-01-01", "2020-03-31", 10000 * B, "10-Q", "2020-05-05"];
    y.Revenues.push(["2020-01-01", "2020-03-31", 10 * B, "10-Q", "2021-05-05"]);
    t("a figure a thousandfold off gives way to the next filing's", at(companyQuarters(usd(y)), 2020, "revenue")[0], 10);
    const z = year(2020, [10 * B, 3 * B, 12 * B, 14 * B], [1 * B, -5 * B, 1 * B, 1 * B], [B, B, B, B]);
    t("a real collapse stays", at(companyQuarters(usd(z)), 2020, "revenue"), [10, 3, 12, 14]);
  }
  {
    const f = join(year(2020, [10 * B, 11 * B, 12 * B, 14 * B], [B, B, B, B], [B, B, B, B]));
    f.InterestIncomeExpenseNet = f.Revenues.map((r) => [r[0], r[1], r[2] / 2, r[3], r[4]]);
    f.NoninterestIncome = f.Revenues.map((r) => [r[0], r[1], r[2] / 4, r[3], r[4]]);
    t("a bank's revenue is net of what it pays for its money", at(companyQuarters(usd(f), { bank: true }), 2020, "revenue"), [7.5, 8.25, 9, 10.5]);
  }

  // Membership, on companies of made-up size.
  const co = (cik, size, over = {}) => {
    const f = usd(join(year(2020, [1, 1, 1, 1].map((x) => x * size * B), [1, 1, 1, 1].map((x) => (x * size * B) / 10 + cik), [B, B, B, B]), year(2021, [2, 2, 2, 2].map((x) => x * size * B), [1, 1, 1, 1].map((x) => (x * size * B) / 5 + cik), [B, B, B, B])));
    f.EarningsPerShareBasic = { "USD/shares": [["2020-01-01", "2020-12-31", 1, "10-K", "2021-02-19"], ["2021-01-01", "2021-12-31", 1, "10-K", "2022-02-19"]] };
    return readCompany({ cik, name: `Co ${cik}`, ticker: null, sic: "3711", f, ...over });
  };
  const names = (list) => list.map((m) => m.c.cik);
  {
    const q = qNum("2021Q2");
    const bond = co(4, 9); bond.eps.clear();
    t("the largest by trailing-year sales, largest first", names(membersOf([co(1, 1), co(2, 5), co(3, 3)], q, { size: 2 })), [2, 3]);
    t("a filer with no public owners is left out", names(membersOf([co(1, 1), bond], q, { size: 2 })), [1]);
    t("Fannie Mae is left out", names(membersOf([co(1, 1), co(310522, 9)], q, { size: 2 })), [1]);
    const heir = co(2, 5); heir.cik = 6; for (const r of heir.q.values()) r.filed = "2023-01-01";
    t("a successor's copy of the same record counts once", names(membersOf([co(2, 5), heir, co(1, 1)], q, { size: 3 })), [2, 1]);
    t("a subsidiary inside its parent is left out from the quarter it was bought", [names(membersOf([co(1124610, 5), co(1, 1)], q, { size: 2 })), names(membersOf([co(1124610, 5), co(1, 1)], qNum("2021Q4"), { size: 2 }))], [[1], [1124610, 1]]);
  }
  t("quarters count straight through the year", qName(qNum("2020Q4") + 1), "2021Q1");
  t("sectors", [sectorOf(320193, "3571"), sectorOf(19617, "6021"), sectorOf(731766, "6324"), sectorOf(1403161, "7389"), sectorOf(1018724, "5961")], ["Technology", "Financials", "Health care", "Financials", "Retail"]);
  {
    const list = [co(1, 1), co(2, 5), co(3, 3)];
    const d = buildIndex(list, { asOf: "2022-03-01", size: 2 });
    const i = d.quarters.indexOf("2021Q1");
    t("the total is the members' sum", d.totals.revenue[i], 16000);
    t("growth is measured on the same companies a year before", d.same.revenue[i], [16000, 8000]);
  }

  // The published file, held to the same check as a refresh.
  const file = new URL("../src/data/osc500.json", import.meta.url);
  t("the published index is sound", problems(JSON.parse(fs.readFileSync(file, "utf8")), null), []);

  if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
  console.log("\nosc500: all passed");
}
