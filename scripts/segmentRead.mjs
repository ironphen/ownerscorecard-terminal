// What a filing's tagged facts say about where the revenue and the profit come from. No network and no
// files: the US and foreign fetchers hand it the facts, and it answers with the record they store.
//
// A segment figure is not always tagged with the segment alone. Since the 2023 segment rules most
// filers add a second mark saying "this is an operating segment, before eliminations", and some a
// third saying "sales to outsiders". Those marks do not change what the figure is, so they are read
// through. Any other extra mark (a region inside a segment, a product inside a segment) makes it a
// different, smaller figure, and it is left alone.
//
// Two marks are not a smaller figure either: one that repeats the segment's own name (a region called
// "Americas" on the Americas segment), and the pair "United States" and "outside it", whose sum is the
// segment (the oil companies tag nothing else).
//
// Every breakdown must still add up to the revenue on record, or nothing is shown. Segments that sell
// to each other add to more than that; they pass when the filing's own eliminations close the gap.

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
export const AGGREGATE = /^(OperatingSegments|ReportableSegments?|ReportableSegmentAggregationBeforeOtherOperatingSegment|ReportableGeographicalSegments?|MaterialReconcilingItems|SegmentReconcilingItems|CorporateNonSegment|ProductsAndServices|Totals?|Total(?!Domestic|Foreign|International|Other|Us|US|NonUs)[A-Z]\w*)(Member)?$|Eliminat|Inter-?segment/i;

const local = (qn) => String(qn || "").split(":").pop();

// ---- which facts speak for a member of an axis, and how ----
const OPERATING = (d) => d.axisLocal === "ConsolidationItemsAxis" && /^(OperatingSegments?|ReportableSegments?|ReportableSegmentAggregationBeforeOtherOperatingSegment)(Member)?$/i.test(d.memberLocal);
const OUTSIDE = (d) => /^((SalesTo)?(External|Unaffiliated|ThirdParty|Outside)(Customers?|Sales|Revenues?)?|ThirdParties|SalesAndOtherOperatingRevenues?|OperatingSegmentsExcludingInterseg\w*)(Member)?$/i.test(d.memberLocal);
const CONTINUING = (d) => /^Segment(ed)?ContinuingOperations(Member)?$/i.test(d.memberLocal);
const HOME = /^US(Member)?$/, ABROAD = /^NonUs(Member)?$/i;
const stem = (m) => m.replace(/(Reportable|Operating)?(Segments?)?(Member)?$/i, "").toLowerCase();

function markOf(dims, axis) {
  let operating = false, outside = false, side = null;
  const member = dims.find((d) => d.axisLocal === axis);
  if (!member || AGGREGATE.test(member.memberLocal)) return null;
  for (const d of dims) {
    if (d === member || CONTINUING(d)) continue;
    if (GEO_AXES.includes(d.axisLocal) && (HOME.test(d.memberLocal) || ABROAD.test(d.memberLocal))) side = HOME.test(d.memberLocal) ? "home" : "abroad";
    else if (stem(d.memberLocal) === stem(member.memberLocal)) continue;
    else if (OPERATING(d)) operating = true;
    else if (OUTSIDE(d)) outside = true;
    else return null;
  }
  return { member, side, mark: outside ? "outside" : operating ? "operating" : "plain" };
}

// Reading orders to try. Each fills a member from the first mark that has it.
const READINGS = [["plain", "operating"], ["plain"], ["operating"], ["operating", "plain"], ["outside"], ["outside", "plain", "operating"]];

