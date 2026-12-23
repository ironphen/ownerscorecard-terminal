// Why the latest quarter moved, read from a 10-Q: which sentences count, and which filings are due.
import { readFileSync } from "node:fs";
import { asYear, quarterChanges, readQuarter, sequential } from "./quarterRead.mjs";
import { quarterDue, tenQFor } from "./fetchQuarterReads.mjs";
import { causeRows } from "../src/lib/causeRows.mjs";
let failed = 0;
const check = (name, ok, got) => { if (!ok) { failed++; console.error("FAIL " + name, JSON.stringify(got)); } else console.log("ok   " + name); };

const END = "2026-09-30";
const company = {
  ticker: "TST", name: "Test Co.", cik: 1, periodEnd: "2025-12-31",
  quarterly: { series: [
    { end: "2025-09-30", revenue: 100e6, netIncome: 10e6, operatingIncome: 15e6 }, { end: "2025-12-31", revenue: 105e6 },
    { end: "2026-03-31", revenue: 104e6 }, { end: "2026-06-30", revenue: 108e6 },
    { end: END, revenue: 112e6, netIncome: 9e6, operatingIncome: 15.1e6 },
  ] },
};
const c = quarterChanges(company, END);
check("the change is against the same quarter a year before", Math.abs(c.revenue.pct - 12) < 1e-9 && Math.abs(c.netIncome.pct + 10) < 1e-9, c);
check("no quarter a year before, no change", quarterChanges(company, "2026-06-30") === null, null);

check("a comparison with the quarter before is not the year's", sequential("Revenue increased 4% compared to June 30, 2026, due to volume.", END) && sequential("Net income rose from the linked quarter.", END), null);
check("a comparison with last year's quarter is kept", !sequential("Revenue increased 12% compared to the three months ended September 30, 2025, due to volume.", END), null);
check("the quarter's words become the year's", asYear("for the three months ended September 30, 2026") === "for the year ended September 30, 2026", asYear("for the three months ended September 30, 2026"));

const pad = Array.from({ length: 14 }, (_, i) => `<p>We operate plants and offices in several states and serve a range of customers there, paragraph ${i} of this overview of the business and its markets.</p>`).join("");
const filing = (text) => `<html><body><p><b>PART I</b></p><p><b>Item 1. Financial Statements</b></p><p>See the notes.</p><p><b>Item 2. Management's Discussion and Analysis of Financial Condition and Results of Operations</b></p>${pad}<p><b>Results of Operations</b></p>${text}${pad}<p><b>Item 3. Quantitative and Qualitative Disclosures About Market Risk</b></p><p>None.</p></body></html>`;
const q = "Revenue increased $12.0 million, or 12.0%, for the three months ended September 30, 2026, primarily due to higher prices for aluminum cans.";
const y = "Revenue increased $30.0 million, or 10.0%, for the nine months ended September 30, 2026, primarily due to the acquisition of a glass business.";
const r = readQuarter(filing(`<p>${q}</p><p>${y}</p>`), company, END);
check("the quarter's sentence is returned as filed", r?.why?.[0]?.quote === q, r);
check("the year to date's is not", !JSON.stringify(r).includes("glass"), r);
check("the year to date alone gives nothing", readQuarter(filing(`<p>${y}</p>`), company, END) === null, null);

check("a quarter past the annual report and not yet read is due", quarterDue(company, null) === END && quarterDue(company, { end: "2026-06-30" }) === END, null);
check("one already read, or the annual report's own, is not", quarterDue(company, { end: END }) === null && quarterDue({ ...company, periodEnd: END }, null) === null, null);
const subs = { cik: "1", filings: { recent: { form: ["10-Q/A", "10-Q", "10-Q"], reportDate: [END, END, "2026-06-30"], filingDate: ["2026-11-20", "2026-11-01", "2026-08-01"], accessionNumber: ["0-3", "0000000001-26-000002", "0-1"], primaryDocument: ["a.htm", "b.htm", "c.htm"] } } };
check("the filing is the 10-Q itself, not its amendment", tenQFor(subs, END)?.url.endsWith("/1/000000000126000002/b.htm"), tenQFor(subs, END));

const rows = causeRows({ why: [{ key: "netIncome", label: "Net income", pct: -10, quote: "B." }, { key: "revenue", label: "Revenue", pct: 12, quote: "A." }], parts: [{ name: "Cans", change: 5e6, quote: "A." }] });
check("rows run revenue first and never print a sentence twice", rows.map((x) => x.name).join() === "Revenue,Net income" && rows[0].move === "+12.0%", rows);

// The data on file: every quote belongs to a company with a record, and to a report it links.
const reads = JSON.parse(readFileSync("src/data/quarterReads.json", "utf8")).companies || {};
const bad = Object.entries(reads).filter(([, v]) => !/^20\d\d-\d\d-\d\d$/.test(v.end) || !/^https:\/\/www\.sec\.gov\//.test(v.url) || [...(v.why || []), ...(v.parts || [])].some((x) => !x.quote || x.quote.length > 1500));
check(`every read on file is whole (${Object.keys(reads).length})`, !bad.length, bad.slice(0, 5).map((x) => x[0]));
{
  const { lastQuarter } = await import("./quarterRead.mjs");
  const { notItsOwn } = await import("./filingRead.mjs");
  check("a quarter set against the June one is not the year's", lastQuarter("Systems revenue increased by $1.48 billion, or 35%, in the September 2026 quarter compared to the June 2026 quarter.", "2026-09-27") && !lastQuarter("Sales increased in the three months ended September 27, 2026 compared to September 28, 2025.", "2026-09-27") && !lastQuarter("Net revenues increased versus the prior fiscal quarter and the prior year periods.", "2026-10-03"));
  check("a sentence that states other dollars is about another figure", notItsOwn({ name: "Net earned premiums", change: 200.7e6, quote: "Net earned premiums increased $157.6 million, or 8%, primarily driven by Connected Living growth." }) && !notItsOwn({ name: "Net earned premiums", change: 157.6e6, quote: "Net earned premiums increased $157.6 million, or 8%, primarily driven by Connected Living growth." }));
  check("a segment's results are not its revenue", notItsOwn({ name: "Results from our Refining segment", change: 6.5e9, quote: "The increase was primarily due to higher realized margins." }));
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
