// Offline tests for scripts/filingFacts.mjs: the fresh-filing merge, for the US pool's periodic
// filings and the ADR pool's annual reports the SEC's company-facts feed does not carry.
import {
  parseInstance, mergeFilingFacts, latestPeriodicFiling, lastStatementFiled, missingAnnualReports, missingPeriodicFilings, freshFilingMerge,
} from "./filingFacts.mjs";

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log("ok   " + name); } else { fail++; console.log("FAIL " + name); } };

// ---- a small IFRS instance in EDGAR's extracted form ----
const ctx = (id, period, dim = "") => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0001234567</xbrli:identifier>${dim}</xbrli:entity><xbrli:period>${period}</xbrli:period></xbrli:context>`;
const dur = (a, b) => `<xbrli:startDate>${a}</xbrli:startDate><xbrli:endDate>${b}</xbrli:endDate>`;
const inst = (d) => `<xbrli:instant>${d}</xbrli:instant>`;
const seg = `<xbrli:segment><xbrldi:explicitMember dimension="ifrs-full:SegmentsAxis">abc:AsiaMember</xbrldi:explicitMember></xbrli:segment>`;
// FY2025 figures, and FY2024 comparatives equal to the feed's (twelve of them).
const lines = [
  ["Revenue", 1200, 1000], ["ProfitLoss", 240, 200], ["ProfitLossAttributableToOwnersOfParent", 230, 190],
  ["CashFlowsFromUsedInOperatingActivities", 300, 260], ["CostOfSales", 700, 600], ["GrossProfit", 500, 400],
  ["ProfitLossFromOperatingActivities", 320, 280], ["IncomeTaxExpenseContinuingOperations", 60, 50],
  ["FinanceCosts", 20, 18], ["DividendsPaidClassifiedAsFinancingActivities", 80, 70],
];
const instants = [["Assets", 5000, 4500], ["Equity", 2500, 2300]];
function ifrsInstance({ restate = {}, ccy = "EUR", extraFacts = "" } = {}) {
  const facts = [];
  for (const [t, cur, prior] of lines) {
    facts.push(`<ifrs-full:${t} contextRef="FY25" unitRef="ccy" decimals="0">${cur}</ifrs-full:${t}>`);
    facts.push(`<ifrs-full:${t} contextRef="FY24" unitRef="ccy" decimals="0">${restate[t] ?? prior}</ifrs-full:${t}>`);
  }
  for (const [t, cur, prior] of instants) {
    facts.push(`<ifrs-full:${t} contextRef="I25" unitRef="ccy" decimals="0">${cur}</ifrs-full:${t}>`);
    facts.push(`<ifrs-full:${t} contextRef="I24" unitRef="ccy" decimals="0">${restate[t] ?? prior}</ifrs-full:${t}>`);
  }
  return `<?xml version="1.0"?><xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:ifrs-full="https://xbrl.ifrs.org/taxonomy/2025-03-27/ifrs-full" xmlns:dei="http://xbrl.sec.gov/dei/2025" xmlns:abc="http://example.com/abc/20251231">
