// Offline test for how one ADR fetch and the pool on file become the pool that is written
// (scripts/adrPool.mjs). No network, no data files. Run with `npm test`.
//
// The case that wrote this file is the run of 2026-12-18: four companies with a sound fiscal 2025
// record on file came back below the quality floor on one fresh read and were dropped from the
// pool. A read that cannot be shown must not remove a sound record.
import { composeAdrPool, adrTooStale } from "./adrPool.mjs";
import { isStranded } from "./recordAge.mjs";
import { financialKind } from "../src/lib/archetype.mjs";
import { passesQualityFloor } from "../src/lib/fundamentals.mjs";

let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

const NOW = Date.parse("2026-12-18T14:00:00Z");
const TODAY = "2026-12-18";
// A record the page can show: a top line and an earnings figure for a recent fiscal year.
const rec = (ticker, over = {}) => ({
  ticker, name: `${ticker} plc`, cik: "0000000001", sic: "3559", market: "ADR", currency: "USD",
  fy: 2025, periodEnd: "2025-12-31", form: "20-F",
  lines: { revenue: 1000, netIncome: 100, cashFromOps: 150, capex: 40, depreciation: 30 },
  history: [], ttm: null, quarterly: null,
  ...over,
});
// A record no page can show: no top line (what a registrant with no annual record reads as).
const husk = (ticker, over = {}) => rec(ticker, { fy: null, periodEnd: null, lines: { revenue: null, netIncome: null, cashFromOps: null }, ...over });
const tickers = (cs) => cs.map((c) => c.ticker).join(",");
const compose = (o) => composeAdrPool({ today: TODAY, now: NOW, ...o });

check("the fixtures mean what they say: one record clears the floor, the other does not", passesQualityFloor(rec("A")) && !passesQualityFloor(husk("A")), null);

// ---- the run of 2026-12-18 in miniature ----
{
  const prior = [rec("ASML"), rec("BIP"), rec("BN"), rec("CDLR"), rec("NVGS")];
  const r = compose({ prior, universe: ["ASML", "BIP", "BN", "CDLR", "NVGS"], asked: ["ASML", "BIP", "BN", "CDLR", "NVGS"], fresh: [rec("ASML")], belowFloor: ["BIP", "BN", "CDLR", "NVGS"] });
  check("four companies read below the floor in one run all keep their record on file", tickers(r.companies) === "ASML,BIP,BN,CDLR,NVGS", tickers(r.companies));
  check("each is marked with the day it was first not read", r.companies.filter((c) => c.ticker !== "ASML").every((c) => c.unreadSince === TODAY), r.companies.map((c) => c.unreadSince));
  check("the company that was read carries no mark", !("unreadSince" in r.companies.find((c) => c.ticker === "ASML")), r.companies[0]);
  check("they are reported as kept, not as withheld", tickers(r.kept) === "BIP,BN,CDLR,NVGS" && r.withheld.length === 0, { kept: tickers(r.kept), withheld: r.withheld });
  check("the kept record is the one on file, figure for figure", JSON.stringify({ ...r.companies.find((c) => c.ticker === "BN"), unreadSince: undefined }) === JSON.stringify({ ...prior[2], unreadSince: undefined }), r.companies.find((c) => c.ticker === "BN"));
  check("the record on file is not altered in place", !("unreadSince" in prior[2]), prior[2]);
  check("carried counts everything not freshly read", r.carried === 4, r.carried);
}

// ---- a read below the floor ----
{
  const marked = rec("BN", { unreadSince: "2026-12-04" });
  let r = compose({ prior: [marked], universe: ["BN"], asked: ["BN"], belowFloor: ["BN"] });
  check("the mark keeps its first date when the next run cannot read it either", r.companies[0].unreadSince === "2026-12-04", r.companies[0].unreadSince);
  r = compose({ prior: [rec("BN", { unreadSince: "not a date" })], universe: ["BN"], asked: ["BN"], belowFloor: ["BN"] });
  check("a mark that is not a date is replaced by today", r.companies[0].unreadSince === TODAY, r.companies[0].unreadSince);
  r = compose({ prior: [marked], universe: ["BN"], asked: ["BN"], fresh: [rec("BN", { fy: 2026, periodEnd: "2026-12-31" })] });
  check("a read that can be shown supersedes the record on file and clears the mark", r.companies.length === 1 && r.companies[0].fy === 2026 && !("unreadSince" in r.companies[0]) && r.kept.length === 0, r.companies[0]);
  r = compose({ prior: [], universe: ["NEWCO"], asked: ["NEWCO"], belowFloor: ["NEWCO"] });
  check("below the floor with nothing on file: withheld, as before", r.companies.length === 0 && r.withheld.join() === "NEWCO", r);
  r = compose({ prior: [husk("HUSK")], universe: ["HUSK"], asked: ["HUSK"], belowFloor: ["HUSK"] });
  check("below the floor, and the record on file does not clear it either: dropped", r.companies.length === 0 && r.withheld.join() === "HUSK" && r.kept.length === 0, r);
  r = compose({ prior: [rec("OLD", { fy: 2024, periodEnd: "2024-05-31" })], universe: ["OLD"], asked: ["OLD"], belowFloor: ["OLD"] });
  check("below the floor, and the record on file is two annual reports behind: dropped", r.companies.length === 0 && r.withheld.join() === "OLD", r);
  r = compose({ prior: [rec("EDGE", { fy: 2024, periodEnd: "2024-06-30" })], universe: ["EDGE"], asked: ["EDGE"], belowFloor: ["EDGE"] });
  check("a record on file 29 months behind is still kept", r.companies.length === 1 && r.companies[0].unreadSince === TODAY, r);
  r = compose({ prior: [rec("DEC", { fy: 2024, periodEnd: "2024-12-31" })], universe: ["DEC"], asked: ["DEC"], belowFloor: ["DEC"], now: Date.parse("2027-01-04T08:00:00Z") });
  check("…and so is a December 2024 record in the first week of 2027", r.companies.length === 1 && r.kept.length === 1, r);
}