function valuesOn(facts, axis, tag, year, marks) {
  const by = new Map(), halves = new Map();
  for (const f of facts) {
    if (f.year !== year || local(f.tag) !== tag) continue;
    const k = markOf(f.dims, axis);
    const rank = k ? marks.indexOf(k.mark) : -1;
    if (rank < 0) continue;
    const { member, memberLocal } = k.member;
    if (k.side) {
      const at = `${rank} ${member}`;
      halves.set(at, { ...halves.get(at), member, memberLocal, rank, [k.side]: f.v });
      continue;
    }
    const had = by.get(member);
    if (!had || rank < had.rank) by.set(member, { member, memberLocal, value: f.v, rank });
  }
  // Home and abroad make the segment only when both are there, and only where it has no figure of its own.
  for (const h of halves.values()) if (h.home != null && h.abroad != null && !by.has(h.member)) by.set(h.member, { ...h, value: h.home + h.abroad });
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
// It must match the overshoot closely, or be the sum of others in the list: ConocoPhillips' Europe is no roll-up, only near the gap.
export function stripSubtotals(map, total) {
  if (!total || map.size < 2) return map;
  const entries = [...map.values()];
  for (let guard = 0; guard < 6; guard++) {
    const over = entries.reduce((a, b) => a + b.value, 0) - total;
    if (over <= total * 0.005) break;
    const rollUps = entries.filter((e) => e.value > 0 && ((over > total * 0.1 && Math.abs(e.value - over) <= total * 0.01) || (e.value <= over + total * (entries.length <= 8 ? 0.15 : 0.02) && isRollUp(e, entries))));
    if (!rollUps.length) break;
    // Of two the same size the one listed later goes: AT&T's products are listed as such first.
    const drop = rollUps.reverse().sort((a, b) => Math.abs(a.value - over) - Math.abs(b.value - over))[0];
    entries.splice(entries.indexOf(drop), 1);
  }
  return new Map(entries.map((e) => [e.member, e]));
}
// Two or more of the others add up to it, to within a tenth of a percent.
function isRollUp(e, entries) {
  const others = entries.filter((o) => o !== e && o.value > 0 && o.value < e.value).map((o) => o.value).sort((a, b) => b - a).slice(0, 14);
  for (let mask = 1; mask < 1 << others.length; mask++) {
    if (!(mask & (mask - 1))) continue;
    let sum = 0;
    for (let i = 0; i < others.length; i++) if (mask & (1 << i)) sum += others[i];
    if (Math.abs(sum - e.value) <= e.value * 0.001) return true;
  }
  return false;
}

// What the filing takes off (or adds) between the sum of its segments and the total: for each revenue
// concept, the figures marked only as an elimination or a corporate item, added up over products where
// the filer gives them product by product.
const CLOSING = /Eliminat|Inter-?segment|CorporateNonSegment|ReconcilingItems|CorporateAndOther|^AllOther/i;
function closing(facts, year) {
  const byTag = new Map();
  for (const f of facts) {
    if (f.year !== year || !/Revenue|Sales/i.test(f.tag) || /Cost|Expense|Percent/i.test(f.tag)) continue;
    const marks = f.dims.filter((d) => CLOSING.test(d.memberLocal)), rest = f.dims.filter((d) => !marks.includes(d));
    if (!marks.length || rest.length > 1 || (rest.length && !PROD_AXES.includes(rest[0].axisLocal))) continue;
    const key = marks.map((d) => d.memberLocal).join("+") + (rest.length ? " by product" : "");
    const m = byTag.get(f.tag) || byTag.set(f.tag, new Map()).get(f.tag);
    m.set(key, (rest.length ? m.get(key) || 0 : 0) + f.v);
  }
  return [...byTag.values()].map((m) => [...m.values()]);
}

// Does one of those figures, or a few of them together, explain the overshoot?
export function closes(sum, total, figures) {
  const tried = figures.slice(0, 8);
  for (let mask = 1; mask < 1 << tried.length; mask++) {
    const off = tried.reduce((a, v, i) => a + (mask & (1 << i) ? -Math.abs(v) : 0), 0);
    if (Math.abs(sum + off - total) <= total * 0.01) return true;
  }
  return false;
}

// Two whole cuts of the business on one axis: Parker's home and abroad beside its four regions,
// BellRing's brands beside its shakes and powders. Each adds up to the total; the finer one is kept.
function oneCut(map, total) {
  const all = [...map.values()];
  if (all.length < 4 || all.length > 18 || Math.abs(sumOf(map) - 2 * total) > total * 0.02) return map;
  let best = null;
  for (let mask = 1; mask < 1 << (all.length - 1); mask++) {
    let sum = 0, n = 0;
    for (let i = 0; i < all.length; i++) if (mask & (1 << i)) { sum += all[i].value; n++; }
    if (n < 2 || all.length - n < 2) continue;
    const off = Math.max(Math.abs(sum - total), Math.abs(sumOf(map) - sum - total));
    if (off > total * 0.002) continue;
    // Two ways to split it apart with nothing between them is no reading at all.
    const size = Math.max(n, all.length - n);
    if (!best || off < best.off - total * 1e-4) best = { mask, n, off, size, ways: 1 };
    else if (Math.abs(off - best.off) <= total * 1e-4) best.ways++;
  }
  if (!best || best.ways > 1) return map;
  const first = best.n >= all.length - best.n;
  return new Map(all.filter((_, i) => !!(best.mask & (1 << i)) === first).map((m) => [m.member, m]));
}

// A few members given as "of which": 3M's United States beside the Americas, its China beside Asia.
// They go only when what is left makes the total exactly, and only one way does.
function dropWithin(map, total) {
  const all = [...map.values()].sort((a, b) => b.value - a.value), over = sumOf(map) - total;
  if (over <= total * 0.005 || all.length < 3 || all.length > 24) return map;
  const found = [];
  const walk = (from, picked, sum) => {
    if (picked.length && Math.abs(sum - over) <= total * 0.0002) found.push(picked);
    if (picked.length < (all.length <= 8 ? 3 : 2)) for (let i = from; i < all.length; i++) if (all[i].value > 0) walk(i + 1, [...picked, all[i]], sum + all[i].value);
  };
  walk(1, [], 0); // the largest member is never inside another
  return found.length === 1 && all.length - found[0].length >= 2 ? new Map([...map].filter(([k]) => !found[0].some((m) => m.member === k))) : map;
}

// One part tagged under two names ("Other" and "Other countries"): the second adds nothing but error.
// Two countries can sell the same amount (Abbott's Switzerland and India), so a twin goes only when
// the rest does not add up with it.
function dropTwins(map, total) {
  const seen = new Map();
  const out = new Map(map);
  for (const [k, m] of map) {
    const twin = seen.get(m.value);
    if (twin && m.value > 0 && Math.abs(sumOf(out) - m.value - total) < Math.abs(sumOf(out) - total)) out.delete(k);
    else seen.set(m.value, k);
  }
  return out;
}

// The members that count the business once. Each way is tried on the filing's own list, and one that
// makes the total exactly stands before the next is tried. raw: the list before roll-ups were taken out.
// nested: regions and products may be given twice over; segments are not (Exelon's utilities would be
// thinned out by a coincidence of sums).
function onceOver(whole, total, nested) {
  const exact = (m) => Math.abs(sumOf(m) - total) <= total * 0.0002;
  const single = dropTwins(whole, total);
  if (exact(single)) return { raw: single, map: single };
  const split = nested ? oneCut(whole, total) : whole, stripped = stripSubtotals(split, total);
  if (exact(stripped)) return { raw: split, map: stripped };
  const cut = nested ? dropWithin(split, total) : split;
  if (cut.size < split.size) return { raw: split, map: cut };
  return { raw: single, map: stripSubtotals(single, total) };
}

// A concept of the company's own that is plainly its revenue: "total revenues net of interest expense,
// fully taxable", "operating revenue", "revenues excluding realized gains".
const OWN_REVENUE = /^(Total)?(Net|Operating|Segment|Adjusted|External)*(Net)?(Revenues?|Sales)(NetOfInterestExpense\w*|Excluding\w*|FullyTaxEquivalent\w*|FromExternalCustomers?|AndOther(Income)?|FromContinuingOperations|Net)?$/;
const usable = (map) => new Map([...map].filter(([, m]) => m.value !== 0));

// The richest reading that adds up; between two of the same size, the one nearer the total. A reading
// that needs the eliminations to add up is taken only when no other does.
function bestAxis(facts, axes, total, { gross = false, profit = () => false } = {}) {
  const own = [...new Set(facts.filter((f) => !/^(us-gaap|ifrs-full):/.test(f.tag)).map((f) => local(f.tag)))].filter((t) => OWN_REVENUE.test(t) && !/Percent|Growth|Ratio|Rate$/i.test(t) && !REV_TAGS.includes(t));
  const gaps = gross ? closing(facts, "current") : [];
  let best = null;
  const take = (tags, over) => {
    for (const axis of axes) for (const tag of tags) for (const marks of READINGS) {
      const whole = usable(valuesOn(facts, axis, tag, "current", marks));
      const { raw, map } = over ? { raw: dropTwins(whole, total), map: dropTwins(whole, total) } : onceOver(whole, total, !gross);
      const ratio = over ? sumOf(map) / total : reconcile(map, total);
      if (!ratio || (over && !(map.size >= 2 && ratio > 1.1 && ratio <= 1.6 && gaps.some((g) => closes(sumOf(map), total, g))))) continue;
      const off = Math.abs(ratio - 1);
      // Segments are read at the level the company runs them: the level that has profit, then the one
      // with no roll-ups in it.
      const mixed = gross && map.size < raw.size, earns = gross && !!profit({ map, axis });
      const better = !best || (earns !== best.earns ? earns : mixed !== best.mixed ? !mixed : map.size !== best.map.size ? map.size > best.map.size : off < best.off - 1e-6);
      if (better) best = { map, axis, tag, marks, ratio, off, mixed, earns };
    }
  };
  take(REV_TAGS, false);
  if (!best) take(own, false);
  if (!best && gross) take(REV_TAGS, true);
  if (!best && gross) take(own, true);
  return best;
}

function priorOf(facts, pick, priorTotal) {
  if (!priorTotal) return null;
  const all = valuesOn(facts, pick.axis, pick.tag, "prior", pick.marks);
  const same = new Map([...all].filter(([m]) => pick.map.has(m)));
  const ratio = same.size >= 2 ? sumOf(same) / priorTotal : 0;
  return reconcile(same, priorTotal) || (pick.ratio > 1.1 && Math.abs(ratio - pick.ratio) <= 0.1) ? same : null;
}

// ---- the profit of each segment, in the measure the company itself reports ----
const PROFIT = /OperatingIncome|OperatingProfit|OperatingEarnings|SegmentProfit|SegmentIncome|SegmentEarnings|SegmentContribution|ContributionMargin|SegmentResult|SegmentMargin|SegmentAdjusted|EBITD?A|EarningsBefore|IncomeLossFromContinuingOperationsBefore|IncomeLossFromContinuingOperations$|NetOperatingIncome|^NetIncomeLoss$|^ProfitLoss$|IncomeBefore|ProfitBefore/i;
const NOT_PROFIT = /^Other|^Adjustments?To|Underlying(?=Item)|Costs?Of|Tax(es)?(Expense|Benefit|Rate)|PerShare|Percent|(?<!Ope)Ratio|OtherOperatingIncome|(?<!Before.*)EquityMethod|UnconsolidatedAffiliate|Investees?|NonoperatingIncome|Discontinued|Reconcil|Adjustments?$|Attributable|Noncontrolling|Charges?$|Expenses?$|Costs?$|Impairment|Depreciation(?!.*Before)|Effect/i;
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
    // A margin tagged as a pure number: Dover's 0.30 is thirty cents on the dollar, not the profit.
    if ([...map.values()].every((v) => Math.abs(v.value) <= 5)) continue;
    if (map.size < 2 || !sized.every((m) => map.has(m.member))) continue;
    // No segment earns more than it sells, and the parts are of the size of the whole.
    if ([...map].some(([k, v]) => pick.map.get(k).value > 0 && v.value > pick.map.get(k).value)) continue;
    const gross = [...map.values()].reduce((a, b) => a + Math.abs(b.value), 0);
    if (!gross || (oiTotal != null && gross > Math.max(Math.abs(oiTotal) * 3, total * 0.05))) continue;
    if (!best || map.size > best.map.size) best = { map, tag, marks };
  }
  return best;
}

