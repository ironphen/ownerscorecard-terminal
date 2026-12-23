#!/usr/bin/env node
// segmentRead.mjs and segmentFacts.mjs, on the tagging shapes real filings use.
import { measureName, readBreakdowns } from "./segmentRead.mjs";
import { annualFacts } from "./segmentFacts.mjs";

let pass = 0, fail = 0;
const check = (name, cond, got) => { if (!cond) console.error(`FAIL ${name}`, got === undefined ? "" : JSON.stringify(got)); cond ? pass++ : fail++; };

const dim = (axisLocal, member) => ({ axisLocal, member, memberLocal: member.split(":").pop() });
const SEG = "StatementBusinessSegmentsAxis", REV = "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax";
const OPERATING = dim("ConsolidationItemsAxis", "us-gaap:OperatingSegmentsMember");
const OUTSIDE = dim("MajorCustomersAxis", "x:ExternalCustomersMember");
const fact = (tag, v, member, more = [], year = "current", axis = SEG) => ({ tag: tag.includes(":") ? tag : `us-gaap:${tag}`, v, year, dims: [dim(axis, member), ...more] });
const read = (facts, about = {}) => readBreakdowns(facts, { fy: 2026, total: 100, oiTotal: 10, label: (q) => q, tagLabel: (t) => `label of ${t}`, ...about });
const revenues = (r) => r?.bySegment?.items.map((i) => i.revenue);
const profits = (r) => r?.bySegment?.items.map((i) => i.operatingIncome);

let r = read([fact(REV, 60, "x:A"), fact(REV, 40, "x:B")]);
check("a segment tagged with the segment alone", String(revenues(r)) === "60,40" && !r.bySegment.hasOperatingIncome, r);

r = read([fact(REV, 60, "x:A", [OPERATING]), fact(REV, 40, "x:B", [OPERATING])]);
check("a segment also marked as an operating segment", String(revenues(r)) === "60,40", r);

r = read([fact(REV, 66, "x:A", [OPERATING]), fact(REV, 41, "x:B", [OPERATING]), fact(REV, 60, "x:A", [OPERATING, OUTSIDE]), fact(REV, 40, "x:B", [OPERATING, OUTSIDE])]);
check("sales to outsiders are preferred to sales that include other segments", String(revenues(r)) === "60,40" && r.bySegment.reconcile === 1, r);

r = read([fact(REV, 60, "x:A", [dim("StatementGeographicalAxis", "country:US")]), fact(REV, 40, "x:B", [dim("StatementGeographicalAxis", "country:US")])]);
check("a region inside a segment is not the segment", !r?.bySegment, r);

r = read([fact(REV, 60, "x:A", [OPERATING]), fact(REV, 40, "x:B", [OPERATING]), fact(REV, 100, "us-gaap:ReportableSegmentMember"), fact(REV, -7, "us-gaap:IntersegmentEliminationMember")]);
check("subtotals and eliminations are not segments", String(revenues(r)) === "60,40", r);

r = read([fact(REV, 30, "x:A"), fact(REV, 20, "x:B")]);
check("parts that do not add up to the revenue on record are not shown", r === null, r);

const two = [fact(REV, 60, "x:A", [OPERATING]), fact(REV, 40, "x:B", [OPERATING])];
r = read([...two, fact("OperatingIncomeLoss", 12, "x:A", [OPERATING]), fact("OperatingIncomeLoss", -3, "x:B", [OPERATING])]);
check("operating income by segment, a loss included", String(profits(r)) === "12,-3" && !("profitMeasure" in r.bySegment), r);

r = read([...two, fact("x:SegmentAdjustedEBITDA", 15, "x:A", [OPERATING]), fact("x:SegmentAdjustedEBITDA", 6, "x:B", [OPERATING])]);
check("the company's own measure is read and named", String(profits(r)) === "15,6" && r.bySegment.profitMeasure === "label of x:SegmentAdjustedEBITDA", r);

