#!/usr/bin/env node
// The annual read (filingBlocks.mjs + filingRead.mjs), offline. The sentences are the shapes real 10-Ks
// carry; every "refused" case below once passed a looser reader. Run with `npm test`.
import { blocksOf, factsOf, rejoin } from "./filingBlocks.mjs";
import { whyMoved, partsMoved, earningsMoved, revenueParts, staleYears, itemsOf, mdnaBlocks, discussesYear, customersOf, afterYearEnd, describeCompany, readAnnual, yearChanges, wrongPeriod, tieChange, partName, realCustomers, quoteSays, HOLLOW_EVENT, hollowCause, splitBullets } from "./filingRead.mjs";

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

// ---- layouts the first reader missed ----
const one = (key, cur, prior, blocks, extra = {}) => whyMoved(mdna(...blocks), { [key]: { ...ch(cur, prior), ...extra } }, 2026, "2026-12-31", "Duke Energy Corp")[0];
check("net income has a cause of its own", one("netIncome", 112.7 * M, 73.5 * M, [p("For fiscal 2026, net income increased $39.2 million, or 53.4%, to $112.7 million, primarily due to a favorable change in derivative values.")])?.check === "figure");
const swing = one("netIncome", -8182 * M, 5879 * M, [p("The year-over-year decrease of $14,061 million in net income/(loss) in 2026 was primarily driven by higher special items, offset partially by lower taxes.")]);
check("a swing to a loss carries both figures, not a rate", swing?.span?.[0] === 5879 * M && swing.span[1] === -8182 * M);
check("“attributable to” the shareholders is not taken for the cause", one("netIncome", 3096 * M, -1404 * M, [p("Net income (loss) attributable to AIG common shareholders increased $4.5 billion primarily driven by lower losses from businesses sold.")])?.key === "netIncome");
check("a loss that increased is a result that fell", one("netIncome", -90 * M, -60 * M, [p("Net loss increased by $30.0 million in 2026 primarily due to higher research spending on two late-stage trials.")])?.key === "netIncome");
check("a loss that increased is refused where the record improved", !one("netIncome", -60 * M, -90 * M, [p("Net loss increased in 2026 compared with 2025 primarily due to higher research spending on late-stage trials.")]));
check("both years' figures stand in for a verb", one("revenue", 28440 * M, 33660 * M, [p("Worldwide net sales and revenues were $28.44 billion in 2026 compared to $33.66 billion in 2025, primarily due to lower truck revenues.")])?.check === "figure");
check("“9% higher than” is a change", one("revenue", 58280 * M, 53510 * M, [p("Net revenues were $58.28 billion for 2026, 9% higher than 2025, reflecting higher net revenues in Global Banking & Markets.")])?.check === "figure");
check("the company's own name may stand before the line", one("netIncome", 4800 * M, 4400 * M, [p("Duke Energy's 2026 net income increased primarily due to recovery of infrastructure investments and customer growth.")])?.key === "netIncome");
check("a segment's name may not", !one("operatingIncome", 4800 * M, 4400 * M, [p("Space's operating income increased primarily due to favorable performance on commercial civil space programs in the year.")]));
check("“sales, general and administrative” is not sales", !one("revenue", 215 * M, 130 * M, [p("The increases in sales, general and administrative expenses for fiscal year 2026 were primarily driven by compensation expense.")]));
check("a segment section's “results of operations” is still the segment's", !one("revenue", 67500 * M, 62700 * M, [h("Segment results"), h("Financing"), h("Results of Operations"), p("The increase in revenue was primarily driven by an increase in client financing assets.")]));
check("a cost line keeps its cause after the segments", one("researchDevelopment", 40 * M, 30 * M, [h("Segment results"), h("Operating expenses"), h("Research and development"), p("Research and development expense increased during 2026 compared to 2025 primarily due to higher infrastructure-related costs.")])?.key === "researchDevelopment");
check("“increases in all of our segments” gives no cause", !one("revenue", 143 * M, 125 * M, [p("Our net sales increased 14.4% due to increases in both of our segments.")]));