// The measure as the company names it, where the label is a name: some are the heading of another table
// the figure also stands in ("Total before tax", "Reclassification before tax").
export function measureName(label) {
  const s = String(label || "").replace(/,? attributable to .*$/i, "").replace(/\s*\[\w\]\s*$|\s*:+\s*$/g, "").trim();
  return !s || /reclass|^total before|^net of tax|percent|adjustments? to/i.test(s) ? "Segment profit" : s;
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
  const seg = bestAxis(facts, SEG_AXES, total, { gross: true, profit: (pick) => profitOn(facts, pick, { total, oiTotal }) }), geo = bestAxis(facts, GEO_AXES, total), prod = bestAxis(facts, PROD_AXES, total);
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
      ...(p && plainest(local(p.tag)) > 0 ? { profitMeasure: measureName(tagLabel(p.tag)) } : {}),
      items: itemsFrom(seg.map, label, priorOf(facts, seg, priorTotal), p?.map, pPrior),
    };
  }
  if (geo) out.byGeography = { reconcile: +geo.ratio.toFixed(3), items: itemsFrom(geo.map, label, priorOf(facts, geo, priorTotal)) };
  if (prod) out.byProduct = { reconcile: +prod.ratio.toFixed(3), items: itemsFrom(prod.map, label, priorOf(facts, prod, priorTotal)) };
  return seg || geo || prod ? out : null;
}
