// compareCard.mjs — the slim, build-time record behind one column of the head-to-head compare view.
// Pure recomputation from the fundamentals we already hold (no new fetch, no price, no LLM): the GBM
// reading of a business reduced to the handful of figures an owner weighs when choosing between two
// businesses — can it die, does it compound, is it run for owners, how does it talk — plus the inputs
// the shared reverse-DCF needs to turn a reader's price into "what you'd have to believe."
//
// Emitted one-per-company by src/pages/compare/[ticker].json.js, so the compare page fetches only the
// two-to-four cards a reader actually picked. The reverse-DCF inputs come from valuationModel(), the
// same source the company-page valuation reads, so a column reproduces that page to the digit.

import { classify, financialKind } from "./archetype.mjs";
import {
  throughCycle, roicOfRecord, operatingMargin, grossMargin, ownerEarningsMargin,
  ownerEarningsAbs, topLineRevenue, debtReliable, currencySymbol, oiReliable,
} from "./fundamentals.mjs";
import { returnOnEquity } from "./financials.mjs";
import { grahamTests } from "./graham.mjs";
import { capitalHistory } from "./capital.mjs";
import { valuationModel } from "./valuationInputs.mjs";
import { adrBasis } from "./adrBasis.mjs";
import { poolOf, compareKeyOf } from "./compareKey.mjs";
import adrRatios from "../data/adrRatios.json" with { type: "json" };
import rates from "../data/rates.json" with { type: "json" };

// Keep the JSON slim and free of false precision: money and share counts to whole units, ratios and
// growth rates to six decimals (more than the reverse-DCF or any display needs). null passes through.
const money = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v));
const rate = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);
const tc = (t) => (t == null ? null : { median: rate(t.median), lo: rate(t.lo), hi: rate(t.hi), n: t.n });

// Owner-earnings growth the record delivered: the same 2-year-averaged-endpoint CAGR the durability
// report shows as its headline "Owner earnings growth," recomputed here so the compare column's
// delivered-vs-implied read sits on the figure the company page features.
function deliveredOeGrowth(company) {
  const H = (company.history || []).filter((h) => h?.lines?.revenue != null);
  if (H.length < 4) return null;
  // The years that carry an owner-earnings figure, as the durability report reads them: four or
  // more, so the two-year averages at each end are different years, annualized over the span those
  // years cover. A record read after stock comp has no figure for a year with no stock comp line,
  // and annualizing across the whole record would spread the growth of seven years over ten.
  const pts = H.map((h) => ({ fy: h.fy, v: ownerEarningsAbs(h.lines, company) })).filter((p) => p.v != null);
  if (pts.length < 4) return null;
  const oeE = (pts[0].v + pts[1].v) / 2, oeL = (pts[pts.length - 1].v + pts[pts.length - 2].v) / 2;
  const span = pts[pts.length - 1].fy - pts[0].fy;
  return oeE > 0 && oeL > 0 && span > 0 ? Math.pow(oeL / oeE, 1 / span) - 1 : null;
}

// Per-share compound growth, split-adjusted. Same shape the ten-year table's "annual rates of change
// (per sh)" block shows: the diluted-share series is normalized to the latest basis (a stock split
// can't masquerade as dilution), then each owner figure is reduced to one share and compounded across
// the record (full span) and over the last five years. Endpoint CAGR on positive endpoints only.
function perShareCagr(company) {
  const H = (company.history || []).filter((h) => h?.lines);
  if (H.length < 3) return null;
  // Split-normalize: walk the share series newest-to-oldest, carrying a factor that snaps any split-
  // sized jump so earlier years sit on the latest basis (the same jump test the table uses).
  const s = H.map((h) => h.lines.sharesDiluted ?? null);
  const factor = new Array(s.length).fill(1);
  let f = 1;
  for (let i = s.length - 1; i > 0; i--) {
    factor[i] = f;
    let j = i - 1;
    while (j >= 0 && s[j] == null) j--;
    if (j >= 0 && s[i] != null && s[j] != null && s[j] > 0) {
      const r = s[i] / s[j];
      if (r > 1.4 || r < 0.7) f *= r;
    }
  }
  factor[0] = f;
  const shAt = (i) => (s[i] != null ? s[i] * factor[i] : null);
  const ps = (i, n) => { const sh = shAt(i); return n != null && sh ? n / sh : null; };
  const metric = (valOf) => {
    const pts = H.map((h, i) => ({ fy: h.fy, v: valOf(h.lines, i) })).filter((p) => p.v != null && Number.isFinite(p.v));
    if (pts.length < 2) return null;
    const cagr = (window) => {
      const b = pts[pts.length - 1];
      let a = pts[0];
      if (window) { const cand = pts.filter((p) => p.fy >= b.fy - window && p.fy < b.fy); a = cand.length ? cand[0] : null; }
      if (!a) return null;
      const yrs = b.fy - a.fy;
      return yrs > 0 && a.v > 0 && b.v > 0 ? rate(Math.pow(b.v / a.v, 1 / yrs) - 1) : null;
    };
    return { full: cagr(null), five: cagr(5) };
  };
  return {
    revenuePS: metric((L, i) => ps(i, topLineRevenue(L, company))),
    ownerEarningsPS: metric((L, i) => ps(i, ownerEarningsAbs(L, company))),
    eps: metric((L, i) => ps(i, L.netIncome)),
    dps: metric((L, i) => ps(i, L.dividendsPaid != null ? Math.abs(L.dividendsPaid) : null)),
    bvps: metric((L, i) => ps(i, L.stockholdersEquity)),
  };
}

