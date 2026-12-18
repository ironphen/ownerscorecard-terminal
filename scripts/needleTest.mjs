// Offline regression for the data-grounded "what moves the needle" generator (src/lib/needle.mjs), the
// read that replaced the repetitive archetype template with a fingerprint computed from the company's own
// record. The bar is the product's bar — PRECISION OVER RECALL and FACTS ONLY (owner ruling, 2026-12-18:
// the page states what the record measures and leaves the reading off) — so the fixtures assert two
// things. The CLASSIFICATION, read from the returned `shape`: the right margin shape (thin, mid, fat,
// cost-plus, operating-only, and loss-makers split three ways); the swing by its true MECHANISM (a
// commodity cycle, a wide operating swing under a steadier gross line, a plain wide range, a narrow band,
// or steady); and the dominant sink. And the TEXT: each sentence carries the measured figures and nothing
// else — no lever, no question, no verdict. Financials and thin records are withheld. Fixtures are
// modelled on real shapes (SMCI, Apple, Coca-Cola, Visa, Nvidia, Chevron, 3M, Salesforce, Snowflake, GE,
// Lockheed). Run with `npm test`.
import { needleReport } from "../src/lib/needle.mjs";
import { industryLensClause } from "../src/lib/business.mjs";

let pass = 0, fail = 0;
const check = (name, cond) => { console.log((cond ? "ok   " : "FAIL ") + name); cond ? pass++ : fail++; };

// Build a synthetic company with a controlled record. `om` is the operating-margin series (chronological,
// oldest→newest); a single number means a flat record. Lines are scaled to revenue 1000 each year so the
// ratios are exact. Only the fields a fixture sets are present, so an unset line reads as missing (null),
// exactly as a real filing that doesn't tag it would.
function co(opts) {
  const { sic = "3571", market } = opts;
  const oms = Array.isArray(opts.om) ? opts.om : Array(10).fill(opts.om);
  const n = oms.length;
  // Any field may be a single number (steady across the record) or a per-year series. A series lets a
  // fixture exercise the through-cycle gates: a swinging gross margin (commodity cycle vs steady-gross
  // charge), or a payables/capex spike in one year that the median must look past.
  const ser = (v) => (Array.isArray(v) ? v : v == null ? null : Array(n).fill(v));
  const F = { gm: ser(opts.gm), inv: ser(opts.inv), capex: ser(opts.capex), dep: ser(opts.dep), sbc: ser(opts.sbc), recv: ser(opts.recv), ap: ser(opts.ap) };
  const mk = (i) => {
    const rev = 1000, L = { revenue: rev, operatingIncome: Math.round(oms[i] * rev) };
    if (F.gm) L.costOfRevenue = Math.round((1 - F.gm[i]) * rev);
    if (F.inv) L.inventory = Math.round(F.inv[i] * rev);
    if (F.capex) L.capex = -Math.round(F.capex[i] * rev);
    if (F.dep) L.depreciation = Math.round(F.dep[i] * rev);
    if (F.sbc) L.stockBasedComp = Math.round(F.sbc[i] * rev);
    if (F.recv) L.receivables = Math.round(F.recv[i] * rev);
    if (F.ap) L.accountsPayable = Math.round(F.ap[i] * rev);
    return L;
  };
  return { ticker: "TEST", sic, market, lines: mk(n - 1), history: oms.map((_, i) => ({ fy: 2015 + i, lines: mk(i) })) };
}
const rep = (c) => needleReport(c) || { text: null, shape: {} };
const txt = (c) => rep(c).text;
const shp = (c) => rep(c).shape;

// ---- the margin structure: the right shape for the record, never the archetype's ----

// A thin-margin assembler (SMCI shape): classified thin, with a wide swing on that thin spread. The
// sentence carries the two margins and the range; it never credits "pricing power".
const thinCo = co({ gm: 0.14, om: [0.026, 0.03, 0.03, 0.03, 0.04, 0.05, 0.06, 0.08, 0.11, 0.038] });
const thin = txt(thinCo);
check("thin spread is classified thin and states both margins", shp(thinCo).margin === "thin" && /Gross margin has run about 14% and operating margin about 3\.\d% through the cycle\./.test(thin) && !/pricing power/.test(thin));
check("thin + high operating leverage → a wide swing on a thin spread, stated as the range",
  shp(thinCo).swing === "wideThin" && /The operating margin has ranged from 2\.6% to 11% over the years\./.test(thin));

