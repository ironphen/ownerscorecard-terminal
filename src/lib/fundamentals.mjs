// Shared, framework-agnostic compute for the fundamentals tools.
// Imported by both Astro pages (server) and React islands (client), so keep it
// pure ESM with no Node or browser built-ins.
import { financialKind } from "./archetype.mjs";
import { capitalHistory } from "./capital.mjs";
// Circular by construction (software.mjs formats money with fmtMoney below), which ESM resolves
// because every use sits inside a function body rather than at module load.
import { softwareSection } from "./software.mjs";
import { oilGasSection } from "./oilgas.mjs";
import { impliedLeaseRate, leaseLadders, leaseRateOf, leaseScaleOk } from "./leases.mjs";

// The headline top line. For most companies this is reported revenue, but banks and
// insurers tag "Revenues" erratically (often a sliver, or not at all: Regions reports
// $104M against $5B of net interest income, MetLife $2B against $50B of premiums), so we
// reconstruct the real total from its components, a bank's net interest income plus fee
// income, an insurer's premiums plus net investment income. We only ever correct upward,
// when the reported tag clearly under-captures, so a cleanly-tagged filer is left alone.
export function topLineRevenue(lines, company) {
  const L = lines || {};
  const rev = L.revenue ?? null;
  const fk = financialKind(company);
  if (fk === "bank") {
    const recon = (L.netInterestIncome || 0) + (L.noninterestIncome || 0);
    return recon > (rev || 0) ? recon : rev;
  }
  if (fk === "insurer" || fk === "managedCare") {
    const recon = (L.premiumsEarned || 0) + (L.investmentIncome || 0);
    return recon > (rev || 0) ? recon : rev;
  }
  return rev;
}

// The minimum a company must clear to earn a page. Coverage is worth pushing toward the whole
// investable universe, but only with clean data: a page with a blank headline, or a husk with a
// top line and nothing to read it against, damages trust more than a missing name costs. So the
// pipeline withholds a company that can't clear this floor, rather than ship a broken page. A
// usable headline (a positive top line after the bank/insurer reconstruction) plus at least one
// earnings figure is the bar. Used by the fetch to exclude and by the audit to flag.
export function passesQualityFloor(company) {
  const L = company.ttm?.lines || company.lines || {};
  const rev = topLineRevenue(L, company);
  if (!(rev != null && rev > 0)) return false;
  if (L.netIncome == null && L.cashFromOps == null) return false;
  return true;
}

// Decide what insider-ownership figure to surface from the proxy `comp` block, using the group's
// beneficially-owned share count as an independent check on its stated percent. Below ~80% the percent
// is in the plausible economic range and shown as-is. Above ~80% it is trusted ONLY when the group's
// shares really are most of the shares outstanding — a genuine thin-float owner-operator (Ubiquiti's
// founder owns ~93% of a tiny float); when the percent is a super-voting-CLASS column the group's
// shares are a small slice of the total (Regeneron: ~97% of Class A, ~1.5% economically) and the check
// exposes it, so it's suppressed rather than shown as a wrong incentives figure. The "<1%" placeholder
// is always low and kept. Returns a number, "<1%", or null. `totalShares` is the diluted shares
// outstanding; when it's unavailable a high percent can't be corroborated and is suppressed.
export function resolveInsiderOwnership(comp, totalShares) {
  const pct = comp?.insiderOwnership;
  if (pct == null) return null;
  if (typeof pct !== "number") return pct;        // "<1%" placeholder
  const sh = comp.insiderShares;
  const econ = sh != null && totalShares > 0 ? sh / totalShares : null;
  // When the group's beneficially-owned shares are a reliable fraction of the shares outstanding, that
  // economic stake is the check on the proxy's stated percent. A percent sitting well ABOVE it (more
  // than 25 points — a tolerance that absorbs share-count basis/date noise) is a super-voting-CLASS or
  // voting-power column, not economic ownership, in any band: Regeneron's 97% against a ~1.6% stake,
  // but also a sub-80 reading like 74% against a 31% stake. Suppress those; show the rest, since a
  // percent at or below the economic stake doesn't overstate it (Ubiquiti's 93% against a ~93% stake).
  if (econ != null && econ >= 0 && econ <= 1.1) return econ * 100 < pct - 25 ? null : pct;
  // No reliable share count to corroborate (missing, or more shares than outstanding): a high (>80%)
  // reading is too likely a voting-class column to trust, so suppress it; a sub-80 reading is in the
  // plausible economic range and shown as before.
  return pct > 80 ? null : pct;
}

// Compact money formatting, currency-aware so the same compute serves the US pool (USD)
// and the Japanese pool (JPY, which reaches trillions): 123e9 -> "$123.0B", 50.7e12 ->
// "¥50.7T". The symbol is chosen by currency code; everything else is identical.
// ADRs report in their home currency, so the symbol map covers the major ones; anything unmapped
// falls back to its ISO code (e.g. "SEK 5B") rather than a wrong "$", so a currency is never mislabeled.
const CCY_SYMBOL = {
  USD: "$", JPY: "¥", EUR: "€", GBP: "£", CHF: "CHF ", TWD: "NT$", HKD: "HK$", KRW: "₩",
  CNY: "CN¥", BRL: "R$", INR: "₹", CAD: "C$", AUD: "A$", SGD: "S$", ILS: "₪", MXN: "MX$",
  ZAR: "R ", SEK: "SEK ", DKK: "DKK ", NOK: "NOK ", PLN: "zł ", IDR: "Rp ",
};
export function currencySymbol(ccy) { return CCY_SYMBOL[ccy] || (ccy ? ccy + " " : "$"); }
export function fmtMoney(v, ccy = "USD") {
  if (v == null) return "—";
  const sym = currencySymbol(ccy);
  const neg = v < 0;
  const a = Math.abs(v);
  let s;
  if (a >= 1e12) s = `${sym}${(a / 1e12).toFixed(2)}T`;
  else if (a >= 1e9) s = `${sym}${(a / 1e9).toFixed(1)}B`;
  else if (a >= 1e6) s = `${sym}${Math.round(a / 1e6)}M`;
  else if (a >= 1e3) s = `${sym}${Math.round(a / 1e3)}K`;
  else s = `${sym}${Math.round(a)}`;
  return neg ? `(${s})` : s;
}
// Back-compat: the US pages call fmtUSD directly. New, currency-bearing code uses fmtMoney.
export function fmtUSD(v) { return fmtMoney(v, "USD"); }

// Interest coverage = operating income (EBIT) / interest expense.
// Returns null when it can't be computed honestly (missing EBIT, or no
// meaningful interest burden, which is a *good* sign, handled by the verdict).
export function coverage(company) {
  const L = company?.lines || {};
  const oi = L.operatingIncome;
  const interest = L.interestExpense;
  if (oi == null) return null;
  if (!oiReliable(company)) return { ratio: null, oi, interest, notMeaningful: true };
  if (interest == null || interest <= 0) {
    // A missing (or negative) interest tag beside material balance-sheet debt is a data gap, not a
    // virtue: the burden is unknown, never "none" — a good-tone "isn't leaning on lenders" would sit
    // directly above a net-debt check showing real borrowing. Material: net debt at least half a
    // year's operating profit (or any net debt when there's no operating profit to measure against).
    const netDebt = (L.totalDebt || 0) - ((L.cashAndEquivalents || 0) + (L.shortTermInvestments || 0));
    if (L.totalDebt > 0 && netDebt > 0 && (oi <= 0 || netDebt >= 0.5 * oi))
      return { ratio: null, oi, interest, untagged: true };
    return { ratio: null, oi, interest, noBurden: true };
  }
  return { ratio: oi / interest, oi, interest, noBurden: false };
}

// Verdict bands. Graham wanted a real margin of safety in coverage, several
// years of earnings covering interest many times over, not scraping by once. A
// common distillation of his bond-selection tests is ~5x for an industrial;
// treat it as a reference line, not a law, and read the original.
export const GRAHAM_REFERENCE = 5;

export function coverageVerdict(result) {
  if (!result) return { tone: "none", label: "Not enough data", note: "Operating income wasn't found in the filing data." };
  if (result.notMeaningful)
    return { tone: "none", label: "Not the right lens here", note: "The business earns mainly through equity-method affiliates, so coverage on its operating line is not shown." };
  if (result.untagged)
    return { tone: "none", label: "Interest expense not tagged in the data", note: "No usable interest-expense line is tagged in the filing data, though the balance sheet carries net debt: the interest burden is unknown, not absent. The net-debt line below carries the debt." };
  if (result.noBurden)
    return {
      tone: "good",
      label: "No meaningful interest burden",
      note: "",
    };
  const r = result.ratio;
  if (r < 1)
    return {
      tone: "bad",
      label: "Does not cover its interest",
      note: "",
    };
  if (r < 2)
    return {
      tone: "warn",
      label: "Thin",
      note: "",
    };
  if (r < GRAHAM_REFERENCE)
    return {
      tone: "ok",
      label: "Adequate",
      note: "",
    };
  return {
    tone: "good",
    label: "Comfortable",
    note: "",
  };
}

// Theme-aware tones: each resolves to a CSS variable so the same value reads correctly
// in both light and dark (defined in BaseLayout). Applied as inline color styles.
export const TONE_COLOR = {
  good: "var(--good)",
  ok: "var(--muted)",
  warn: "var(--warn)",
  bad: "var(--bad)",
  info: "var(--info)",
  none: "var(--faint)",
};

const fmtX = (v, dp = 1) => (v == null ? "—" : `${v.toFixed(dp)}×`);

// --- additional checks, all from data the pipeline already pulls ---

// Earnings quality: does reported profit show up as cash?
export function earningsQuality(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const ni = c?.lines?.netIncome;
  const cfo = c?.lines?.cashFromOps;
  if (ni == null || cfo == null) return null;
  if (ni <= 0) {
    return {
      value: $(cfo),
      formula: `Net income ${$(ni)} · cash from operations ${$(cfo)}`,
      tone: cfo > 0 ? "warn" : "bad",
      label: cfo > 0 ? "Loss, but cash-generative" : "Loss, and burning cash",
      note: "A net loss, so no conversion ratio is computed; the figure shown is operating cash.",
    };
  }
  const ratio = cfo / ni;
  const tone = ratio >= 1 ? "good" : ratio >= 0.6 ? "ok" : "warn";
  const label = ratio >= 1 ? "Cash-backed" : ratio >= 0.6 ? "Mostly cash-backed" : "Thinly cash-backed";
  return {
    value: fmtX(ratio, 2),
    formula: `Cash from ops ${$(cfo)} ÷ net income ${$(ni)}`,
    tone,
    label,
    note: "",
  };
}

// The catalog's 90th percentile for "look past GAAP" language — adjusted, non-GAAP, pro-forma,
// one-time, excluding-certain-items — counted per 1,000 MD&A words. Above it, the filing leans on
// adjusted numbers as heavily as the noisiest tenth of the catalog. Relative to the catalog's own
// distribution, the way the Candor Read scales its bars, never an absolute the reader must calibrate.
const ADJUSTED_HEAVY = 4.8;

// Wire the filing's language about the numbers into the cash-backing judgment. The cash-conversion
// ratio asks whether reported profit is real; the words say how management talks about that profit —
// whether it had to admit the numbers themselves are unreliable (a material weakness or a
// restatement, the gravest tells Graham's honesty test stops on), and how hard it steers you off
// GAAP. Read together: a thin cash-backing under heavy non-GAAP steering is a compounding worry; the
// same steering over cash-backed GAAP profit is a tension the cash itself resolves. The ratio stays
// the spine; the words make it smarter. Present, never pronounce. Pure: the caller passes the
// language signals in (qualityTone from earningsQuality, the rest from the language JSON), so this
// lib still runs under plain node. For a financial — read on a balance sheet, not a cash-conversion
// ratio — the caller passes qualityTone "none" and no adjusted density, so only the integrity branch
// speaks: Graham's honesty test, which comes before any ratio. Returns a clause and its tone, or null.
export function earningsQualityReconciliation(qualityTone, lang, forensic = null) {
  if (!lang) return null;
  // The gravest admissions first: they undermine the numbers themselves, whatever the ratio says.
  if (lang.materialWeakness)
    return { tone: "bad", text: "The filing discloses a material weakness in its financial controls." };
  if (lang.restatement)
    return { tone: "warn", text: "The filing discloses a restatement of previously reported figures." };
  const clauses = [], tones = [];
  // The forensic screen (Munger's no-flim-flam, read through the cycle, never a verdict): when reported
  // earnings have run materially ahead of the operating cash they generated over the record — or a
  // manipulation screen of eight balance-sheet ratios trips where cash is not backing the profit — the
  // gap is named as a place to look, with the benign reading (an inventory- or content-heavy grower ties
  // up cash in real assets as it expands) set beside the concerning one (earnings leaning on estimates).
  if (forensic) {
    const aheadOfCash = forensic.accrualTC != null && forensic.accrualTC > 0.05;
    const corroborated = forensic.mElevated && forensic.accrualTC != null && forensic.accrualTC > 0.02;
    if (aheadOfCash || corroborated) {
      const screen = forensic.mElevated ? ", and a manipulation screen of eight balance-sheet ratios (the Beneish M-score) is above its threshold" : "";
      clauses.push(`Over the record, reported earnings have run ahead of the operating cash the business generated${aheadOfCash ? `, by about ${(forensic.accrualTC * 100).toFixed(0)}% of assets a year at the median` : ""}${screen}.`);
      tones.push(corroborated ? "warn" : "info");
    }
  }
  // Then the non-GAAP steering, read against whether cash actually backs the GAAP profit.
  const heavyAdjusted = lang.adjusted != null && lang.adjusted >= ADJUSTED_HEAVY;
  if (heavyAdjusted) {
    if (qualityTone === "warn" || qualityTone === "bad") {
      clauses.push(`The filing uses adjusted, non-GAAP terms ${lang.adjusted.toFixed(1)} times per 1,000 words of MD&A, in the top tenth of the catalog, and operating cash is not backing the GAAP profit.`);
      tones.push("warn");
    } else if (qualityTone === "good") {
      clauses.push(`The filing uses adjusted, non-GAAP terms ${lang.adjusted.toFixed(1)} times per 1,000 words of MD&A, in the top tenth of the catalog; the GAAP profit is cash-backed.`);
      tones.push("ok");
    }
  }
  if (!clauses.length) return null;
  const order = { bad: 3, warn: 2, ok: 1, info: 0 };
  return { tone: tones.sort((a, b) => order[b] - order[a])[0], text: clauses.join(" ") };
}