r = read([...two, fact("x:SegmentMargins", 0.3, "x:A", [OPERATING]), fact("x:SegmentMargins", 0.2, "x:B", [OPERATING])]);
check("a margin told as a pure number is not a profit", !r.bySegment.hasOperatingIncome, r);
r = read([...two, fact("x:SegmentAdjustedCostOfGoodsSold", 30, "x:A", [OPERATING]), fact("x:SegmentAdjustedCostOfGoodsSold", 20, "x:B", [OPERATING])]);
check("a segment's cost of goods sold is not its profit", !r.bySegment.hasOperatingIncome, r);
r = read([...two, fact("x:NetOperatingIncomeAdjustmentsToNOI", -4, "x:A", [OPERATING]), fact("x:NetOperatingIncomeAdjustmentsToNOI", -2, "x:B", [OPERATING])]);
check("an adjustment to a measure is not the measure", !r.bySegment.hasOperatingIncome, r);
check("a label borrowed from another table is not the measure's name", measureName("Reclassification before tax") === "Segment profit" && measureName("Adjusted EBIT [A]") === "Adjusted EBIT" && measureName("Segment Margin") === "Segment Margin");

r = read([...two, fact("OperatingIncomeLoss", 12, "x:A", [OPERATING])]);
check("a profit with a hole in it is not shown", r.bySegment.hasOperatingIncome === false && String(profits(r)) === ",", r);

r = read([...two, fact("x:SegmentIncomeTaxExpense", 2, "x:A"), fact("x:SegmentIncomeTaxExpense", 1, "x:B"), fact("DepreciationDepletionAndAmortization", 2, "x:A"), fact("DepreciationDepletionAndAmortization", 1, "x:B")]);
check("a segment's tax or depreciation is not its profit", !r.bySegment.hasOperatingIncome, r);

r = read([...two, fact("OperatingIncomeLoss", 70, "x:A"), fact("OperatingIncomeLoss", 5, "x:B")], { oiTotal: 60 });
check("a segment cannot earn more than it sells", !r.bySegment.hasOperatingIncome, r);

r = read([...two, fact(REV, 50, "x:A", [OPERATING], "prior"), fact(REV, 40, "x:B", [OPERATING], "prior"),
  fact("OperatingIncomeLoss", 12, "x:A", [OPERATING]), fact("OperatingIncomeLoss", 3, "x:B", [OPERATING]), fact("OperatingIncomeLoss", 9, "x:A", [OPERATING], "prior"), fact("OperatingIncomeLoss", 4, "x:B", [OPERATING], "prior")], { priorTotal: 90 });
check("the year before is read the same way", r.bySegment.items[0].revenuePrior === 50 && r.bySegment.items[1].operatingIncomePrior === 4, r);
r = read([...two, fact(REV, 50, "x:A", [OPERATING], "prior"), fact(REV, 10, "x:B", [OPERATING], "prior")], { priorTotal: 90 });
check("a year before that does not add up is left out", !("revenuePrior" in r.bySegment.items[0]), r);

r = read([fact("RevenuesNetOfInterestExpense", 70, "x:Consumer", [OPERATING]), fact("RevenuesNetOfInterestExpense", 30, "x:Markets", [OPERATING])]);
check("a bank's net revenue counts as revenue", String(revenues(r)) === "70,30", r);

r = read([fact(REV, 63, "x:A", [OPERATING]), fact(REV, 33, "x:B", [OPERATING]), fact(REV, 96, "x:AAndBMember", [OPERATING])]);
check("a member that is two segments together is not a third", String(revenues(r)) === "63,33", r);
r = read([fact(REV, 80, "x:Lower48"), fact(REV, 11, "x:Alaska"), fact(REV, 12.6, "x:Europe"), fact(REV, 7, "x:Canada"), fact(REV, 3.4, "x:Asia")]);
check("a segment that is merely near the overshoot is not taken for a subtotal", !r?.bySegment, r);
r = read([fact(REV, 60, "x:AMember"), fact(REV, 40, "x:BMember"), fact(REV, 100, "x:TotalReportableSegmentsMember"), fact(REV, 0, "x:CMember")]);
check("a total and an empty segment are left out", String(revenues(r)) === "60,40", r);
r = read([fact(REV, 60, "x:AMember"), fact(REV, 36, "x:BMember"), fact(REV, 4, "x:OtherMember"), fact(REV, 4, "x:OtherCountriesMember")]);
check("one part under two names is counted once", String(revenues(r)) === "60,36,4", r);

const HOME = dim("StatementGeographicalAxis", "country:US"), ABROAD = dim("StatementGeographicalAxis", "us-gaap:NonUsMember");
r = read([fact(REV, 20, "x:Up", [HOME]), fact(REV, 25, "x:Up", [ABROAD]), fact(REV, 30, "x:Down", [HOME]), fact(REV, 25, "x:Down", [ABROAD])]);
check("home and abroad together make the segment", String(revenues(r)) === "55,45", r);
r = read([fact(REV, 60, "x:AmericasSegmentMember", [dim("StatementGeographicalAxis", "srt:AmericasMember")]), fact(REV, 40, "x:EuropeSegmentMember", [dim("StatementGeographicalAxis", "srt:EuropeMember")])]);
check("a region that repeats the segment's name is no slice of it", String(revenues(r)) === "60,40", r);