// A fat-margin franchise (Coca-Cola shape): classified fat; the sentence is the two margins and no more.
const fatCo = co({ gm: 0.61, om: [0.21, 0.21, 0.27, 0.27, 0.27, 0.27, 0.25, 0.25, 0.21, 0.29] });
const fat = txt(fatCo);
check("fat spread is classified fat and states both margins", shp(fatCo).margin === "fat" && /Gross margin has run about 61% and operating margin about 2\d% through the cycle\./.test(fat));

// A mid spread, non-cyclical (Apple shape): classified mid, and an 8-point range on a fat level is
// "steady", not a "narrow band".
const midCo = co({ gm: 0.39, om: [0.24, 0.27, 0.27, 0.25, 0.24, 0.30, 0.30, 0.30, 0.32, 0.28] });
const mid = txt(midCo);
check("mid non-cyclical → classified mid, no agency verb", shp(midCo).margin === "mid" && shp(midCo).commodityCycle === false && !/commands/.test(mid));
check("8-pt range on a fat level → steady ('stayed between'), not a 'narrow band'", shp(midCo).swing === "steady" && /The operating margin has stayed between 24% and 32% over the years\./.test(mid) && !/narrow/.test(mid));

// A mid spread on a CYCLICAL price-taker whose GROSS margin itself swings (Micron shape): the swing is
// the commodity cycle, not a thin-margin cost story.
const midCycCo = co({ gm: [0.45, 0.40, 0.42, 0.30, 0.28, 0.46, 0.32, 0.44, 0.43, 0.41], om: [0.10, 0.02, 0.12, 0.26, 0.27, 0.37, 0.03, 0.20, 0.25, 0.22] });
const midCyc = txt(midCycCo);
check("mid cyclical price-taker → flagged a commodity cycle, never 'the price it commands'", shp(midCycCo).margin === "mid" && shp(midCycCo).commodityCycle === true && !/commands/.test(midCyc));
check("cyclical → 'The margin is cyclical' with its range", shp(midCycCo).swing === "commodity" && /The margin is cyclical: it has ranged from 2\.0% to 37% over the years\./.test(midCyc));

// A genuinely narrow band (Costco shape): held inside a few points → "narrow … band".
const narrowCo = co({ gm: 0.13, om: [0.031, 0.033, 0.033, 0.033, 0.033, 0.033, 0.033, 0.033, 0.038, 0.038] });
const narrow = txt(narrowCo);
check("sub-4-point range → 'narrow … band'", shp(narrowCo).swing === "narrow" && /narrow 3\.1%–3\.8% band/.test(narrow));

// No cost-of-revenue line (a fee/network business, Visa shape): read on operating margin alone, and a
// 14-point swing on a 64% margin is steady relative to its level — NOT cyclical.
const noCogsCo = co({ gm: null, om: [0.52, 0.66, 0.63, 0.65, 0.64, 0.66, 0.64, 0.64, 0.66, 0.60] });
const noCogs = txt(noCogsCo);
check("no gross line → reads on operating margin alone", shp(noCogsCo).margin === "operatingOnly" && /^Operating margin has run about 64% through the cycle\./.test(noCogs));
check("fat secular margin is NOT mislabelled cyclical", !/cyclical/.test(noCogs) && shp(noCogsCo).swing === "steady");

// No gross line, THIN operating margin (Chipotle shape): the margin is stated; nothing is said about
// what it can or cannot charge.
const noCogsThinCo = co({ gm: null, om: [0.06, 0.07, 0.08, 0.08, 0.079, 0.08, 0.085, 0.09, 0.07, 0.075] });
const noCogsThin = txt(noCogsThinCo);
check("no-COGS thin margin is stated plainly, with no claim about pricing", shp(noCogsThinCo).margin === "operatingOnly" && /^Operating margin has run about 8\.0% through the cycle\./.test(noCogsThin) && !/charge|pricing/.test(noCogsThin));

// ---- the swing mechanism must match the business ----