// The forensic screen behind the reconciliation above — read THROUGH THE CYCLE, so a single growth year's
// working-capital swing can't drive it. Two deterministic, primary-source signals, no runtime model:
//  • Accruals: the median gap between reported net income and operating cash, scaled by assets (Sloan's
//    earnings-quality measure in its cash-flow form). Most businesses run negative — cash exceeds reported
//    profit — so a persistently POSITIVE gap (profit ahead of cash) is the rare tell.
//  • The Beneish M-score: eight year-over-year ratios (receivables vs sales, margin, asset quality, sales
//    growth, depreciation, overhead, leverage, accruals) that statistically separated past earnings
//    manipulators from honest filers. It also trips on fast growth and heavy acquisitions, so the caller
//    reconciles it against the cash-backing rather than pronouncing on it. Returns null when the record is
//    too short, or (for the M-score) when any input year is missing — precision over recall.
function beneishMScore(t, p) {
  if (!t || !p) return null;
  const r = (n, d) => (n != null && d != null && d !== 0 ? n / d : null);
  const gm = (L) => (L.revenue ? (L.revenue - (L.costOfRevenue ?? 0)) / L.revenue : null);
  const aq = (L) => (L.totalAssets ? 1 - ((L.currentAssets || 0) + (L.netPPE || 0)) / L.totalAssets : null);
  const depr = (L) => r(L.depreciation, (L.depreciation || 0) + (L.netPPE || 0));
  const lev = (L) => r((L.totalDebt || 0) + (L.currentLiabilities || 0), L.totalAssets);
  const gmt = gm(t), gmp = gm(p);
  const v = {
    dsri: r(r(t.receivables, t.revenue), r(p.receivables, p.revenue)),
    gmi: gmt != null && gmp != null && gmt !== 0 ? gmp / gmt : null,
    aqi: r(aq(t), aq(p)),
    sgi: r(t.revenue, p.revenue),
    depi: r(depr(p), depr(t)),
    sgai: r(r(t.sgaExpense, t.revenue), r(p.sgaExpense, p.revenue)),
    lvgi: r(lev(t), lev(p)),
    tata: t.netIncome != null && t.cashFromOps != null && t.totalAssets ? (t.netIncome - t.cashFromOps) / t.totalAssets : null,
  };
  for (const k of Object.keys(v)) if (v[k] == null || !Number.isFinite(v[k])) return null; // need all eight
  return -4.84 + 0.92 * v.dsri + 0.528 * v.gmi + 0.404 * v.aqi + 0.892 * v.sgi + 0.115 * v.depi - 0.172 * v.sgai + 4.679 * v.tata - 0.327 * v.lvgi;
}
export function forensicScreen(company) {
  const H = (company?.history || []).filter((h) => h?.lines?.revenue != null);
  if (H.length < 4) return null;
  const accs = [];
  for (let i = 0; i < H.length; i++) {
    const L = H[i].lines, P = i > 0 ? H[i - 1].lines : null;
    if (L.netIncome == null || L.cashFromOps == null || L.totalAssets == null) continue;
    const avgTA = P && P.totalAssets != null ? (L.totalAssets + P.totalAssets) / 2 : L.totalAssets;
    if (!(avgTA > 0)) continue;
    accs.push((L.netIncome - L.cashFromOps) / avgTA);
  }
  if (accs.length < 3) return null;
  const s = [...accs].sort((a, b) => a - b);
  const accrualTC = s[Math.floor((s.length - 1) / 2)]; // through-cycle median
  const m = beneishMScore(H[H.length - 1].lines, H[H.length - 2]?.lines);
  return { accrualTC, mScore: m, mElevated: m != null && m > -2.22 };
}

// Leverage: how many years of operating profit would repay the debt?
export function leverage(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const debt = c?.lines?.totalDebt;
  const oi = c?.lines?.operatingIncome;
  // Before the null check: a heavy interest bill with little or no debt tagged is the
  // under-capture case, and showing nothing there reads as "no debt" just as wrongly as a low
  // ratio would. Name it instead.
  const withheld = debtWithheld(c, { label: "Debt under-captured — leverage unknown, not low", what: "this figure is withheld", legacy: "The interest bill implies far more debt than the filings tag at the consolidated level (the rest sits under segment dimensions the data source strips), so this figure is withheld." });
  if (withheld) return withheld;
  if (debt == null || oi == null) return null;
  if (!oiReliable(c))
    return { value: "—", formula: "", tone: "none", label: "Read on equity, not operating income", note: "Earnings flow mainly through equity-method affiliates rather than an operating line, so debt is not measured against operating income here." };
  if (debt === 0)
    return { value: "0×", formula: "No interest-bearing debt reported", tone: "good", label: "Debt-free", note: "" };
  if (oi <= 0)
    return { value: "—", formula: `Total debt ${$(debt)} · operating income ${$(oi)}`, tone: "bad", label: "Debt against an operating loss", note: "" };
  const years = debt / oi;
  const tone = years < 2 ? "good" : years < 4 ? "ok" : years < 6 ? "warn" : "bad";
  const label = years < 2 ? "Conservative" : years < 4 ? "Moderate" : years < 6 ? "Heavy" : "High";
  return {
    value: `${years.toFixed(1)}×`,
    formula: `Total debt ${$(debt)} ÷ operating income ${$(oi)}`,
    tone,
    label,
    note: "",
  };
}

// Liquid assets an owner can count against the debt: cash, plus short-term and
// longer-dated marketable securities (not strategic or illiquid stakes).
export function liquidAssets(L) {
  if (!L) return null;
  if (L.cashAndEquivalents == null && L.shortTermInvestments == null && L.longTermMarketable == null) return null;
  return (L.cashAndEquivalents || 0) + (L.shortTermInvestments || 0) + (L.longTermMarketable || 0);
}

// Net debt = gross debt − (cash + short-term investments). The truer leverage
// figure: gross debt ignores the cash already sitting against it. Negative means
// net cash. Longer-dated marketable securities are surfaced in the note, not the
// headline, to keep the definition conventional.
//
// ONE definition for every surface. The headline net-debt figure a reader compares
// across the company page, the compare card, the grouping table and the almanac must be
// identical, so all of them net against cash + short-term investments only — never the
// broader liquidAssets (which folds in long-term marketable and would flip the sign for a
// cash-rich name like Apple: net cash on one surface, net debt on another). liquidAssets
// stays the right measure for the valuation's enterprise-value toggle, which is a distinct,
// separately-labeled adjustment, not the headline. (2026-07-17 correctness sweep.)
export function netDebtOf(L) {
  if (!L) return null;
  if (L.cashAndEquivalents == null && L.totalDebt == null) return null;
  return (L.totalDebt || 0) - ((L.cashAndEquivalents || 0) + (L.shortTermInvestments || 0));
}

export function cashPosition(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const L = c?.lines || {};
  const cash = L.cashAndEquivalents, debt = L.totalDebt;
  if (cash == null && debt == null) return null;
  const withheld = debtWithheld(c, { label: "Debt under-captured — leverage unknown, not low", what: "net cash or net debt is withheld", legacy: "The company pays far more interest than its tagged debt implies (the rest sits under segment dimensions the data source strips), so net cash or net debt is withheld: the gap is unknown, not zero." });
  if (withheld) return withheld;
  const st = L.shortTermInvestments || 0;
  const lt = L.longTermMarketable || 0;
  const liquid = (cash || 0) + st;
  const gross = debt || 0;
  const net = gross - liquid; // >0 net debt, <0 net cash
  const oi = L.operatingIncome;
  const years = oi && oi > 0 && net > 0 ? net / oi : null;
  const netCash = net < 0;

  // Net debt against an operating LOSS is the harshest read, not the mildest: a profitable 4.5×
  // borrower at least has the profit; here there is none to measure the debt against at all.
  // Gated on oiReliable, so a holding company whose affiliates dwarf its operating line (a negative
  // print beside a solid net profit) isn't misread as a loss-making borrower.
  const opLoss = oi != null && oi <= 0 && oiReliable(c);
  let tone, label;
  // "Debt-free" is the filer's word, said by a debt line filed at zero. A record with no debt line
  // says only that none is on record.
  if (netCash) { tone = "good"; label = gross !== 0 ? "Net cash" : debt == null ? "Net cash, no debt on record" : "Net cash, debt-free"; }
  else if (net === 0) { tone = "good"; label = "Cash equals debt"; }
  else if (years != null && years < 2) { tone = "ok"; label = "Modest net debt"; }
  else if (years != null && years < 4) { tone = "warn"; label = "Meaningful net debt"; }
  else if (years != null) { tone = "bad"; label = "Heavy net debt"; }
  else if (opLoss) { tone = "bad"; label = "Net debt against an operating loss"; }
  else { tone = "warn"; label = "Net debt"; }

  const value = netCash ? `+${$(-net)}` : $(net);
  const formula =
    `Cash ${$(cash || 0)}` + (st ? ` + ST investments ${$(st)}` : "") + (debt == null ? ", no debt on record" : ` − debt ${$(gross)}`);

  // The gross multiple is context, not the headline: it earns a mention only when it differs
  // from the net multiple at display precision (a cash-light balance sheet makes them identical,
  // and "versus the gross figure" beside an equal figure reads as a contradiction).
  const grossYears = oi && oi > 0 && gross > 0 ? gross / oi : null;
  const grossDiffers = years != null && grossYears != null && grossYears.toFixed(1) !== years.toFixed(1);
  let note = netCash
    ? ""
    : `Netting ${$(liquid)} of cash and short-term investments against ${$(gross)} of debt leaves ${$(net)} owed${years != null ? `, about ${years.toFixed(1)}× a year's operating profit${grossDiffers ? ` (${grossYears.toFixed(1)}× on the gross debt, before the cash)` : ""}` : opLoss ? `, with no operating profit this year to measure it against` : ""}.`;
  if (lt) {
    const full = net - lt;
    note += `${note ? " It also holds" : "Beyond the cash counted here it holds"} ${$(lt)} in longer-dated marketable securities; counting those, it sits at ${full < 0 ? `net cash of ${$(-full)}` : `${$(full)} of net debt`}.`;
  }
  return { value, formula, tone, label, note, years };
}

// Capex vs. depreciation: a lens, not a grade.
export function capexVsDepreciation(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const capex = c?.lines?.capex;
  const dep = c?.lines?.depreciation;
  if (capex == null || dep == null || dep === 0) return null;
  const ratio = capex / dep;
  const label = ratio < 0.8 ? "Harvesting" : ratio <= 1.2 ? "Maintaining" : "Expanding";
  // The denominator names its basis (Build 4): a filer on the bundled line divides by D&A as
  // filed — amortization of acquired intangibles included — while a component-dialect filer
  // divides by property depreciation alone. The ratio means different things on the two bases,
  // and the label is how the reader knows which one this is.
  const tag = c?.depTags?.all ?? c?.depTags?.[String(c?.fy)] ?? null;
  const basis = tag != null && ["Depreciation", "CostOfGoodsAndServicesSoldDepreciationAndAmortization"].includes(tag) ? "property depreciation" : tag != null ? "depreciation & amortization as filed" : "depreciation";
  return {
    value: fmtX(ratio, 2),
    formula: `Capex ${$(capex)} ÷ ${basis} ${$(dep)}`,
    tone: "info",
    label,
    note: "",
  };
}

// A whole-number percentage for a tile. A return a hair below zero rounds to "0%", never "-0%"
// (56 ROIC tiles printed one in their value or range on 2026-12-18).
const wholePct = (x) => { const n = (x * 100).toFixed(0); return `${n === "-0" ? "0" : n}%`; };