check("last year named as the comparison is not a stale sentence", !staleYears("Freight revenues increased 2% from 2025 driven by pricing", 2026) && staleYears("In 2025, revenues increased due to pricing", 2026));
const pages = [h("ITEM 7. MANAGEMENT'S DISCUSSION"), ...filler, h("NISOURCE INC. ITEM 7. MANAGEMENT'S DISCUSSION (continued)"), ...filler, h("ITEM 7A. MARKET RISK"), p("None.")];
check("a header repeated on each page does not cut the item", itemsOf(pages)["7"][1] - itemsOf(pages)["7"][0] === 30);
const talk = Array.from({ length: 6 }, (_, i) => p(`Fee line ${i} increased compared with the prior year, driven by higher client activity.`));
const bound = [h("Item 7. Management's Discussion and Analysis"), p("See the annual report section."), h("Item 8. Financial Statements"), p("See the annual report section."), h("Business results"), ...talk, h("Consolidated statement of income"), ...filler, h("Notes to consolidated financial statements"), ...talk];
check("a discussion bound in after the items is found, and the notes are not", mdnaBlocks(bound)?.filter((b) => talk.includes(b)).length === 6);
check("a form that only points to its annual report holds no discussion", !discussesYear("<p>Item 7. Management's Discussion and Analysis</p><p>Incorporated by reference to Exhibit 13.</p>"));
check("a filing set line by line is joined back into paragraphs", rejoin([p("Revenue from owned real estate increased by $171.9 million during the year, primarily due to"), p("the acquisition of two hotels in September.")]).length === 1);

const t = (...rows) => ({ k: "t", x: "", rows });
const income = t(["(in millions)", "2026", "2025"], ["Subscription", "$", "1,900", "$", "1,800"], ["Services", "511", "492"], ["Total revenue", "$", "2,411", "$", "2,292"], ["Cost of revenue", "900", "850"]);
const rowsRead = revenueParts([income], up);
check("the filing's own table gives the parts, scaled by the total row", rowsRead.get("subscription")?.delta === 100 * M && rowsRead.size === 2);
check("a table without the record's revenue gives nothing", revenueParts([t(["Subscription", "900", "800"], ["Total revenue", "2,000", "1,900"])], up).size === 0);
const byTable = partsMoved(mdna(income, h("Revenue"), p("The increase in subscription revenue for fiscal 2026 was primarily caused by new customers and upgrades from existing ones.")), up, 2026, "2026-12-31");
check("a cause with no dollars takes its change from the table", byTable[0]?.name === "Subscription" && byTable[0].change === 100 * M);
check("a rate that clashes with the table is refused", partsMoved(mdna(income, h("Revenue"), p("Subscription revenue increased 12% in fiscal 2026 primarily due to new customers and upgrades from existing ones.")), up, 2026, "2026-12-31").length === 0);
check("“the increase” under a segment is not its revenue's unless said", partsMoved(mdna(income, h("Subscription"), p("Segment EBITDA was $400 million. The increase was primarily attributable to lower marketing spending in the segment.")), up, 2026, "2026-12-31").length === 0);
const short = t(["(in millions)", "2026", "2025"], ["Environmental Services", "1,900", "1,800"], ["Dietary", "511", "492"], ["Total revenue", "2,411", "2,292"]);
check("a short name the filing defines leads to its row", partsMoved(mdna(p("We provide services through Environmental Services (“EVS”) and Dietary."), short, h("Segment results"), p("EVS revenue increases were driven by an increase in facilities serviced and in contract pricing.")), up, 2026, "2026-12-31")[0]?.change === 100 * M);
const fell = ch(12299 * M, 17661 * M);
const segs = earningsMoved(mdna(h("U.S. Upstream"), p("U.S. upstream earnings decreased by $1.8 billion, primarily due to lower liquids realizations and higher operating expenses.")), fell, 2026, "2026-12-31");
check("a segment's earnings explain net income", segs[0]?.change === -1800 * M && /earnings$/.test(segs[0].name));
check("adjusted segment earnings do not", earningsMoved(mdna(h("U.S. Upstream"), p("Adjusted U.S. upstream earnings decreased by $1.8 billion, primarily due to lower liquids realizations in the year.")), fell, 2026, "2026-12-31").length === 0);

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

