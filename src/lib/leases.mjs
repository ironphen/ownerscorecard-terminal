// Lease obligations — the maturity ladder of what a business owes on the property, aircraft, stores and
// equipment it leases rather than owns. Since ASC 842 (2019) the lease liability sits on the balance
// sheet, but its SCHEDULE — when the payments come due — lives in the footnote, and the combined
// debt-plus-lease wall an owner actually faces is shown nowhere. Buffett adds leases back to debt to see
// the true fixed-claim schedule; for a retailer, airline or restaurant the lease ladder IS the leverage.
//
// Unlike the debt ladder (recovered from fragile footnote text), the lease buckets are cleanly,
// non-dimensionally tagged in XBRL — one consolidated value per year — so this reads from structured
// data and SELF-RECONCILES: the five annual buckets plus the thereafter bucket sum to the undiscounted
// total the filing reports, and that total less the imputed interest equals the discounted liability on
// the balance sheet. A ladder that doesn't tie out is withheld, never shown — precision over recall, the
// product's governing rule.

// Reconcile one ladder (operating OR finance) from its raw XBRL buckets. All values in whole dollars.
// Returns the validated ladder, or null when the buckets are absent or don't tie out.
export function reconcileLeaseLadder(raw) {
  if (!raw) return null;
  const b = [raw.y1, raw.y2, raw.y3, raw.y4, raw.y5];
  // The core five-year ladder must be present; a missing trailing year reads as zero only when the
  // company genuinely has no payment that year, which the reconciliation below confirms.
  if (b.slice(0, 1).some((v) => v == null)) return null; // no year-one payment tagged → no usable ladder
  const sched = b.map((v) => (v == null ? 0 : v));
  const after = raw.after == null ? 0 : raw.after;
  const sum = sched.reduce((a, c) => a + c, 0) + after;
  if (sum <= 0) return null;
  // Primary reconciliation: the buckets must sum to the undiscounted total the filing states (when it
  // states one). Exact in principle — XBRL rounds to the dollar — so the tolerance is tight.
  const undiscounted = raw.undiscounted == null ? sum : raw.undiscounted;
  const tol = Math.max(2e6, undiscounted * 0.01);
  if (Math.abs(sum - undiscounted) > tol) return null;
  // Secondary: the discounted balance-sheet liability. It is the present value of the same payments, so
  // it can never EXCEED the undiscounted total — when the tagged value does (the OperatingLeaseLiability /
  // FinanceLeaseLiability tag occasionally has a current/noncurrent or period scope that the maturity
  // buckets don't share), the tag is untrustworthy and we fall back to the value the schedule implies:
  // undiscounted less imputed interest. Null only when there's nothing to imply it from.
  const imputed = raw.imputed == null ? null : raw.imputed;
  const computed = imputed != null ? undiscounted - imputed : null;
  let liability = raw.liability;
  if (liability == null || liability > undiscounted * 1.02) liability = computed;
  return { schedule: sched, after, undiscounted: Math.round(undiscounted), imputed, liability: liability == null ? null : Math.round(liability) };
}

// ---- The scale wall ----
// A lease note tagged in the wrong units reconciles perfectly — every bucket, the total and the
// liability are wrong by the same factor — so the ladder's own arithmetic cannot see it. BWX
// Technologies tags its lease note a thousand times too large: a $44.2B operating lease liability
// on a company with $4.3B of total assets, which the page then carried as "$46.2B of fixed claims,
// 96% of them leases". The witnesses of scale sit outside the note, on the face of the balance
// sheet: total assets, and the right-of-use asset the liability funds. Measured on 7,670 pool
// company-years (three fiscal years to FY2025):
//   • more than 300× the right-of-use asset is a units error. The ratio runs 0.66–2.4 from the 1st
//     to the 99th percentile; the widest that is not a units error is 88×, the narrowest that is, 435×.
//   • more than total assets is a units error too — the widest that is not one is 0.67× (Frontier
//     Airlines), the narrowest that is, over 7× — unless the right-of-use asset is itself within 3× of
//     the liability and so vouches for the scale: an insolvent lessee can owe more on its leases
//     than everything it still owns.
// Finance leases have no stored asset to vouch, so they answer to total assets alone.
export function leaseScaleOk(liability, { totalAssets = null, rouAsset = null } = {}) {
  if (!(liability > 0)) return true;
  const rou = rouAsset > 0 ? rouAsset : null;
  if (rou != null && liability > 300 * rou) return false;
  if (totalAssets > 0 && liability > totalAssets) return rou != null && liability <= 3 * rou;
  return true;
}

// Two filed figures for the same thing agree when they sit within rounding of each other: 1% for a
// large book, and for a small one the $2M that two figures each rounded to the million can differ
// by — but never more than 5% of the figure, so a $3M lease book is not "agreed" by a $2M allowance.
const tieTolerance = (v) => Math.max(0.01 * v, Math.min(2e6, 0.05 * v));