function survival(company, vm) {
  const L = company.ttm?.lines || company.lines || {};
  const oi = L.operatingIncome, debt = L.totalDebt, ie = L.interestExpense;
  const ca = L.currentAssets, cl = L.currentLiabilities;
  const leverageYears = debtReliable(L, company) && debt != null && oi != null && oi > 0 ? rate(debt / oi) : null;
  // Interest coverage and Graham's defensive tests are non-financial reads: a bank's interest
  // expense is a cost of goods, not leverage, and the defensive workbook / company page exclude
  // financials from the Graham tests by category. Withholding them here (matching quality()'s
  // financial gate) keeps the almanac's interest-coverage distribution and defensive census from
  // counting 673/767 financials the other surfaces exclude (2026-07-17 correctness sweep #2).
  const fin = financialKind(company);
  const interestCoverage = !fin && oi != null && ie != null && Math.abs(ie) > 0 ? rate(oi / Math.abs(ie)) : null;
  const currentRatio = ca != null && cl != null && cl > 0 ? rate(ca / cl) : null;
  // Graham's defensive tests as FACTS, one per test — name, the figure, and where it stands —
  // never reduced to a count (a count is halfway to a score, the least doctrinal possible form
  // and the least useful to Graham, who compared candidates test by test).
  const g = fin ? { tests: [] } : grahamTests(company);
  const grahamRows = (g.tests || []).map((t) => ({ name: t.name, value: t.value ?? null, status: t.status, criterion: t.criterion ?? null }));
  const ni = (company.history || []).map((h) => h?.lines?.netIncome).filter((v) => v != null);
  const profitable = ni.filter((v) => v > 0).length;
  return {
    netDebt: money(vm.netDebt), netCash: vm.netDebt < 0,
    leverageYears, interestCoverage, currentRatio,
    graham: grahamRows,
    profitableYears: ni.length ? profitable : null, recordYears: ni.length || null,
  };
}

function stewardship(company) {
  const L = company.ttm?.lines || company.lines || {};
  const cap = capitalHistory(company);
  const eq = L.stockholdersEquity, ni = L.netIncome, div = L.dividendsPaid;
  const retainedToEquity = ni != null && div != null && eq && eq > 0 ? rate((ni - Math.abs(div)) / eq) : null;
  return {
    shareChange: cap ? rate(cap.shareChange) : null,
    // The record's starting share count on today's split-adjusted basis — the filed number
    // /owner's then-fraction line divides by, replacing an approximation that mixed the
    // diluted-average series with the cover count.
    firstShares: cap ? money(cap.firstShares) : null,
    returnOnRetained: cap ? rate(cap.returnOnRetained) : null,
    payoutOfOwnerEarnings: cap ? rate(cap.returnedOfOE) : null,
    dpsGrowth: cap ? rate(cap.dpsGrowth) : null,
    dividendEverCut: cap ? cap.everCut : null,
    divYears: cap ? cap.divYears : null,
    // The blended price paid for the record's buybacks, only where it survived the reliability
    // gates — set beside the price the reader types one band below, it is Buffett's
    // two-buyback-disciplines comparison with no judgment rendered.
    avgBuybackPrice: cap && !cap.bbPriceUnreliable ? rate(cap.avgBuybackPrice) : null,
    buybackSpan: cap ? cap.span : null,
    retainedToEquity,
  };
}