// ---- the withhold line: two annual reports behind ----
{
  const at = (iso) => Date.parse(iso + "T12:00:00Z");
  const dec24 = { periodEnd: "2024-12-31" };
  check("a December 2024 record is inside the line on 2026-12-18", !adrTooStale(dec24, NOW));
  // The old line was 24 months to the day: this record crossed it on 2026-12-31, with 115 others.
  check("…and on New Year's Day 2027, where the old 24-month line withheld it", !adrTooStale(dec24, at("2027-01-01")));
  check("…and through June 2027, while the report after next is still inside its filing window", !adrTooStale(dec24, at("2027-04-30")) && !adrTooStale(dec24, at("2027-06-30")));
  check("…and outside it from July 1, two annual reports behind", adrTooStale(dec24, at("2027-07-01")) && adrTooStale(dec24, at("2028-01-01")));
  check("a March year-end is measured from its own date", !adrTooStale({ periodEnd: "2025-03-31" }, at("2027-09-30")) && adrTooStale({ periodEnd: "2025-03-31" }, at("2027-10-01")));
  check("a record years behind is withheld, as it always was", adrTooStale({ periodEnd: "2017-12-31" }, NOW) && adrTooStale({ periodEnd: "2023-12-31" }, NOW));
  const ends = ["2023-12-31", "2024-03-31", "2024-05-31", "2024-06-18", "2024-06-19", "2024-06-30", "2024-09-30", "2024-12-31", "2025-06-30", "2025-12-31", "2026-03-31"];
  check("the line is the pipeline's own stranded line, date for date", ends.every((e) => adrTooStale({ periodEnd: e }, NOW) === isStranded({ periodEnd: e }, new Date(NOW))), ends.map((e) => [e, adrTooStale({ periodEnd: e }, NOW)]));
  check("a record with no period end is not called stale, whatever its fiscal year", !adrTooStale({ periodEnd: null }, NOW) && !adrTooStale({}, NOW) && !adrTooStale({ fy: 2017 }, NOW) && !adrTooStale({ fy: 2017, history: [{ fy: 2016 }] }, NOW), null);
  check("…nor one whose period end is not a date", !adrTooStale({ periodEnd: "n/a" }, NOW), null);
  const r = compose({ prior: [rec("TTE"), rec("SAP")], universe: ["TTE", "SAP"], asked: ["TTE", "SAP"], fresh: [rec("SAP")], stale: ["TTE"] });
  check("a fresh record past the line is withheld and its record on file dropped", tickers(r.companies) === "SAP" && r.withheld.join() === "TTE" && r.kept.length === 0, r);
}

// ---- asked for, and nothing came back ----
{
  let r = compose({ prior: [rec("ORLA"), rec("SAP")], universe: ["ORLA", "SAP"], asked: ["ORLA", "SAP"], fresh: [rec("SAP")] });
  const orla = r.companies.find((c) => c.ticker === "ORLA");
  check("a company the SEC returned nothing for is carried, and now marked", orla && orla.unreadSince === TODAY && tickers(r.unread) === "ORLA" && r.kept.length === 0 && r.withheld.length === 0, r);
  r = compose({ prior: [rec("ORLA", { unreadSince: "2026-11-02" })], universe: ["ORLA"], asked: ["ORLA"] });
  check("its mark keeps its first date too", r.companies[0].unreadSince === "2026-11-02", r.companies[0]);
  r = compose({ prior: [], universe: ["GHOST"], asked: ["GHOST"] });
  check("nothing came back and nothing is on file: nothing is written for it", r.companies.length === 0 && r.unread.length === 0 && r.withheld.length === 0, r);
}

