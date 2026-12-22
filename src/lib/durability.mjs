// Durability & moat report card, turns ~10 years of filings into the judgments
// Graham (stability) and Buffett (a moat that doesn't fade, capital reinvested at
// high returns) actually rendered. Every line is computed from the record; no
// opinion is added. The centerpiece is incremental ROIC, the return earned on
// the capital the business plowed back, which separates a compounding moat from
// one that's merely being milked.

import { debtTrusted, ownerEarningsAbs, ownerEarningsBasis, normalizedTrend, fmtMoney } from "./fundamentals.mjs";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const firstN = (arr, n) => arr.filter((x) => x != null).slice(0, n);
const lastN = (arr, n) => arr.filter((x) => x != null).slice(-n);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const avgFirst = (arr, n) => { const s = firstN(arr, n); return s.length ? mean(s) : null; };
const avgLast = (arr, n) => { const s = lastN(arr, n); return s.length ? mean(s) : null; };
const cagr = (a, b, yrs) => (a > 0 && b > 0 && yrs > 0 ? Math.pow(b / a, 1 / yrs) - 1 : null);
const pct = (v, dp = 0) => (v == null ? "—" : `${v < 0 ? "−" : ""}${(Math.abs(v) * 100).toFixed(dp)}%`);
const fmtCount = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${Math.round(v / 1e6)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : `${Math.round(v)}`);

function nopat(L) {
  if (!L || L.operatingIncome == null) return null;
  let t = 0.21;
  if (L.incomeTaxExpense != null && L.netIncome != null && L.netIncome + L.incomeTaxExpense > 0)
    t = clamp(L.incomeTaxExpense / (L.netIncome + L.incomeTaxExpense), 0, 0.5);
  return L.operatingIncome * (1 - t);
}
function invested(L) {
  if (!L || L.totalDebt == null || L.stockholdersEquity == null) return null;
  const iv = L.totalDebt + L.stockholdersEquity - (L.cashAndEquivalents || 0);
  return iv > 0 ? iv : null;
}

// A sentence that only lists pricing among the things that move a figure, or says what a price
// change can or may do, attributes no result to the company's own pricing: "Factors such as
// seasonality ... timing of price increases ... can create differences between unit case volume
// and concentrate sales volume growth rates" tripped both the price-up and the volume-held
// patterns, and Coca-Cola's scorecard carried it as pricing power "in its strongest form"
// (2026-12-18). Measured on that day's language.json: it matches 32 of the 938 stored pricing
// quotes, each read by hand, every one a list of factors or a risk-factor hypothetical. Shared
// with the filings read (scripts/fetchFilings.mjs), which keeps such sentences out at
// extraction; pricingReconciliation applies it too, for records extracted before that.
export const PRICE_EXPLAIN = /\b(factors (such as|including|that)|(can|may) (create|cause|affect|impact|result in|lead to))\b/i;

// Wire the filing's own words about pricing into the margin number. Pricing power is the single
// judgment Buffett calls most important in evaluating a business, and the margin trajectory alone
// only shows the result, never the cause. The company's language — does it set its price or take
// it, did a price increase hold its volume, were rising costs passed through — either corroborates
// the number, explains it, or stands in honest tension with it. The number stays the spine; the
// words make it smarter. Present, never pronounce: we reconcile the two, we never crown a moat.
// Pure: the caller (the .astro component, which can import the language JSON under Vite) passes the
// buffettRead.pricing object in, so this lib still runs under plain node. Returns a short clause and
// its tone, or null when the filing offers no pricing signal and the number must stand alone.
export function pricingReconciliation(marginDelta, pricing) {
  if (!pricing || marginDelta == null) return null;
  const { pressure, costInflation, passedThrough } = pricing;
  const explained = !!pricing.power && PRICE_EXPLAIN.test(pricing.power);
  const power = explained ? null : pricing.power;
  const powerStrong = explained ? false : pricing.powerStrong;
  const dir = marginDelta > 0.02 ? "up" : marginDelta < -0.02 ? "down" : "flat";
  const contested = !!(power && pressure);

  // The strongest form Buffett names: a price increase that did not cost volume.
  if (powerStrong) {
    return dir === "up"
      ? { tone: "good", text: "The filing says price increases held their volume, and the margin widened." }
      : { tone: "info", text: "The filing says price increases held their volume; the margin has not widened." };
  }
  // The filing ties gains to its own pricing.
  if (power) {
    if (contested)
      return dir === "down"
        ? { tone: "warn", text: "The filing attributes gains to higher prices and also names price competition; the margin slipped." }
        : { tone: "ok", text: "The filing attributes gains to its own pricing and also names price competition." };
    return dir === "up"
      ? { tone: "good", text: "The filing attributes gains to its own pricing, and the margin widened." }
      : { tone: "info", text: "The filing attributes gains to higher prices; the margin has not widened." };
  }
  // No claim of power, but the filing names price competition or cuts.
  if (pressure) {
    if (dir === "down") return { tone: "warn", text: "The filing names price competition and no pricing actions of its own; the margin slipped." };
    if (dir === "up") return { tone: "info", text: "The filing names price competition; the margin widened all the same." };
    return { tone: "warn", text: "The filing names price competition; the margin has held." };
  }
  // No pricing-power signal either way: fall back to cost pass-through, the margin-durability
  // complement, when the filing discussed input-cost inflation.
  if (costInflation && passedThrough === true && dir !== "down")
    return { tone: "good", text: "The filing says input costs rose and were recovered in price; the margin held." };
  if (costInflation && passedThrough === false && dir === "down")
    return { tone: "warn", text: "The filing says input costs rose and could not be fully passed on; the margin compressed." };
  return null;
}

