// Offline regression for the full model's record anchors (src/lib/dcfAnchors.mjs) on synthetic
// records, so a data refresh can never move the expected figures:
//   1. Growth windows, margins and tax read the record as filed.
//   2. Unknown debt stays null (the model then refuses to run), never zero.
//   3. A lease-heavy record carries the lease liability in the bridge AND the rent's interest in the
//      margin; a light one carries neither.
//   4. Banks and insurers go to the book engine; fee businesses stay on the earnings engine.
//   5. An incremental-return window too thin to read is skipped, not capped.
import { dcfAnchors, templateOf, bookAnchors, propertyAnchors, isRegulatedUtility, runOffAnchors, capitalizeRd, sotpParts } from "../src/lib/dcfAnchors.mjs";
import { chips, presets, runCase } from "../src/lib/dcfModel.mjs";

let pass = 0, fail = 0;
const check = (name, cond) => { console.log((cond ? "ok   " : "FAIL ") + name); cond ? pass++ : fail++; };
const near = (a, b, tol = 1e-6) => a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// Ten years growing 10% a year at a 20% operating margin, 21% tax, capex 1.5x depreciation.
function co({ sic = "3571", years = 10, debt = 2e9, interest = 1e8, lease = null, capexMult = 1.5, extra = {} } = {}) {
  const history = [];
  for (let i = 0; i < years; i++) {
    const rev = 10e9 * Math.pow(1.1, i);
    const oi = rev * 0.2;
    const pretax = oi - interest;
    const L = {
      revenue: rev, operatingIncome: oi, pretaxIncome: pretax, incomeTaxExpense: pretax * 0.21, netIncome: pretax * 0.79,
      depreciation: rev * 0.04, capex: -rev * 0.04 * capexMult, stockholdersEquity: rev * 0.5, cashAndEquivalents: rev * 0.1,
      totalDebt: debt, interestExpense: interest, sharesDiluted: 1e9, totalAssets: rev * 1.2,
      ...(lease ? { operatingLeaseLiability: lease, operatingLeaseAsset: lease * 0.95, operatingLeaseDiscountRate: 0.05 } : {}),
      ...extra,
    };
    history.push({ fy: 2016 + i, lines: L });
  }
  const last = history[history.length - 1];
  return { ticker: "T", sic, currency: "USD", fy: last.fy, lines: last.lines, history, sharesForValue: { val: 1e9 } };
}

{
  const a = dcfAnchors(co());
  check("10-yr trend growth reads 10%", near(a.anchors.trend10, 0.1, 1e-9));
  check("5-yr window reads 10%", near(a.anchors.bestWindow5, 0.1, 1e-9) && near(a.anchors.worstWindow5, 0.1, 1e-9));
  check("margin median reads 20%", near(a.anchors.marginMedian10, 0.2, 1e-9));
  check("tax median reads 21%", near(a.anchors.taxRate, 0.21, 1e-9));
  check("incremental return is read", a.anchors.incrementalReturn > 0 && a.anchors.incrementalReturn <= 1);
  check("bridge carries the debt and cash", a.start.bridge.debt === 2e9 && a.start.bridge.cash > 0 && a.start.bridge.leases === 0);
  check("general template", a.template.key === "general" && a.template.supported);
}
{
  const a = dcfAnchors(co({ debt: null, interest: 6e8 }));
  check("unknown debt stays null with its caveat", a.start.bridge.debt === null && !!a.start.debtCaveat);
  const p = presets(a.anchors, { inflation: 0.025 }, 0.09).recordContinues;
  const res = runCase({ revenue0: a.start.revenue0, taxRate: 0.21, requiredReturn: 0.09, shares: a.start.shares, bridge: a.start.bridge, ...p, terminal: { growth: 0.025, ...p.terminal } });
  check("…and the model refuses to run on it", !res.ok && res.errors.some((e) => /debt/.test(e)));
}
{
  // Leases at ~40% of capital (equity 0.5x revenue of the first years; the liability is fixed).
  const heavy = dcfAnchors(co({ lease: 12e9 }));
  check("lease-heavy: liability in the bridge", heavy.start.leasesInBridge && heavy.start.bridge.leases === 12e9);
  check("lease-heavy: rent interest added to the margin", heavy.anchors.marginLatest > 0.2 && near(heavy.anchors.marginLatest, 0.2 + (12e9 * 0.05) / (10e9 * Math.pow(1.1, 9)), 1e-9));
  const light = dcfAnchors(co({ lease: 1e8 }));
  check("lease-light: neither", !light.start.leasesInBridge && light.start.bridge.leases === 0 && near(light.anchors.marginLatest, 0.2, 1e-9));
}
{
  check("banks go to the book engine, not the general one", templateOf(co({ sic: "6022" })).engine === "book");
  check("life insurers too", templateOf(co({ sic: "6311" })).engine === "book");
  check("P&C insurers with premiums too", templateOf(co({ sic: "6331", extra: { premiumsEarned: 8e9 } })).engine === "book");
  check("a general business stays on the earnings engine", templateOf(co()).engine === "earnings");
  check("an asset manager is (fee business)", templateOf(co({ sic: "6282" })).supported);
}
{
  // Capex at depreciation: net investment is zero, so every incremental window is skipped.
  const a = dcfAnchors(co({ capexMult: 1.0 }));
  check("no net investment: no incremental return", a.anchors.incrementalReturn === null);
  const ch = chips({ ...a.anchors, incrementalReturn: -0.2 }, { bond: 0.049 });
  check("a negative reinvestment anchor offers no chip", !ch.reinvestment.some((c) => c.label === "Record incremental return"));
}
{
  const a = dcfAnchors(co({ years: 3 }));
  check("a short record has no five-year windows", a.anchors.bestWindow5 === null && a.anchors.incrementalReturn === null);
  check("…and no trend from three points", a.anchors.trend10 === null);
}