// Return on invested capital, Buffett's north star.
export function roic(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const L = c?.lines || {};
  if (financialKind(c))
    return {
      value: "—", formula: "", tone: "none", label: "Not the right lens here",
      note: "Return on invested capital is not computed for a bank, insurer or property trust; return on equity is shown instead.",
    };
  const withheld = debtWithheld(c, { label: "Debt under-captured", what: "invested capital and the return on it are withheld", legacy: "The interest bill implies far more debt than the filings tag at the consolidated level (the rest sits under segment dimensions the data source strips), so invested capital and the return on it are withheld." });
  if (withheld) return withheld;
  if (!oiReliable(c))
    return {
      value: "—", formula: "", tone: "none", label: "Operating income not meaningful here",
      note: "The business earns mostly through equity-method affiliates, so its operating line understates its earnings and no return on invested capital is computed from it.",
    };
  // A year with no debt figure reads as no debt, as roicParts reads it for every row of the record
  // and the net-debt tile reads it beside this one: a filer without borrowings tags none, and the
  // guard above has already turned away the filer whose interest bill says otherwise. Until
  // 2026-12-18 a missing figure withheld this tile alone, so a company without debt showed "Not
  // enough data" above a ten-year row that printed its return for every year: Intuitive Surgical,
  // Garmin, Align, Expeditors, Ulta — 156 non-financial pool filers with a figure to show, and 213
  // more once their current debt stopped being an old year's.
  const oi = L.operatingIncome, eq = L.stockholdersEquity, noDebt = L.totalDebt == null, debt = L.totalDebt ?? 0;
  if (oi == null || eq == null) return null;
  const invested = debt + eq - (L.cashAndEquivalents || 0);
  if (invested <= 0)
    return {
      value: "—",
      formula: noDebt
        ? `Invested capital ${$(invested)} = equity ${$(eq)} − cash, no debt on record for FY${c.fy}`
        : `Invested capital ${$(invested)} = debt ${$(debt)} + equity ${$(eq)} − cash`,
      tone: "none",
      label: "Not meaningful here",
      note: "Invested capital is zero or negative, so no return on it is computed.",
    };
  // Effective tax rate from the filing (pretax ≈ net income + tax); fallback 21%.
  let t = 0.21;
  const tax = L.incomeTaxExpense, ni = L.netIncome;
  if (tax != null && ni != null && ni + tax > 0) t = Math.min(Math.max(tax / (ni + tax), 0), 0.5);
  const nopat = oi * (1 - t);
  // The latest figure carries roicValue's distortion guard, so it is null when large non-operating
  // charges put the operating line well above pretax profit (an inflated print otherwise).
  const r = roicValue(L);
  // Judge on the through-cycle median, not this one year: the same franchise reads "exceptional"
  // at the peak and "below average" at the trough. The headline becomes the normalized rate when
  // the record allows; the latest year moves to the formula and note.
  const tc = throughCycle(c, roicValue);
  if (r == null && tc == null) return null;
  const j = tc ? tc.median : r;
  const pct = wholePct;
  // Why the latest year carries no figure, stated as the guard that actually fired: the non-operating
  // distortion (roicParts) or a capital base too thin against revenue to carry a ratio (roicValue).
  const leftOut = roicParts(L) == null
    ? "large non-operating charges put its operating line well above pretax profit"
    : `invested capital of ${$(invested)} is ${L.revenue > 0 ? "under 6% of revenue" : "too thin a base for a ratio"}`;
  const tone = j < 0.08 ? "warn" : j < 0.15 ? "ok" : "good";
  const label = (j < 0.08 ? "Below average" : j < 0.15 ? "Solid" : j < 0.25 ? "High" : "Very high (≥25%)") + (tc ? " through the cycle" : "");
  return {
    value: tc ? pct(j) : pct(r),
    formula: tc
      ? `${tc.n}-yr median, range ${span(pct(tc.lo), pct(tc.hi))}` + (r != null
          ? `; ${pct(r)} latest = NOPAT ${$(nopat)} ÷ invested capital ${$(invested)}`
          : `; the latest year is left out — ${leftOut}`)
      : `NOPAT ${$(nopat)} ÷ invested capital ${$(invested)} (${noDebt ? "equity − cash, no debt on record" : "debt + equity − cash"})`,
    tone,
    label,
    note: "",
  };
}

// Fiscal years as a compact list of ranges: [2016, 2017, 2018, 2021] reads "FY2016–FY2018, FY2021".
function yearList(fys) {
  const ys = [...fys].filter((y) => y != null).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < ys.length; i++) {
    let j = i;
    while (j + 1 < ys.length && ys[j + 1] === ys[j] + 1) j++;
    out.push(j > i ? `FY${ys[i]}–FY${ys[j]}` : `FY${ys[i]}`);
    i = j;
  }
  return out.join(", ");
}

// Owner earnings (Buffett's figure): operating cash minus the maintenance capex the business must
// spend to hold its position, minus the stock comp the cash flow statement adds back: what an owner
// can take out without starving it or being diluted for it. Where capital spending runs beyond
// maintenance the note carries what is left after all of it, so the two never get conflated.
export function ownerCash(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const L = c?.lines || {};
  const cfo = L.cashFromOps, capex = L.capex;
  if (cfo == null || capex == null) return null;
  const maint = maintenanceCapex(c) ?? Math.abs(capex);
  // The record's basis decides the arithmetic (ownerEarningsBasis): after stock comp where the latest
  // year carries the line, before it, and saying so, where it does not.
  const basis = ownerEarningsBasis(c);
  const sbc = basis.after ? stockCompOf(L) : null;
  const oe = cfo - maint - (sbc ?? 0);
  const growth = Math.abs(capex) - maint;  // capital spending beyond maintenance: the discretionary part
  const afterAll = oe - growth;            // what is left after ALL capital spending (and stock comp, where read)
  const rev = L.revenue;
  const margin = rev ? oe / rev : null;
  const growthGap = growth > Math.max(Math.abs(oe) * 0.1, (rev || 0) * 0.01);
  const pct = wholePct;
  // The arithmetic of the latest year, as the tile prints it.
  const sum = basis.after
    ? `operating cash ${$(cfo)} − maintenance capex ${$(maint)} − stock comp ${$(sbc)}`
    : `operating cash ${$(cfo)} − maintenance capex ${$(maint)}`;
  const gap = basis.after ? "" : `; before stock comp, ${basis.gap}`;
  // Years of an after-stock-comp record that carry no stock comp line have no owner-earnings figure
  // (ownerEarningsAbs withholds them). The tile says so, since the median above it rests on fewer
  // years than the record has, or on none.
  const withheldYears = basis.after
    ? (c.history || []).filter((h) => h?.lines?.cashFromOps != null && h?.lines?.capex != null && stockCompOf(h.lines) == null).map((h) => h.fy)
    : [];
  // Judge on the through-cycle median margin, so a heavy build-out year (or a one-off cash year)
  // doesn't set the verdict on a business that earns well across the record.
  const tc = throughCycle(c, (l) => ownerEarningsMargin(l, c));
  // A through-cycle median dragged underwater by an early loss stretch the business has since grown out
  // of (Carvana, Affirm) would read "consumes cash" here while the valuation panel runs on the
  // now-positive base — the two contradicting each other on one page. A company is not "consuming cash"
  // in a year it generates owner earnings. So when owner earnings are positive now but the cycle median
  // is not: if the last three years are ALL positive it's a clean turn — judge on the recent margin;
  // otherwise present both facts (positive this year, negative across the cycle) rather than a "bad"
  // verdict the valuation flatly disagrees with. The judgment stays the reader's.
  const oeHist = (c.history || []).map((h) => ownerEarningsAbs(h.lines, c)).filter((v) => v != null);
  const recent3 = oeHist.slice(-3);
  // The turn narrative ("recently turned positive, after an earlier loss stretch") requires an actual
  // loss in the record — a year that lost more than 1% of revenue, or a cycle median at or below
  // zero. A business that has been positive-but-thin every year (a grocer at a 3% margin) never
  // "turned": it reads plain, and so does one whose worst year sat a hair under zero. The floor came
  // with the stock comp deduction, which took thin-margin records from a hair above zero to a hair
  // below it. On the US pool, 2026-12-18, 34 records sit under the floor: 15 went below zero only
  // once stock comp was deducted (C.H. Robinson in 2021, at −0.3% of revenue) and 19 were there
  // already (Marathon Petroleum in 2020, at −0.7%). None of them turned.
  const lossYear = (h) => {
    const v = ownerEarningsAbs(h?.lines, c);
    if (v == null || v >= 0) return false;
    const r = h?.lines?.revenue;
    return !(r > 0) || v / r < -0.01;
  };
  const hadLoss = (c.history || []).some(lossYear) || (tc != null && tc.median <= 0);
  const fullTurn = hadLoss && tc != null && tc.median <= 0.05 && oe > 0 && recent3.length >= 3 && recent3.every((v) => v > 0);
  const softTurn = tc != null && tc.median <= 0 && oe > 0 && !fullTurn;
  const j = fullTurn ? margin : tc ? tc.median : margin;
  let tone, base, suffix;
  if (softTurn) {
    tone = "warn";
    base = "Positive this year, negative across the cycle";
    suffix = "";
  } else {
    tone = j == null ? (oe <= 0 ? "bad" : "ok") : j <= 0 ? "bad" : j < 0.05 ? "warn" : j < 0.15 ? "ok" : "good";
    base = j == null ? (oe <= 0 ? "Consumes cash" : "Positive") : j <= 0 ? "Consumes cash" : j < 0.05 ? "Thin" : j < 0.15 ? "Solid" : "High";
    suffix = fullTurn ? ", recently turned positive" : tc ? " through the cycle" : "";
  }
  return {
    value: fullTurn || softTurn ? (margin != null ? pct(margin) : $(oe)) : tc ? pct(j) : margin != null ? pct(margin) : $(oe),
    formula: (fullTurn || softTurn
      ? `latest ${$(oe)} = ${sum}${fullTurn ? `; positive each of the last ${recent3.length} years` : " (positive this year)"}, after an earlier loss stretch (${tc.n}-yr median ${pct(tc.median)})`
      : tc
      ? `${tc.n}-yr median margin, range ${span(pct(tc.lo), pct(tc.hi))}; latest ${$(oe)} = ${sum}`
      : `Owner earnings ${$(oe)} = ${sum}`) + gap,
    tone,
    label: base + suffix,
    note:
      [
        // The headline is the through-cycle median unless the record turned; then it is this year's margin already.
        margin != null && tc && !fullTurn && !softTurn ? `${pct(margin)} of revenue this year.` : "",
        growthGap ? `Capital spending beyond maintenance was ${$(growth)}, leaving ${$(afterAll)} after all capital spending.` : "",
        withheldYears.length ? `${withheldYears.length === 1 ? `FY${withheldYears[0]} carries` : `${withheldYears.length} earlier years (${yearList(withheldYears)}) carry`} no stock comp line and ${withheldYears.length === 1 ? "is" : "are"} left out.` : "",
      ].filter(Boolean).join(" "),
  };
}

// Maintenance capex — the spending a business needs to hold its competitive position and unit
// volume, the figure Buffett's owner earnings actually subtracts (total capex also funds growth,
// which is discretionary). With no PP&E line to run the Greenwald sales-intensity split, we use
// depreciation, Buffett's own stand-in for the assets consumed each year. The rule is conservative —
// only a demonstrable builder gets growth capex carved out: capex at or below depreciation
// (harvesting, asset-light, steady state) IS the maintenance figure; capex well above depreciation
// counts as growth only when revenue is genuinely rising (else the excess is replacement-cost
// inflation on flat volume, still maintenance), in which case maintenance ≈ depreciation.
export function maintenanceCapex(c) {
  return maintenanceCapexFor(c?.lines || {}, c);
}
// Maintenance capex for a single year's lines, given the company (whose record decides whether it is
// genuinely growing). Used per-year so every owner-earnings surface — the bridge, the scorecard, the
// ten-year table, peers, durability — reads the same Buffett figure rather than free cash flow.
export function maintenanceCapexFor(L, company) {
  const capex = L?.capex != null ? Math.abs(L.capex) : null;
  if (capex == null) return null;
  let dep = L.depreciation;
  // Depreciation is missing for some early filing years (a tag gap) on ~4% of names. Without it the
  // maintenance-capex estimate flips to full capex, so owner earnings jumps the year the data appears
  // (Google's series climbing 17%→36% across the 2021 boundary). Backfill the missing year from the
  // company's own typical depreciation-to-revenue ratio so the estimate stays continuous; the reported
  // depreciation figures shown elsewhere are untouched.
  // A seam-gated year (L.depWithheld, oe-bridge survey Build 3) is a deliberate withhold, not a
  // tag gap: the extraction refused to serve a cross-family value it could not reconcile, and
  // backfilling it from a ratio would guess exactly what was withheld. The estimate falls through
  // to full capex — the conservative reading — and only true tag gaps keep the backfill.
  if ((dep == null || dep <= 0) && L.revenue && L.depWithheld !== true) {
    const t = typicalDepToRev(company);
    if (t != null) dep = t * L.revenue;
  }
  if (dep == null || dep <= 0 || capex <= dep * 1.25) return capex;
  return revenueGrowing(company) ? dep : capex;
}
// The company's normal depreciation as a share of revenue, from the years that report it — used to
// backfill a year whose depreciation tag is missing so the maintenance-capex split stays consistent.
function typicalDepToRev(company) {
  const H = (company?.history || []).map((h) => h?.lines).concat(company?.lines ? [company.lines] : []);
  const r = H.filter((l) => l && l.depreciation > 0 && l.revenue > 0).map((l) => l.depreciation / l.revenue);
  if (!r.length) return null;
  const s = [...r].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
}
// ---- Stock comp, counted as the expense it is ----
// The cash flow statement adds stock-based compensation back to profit because no cash left the
// business that year. The owner paid all the same, in shares, so owner earnings deducts it: operating
// cash − maintenance capex − stock comp, on every table, tile and peer column (owner ruling,
// 2026-12-18). Measured on the US pool that day: stock comp is 13% of the old figure at the median
// non-financial, over a quarter of it at 425 of 1,461 with positive owner earnings, and all of it or
// more at 106.
//
// The amount is the cash flow add-back as filed. A negative figure is a reversal of expense booked
// earlier (53 company-years in the pool, none above $27M); it deducts nothing, so stock comp never
// raises owner earnings above the cash the year produced.
export function stockCompOf(L) {
  const s = L?.stockBasedComp;
  return s == null || !Number.isFinite(s) ? null : Math.max(0, s);
}
// THE RECORD'S BASIS. The deduction needs the line, and the line is not on every record: 392 of
// 2,859 US records carry none for their latest fiscal year (the filer tags the charge in its notes
// and not on the cash flow statement: Walmart, Booking, Shopify, Delta), and no ADR or Europe record
// carries one at all. Unknown is not zero, and one record never mixes two bases:
//   - a record whose latest fiscal year carries the line reads AFTER stock comp, and a year of it
//     without the line is withheld (Etsy's first year, with stock comp a third of the figure in the
//     years that do carry it, would otherwise print a step that never happened);
//   - a record whose latest fiscal year lacks the line reads BEFORE stock comp in every year, the
//     years that happen to carry one included, and every surface that prints it says which it is.
// The trailing twelve months never decides the basis: where the fiscal year lacks the line, the
// trailing figure the pipeline holds is an old year's (Verizon's is fiscal 2016's).
export function stockCompOnRecord(company) {
  return stockCompOf(company?.lines) != null;
}
// What a surface says about the basis, in one place so the wording cannot drift.
//   after: true  → "operating cash − maintenance capex − stock comp"
//   after: false → the same without the last term, and `gap` names what is missing.
export function ownerEarningsBasis(company) {
  const after = stockCompOnRecord(company);
  const fy = company?.fy != null ? `FY${company.fy}` : "the latest year";
  return {
    after,
    arithmetic: after ? "operating cash − maintenance capex − stock comp" : "operating cash − maintenance capex",
    short: after ? "after stock comp" : "before stock comp",
    gap: after ? null : `no stock comp line on record for ${fy}`,
  };
}
// Operating cash less maintenance capex, before stock comp: the first two terms of owner earnings,
// kept as its own reader for the bridge (which shows the deduction as a step) and for the valuation
// tool's switch that adds stock comp back.
export function ownerEarningsBeforeStockComp(L, company) {
  if (!L || L.cashFromOps == null || L.capex == null) return null;
  const maint = maintenanceCapexFor(L, company);
  return maint == null ? null : L.cashFromOps - maint;
}
// Owner earnings, the cash figure (not a margin): operating cash less the maintenance capex Buffett
// subtracts, less stock comp. The single definition the whole site reads, so the bridge and the
// tables never disagree. Null where the year cannot be read on the record's basis.
export function ownerEarningsAbs(L, company) {
  const pre = ownerEarningsBeforeStockComp(L, company);
  if (pre == null) return null;
  const sbc = stockCompOf(L);
  // A stray call with no record to set the basis deducts what the lines carry.
  if (!company) return sbc == null ? pre : pre - sbc;
  if (!stockCompOnRecord(company)) return pre;
  return sbc == null ? null : pre - sbc;
}
// Free cash flow: operating cash after ALL capital spending, maintenance and growth alike. The
// conservative companion to owner earnings — where the two part ways the gap is the growth investment,
// so showing both keeps a capex build-out from hiding behind the owner-earnings figure.
export function freeCashFlowAbs(L) {
  return L && L.cashFromOps != null && L.capex != null ? L.cashFromOps - Math.abs(L.capex) : null;
}
export function freeCashFlowMargin(L) {
  const f = freeCashFlowAbs(L);
  return f != null && L && L.revenue ? f / L.revenue : null;
}
// Did the business actually grow across the record? First few years of revenue vs the last few, so a
// one-year blip doesn't read as growth and a steady decliner isn't credited with growth capex.
function revenueGrowing(c) {
  let H = (c?.history || []).filter((h) => h?.lines?.revenue != null);
  // A structural break — a single year keeping less than ~60% of the prior year's revenue — means
  // the record holds two different companies under one ticker: Exelon before and after it spun
  // Constellation, GE before and after its three-way split. Comparing across the break answers
  // "did it keep its segments," not "is the business growing," so the test reads the segment the
  // company now is — and only where that segment is long enough to judge (four years); a shorter
  // tail keeps the whole-record verdict rather than collecting a growth credit from the
  // too-short-to-judge default. The threshold is deliberately deep (only unambiguous structural
  // halvings; recovered cyclicals like the 2020 airlines read the same either way), and the blast
  // radius was measured before shipping: 12 verdicts change pool-wide, every one a company whose
  // revenue genuinely rises across 4+ post-break years — GE, Howmet, XPO, Valvoline, Shenandoah,
  // Exelon among them — and each had been charged full capex against a predecessor's top line.
  for (let i = H.length - 1; i >= 1; i--) {
    const cur = H[i]?.lines?.revenue, prev = H[i - 1]?.lines?.revenue;
    if (cur > 0 && prev > 0 && cur < prev * 0.62) {
      if (H.length - i >= 4) H = H.slice(i);
      break;
    }
  }
  if (H.length < 4) return true; // too short to judge; treat a build-out as growth (the AI-capex case)
  const m = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const early = m(H.slice(0, 3).map((h) => h.lines.revenue));
  const late = m(H.slice(-3).map((h) => h.lines.revenue));
  return early > 0 && late > early * 1.1;
}