// The catalog's 90th percentiles for an owner's vocabulary (per-share value, return on capital,
// intrinsic value, free cash flow, the long term) and a promoter's (world-class, best-in-class,
// paradigm, synergies, disruptive), counted per 1,000 MD&A words. Above its own line, a register is
// as pronounced as the loudest tenth of the catalog. Relative to the catalog, the way the Candor
// Read scales its bars — never an absolute the reader must calibrate.
const OWNER_HI = 2.9, PROMO_HI = 0.8;

// Wire the language register into the durability read. Buffett and Munger read a filing for how
// management talks as much as for what it reports, and the tell sharpens against the record: a
// promoter's vocabulary sitting over a fading return is a different story than an owner's. We read
// the register only where one voice clearly dominates — heavy owner-talk and light promoter-talk, or
// the reverse — and withhold on the mixed or unremarkable middle, then set it against whether the
// business is actually compounding. The counted densities are the company's own word choices, not our
// opinion; we reconcile them with the record and hand the weight to the reader. Present, never
// pronounce. Pure: the caller passes the candor object in. Returns a value tag, tone and clause, or null.
export function registerReconciliation(trajectory, candor, recordClause = null) {
  if (!candor || !trajectory) return null;
  const ownerHi = candor.owner != null && candor.owner >= OWNER_HI;
  const promoHi = candor.promo != null && candor.promo >= PROMO_HI;
  // Only the clear cases: one register plainly dominates. High in both, or in neither, is mixed or
  // unremarkable — we withhold rather than force a character onto the filing.
  let register;
  if (promoHi && !ownerHi) register = "promoter";
  else if (ownerHi && !promoHi) register = "owner";
  else return null;

  // The counted density and the record's direction, stated side by side. Nothing is concluded from the pair.
  // recordClause is the measured fact behind the trajectory (moatReport passes it); the fallback names the trajectory alone.
  const record = recordClause || (trajectory === "compounding" ? "results rose over the record" : trajectory === "fading" ? "results fell over the record" : "results were roughly flat over the record");
  if (register === "promoter") {
    const text = `Promotional terms (world-class, best-in-class, disruptive) appear ${candor.promo.toFixed(1)} times per 1,000 words of MD&A, in the top tenth of the catalog; ${record}.`;
    return { value: "Promotional", tone: trajectory === "fading" ? "warn" : "info", text };
  }
  const text = `Owner’s terms (per-share value, return on capital, the long term) appear ${candor.owner.toFixed(1)} times per 1,000 words of MD&A, in the top tenth of the catalog; ${record}.`;
  return { value: "Owner’s terms", tone: trajectory === "compounding" ? "good" : "ok", text };
}