// A deep cyclical whose gross margin swings with the cycle (memory/chip shape): the record collapses
// repeatedly AND the gross line itself moves → genuine commodity cycle.
const cycCo = co({ gm: [0.55, 0.50, 0.60, 0.52, 0.56, 0.66, 0.50, 0.64, 0.66, 0.64], om: [0.28, 0.10, 0.32, 0.26, 0.27, 0.37, 0.12, 0.54, 0.62, 0.60] });
const cyc = txt(cycCo);
check("repeated collapses → 'The margin is cyclical' with its range", shp(cycCo).swing === "commodity" && /The margin is cyclical: it has ranged from 10% to 62% over the years\./.test(cyc));

// A wide swing on a STEADY high gross margin, NOT flagged cyclical (Salesforce / 3M-charge shape): the
// swing sits below the gross line — stated as the operating range beside the steadier gross margin.
const belowGrossCo = co({ gm: 0.74, om: [0.02, 0.025, 0.03, 0.03, 0.033, 0.035, 0.04, 0.20, 0.18, 0.017] });
const belowGross = txt(belowGrossCo);
check("wide swing on a steady fat gross → the range 'on a steadier 74% gross margin', not a commodity cycle",
  shp(belowGrossCo).swing === "belowGross" && /The operating margin has ranged from 1\.7% to 20% over the years on a steadier 74% gross margin\./.test(belowGross) && !/cyclical/.test(belowGross));

// A CAPITAL-intensive commodity price-taker whose integrated gross margin is comparatively steady
// (Chevron shape: SIC 2911 → capital sector, gross 38–46%, but the trough is the oil collapse): the
// SECTOR, not a swinging gross line, marks the cycle — so it must read commodity-cyclical, not "on a
// steadier gross margin". This is the case a gross-range gate alone gets wrong.
const capCommodityCo = co({ sic: "2911", gm: [0.42, 0.40, 0.38, 0.44, 0.46, 0.43, 0.41, 0.45, 0.40, 0.42], om: [0.12, 0.16, 0.08, -0.08, 0.05, 0.14, 0.10, 0.16, 0.13, 0.08] });
const capCommodity = txt(capCommodityCo);
check("capital-intensive commodity taker (steady gross) reads cyclical via sector, not 'steadier gross'",
  shp(capCommodityCo).commodityCycle === true && shp(capCommodityCo).swing === "commodity" && /margin is cyclical/.test(capCommodity) && !/steadier/.test(capCommodity));

// A high-gross name whose GROSS margin ALSO swung, not flagged cyclical (Pfizer shape: COVID mix moved
// the gross line 51→80%): "a steadier gross margin" would overstate it, so it routes to the neutral wide
// read, not the below-the-gross-line one.
const grossAlsoSwungCo = co({ sic: "2834", gm: [0.55, 0.60, 0.80, 0.78, 0.65, 0.51, 0.70, 0.74, 0.76, 0.72], om: [0.063, 0.10, 0.12, 0.12, 0.13, 0.14, 0.15, 0.44, 0.40, 0.30] });
const grossAlsoSwung = txt(grossAlsoSwungCo);
check("a swinging gross line is not called 'steadier' → neutral wide read",
  shp(grossAlsoSwungCo).swing === "wide" && /The operating margin has ranged from 6\.3% to 44% over the years\./.test(grossAlsoSwung) && !/steadier/.test(grossAlsoSwung));

// ---- loss-makers: split three ways by whether (and how) a profit has ever been earned ----

// Charge-driven / turning-the-corner: a clearly positive operating-margin HIGH but a negative median
// (GE absorbing charges; Palantir turning) — NOT a never-earned-a-profit name: the best year is stated.
const chargeDrivenCo = co({ gm: 0.36, om: [-0.149, -0.05, -0.04, -0.03, -0.02, -0.01, 0.02, 0.05, 0.10, 0.186] });
const chargeDriven = txt(chargeDrivenCo);
check("loss median but a real profit at the high → the median and the best year, no startup framing",
  shp(chargeDrivenCo).margin === "lossWithProfitHigh" && /Operating margin has run negative through the cycle \(median −1\.5%; best year 19%\) on a 36% gross margin\./.test(chargeDriven) && !/cash runway/.test(chargeDriven) && !/has not yet earned/.test(chargeDriven));