// The owner-earnings bridge: how a year's reported profit becomes the cash an owner can take
// out. Reconciles net income → cash from operations, then splits capex into the maintenance the
// business needs and the growth it chooses, landing on Buffett's owner earnings (operating cash
// less maintenance capex) and, after growth capex too, free cash flow — the figure the scorecard's
// "free cash" margin reads, so the page never contradicts itself. Raw numbers (the component formats
// in the company's currency); null unless net income, operating cash and capex are all present.
// One year of the bridge from a lines object + its fiscal year, read in the company's context
// (which decides whether the year is genuinely growing, and so the maintenance-capex split). Shared
// by the single-year bridge and the multi-year series so every column reads the identical Buffett
// arithmetic. Null unless the year carries the three anchors: net income, operating cash, capex.
export function ownerEarningsBridgeFor(L, fy, company) {
  const ni = L?.netIncome, cfo = L?.cashFromOps, capex = L?.capex;
  if (ni == null || cfo == null || capex == null) return null;
  // A NEGATIVE depreciation is not a non-cash charge added back. AES tags
  // DepreciationAmortizationAndAccretionNet at −$1.46B — an accretion-swamped net line — and the
  // bridge printed it as an add-back with a minus sign on it. The record keeps the value as filed;
  // HERE the row claims "added back", so a non-positive value is withheld from that claim and the
  // residual line (`other`, computed below from whatever this excludes) absorbs the reconciliation,
  // which is arithmetically where a net accretion belongs. The walk still closes to the dollar.
  const dep = L.depreciation > 0 ? L.depreciation : null;
  const sbc = L.stockBasedComp != null ? L.stockBasedComp : null;
  const capexAbs = Math.abs(capex);
  const other = cfo - ni - (dep || 0) - (sbc || 0);
  const maint = maintenanceCapexFor(L, company) ?? capexAbs;
  const growth = Math.max(0, capexAbs - maint);
  // The stock comp the walk takes back out on the way to owner earnings: the amount the add-back row
  // put in (never a negative one), and only on a record that reads after stock comp. `stockCompGap`
  // marks a year of such a record that carries no line, whose owner earnings is withheld and whose
  // column says so; a record read before stock comp deducts nothing in any year (stockCompOnRecord).
  const after = !company || stockCompOnRecord(company);
  const expensed = after ? stockCompOf(L) : null;
  const gap = after && expensed == null;
  const oe = gap ? null : cfo - maint - (expensed ?? 0);
  return {
    fy: fy ?? null,
    revenue: L.revenue ?? null,
    netIncome: ni,
    depreciation: dep,
    // Carried through so the bridge can STATE a seam-gated year rather than let the residual
    // silently absorb it — a silent null here reproduces the relabeling the gate exists to kill.
    depWithheld: L.depWithheld === true,
    stockBasedComp: sbc,
    other,
    cashFromOps: cfo,
    capex: capexAbs,
    maintCapex: maint,
    growthCapex: growth,
    stockCompExpensed: expensed,
    stockCompGap: gap,
    ownerEarnings: oe,             // Buffett owner earnings: operating cash less maintenance capex, less stock comp
    // What is left after the discretionary growth capex too. On a record read after stock comp this
    // is free cash flow less stock comp, the valuation tool's resting base; before it, free cash flow.
    afterAllCapex: oe == null ? null : oe - growth,
    freeCashFlow: cfo - capexAbs,  // the conventional figure: operating cash less all capital spending
  };
}

export function ownerEarningsBridge(c) {
  const r = ownerEarningsBridgeFor(c?.lines || {}, c?.fy ?? null, c);
  return r ? applyDepSplit([r], c)[0] : null;
}

// The bridge across the last `maxCols` fiscal years (returned oldest→newest), so an owner reads the
// trend of each step — whether owner earnings is growing and whether the gap to reported profit is
// widening or holding — not a single snapshot. Same per-year arithmetic; years missing an anchor
// drop out. `company.history` already includes the latest annual as its final entry.
export function ownerEarningsBridgeSeries(c, maxCols = 5) {
  const hist = Array.isArray(c?.history) ? c.history : [];
  const rows = hist
    .map((h) => ownerEarningsBridgeFor(h?.lines || {}, h?.fy ?? null, c))
    .filter(Boolean)
    .slice(-maxCols);
  return applyDepSplit(rows, c);
}

// BUILD 4 (docs/oe-bridge-survey.md): the two-row add-back. Where the record separates property
// depreciation from amortization of acquired intangibles — because the filer itself never bundled
// them (the Microsoft/Broadcom dialect) or because the seam gate's reconciliation stored the two
// as-filed parts — the bridge shows two rows, each under the filer's own concept, and Broadcom's
// $9.3B stops hiding inside "Working capital & other." Presentation only: owner earnings,
// maintenance, and free cash flow read exactly what they read before. The mode is decided over
// the whole rendered window, uniformly — a table whose rows change meaning column to column is
// not a presentation, it's a trap — and financial sets (banks, insurers, REITs — where bundled
// real-estate D&A is the disputed charge itself) never split, per the survey's standing refusal.
const DEP_COMPONENT_TAGS = new Set(["Depreciation", "CostOfGoodsAndServicesSoldDepreciationAndAmortization"]);
export function depSplitMode(c, fys) {
  if (!fys?.length || financialKind(c)) return "bundled";
  const parts = c?.depParts;
  const servedDep = (fy) => (c?.history || []).find((x) => x.fy === fy)?.lines?.depreciation ?? null;
  // Parts mode demands a DOLLAR-exact tie in every rendered year, stricter than the seam
  // gate's 1%/$2M reconciliation: two rows that sum a few hundred thousand away from the
  // served line would break the to-the-dollar walk (Coherent's FY2022 ties at tolerance,
  // not exactly — it renders bundled). The walk-closure test is the enforcement.
  if (parts && fys.every((fy) => {
    const p = parts[fy], d = servedDep(fy);
    return Array.isArray(p) && d != null && Math.abs(p[0] + p[1] - d) <= 2;
  })) return "parts";
  const tags = c?.depTags;
  if (!tags) return "bundled";
  const tagOf = (fy) => tags.all ?? tags[String(fy)];
  const amortOf = (fy) => {
    const h = (c?.history || []).find((x) => x.fy === fy);
    return h?.lines?.intangibleAmortization ?? (fy === c?.fy ? c?.lines?.intangibleAmortization ?? null : null);
  };
  if (fys.every((fy) => tagOf(fy) == null || DEP_COMPONENT_TAGS.has(tagOf(fy))) && fys.some((fy) => amortOf(fy) != null)) return "dialect";
  return "bundled";
}
function applyDepSplit(rows, c) {
  const mode = depSplitMode(c, rows.map((r) => r.fy));
  if (mode === "bundled") return rows;
  for (const r of rows) {
    r.depSplit = mode;
    if (mode === "parts") {
      // The two as-filed parts SUM to the served line (the seam gate stored them only where the
      // filer's identity ties), so the residual is untouched by construction.
      const p = c.depParts[r.fy];
      r.depRow = p[0];
      r.amortRow = p[1];
    } else {
      const h = (c?.history || []).find((x) => x.fy === r.fy);
      const am = h?.lines?.intangibleAmortization ?? (r.fy === c?.fy ? c?.lines?.intangibleAmortization ?? null : null);
      r.depRow = r.depreciation;
      r.amortRow = am;
      // The amortization leaves the residual only when it is shown; a gap year keeps it there
      // and says so (dashes with a stated absence — the owner's ruling).
      if (am != null) r.other -= am;
      else r.amortGap = true;
    }
  }
  return rows;
}

