// dcfAnchors.mjs — what the filed record says beside each input of the full model (dcfModel.mjs).
// Every figure here is the record's own, read through the site's shared definitions; none is a
// forecast. The page prints them beside the inputs and turns them into one-tap chips and scenario
// presets; the reader decides which, if any, to use. An anchor the record cannot support is null,
// and the chip or preset built on it is withheld rather than stood in for.
//
// Leases: a lease-heavy record (leaseHeavy, >= 10% of capital) is modelled with the lease liability
// in the equity bridge and the interest inside the rent added back to the margin, year by year, on
// the years that carry lease terms; every other record keeps rent inside the operating margin and
// carries no lease line in the bridge. Either way the two sides agree, so rent is never counted
// twice or not at all.
//
// Stock comp is a cost: the operating line already deducts it, so margins here are after it.

import { financialKind, financialSubtype, classify } from "./archetype.mjs";
import {
  operatingMargin, effectiveTaxRate, debtCaveat, leaseHeavy, operatingLeaseTerms, leaseAdjustedRecord,
  oiReliable, revenueIsScale, roicValue,
} from "./fundamentals.mjs";
import { tangibleEquity } from "./financials.mjs";
import { combinedRatio } from "./insurers.mjs";
import { trendGrowth } from "./valuationInputs.mjs";
import { earningsPower } from "./normalize.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const median = (xs) => { const s = xs.filter(isNum).sort((a, b) => a - b); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quantile = (xs, q) => { const s = xs.filter(isNum).sort((a, b) => a - b); if (!s.length) return null; const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

// The average of the weaker half of a record's years (five of ten): what a company earns if its poor
// years become the norm. One worst year held for decades is no scenario: on half the US records that
// year is a loss. Needs four years.
const weakHalf = (xs) => { const s = xs.filter(isNum).sort((a, b) => a - b); if (s.length < 4) return null; const n = Math.floor(s.length / 2); return s.slice(0, n).reduce((a, b) => a + b, 0) / n; };

// The template the full model opens on. Only the general engine is built so far; the financial,
// REIT and other templates in the spec come in later phases, and until then the page offers no
// full model on those records rather than run them through the wrong engine.
export function templateOf(company) {
  const fk = financialKind(company);
  // Banks, insurers and mortgage REITs: tangible book plus the returns earned above the required
  // return on it (bookAnchors, runBookCase).
  if (fk === "bank") return { key: "bank", engine: "book", supported: true, reason: null };
  if (fk === "insurer") return { key: "insurer", engine: "book", supported: true, reason: null };
  // Equity REITs: distributable cash (operating cash less the reader's recurring capex) and asset
  // value at the reader's cap rate (propertyAnchors, runPropertyCase). Mortgage REITs are lenders and
  // read as banks (financialKind).
  if (fk === "reit") return { key: "reit", engine: "property", supported: true, reason: null };
  // Fee businesses (asset managers, brokers, exchanges) and managed care run on operating profit and
  // little balance-sheet capital, so the general engine reads them as it reads any other business.
  if (fk && fk !== "fee" && fk !== "managedCare") return { key: fk, supported: false, reason: "This kind of financial company has its own template (a later phase)." };
  // Regulated utilities: the regulator sets the return on the rate base, so the business is its
  // equity in that base times the return it earns there. Read on the book engine; the rate base
  // itself is not tagged, and tangible common equity stands in for the owners' share of it.
  if (isRegulatedUtility(company)) return { key: "utility", engine: "book", supported: true, reason: null };
  if (!oiReliable(company)) return { key: "affiliates", supported: false, reason: "The operating line is not this company's earning power (it earns through affiliates)." };
  const sector = classify(company)?.sector?.key ?? classify(company)?.sectorKey ?? null;
  return { key: fk === "managedCare" ? "managedCare" : fk === "fee" ? "fee" : "general", engine: "earnings", sector, supported: true, reason: null };
}