const notes = (...b) => [h("1. Nature of Business"), ...b.map((x) => p(x))];
check("where it was incorporated gives way to what it does", about("Ryerson Holding Corporation", "RYZ", ...notes("Ryerson Holding Corporation, a Delaware corporation, is the parent company of Joseph T. Ryerson & Son, Inc.", "We are a metals service center providing value-added processing and distribution of industrial metals with operations in the U.S.")).startsWith("We are a metals service center"));
check("a holding company that says what it runs still describes itself", about("TXNM Energy Inc.", "TXNM", ...notes("TXNM is an investor-owned holding company with two regulated utilities providing electricity and electric services in New Mexico and Texas.")).startsWith("TXNM is an investor-owned"));
check("a subsidiary's sentence is not the company's", about("Ameren Corporation", "AEE", ...notes("Ameren Illinois is a utility that supplies electric and natural gas service to central and southern Illinois.", "Ameren is a public utility company that operates rate-regulated electric generation, transmission, and distribution businesses in Missouri and Illinois.")).startsWith("Ameren is a public utility"));
check("nothing but the holding structure is no description", about("Valhi Inc.", "VHI", ...notes("Valhi, Inc. is primarily a holding company with services.")) === null);

// ---- a whole filing ----
const company = { ticker: "ACME", name: "Acme Corp", fy: 2026, periodEnd: E, lines: { totalAssets: 9e9 }, history: [{ fy: 2025, lines: { revenue: 4086.9 * M } }, { fy: 2026, lines: { revenue: 3959.6 * M } }] };
const html = `<html><body><p><b>Item 7. Management's Discussion and Analysis</b></p>${filler.map((b) => `<p>${b.x}</p>`).join("")}<p><b>Net Revenue</b></p><p>${swks}</p><p><b>Item 8. Financial Statements</b></p><p>End.</p></body></html>`;
check("a filing reads end to end", readAnnual(html, company, E)?.why?.[0]?.quote === swks);
check("a filing for another year is not read against this record", yearChanges(company, "2025-10-03") === null && readAnnual(html, company, "2025-10-03") === null);
check("blocks keep headings apart from paragraphs", blocksOf(html).some((b) => b.k === "h" && b.x === "Net Revenue") && factsOf(html).length === 0);

// ---- found by reading every US filing ----
const by = (cur, prior) => ch(cur * M, prior * M);
check("a change stated without “by” must tie too", tieChange("Total revenue decreased $7.9 million primarily due to a lower rig count.", by(4826, 5380)) === "clash" && tieChange("The $554 million decrease in total revenue was primarily due to a lower rig count.", by(4826, 5380)) === "tie");
check("a figure without a unit is read in the filing's own scale", tieChange("Net cash provided by operating activities increased $45,130 in 2025, primarily due to higher income.", { cur: 57335000, delta: 45130000, pct: 369.8 }) === "tie");
check("last year's comparison repeated in this year's filing is refused", wrongPeriod("The increase in revenue for 2024 compared to 2023 was driven by higher sales of tools.", "2025-12-31") && wrongPeriod("In 2024, cash flows from operations fell primarily due to lower net income.", "2025-12-31"));
check("a quarter's comparison is refused", wrongPeriod("Expenses increased 17.1% compared to the fourth quarter of fiscal year 2025, primarily due to technology.", "2026-08-31"));
check("this year's comparison stands, prior year named or not", !wrongPeriod("Net sales increased to $8,294 million, compared to $7,691 million in 2024, due to higher volume.", "2025-12-31") && !wrongPeriod("Sales grew in fiscal 2025 compared with fiscal 2024 due to new stores.", "2026-01-31"));
check("what held an increase back is not its cause", why(mdna(h("Net revenue"), p("The decrease was partially offset by higher prices due to the new contract terms agreed in fiscal 2026.")), down).length === 0);
check("a part's name drops the words of its sentence", partName("OAS revenue also") === "OAS revenue" && partName("Service revenues for fiscal 2026") === "Service revenues" && partName("Revenue for 2025") === null && partName("Segment sales") === null);
const cu = realCustomers([{ name: "Expedia and Booking", pct: [0.21] }, { name: "Expedia", pct: [0.1] }, { name: "Booking", pct: [0.1] }, { name: "Managed Care", pct: [0.19] }, { name: "Purchaser A", pct: [0.2] }]);
check("two customers joined, and a class of payer, are not customers", cu.map((r) => r.name).join() === "Expedia,Booking,");
check("a figure for several buyers together is not one customer's", quoteSays("Revenue from five major customers accounted for approximately 86% of our revenue.", 0.86) === "group" && quoteSays("Two customers accounted for 26% and 16% of our revenue.", 0.26) === null);
check("an event that names nothing is dropped", HOLLOW_EVENT.test("The acquisition closed on February 20, 2026.") && !HOLLOW_EVENT.test("On February 2, 2026, the Company completed the acquisition of Micromax for $500 million."));
check("a cause that sends the reader elsewhere, or names the line itself, is hollow",
  hollowCause("Net income fell 50.5%, primarily due to the factors previously discussed.", "netIncome") && hollowCause("Net income increased as a result of the foregoing.", "netIncome") && hollowCause("The increase was primarily attributable to an increase in net income.", "netIncome")
    && !hollowCause("The increase in net income was primarily due to an increase in net interest income.", "netIncome"));
