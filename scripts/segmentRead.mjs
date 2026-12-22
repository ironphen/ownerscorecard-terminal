// What a filing's tagged facts say about where the revenue and the profit come from. No network and no
// files: the US and foreign fetchers hand it the facts, and it answers with the record they store.
//
// A segment figure is not always tagged with the segment alone. Since the 2023 segment rules most
// filers add a second mark saying "this is an operating segment, before eliminations", and some a
// third saying "sales to outsiders". Those marks do not change what the figure is, so they are read
// through. Any other extra mark (a region inside a segment, a product inside a segment) makes it a
// different, smaller figure, and it is left alone.
//
// Every breakdown must still add up to the revenue on record, or nothing is shown.

export const REV_TAGS = [
  "Revenue", "RevenueFromContractsWithCustomers",           // IFRS
  "RevenueFromContractWithCustomerExcludingAssessedTax",    // US-GAAP (ASC 606)
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "Revenues",
  "RevenuesNetOfInterestExpense",                           // banks, brokers and card companies
  "RegulatedAndUnregulatedOperatingRevenue",                // utilities
  "SalesRevenueNet",
];
export const SEG_AXES = ["StatementBusinessSegmentsAxis", "SegmentsAxis", "OperatingSegmentsAxis", "BusinessSegmentsAxis", "ReportableSegmentsAxis"];
export const GEO_AXES = ["StatementGeographicalAxis", "GeographicalAreasAxis"];
export const PROD_AXES = ["ProductOrServiceAxis", "ProductsAndServicesAxis"];

// Subtotals and reconciling members, never a part of the business.
export const AGGREGATE = /^(OperatingSegments|ReportableSegments?|ReportableSegmentAggregationBeforeOtherOperatingSegment|ReportableGeographicalSegments?|IntersegmentEliminations?|ConsolidationEliminations?|MaterialReconcilingItems|SegmentReconcilingItems|CorporateNonSegment|ProductsAndServices)Member$/i;

const local = (qn) => String(qn || "").split(":").pop();

// ---- which facts speak for a member of an axis, and how ----
const OPERATING = (d) => d.axisLocal === "ConsolidationItemsAxis" && /^(OperatingSegments?|ReportableSegments?|ReportableSegmentAggregationBeforeOtherOperatingSegment)(Member)?$/i.test(d.memberLocal);
const OUTSIDE = (d) => /^(ExternalCustomers?|SalesToExternalCustomers?|ThirdPart(y|ies)|ThirdPartyCustomers?|UnaffiliatedCustomers?)(Member)?$/i.test(d.memberLocal);

function markOf(dims, axis) {
  let operating = false, outside = false, member = null;
  for (const d of dims) {
    if (d.axisLocal === axis && !member) member = d;
    else if (OPERATING(d)) operating = true;
    else if (OUTSIDE(d)) outside = true;
    else return null;
  }
  return member && !AGGREGATE.test(member.memberLocal) ? { member, mark: outside ? "outside" : operating ? "operating" : "plain" } : null;
}

// Reading orders to try. Each fills a member from the first mark that has it.
const READINGS = [["plain", "operating"], ["plain"], ["operating", "plain"], ["outside"], ["outside", "plain", "operating"]];

function valuesOn(facts, axis, tag, year, marks) {
  const by = new Map();
  for (const f of facts) {
    if (f.year !== year || local(f.tag) !== tag) continue;
    const k = markOf(f.dims, axis);
    const rank = k ? marks.indexOf(k.mark) : -1;
    if (rank < 0) continue;
    const had = by.get(k.member.member);
    if (!had || rank < had.rank) by.set(k.member.member, { member: k.member.member, memberLocal: k.member.memberLocal, value: f.v, rank });
  }
  return new Map([...by].map(([k, { member, memberLocal, value }]) => [k, { member, memberLocal, value }]));
}

const sumOf = (map) => [...map.values()].reduce((a, b) => a + b.value, 0);

export function reconcile(map, total, lo = 0.8, hi = 1.1) {
  if (!total || map.size < 2) return null;
  const ratio = sumOf(map) / total;
  return ratio >= lo && ratio <= hi ? ratio : null;
}

// Filers tag one axis at two depths at once: Apple's "Products" beside the iPhone, Mac and iPad that make
// it up. The roll-up is the member equal to the overshoot above the total, so it can be found and dropped.
export function stripSubtotals(map, total) {
  if (!total || map.size < 2) return map;
  const entries = [...map.values()];
  for (let guard = 0; guard < 6; guard++) {
    const sum = entries.reduce((a, b) => a + b.value, 0);
    if (sum <= total * 1.1) break;
    const diff = sum - total;
    let idx = -1, best = Infinity;
    entries.forEach((e, i) => { const d = Math.abs(e.value - diff); if (d < best) { best = d; idx = i; } });
    if (idx < 0 || best > total * 0.05) break;
    entries.splice(idx, 1);
  }
  return new Map(entries.map((e) => [e.member, e]));
}

// The richest reading that adds up; between two of the same size, the one nearer the total.
function bestAxis(facts, axes, total) {
  let best = null;
  for (const axis of axes) for (const tag of REV_TAGS) for (const marks of READINGS) {
    const map = stripSubtotals(valuesOn(facts, axis, tag, "current", marks), total);
    const ratio = reconcile(map, total);
    if (!ratio) continue;
    const off = Math.abs(ratio - 1);
    if (!best || map.size > best.map.size || (map.size === best.map.size && off < best.off - 1e-6)) best = { map, axis, tag, marks, ratio, off };
  }
  return best;
}