// Never cleared a profit but a high gross margin (Snowflake shape): the loss is below the gross line.
// No "the unit economics work" verdict, no evaluative "healthy".
const lossGoodGMCo = co({ gm: 0.62, om: [-0.9, -0.8, -0.7, -0.6, -0.6, -0.55, -0.5, -0.5, -0.45, -0.59], sbc: 0.40 });
const lossGoodGM = txt(lossGoodGMCo);
check("loss + high gross, never profitable → the median, the best year and the gross margin, no verdict",
  shp(lossGoodGMCo).margin === "lossHighGross" && /run negative through the cycle \(median −60%; best year −45%\) on a 62% gross margin\./.test(lossGoodGM) && !/unit economics work/.test(lossGoodGM) && !/healthy/.test(lossGoodGM));
check("heavy stock-based pay surfaced as the sink", shp(lossGoodGMCo).sink === "stockPay" && /Stock-based pay runs about 40% of sales\./.test(lossGoodGM));

// No gross profit yet (Rivian shape).
const lossNoGMCo = co({ sic: "3711", gm: -0.24, om: [-2.0, -1.8, -1.5, -1.3, -1.29], inv: 0.59 });
const lossNoGM = txt(lossNoGMCo);
check("loss + no gross profit → classified apart from the high-gross burner", shp(lossNoGMCo).margin === "lossLowGross" && /on a −24% gross margin\./.test(lossNoGM));
check("heavy inventory surfaced alongside", shp(lossNoGMCo).sink === "inventory" && /Inventory runs near 59% of sales\./.test(lossNoGM));

// ---- cost-plus / program economics (Lockheed shape): thin spread, but gross ≈ operating ----

const costPlusCo = co({ sic: "3760", gm: 0.14, om: [0.11, 0.12, 0.13, 0.13, 0.127, 0.13, 0.135, 0.12, 0.10, 0.13] });
const costPlus = txt(costPlusCo);
check("thin spread where gross ≈ operating → classified cost-plus, stated as the arithmetic fact",
  shp(costPlusCo).margin === "costPlus" && /with little between the gross and operating lines\./.test(costPlus));

// ---- the dominant sink, chosen by materiality, described not crowned ----

