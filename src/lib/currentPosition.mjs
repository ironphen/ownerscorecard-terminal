// The Current Position — Value Line's near-term-health box, read instead of merely listed. Works off
// the freshest balance sheet the pipeline captures (company.quarterly), all raw, and derives every
// ratio here so nothing was baked into the data. Pure arithmetic; the page presents it and never
// grades. Withheld for banks/insurers/REITs, whose balance sheets carry no current/non-current split
// and for whom a "current ratio" is meaningless.
import { cashConversionCycle, debtUnknownAtYearEnd } from "./fundamentals.mjs";
import { classify } from "./archetype.mjs";

const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
const sum = (...xs) => { let s = 0, any = false; for (const x of xs) if (num(x) != null) { s += x; any = true; } return any ? s : null; };

// A business that certainly carries inventory: makers and builders (agriculture through
// manufacturing, SIC 0100–3999) and wholesale/retail trade (5000–5999); for a filer without a SIC
// code, a cost-of-goods line dominating revenue is the fallback signal. Mirrors the gate
// cashConversionCycle uses in fundamentals.mjs, so the two reads treat an untagged inventory line
// the same way: as missing data on a goods business, never as zero.
function carriesInventory(c) {
  const s = parseInt(c?.sic, 10);
  if (!Number.isNaN(s)) return (s >= 100 && s < 4000) || (s >= 5000 && s < 6000);
  const L = c?.lines || {};
  return L.costOfRevenue != null && L.revenue > 0 && L.costOfRevenue / L.revenue >= 0.6;
}