// ---- One year's operating lease liability ----
// A filing can state the liability in three places, and each fails in its own way:
//   total     OperatingLeaseLiability, the lease note's own total. 507 of 2,506 pool filers tag
//             nothing else; a note in the wrong units takes this figure with it.
//   parts     the current and noncurrent lines on the face of the balance sheet. A later filing
//             can re-present them (FedEx's May 2026 lines read $15.4B in its next 10-Q against the
//             $17.2B its 10-K reported), and a filer may fold one part into another line.
//   schedule  the maturity table's arithmetic: undiscounted payments less imputed interest.
// Any two that agree settle the figure. Where the total and the parts disagree, the schedule
// arbitrates; where it cannot, the year is withheld — a disagreement the filing does not explain is
// not resolved by picking a side. The same holds with no total tagged: the parts and the schedule
// settle the figure together or not at all. A figure that stands alone is taken as filed, and the
// note's own total stands against the schedule alone, as it does in the stored ladder. Whatever is
// chosen must still be a present value (never above the payments it discounts) and pass the scale
// wall. All values in whole dollars; null when the year has no usable figure.
//
// Measured on the 10-K facts of 1,127 pool filers, read as the pipeline reads them (7,638 company-
// years with any of the three): total and parts agree in 6,268; the schedule settles a
// disagreement in 154 and cannot in 23; with no total, parts and schedule agree in 40 and
// disagree in 18. Twelve of those eighteen are one mis-tag: the liability itself filed on the
// payments-due line (Kyndryl FY2026: lines summing to $867M, "payments due" of $867M, imputed
// interest of $166M). A present value cannot equal the payments it discounts while the interest
// between them is positive, so there the tag carries the liability and the lines stand. The other
// six are withheld (Driven Brands' FY2024 lines sum to $482M against $1,388M from its schedule).
export function operatingLeaseLiabilityOf({ total = null, current = null, noncurrent = null, undiscounted = null, imputed = null, totalAssets = null, rouAsset = null } = {}) {
  const pos = (v) => (v != null && Number.isFinite(v) && v > 0 ? v : null);
  const T = pos(total);
  const S = current != null && noncurrent != null && current >= 0 && noncurrent >= 0 ? pos(current + noncurrent) : null;
  const U = pos(undiscounted);
  const W = U != null && imputed != null && imputed >= 0 && imputed < U ? U - imputed : null;
  const near = (a, b) => Math.abs(a - b) <= tieTolerance(Math.max(a, b));
  let v;
  if (T != null && S != null) v = near(T, S) ? T : W != null && near(T, W) ? T : W != null && near(S, W) ? S : null;
  else if (T != null) {
    // One part alone cannot confirm the total, but a part larger than the whole refutes it.
    const part = pos(current) ?? pos(noncurrent);
    v = part != null && part > T + tieTolerance(T) ? null : T;
  } else if (S != null && W != null) {
    // No total to arbitrate. The parts stand where the schedule's arithmetic lands on them, or
    // where its payments line is the liability itself under the wrong tag; otherwise the lease
    // wall on the same page would show one lease liability and the return be computed on another.
    v = near(S, W) || near(S, U) ? S : null;
  } else v = S ?? W;
  if (v != null && U != null && v > U * 1.02) v = W;
  if (v == null || !leaseScaleOk(v, { totalAssets, rouAsset })) return null;
  return Math.round(v);
}

// The lease lines a record stores for each fiscal year, from the tag series keyed by year: the
// liability by the rule above, and the discount rate disclosed with it. A rate is kept only for a
// year whose liability stands — a rate with nothing to charge it on is not a line.
//   series: { total, current, noncurrent, undiscounted, imputed, rate, totalAssets, rouAsset },
//   each { [fy]: value }. Returns { liability: { [fy]: dollars }, rate: { [fy]: decimal } }.
export function operatingLeaseLinesByYear(series) {
  const s = series || {};
  const fys = new Set(["total", "current", "noncurrent", "undiscounted"].flatMap((k) => Object.keys(s[k] || {})));
  const liability = {}, rate = {};
  for (const fy of fys) {
    const at = (k) => s[k]?.[fy] ?? null;
    const v = operatingLeaseLiabilityOf({ total: at("total"), current: at("current"), noncurrent: at("noncurrent"), undiscounted: at("undiscounted"), imputed: at("imputed"), totalAssets: at("totalAssets"), rouAsset: at("rouAsset") });
    if (v == null) continue;
    liability[fy] = v;
    const r = leaseRateOf(at("rate"));
    if (r != null) rate[fy] = r;
  }
  return { liability, rate };
}

// ---- The discount rate ----
// A disclosed weighted-average discount rate, on one scale. Filers tag it as a decimal (0.052); four
// of 13,578 pool observations carry the percent typed whole (5.2), the same fact a hundred times too
// large. Zero and negative rates (seven observations) are not rates and read as absent, and nothing
// above 30% is believed (the highest in the pool is 20.4%).
export function leaseRateOf(v) {
  if (v == null || !Number.isFinite(v) || v <= 0) return null;
  const r = v > 1 ? v / 100 : v;
  return r <= 0.3 ? r : null;
}