export function moatReport(company, opts = {}) {
  const H = (company.history || []).filter((h) => h?.lines?.revenue != null);
  if (H.length < 4) return null;
  const pricing = opts.pricing || null;
  const L = H.map((h) => h.lines);
  const years = H.map((h) => h.fy);
  const span = years[years.length - 1] - years[0];
  // Skip the invested-capital facts when the debt is under-captured (Ford), or invested
  // capital and the return on it would read off a fraction of the real borrowings.
  const debtOk = debtTrusted(company);
  const facts = [];
  const add = (label, value, tone, note) => facts.push({ label, value, tone, note });
  const $ = (v) => fmtMoney(v, company?.currency || "USD");
  // The record's trajectory, captured for the closing register read: the margin trend and the
  // owner-earnings growth rate, set below as they are computed.
  let marginDelta = null;

  // 1, Stability: did it ever lose money?
  const ni = L.map((x) => x.netIncome).filter((x) => x != null);
  const profitable = ni.filter((x) => x > 0).length;
  add("Profitable years", `${profitable} of ${ni.length}`,
    profitable === ni.length ? "good" : profitable >= ni.length - 1 ? "ok" : "warn",
    profitable === ni.length ? "" : `Net loss in ${H.filter((h) => h.lines.netIncome != null && !(h.lines.netIncome > 0)).map((h) => h.fy).join(", ")}.`);

  // 2, Moat: does the return on capital persist?
  const roics = L.map((x) => { const iv = invested(x), np = nopat(x); return iv && np != null ? np / iv : null; }).filter((r) => r != null);
  if (debtOk && roics.length >= 3) {
    const above = roics.filter((r) => r >= 0.15).length;
    add("Return on capital ≥ 15%", `${above} of ${roics.length} yrs`,
      above >= roics.length - 1 ? "good" : above >= roics.length * 0.5 ? "ok" : "warn",
      "");
  }

  // 3, Pricing power: where did the operating margin go? Read through the cycle — the average of the
  // early years against the average of the recent years, anchored on the through-cycle median — not this
  // year's figure against one a decade ago, which a single trough, peak or one-off charge at either
  // endpoint can make lie. A cyclical trough the latest year has already climbed back out of is named as
  // such, not mistaken for structural decline (the distinction that separates a moat from a melting one).
  const om = L.map((x) => (x.operatingIncome != null && x.revenue ? x.operatingIncome / x.revenue : null));
  const mt = normalizedTrend(om, { band: 0.02 });
  if (mt) {
    marginDelta = mt.cyclical ? 0 : mt.delta; // a cyclical trough is not pricing-power loss; don't fade on it
    const dir = mt.direction === "up" ? "good" : mt.direction === "down" ? "warn" : "ok";
    const value = mt.direction == null
      ? `${pct(mt.level)} (median, ${mt.n} yrs)`
      : `${pct(mt.early)} → ${pct(mt.recent)} (${mt.window}-yr avg ends)`;
    add("Operating margin", value, dir,
      mt.direction == null
        ? `${mt.n} years on record, too few to read a trend.`
        : mt.cyclical
          ? `The latest year (${pct(mt.latest)}) is back near the early level, so the lower recent average is read as a cyclical trough rather than a decline. Median ${pct(mt.level)} over ${mt.n} years.`
          : `Median ${pct(mt.level)} over ${mt.n} years; latest year ${pct(mt.latest)}.`);
    // Bring the filing's own pricing words to the margin number, so the moat's defining
    // question reads the record and the company's language together, not in two sections.
    const recon = pricingReconciliation(marginDelta, pricing);
    if (recon) { const f = facts[facts.length - 1]; f.lang = recon.text; f.langTone = recon.tone; }
  }

  // 4, The centerpiece: incremental ROIC (what reinvested capital earned).
  const npE = avgFirst(L.map(nopat), 3), npL = avgLast(L.map(nopat), 3);
  const ivE = avgFirst(L.map(invested), 3), ivL = avgLast(L.map(invested), 3);
  if (debtOk && npE != null && npL != null && ivE != null && ivL != null) {
    const dNop = npL - npE, dInv = ivL - ivE;
    const basis = `After-tax operating profit ${dNop >= 0 ? "rose" : "fell"} ${$(Math.abs(dNop))} on ${$(dInv)} more invested capital (three-year averages at each end of the record).`;
    // The denominator must be both positive and meaningfully large (the base grew by more
    // than ~30%); a small or near-zero change in invested capital turns dNop/dInv into a
    // triple-digit artifact, not a moat reading. And cap the magnitude: a "200% incremental
    // ROIC" is noise dressed as a verdict, so decline it rather than print "still compounding".
    if (ivE > 0 && dInv > ivE * 0.3) {
      const inc = dNop / dInv;
      if (!Number.isFinite(inc) || Math.abs(inc) > 0.6) {
        add("Reinvestment, incremental ROIC", "—", "info",
          `${basis} The ratio falls outside the ±60% range read as reliable, so it is withheld.`);
      } else {
        add("Reinvestment, incremental ROIC", pct(inc),
          inc >= 0.15 ? "good" : inc >= 0.08 ? "ok" : "warn",
          basis);
      }
    } else {
      add("Reinvestment, incremental ROIC", dInv > 0 ? "little added" : "capital shrank", "info",
        `Invested capital went from ${$(ivE)} to ${$(ivL)} (three-year averages at each end of the record), less than the 30% growth needed to compute an incremental return.`);
    }
  }

  // 5, How fast did owner earnings compound? Buffett's figure (operating cash less the
  // maintenance capex and stock comp), not free cash flow, so a builder's growth spending isn't read as shrinkage.
  const oe = L.map((x) => ownerEarningsAbs(x, company));
  // Annualize over the span the owner-earnings data actually covers, not the full revenue record:
  // when early years lack a cash-flow statement in the data (a filer captured only from a later
  // year, e.g. Nvidia's owner earnings begin FY2022), the first non-null owner-earnings year is
  // later than the first revenue year, and dividing the growth by the longer revenue span understates
  // the compounding. Use the first and last years that actually carry owner earnings.
  const oeYears = years.filter((_, i) => oe[i] != null);
  const oeSpan = oeYears.length >= 2 ? oeYears[oeYears.length - 1] - oeYears[0] : span;
  const oeE = avgFirst(oe, 2), oeL = avgLast(oe, 2);
  // Four years with a figure, so the two-year averages at each end are different years. On two or
  // three the ends overlap and the rate collapses toward zero whatever the business did (a record
  // read after stock comp can carry that few: a year with no stock comp line has no figure).
  const g = oeYears.length >= 4 && oeE != null && oeL != null ? cagr(oeE, oeL, oeSpan) : null;
  if (g != null) add("Owner earnings growth", `${g >= 0 ? "+" : "−"}${pct(Math.abs(g))}/yr`,
    g >= 0.1 ? "good" : g >= 0 ? "ok" : "warn",
    `From ${$(oeE)} to ${$(oeL)} a year${ownerEarningsBasis(company).after ? "" : " before stock comp"} (two-year averages at each end) over ${oeSpan} years.`);

  // 6, Resilience: the worst year.
  let wi = -1, wv = Infinity;
  om.forEach((v, i) => { if (v != null && v < wv) { wv = v; wi = i; } });
  if (wi >= 0) add("Worst year", `${years[wi]} · ${pct(wv, 1)} op. margin`,
    wv > 0 ? "good" : "warn",
    "");

  // 7, Per-share: is the slice growing or shrinking? (guard against unadjusted splits)
  const sh = L.map((x) => x.sharesDiluted);
  const shF = sh.find((x) => x != null), shL = [...sh].reverse().find((x) => x != null);
  if (shF && shL && Math.max(shF, shL) / Math.min(shF, shL) <= 1.8 && span > 0) {
    const sg = Math.pow(shL / shF, 1 / span) - 1;
    add("Share count", `${sg >= 0 ? "+" : "−"}${pct(Math.abs(sg), 1)}/yr`,
      sg < -0.005 ? "good" : sg > 0.01 ? "warn" : "ok",
      `Diluted shares went from ${fmtCount(shF)} to ${fmtCount(shL)} over ${span} years.`);
  }

  // 8, Dividend continuity.
  const divs = L.map((x) => (x.dividendsPaid != null ? Math.abs(x.dividendsPaid) : null));
  const paidYrs = divs.filter((d) => d != null && d > 0).length;
  if (paidYrs > 0) {
    const dF = divs.find((d) => d), dL = [...divs].reverse().find((d) => d);
    const grew = dF && dL && dL > dF * 1.05;
    add("Dividend record", grew ? "rising" : "paid", grew ? "good" : "ok",
      `Paid in ${paidYrs} of ${divs.length} years on record${dF && dL && paidYrs > 1 ? `; total dividends were ${$(dF)} in the first year paid and ${$(dL)} in the latest` : ""}.`);
  }

  // 9, The register, set against the record: how management talks, reconciled with whether the
  // business is actually compounding. The trajectory is read from owner-earnings growth where the
  // record carries it, else the margin trend — and withheld where neither is legible, since the
  // whole point is to reconcile the words with a record we could actually read.
  const trajectory = (g != null || marginDelta != null)
    ? ((g != null ? g >= 0.04 : marginDelta > 0.02) ? "compounding"
        : (g != null ? g < 0 : marginDelta < -0.02) ? "fading" : "holding")
    : null;
  const recordClause = g != null
    ? `owner earnings ${g >= 0 ? "grew" : "shrank"} ${pct(Math.abs(g))} a year over the record`
    : marginDelta != null ? `the operating margin ${marginDelta > 0.02 ? "widened" : marginDelta < -0.02 ? "narrowed" : "held"} over the record` : null;
  const reg = registerReconciliation(trajectory, opts.candor, recordClause);
  if (reg) add("How management talks about it", reg.value, reg.tone, reg.text);

  return { years, facts };
}