function quality(company, vm) {
  const fk = financialKind(company);
  const fin = !!fk;
  const L = company.ttm?.lines || company.lines || {};
  // The operating line drives ROIC and operating margin; where it does not represent earning
  // power (a JP trading house / holding company whose affiliates dwarf the operating line —
  // oiReliable false), both are withheld, exactly as the grouping table (n/a) and the company
  // page ("read it on equity instead") withhold them. Emitting them here shipped a compare card
  // showing a −1% ROIC where every other surface refused it. (2026-07-17 correctness sweep.)
  const oiOk = oiReliable(company);
  return {
    roicThroughCycle: fin || !oiOk ? null : tc(throughCycle(company, (L) => roicOfRecord(L, company))),
    roeThroughCycle: tc(throughCycle(company, returnOnEquity)),
    // Return on tangible equity is the bank/insurer return read; for a non-financial it is an artifact
    // of a near-zero tangible book (Apple's 100%+), so it's carried only where it means something.
    rotce: vm.isBank && vm.rotce != null ? rate(vm.rotce) : null,
    operatingMarginThroughCycle: oiOk ? tc(throughCycle(company, operatingMargin)) : null,
    ownerEarningsMarginThroughCycle: tc(throughCycle(company, (l) => ownerEarningsMargin(l, company))),
    grossMarginLatest: rate(grossMargin(L)),
    ffoPerShare: fk === "reit" && vm.ffops != null ? rate(vm.ffops) : null,
  };
}

// The reverse-DCF inputs, by lens. Spread from valuationModel so a compare column reproduces the
// company-page valuation. Each lens's fields are emitted ONLY for its own kind of business:
// valuationModel computes bank and REIT figures unconditionally (finKind even defaults to
// "bank"), and spreading them for a software company published flat falsehoods on a public
// endpoint — Adobe with a 330% "return on tangible equity" and an FFO per share. The `adrWarn`
// flag marks the one remaining un-convertible case (no ADS ratio or FX), where the renderer
// must still ask for the home-market ordinary-share price.
function priceBlock(company, vm, currency, sym, adrWarn) {
  const isBank = vm.mode === "bank";
  const isReit = vm.mode === "reit";
  // Dividends paid, from the SAME line basis as netIncome and every flow here — never a
  // fallback across bases (a TTM profit beside an FY dividend is the mixed-vintage split
  // the design forbids). The TTM stitch carries the line since 2026-07; a pre-refresh TTM
  // record reads null (a dash) until refetched, which is the honest state. A filed zero
  // stays zero — a non-payer's zero is a fact, an absent tag is not.
  const priceL = company.ttm?.lines || company.lines || {};
  const dL = priceL.dividendsPaid ?? null;
  // The vintage of THIS block: the price figures (rev/oe/ni/div) come from the trailing-twelve-
  // month lines when a ttm block exists, and only from the annual otherwise — so any surface
  // must label them for what they are. /owner stamped every row "FY · 10-K" while showing TTM
  // figures ($35B off on Apple's revenue vs the annual it claimed). (2026-07-17 correctness sweep.)
  const vintage = company.ttm?.lines
    ? { ttm: true, asOf: company.ttm.asOf ?? null }
    : { ttm: false, fy: company.fy ?? null, form: company.form || null };
  return {
    mode: vm.mode, currency, sym, adrBasis: adrWarn,
    shares: money(vm.shares), netDebt: money(vm.netDebt),
    div: dL != null ? money(Math.abs(dL)) : null,
    vintage,
    // owner-earnings lens
    oe: money(vm.oe), oeNormalized: money(vm.oeNormalized), oeMaint: money(vm.oeMaint),
    // Every base above is after stock comp; `sbc` is the amount the compare view's switch adds
    // back (zero where the record carries none to add), and gDelivGross the delivered rate on that
    // same footing, so the switch moves the base and the record beside it together.
    oe3: money(vm.oe3), oe3Maint: money(vm.oe3Maint), sbc: money(vm.sbc),
    offerMaint: vm.offerMaint, defaultMaint: vm.defaultMaint, defaultNorm: vm.defaultNorm,
    eps3: rate(vm.eps3), bvps: rate(vm.bvps), gDeliv: rate(vm.gDeliv), gDelivGross: rate(vm.gDelivGross),
    rev: money(vm.rev), gRev: rate(vm.gRev), ni: money(vm.ni),
    // bank / insurer lens — only where the business IS one
    ...(isBank ? {
      tbvps: rate(vm.tbvps), bvpsBank: rate(vm.bvpsBank), epsBank: rate(vm.epsBank),
      rotce: rate(vm.rotce), tbvGrowth: rate(vm.tbvGrowth), finKind: vm.finKind,
    } : {}),
    // REIT lens — only for a REIT
    ...(isReit ? { ffops: rate(vm.ffops), dpsReit: rate(vm.dpsReit), ffoGrowth: rate(vm.ffoGrowth) } : {}),
    // negative-owner-earnings lens
    oeMarginNow: rate(vm.oeMarginNow), profitableNeg: vm.profitableNeg,
  };
}