// A regulated utility: an electric, gas-distribution, combination or water SIC (not gas pipelines,
// not "other" power producers) whose latest balance sheet carries regulatory assets or liabilities
// or a utility plant line. The tag is the regulator's fingerprint: Vistra, Constellation and the
// LNG exporters share the SICs and carry none.
const UTILITY_SIC = new Set([4900, 4911, 4923, 4924, 4931, 4932, 4939, 4941]);
export function isRegulatedUtility(company) {
  const L = company?.lines || {};
  return UTILITY_SIC.has(Number(company?.sic)) && (L.regulatoryAssets > 0 || L.regulatoryLiabilities > 0 || L.utilityPlant > 0);
}

// The operating margin of one year on the model's footing: with the interest inside the rent added
// back when leases sit in the bridge. Null where the year has no terms (a lease-heavy record) or the
// margin is withheld (revenue not the business's scale).
function marginOf(L, company, withLeases) {
  const m = operatingMargin(L);
  if (!isNum(m)) return null;
  if (!withLeases) return m;
  const terms = operatingLeaseTerms(L, company);
  return terms ? m + (terms.liability * terms.rate) / L.revenue : null;
}

// Rolling compound growth over `span` years between the endpoints of a { fy, v } series.
function windows(pts, span) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const j = pts.findIndex((p) => p.fy === pts[i].fy + span);
    if (j < 0) continue;
    const a = pts[i].v, b = pts[j].v;
    if (a > 0 && b > 0) out.push({ from: pts[i].fy, to: pts[j].fy, g: Math.pow(b / a, 1 / span) - 1 });
  }
  return out;
}

// Incremental return on capital over rolling five-year windows: the change in after-tax operating
// profit over the net investment made in between (capex beyond depreciation, plus acquisitions).
// Working capital is left out, so a business that funds growth with inventory reads high; the label
// says so. A window whose net investment is not meaningfully positive (under 1% of revenue) is
// skipped, never divided through.
function incrementalReturns(hist, company, tax) {
  const rows = hist.map((h) => {
    const L = h.lines || {};
    const oi = L.operatingIncome, rev = L.revenue;
    const t = effectiveTaxRate(L) ?? tax;
    const nopat = isNum(oi) && isNum(t) ? oi * (1 - t) : null;
    const capex = isNum(L.capex) ? Math.abs(L.capex) : null;
    const dep = isNum(L.depreciation) ? L.depreciation : null;
    const acq = isNum(L.acquisitionSpend) ? Math.abs(L.acquisitionSpend) : 0;
    const net = capex != null && dep != null ? capex - dep + acq : null;
    return { fy: h.fy, nopat, net, rev };
  });
  const out = [];
  for (let i = 0; i + 5 < rows.length; i++) {
    const a = rows[i], b = rows[i + 5];
    if (b.fy - a.fy !== 5 || !isNum(a.nopat) || !isNum(b.nopat)) continue;
    const span = rows.slice(i + 1, i + 6);
    if (span.some((r) => !isNum(r.net))) continue;
    const inv = span.reduce((s, r) => s + r.net, 0);
    if (!(isNum(b.rev) && inv > 0.01 * b.rev)) continue;
    const r = (b.nopat - a.nopat) / inv;
    // Above 100% the window's net investment is too thin to read a return from (a brand owner whose
    // capex runs at depreciation: Coca-Cola's windows read 140% to 280%); skipped, not capped.
    if (r > -1 && r <= 1) out.push({ from: a.fy, to: b.fy, r });
  }
  return out;
}