const linked = [fact(REV, 80, "x:Insurance", [OPERATING]), fact(REV, 45, "x:Care", [OPERATING])];
r = read([...linked, fact(REV, -25, "us-gaap:IntersegmentEliminationMember", [], "current", "ConsolidationItemsAxis")]);
check("segments that sell to each other pass when the eliminations close the gap", String(revenues(r)) === "80,45" && r.bySegment.reconcile === 1.25, r);
r = read([...linked, fact(REV, -20, "us-gaap:IntersegmentEliminationMember", [dim("ProductOrServiceAxis", "x:Drugs")], "current", "ConsolidationItemsAxis"), fact(REV, -5, "us-gaap:IntersegmentEliminationMember", [dim("ProductOrServiceAxis", "x:Care")], "current", "ConsolidationItemsAxis")]);
check("eliminations given product by product are added up", String(revenues(r)) === "80,45", r);
r = read([...linked, fact(REV, -12, "us-gaap:IntersegmentEliminationMember", [], "current", "ConsolidationItemsAxis")]);
check("eliminations that do not close it leave the segments out", !r?.bySegment, r);

r = read([fact("bac:RevenuesNetOfInterestExpenseFullTaxEquivalentBasis", 70, "x:Consumer", [OPERATING]), fact("bac:RevenuesNetOfInterestExpenseFullTaxEquivalentBasis", 30, "x:Markets", [OPERATING])]);
check("a company's own revenue concept counts where no standard one adds up", String(revenues(r)) === "70,30", r);
r = read([fact("x:RevenuesExcludingGainsPercentage", 70, "x:A"), fact("x:RevenuesExcludingGainsPercentage", 30, "x:B")]);
check("a percentage of revenue is not revenue", !r?.bySegment, r);

const contexts = new Map([["c1", { dims: [], current: true, prior: false }], ["c2", { dims: [], current: false, prior: true }], ["c3", { dims: [], current: false, prior: false }]]);
const xml = `<us-gaap:Revenues contextRef="c1" decimals="-6" id="f1" unitRef="usd">100</us-gaap:Revenues><us-gaap:Revenues unitRef="usd" contextRef="c2">90</us-gaap:Revenues><us-gaap:Revenues contextRef="c3" unitRef="usd">20</us-gaap:Revenues><dei:Year contextRef="c1">2026</dei:Year>`;
const f = annualFacts(xml, contexts);
check("only full fiscal years with a unit are taken, whatever the attribute order", f.length === 2 && f[0].year === "current" && f[1].v === 90, f);

// ---- one axis, more than one cut of the business ----
const GEO = "StatementGeographicalAxis";
const geo = (list, total = 100) => read(list.map(([m, v]) => fact(REV, v, m, [], "current", GEO)), { total })?.byGeography?.items.map((i) => i.revenue).join();
check("home and abroad beside the four regions: the regions are kept", geo([["x:NA", 62], ["x:EMEA", 21], ["x:Asia", 13], ["x:LatAm", 4], ["country:US", 58], ["us-gaap:NonUsMember", 42]]) === "62,21,13,4");
check("countries given as part of their regions are dropped", geo([["x:Americas", 54], ["x:Asia", 29], ["x:EMEA", 17], ["country:US", 44], ["x:China", 12]]) === "54,29,17");
check("two countries that sell the same amount both stay", geo([["country:US", 40], ["us-gaap:NonUsMember", 60], ["country:DE", 20], ["country:CH", 8], ["country:IN", 8], ["x:Rest", 24]]) === "40,24,20,8,8");
r = read([fact(REV, 72, "x:A"), fact(REV, 47, "x:B"), fact(REV, 52, "x:C"), fact(REV, 71, "x:D"), fact(REV, 20, "x:E")], { total: 243 });
check("segments are never thinned out by a coincidence of sums", r === null || r.bySegment.items.length === 5, r);
r = read([...two, fact("IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", 12, "x:A", [OPERATING]), fact("IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments", 5, "x:B", [OPERATING])]);
check("profit before equity-method income is a profit", String(profits(r)) === "12,5", r);

console.log(`${fail ? "❌" : "✅"} segmentReadTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