// Book anchors (banks, insurers): tangible common book and the return on it.
{
  const bank = co({ sic: "6022", extra: { goodwill: 1e9, intangibleAssets: 0, preferredEquity: 5e8, dividendsPaid: -1e8 } });
  const b = bookAnchors(bank);
  const L = bank.lines;
  check("book0 is equity less goodwill, intangibles and preferred", near(b.start.book0, L.stockholdersEquity - 1e9 - 5e8, 1e-12));
  check("return on tangible book is read on the average book", b.anchors.roeMedian > 0 && b.anchors.roeMedian < 1);
  check("tangible book trend is read", b.anchors.bookGrowthTrend > 0.1 && b.anchors.bookGrowthTrend < 0.13);
  check("a bank has no combined ratio", b.anchors.combinedRatioMedian === null);
}

{
  // A trust that doubles its shares while its total cash grows 10% a year: per-share growth is what
  // the owner keeps, so issuance must not read as growth.
  const r = co({ sic: "6798", extra: { realEstateGross: 40e9, totalAssets: 1e12 } });
  r.history.forEach((h, i) => { h.lines.cashFromOps = 1e9 * Math.pow(1.1, i); h.lines.sharesDiluted = 1e9 * Math.pow(1.05, i); h.lines.realEstateGross = 40e9; h.lines.totalDebt = 20e9; });
  r.lines = r.history[r.history.length - 1].lines; r.sharesForValue = { val: r.lines.sharesDiluted };
  const t = templateOf(r);
  if (t.key === "reit") {
    const a = propertyAnchors(r);
    check("equity REITs go to the property engine", t.engine === "property" && t.supported);
    check("REIT cash growth is read per share", near(a.anchors.cashGrowth10, 1.1 / 1.05 - 1, 1e-9));
    check("REIT return on owners' money in the buildings = cash / (gross cost - debt)", near(a.anchors.yieldOnCost, median10(r), 1e-9));
  } else check("sic 6798 classifies as a REIT", false);
}
{
  const u = co({ sic: "4911", extra: { regulatoryAssets: 5e9, utilityPlant: 50e9 } });
  u.history.forEach((h, i) => { h.lines.utilityPlant = 40e9 * Math.pow(1.06, i); });
  check("a regulated utility goes to the book engine", isRegulatedUtility(u) && templateOf(u).key === "utility" && templateOf(u).engine === "book");
  check("a power producer in the same SIC without regulatory tags does not", !isRegulatedUtility(co({ sic: "4911" })) && templateOf(co({ sic: "4911" })).engine === "earnings");
  check("utility book growth anchor reads the plant", near(bookAnchors(u).anchors.plantGrowth10, 0.06, 1e-9));
  check("gas pipelines are not utilities", !isRegulatedUtility(co({ sic: "4922", extra: { regulatoryAssets: 1e9 } })));
}
{
  const o = co({ sic: "1311", extra: { reservesProduced: 100, provedDevelopedReserves: 900, provedReserves: 2000 } });
  const a = runOffAnchors(o);
  check("run-off decline = production over developed reserves at the start of the year", near(a.decline, 0.1, 1e-12) && a.declineBasis === "developed");
  check("run-off anchors only for oil and gas producers", runOffAnchors(co()) === null);
}
{
  // R&D of 1bn a year, flat: with a 5-year life amortization equals the spend, so income is
  // unchanged and the research asset is 3bn (5/5 + 4/5 + ... + 1/5 of a year's spend).
  const c = co({ extra: { researchDevelopment: 1e9 } });
  const k = capitalizeRd(c, 5);
  check("R&D flat: capitalizing leaves operating income unchanged", near(k.lines.operatingIncome, c.lines.operatingIncome, 1e-12) && near(k.lines.researchAsset, 3e9, 1e-12));
  check("R&D capitalized raises the capital: sales-to-capital falls", dcfAnchors(c, { rdLife: 5 }).anchors.salesToCapital < dcfAnchors(c).anchors.salesToCapital);
  const g = co(); g.history.forEach((h, i) => { h.lines.researchDevelopment = 1e9 * Math.pow(1.2, i); }); g.lines = g.history[g.history.length - 1].lines;
  check("R&D growing: capitalizing raises the margin", dcfAnchors(g, { rdLife: 5 }).anchors.marginLatest > dcfAnchors(g).anchors.marginLatest);
  check("no R&D record: nothing to capitalize", capitalizeRd(co(), 5) === null);
}
{
  const c = co(); const seg = { fy: c.fy, bySegment: { hasOperatingIncome: true, items: [{ label: "A Segment", qname: "x:AMember", revenue: 10, operatingIncome: c.lines.operatingIncome * 0.7 }, { label: "B", qname: "x:BMember", revenue: 5, operatingIncome: c.lines.operatingIncome * 0.5 }] } };
  const p = sotpParts(c, seg);
  check("sotp parts: unallocated is the record less the segments", p && near(p.corporateOi, -0.2 * c.lines.operatingIncome, 1e-9) && p.parts[0].label === "A");
  check("sotp parts: a segment table from another year is refused", sotpParts(c, { ...seg, fy: c.fy - 1 }) === null);
}
function median10(r) { const v = r.history.slice(-10).map((h) => h.lines.cashFromOps / 20e9).sort((x, y) => x - y); return (v[4] + v[5]) / 2; }

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