// Capital allocation: of the Owner Earnings, how much was returned, and was it real?
// The denominator is the same Buffett owner-earnings figure the bridge and the valuation read
// (operating cash less MAINTENANCE capex, less stock comp: ownerEarningsAbs) — not free cash flow —
// so one page can never carry two different "Owner Earnings" dollars, or deny a surplus its own
// bridge proves.
//
// BUYBACKS, BEYOND THE STOCK COMP THEY OFFSET. Owner earnings has already charged the year's stock
// comp as an expense. A repurchase that only takes back the shares handed to staff is the cash cost
// of that same expense, so counting it again as cash returned to owners would charge those dollars
// twice: a company spending every spare dollar to stand still on its share count would read as
// returning most of what it earned. On a record read after stock comp the returned figure is
// therefore dividends plus the buybacks BEYOND the year's stock comp, and the note carries the gross
// repurchase beside it. A record read before stock comp charges nothing, so nothing is offset.
export function returnedToOwners(L, company) {
  const div = L?.dividendsPaid, bb = L?.buybacks;
  if (div == null && bb == null) return null;
  const dividends = Math.abs(div || 0), buybacks = Math.abs(bb || 0);
  const sbc = company && stockCompOnRecord(company) ? stockCompOf(L) : null;
  const buybacksNet = sbc != null ? Math.max(0, buybacks - sbc) : buybacks;
  return { dividends, buybacks, stockComp: sbc, buybacksNet, returned: dividends + buybacksNet };
}
export function capitalAllocation(c) {
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const L = c?.lines || {};
  const cfo = L.cashFromOps, capex = L.capex;
  const r = returnedToOwners(L, c);
  if (cfo == null || capex == null || !r) return null;
  const oc = ownerEarningsAbs(L, c);
  const { dividends, buybacks, stockComp: sbc, buybacksNet, returned } = r;
  const paid = dividends + buybacks; // the cash that went out, as filed
  // A record with no stock comp line for its latest year is read before stock comp; the card says so.
  const beforeMark = ownerEarningsBasis(c).after ? "" : ", before stock comp";
  if (oc == null || oc <= 0)
    return { value: "—", formula: "", tone: "warn", label: "No surplus to allocate", note: oc != null ? `Owner earnings${beforeMark ? `${beforeMark},` : ""} were ${$(oc)} this year${paid > 0 ? `; dividends and buybacks came to ${$(paid)}` : ""}.` : "" };
  const payout = returned / oc;
  const label = payout > 1 ? "Returned more than it generated" : payout >= 0.9 ? "Returns most of it" : payout >= 0.4 ? "Returns about half" : "Reinvests most of it";
  let note = dividends > 0 && buybacks > 0 ? `${$(dividends)} in dividends and ${$(buybacks)} in buybacks.`
    : dividends > 0 ? `${$(dividends)} in dividends; no buybacks.`
    : buybacks > 0 ? `No dividends; ${$(buybacks)} in buybacks.`
    : "No dividends or buybacks.";
  const offset = buybacks > 0 && sbc > 0; // part of the repurchase stood against the year's stock comp
  if (offset)
    note += buybacksNet <= 0
      ? ` The buybacks did not exceed the ${$(sbc)} of stock comp already charged to owner earnings, so none of them counts as returned.`
      : ` ${$(sbc)} of the buybacks offset the year's stock comp, already charged to owner earnings; ${$(buybacksNet)} went beyond it.`;
  // THE WINDOW, NAMED (UX survey M-D): this card reads one fiscal year while the capital-
  // allocation section under it reads the whole record — Coca-Cola met 150% here and 112% there
  // with neither naming its span, and the reader was left to reconcile two figures alone. The
  // record's own proportion (the same construction that section renders) joins the sentence so
  // the pair reads as one argument. Call-time circular import; capital.mjs and this module only
  // reference each other inside function bodies.
  let spanRatio = null, spanYears = null;
  try { const capH = capitalHistory(c); if (capH?.returnedOfOE != null) { spanRatio = capH.returnedOfOE; spanYears = capH.oeSpan || capH.span; } } catch {}
  if (spanRatio != null && Math.round(spanRatio * 100) !== Math.round(payout * 100))
    note += ` Across the record (${spanYears}) the proportion is ${(spanRatio * 100).toFixed(0)}%.`;
  const formula = offset
    ? `Dividends ${$(dividends)} + buybacks beyond stock comp ${$(buybacksNet)} ÷ Owner Earnings ${$(oc)} — this fiscal year`
    : `Dividends + buybacks ${$(returned)} ÷ Owner Earnings ${$(oc)}${beforeMark} — this fiscal year`;
  return { value: `${(payout * 100).toFixed(0)}%`, formula, tone: "info", label, note };
}

// A business that certainly carries inventory: makers and builders (agriculture through
// manufacturing, SIC 0100–3999) and wholesale/retail trade (5000–5999). For a filer without a SIC
// code (the Japanese pool), a cost-of-goods line dominating revenue is the fallback signal. Used to
// tell an untagged inventory line (a data gap) from a genuinely inventory-free services model.
function carriesInventory(c) {
  const s = parseInt(c?.sic, 10);
  if (!Number.isNaN(s)) return (s >= 100 && s < 4000) || (s >= 5000 && s < 6000);
  const L = c?.lines || {};
  return L.costOfRevenue != null && L.revenue > 0 && L.costOfRevenue / L.revenue >= 0.6;
}

// Cash-conversion cycle: DSO + DIO − DPO (days). A liquidity check that doubles
// as a moat detector, a negative cycle means others fund the business.
export function cashConversionCycle(c) {
  const L = c?.lines || {};
  const rev = L.revenue, cogs = L.costOfRevenue, recv = L.receivables, ap = L.accountsPayable;
  if (rev == null || cogs == null || recv == null || ap == null || cogs <= 0 || rev <= 0) return null;
  const inv = L.inventory;
  // An untagged inventory line on a goods business is missing data, not zero: computed without it, a
  // department store or grocer prints a fictional negative cycle praised as float. Withhold the figure
  // (not enough data) rather than praise a moat that isn't there. A services filer with no inventory
  // line keeps its cycle — there, the inventory leg genuinely rounds to zero.
  if (inv == null && carriesInventory(c)) return null;
  const hasInv = inv != null && inv > 0;
  const dso = (recv / rev) * 365;
  const dio = hasInv ? (inv / cogs) * 365 : 0;
  const dpo = (ap / cogs) * 365;
  const ccc = dso + dio - dpo;
  const tone = ccc < 0 ? "good" : ccc < 60 ? "ok" : "warn";
  const label = ccc < 0 ? "Negative, funded by others" : ccc < 60 ? "Tight" : "Long (60+ days)";
  return {
    value: `${Math.round(ccc)}d`,
    formula: `DSO ${Math.round(dso)} + DIO ${Math.round(dio)} − DPO ${Math.round(dpo)} days`,
    tone,
    label,
    note: !hasInv ? "Little or no inventory is reported, so the inventory leg is ~0." : "",
  };
}

// Effective tax rate: the share of pre-tax profit paid in tax. A durably low rate can be a real
// edge (R&D credits, a foreign mix) or a one-off that flatters this year's growth; either way it
// is worth seeing, because a rate reverting to normal moves reported earnings without the business
// changing. Null on a loss year (the rate is meaningless) or an out-of-band figure (a tax benefit).
export function effectiveTaxRate(L) {
  const tax = L?.incomeTaxExpense;
  if (tax == null) return null;
  // GATE E (record-table survey, 2026-07-31): the filer's own pretax line is the denominator
  // wherever it is tagged. The NI+tax reconstruction misses by the noncontrolling-interest and
  // equity-method wedge — 1,175 rendered years sat more than 3 points off (AECOM's FY2023 read
  // 50.3% against a filed-basis 26.3%) — and stays only as the fallback for pretax-dark years.
  const pretax = L?.pretaxIncome != null ? L.pretaxIncome : (L?.netIncome != null ? L.netIncome + tax : null);
  if (pretax == null || !(pretax > 0)) return null;
  const r = tax / pretax;
  return r < -0.1 || r > 0.6 ? null : r;
}

// Where each revenue dollar goes: the cost structure as shares of revenue — cost of goods, then the
// operating buckets (overhead and research) — leaving the operating margin. Read across the record
// it shows operating leverage: whether growth widens the margin or the costs grow right along with
// it. R&D is carried apart because it is a choice, not a cost of the last sale.
export function costStack(L) {
  const rev = L?.revenue;
  if (!(rev > 0)) return null;
  const frac = (v) => (v != null ? v / rev : null);
  const cogs = frac(L.costOfRevenue), sga = frac(L.sgaExpense), rnd = frac(L.researchDevelopment), op = frac(L.operatingIncome);
  if (cogs == null && sga == null && rnd == null) return null;
  return { cogs, sga, rnd, op, grossMargin: cogs != null ? 1 - cogs : null };
}

// Raw metric values from a single year's lines, reused for the time series.
// Return null when not honestly computable.
// Debt we can trust as a leverage read. When a company pays material interest but little
// or no debt is tagged, the figure is grossly under-captured: Ford reports its ~$150B
// only under segment dimensions the companyfacts API strips, and AES and Textron tag none
// at all, so treating the gap as zero would paint a debt-laden company as net cash. In
// that case its leverage is unknown, not low, and the reads that lean on it should show
// nothing rather than an optimistic fiction. Immaterial interest (a small lease charge)
// is left alone, so a genuinely debt-light compounder still reads as net cash.
//
// Given the company as well, the record's own figures are heard below that $100M line
// (debtUnrecorded and debtUnknownAtYearEnd, next).
export function debtReliable(L, company = null) {
  const ie = L?.interestExpense, td = L?.totalDebt;
  if (ie != null && ie > 1e8 && (td == null || td <= 0 || ie / td > 0.5)) return false;
  // The latest year's lines are judged against the maturity table filed with them (next) and with
  // what the record has seen since; any other lines (an earlier year's, the trailing twelve
  // months) on their own figures.
  if (L != null && L === company?.lines) return !debtShortOfMaturities(L) && !debtUnknownAtYearEnd(company);
  if (L != null && L === company?.ttm?.lines && debtStillShort(company, L.totalDebt)) return false;
  return !debtUnrecorded(L, company);
}

// Whether a debt figure read after the latest year end (the trailing lines, the latest quarter's
// balance) is still short of that year's maturity table, where the year's own line was short of
// it. A 10-Q files no table, and Deere's quarters tag the same lines as its year, so a later figure
// still short of the table is no better read. One that has since risen to the table stands, and so
// does any figure behind a year that passed (a loan repaid since the year end sits under last
// year's table and is short of nothing). The surfaces that print a later debt figure on its own
// (the capital history's change in debt, the current position's debt total) withhold it on this
// and on nothing else: the $100M interest rule misreads a repaid loan and a stale trailing bill
// (Vistance: $687M of trailing interest beside debt repaid to nil; GE Aerospace: $12.5B beside
// $19.3B), and those figures stand on their own.
export function debtStillShort(company, debt) {
  const Y = company?.lines;
  return !!Y && debtShortOfMaturities(Y) && debtShortOfMaturities({ ...Y, totalDebt: debt });
}

// THE FILER'S OWN MATURITY TABLE AGAINST THE DEBT LINE (2026-12-18). A 10-K's debt note lists the
// principal due in each of the next five years and after, and the pipeline stores the sum of that
// table beside the year's debt figure (lines.debtMaturities; src/lib/debt.mjs reads both). The
// table covers long-term debt only and is stated before discount and issuance costs, so a debt
// line somewhat under it is ordinary. A debt line the table exceeds by more than a quarter, or no
// debt line at all beside a table of $1M or more, is debt the record's lines do not hold: Deere
// tags its short-term borrowings and none of its long-term notes ($15.1B on the lines, $39.4B in
// the first five years of the table), Textron and Berkshire tag the table and no balance sheet
// debt line at all, M/I Homes one $52M note beside $977M of maturities. The figure is then
// unknown, not low, and every read that rests on it is withheld, in the table's own figures.
// A partial table (some filers tag five steps and not the sixth) only understates the principal,
// so the test errs toward trusting the line. The principal the lines miss must also reach 1% of
// total assets, below which the net position is not in doubt.
//
// Heard for the record's latest year only (debtReliable, above), where the line and the table are
// of one filing. On the rehearsed pool it fires there on 13 records outside finance, 11 filers,
// and one is wrong: Nuvation Bio's table lists four yearly payments of $5.1M and $54.0M in the
// fifth against $47.2M of long-term debt, interest set down with the principal. Sarepta's lists
// interest too, but its $1.05B of principal does stand a quarter above the $829M carried. In an
// earlier year it fires on 109 company-years more, and there the debt line can be the figure a
// later filing restated beside the original filing's table: DuPont FY2018, PPL FY2020, NRG and
// Icahn Enterprises FY2017 each carry a debt line restated down in the next 10-K and a table that
// still counts what was restated out. A year withheld also moves the record's median return
// further than the principal it lacks: Marcus & Millichap's fell from 24% to 13% for $9M of notes
// in three early years, Werner's from 12% to 9% for $75M in two. So an earlier year is read on
// the line it has, and a latest year that fails withholds the whole record's return, as
// debtTrusted reads it.
export const DEBT_SHORT_OF_MATURITIES = 1.25;
export const DEBT_MATURITY_GAP_FLOOR = 0.01;
export function debtShortOfMaturities(L) {
  const m = L?.debtMaturities;
  if (!(m >= 1e6)) return false;
  const td = L?.totalDebt > 0 ? L.totalDebt : 0;
  if (td > 0 && !(m > DEBT_SHORT_OF_MATURITIES * td)) return false;
  // The principal the lines do not hold must matter to the balance sheet it is netted on: Graco's
  // table lists $25M against a $2M debt line and $3B of assets, and its net cash is not in doubt.
  const ta = L?.totalAssets;
  return !(ta > 0) || m - td >= DEBT_MATURITY_GAP_FLOOR * ta;
}

// AN INTEREST BILL WITH NO DEBT FIGURE BEHIND IT (2026-12-18). The rule above speaks only for a
// bill over $100M. Under it, a filer whose borrowings sit outside the lines this record reads
// showed as having none: Babcock & Wilcox ($38M of interest in FY2025, no debt figure), PureCycle
// ($64M) and Westlake Chemical Partners ($23M) each read "Net cash, debt-free". That became the
// common case once a current debt line could no longer be an older year's figure (PR 162): 425
// non-financial US records hold no debt figure for their latest year, and 72 of them report $1M
// or more of interest, 65 of those under the $100M line.
//
// Interest alone does not say which of those borrow. Vertex ($13M) and EMCOR ($12M) pay it on
// finance leases and on credit lines drawn and repaid inside the year, and owe nothing at its end.
// Set against the balance sheet it does. Interest is 5.5% of the debt on record at the median of
// 1,273 non-financial US filers, so at 6% the bill implies a sum borrowed; where that sum reaches
// a quarter of total assets and the lines hold no debt figure, they do not know the company's
// debt. Measured on those 65: the quarter is reached by 14 companies (17 records). Between a tenth
// and a quarter (7 records) the bill is as often lease interest or deposit interest as a loan
// (Lincoln Educational, Weave, Cass against CRA, IMAX, Immunocore, Hut 8), so the line stays at a
// quarter and those keep "no debt on record", which is all the record can say. Of the 7 over
// $100M, 3 meet the test as well (AES, Alliance Laundry, Amrize) and are then said in these terms
// rather than the older rule's.
//
// A debt line filed at zero is the filer's own statement for its balance date and stands: a loan
// repaid in the year leaves exactly that behind (BioCryst). A debt figure the bill dwarfs is left
// to the $100M rule above; below it the test is wrong as often as right (Hallador tags $9M of its
// $17M bill as interest other than on its $30M of debt, Orion's loans fell from $23M to $8M inside
// the year), and the cure is reading more of the debt the filings tag, in the pipeline.
//
// US filers outside finance only. A bank's interest is paid to depositors, and an IFRS filer's
// includes its lease interest, so the bill implies no borrowings there (Moncler: €52M, all leases).
export const TYPICAL_DEBT_RATE = 0.06;
export const DEBT_GAP_FLOOR = 0.25;
export function debtUnrecorded(L, company) {
  if (!company || company.market != null || financialKind(company)) return false;
  const ie = L?.interestExpense, ta = L?.totalAssets;
  if (L?.totalDebt != null || !(ie >= 1e6) || !(ta > 0)) return false;
  return ie / TYPICAL_DEBT_RATE >= DEBT_GAP_FLOOR * ta;
}