// ---- a targeted run asks for a few and leaves the rest alone ----
{
  const prior = [rec("ASML"), rec("BN", { unreadSince: "2026-12-04" }), rec("SAP"), rec("TM")];
  const r = compose({ prior, universe: ["ASML", "BN", "SAP", "TM"], asked: ["TM"], fresh: [rec("TM", { lines: { revenue: 2000, netIncome: 200, cashFromOps: 250 } })] });
  check("companies a targeted run did not ask for are carried", tickers(r.companies) === "ASML,BN,SAP,TM" && r.carried === 3, r);
  check("…with no new mark", !("unreadSince" in r.companies[0]) && !("unreadSince" in r.companies[2]) && r.unread.length === 0, r.companies);
  check("…and an existing mark left as it is", r.companies[1].unreadSince === "2026-12-04", r.companies[1]);
  check("…as the very same records", r.companies[0] === prior[0] && r.companies[1] === prior[1], null);
  check("the one it asked for is the fresh read", r.companies[3].lines.revenue === 2000, r.companies[3]);
}

// ---- the universe decides who is in the pool at all ----
{
  const r = compose({ prior: [rec("GONE", { unreadSince: "2026-11-02" }), rec("SAP")], universe: ["SAP"], asked: ["SAP"], fresh: [rec("SAP")] });
  check("a company no longer in the universe is dropped, marked or not", tickers(r.companies) === "SAP", tickers(r.companies));
  const lower = compose({ prior: [rec("SAP")], universe: ["sap"], asked: ["sap"], belowFloor: ["sap"] });
  check("tickers are matched without regard to case", lower.companies.length === 1 && lower.companies[0].unreadSince === TODAY, lower);
  const sorted = compose({ prior: [rec("TM"), rec("ASML"), rec("SAP")], universe: ["TM", "ASML", "SAP"], asked: [] });
  check("the pool is written in ticker order", tickers(sorted.companies) === "ASML,SAP,TM", tickers(sorted.companies));
}

// ---- a null secondary field takes the value on file for the same fiscal year ----
{
  const onFile = rec("SAP", { lines: { revenue: 1000, netIncome: 100, cashFromOps: 150, capex: 40, depreciation: 30 } });
  let fresh = rec("SAP", { lines: { revenue: 1100, netIncome: 110, cashFromOps: 160, capex: null, depreciation: 33 } });
  let r = compose({ prior: [onFile], universe: ["SAP"], asked: ["SAP"], fresh: [fresh] });
  check("a null field on a fresh record of the same fiscal year is filled from the record on file", r.companies[0].lines.capex === 40 && r.fieldsCarried === 1, r.companies[0].lines);
  check("…and nothing it did read is overwritten", r.companies[0].lines.revenue === 1100 && r.companies[0].lines.depreciation === 33, r.companies[0].lines);
  fresh = rec("SAP", { fy: 2026, periodEnd: "2026-12-31", lines: { revenue: 1100, netIncome: 110, cashFromOps: 160, capex: null } });
  r = compose({ prior: [onFile], universe: ["SAP"], asked: ["SAP"], fresh: [fresh] });
  check("one fiscal year's figure is never carried into another", r.companies[0].lines.capex == null && r.fieldsCarried === 0, r.companies[0].lines);
  const bank = (lines) => rec("HSBC", { sic: "6022", lines });
  check("the bank fixture is a bank", financialKind(bank({})) === "bank", financialKind(bank({})));
  r = compose({ prior: [bank({ revenue: 9000, netIncome: 700, netInterestIncome: 4000, noninterestIncome: 2000, capex: 5 })], universe: ["HSBC"], asked: ["HSBC"], fresh: [bank({ revenue: null, netIncome: 800, netInterestIncome: 4100, noninterestIncome: 2100, capex: null })] });
  check("a bank's deliberately empty revenue is not filled from the record on file, while its other holes are", r.companies[0].lines.revenue == null && r.companies[0].lines.capex === 5 && r.fieldsCarried === 1, r.companies[0].lines);
}

// ---- a figure the record's own year does not hold is not carried (2026-12-23) ----
{
  const year = { revenue: null, netIncome: 1236, cashFromOps: -12 };
  const enlivex = rec("ENLV", { lines: { revenue: 1236, netIncome: 1236, cashFromOps: -12 }, history: [{ fy: 2025, lines: year }] });
  check("the fixture clears the floor on its net income posing as revenue", passesQualityFloor(enlivex), null);
  let r = compose({ prior: [enlivex], universe: ["ENLV"], asked: ["ENLV"], belowFloor: ["ENLV"] });
  check("it is not a sound record to keep", r.companies.length === 0 && tickers(r.withheld.map((ticker) => ({ ticker }))) === "ENLV", r);
  const row = { revenue: 1000, netIncome: 100, cashFromOps: 150, capex: 40, depreciation: null };
  const old = rec("AZN", { lines: { ...row, depreciation: 5480, equity: 7 }, history: [{ fy: 2025, lines: row }] });
  r = compose({ prior: [old], universe: ["AZN"], asked: ["AZN"], fresh: [rec("AZN", { lines: { ...row, capex: null, equity: null } })] });
  check("an old year's depreciation is not carried; the year's own capex and a balance are", r.companies[0].lines.depreciation == null && r.companies[0].lines.capex === 40 && r.companies[0].lines.equity === 7, r.companies[0].lines);
}

console.log(`\nadrPoolTest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
