#!/usr/bin/env node
// The annual read (filingBlocks.mjs + filingRead.mjs), offline. The sentences are the shapes real 10-Ks
// carry; every "refused" case below once passed a looser reader. Run with `npm test`.
import { blocksOf, factsOf } from "./filingBlocks.mjs";
import { whyMoved, partsMoved, customersOf, afterYearEnd, describeCompany, readAnnual, yearChanges } from "./filingRead.mjs";

let pass = 0, fail = 0;
const check = (name, cond) => { if (!cond) console.error(`FAIL ${name}`); cond ? pass++ : fail++; };
const h = (x) => ({ k: "h", x });
const p = (x) => ({ k: "p", x });
const filler = Array.from({ length: 14 }, () => p("This paragraph discusses nothing in particular and is here to give the section its length."));
const mdna = (...b) => [h("Item 7. Management's Discussion and Analysis"), ...filler, h("Results of Operations"), ...b, h("Item 8. Financial Statements")];
const M = 1e6;
const ch = (cur, prior) => ({ cur, delta: cur - prior, pct: (100 * (cur - prior)) / Math.abs(prior) });
const why = (blocks, changes, fy = 2026) => whyMoved(blocks, changes, fy);

// ---- why it moved ----
const down = { revenue: ch(3959.6 * M, 4086.9 * M) };
const swks = "Net revenue decreased 3.1% to $3,959.6 million in fiscal 2026, as compared to $4,086.9 million in fiscal 2025, driven primarily by a decrease in market share at a significant customer.";
check("a stated change that ties to the record ships, checked by figure", why(mdna(h("Net Revenue"), p(swks)), down)[0]?.check === "figure" && why(mdna(p(swks)), down)[0]?.quote === swks);
check("the wrong direction is refused", why(mdna(p("Net revenue increased due to higher demand for our products across all of our markets.")), down).length === 0);
check("a stated change that clashes with the record is refused", why(mdna(p("Net revenue decreased 9.4% in fiscal 2026 due to lower demand for our products across our markets.")), down).length === 0);
check("a part of the line is not the line", why(mdna(p("Revenues under collaborative agreements decreased in fiscal 2026 due to lower milestone payments from partners.")), down).length === 0);
check("sales to one market are not net sales", why(mdna(p("Sales to the marine market decreased $127.3 million in 2026 primarily due to lower wholesale shipments of boats.")), down).length === 0);
check("a cause under a segment heading is the segment's", why(mdna(h("Mobile Segment"), p("Net revenue decreased primarily due to lower handset demand in the period under review.")), down).length === 0);
check("an adjusted figure is not the filed line", why(mdna(p("Adjusted net revenue decreased 3.1% in fiscal 2026 due to lower handset demand in the period.")), down).length === 0);
check("a cause that names nothing is refused", why(mdna(p("Net revenue decreased 3.1% in fiscal 2026 due to various factors, none of which was individually significant.")), down).length === 0);
check("the prior year's comparison is refused", why(mdna(p("Net revenue decreased 3.1% in fiscal 2024 compared with fiscal 2023 due to lower handset demand.")), down).length === 0);
check("“attributable to” an owner is not a cause", why(mdna(p("Net revenue decreased 3.1% to $4.0 billion; net income attributable to the Company decreased as well in fiscal 2026.")), down).length === 0);
check("a heading names the subject of “The decrease”", why(mdna(h("Net revenue"), p("The decrease was primarily due to lower demand from our largest mobile customer in fiscal 2026.")), down)[0]?.key === "revenue");
check("a small percentage in another line's sentence is luck, not a tie", why(mdna(h("Financial Services"), p("Revenues from our financial services operations decreased 3% to $841 million in fiscal 2026. The decrease in revenues was primarily due to reduced profit margin on loans sold.")), down).length === 0);
const list = why(mdna(h("Net revenue"), p("Net revenue decreased 3.1% in fiscal 2026 primarily due to the following:"), p("• lower mobile demand;"), p("• a weaker product mix.")), down)[0];
check("a list keeps its points", list?.points?.length === 2 && list.points[0] === "lower mobile demand");

const gp = { grossProfit: { ...ch(520 * M, 480 * M), rate: -0.012, margins: [0.42, 0.408] } };
const margin = why(mdna(h("Gross profit"), p("Gross margin decreased in fiscal 2026 primarily due to higher tariffs and unfavorable product mix across segments.")), gp)[0];
check("a margin sentence is read against the margin, not the dollars", margin?.margin?.[1] === 0.408);
check("a margin sentence against the margin's direction is refused", why(mdna(h("Gross profit"), p("Gross margin increased in fiscal 2026 primarily due to better pricing and favorable product mix across segments.")), gp).length === 0);