// The latest fiscal year, judged with what the record has seen since. A loan repaid in the year
// leaves a year of interest and no debt line, and then stops costing anything: Heartflow paid $15M
// in FY2025 on a $136M term loan that is gone by the year end, and its trailing bill is nil;
// LifeMD's is nil as well. So where the trailing twelve months run past the year end, the year's
// debt stays unknown only if they still show borrowings: a debt figure on the later balance sheet
// (Babcock: $151M), or a bill that still implies them with no figure behind it (PureCycle: $61M
// trailing; Westlake Partners $21M; the royalty financings of Liquidia, REGENXBIO and Enanta). Of
// the 17 records the test reaches, 13 stay unknown on that evidence and 4 are read as the record
// has them, with no debt on record: Heartflow and LifeMD on a bill that stopped, Datavault on a
// later debt line filed at zero, Eightco on a bill its larger balance sheet no longer makes heavy.
export function debtUnknownAtYearEnd(company) {
  const L = company?.lines || {};
  if (!debtUnrecorded(L, company)) return false;
  const T = company.ttm?.lines;
  if (!T || !(company.ttm.asOf > company.periodEnd)) return true;
  return T.totalDebt > 0 || debtUnrecorded(T, company);
}

// The one company-level answer every surface asks before it builds on the debt line: the latest
// year's figures and the trailing ones, each against its own interest bill.
export function debtTrusted(company) {
  return debtReliable(company?.lines || {}, company) && debtReliable(company?.ttm?.lines || {}, company);
}

// Why the latest year's debt line is not trusted, in the record's own figures; null when it is.
// `unrecorded` marks the two cases that state a fact of the record (the filing's maturity table
// against the debt line, or an interest bill with no debt figure), each with the label and the
// short posture its surfaces print; the other is the $100M rule, whose wording each surface keeps.
export function debtCaveat(company) {
  const L = company?.lines || {};
  const $ = (v) => fmtMoney(v, company?.currency || "USD");
  const fy = company?.fy != null ? `FY${company.fy} ` : "";
  if (debtShortOfMaturities(L)) {
    return L.totalDebt > 0
      ? { unrecorded: true, label: "Debt line short of maturities", posture: "debt line short of the filing's maturity table", fact: `the ${fy}debt note lists ${$(L.debtMaturities)} of principal coming due and the record's debt line reads ${$(L.totalDebt)}` }
      : { unrecorded: true, label: "Debt unknown, not none", posture: "debt maturities filed, no debt figure on record", fact: `the ${fy}debt note lists ${$(L.debtMaturities)} of principal coming due and the record holds no debt figure for the year` };
  }
  if (debtUnknownAtYearEnd(company)) {
    return { unrecorded: true, label: "Debt unknown, not none", posture: "interest paid, no debt figure on record", fact: `${fy}interest expense was ${$(L.interestExpense)} and the record holds no debt figure for the year` };
  }
  return debtReliable(L) ? null : { unrecorded: false, fact: null };
}

// A tile that rests on the debt line, withheld. `legacy` is the tile's wording under the $100M
// rule; `what` names what is withheld where the debt is unrecorded.
function debtWithheld(c, { label, legacy, what }) {
  const cv = debtCaveat(c);
  if (!cv) return null;
  return cv.unrecorded
    ? { value: "—", formula: "", tone: "none", label: cv.label, note: `${cv.fact[0].toUpperCase()}${cv.fact.slice(1)}, so ${what}.` }
    : { value: "—", formula: "", tone: "none", label, note: legacy };
}

// Whether the operating-income line is a meaningful read of earning power. The US pool
// always reports one, so it is trusted there. The Japanese pool includes the trading
// houses and other holding companies that earn mostly through equity-method affiliates:
// their operating line sits far below net income (or runs negative against a solid profit),
// so an operating margin, ROIC or interest-coverage built on it would mislead. We detect
// that signature and route those names to return on equity instead, never inventing a
// number. Scoped to JP so it can never misfire on a US name (Berkshire's operating income
// is the figure Buffett says to trust; its net income is the noisy one).
export function oiReliable(c) {
  if (c?.market !== "JP") return true;
  const L = c?.lines || {};
  const oi = L.operatingIncome, ni = L.netIncome;
  if (oi == null) return false;
  if (ni != null && ni > 0 && oi < ni * 0.4) return false; // affiliates dwarf the operating line
  return true;
}

// The pieces of a year's return on invested capital — the operating profit, the tax rate it bears and
// the capital it is earned on — shared by the as-filed figure and the lease-adjusted one below, so the
// two can never drift apart on a guard. Null when the year cannot be read honestly at all.
function roicParts(L) {
  if (!L) return null;
  const oi = L.operatingIncome, eq = L.stockholdersEquity;
  if (oi == null || eq == null) return null;
  // A debt-light company carries little debt (our capture is thorough), so a null reads as
  // zero rather than disqualifying the ratio, but when interest proves the debt is grossly
  // under-captured the invested-capital base is unknowable, so we decline the figure.
  if (!debtReliable(L)) return null;
  const debt = L.totalDebt || 0;
  const invested = debt + eq - (L.cashAndEquivalents || 0);
  const tax = L.incomeTaxExpense, ni = L.netIncome;
  // The numerator is the after-tax operating profit available to ALL capital. The operating line
  // should exceed pretax income by roughly the interest bill (interest being debt's share of the
  // return); when, NET of a known interest bill, it still exceeds pretax by far more, large
  // non-operating charges (impairments, pension, equity-method losses) sit below the operating line,
  // so it overstates what the capital earned — decline rather than print an inflated figure (Alcoa:
  // a ~48% print on a true ~16% return). Only when interest is actually tagged: with interest
  // unknown we cannot tell a real interest gap from a non-operating one, so we leave it alone.
  const pretax = ni != null && tax != null ? ni + tax : null;
  const ie = L.interestExpense;
  if (pretax != null && ie != null && ie > 0 && oi > 0 && oi - Math.abs(ie) > pretax * 1.5) return null;
  let t = 0.21;
  if (tax != null && ni != null && ni + tax > 0) t = Math.min(Math.max(tax / (ni + tax), 0), 0.5);
  return { oi, t, invested };
}

export function roicValue(L) {
  const p = roicParts(L);
  if (!p || p.invested <= 0) return null;
  const r = (p.oi * (1 - p.t)) / p.invested;
  // When invested capital is a thin sliver — a distributor running on negative working capital, or a
  // company whose buybacks have driven equity near zero — the denominator is unstable and the ratio
  // explodes into a figure no owner could underwrite (McKesson printing ~230%, not a real return on
  // capital). Decline it; the asset-light story still shows in the margins. A genuinely high-return
  // franchise (Apple, Mastercard) tops out well under this, on a base that is a real fraction of sales.
  if (r > 1.0 && (!L.revenue || p.invested < 0.06 * L.revenue)) return null;
  return r;
}

// A year's return for a read across companies (peer tables, grouping columns, the compare card):
// withheld for every year when the record's debt line is not trusted, exactly as the company's own
// ten-year table withholds the row, so no surface prints a return the company page refuses (Westlake
// Chemical Partners printed 147% on its grouping row with $400M of loans unread; Textron 17%).
// US pool only for now. Elsewhere the $100M interest floor in debtReliable is applied to the home
// currency, so it fires on ¥210M of interest at Nintendo, and spreading that verdict to more
// surfaces would spread the error; those pools keep the per-year reading they had.
export function roicOfRecord(L, company) {
  return company && company.market == null && !debtTrusted(company) ? null : roicValue(L);
}

// ---- ROIC with operating leases counted as capital ----
// A store, an aircraft or a warehouse rented on a long lease is capital the business runs on,
// financed by the landlord instead of a lender. US GAAP has put the obligation on the balance sheet
// since 2019 (ASC 842) but keeps it out of debt, and keeps the whole rent — the financing cost
// inside it included — in operating expenses. A return on debt-plus-equity therefore leaves the
// leased capital out of the denominator: Chipotle reads 60% on $2.5B of capital while running on a
// further $5.1B of leased restaurants. The adjustment is the one the rating agencies make:
//   capital  + the operating lease liability (the present value the filing itself reports)
//   profit   + the interest inside the rent (liability × the discount rate the filing discloses)
// Depreciation of the leased asset stays an operating cost, exactly as it would for an owned one.
// Finance leases are left as filed: their interest is already below the operating line, and many
// filers already carry the liability inside debt.

// The implied-rate band. A schedule's implied rate stands in for a disclosed one only inside the
// range disclosed rates themselves occupy: among the 417 lease-heavy pool filers that disclose one,
// the rate runs 3.1%–13.0% from the 1st to the 99th percentile (2.4%–15.0% at the extremes). An
// implied rate outside 2%–15% is a schedule whose buckets and liability describe different scopes.
const IMPLIED_RATE_BAND = [0.02, 0.15];

// The lease terms for one year's lines: the liability and the rate to charge on it, with the basis
// of the rate named so the page can say where it came from.
//   liability — the year's own stored line. A record extracted before that line existed has none,
//               and for its anchor year the reconciled lease ladder stands in. A record that does
//               carry the lines says so (leases.liabilityByYear), and then a year without one was
//               withheld at extraction and the ladder does not overrule that.
//   rate      — the filing's disclosed weighted-average discount rate; failing that, for the anchor
//               year only, the rate its own payment schedule implies, when the schedule ties to
//               the liability being charged.
// Null when either is missing — a lease-adjusted figure on a guessed rate is not offered — and
// null when the liability fails the scale wall (leases.mjs).
export function operatingLeaseTerms(L, company) {
  if (!L) return null;
  const isAnchor = !!company && (L === company.lines || (Array.isArray(company.history) && company.history.some((h) => h?.lines === L && h.fy === company.fy)));
  const ladder = isAnchor ? company?.leases?.operating ?? null : null;
  const byYear = company?.leases?.liabilityByYear === true;
  const liability = L.operatingLeaseLiability > 0 ? L.operatingLeaseLiability : !byYear && ladder?.liability > 0 ? ladder.liability : null;
  if (liability == null || !leaseScaleOk(liability, { totalAssets: L.totalAssets, rouAsset: L.operatingLeaseAsset })) return null;
  const filed = leaseRateOf(L.operatingLeaseDiscountRate);
  if (filed != null) return { liability, rate: filed, rateBasis: "filed" };
  if (!ladder || !(ladder.liability > 0)) return null;
  // The schedule speaks for a rate only when it ties to the liability being charged.
  if (Math.abs(ladder.liability - liability) > Math.max(0.01 * liability, 2e6)) return null;
  const implied = impliedLeaseRate(ladder);
  return implied != null && implied >= IMPLIED_RATE_BAND[0] && implied <= IMPLIED_RATE_BAND[1] ? { liability, rate: implied, rateBasis: "schedule" } : null;
}

// ROIC with the operating lease liability counted as capital and the interest inside the rent
// counted as profit. Same guards as roicValue, applied to the fuller base — including the thin-
// sliver guard in both directions, since a base that only turns positive on a small lease book can
// print an absurd negative as easily as an absurd positive.
export function roicWithLeasesValue(L, company) {
  const p = roicParts(L);
  const lease = p ? operatingLeaseTerms(L, company) : null;
  if (!lease) return null;
  const invested = p.invested + lease.liability;
  if (invested <= 0) return null;
  const r = ((p.oi + lease.liability * lease.rate) * (1 - p.t)) / invested;
  if (Math.abs(r) > 1.0 && (!L.revenue || invested < 0.06 * L.revenue)) return null;
  return r;
}

// How much of the capital the business runs on is leased: the operating lease liability as a
// share of invested capital with that liability counted in. Null where the base is not positive.
export function leaseShareOfCapital(L, company) {
  const p = roicParts(L);
  const lease = p ? operatingLeaseTerms(L, company) : null;
  if (!lease) return null;
  const invested = p.invested + lease.liability;
  return invested > 0 ? lease.liability / invested : null;
}

// WHERE THE LEASE-ADJUSTED FIGURE IS SHOWN. For most companies leases are a rounding error in
// capital — 4% at the median non-financial pool filer — and a second ROIC that repeats the first
// is noise. The figure earns its place where the leases are at least a tenth of the capital the
// business runs on (429 of 1,699 measurable non-financial filers on FY2025 figures), read on the
// latest year. Financials and the affiliate-earners whose operating line is not their earning
// power are out for the same reasons the plain figure is.
export const LEASE_CAPITAL_FLOOR = 0.1;
export function leaseHeavy(company) {
  if (!company || financialKind(company) || !oiReliable(company)) return false;
  const share = leaseShareOfCapital(company.lines || {}, company);
  return share != null && share >= LEASE_CAPITAL_FLOOR;
}