// R&D CAPITALIZED (the reader's toggle, off by default). Accounting expenses research the year it
// is spent; an owner who reads it as an investment with a `life`-year useful life restates each
// year: operating income + that year's R&D − the straight-line amortization of the R&D of the
// `life` years before it, the unamortized remainder (the research asset) added to the capital the
// business runs on, and the year's R&D counted as investment with its amortization as the matching
// charge (so incremental returns read on the same footing). Years before the record's first R&D
// figure are taken at that first figure, which charges a growing business more amortization than
// it truly bears. A record with fewer than three years of R&D is returned unchanged (null).
// Damodaran, "Research and Development Expenses: Implications for Profitability Measurement and
// Valuation" (1999).
export function capitalizeRd(company, life) {
  const hist = (Array.isArray(company?.history) ? company.history : []).filter((h) => h?.lines);
  const rd = hist.map((h) => (isNum(h.lines.researchDevelopment) && h.lines.researchDevelopment >= 0 ? h.lines.researchDevelopment : null));
  const known = rd.filter(isNum);
  if (!(life >= 1) || known.length < 3) return null;
  const first = rd.find(isNum);
  const at = (i) => (i < 0 ? first : rd[i] ?? null);
  const adjust = (L, i) => {
    if (!isNum(rd[i])) return { ...L, operatingIncome: null };
    let amort = 0, asset = 0, ok = true;
    for (let k = 1; k <= life; k++) { const v = at(i - k); if (!isNum(v)) { ok = false; break; } amort += v / life; }
    for (let k = 0; k < life; k++) { const v = at(i - k); if (!isNum(v)) { ok = false; break; } asset += (v * (life - k)) / life; }
    if (!ok) return { ...L, operatingIncome: null };
    const out = { ...L, operatingIncome: isNum(L.operatingIncome) ? L.operatingIncome + rd[i] - amort : null, researchAsset: asset };
    if (isNum(L.stockholdersEquity)) out.stockholdersEquity = L.stockholdersEquity + asset;
    if (isNum(L.capex)) out.capex = -(Math.abs(L.capex) + rd[i]);
    if (isNum(L.depreciation)) out.depreciation = L.depreciation + amort;
    return out;
  };
  const history = hist.map((h, i) => ({ ...h, lines: adjust(h.lines, i) }));
  const lastIdx = hist.findIndex((h) => h.fy === company.fy);
  const lines = lastIdx >= 0 ? history[lastIdx].lines : adjust(company.lines || {}, hist.length - 1);
  return { ...company, history, lines, rdCapitalized: { life, firstFy: hist[rd.findIndex(isNum)]?.fy ?? null } };
}