export function currentPosition(company) {
  const q = company?.quarterly;
  const b = q?.balance;
  if (!b) return null;
  const ca = num(b.currentAssets), cl = num(b.currentLiabilities);
  // No current/non-current split (a bank, insurer or REIT presents its balance sheet differently):
  // withhold rather than invent a ratio that means nothing.
  if (ca == null || cl == null) return null;

  const cashLike = sum(b.cash, b.shortTermInvestments) ?? 0;
  const inventory = num(b.inventory);

  // The liquidity ladder, loosest to strictest: everything, then drop inventory, then cash only.
  // The quick ratio's whole point is subtracting inventory — so an UNTAGGED inventory line on a
  // goods business (a department store's quarterly balance often carries none) is missing data,
  // not zero: subtracted as zero, the "stricter" ratio silently equals the current ratio. There
  // it is withheld; a services filer keeps it, since its inventory genuinely rounds to zero.
  const invUntagged = inventory == null && carriesInventory(company);
  const currentRatio = cl > 0 ? ca / cl : null;
  const quickRatio = cl > 0 && !invUntagged ? (ca - (inventory ?? 0)) / cl : null;
  const cashRatio = cl > 0 ? cashLike / cl : null;
  const workingCapital = ca - cl;

  // Near-term solvency: can the cash on hand cover the debt actually coming due in the next year?
  const debtDue = num(b.currentDebt);
  const debtDueCovered = debtDue != null && debtDue > 0 ? cashLike >= debtDue : null;

  // Graham's deeper floors. Net current asset value (current assets − ALL liabilities), his net-net
  // liquidation cushion; and tangible book (equity stripped of goodwill and intangibles).
  const totalLiabilities = num(b.totalLiabilities);
  const ncav = totalLiabilities != null ? ca - totalLiabilities : null;
  const equity = num(b.stockholdersEquity);
  const tangibleBook = equity != null ? equity - (num(b.goodwill) ?? 0) - (num(b.intangibleAssets) ?? 0) : null;

  // True leverage: debt plus the operating leases ASC 842 put on the balance sheet (the real
  // obligation for a retailer or airline), set beside the cash that offsets it.
  // A quarter whose balance tags neither debt line used to sum to leases alone, and the tile read
  // "Debt incl. operating leases $1.7B, $1.7B of it operating leases" for Coca-Cola, which carries
  // $41.5B of debt (366 pages, 2026-12-18). The trailing record's debt line stands in only when it
  // sits on this same balance date; otherwise debt is unknown, and an unknown is never summed as zero.
  // A filer whose annual record carries no debt line and almost no interest bill (under $5M) is read
  // as debt-free, so its leases still show as its whole fixed obligation. Not where even a small
  // bill is large against the balance sheet (debtUnknownAtYearEnd): there the debt is unknown.
  const ttmSameDate = company.ttm?.asOf && company.ttm.asOf === q.asOf ? company.ttm.lines || {} : {};
  const A = company.lines || {};
  const recordDebtFree = !(num(A.totalDebt) > 0) && !(num(A.interestExpense) >= 5e6) && !(num(ttmSameDate.interestExpense) >= 5e6) && !debtUnknownAtYearEnd(company);
  // Records fetched after 2026-12-18 carry the quarter's whole debt under its own key, read by the
  // record's one debt reader (src/lib/debt.mjs), so this section totals what the record totals. An
  // older record holds only the two chain lines, summed as before.
  const quarterDebt = "totalDebt" in b ? num(b.totalDebt) : sum(b.currentDebt, b.longTermDebt);
  const totalDebt = quarterDebt ?? num(ttmSameDate.totalDebt) ?? (recordDebtFree ? 0 : null);
  const leases = sum(b.operatingLeaseCurrent, b.operatingLeaseNoncurrent);
  const debtPlusLeases = totalDebt != null ? totalDebt + (leases ?? 0) : null;

  // Payables, pure or combined. Records fetched after 2026-12-18 carry the two concepts under
  // separate keys (quarterPayables in the pipeline). An older record holds whichever concept the
  // ladder reached under the one key. The same-date trailing line is always the pure concept
  // (decomposed where the quarter tagged only the combined one), so a quarterly figure above it is
  // the combined concept, and is named as such rather than shown as accounts payable. Measured on
  // the 2026-12-18 data: of 2,487 same-date pairs, 2,406 are equal, 81 sit above (by 9% to 21x),
  // none below.
  const legacyAp = !("accountsPayableAndAccrued" in b);
  const ttmAp = num(ttmSameDate.accountsPayable);
  const legacyCombined = legacyAp && num(b.accountsPayable) != null && ttmAp != null && ttmAp > 0 && b.accountsPayable > ttmAp * 1.001;
  const apPure = legacyCombined ? null : num(b.accountsPayable);
  const apCombined = legacyCombined ? num(b.accountsPayable) : num(b.accountsPayableAndAccrued);

  // Deferred revenue: cash collected before delivery — float, and a sign customers pre-pay for it.
  const deferredRevenue = sum(b.deferredRevenueCurrent, b.deferredRevenueNoncurrent);

  // Runway, only when the business is genuinely consuming cash: operating cash itself negative, not
  // merely free cash flow. A profitable name that funds heavy growth capex out of operating cash
  // (a utility, an industrial, Amazon) is investing, not burning, so it shows nothing here — the
  // same maintenance-vs-growth-capex distinction owner earnings is careful to draw. When it IS
  // burning, the runway is measured against total free cash flow (the faster, more conservative
  // drain).
  const ttm = company.ttm?.lines || {};
  const fcf = num(ttm.cashFromOps) != null && num(ttm.capex) != null ? ttm.cashFromOps - Math.abs(ttm.capex) : null;
  const burning = num(ttm.cashFromOps) != null && ttm.cashFromOps < -1e6;
  const burnRate = fcf != null && fcf < 0 ? Math.abs(fcf) : (num(ttm.cashFromOps) != null ? Math.abs(ttm.cashFromOps) : null);
  const runwayYears = burning && burnRate && cashLike > 0 ? cashLike / burnRate : null;

  // The liquidity trend across the recent quarters (current ratio + working capital), and the
  // most-recent-quarter revenue momentum versus the same quarter a year earlier.
  const series = (q.series || [])
    .filter((s) => num(s.currentAssets) != null && num(s.currentLiabilities) != null && s.currentLiabilities > 0)
    .map((s) => ({ end: s.end, cr: s.currentAssets / s.currentLiabilities, wc: s.currentAssets - s.currentLiabilities }));

  const revQs = (q.series || []).filter((s) => num(s.revenue) != null);
  let revMomentum = null;
  if (revQs.length >= 2) {
    const latest = revQs[revQs.length - 1];
    const ly = new Date(latest.end); ly.setUTCFullYear(ly.getUTCFullYear() - 1);
    const target = ly.getTime();
    const yearAgo = revQs.find((s) => Math.abs(new Date(s.end).getTime() - target) <= 25 * 86400000);
    if (yearAgo && yearAgo.revenue > 0)
      revMomentum = { end: latest.end, yoY: latest.revenue / yearAgo.revenue - 1, latest: latest.revenue, prior: yearAgo.revenue };
  }

  // The teaching nuance Value Line skips: a current ratio under 1 is usually weakness, but for a
  // business that collects from customers before it pays suppliers it is structural strength — float,
  // not fragility. Two ways to see it: a confirmed negative cash-conversion cycle (the cleanest), or,
  // when that can't be computed (a cash-and-carry retailer like Costco reports almost no receivables),
  // a sub-1 ratio whose near-term liabilities are operating — payables and deferred revenue, not debt.
  const ccc = cashConversionCycle(company);
  const opLiab = (apPure ?? apCombined ?? 0) + (num(b.deferredRevenueCurrent) ?? 0);
  const debtDueShare = cl > 0 && debtDue != null ? debtDue / cl : null;
  // "Structural strength" only when the sub-1 ratio is genuinely customer-funded float — not when it is
  // driven by debt maturities (a refinancing question, not float: a regulated utility, a tower REIT, a
  // debt-financed buildout all show a "negative cycle" the float story misreads) or when the business is
  // itself distressed or unprofitable (negative working capital is then a strain, not the Costco/Amazon
  // advantage). Guards both the cycle and the operating path.
  const overlays = new Set((classify(company).overlays || []).map((o) => o.key));
  const floatEligible = (debtDueShare == null || debtDueShare < 0.25) && !overlays.has("distress") && !overlays.has("unprofitable");
  let floatKind = null;
  if (currentRatio != null && currentRatio < 1 && floatEligible) {
    if (ccc && /Negative/.test(ccc.label || "")) floatKind = "cycle";
    else if (debtDueShare != null && debtDueShare < 0.2 && opLiab >= 0.45 * cl) floatKind = "operating";
  }

  return {
    asOf: q.asOf || null,
    fresh: q.form === "10-Q", // a real quarter newer than the 10-K, vs. the fiscal year-end
    currentAssets: ca, currentLiabilities: cl, cashLike, inventory,
    components: {
      cash: num(b.cash), shortTermInvestments: num(b.shortTermInvestments), receivables: num(b.receivables),
      inventory, accountsPayable: apPure, accountsPayableAndAccrued: apCombined, debtDue,
    },
    currentRatio, quickRatio, cashRatio, workingCapital, invUntagged,
    debtDue, debtDueCovered,
    ncav, tangibleBook, totalDebt, leases, debtPlusLeases, deferredRevenue,
    runwayYears, burning,
    series, revMomentum, floatKind,
    cccLabel: ccc?.label || null,
  };
}