// The discount rate a filed lease schedule implies: the rate at which the filing's own payments
// (five annual buckets, then the "thereafter" bucket spread at the year-five pace) discount to the
// liability it reports. The buckets do not say when in the year rent is paid, so the rate is solved
// with payments at mid-year and again at year-end, and the two averaged. Measured against the 2,243
// pool filers that also disclose their rate, mid-year alone runs 0.50pt high at the median and
// year-end alone 0.35pt low; among the 410 lease-heavy filers that carry both, the average lands
// within 0.4pt of the disclosed rate at the median and within 1.4pt for nine in ten. A stand-in for
// records extracted before the disclosed rate was stored, never a replacement for it.
export function impliedLeaseRate(op) {
  if (!op || !Array.isArray(op.schedule) || !(op.liability > 0)) return null;
  const pays = op.schedule.map((v) => (v > 0 ? v : 0));
  const tail = pays[4] > 0 ? pays[4] : [...pays].reverse().find((v) => v > 0);
  if (!(tail > 0)) return null;
  const solve = (shift) => {
    const flows = pays.map((p, i) => [i + shift, p]);
    let after = op.after > 0 ? op.after : 0;
    for (let t = 5; after > 1 && t < 60; t++) { const p = Math.min(tail, after); flows.push([t + shift, p]); after -= p; }
    const total = flows.reduce((a, [, p]) => a + p, 0);
    if (op.liability >= total) return null;
    const pv = (r) => flows.reduce((a, [tt, p]) => a + p / Math.pow(1 + r, tt), 0);
    let lo = 0, hi = 1;
    if (pv(hi) > op.liability) return null;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (pv(m) > op.liability) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const mid = solve(0.5), end = solve(1);
  return mid == null || end == null ? null : (mid + end) / 2;
}

// Approximate the calendar year of the first ("next twelve months") bucket from the balance-sheet date,
// so the lease wall lines up with the debt wall a reader sets beside it. A fiscal year ending in Jan/Feb
// belongs to the prior calendar year's operations, so its next twelve months fall in the period-end year;
// any later close rolls into the following year.
function firstYearFrom(asOf) {
  if (!asOf) return null;
  const y = parseInt(asOf.slice(0, 4)), m = parseInt(asOf.slice(5, 7));
  return Number.isFinite(y) ? y + (m <= 2 ? 0 : 1) : null;
}

// The stored ladders, each admitted only through the scale wall above. Every reader of a company's
// lease book goes through here, so a mis-scaled note is withheld on every surface at once.
export function leaseLadders(company) {
  const lz = company?.leases;
  const L = company?.lines || {};
  const admit = (ladder, rouAsset) =>
    ladder && leaseScaleOk(ladder.liability ?? ladder.undiscounted, { totalAssets: L.totalAssets, rouAsset }) ? ladder : null;
  return { operating: admit(lz?.operating || null, L.operatingLeaseAsset), finance: admit(lz?.finance || null, null) };
}

// The combined display model an owner reads: operating and finance lease payments stacked by year, the
// near rung, the peak year, total payments and the present-value liability. Null when neither ladder
// reconciles. Reads the ladders already validated and stored on the company by the fundamentals fetch.
export function leaseObligations(company) {
  const lz = company?.leases;
  if (!lz) return null;
  const { operating: op, finance: fin } = leaseLadders(company);
  if (!op && !fin) return null;
  const first = firstYearFrom(lz.asOf);
  const sched = [0, 1, 2, 3, 4].map((i) => {
    const o = op?.schedule[i] ?? 0, f = fin?.schedule[i] ?? 0;
    return { idx: i, year: first != null ? first + i : null, op: o, fin: f, total: o + f };
  });
  const after = { op: op?.after ?? 0, fin: fin?.after ?? 0 };
  after.total = after.op + after.fin;
  const totalPayments = (op?.undiscounted ?? 0) + (fin?.undiscounted ?? 0);
  const liability =
    (op?.liability != null || fin?.liability != null)
      ? (op?.liability ?? 0) + (fin?.liability ?? 0)
      : null;
  const peak = sched.slice().sort((a, c) => c.total - a.total)[0];
  return {
    asOf: lz.asOf || null,
    firstYear: first,
    schedule: sched,
    after,
    dueNextYear: sched[0].total,
    within2yr: sched[0].total + sched[1].total,
    peakYear: peak.year,
    peakIdx: peak.idx,
    peakAmount: peak.total,
    totalPayments,             // total undiscounted lease payments, all years
    liability,                 // present value on the balance sheet (op + finance), or null
    hasOperating: !!op,
    hasFinance: !!fin,
  };
}