// The scorecard tile. Headlines the median across the years that carry lease terms once there are
// three of them, the latest year until then, and always sets the figure beside the as-filed one
// read on the SAME years — the plain tile above headlines a median over the whole record, which
// for most filers reaches back before leases were on the balance sheet at all, and a lease-
// adjusted 2025 beside an as-filed 2014–2025 median would compare two different things.
//
// Offered only where there is a return to report. When the figure is at or below zero in the
// latest year and across the record, operating profit does not cover even the interest inside the
// rent; the as-filed tile above is then negative too, or has no base to stand on (the adjustment
// only ever adds profit and capital), and a second negative beside it says nothing the first has
// not. Of the 413 lease-heavy filers with a figure on FY2025 data, 128 are in that position.
//
// leaseAdjustedRecord is that rule, shared by the tile and the ten-year row so the two cannot part:
// the years of the record that carry a lease-adjusted figure (each beside its as-filed twin), the
// latest year's, the headline — the median once there are three years, the latest year until then
// — and `toReport`, whether there is a return to show. The row once ran on lease share alone and
// filled with the losses of companies that had no tile: rehearsed on the pool's 10-K facts, 104 of
// 446 rows, 85 of their cells below -100% and Atomera's reading -55,505%. The row does not need the
// latest year the tile's arithmetic does, so four records keep a row without a tile (Chewy, whose
// latest year is withheld on capital under 6% of revenue, shows 28%, 4% and 78% before it).
const medianOf = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export function leaseAdjustedRecord(c) {
  // No figure where the as-filed tile above is withheld on the debt line: the capital here is that
  // capital plus the leases.
  if (!leaseHeavy(c) || debtCaveat(c)) return null;
  const latest = roicWithLeasesValue(c.lines || {}, c);
  const years = (Array.isArray(c.history) ? c.history : []).slice(-12)
    .map((h) => ({ fy: h.fy, adj: roicWithLeasesValue(h?.lines, c), plain: roicValue(h?.lines) }))
    .filter((y) => y.adj != null && Number.isFinite(y.adj));
  const cycle = years.length >= 3;
  const headline = cycle ? medianOf(years.map((y) => y.adj)) : latest;
  return { years, cycle, latest, headline, toReport: headline > 0 || latest > 0 };
}
export function roicWithLeases(c) {
  const rec = leaseAdjustedRecord(c);
  if (!rec || !rec.toReport) return null;
  const $ = (v) => fmtMoney(v, c?.currency || "USD");
  const pct = wholePct;
  const L = c.lines || {};
  const p = roicParts(L);
  const lease = p ? operatingLeaseTerms(L, c) : null;
  const { years, cycle, latest, headline: j } = rec;
  // The tile shows the latest year's arithmetic, so it needs that year; the row does not.
  if (!p || !lease || latest == null) return null;
  const plains = years.map((y) => y.plain).filter((v) => v != null && Number.isFinite(v));
  const plainLatest = roicValue(L);
  const plain = cycle ? (plains.length >= 3 ? medianOf(plains) : null) : plainLatest;
  const interest = lease.liability * lease.rate;
  const invested = p.invested + lease.liability;
  const nopat = (p.oi + interest) * (1 - p.t);
  // The as-filed base is "thin" in roicValue's sense: positive, but under 6% of the year's revenue.
  const thin = p.invested > 0 && L.revenue > 0 && p.invested < 0.06 * L.revenue;
  const finance = leaseLadders(c).finance?.liability ?? null;
  const first = cycle ? years[0].fy : null, last = cycle ? years[years.length - 1].fy : null;
  const sameYears = cycle ? (plains.length === years.length ? `the same ${years.length} years` : `${plains.length} of the same ${years.length} years`) : `FY${c.fy}`;
  const arithmetic = `NOPAT ${$(nopat)} incl. ${$(interest * (1 - p.t))} of after-tax lease interest ÷ capital ${$(invested)} incl. ${$(lease.liability)} of operating leases`;
  return {
    value: pct(j),
    formula: cycle
      ? `${years.length}-yr median FY${first}–FY${last}, range ${span(pct(Math.min(...years.map((y) => y.adj))), pct(Math.max(...years.map((y) => y.adj))))}; ${pct(latest)} latest = ${arithmetic}`
      : `FY${c.fy}: ${arithmetic}`,
    tone: j < 0.08 ? "warn" : j < 0.15 ? "ok" : "good",
    label: plain != null ? `${pct(plain)} on debt and equity alone, ${sameYears}` : `No figure on debt and equity alone, ${cycle ? `FY${first}–FY${last}` : `FY${c.fy}`}`,
    // The latest year's arithmetic in the company's own figures: the leases against the rest of the
    // capital, why the as-filed base carries no ratio of its own where it does not, the rate charged
    // and where it came from, and the finance leases this figure leaves where the filing put them.
    note: (p.invested > 0
      ? `In FY${c.fy} operating leases are ${$(lease.liability)}, ${pct(lease.liability / invested)} of the ${$(invested)} of capital counted here; debt and equity net of cash are the other ${$(p.invested)}`
        + (plainLatest == null && thin ? ", under 6% of revenue, so no return on that base alone is computed. " : ". ")
      : `In FY${c.fy} operating leases are ${$(lease.liability)}; debt and equity net of cash come to ${$(p.invested)}, so no return on that base alone is computed, and the capital counted here is ${$(invested)}. `)
      + `Lease interest of ${$(interest)} is that liability at ${(lease.rate * 100).toFixed(1)}%, ${lease.rateBasis === "filed" ? "the weighted-average discount rate the filing discloses" : "the rate the filing's own payment schedule implies"}.`
      + (finance > 0 ? ` Finance leases of ${$(finance)} are left as filed.` : ""),
  };
}

export function operatingMargin(L) {
  if (!revenueIsScale(L)) return null; // revenue under a tenth of what the business spent
  return L && L.operatingIncome != null && L.revenue ? L.operatingIncome / L.revenue : null;
}

// IS REVENUE THIS BUSINESS'S SCALE? A per-revenue ratio divides by revenue, so it only describes a
// business whose revenue is what the business runs on. A clinical-stage biotech with $2.1M of
// licensing revenue and $292M of costs has an operating margin of minus 13,907%. The arithmetic is
// correct and the figure describes nothing: it is a statement about a denominator, not about a
// company. Owner ruling, 2026-07-27 — withhold the rate and let the dollars speak, which the record
// table already does.
//
// THE THRESHOLD IS MEASURED, NOT CHOSEN, and the data separated itself. Across 32,829 company-years,
// revenue as a share of what the business spent (revenue less operating income): the years carrying a
// ratio beyond 1,000% top out at 0.0909, and ordinary years — an operating margin inside plus or
// minus 100% — begin at 0.5644 at their first percentile. There is a clear gap between the two
// populations and nothing lives in it. A cut at one tenth catches 784 of 784 absurd years and costs
// ZERO ordinary years, so this is a rule the pool drew rather than one imposed on it.
//
// This is the discipline the grouping tables already applied through oiReliable() and the company
// page never received, which is why 808 company pages carried such a figure against 35 grouping
// pages. Gross margin was the only guarded ratio on the site and is the only one with none.
export function revenueIsScale(L) {
  if (!L || !(L.revenue > 0)) return true; // nothing to judge on
  if (L.operatingIncome != null) {
    const spent = L.revenue - L.operatingIncome;
    if (!(spent > 0)) return true; // spent nothing measurable; not the case this guards
    return L.revenue / spent >= 0.1;
  }
  // NO OPERATING INCOME TAGGED — the first anchor's blind spot, and how Lyell Immunopharma printed
  // an owner-earnings margin of minus 418,900%: the gate had nothing to judge on and passed it
  // through. The second witness is the cash the business actually ran on that year — operating cash
  // flow plus capital spending, same period, present whenever an owner-earnings margin computes at
  // all. Measured over the 193 null-operating-income company-years: the absurd years top out at
  // 0.0587 and ordinary years begin at 0.6652, so the pool separates again, at the SAME tenth used
  // above — one rule, two witnesses, both drawn by the data. 9 of 9 caught, 0 ordinary years lost.
  const cash = Math.abs(L.cashFromOps ?? 0) + Math.abs(L.capex ?? 0);
  if (!(cash > 0)) return true; // no second witness either; nothing to judge on
  return L.revenue / cash >= 0.1;
}

// Gross margin, with an arithmetic sanity check: it can never sit below the operating margin
// (operating profit is gross profit less operating costs, which are not negative). When it computes
// below — a cost-of-revenue line mis-tagged, printing a negative gross beside a healthy operating
// margin, as GE's does — the cost figure is wrong, so withhold rather than render an impossible number.
export function grossMargin(L) {
  // GATE D (record-table survey Build 6): where the filer tagged its own GrossProfit subtotal and
  // the cost ladder is dark, the filed subtraction lights the margin — the fetcher's arbiter has
  // already withheld the years where the two disagree unexplained, so a lone grossProfit here is
  // either the only figure the filer gave or the survivor of that arbitration. The impossibility
  // guards stay: a margin above 100% means the subtotal was paired with the wrong top line.
  if (L?.grossProfit != null && L.revenue && L.costOfRevenue == null) {
    const gm = L.grossProfit / L.revenue;
    return gm > 1.001 || gm < -1 ? null : gm;
  }
  if (!L || !L.revenue || L.costOfRevenue == null) return null;
  // A COST OF REVENUE UNDER A HUNDREDTH OF REVENUE IS A FRAGMENT, NOT A TOTAL. The fetcher has
  // applied this floor to the record's own years since the CenterPoint case (a utility that buys
  // fuel, tagging $4M against $9,337M and printing a 100% gross margin), but it never reached the
  // TRAILING-TWELVE-MONTHS block: fetchFundamentals wrote the guarded value to rec.ttm.costOfRevenue
  // while the figures live at rec.ttm.lines.costOfRevenue, so the assignment landed on a property
  // nothing reads and the raw fragment shipped. Oracle carried $2,057M — an element it abandoned in
  // 2011 — against $67.4B of revenue, printing a 96.9% gross margin on its compare card and into the
  // Almanac's census median. 167 records were above 90%, one of them (GPGI) at 195.8%, which requires
  // a negative cost of sales.
  //
  // The floor belongs HERE as well as in the fetcher. A function that turns a cost line into a margin
  // is the right place to refuse a cost line that cannot be one, and putting it here fixes every
  // surface against the data already on disk rather than waiting on the next full refetch. A negative
  // cost line fails the same test, which is why 195.8% goes with it.
  if (L.costOfRevenue / L.revenue < 0.01) return null;
  const gm = 1 - L.costOfRevenue / L.revenue;
  const om = L.operatingIncome != null ? L.operatingIncome / L.revenue : null;
  if (om != null && gm < om - 0.01) return null;
  // A backstop for years that carry no operating income to check against: a gross margin below −100%
  // (cost of revenue more than double the top line) is never real — it means the cost line was
  // mis-tagged or the top line understated (Archer-Daniels printed −201%, Bunge −295%). Withhold it.
  if (gm < -1) return null;
  // The same impossibility on the high side: an inventory-intensive goods business holding 15%+ of its
  // revenue in inventory has a real, large cost of goods, so a near-100% gross margin means the cost
  // line was mis-tagged near zero (Caterpillar's 2022+ printed 100% on $18B of inventory). Withhold it
  // the way the negative side is withheld. A genuinely high-margin business — software, a drug — carries
  // only token inventory and reads through untouched.
  if (gm >= 0.92 && L.inventory != null && L.inventory > L.revenue * 0.15) return null;
  return gm;
}

// The single-year grossMargin() above can't see the record, so it can't catch the other cost-of-revenue
// mis-tag: a company whose gross margin SWINGS between a clearly moderate year (under ~60%) and a
// near-total one (≥85%). A real business holds a roughly steady gross margin — it does not go from 16%
// to 95% and back — so the near-total years are a captured-near-zero cost line, an impossible ~100%
// margin (an auto dealer, a distributor, a utility reading 100% one year and 20% the next). A genuinely
// high-margin business — software, a drug — holds a stable high margin and never dips to a moderate year,
// so it is never caught. These two helpers let the record table, the vital-signs strip and the
// believability gate withhold the same corrupt cells from a series the per-year function can't judge.
function grossMarginRecord(company) {
  return (company?.history || [])
    .filter((h) => h?.lines)
    .map((h) => ({ fy: h.fy, gm: grossMargin(h.lines), filed: h.lines.grossProfit != null }))
    .filter((r) => r.gm != null);
}

// The gross-profit dollar row (record-table survey Build 6): the filed subtotal where the filer
// gave one, revenue less the cost line otherwise — but only in a year whose margin passed the
// gates above, so the dollar figure can never print where the ratio was refused.
export function grossProfitAbs(L) {
  const gm = grossMargin(L);
  if (gm == null) return null;
  return L.grossProfit != null ? L.grossProfit : L.revenue - L.costOfRevenue;
}
export function grossMarginSwings(company) {
  const ser = grossMarginRecord(company);
  return ser.length >= 3 && Math.min(...ser.map((r) => r.gm)) < 0.6;
}
// True when a gross-margin reading sits anomalously high against a record that already dips to a
// moderate year — the cost-of-revenue-captured-near-zero artifact. A sticky cost structure does not
// double overnight, so a year at least twice the record's median and 25+ points above it (or simply
// near-total, ≥85%) is a tagging error, not a real jump. Keying off the full-series median tells a
// temporary spike (a minority of years; the median stays low, so the spike is flagged — Worthington's
// 81%, AAR's 50%) from a genuine step-up (the new level becomes the majority, the median rises with
// it, nothing is flagged). Shared so the record table can judge a TTM cell, which carries no fiscal
// year to look up, by exactly the same rule as the dated years.
export function gmCorrupt(gm, company) {
  if (gm == null || !grossMarginSwings(company)) return false;
  const ms = grossMarginRecord(company).map((r) => r.gm).sort((a, b) => a - b);
  const med = ms[Math.floor(ms.length / 2)];
  return gm >= 0.85 || (med != null && gm >= med * 2 && gm >= med + 0.25);
}
export function corruptGrossMarginYears(company) {
  if (!grossMarginSwings(company)) return new Set();
  // A year whose margin comes from the filer's own GrossProfit subtotal is never an artifact of a
  // captured-near-zero cost line — the swing test exists to catch that mis-tag, and a filed
  // subtotal cannot commit it. Only derived years can be convicted.
  return new Set(grossMarginRecord(company).filter((r) => !r.filed && gmCorrupt(r.gm, company)).map((r) => r.fy));
}