function priorOf(facts, pick, priorTotal) {
  if (!priorTotal) return null;
  const all = valuesOn(facts, pick.axis, pick.tag, "prior", pick.marks);
  const same = new Map([...all].filter(([m]) => pick.map.has(m)));
  return reconcile(same, priorTotal) ? same : null;
}

// ---- the profit of each segment, in the measure the company itself reports ----
const PROFIT = /OperatingIncome|OperatingProfit|OperatingEarnings|SegmentProfit|SegmentIncome|SegmentEarnings|SegmentContribution|ContributionMargin|SegmentResult|SegmentMargin|SegmentAdjusted|EBITD?A|EarningsBefore|IncomeLossFromContinuingOperationsBefore|IncomeLossFromContinuingOperations$|NetOperatingIncome|^NetIncomeLoss$|^ProfitLoss$|IncomeBefore|ProfitBefore/i;
const NOT_PROFIT = /Tax(es)?(Expense|Benefit|Rate)|PerShare|Percent|Ratio|OtherOperatingIncome|EquityMethod|NonoperatingIncome|Discontinued|Reconcil|Adjustments?$|Attributable|Noncontrolling|Charges?$|Expenses?$|Costs?$|Impairment|Depreciation(?!.*Before)|Effect/i;
const plainest = (tag) => (tag === "OperatingIncomeLoss" || tag === "ProfitLossFromOperatingActivities" ? 0 : /Operating(Income|Profit|Earnings)/i.test(tag) ? 1 : /Segment/i.test(tag) ? 2 : /EBITD?A/i.test(tag) ? 4 : /^(NetIncomeLoss|ProfitLoss)$/.test(tag) ? 5 : 3);

function profitOn(facts, pick, { total, oiTotal }) {
  const tags = [...new Set(facts.filter((f) => f.year === "current" && f.dims.some((d) => d.axisLocal === pick.axis)).map((f) => f.tag))]
    .filter((t) => PROFIT.test(local(t)) && !NOT_PROFIT.test(local(t)))
    .sort((a, b) => plainest(local(a)) - plainest(local(b)));
  const sized = [...pick.map.values()].filter((m) => m.value >= total * 0.04);
  let best = null;
  for (const tag of tags) for (const marks of [["operating", "plain"], ["plain"], ["outside", "operating", "plain"]]) {
    const map = valuesOn(facts, pick.axis, local(tag), "current", marks);
    for (const k of [...map.keys()]) if (!pick.map.has(k)) map.delete(k);
    // A profit is shown only when every segment of any size has one: a bar with a hole in it misleads.
    if (map.size < 2 || !sized.every((m) => map.has(m.member))) continue;
    // No segment earns more than it sells, and the parts are of the size of the whole.
    if ([...map].some(([k, v]) => pick.map.get(k).value > 0 && v.value > pick.map.get(k).value)) continue;
    const gross = [...map.values()].reduce((a, b) => a + Math.abs(b.value), 0);
    if (!gross || (oiTotal != null && gross > Math.max(Math.abs(oiTotal) * 3, total * 0.05))) continue;
    if (!best || map.size > best.map.size) best = { map, tag, marks };
  }
  return best;
}

function itemsFrom(map, label, prior = null, profit = null, profitPrior = null) {
  return [...map.values()].map((v) => ({
    label: label(v.member, v.memberLocal),
    qname: v.member,
    revenue: v.value,
    operatingIncome: profit?.get(v.member)?.value ?? null,
    ...(prior?.has(v.member) ? { revenuePrior: prior.get(v.member).value } : {}),
    ...(profitPrior?.has(v.member) ? { operatingIncomePrior: profitPrior.get(v.member).value } : {}),
  })).sort((a, b) => b.revenue - a.revenue);
}

// facts: annualFacts() of the instance. label(qname, localName) names a member; tagLabel(tag) a concept.
export function readBreakdowns(facts, { fy, periodEnd, sourceUrl, total, oiTotal = null, priorTotal = null, label, tagLabel = () => null }) {
  if (!total) return null;
  const out = { fy, periodEnd, sourceUrl, revenueTotal: total, operatingIncomeTotal: oiTotal };
  if (priorTotal != null) out.revenueTotalPrior = priorTotal;
  const seg = bestAxis(facts, SEG_AXES, total), geo = bestAxis(facts, GEO_AXES, total), prod = bestAxis(facts, PROD_AXES, total);
  if (seg) {
    const p = profitOn(facts, seg, { total, oiTotal });
    let pPrior = null;
    if (p) {
      const m = valuesOn(facts, seg.axis, local(p.tag), "prior", p.marks);
      if ([...p.map.keys()].every((k) => m.has(k))) pPrior = m;
    }
    out.bySegment = {
      reconcile: +seg.ratio.toFixed(3), hasOperatingIncome: !!p,
      // The company's own name for its measure, unless it is plain operating income.
      ...(p && plainest(local(p.tag)) > 0 ? { profitMeasure: tagLabel(p.tag) || "Segment profit" } : {}),
      items: itemsFrom(seg.map, label, priorOf(facts, seg, priorTotal), p?.map, pPrior),
    };
  }
  if (geo) out.byGeography = { reconcile: +geo.ratio.toFixed(3), items: itemsFrom(geo.map, label, priorOf(facts, geo, priorTotal)) };
  if (prod) out.byProduct = { reconcile: +prod.ratio.toFixed(3), items: itemsFrom(prod.map, label, priorOf(facts, prod, priorTotal)) };
  return seg || geo || prod ? out : null;
}