${ctx("FY25", dur("2025-01-01", "2025-12-31"))}${ctx("FY24", dur("2024-01-01", "2024-12-31"))}${ctx("I25", inst("2025-12-31"))}${ctx("I24", inst("2024-12-31"))}${ctx("SEG25", dur("2025-01-01", "2025-12-31"), seg)}
<xbrli:unit id="ccy"><xbrli:measure>iso4217:${ccy}</xbrli:measure></xbrli:unit><xbrli:unit id="shares"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>
<xbrli:unit id="eps"><xbrli:divide><xbrli:unitNumerator><xbrli:measure>iso4217:${ccy}</xbrli:measure></xbrli:unitNumerator><xbrli:unitDenominator><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unitDenominator></xbrli:divide></xbrli:unit>
${facts.join("\n")}
<ifrs-full:Revenue contextRef="SEG25" unitRef="ccy" decimals="0">700</ifrs-full:Revenue>
<ifrs-full:BasicEarningsLossPerShare contextRef="FY25" unitRef="eps" decimals="2">2.30</ifrs-full:BasicEarningsLossPerShare>
<abc:CustomRevenue contextRef="FY25" unitRef="ccy" decimals="0">999</abc:CustomRevenue>
<dei:EntityCommonStockSharesOutstanding contextRef="I25" unitRef="shares" decimals="INF">100</dei:EntityCommonStockSharesOutstanding>
${extraFacts}
</xbrli:xbrl>`;
}
// The feed: FY2024 and FY2023 from the report filed 2025-03-20 (the prior-year comparatives).
function feed(ccy = "EUR") {
  const g = {};
  const put = (t, row) => { ((g[t] ||= { units: {} }).units[ccy] ||= []).push(row); };
  for (const [t, , prior] of lines) {
    put(t, { start: "2024-01-01", end: "2024-12-31", val: prior, form: "20-F", filed: "2025-03-20" });
    put(t, { start: "2023-01-01", end: "2023-12-31", val: prior - 10, form: "20-F", filed: "2025-03-20" });
  }
  for (const [t, , prior] of instants) put(t, { end: "2024-12-31", val: prior, form: "20-F", filed: "2025-03-20" });
  return { facts: { "ifrs-full": g, dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: "2026-03-01", val: 100, form: "20-F", filed: "2026-03-25" }] } } } } };
}
const sub = (rows) => ({ filings: { recent: {
  form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2] || ""),
  accessionNumber: rows.map((r, i) => r[3] || `0000000000-26-00000${i}`), primaryDocument: rows.map(() => "doc.htm"),
} } });

// ---- parseInstance, foreign ----
const p = parseInstance(ifrsInstance(), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true });
const rev = p.facts["ifrs-full"].Revenue.units.EUR;
ok("IFRS facts are read in the filer's own currency", rev.some((r) => r.end === "2025-12-31" && r.val === 1200 && r.start === "2025-01-01"));
ok("a segment's figure is never read as the company's", rev.every((r) => r.val !== 700));
ok("a filer's own extension element is not read", !p.facts["ifrs-full"].CustomRevenue && !JSON.stringify(p.facts).includes("CustomRevenue"));
ok("per-share units are left out, as before", !p.facts["ifrs-full"].BasicEarningsLossPerShare);
ok("the cover share count is read", p.facts.dei.EntityCommonStockSharesOutstanding.units.shares[0].val === 100);
ok("every row carries the filing's form and date", rev.every((r) => r.form === "20-F" && r.filed === "2026-03-25" && r.accn === "A1"));
ok("instants carry no start", p.facts["ifrs-full"].Assets.units.EUR.every((r) => !("start" in r)));
let threw = null; try { parseInstance(ifrsInstance(), { form: "20-F", filed: "2026-03-25", accn: "A1" }); } catch (e) { threw = e.message; }
ok("without the foreign scope an IFRS-only instance is refused, as for the US pool before", /us-gaap/.test(threw || ""));
const twd = parseInstance(ifrsInstance({ ccy: "TWD" }), { form: "20-F", filed: "2026-04-20", accn: "A2", foreign: true });
ok("any ISO currency is a unit (TWD)", !!twd.facts["ifrs-full"].Revenue.units.TWD);

// ---- the US scope is unchanged ----
const usXml = `<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:us-gaap="http://fasb.org/us-gaap/2025" xmlns:iso4217="http://www.xbrl.org/2003/iso4217">${ctx("D", dur("2026-04-01", "2026-06-30"))}<xbrli:unit id="usd"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit><xbrli:unit id="eur"><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unit>
<us-gaap:Revenues contextRef="D" unitRef="usd" decimals="-3">5000</us-gaap:Revenues><us-gaap:OtherIncome contextRef="D" unitRef="eur" decimals="-3">7</us-gaap:OtherIncome></xbrli:xbrl>`;
const us = parseInstance(usXml, { form: "10-Q", filed: "2026-07-28", accn: "U1" });
ok("US scope: USD facts read", us.facts["us-gaap"].Revenues.units.USD[0].val === 5000);
ok("US scope: a non-USD unit is still skipped", !us.facts["us-gaap"].OtherIncome);
ok("US scope: no ifrs-full key appears", !("ifrs-full" in us.facts));
ok("US scope: latestPeriodicFiling still reads 10-K/10-Q only", latestPeriodicFiling(sub([["20-F", "2026-03-01"], ["10-Q", "2026-02-01"]])).form === "10-Q");

// ---- which reports are missing ----
const f0 = feed();
ok("the feed's last statement filing ignores the cover's dei facts", lastStatementFiled(f0) === "2025-03-20");
ok("an annual report filed after it is missing", missingAnnualReports(sub([["6-K", "2026-05-01"], ["20-F", "2026-03-25", "2025-12-31"], ["20-F", "2025-03-20", "2024-12-31"]]), f0).map((r) => r.filed).join() === "2026-03-25");
ok("two missing reports come oldest first", missingAnnualReports(sub([["40-F", "2026-12-16"], ["40-F", "2025-12-17"], ["40-F", "2025-03-20"]]), f0).map((r) => r.filed).join() === "2025-12-17,2026-12-16");
ok("an amendment is never read", missingAnnualReports(sub([["20-F/A", "2026-04-28"], ["20-F", "2025-03-20"]]), f0).length === 0);
ok("a current feed misses nothing", missingAnnualReports(sub([["20-F", "2025-03-20"]]), f0).length === 0);
ok("a feed with no statements at all reads nothing (nothing to prove a filing against)", missingAnnualReports(sub([["20-F", "2026-03-25"]]), { facts: {} }).length === 0);

// ---- the merge, through the comparatives gate ----
const f1 = feed();
const m1 = mergeFilingFacts(f1, parseInstance(ifrsInstance(), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true }));
ok("a report whose comparatives agree is merged", !m1.refused && m1.merged > 0 && m1.overlaps >= 10);
ok("its new year reaches the feed's rows", f1.facts["ifrs-full"].Revenue.units.EUR.some((r) => r.end === "2025-12-31" && r.val === 1200));
ok("a period the feed already has is not duplicated", f1.facts["ifrs-full"].Revenue.units.EUR.filter((r) => r.end === "2024-12-31").length === 1);
const f2 = feed();
const m2 = mergeFilingFacts(f2, parseInstance(ifrsInstance({ restate: { Revenue: 1100 } }), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true }));
ok("one restated line holds back that line only", !m2.refused && !f2.facts["ifrs-full"].Revenue.units.EUR.some((r) => r.end === "2025-12-31") && f2.facts["ifrs-full"].ProfitLoss.units.EUR.some((r) => r.end === "2025-12-31"));
const f2b = feed();
const m2b = mergeFilingFacts(f2b, parseInstance(ifrsInstance({ restate: { Revenue: 1100 } }), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true }), { admitRestated: true });
const revB = f2b.facts["ifrs-full"].Revenue.units.EUR;
ok("foreign scope: a restated line is taken as restated, new year and restated comparative", !m2b.refused && revB.some((r) => r.end === "2025-12-31" && r.val === 1200) && revB.some((r) => r.end === "2024-12-31" && r.val === 1100 && r.filed === "2026-03-25") && /taken as restated/.test(m2b.held || ""));
ok("foreign scope: the feed's own figure stays beside it, older", revB.some((r) => r.end === "2024-12-31" && r.val === 1000 && r.filed === "2025-03-20"));
const f3b = feed();
const m3b = mergeFilingFacts(f3b, parseInstance(ifrsInstance({ restate: { Revenue: 1, ProfitLoss: 2, GrossProfit: 3, CostOfSales: 4 } }), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true }), { admitRestated: true });
ok("foreign scope: a report restating much of itself is still refused whole", !!m3b.refused);
const f3 = feed();
const m3 = mergeFilingFacts(f3, parseInstance(ifrsInstance({ restate: { Revenue: 1, ProfitLoss: 2, GrossProfit: 3, CostOfSales: 4 } }), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true }));
ok("a report restating much of itself is refused whole", !!m3.refused && !f3.facts["ifrs-full"].ProfitLoss.units.EUR.some((r) => r.end === "2025-12-31"));
const f4 = feed("USD");
const m4 = mergeFilingFacts(f4, parseInstance(ifrsInstance({ ccy: "EUR" }), { form: "20-F", filed: "2026-03-25", accn: "A1", foreign: true }));
ok("a report in another currency than the feed proves nothing and is refused", !!m4.refused);

// ---- the whole move, with a fake EDGAR ----
const pages = (map) => async (url) => { for (const [k, v] of Object.entries(map)) if (url.endsWith(k)) return v; throw new Error("HTTP 404"); };
const warns = [];
const f5 = feed();
const r5 = await freshFilingMerge(f5, sub([["20-F", "2026-03-25", "2025-12-31", "0000000000-26-000111"], ["20-F", "2025-03-20", "2024-12-31"]]), "1234567", {
  foreign: true, warn: (m) => warns.push(m),
  get: pages({ "000000000026000111/index.json": JSON.stringify({ directory: { item: [{ name: "cover_htm.xml" }, { name: "fs_htm.xml" }] } }), "/cover_htm.xml": ifrsInstance().replace(/<ifrs-full:[\s\S]*<\/ifrs-full:Equity>/, ""), "/fs_htm.xml": ifrsInstance() }),
});
ok("the missing report is fetched, the statements instance chosen, and merged", Array.isArray(r5) && r5.length === 1 && r5[0].merged > 0 && f5.facts["ifrs-full"].Revenue.units.EUR.some((r) => r.end === "2025-12-31"));
const f6 = feed();
const r6 = await freshFilingMerge(f6, sub([["20-F", "2026-03-25"], ["20-F", "2025-03-20"]]), "1234567", { foreign: true, warn: (m) => warns.push(m), get: async () => { throw new Error("HTTP 503"); } });
ok("a failed download warns and leaves the feed alone", r6 === null && warns.some((w) => /could not be read/.test(w)) && !f6.facts["ifrs-full"].Revenue.units.EUR.some((r) => r.end === "2025-12-31"));
const f7 = feed();
const r7 = await freshFilingMerge(f7, sub([["20-F", "2025-03-20"]]), "1234567", { foreign: true, get: async () => { throw new Error("must not fetch"); } });
ok("a feed that has the newest report fetches nothing", r7 === null);

// ---- the 10-Qs the feed skipped (Duke, Citigroup) ----
{
  const at = Date.parse("2026-12-22"), feedOf = (accn, end) => ({ facts: { "us-gaap": { Assets: { units: { USD: [{ end, val: 1, form: "10-Q", accn }] } } } } });
  const list = (rows) => ({ filings: { recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2]), accessionNumber: rows.map((r) => r[3]) } } });
  const duk = list([["8-K", "2026-11-10", "2026-11-10", "k"], ["10-Q", "2026-11-05", "2026-09-30", "q3"], ["10-Q", "2026-08-04", "2026-06-30", "q2"], ["10-Q", "2026-05-05", "2026-03-31", "q1"], ["10-K", "2025-02-26", "2024-12-31", "old"]]);
  const say = (x) => x.map((f) => f.accn).join();
  ok("every 10-Q the feed skipped, oldest first, and none older than the last year", say(missingPeriodicFilings(duk, feedOf("q1", "2026-03-31"), { now: at })) === "q2,q3");
  ok("a skipped quarter behind one the feed has is still read", say(missingPeriodicFilings(duk, { facts: { "us-gaap": { ...feedOf("q1", "2026-03-31").facts["us-gaap"], Liabilities: { units: { USD: [{ end: "2026-09-30", val: 1, form: "10-Q", accn: "q3" }] } } } } }, { now: at })) === "q2");
  const am = list([["10-K/A", "2026-04-28", "2025-12-31", "a"], ["10-K", "2026-02-20", "2025-12-31", "k25"]]);
  ok("an amendment of a year the feed has is not read", missingPeriodicFilings(am, feedOf("k25", "2025-12-31"), { now: at }).length === 0);
}

console.log(`\nfilingFactsTest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