// Everything the record says beside the inputs, and the starting figures the model needs (revenue,
// tax, the bridge, shares). `peers` is the peer set the page already shows (selectPeers), optional.
export function dcfAnchors(company0, { peers: peers0 = [], rdLife = null } = {}) {
  // With R&D capitalized, the record and its peers are both read on that footing; the start
  // figures (revenue, bridge, shares) are the same either way.
  const company = rdLife ? capitalizeRd(company0, rdLife) ?? company0 : company0;
  const peers = rdLife ? (peers0 || []).map((p) => capitalizeRd(p, rdLife) ?? p) : peers0;
  const template = templateOf(company0);
  const L = company?.lines || {};
  const hist = (Array.isArray(company?.history) ? company.history : []).filter((h) => h?.lines).slice(-12);
  const withLeases = leaseHeavy(company);

  const revPts = hist.map((h) => ({ fy: h.fy, v: h.lines.revenue })).filter((p) => isNum(p.v) && p.v > 0);
  const revVals = revPts.map((p) => p.v);
  const w5 = windows(revPts, 5);

  const margins = hist.map((h) => ({ fy: h.fy, m: marginOf(h.lines, company, withLeases) })).filter((x) => isNum(x.m));
  const mLast10 = margins.slice(-10).map((x) => x.m);
  const latestMargin = marginOf(L, company, withLeases);

  const taxes = hist.slice(-5).map((h) => effectiveTaxRate(h.lines)).filter(isNum);
  // A negative median (a record of tax benefits) is a fact of the past, not a rate to carry forward.
  const taxMed = taxes.length >= 3 ? median(taxes) : null;
  const taxRate = taxMed != null && taxMed >= 0 ? taxMed : null;

  const inc = incrementalReturns(hist, company, taxRate ?? 0.21);
  const lar = withLeases ? leaseAdjustedRecord(company) : null;

  // Sales to capital: revenue over the capital the business runs on (debt + equity − cash, plus the
  // lease liability where leases sit in the bridge), median of the years with a positive base.
  const s2c = hist.map((h) => {
    const H = h.lines;
    const terms = withLeases ? operatingLeaseTerms(H, company) : null;
    if (withLeases && !terms) return null;
    const inv = (H.totalDebt || 0) + (H.stockholdersEquity ?? NaN) - (H.cashAndEquivalents || 0) + (terms ? terms.liability : 0);
    return isNum(inv) && inv > 0 && isNum(H.revenue) && revenueIsScale(H) ? H.revenue / inv : null;
  }).filter(isNum);

  const peerMargins = (peers || []).map((p) => median((p.history || []).slice(-10).map((h) => operatingMargin(h.lines)))).filter(isNum);

  // The bridge, as the record has it. Unknown debt stays null (the model then refuses to run until
  // the reader enters a figure); a record with no debt line and no caveat on it carries none.
  const caveat = debtCaveat(company);
  const debt = caveat ? null : isNum(L.totalDebt) ? L.totalDebt : 0;
  const terms = withLeases ? operatingLeaseTerms(L, company) : null;
  const bridge = {
    debt,
    leases: terms ? terms.liability : 0,
    preferred: isNum(L.preferredEquity) ? L.preferredEquity : 0,
    minority: isNum(L.minorityInterest) ? L.minorityInterest : 0,
    cash: (isNum(L.cashAndEquivalents) ? L.cashAndEquivalents : 0) + (isNum(L.shortTermInvestments) ? L.shortTermInvestments : 0),
    investments: isNum(L.longTermMarketable) ? L.longTermMarketable : 0,
  };
  const shares = company?.sharesForValue?.val > 0 ? company.sharesForValue.val : isNum(L.sharesDiluted) && L.sharesDiluted > 0 ? L.sharesDiluted : null;

  const anchors = {
    trend10: trendGrowth(revVals.slice(-10)),
    trend5: trendGrowth(revVals.slice(-6)),
    bestWindow5: w5.length ? Math.max(...w5.map((x) => x.g)) : null,
    worstWindow5: w5.length ? Math.min(...w5.map((x) => x.g)) : null,
    marginLatest: isNum(latestMargin) ? latestMargin : null,
    marginMedian10: mLast10.length >= 3 ? median(mLast10) : null,
    marginMedian5: mLast10.length >= 3 ? median(mLast10.slice(-5)) : null,
    marginWeakHalf: weakHalf(mLast10),
    marginYears: mLast10.length,
    structuralBreak: !!earningsPower(company)?.structuralBreak,
    marginBest: mLast10.length >= 3 ? Math.max(...mLast10) : null,
    marginWorst: mLast10.length >= 3 ? Math.min(...mLast10) : null,
    maxMargin: margins.length ? Math.max(...margins.map((x) => x.m)) : null,
    peerMarginMedian: peerMargins.length >= 3 ? median(peerMargins) : null,
    peerMarginTopQuartile: peerMargins.length >= 3 ? quantile(peerMargins, 0.75) : null,
    peerTopMargin: peerMargins.length >= 5 ? quantile(peerMargins, 0.9) : null,
    // The peers that have reached a positive margin through their own record: what "mature" has
    // looked like in this business. A young company's peers are often young too, and their median
    // margin is a loss, which is no mature margin to ramp to.
    maturePeerMargin: (() => { const m = peerMargins.filter((v) => v > 0); return m.length >= 3 ? median(m) : null; })(),
    maturePeerTop: (() => { const m = peerMargins.filter((v) => v > 0); return m.length >= 3 ? quantile(m, 0.75) : null; })(),
    incrementalReturn: inc.length ? inc[inc.length - 1].r : null,
    bestIncrementalReturn: inc.length ? Math.max(...inc.map((x) => x.r)) : null,
    leaseAdjustedRoic: lar && lar.toReport ? lar.headline : null,
    roicMedian: (() => { const v = hist.slice(-10).map((h) => roicValue(h.lines)).filter(isNum); return v.length >= 3 ? median(v) : null; })(),
    salesToCapital: s2c.length >= 3 ? median(s2c) : null,
    taxRate,
    tangibleBook: tangibleEquity(L),
    sbcDilution: null, // needs a price; the page fills it once the reader types one
    // Years the cash and short-term investments last at the latest year's burn (operating cash less
    // capex, stock comp not deducted: it burns no cash). Null when the year did not burn cash.
    cashRunwayYears: (() => {
      const burn = isNum(L.cashFromOps) && isNum(L.capex) ? -(L.cashFromOps - Math.abs(L.capex)) : null;
      const cash = (isNum(L.cashAndEquivalents) ? L.cashAndEquivalents : 0) + (isNum(L.shortTermInvestments) ? L.shortTermInvestments : 0);
      return burn != null && burn > 0 ? cash / burn : null;
    })(),
  };

  return {
    template,
    anchors,
    windows: { revenue5: w5, incremental5: inc },
    start: {
      revenue0: isNum(L.revenue) && L.revenue > 0 ? L.revenue : null,
      fy: company?.fy ?? null,
      currency: company?.currency || "USD",
      shares,
      bridge,
      debtCaveat: caveat ? caveat.label || "Debt not trusted on this record" : null,
      leasesInBridge: !!terms,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The book template's anchors (banks, insurers): what the record says beside each input of
// runBookCase. Book is TANGIBLE common equity: equity less goodwill, intangibles and preferred, and
// the return on it is net income over that book (the preferred dividend is not tagged reliably, so
// it is not taken off; the label says net income).
function tangibleCommon(L) {
  const t = tangibleEquity(L);
  return isNum(t) ? t - (isNum(L.preferredEquity) ? L.preferredEquity : 0) : null;
}
export function bookAnchors(company, { peers = [] } = {}) {
  const template = templateOf(company);
  const L = company?.lines || {};
  const hist = (Array.isArray(company?.history) ? company.history : []).filter((h) => h?.lines).slice(-12);
  const roeOf = (H, prev) => {
    const b = tangibleCommon(H), bp = prev ? tangibleCommon(prev) : null;
    const base = isNum(bp) && bp > 0 && isNum(b) && b > 0 ? (b + bp) / 2 : b;
    return isNum(H.netIncome) && isNum(base) && base > 0 ? H.netIncome / base : null;
  };
  const roes = hist.map((h, i) => ({ fy: h.fy, v: roeOf(h.lines, i > 0 && hist[i - 1].fy === h.fy - 1 ? hist[i - 1].lines : null) })).filter((x) => isNum(x.v) && x.v > -1 && x.v < 1);
  const r10 = roes.slice(-10).map((x) => x.v);
  const books = hist.map((h) => tangibleCommon(h.lines)).filter((v) => isNum(v) && v > 0);
  const payouts = hist.slice(-10).map((h) => {
    const H = h.lines;
    if (!(isNum(H.netIncome) && H.netIncome > 0)) return null;
    const paid = (isNum(H.dividendsPaid) ? Math.abs(H.dividendsPaid) : 0) + (isNum(H.buybacks) ? Math.abs(H.buybacks) : 0);
    return paid / H.netIncome;
  }).filter((v) => isNum(v) && v >= 0 && v < 3);
  const crs = hist.slice(-10).map((h) => combinedRatio(h.lines)).filter(isNum);
  const peerRoes = (peers || []).map((p) => {
    const ph = (p.history || []).slice(-10);
    return median(ph.map((h, i) => roeOf(h.lines, i > 0 ? ph[i - 1].lines : null)).filter((v) => isNum(v) && v > -1 && v < 1));
  }).filter(isNum);
  const book0 = tangibleCommon(L);
  // A utility's book grows with its plant: each year the larger of the utility plant line and net
  // PP&E (filers move between the two tags, and a year tagged only on a small subsidiary line would
  // read as the plant collapsing). A year below half the one before ends the series there.
  const plantAll = hist.map((h) => Math.max(h.lines.utilityPlant > 0 ? h.lines.utilityPlant : 0, h.lines.netPPE > 0 ? h.lines.netPPE : 0)).map((v) => (v > 0 ? v : null));
  let plantV = [];
  for (const v of plantAll) { if (!isNum(v)) continue; if (plantV.length && v < plantV[plantV.length - 1] / 2) plantV = []; plantV.push(v); }
  const shares = company?.sharesForValue?.val > 0 ? company.sharesForValue.val : isNum(L.sharesDiluted) && L.sharesDiluted > 0 ? L.sharesDiluted : null;
  return {
    template,
    anchors: {
      roeLatest: roes.length ? roes[roes.length - 1].v : null,
      roeMedian: r10.length >= 3 ? median(r10) : null,
      roeBest: r10.length >= 3 ? Math.max(...r10) : null,
      roeWorst: r10.length >= 3 ? Math.min(...r10) : null,
      roeWeakHalf: weakHalf(r10),
      roeYears: r10.length,
      roeTopQuartile: r10.length >= 4 ? quantile(r10, 0.75) : null,
      peerRoeMedian: peerRoes.length >= 3 ? median(peerRoes) : null,
      bookGrowthTrend: trendGrowth(books.slice(-10)),
      bookGrowth5: trendGrowth(books.slice(-6)),
      payoutMedian: payouts.length >= 3 ? median(payouts) : null,
      plantGrowth10: template.key === "utility" ? trendGrowth(plantV.slice(-11)) : null,
      plantGrowth5: template.key === "utility" ? trendGrowth(plantV.slice(-6)) : null,
      cet1: isNum(L.cet1Ratio) ? (L.cet1Ratio > 1 ? L.cet1Ratio / 100 : L.cet1Ratio) : null,
      // A life insurer's benefits exceed premiums by design, so a combined ratio says nothing there.
      combinedRatioMedian: financialSubtype(company) !== "life-insurer" && crs.length >= 3 ? median(crs) : null,
    },
    start: {
      book0: isNum(book0) && book0 > 0 ? book0 : null,
      fy: company?.fy ?? null,
      currency: company?.currency || "USD",
      shares,
      goodwillAndIntangibles: (isNum(L.goodwill) ? L.goodwill : 0) + (isNum(L.intangibleAssets) ? L.intangibleAssets : 0),
      preferred: isNum(L.preferredEquity) ? L.preferredEquity : 0,
    },
  };
}

// Anchors for an equity REIT (the property template). Operating cash is read as filed (after
// interest, before any capital spending); the trust's capex line mixes upkeep with development and
// acquisitions, so it is shown beside the recurring-capex input, never used as it. Net operating
// income is not tagged either: the record's stand-in is operating income + depreciation + general
// and administrative cost, labelled as that, and the reader can type the trust's reported figure.
export function propertyAnchors(company) {
  const template = templateOf(company);
  const L = company?.lines || {};
  const hist = (Array.isArray(company?.history) ? company.history : []).filter((h) => h?.lines).slice(-11);
  // Growth is read per share: a trust grows by issuing shares to buy buildings, and only the cash
  // per share an owner already holds is theirs. Growth in the total would count issuance as growth.
  const cps = hist.map((h) => (isNum(h.lines.cashFromOps) && h.lines.cashFromOps > 0 && h.lines.sharesDiluted > 0 ? h.lines.cashFromOps / h.lines.sharesDiluted : null));
  const cpsV = cps.filter(isNum);
  const shares = company?.sharesForValue?.val > 0 ? company.sharesForValue.val : isNum(L.sharesDiluted) && L.sharesDiluted > 0 ? L.sharesDiluted : null;
  const sh = hist.map((h) => h.lines.sharesDiluted).filter((v) => isNum(v) && v > 0);
  const w5 = [];
  for (let i = 0; i + 5 < cpsV.length; i++) { const g = trendGrowth(cpsV.slice(i, i + 6)); if (isNum(g)) w5.push(g); }
  // What owners' own money in the buildings returns: operating cash (after interest) on the gross
  // cost of the real estate less the debt against it. Operating cash on the full gross cost would
  // set an after-interest figure against capital the lenders supplied.
  const yoc = hist.slice(-10).map((h) => { const H = h.lines; const eq = H.realEstateGross > 0 && isNum(H.totalDebt) ? H.realEstateGross - H.totalDebt : null; return isNum(H.cashFromOps) && eq > 0 ? H.cashFromOps / eq : null; }).filter((v) => isNum(v) && v > 0 && v < 0.6);
  const capexShare = hist.slice(-10).map((h) => (isNum(h.lines.capex) && h.lines.cashFromOps > 0 ? Math.abs(h.lines.capex) / h.lines.cashFromOps : null)).filter(isNum);
  const payout = hist.slice(-10).map((h) => (isNum(h.lines.dividendsPaid) && h.lines.cashFromOps > 0 ? Math.abs(h.lines.dividendsPaid) / h.lines.cashFromOps : null)).filter((v) => isNum(v) && v < 3);
  const noiProxy = isNum(L.operatingIncome) && isNum(L.depreciation) ? L.operatingIncome + L.depreciation + (isNum(L.sgaExpense) ? L.sgaExpense : 0) : null;
  const debt = debtCaveat(company) ? null : isNum(L.totalDebt) ? L.totalDebt : null;
  return {
    template,
    anchors: {
      cashGrowth10: trendGrowth(cpsV.slice(-11)),
      cashGrowth5: trendGrowth(cpsV.slice(-6)),
      cashGrowthBest: w5.length ? Math.max(...w5) : null,
      cashGrowthWorst: w5.length ? Math.min(...w5) : null,
      shareGrowth5: trendGrowth(sh.slice(-6)),
      yieldOnCost: yoc.length >= 3 ? median(yoc) : null,
      capexShareMedian: capexShare.length >= 3 ? median(capexShare) : null,
      payoutMedian: payout.length >= 3 ? median(payout) : null,
      cashPerShareLatest: isNum(L.cashFromOps) && L.cashFromOps > 0 && shares ? L.cashFromOps / shares : null,
    },
    start: {
      cfo0: isNum(L.cashFromOps) && L.cashFromOps > 0 ? L.cashFromOps : null,
      fy: company?.fy ?? null,
      currency: company?.currency || "USD",
      shares,
      noiProxy: isNum(noiProxy) && noiProxy > 0 ? noiProxy : null,
      realEstateGross: isNum(L.realEstateGross) ? L.realEstateGross : null,
      bridge: {
        debt,
        preferred: isNum(L.preferredEquity) ? L.preferredEquity : 0,
        minority: isNum(L.minorityInterest) ? L.minorityInterest : 0,
        cash: (isNum(L.cashAndEquivalents) ? L.cashAndEquivalents : 0),
      },
      debtCaveat: !!debtCaveat(company),
    },
  };
}

// Anchors for the run-off lens (oil and gas producers, SIC 1311). The yearly cash is operating cash
// as filed: the latest year and the 5- and 10-year medians, because one year of a commodity
// producer is one point on the price cycle. The record's decline is production over the proved
// developed reserves at the start of the year (developed: what flows without new drilling), where
// the filer tags them; otherwise over all proved reserves, labelled so.
export function runOffAnchors(company) {
  if (Number(company?.sic) !== 1311) return null;
  const L = company?.lines || {};
  const hist = (Array.isArray(company?.history) ? company.history : []).filter((h) => h?.lines);
  const cfo = hist.map((h) => h.lines.cashFromOps).filter((v) => isNum(v) && v > 0);
  const produced = isNum(L.reservesProduced) && L.reservesProduced > 0 ? L.reservesProduced : null;
  const pd = isNum(L.provedDevelopedReserves) && L.provedDevelopedReserves > 0 ? L.provedDevelopedReserves : null;
  const proved = isNum(L.provedReserves) && L.provedReserves > 0 ? L.provedReserves : null;
  const base = pd ?? proved;
  const decline = produced && base ? produced / (base + produced) : null;
  const debt = debtCaveat(company) ? null : isNum(L.totalDebt) ? L.totalDebt : null;
  const shares = company?.sharesForValue?.val > 0 ? company.sharesForValue.val : isNum(L.sharesDiluted) && L.sharesDiluted > 0 ? L.sharesDiluted : null;
  return {
    cfoLatest: isNum(L.cashFromOps) && L.cashFromOps > 0 ? L.cashFromOps : null,
    cfoMedian5: cfo.length >= 3 ? median(cfo.slice(-5)) : null,
    cfoMedian10: cfo.length >= 6 ? median(cfo.slice(-10)) : null,
    decline: isNum(decline) && decline > 0 && decline < 0.6 ? decline : null,
    declineBasis: decline == null ? null : pd ? "developed" : "proved",
    reserveLifeYears: isNum(L.reserveLifeYears) ? L.reserveLifeYears : null,
    fy: company?.fy ?? null,
    shares,
    bridge: { debt, cash: isNum(L.cashAndEquivalents) ? L.cashAndEquivalents : 0, preferred: isNum(L.preferredEquity) ? L.preferredEquity : 0, minority: isNum(L.minorityInterest) ? L.minorityInterest : 0 },
  };
}

// The parts for the sum-of-the-parts lens: the record's reportable segments with operating income,
// from the same 10-K the page's segment section reads. Offered only where at least two segments
// carry operating income, no subtotal leads, and the segment year is the record's own year (a
// segment table a year off the bridge would mix two balance sheets). The reconciling line (costs
// no segment carries, eliminations) is the record's operating income less the segments' sum.
export function sotpParts(company, seg) {
  if (!seg || !company) return null;
  const b = seg.bySegment;
  // A company's own measure (adjusted EBITDA, profit before tax) is not operating income, and the parts
  // here must add up to the record's.
  if (!b?.hasOperatingIncome || b.profitMeasure || seg.fy !== company.fy) return null;
  const items = (b.items || []).filter((i) => i.revenue > 0 && isNum(i.operatingIncome) && i.operatingIncome !== 0);
  if (items.length < 2) return null;
  if (items.some((i) => /^(OperatingSegments|ReportableSegments?|ReportableSegmentAggregationBeforeOtherOperatingSegment)Member$/i.test(String(i.qname || "").split(":").pop()))) return null;
  const L = company.lines || {};
  const oiTotal = isNum(L.operatingIncome) ? L.operatingIncome : isNum(seg.operatingIncomeTotal) ? seg.operatingIncomeTotal : null;
  if (!isNum(oiTotal)) return null;
  const sum = items.reduce((s, i) => s + i.operatingIncome, 0);
  const clean = (s) => String(s || "").replace(/&amp;/gi, "&").replace(/\s+Segments?$/i, "").replace(/ And /g, " and ").trim();
  return {
    fy: seg.fy,
    parts: items.sort((a, c) => c.operatingIncome - a.operatingIncome).map((i) => ({ label: clean(i.label), revenue: i.revenue, oi: i.operatingIncome, margin: i.operatingIncome / i.revenue, oiPrior: isNum(i.operatingIncomePrior) ? i.operatingIncomePrior : null })),
    corporateOi: oiTotal - sum,
    oiTotal,
  };
}