export function ownerEarningsMargin(L, company) {
  if (!L || L.cashFromOps == null || L.capex == null || !L.revenue) return null;
  if (!revenueIsScale(L)) return null; // a rate per dollar of revenue, where revenue is not the scale
  // Buffett's owner earnings: operating cash less maintenance capex, not total capex (which would be
  // free cash flow), less stock comp (ownerEarningsAbs, the one definition). `company` carries the
  // record the growth test and the stock comp basis need; without it we fall back to total capex and
  // deduct what the lines carry, so a stray call can never read higher than free cash flow.
  if (!company) return (L.cashFromOps - Math.abs(L.capex) - (stockCompOf(L) ?? 0)) / L.revenue;
  const oe = ownerEarningsAbs(L, company);
  return oe == null ? null : oe / L.revenue;
}

// The through-cycle reading of a per-year metric: its median across the record (up to the ~10 years
// of history we hold). Graham and Buffett judge a business on its normalized record, not one peak or
// trough year ("average out the good and bad years"), and a full cycle for a cyclical runs longer
// than five years, so we take the whole record — the same window the durability read and the
// business brief already use, so the page agrees with itself. Median, not mean, so a single freak
// year doesn't drag the read. Null below three years, where the caller falls back to the latest year.
export function throughCycle(company, metricFn, n = 12) {
  const hist = Array.isArray(company?.history) ? company.history : [];
  const vals = hist.map((h) => metricFn(h?.lines)).filter((v) => v != null && Number.isFinite(v));
  if (vals.length < 3) return null;
  const recent = vals.slice(-n);
  const sorted = [...recent].sort((a, b) => a - b);
  // The true median, averaging the two middle years on an even-length record. This used to take the
  // lower of the two, which is a defensible convention on its own and indefensible alongside
  // peers.mjs, which averages them: the grouping table and the peer table both printed "median over
  // the record" and, for any company with an even number of readable years, printed different
  // numbers for it. One concept must have one definition, and the standard one wins.
  const m = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
  return { median, n: recent.length, lo: sorted[0], hi: sorted[sorted.length - 1] };
}

// The same reading, WITHOUT the three-year floor, plus the count of years it was read on.
//
// throughCycle above returns null under three readable years, on the reasoning that one year dressed
// as a level is a lie. That is right about the label and wrong about the figure: a two-year-old filer
// has a real record, just a short one, and blanking it tells the reader nothing where saying "two
// years" tells them everything. Owner ruling, 2026-07-27: normalized figures where we can, single
// years where we must, and the surface says which.
//
// The count is not decoration. It is what makes the header true — a table whose note claims every
// figure is a through-cycle median is making a false claim on any cell built from one year, and 3,720
// peer-table cells across 1,127 pages were exactly that. Callers print `years` wherever it is under
// three.
//
// Same 12-year window as throughCycle, deliberately: the two must never disagree on a company with a
// long record, and they are the same function above that floor.
// `of` is how many years the record HOLDS, against the `years` that were readable. The difference
// matters more than it looks. Cigna's return on tangible equity read 27.6% off two years out of ten,
// because its tangible equity went negative in 2018 and never came back — so the figure described a
// company that stopped existing when Express Scripts was bought, printed beside a Tangible equity
// cell reading minus $31.8B. The readable years are not a sample of the record; they are a selection,
// and the reason a year is missing is often the most important fact on the row. A caller that prints
// a figure read on three of ten years without saying so is making a normalized claim it has not
// earned, which is why both counts travel.
export function recordMedian(company, metricFn, n = 12) {
  const hist = Array.isArray(company?.history) ? company.history : [];
  const vals = hist.map((h) => metricFn(h?.lines || {}, company)).filter((v) => v != null && Number.isFinite(v));
  if (!vals.length) {
    // No readable history at all. The latest figures still describe a year of the business, so they
    // are read as the one-year record they are rather than discarded.
    const latest = metricFn(company?.lines || {}, company);
    return latest != null && Number.isFinite(latest) ? { value: latest, years: 1, of: 1 } : null;
  }
  const recent = vals.slice(-n);
  const sorted = [...recent].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return {
    value: sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2,
    years: recent.length,
    of: Math.min(hist.length, n) || recent.length,
  };
}

// Whether a reading has to say what it rests on: too short to normalize at all (under three years),
// or read on under half a record it could have been read across. Both are the same failure to a
// reader — a figure that looks like a level and is not one — so both carry the count.
// A range as text: a dash between two figures, "to" where either is negative ("-156%–-52%" reads as noise).
const span = (lo, hi) => (/^[-−(]/.test(lo) || /^[-−(]/.test(hi) ? `${lo} to ${hi}` : `${lo}–${hi}`);

export function shortRecord(r) {
  return !!r && r.years != null && (r.years < 3 || (r.of != null && r.years * 2 < r.of));
}

// THE FLOW-CHECK RECORD FALLBACK (utilities desk survey, 2026-07-28). Thirty-two of the
// thirty-seven desk scorecard checks read company.lines — the latest fiscal year — beside a
// ten-year record. For a STOCK check (a capital ratio, the held-to-maturity marks) that is right:
// the question is about today. For a FLOW check (charge-offs, reserve development, a combined
// ratio) the record is the point, and the latest year is often the one still missing — Bank7's
// charge-offs read "Not enough data" while its record held $16.5M (2023) and $1.8M (2024). This
// walks the record newest-first and returns the most recent year the read answers, with the fiscal
// year attached, so a surface can say "last reported FY2024" instead of lying in either direction.
// `read` returns null for a year it cannot answer; anything else is the answer. Capped at
// `maxLagYears` behind the record's own latest year — a decade-old flow resurrected as the headline
// would be the opposite failure, so beyond the cap the surface withholds and says the record is old.
export function latestReported(company, read, maxLagYears = 3) {
  const latestFy = company?.fy ?? null;
  const rows = [
    { L: company?.lines, fy: latestFy },
    ...[...(company?.history || [])].reverse().map((h) => ({ L: h?.lines, fy: h?.fy ?? null })),
  ];
  for (const r of rows) {
    if (!r.L) continue;
    const v = read(r.L);
    if (v == null) continue;
    if (latestFy != null && r.fy != null && latestFy - r.fy > maxLagYears) return null;
    return { value: v, fy: r.fy, isLatest: r.fy != null && r.fy === latestFy };
  }
  return null;
}

// Read a yearly series the way an owner does — through the cycle, not on the endpoints. The single-year
// reporting calendar is an accident of accounting that GBM look through, so "this year's margin vs the
// one ten years ago" is a trap: a lone trough, a peak, or a one-off charge at either endpoint can make
// a flat business look like it's falling apart (or the reverse). Instead this compares the AVERAGE of the
// early years to the AVERAGE of the recent years, with the smoothing window adapting to how much record
// exists, and reports the through-cycle MEDIAN as the representative level. It also separates a cyclical
// dip — the recent average dragged down by a trough year the latest year has already climbed back out of
// — from a structural drift, where the level itself has moved and stayed.
//
// `values` are chronological (oldest→newest); nulls are dropped. `band` is the change, in the series'
// own units, below which the trend reads flat (e.g. 0.02 for a two-point margin move). Returns null when
// the record is too short to normalize at all (under three years); returns a level with a null direction
// when there's enough to state a level but too little (under four years) to call a trend without leaning
// on the very endpoints this exists to avoid. Window adapts: 3-year ends on a decade, down to 2 on a
// half-decade, never overlapping.
export function normalizedTrend(values, { band = 0.02, maxWindow = 3 } = {}) {
  const v = (values || []).filter((x) => x != null && Number.isFinite(x));
  if (v.length < 3) return null;
  const n = v.length;
  const sorted = [...v].sort((a, b) => a - b);
  const level = sorted[Math.floor((n - 1) / 2)]; // through-cycle median: where the metric actually runs
  const w = Math.min(maxWindow, Math.floor(n / 2)); // non-overlapping smoothed ends, sized to the record
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const early = mean(v.slice(0, w)), recent = mean(v.slice(-w)), latest = v[n - 1];
  const delta = recent - early;
  let direction = null, cyclical = false;
  if (n >= 4) { // four years buys two non-overlapping ends; below that, a level only, never endpoints
    // Material move: meaningful in absolute points OR as a fraction of where the metric runs. A fat
    // margin drifting a single point isn't over-read; a thin margin that halves — small in points, large
    // in truth — isn't dismissed as "steady". The absolute floor stops a near-zero level (3 bps → 9 bps)
    // from reading as a "tripling".
    const aLevel = Math.abs(level);
    const material = Math.abs(delta) >= band || (aLevel > band && Math.abs(delta) >= aLevel * 0.2);
    if (!material) direction = "flat";
    else if (delta > 0) direction = "up";
    else {
      // a recent-average drop the latest year has already recovered from is a trough dragging the window,
      // not a one-way slide — name it cyclical and read across the cycle, don't cry decline. Recovery is
      // judged relative to the early level, so a thin margin isn't called "recovered" merely because
      // everything sits within a couple of points of everything else.
      const recovered = early > 0 ? latest >= early * 0.9 : latest >= early - band;
      if (recovered) { direction = "flat"; cyclical = true; }
      else direction = "down";
    }
  }
  return { n, window: w, level, early, recent, latest, delta, direction, cyclical };
}

// (The former durability() export was removed: it was dead code, and being the one consumer of
// roicValue() that did not re-apply the oiReliable/financial-kind gate the rendered surfaces use,
// it was also the only place a Japanese trading house's meaningless operating line could have
// produced a ROIC. The live read is moatReport() in durability.mjs.)

// Assemble the panel, grouped into the two questions Graham and Buffett asked.
export function buildScorecard(company) {
  const $ = (v) => fmtMoney(v, company?.currency || "USD");
  const cov = coverage(company);
  const covV = coverageVerdict(cov);
  const coverageCheck = {
    title: "Can it pay its interest?",
    concept: "interest-coverage",
    value: cov?.ratio != null ? `${cov.ratio.toFixed(1)}×` : "—",
    // No operating income on record leaves nothing to say about the interest: the tile then carries
    // its "not found" note alone, never "little or no interest" beside an interest bill.
    formula: !cov || cov.notMeaningful || cov.untagged ? "" : !cov.noBurden ? `Operating income ${$(cov.oi)} ÷ interest expense ${$(cov.interest)}` : "Little or no interest expense reported",
    tone: covV.tone,
    label: covV.label,
    note: covV.note,
  };

  const wrap = (title, concept, result) =>
    result
      ? { title, concept, ...result }
      : { title, concept, value: "—", formula: "", tone: "none", label: "Not enough data", note: "" };

  // Capex is always shown: the AI build-out is turning historically asset-light names (cloud,
  // search, social) into heavy spenders, and that shift is exactly what an owner must see.
  const cashUseChecks = [
    wrap("Where do the earnings go?", "incremental-roic", capitalAllocation(company)),
    wrap("Investing or harvesting?", null, capexVsDepreciation(company)),
  ];

  // One leverage read, not two adjacent checklist lines, and ONE BASIS in the headline: the net
  // dollar and the net multiple of operating profit, the pair the note narrates. (The old headline
  // paired the net dollar with the GROSS multiple, labeled "gross" — and on a cash-light balance
  // sheet the two multiples display identically, so the note's "versus the gross figure beside it"
  // read as a self-contradiction. The gross multiple now appears in the note, and only when it
  // differs at display precision.)
  const cp = cashPosition(company);
  const lev = leverage(company);
  const netYears = cp && cp.years != null ? ` · ${cp.years.toFixed(1)}× operating profit` : "";
  const debtCheck = cp
    ? { title: "How heavy is the debt, net of cash?", concept: "net-debt", value: `${cp.value}${netYears}`, formula: cp.formula, tone: cp.tone, label: cp.label, note: cp.note }
    : wrap("How heavy is the debt, net of cash?", "net-debt", lev);

  const leaseRoic = roicWithLeases(company);

  return {
    sections: [
      {
        heading: "Will it survive?",
        checks: [
          coverageCheck,
          debtCheck,
          wrap("How long is cash tied up?", "cash-conversion-cycle", cashConversionCycle(company)),
        ],
      },
      {
        heading: "Is it a good business?",
        checks: [
          wrap("Return on invested capital", "roic", roic(company)),
          // Present only where leases are a tenth or more of the capital (leaseHeavy): a tile where
          // it says something, nothing at all where it would only repeat the line above.
          ...(leaseRoic ? [{ title: "ROIC including operating leases", concept: "roic-with-leases", ...leaseRoic }] : []),
          wrap("Owner-earnings margin", "owner-earnings", ownerCash(company)),
          wrap("Are earnings backed by cash?", "free-cash-flow", earningsQuality(company)),
        ],
      },
      {
        heading: "How is the cash used?",
        checks: cashUseChecks,
      },
      // The software desk's section, appended rather than substituted: a subscription business is
      // still an ordinary business, so the general reads above all apply. This adds only what the
      // general scorecard cannot ask — how much of next year is already contracted, what winning
      // a customer costs, and whether the buyback is buying ownership or cancelling the pay
      // packet. Absent for every company that carries none of those figures.
      ...(softwareSection(company) ? [softwareSection(company)] : []),
      // The oil & gas desk's section, appended on the same terms: a producer is still an ordinary
      // business, so everything above applies. This adds only what the general reads cannot ask —
      // how many years of production remain, whether the company replaced what it sold, and how
      // much of "proved" is still a plan. Absent for every company without the ASC 932 schedule.
      ...(oilGasSection(company) ? [oilGasSection(company)] : []),
    ],
  };
}