check("the payroll does not raise revenue", hollowCause("The increase was due primarily to an increase in personnel costs, including stock-based compensation.", "revenue") && !hollowCause("The increase was due primarily to an increase in personnel costs.", "sgaExpense"));
check("bullets set in one paragraph are several points", splitBullets("• Higher prices; and •Higher volume, primarily in Europe").join("|") === "Higher prices|Higher volume, primarily in Europe");

// ---- a foreign company's annual report ----
{
  const { inDollars, ofTheWhole } = await import("./filingRead.mjs");
  check("a company's own money reads as dollars, and the conversion in brackets goes", inDollars("Net revenues were RMB6,452.0 million (US$922.6 million) in 2025.", "CNY") === "Net revenues were $6,452.0 million in 2025.", inDollars("Net revenues were RMB6,452.0 million (US$922.6 million) in 2025.", "CNY"));
  check("an amount before its currency word", inDollars("rose to 7.5 billion euros", "EUR") === "rose to $7.5 billion", inDollars("rose to 7.5 billion euros", "EUR"));
  check("counts are not money", inDollars("sold 12 million tonnes and 3 million units", "EUR") === "sold 12 million tonnes and 3 million units");
  const co = { ticker: "F", name: "Foreign Co", currency: "EUR", fy: 2025, periodEnd: "2025-12-31", lines: { totalAssets: 1e9 }, history: [{ fy: 2024, lines: { revenue: 100e6, netIncome: 10e6 } }, { fy: 2025, lines: { revenue: 88e6, netIncome: 9e6 } }] };
  const fill = Array.from({ length: 30 }, (_, i) => `<p>We have offices in several countries and serve customers of many kinds in each, as paragraph ${i} of this overview explains.</p>`).join("");
  const q = "Total revenue decreased by €12.0 million (US$13.1 million), or 12%, to €88.0 million in 2025 compared to €100.0 million in 2024.", why = "This is primarily due to the insolvency of a large customer in the charging business.";
  const html = `<html><body><p><b>Item 4. Information on the Company</b></p>${fill}<p><b>Item 5. Operating and Financial Review and Prospects</b></p>${fill}<p><b>A. Operating Results</b></p><p>${q} ${why}</p><p><b>Item 6. Directors, Senior Management and Employees</b></p>${fill}</body></html>`;
  const r = readAnnual(html, co, "2025-12-31", null, "20-F");
  check("Item 5 of a 20-F gives the cause, in the words as filed", r?.why?.[0]?.key === "revenue" && r.why[0].quote === why, r);
  const whole = (quote, cur, delta, key = "netInterestIncome") => ofTheWhole({ key, quote }, { cur, delta });
  check("one division's level is not the company's", !whole("Net interest income was $17,869 million, an increase of $1,168 million, or 7%, reflecting volume growth.", 26154e6, 1e9) && whole("Net interest income was $26,150 million, up 5%, reflecting volume growth.", 26154e6, 1e9));
  check("revenue that fell was not raised", !whole("Revenues for the year were $75.1 billion, a decrease of 13%, primarily driven by increased contributions from Infrastructure.", 75.1e9, -10.9e9, "revenue"));
  check("a report with nothing in it gives nothing", readAnnual("<p>x</p>", co, "2025-12-31", null, "20-F") === null);
}

console.log(`${fail ? "❌" : "✅"} filingReadTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
