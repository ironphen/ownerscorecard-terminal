#!/usr/bin/env node
// segmentRead.mjs and segmentFacts.mjs, on the tagging shapes real filings use.
import { readBreakdowns } from "./segmentRead.mjs";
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

const contexts = new Map([["c1", { dims: [], current: true, prior: false }], ["c2", { dims: [], current: false, prior: true }], ["c3", { dims: [], current: false, prior: false }]]);
const xml = `<us-gaap:Revenues contextRef="c1" decimals="-6" id="f1" unitRef="usd">100</us-gaap:Revenues><us-gaap:Revenues unitRef="usd" contextRef="c2">90</us-gaap:Revenues><us-gaap:Revenues contextRef="c3" unitRef="usd">20</us-gaap:Revenues><dei:Year contextRef="c1">2026</dei:Year>`;
const f = annualFacts(xml, contexts);
check("only full fiscal years with a unit are taken, whatever the attribute order", f.length === 2 && f[0].year === "current" && f[1].v === 90, f);

console.log(`${fail ? "❌" : "✅"} segmentReadTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