// A STRUCTURALLY negative cash cycle (negative every year of the record) is DESCRIBED mechanically —
// never "a structural edge" or "other people's money" — and read through the cycle (a median), not on one
// year. This is Buffett's float: paid before it pays, year in and year out (Apple).
const negWCCo = co({ gm: 0.14, om: 0.05, inv: 0.20, recv: 0.02, ap: 0.40 });
const negWC = txt(negWCCo);
check("structural negative cash cycle, through the cycle, no verdict words", /cash cycle has run negative through the cycle \(a median of −\d+ days\): the operation is paid before it pays\./.test(negWC) && !/structural edge/.test(negWC) && !/other people's money/.test(negWC));
check("negative cash cycle outranks a heavy inventory book as the sink", shp(negWCCo).sink === "negativeCashCycle" && !/Inventory runs near/.test(negWC));

// The single-year trap, the whole point: a cycle negative ONLY in the latest year (a year-end swing in
// payables) but positive across the record is NOT a float business — the median, not the snapshot,
// decides it. Under a latest-year read this would falsely claim Buffett's float.
const flukeWC = txt(co({ gm: 0.14, om: 0.05, inv: 0.20, recv: 0.10, ap: [0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.60] }));
check("a cycle negative in only the latest year is NOT called structural float", !/cash cycle has run negative/.test(flukeWC));

// A marginal cycle (≈ −1 day) claims no float, so the line does not fire.
const flatWC = txt(co({ gm: 0.30, om: 0.10, recv: 0.20, ap: 0.142 }));
check("a ≈ −1 day median cycle does not fire the cash-cycle line", !/cash cycle has run negative/.test(flatWC));

// An impossible cycle (more negative than a year: a data artifact, Oracle's −1,838d) is suppressed.
const artifactWC = txt(co({ gm: 0.30, om: 0.10, recv: 0.02, ap: 4.0 }));
check("a cycle beyond −365 days is a data artifact, suppressed", !/cash cycle has run negative/.test(artifactWC));

// Capital spending well above depreciation is named with its multiple of depreciation — read through the
// cycle, so a single year's lumpy capex plan cannot flip the qualifier.
const heavyCapex = txt(co({ gm: 0.40, om: 0.39, capex: 0.15, dep: 0.10 }));
check("heavy capex → 'Capital spending runs about 15%' and 'well above depreciation'", /Capital spending runs about 15% of sales, well above depreciation\./.test(heavyCapex));

// A one-year capex spike does not flip the capex-vs-depreciation qualifier: the median (1.0×) is in line,
// so "well above depreciation" must NOT appear even though the latest year alone is 3×.
const flukeCapex = txt(co({ gm: 0.40, om: 0.39, capex: [0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.10, 0.30], dep: 0.10 }));
check("a one-year capex spike does not flip 'well above depreciation' (through-cycle qualifier)", /Capital spending runs about 10% of sales\./.test(flukeCapex) && !/well above depreciation/.test(flukeCapex));

// ---- precision over recall: withhold where a shape can't be read ----

check("a bank (SIC 6022) is withheld → null (caller keeps the statement lever)", needleReport(co({ sic: "6022", om: 0.30, gm: null })) === null);
check("under three years of operating margin → null", needleReport(co({ om: [0.10, 0.12] })) === null);
check("no revenue → null", needleReport({ ticker: "X", sic: "3571", lines: { revenue: 0 }, history: [] }) === null);

// ---- facts only: no verdict, no lever, no question ----

const BANNED = /\b(buy|sell|undervalued|overvalued|cheap|expensive|great company|excellent company|must own|guaranteed|will outperform|strong buy)\b/i;
// And the SEMANTIC verdicts the regex above can't see, that the adversarial review caught: a moat/edge
// asserted as fact, pricing agency given to a price-taker, the business model declared validated.
const PRONOUNCE = /\b(structural edge|the price it commands|the unit economics work|has a moat|is a great|is a good business|other people's money)\b/i;
for (const [name, t] of [["thin", thin], ["fat", fat], ["mid", mid], ["midCyc", midCyc], ["cyclical", cyc], ["belowGross", belowGross], ["chargeDriven", chargeDriven], ["lossGoodGM", lossGoodGM], ["costPlus", costPlus], ["negWC", negWC]]) {
  check(`no verdict, banned or semantic, in the ${name} read`, t && !BANNED.test(t) && !PRONOUNCE.test(t));
}
// The owner's ruling of 2026-12-18: the reading is left off the page. No sentence names a lever, poses
// a question, or tells the reader what weighs more; each ends on a measured figure.
const GLOSS = /\b(the lever|the question|the needle moves|weighs as much|sits alongside|carries more than|is the evidence|the mark of|durable|moat|pricing power)\b/i;
for (const [name, t] of [["thin", thin], ["fat", fat], ["mid", mid], ["midCyc", midCyc], ["narrow", narrow], ["noCogs", noCogs], ["noCogsThin", noCogsThin], ["cyclical", cyc], ["belowGross", belowGross], ["capCommodity", capCommodity], ["grossAlsoSwung", grossAlsoSwung], ["chargeDriven", chargeDriven], ["lossGoodGM", lossGoodGM], ["lossNoGM", lossNoGM], ["costPlus", costPlus], ["negWC", negWC], ["heavyCapex", heavyCapex]]) {
  check(`facts only, no gloss, in the ${name} read`, t && !GLOSS.test(t) && !/—/.test(t));
}

// ---- the industry-lens capstone: a complete sentence, the one thing the margins can't show, named industries only ----

check("a railroad keeps its operating-ratio lens, as a full sentence", /operating ratio/i.test(industryLensClause(co({ sic: "4011", om: 0.39, gm: null })) || ""));
check("a drugmaker keeps its patent-cliff lens", /patent cliff/i.test(industryLensClause(co({ sic: "2834", om: 0.26, gm: 0.74 })) || ""));
check("a generic computer-hardware SIC gets NO canned clause (the repetition source)", industryLensClause(co({ sic: "3571", om: 0.05, gm: 0.14 })) === null);
check("a financial gets no industry clause here", industryLensClause(co({ sic: "6022", om: 0.30 })) === null);
const railClause = industryLensClause(co({ sic: "4011", om: 0.39, gm: null }));
check("the capstone is a single, complete, terminated sentence (no dangling fragment)",
  railClause && /^Industry lens: /.test(railClause) && /\.$/.test(railClause) && (railClause.match(/\./g) || []).length === 1);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
console.log("✅ needleTest passed");