// ---- the parts ----
const up = ch(2411 * M, 2292 * M);
const seg = (s) => partsMoved(mdna(p(s)), up, 2026);
const part = seg("Sales of our Energy Systems segment increased $120.2 million, or 8.2%, in fiscal 2026. This increase was due to a 3% increase in volume and a 3% increase in pricing.");
check("a part takes its cause from the next sentence", part[0]?.change === 120.2 * M && /^This increase/.test(part[0].quote));
check("a cost is not a part of revenue", seg("Cost of product sales increased $80.0 million in fiscal 2026 due to higher freight and material costs.").length === 0);
check("a sliver of the change is not worth a row", seg("Service revenue increased $3.0 million in fiscal 2026 due to more contracts signed in the year.").length === 0);

// ---- customers ----
const conc = (who, v, end, extra = {}) => ({ tag: "us-gaap:ConcentrationRiskPercentage", v, start: `${Number(end.slice(0, 4)) - 1}-10-04`, end, dims: { ConcentrationRiskByTypeAxis: "us-gaap:CustomerConcentrationRiskMember", ConcentrationRiskByBenchmarkAxis: "us-gaap:SalesRevenueNetMember", MajorCustomersAxis: who, ...extra } });
const E = "2026-10-02", E1 = "2025-10-03";
const c1 = customersOf([conc("x:AppleIncMember", 0.61, E), conc("x:AppleIncMember", 0.67, E1)], [p("Apple accounted for 61% and 67% of the Company's net revenue in fiscal 2026 and 2025, respectively.")], E);
check("a tagged customer carries its years and its sentence", c1?.rows[0].name === "Apple Inc" && c1.rows[0].pct[1] === 0.67 && /^Apple accounted/.test(c1.quote));
check("receivables are not revenue", customersOf([{ ...conc("x:AppleIncMember", 0.61, E), dims: { ...conc("x:AppleIncMember", 0.61, E).dims, ConcentrationRiskByBenchmarkAxis: "us-gaap:AccountsReceivableMember" } }], [], E) === null);
check("a group of customers is not a customer", customersOf([conc("x:TopTenCustomersMember", 0.7, E)], [], E) === null);
check("a segment's share is not the company's", customersOf([conc("x:AppleIncMember", 0.61, E, { StatementBusinessSegmentsAxis: "x:MobileMember" })], [], E) === null);
check("an unnamed customer is null, not “Customer One”", customersOf([conc("x:CustomerOneMember", 0.3, E)], [], E)?.rows[0].name === null);
check("ten percent beside a denial is the threshold", customersOf([conc("x:CustomerMember", 0.1, E)], [p("No customer accounted for more than 10% of net revenue in any period presented.")], E) === null);

// ---- after the year end ----
const note = (s) => [h("Note 17. Commitments"), p("Nothing."), h("18. Subsequent Events"), p(s), h("19. Quarterly Data")];
check("a completed deal is an event", afterYearEnd(note("On October 5, 2026, the Company completed the acquisition of Qorvo, Inc. for $2.9 billion in cash and stock."), 100 * M, E).length === 1);
check("a dividend declaration is not", afterYearEnd(note("On October 20, 2026, the Board declared a quarterly dividend totaling $180 million, payable in December."), 100 * M, E).length === 0);
check("a date before the balance sheet is not", afterYearEnd(note("On May 5, 2026, the Company completed the acquisition of Example, Inc. for $2.9 billion in cash."), 100 * M, E).length === 0);

// ---- what the company does ----
const pad = Array.from({ length: 20 }, () => p("Text."));
const about = (name, tk, ...b) => describeCompany([...pad, ...b], name, tk);
check("the notes' sentence, its defined terms dropped",
  about("Skyworks Solutions Inc.", "SWKS", h("1. DESCRIPTION OF BUSINESS"), p('Skyworks Solutions, Inc., together with its consolidated subsidiaries ("Skyworks" or the "Company"), is a global supplier of analog semiconductors for mobile and automotive markets.'))
    === "Skyworks Solutions, Inc., together with its consolidated subsidiaries, is a global supplier of analog semiconductors for mobile and automotive markets.");
check("a statement of accounting policy is not a description", about("Acme Corp", "ACME", h("1. Organization and Basis of Presentation"), p("The Company is required to consolidate its subsidiaries under U.S. GAAP in the financial statements of its products.")) === null);

// ---- a whole filing ----
const company = { ticker: "ACME", name: "Acme Corp", fy: 2026, periodEnd: E, lines: { totalAssets: 9e9 }, history: [{ fy: 2025, lines: { revenue: 4086.9 * M } }, { fy: 2026, lines: { revenue: 3959.6 * M } }] };
const html = `<html><body><p><b>Item 7. Management's Discussion and Analysis</b></p>${filler.map((b) => `<p>${b.x}</p>`).join("")}<p><b>Net Revenue</b></p><p>${swks}</p><p><b>Item 8. Financial Statements</b></p><p>End.</p></body></html>`;
check("a filing reads end to end", readAnnual(html, company, E)?.why?.[0]?.quote === swks);
check("a filing for another year is not read against this record", yearChanges(company, "2025-10-03") === null && readAnnual(html, company, "2025-10-03") === null);
check("blocks keep headings apart from paragraphs", blocksOf(html).some((b) => b.k === "h" && b.x === "Net Revenue") && factsOf(html).length === 0);

console.log(`${fail ? "❌" : "✅"} filingReadTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