// Build one company's compare card. `poolArg` is the source pool when the caller knows it (the card
// endpoint loaded a specific file); otherwise it is inferred from the record.
export function buildCompareCard(rawCompany, _lang = null, poolArg = null) {
  // ADR basis conversion, the same one the company page runs (lib/adrBasis.mjs): a column with a
  // known ADS ratio and FX rate is stated in USD per ADS — the quote a US reader actually holds —
  // so the compare price row and /c/<ticker> can never give contradictory instructions.
  const ab = adrBasis(rawCompany, adrRatios, rates);
  const company = ab.co;
  const cls = classify(company);
  const vm = valuationModel(company);
  // The pool drives the card's home-page link (US/ADR → /c/, JP → /jp/, Europe → /eu/) and its
  // compare key. It was mislabeled "US" for every European filer, so an EU card linked to a
  // nonexistent /c/<ticker>; now Europe is recognized (a filer that is not ADR/JP and carries a home
  // exchange, poolOf) and, when the endpoint knows the source file, taken from poolArg.
  const pool = poolArg || poolOf(rawCompany);
  const currency = company.currency || "USD";
  const sym = currencySymbol(currency);
  // The record's true depth: the span of years that carry any core figure. Revenue alone would
  // understate the Japanese pool, where EDINET's five-year summary tags net income and cash flow back
  // further than revenue — so a column's "5-yr record" chip reflects the cash record, not the shorter
  // revenue one. The chip exists precisely so a reader sees a 5-year JP record beside a 10-year US one.
  const H = (company.history || []).filter((h) => h?.lines && (h.lines.netIncome != null || h.lines.revenue != null || h.lines.cashFromOps != null));
  const spanYears = H.length ? H[H.length - 1].fy - H[0].fy + 1 : null;
  const spanLabel = H.length ? `${H[0].fy}–${H[H.length - 1].fy}` : null;

  return {
    ticker: String(company.ticker || "").toUpperCase(),
    // The compare identity: the bare ticker for all but the dozen cross-pool homonyms, where the
    // later pool is suffixed (Airbus is AIR.EU, AAR stays AIR). The client keys columns, chips and
    // the ?c= deep-link by this, and fetches /compare/<key>.json; the bare ticker above is only ever
    // for display. See lib/compareKey.mjs.
    key: compareKeyOf(rawCompany, pool),
    name: company.name || company.ticker,
    pool, currency, sym, fy: company.fy ?? null, form: company.form || null,
    archetype: {
      key: cls.sector.key, label: cls.sector.label, adj: cls.sector.adj,
      industry: cls.industry.label, financialKind: financialKind(company) || null,
      overlays: cls.overlays.map((o) => o.key),
    },
    recordYears: spanYears, spanLabel,
    // The footing of every owner-earnings figure on this card: after stock comp, or before it where
    // the record carries no stock comp line for its latest fiscal year (gap says which year).
    oeBasis: { after: vm.sbcAfter, gap: vm.sbcGap },
    // The price-entry basis, stated: converted columns carry the terms so the page can print them.
    basis: {
      adr: ab.isADR, auto: ab.auto, homeCcy: ab.homeCcy,
      ratio: ab.ratio, kind: ab.basis, fxUsd: ab.fxUsd != null ? rate(ab.fxUsd) : null, fxAsOf: ab.fxAsOf,
    },
    quality: quality(company, vm),
    compounding: { perShare: perShareCagr(company), ownerEarningsGrowthDelivered: rate(deliveredOeGrowth(company)), revenueGrowthDelivered: rate(vm.gRev) },
    survival: survival(company, vm),
    stewardship: stewardship(company),
    price: priceBlock(company, vm, currency, sym, ab.isADR && !ab.auto),
  };
}
