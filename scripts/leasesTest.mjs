#!/usr/bin/env node
// leasesTest.mjs — guards the lease-ladder reconciliation and the combined display model. The fixtures
// are the real ASC 842 XBRL buckets (Home Depot, Microsoft) in whole dollars. The reconciliation is the
// precision gate: a ladder is kept only if its yearly buckets sum to the undiscounted total, which less
// the imputed interest equals the balance-sheet liability — so a mis-tagged or partial ladder is withheld.

import { readFileSync, existsSync } from "node:fs";
import { reconcileLeaseLadder, leaseObligations, leaseLadders, leaseScaleOk, operatingLeaseLiabilityOf, operatingLeaseLinesByYear, leaseRateOf, impliedLeaseRate } from "../src/lib/leases.mjs";
import { roic, roicValue, roicWithLeasesValue, operatingLeaseTerms, leaseShareOfCapital, leaseHeavy, roicWithLeases, leaseAdjustedRecord, buildScorecard, LEASE_CAPITAL_FLOOR } from "../src/lib/fundamentals.mjs";

let fails = 0;
const eq = (got, exp, name) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) { console.error(`  ✗ ${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`); fails++; }
  else console.log(`  ✓ ${name} → ${JSON.stringify(got)}`);
};
const B = 1e9, M = 1e6;
const ok = (cond, name) => { if (!cond) { console.error(`  ✗ ${name}`); fails++; } else console.log(`  ✓ ${name}`); };
const near = (got, exp, tol, name) => {
  const good = got != null && Number.isFinite(got) && Math.abs(got - exp) <= tol;
  if (!good) { console.error(`  ✗ ${name}: got ${got}, expected ${exp} ± ${tol}`); fails++; }
  else console.log(`  ✓ ${name} → ${+got.toFixed(5)}`);
};

console.log("reconcileLeaseLadder — Home Depot operating (real buckets, $):");
{
  const op = reconcileLeaseLadder({
    y1: 1792 * M, y2: 1806 * M, y3: 1607 * M, y4: 1386 * M, y5: 1062 * M, after: 3985 * M,
    undiscounted: 11638 * M, imputed: 2060 * M, liability: 9578 * M,
  });
  eq(op && op.undiscounted, 11638 * M, "HD op undiscounted ties to bucket sum");
  eq(op && op.liability, 9578 * M, "HD op liability");
  eq(op && op.schedule.length, 5, "HD op five-year ladder");
}

console.log("\nreconcileLeaseLadder — a ladder that doesn't tie out is withheld:");
eq(reconcileLeaseLadder({ y1: 1000 * M, y2: 1000 * M, y3: 1000 * M, y4: 1000 * M, y5: 1000 * M, after: 1000 * M, undiscounted: 99999 * M }), null, "buckets ≠ undiscounted → null");
eq(reconcileLeaseLadder({ y1: null, y2: 100 * M, y3: 100 * M, y4: 100 * M, y5: 100 * M, undiscounted: 400 * M }), null, "no year-one bucket → null");
eq(reconcileLeaseLadder(null), null, "no data → null");
// A filer that tags only the buckets (no declared undiscounted total) is accepted on the buckets alone.
{
  const r = reconcileLeaseLadder({ y1: 300 * M, y2: 250 * M, y3: 200 * M, y4: 150 * M, y5: 100 * M, after: 0, undiscounted: null, imputed: 50 * M, liability: null });
  eq(r && [r.undiscounted, r.liability], [1000 * M, 950 * M], "no declared total → summed; liability = undiscounted − imputed");
}
// The tagged liability can't exceed the undiscounted payments (present value never does). When the source
// tag does — a current/noncurrent or period scope mismatch — fall back to the schedule-implied value.
{
  const r = reconcileLeaseLadder({ y1: 100 * M, y2: 100 * M, y3: 100 * M, y4: 0, y5: 0, after: 110 * M, undiscounted: 410 * M, imputed: 50 * M, liability: 450 * M });
  eq(r && r.liability, 360 * M, "impossible liability (> undiscounted) recomputed to undiscounted − imputed");
}

console.log("\nleaseObligations — combined operating + finance display model (Microsoft shape):");
{
  const company = {
    lines: { totalDebt: 43150 * M },
    leases: {
      asOf: "2025-06-30",
      operating: reconcileLeaseLadder({ y1: 6111 * M, y2: 5237 * M, y3: 3495 * M, y4: 2419 * M, y5: 2017 * M, after: 6202 * M, undiscounted: 25481 * M, imputed: 2620 * M, liability: 22861 * M }),
      finance: reconcileLeaseLadder({ y1: 5008 * M, y2: 5157 * M, y3: 5187 * M, y4: 4521 * M, y5: 4382 * M, after: 36251 * M, undiscounted: 60506 * M, imputed: 14334 * M, liability: 46172 * M }),
    },
  };
  const m = leaseObligations(company);
  eq(m.firstYear, 2026, "MSFT firstYear (Jun close → next year)");
  eq(m.dueNextYear, (6111 + 5008) * M, "MSFT due next 12 months = op + finance year one");
  eq(m.totalPayments, (25481 + 60506) * M, "MSFT total payments = both undiscounted totals");
  eq(m.liability, (22861 + 46172) * M, "MSFT lease liability = both present values");
  eq(m.peakIdx, 0, "MSFT peak is year one");
  eq([m.hasOperating, m.hasFinance], [true, true], "both ladders present");
  // The headline GBM fact: leases ($69.0B) exceed the debt ($43.2B).
  eq(m.liability > company.lines.totalDebt, true, "MSFT lease PV exceeds its debt");
}

console.log("\nleaseObligations — operating-only filer, finance ladder absent:");
{
  const company = {
    lines: { totalDebt: 43940 * M },
    leases: { asOf: "2025-12-31", operating: reconcileLeaseLadder({ y1: 380 * M, y2: 320 * M, y3: 260 * M, y4: 210 * M, y5: 170 * M, after: 680 * M, undiscounted: 2020 * M, imputed: 300 * M, liability: 1720 * M }), finance: null },
  };
  const m = leaseObligations(company);
  eq([m.hasOperating, m.hasFinance], [true, false], "operating only");
  eq(m.firstYear, 2026, "Dec close → next year");
  eq(m.liability, 1720 * M, "liability = operating only");
  eq(m.schedule[0].fin, 0, "finance segment zero when absent");
}

console.log("\nleaseObligations — withheld when there is nothing to show:");
eq(leaseObligations({ leases: null }), null, "no leases → null");
eq(leaseObligations({ leases: { asOf: "2025-12-31", operating: null, finance: null } }), null, "both ladders null → null");

// ---------------------------------------------------------------------------------------------
// The scale wall. A lease note tagged in the wrong units reconciles to itself, so the witnesses are
// outside it: total assets and the right-of-use asset. Fixtures are filed figures in $M.
console.log("\nleaseScaleOk — a lease note in the wrong units:");
ok(!leaseScaleOk(44221 * M, { totalAssets: 4271 * M, rouAsset: 66 * M }), "BWX Technologies FY2025: $44.2B of leases on $4.3B of assets is refused");
ok(!leaseScaleOk(708.1 * M, { totalAssets: 2.8 * M, rouAsset: 0.8 * M }), "a total 250× the balance sheet is refused");
ok(leaseScaleOk(4849 * M, { totalAssets: 7220 * M, rouAsset: 4806 * M }), "Frontier Airlines: leases at 0.67× of assets stand (the widest honest ratio measured)");
ok(leaseScaleOk(4983 * M, { totalAssets: 43016 * M, rouAsset: 215 * M }), "EchoStar: a liability 23× its written-down asset stands");
ok(leaseScaleOk(22.6 * M, { totalAssets: 273 * M, rouAsset: 0.26 * M }), "88× the right-of-use asset still stands");
ok(!leaseScaleOk(3000 * M, { totalAssets: 5000 * M, rouAsset: 4 * M }), "750× the right-of-use asset is refused even under total assets");
ok(leaseScaleOk(1200 * M, { totalAssets: 1000 * M, rouAsset: 900 * M }), "an insolvent lessee: above total assets, vouched for by its right-of-use asset");
ok(!leaseScaleOk(1200 * M, { totalAssets: 1000 * M }), "above total assets with no asset to vouch is refused");
ok(leaseScaleOk(500 * M, {}), "no witness on file → nothing to refuse it on");
ok(leaseScaleOk(null, { totalAssets: 1 * M }) && leaseScaleOk(0, { totalAssets: 1 * M }), "no liability → nothing to test");

console.log("\nleaseLadders / leaseObligations — a mis-scaled note is withheld on every surface:");
{
  // BWXT as stored: the ladder reconciles perfectly and is a thousand times too large.
  const bwxt = {
    lines: { totalDebt: 2016 * M, totalAssets: 4271.5 * M, operatingLeaseAsset: 65.8 * M },
    leases: { asOf: "2025-12-31", operating: reconcileLeaseLadder({ y1: 9079 * M, y2: 8011 * M, y3: 7592 * M, y4: 5648 * M, y5: 4855 * M, after: 23895 * M, undiscounted: 59080 * M, imputed: 14859 * M, liability: 44221 * M }), finance: null },
  };
  ok(bwxt.leases.operating != null, "the ladder itself still ties out (the note is self-consistent)");
  eq(leaseLadders(bwxt).operating, null, "…and is refused by the scale wall");
  eq(leaseObligations(bwxt), null, "so the lease section has nothing to show");
  // The same ladder at its true scale passes untouched.
  const fixed = { lines: bwxt.lines, leases: { asOf: "2025-12-31", operating: reconcileLeaseLadder({ y1: 9.079 * M, y2: 8.011 * M, y3: 7.592 * M, y4: 5.648 * M, y5: 4.855 * M, after: 23.895 * M, undiscounted: 59.08 * M, imputed: 14.859 * M, liability: 44.221 * M }), finance: null } };
  eq(leaseObligations(fixed)?.liability, 44221000, "at its true scale the same ladder is shown");
  // A finance ladder answers to total assets alone.
  const finOnly = { lines: { totalAssets: 100 * M }, leases: { asOf: "2025-12-31", operating: null, finance: { schedule: [50 * M, 50 * M, 50 * M, 50 * M, 50 * M], after: 0, undiscounted: 250 * M, imputed: 20 * M, liability: 230 * M } } };
  eq(leaseLadders(finOnly).finance, null, "a finance ladder above total assets is refused");
}

// ---------------------------------------------------------------------------------------------
console.log("\noperatingLeaseLiabilityOf — one year's liability from the note's total, the balance sheet's parts and the schedule:");
eq(operatingLeaseLiabilityOf({ total: 17229 * M, current: 2680 * M, noncurrent: 14549 * M }), 17229 * M, "FedEx FY2026 10-K: total and parts agree → the total");
eq(operatingLeaseLiabilityOf({ total: 17229 * M, current: 2508 * M, noncurrent: 12883 * M, undiscounted: 20000 * M, imputed: 2771 * M }), 17229 * M, "parts re-presented later ($15.4B): the schedule sides with the total");
eq(operatingLeaseLiabilityOf({ total: 1300 * M, current: 199 * M, noncurrent: 1079 * M, undiscounted: 1551 * M, imputed: 273 * M }), 1278 * M, "total off, parts and schedule agree → the parts");
eq(operatingLeaseLiabilityOf({ total: 17229 * M, current: 2508 * M, noncurrent: 12883 * M }), null, "total and parts disagree and nothing arbitrates → withheld");
eq(operatingLeaseLiabilityOf({ total: 478 * M, current: 78 * M, noncurrent: 533 * M, undiscounted: 775 * M, imputed: 150 * M }), null, "three figures, no two agreeing → withheld");
eq(operatingLeaseLiabilityOf({ total: 761 * M }), 761 * M, "the note's total alone → as filed");
eq(operatingLeaseLiabilityOf({ total: 761 * M, current: 165 * M }), 761 * M, "the total with one part beneath it → as filed");
eq(operatingLeaseLiabilityOf({ total: 5 * M, noncurrent: 9 * M }), null, "a part larger than the whole refutes the total");
eq(operatingLeaseLiabilityOf({ current: 23 * M, noncurrent: 152 * M }), 175 * M, "the two parts alone → their sum");
eq(operatingLeaseLiabilityOf({ current: 23 * M, noncurrent: 152 * M, undiscounted: 190 * M, imputed: 15.5 * M }), 175 * M, "no total: the parts and the schedule agree → the parts");
eq(operatingLeaseLiabilityOf({ current: 42 * M, noncurrent: 440 * M, undiscounted: 2175 * M, imputed: 787 * M }), null, "Driven Brands FY2024: no total, parts of $482M against $1,388M from the schedule → withheld");
eq(operatingLeaseLiabilityOf({ current: 265 * M, noncurrent: 602 * M, undiscounted: 867 * M, imputed: 166 * M }), 867 * M, "Kyndryl FY2026: the liability itself filed on the payments line → the parts stand");
eq(operatingLeaseLiabilityOf({ current: 5 * M, noncurrent: 0 }), 5 * M, "a zero noncurrent part is a part");
eq(operatingLeaseLiabilityOf({ noncurrent: 74 * M }), null, "one part alone is not the liability");
eq(operatingLeaseLiabilityOf({ undiscounted: 1000 * M, imputed: 50 * M }), 950 * M, "no liability tagged → what the schedule implies");
eq(operatingLeaseLiabilityOf({ total: 450 * M, undiscounted: 410 * M, imputed: 50 * M }), 360 * M, "a 'present value' above its own payments → the schedule's figure");
eq(operatingLeaseLiabilityOf({ total: 450 * M, undiscounted: 410 * M }), null, "…and withheld when the schedule cannot supply one");
eq(operatingLeaseLiabilityOf({ total: 44221 * M, current: 8.8 * M, undiscounted: 59080 * M, imputed: 14859 * M, totalAssets: 4271.5 * M, rouAsset: 65.8 * M }), null, "BWX Technologies: note and schedule agree, both a thousand times too large → refused by the scale wall");
eq(operatingLeaseLiabilityOf({ total: 100 * M, current: 30 * M, noncurrent: 71.5 * M }), 100 * M, "a large book within $2M of rounding agrees");
eq(operatingLeaseLiabilityOf({ total: 3 * M, current: 1 * M, noncurrent: 1.5 * M }), null, "a $3M book is not 'agreed' by a $2M allowance");
eq(operatingLeaseLiabilityOf({}), null, "nothing tagged → null");
eq(operatingLeaseLiabilityOf({ total: -5 * M, current: -1 * M, noncurrent: 2 * M }), null, "negative figures are not liabilities");

console.log("\nleaseRateOf — the disclosed discount rate on one scale:");
eq(leaseRateOf(0.052), 0.052, "a decimal as filed");
near(leaseRateOf(5.2), 0.052, 1e-12, "the percent typed whole is the same fact");
eq([leaseRateOf(0), leaseRateOf(-0.01), leaseRateOf(null), leaseRateOf(NaN)], [null, null, null, null], "zero, negative and absent are not rates");
eq([leaseRateOf(0.45), leaseRateOf(45)], [null, null], "nothing above 30% is believed");
eq(leaseRateOf(0.204), 0.204, "the highest rate in the pool (20.4%) stands");

console.log("\noperatingLeaseLinesByYear — the per-year lines the record stores:");
{
  const out = operatingLeaseLinesByYear({
    total: { 2023: 4000 * M, 2024: 4500 * M, 2025: 44221 * M },
    current: { 2023: 300 * M, 2024: 320 * M, 2022: 250 * M },
    noncurrent: { 2023: 3700 * M, 2024: 3600 * M, 2022: 3000 * M },
    rate: { 2022: 0.05, 2023: 5.2, 2024: 0.055, 2025: 0.05 },
    totalAssets: { 2022: 7000 * M, 2023: 8000 * M, 2024: 9000 * M, 2025: 4271 * M },
    rouAsset: { 2025: 66 * M },
  });
  eq(out.liability, { 2022: 3250 * M, 2023: 4000 * M }, "2022 from its parts, 2023 agreed; 2024 disagrees and 2025 fails the scale wall → both withheld");
  eq(Object.keys(out.rate), ["2022", "2023"], "a rate is kept only where a liability stands");
  near(out.rate[2023], 0.052, 1e-12, "and is stored as a decimal");
  eq(operatingLeaseLinesByYear(null), { liability: {}, rate: {} }, "no series → empty lines");
}

console.log("\nimpliedLeaseRate — the rate a filed schedule implies:");
{
  // Eight level payments of 100, each three-quarters through its year, discounted at 6%.
  const pv = [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, i) => a + 100 / Math.pow(1.06, i + 0.75), 0);
  near(impliedLeaseRate({ schedule: [100, 100, 100, 100, 100], after: 300, liability: pv }), 0.06, 0.001, "recovers the rate a schedule was discounted at");
  eq(impliedLeaseRate({ schedule: [100, 100, 100, 100, 100], after: 300, liability: 800 }), null, "a liability equal to its payments implies no rate");
  eq(impliedLeaseRate({ schedule: [0, 0, 0, 0, 0], after: 0, liability: 50 }), null, "no payments → null");
  eq(impliedLeaseRate(null), null, "no ladder → null");
}

// ---------------------------------------------------------------------------------------------
// ROIC with operating leases counted as capital. Chipotle FY2025 as stored: no debt, $2.83B of
// equity, $0.35B of cash — and $5.08B of leased restaurants the as-filed figure leaves out.
console.log("\nroicWithLeasesValue — Chipotle FY2025 (stored figures):");
const cmgLines = { operatingIncome: 1935798000, incomeTaxExpense: 473758000, netIncome: 1535761000, totalDebt: 0, stockholdersEquity: 2830607000, cashAndEquivalents: 350545000, revenue: 11925601000, totalAssets: 8994531000, operatingLeaseAsset: 4463010000 };
const cmgLadder = { schedule: [521413000, 569200000, 553401000, 536731000, 513146000], after: 4780639000, undiscounted: 7474530000, imputed: 2398716000, liability: 5075814000 };
{
  // The record before the per-year lines existed: the anchor ladder supplies the liability and the
  // schedule its implied rate.
  const before = { ticker: "CMG", fy: 2025, sic: 5812, lines: cmgLines, leases: { asOf: "2025-12-31", operating: cmgLadder }, history: [{ fy: 2025, lines: { ...cmgLines } }] };
  near(roicValue(cmgLines), 0.5965, 0.0005, "as filed: 59.7% on $2.48B of debt and equity net of cash");
  const tb = operatingLeaseTerms(before.lines, before);
  eq([tb.liability, tb.rateBasis], [5075814000, "schedule"], "no stored line: liability from the ladder, rate implied by its schedule");
  ok(tb.rate > 0.045 && tb.rate < 0.065, `the implied rate (${(tb.rate * 100).toFixed(2)}%) sits beside the 5.5% the filing discloses`);
  near(leaseShareOfCapital(before.lines, before), 5075814000 / (2480062000 + 5075814000), 1e-9, "leases are 67% of the capital");
  eq(operatingLeaseTerms(before.history[0].lines, before)?.rateBasis, "schedule", "the anchor year's history row reads the same ladder");
  eq(operatingLeaseTerms({ ...cmgLines }, { ...before, fy: 2024 }), null, "a year that is not the anchor has no ladder to borrow");

  // The record once the pipeline stores the lines: the filed liability at the disclosed rate.
  const L = { ...cmgLines, operatingLeaseLiability: 5075814000, operatingLeaseDiscountRate: 0.055 };
  const after = { ...before, lines: L, leases: { ...before.leases, liabilityByYear: true }, history: [{ fy: 2025, lines: L }] };
  eq(operatingLeaseTerms(L, after), { liability: 5075814000, rate: 0.055, rateBasis: "filed" }, "stored lines: the filed liability at the disclosed rate");
  const t = 473758000 / (1535761000 + 473758000);
  near(roicWithLeasesValue(L, after), ((1935798000 + 5075814000 * 0.055) * (1 - t)) / (2480062000 + 5075814000), 1e-12, "(operating income + lease interest) after tax ÷ (capital + leases)");
  near(roicWithLeasesValue(L, after), 0.224, 0.0005, "= 22.4%, against 59.7% as filed");
  // The figure is a weighted average of the as-filed return and the after-tax lease rate.
  const plain = roicValue(L), adj = roicWithLeasesValue(L, after), w = 5075814000 / (2480062000 + 5075814000);
  near(adj, plain * (1 - w) + 0.055 * (1 - t) * w, 1e-12, "identity: the as-filed return and the after-tax lease rate, weighted by capital");

  // A record that carries the lines but withheld this year's: the ladder does not overrule it.
  const withheld = { ...before, leases: { ...before.leases, liabilityByYear: true } };
  eq(operatingLeaseTerms(withheld.lines, withheld), null, "liabilityByYear with no line for the year → withheld, ladder or not");
  // A stored liability with no disclosed rate borrows the schedule's only when the two tie.
  const noRate = { ...after, lines: { ...cmgLines, operatingLeaseLiability: 5075814000 } };
  eq(operatingLeaseTerms(noRate.lines, noRate)?.rateBasis, "schedule", "no disclosed rate: the anchor's schedule supplies one");
  const untied = { ...after, lines: { ...cmgLines, operatingLeaseLiability: 4000000000 } };
  eq(operatingLeaseTerms(untied.lines, untied), null, "…but not when the schedule describes a different liability");
  // Guards shared with the as-filed figure.
  eq(roicWithLeasesValue({ ...L, stockholdersEquity: null }, after), null, "no equity → no figure");
  eq(roicWithLeasesValue({ ...L, operatingLeaseLiability: 44221 * B, totalAssets: 8994531000 }, after), null, "a liability that fails the scale wall → no figure");
  eq(roicWithLeasesValue({ ...L, operatingLeaseDiscountRate: 0 }, { ...after, leases: { liabilityByYear: true } }), null, "no rate and no schedule → no figure, never a guessed rate");
}

console.log("\nroicWithLeases — the scorecard tile:");
{
  const mk = (over = {}, co = {}) => {
    const L = { ...cmgLines, operatingLeaseLiability: 5075814000, operatingLeaseDiscountRate: 0.055, ...over };
    return { ticker: "CMG", fy: 2025, sic: 5812, lines: L, leases: { asOf: "2025-12-31", operating: cmgLadder, liabilityByYear: true }, history: [{ fy: 2025, lines: L }], ...co };
  };
  const one = roicWithLeases(mk());
  eq([one.value, one.label], ["22%", "60% on debt and equity alone, FY2025"], "one year of terms: the latest year, beside the as-filed figure for the same year");
  ok(/^FY2025: NOPAT \$1\.7B incl\. \$213M of after-tax lease interest ÷ capital \$7\.6B incl\. \$5\.1B of operating leases$/.test(one.formula), `the arithmetic is shown (${one.formula})`);
  ok(one.note.includes("5.5%, the weighted-average discount rate the filing discloses") && one.note.includes("67% of the $7.6B"), "the note names the rate, its basis and the lease share");
  // The note is the year's own figures and nothing else: no method lesson, and no finance-lease
  // sentence where the record carries no finance lease book.
  eq(one.note, "In FY2025 operating leases are $5.1B, 67% of the $7.6B of capital counted here; debt and equity net of cash are the other $2.5B. Lease interest of $279M is that liability at 5.5%, the weighted-average discount rate the filing discloses.", "the whole note");
  const withFin = roicWithLeases(mk({}, { leases: { asOf: "2025-12-31", operating: cmgLadder, finance: { liability: 300 * M }, liabilityByYear: true } }));
  ok(withFin.note.endsWith(" Finance leases of $300M are left as filed."), "a finance lease book is named with its figure");
  const sched = roicWithLeases(mk({ operatingLeaseDiscountRate: null }));
  ok(/is that liability at \d\.\d%, the rate the filing's own payment schedule implies\.$/.test(sched.note), "a rate read off the schedule is named as that");
  // Debt and equity net of cash below zero: no as-filed return exists, and the note says so in figures.
  const under = roicWithLeases(mk({ stockholdersEquity: -400 * M }));
  eq(under.label, "No figure on debt and equity alone, FY2025", "a negative as-filed base: the label says there is no twin");
  ok(under.note.startsWith("In FY2025 operating leases are $5.1B; debt and equity net of cash come to ($751M), so no return on that base alone is computed, and the capital counted here is $4.3B. "), `and the note states the base (${under.note.slice(0, 96)}…)`);
  ok(leaseHeavy(mk()), "leaseHeavy: leases are 67% of capital");

  // Where it is not shown.
  eq(roicWithLeases(mk({ operatingLeaseLiability: 200 * M })), null, `leases under ${LEASE_CAPITAL_FLOOR * 100}% of capital → no tile`);
  eq(roicWithLeases(mk({}, { sic: 6021 })), null, "a bank → no tile");
  eq(roicWithLeases(mk({ operatingIncome: -900 * M, netIncome: -800 * M, incomeTaxExpense: 0 })), null, "no return to report (operating loss beyond the lease interest) → no tile");
  ok(roicWithLeases(mk({ operatingIncome: -100 * M, netIncome: -150 * M, incomeTaxExpense: 0 })) != null, "an operating loss smaller than the lease interest still earns a return on all capital → tile");

  // The scorecard carries it directly under the as-filed ROIC, and only then.
  const titles = (c) => buildScorecard(c).sections.flatMap((x) => x.checks).map((x) => x.title);
  const with_ = titles(mk()), without = titles(mk({ operatingLeaseLiability: 200 * M }));
  eq(with_.indexOf("ROIC including operating leases") - with_.indexOf("Return on invested capital"), 1, "the tile sits directly under Return on invested capital");
  ok(!without.includes("ROIC including operating leases") && without.length === with_.length - 1, "and is absent, not dashed, when leases are immaterial");

  // Three or more years of terms: the median, beside the as-filed median of the same years.
  const yr = (fy, oi, tax, ni, eq_, cash, liab, rate) => ({ fy, lines: { operatingIncome: oi, incomeTaxExpense: tax, netIncome: ni, totalDebt: 0, stockholdersEquity: eq_, cashAndEquivalents: cash, revenue: 10 * B, totalAssets: 9 * B, operatingLeaseAsset: liab * 0.9, operatingLeaseLiability: liab, operatingLeaseDiscountRate: rate } });
  const hist = [
    { fy: 2021, lines: { operatingIncome: 800 * M, incomeTaxExpense: 160 * M, netIncome: 650 * M, totalDebt: 0, stockholdersEquity: 2300 * M, cashAndEquivalents: 800 * M, revenue: 7.5 * B, totalAssets: 6.6 * B } }, // before the lines: as-filed only
    yr(2022, 1160403000, 282430000, 899101000, 2368023000, 384000000, 3700 * M, 0.045),
    yr(2023, 1557813000, 391769000, 1228737000, 3062207000, 560609000, 4100 * M, 0.05),
    yr(2024, 1916333000, 476120000, 1534110000, 3655546000, 748537000, 4600 * M, 0.053),
    { fy: 2025, lines: mk().lines },
  ];
  const c4 = mk({}, { history: hist });
  const cyc = roicWithLeases(c4);
  const adjs = hist.slice(1).map((h) => roicWithLeasesValue(h.lines, c4)).sort((a, b) => a - b);
  const plains = hist.slice(1).map((h) => roicValue(h.lines)).sort((a, b) => a - b);
  const med = (xs) => (xs[1] + xs[2]) / 2;
  eq(cyc.value, `${(med(adjs) * 100).toFixed(0)}%`, "four years of terms: the headline is their median");
  eq(cyc.label, `${(med(plains) * 100).toFixed(0)}% on debt and equity alone, the same 4 years`, "beside the as-filed median of the same four years (2021, which has no lease line, is in neither)");
  ok(cyc.formula.startsWith("4-yr median FY2022–FY2025, range ") && cyc.formula.includes("% latest = NOPAT "), `the formula names the span and the latest year (${cyc.formula.slice(0, 60)}…)`);
  // A latest year a hair below zero prints as 0%, never "-0%".
  const hair = mk({ operatingIncome: -298.3 * M, netIncome: -330 * M, incomeTaxExpense: 0 });
  const zero = roicWithLeases({ ...hair, history: [...hist.slice(0, 4), { fy: 2025, lines: hair.lines }] });
  near(roicWithLeasesValue(hair.lines, hair), -0.002, 0.0005, "a latest year of -0.2%");
  ok(zero && zero.formula.includes("; 0% latest = NOPAT ") && !/-0%/.test(zero.value + zero.label + zero.formula), `prints as 0% (${zero?.formula.slice(0, 58)}…)`);

  // leaseAdjustedRecord is the rule the tile and the ten-year row share: is there a return to report?
  const rec4 = leaseAdjustedRecord(c4);
  eq([rec4.cycle, rec4.years.map((y) => y.fy), rec4.toReport], [true, [2022, 2023, 2024, 2025], true], "four years of terms, a return to report");
  near(rec4.headline, med(adjs), 1e-12, "its headline is the tile's");
  const loss = mk({ operatingIncome: -900 * M, netIncome: -800 * M, incomeTaxExpense: 0 });
  eq(leaseAdjustedRecord(loss).toReport, false, "a loss beyond the lease interest, latest year and record alike: nothing to report, so no tile and no row");
  eq(leaseAdjustedRecord(mk({ operatingLeaseLiability: 200 * M })), null, "leases under the floor: no record at all");
  // The latest year withheld (the return tops 100% on capital under 6% of revenue) while earlier
  // years stand: the tile needs the latest year's arithmetic and is absent; the row keeps the years
  // it has.
  const thinL = { operatingIncome: 1.2 * B, incomeTaxExpense: 250 * M, netIncome: 950 * M, totalDebt: 0, stockholdersEquity: -200 * M, cashAndEquivalents: 600 * M, revenue: 12 * B, totalAssets: 3 * B, operatingLeaseAsset: 900 * M, operatingLeaseLiability: 1000 * M, operatingLeaseDiscountRate: 0.05 };
  const thinCo = { ...mk(), lines: thinL, history: [...hist.slice(1, 4), { fy: 2025, lines: thinL }] };
  const recThin = leaseAdjustedRecord(thinCo);
  eq([roicWithLeasesValue(thinL, thinCo), recThin.latest, recThin.years.length, recThin.toReport], [null, null, 3, true], "latest year withheld, three earlier years stand: a return to report");
  eq(roicWithLeases(thinCo), null, "and no tile without the latest year");

  // Starbucks shape: debt and equity net of cash are a thin, positive sliver the as-filed figure
  // withholds; with $9.1B of leases counted there is a base to measure on.
  const sb = { ticker: "SBUX", fy: 2026, sic: 5810, leases: { asOf: "2026-09-27", liabilityByYear: true }, lines: { operatingIncome: 3691100000, incomeTaxExpense: 1315000000, netIncome: 2526700000, interestExpense: 531300000, totalDebt: 13276900000, stockholdersEquity: -7669100000, cashAndEquivalents: 3679900000, revenue: 37910600000, totalAssets: 28389900000, operatingLeaseAsset: 7858900000, operatingLeaseLiability: 9136700000, operatingLeaseDiscountRate: 0.043 } };
  sb.history = [{ fy: 2026, lines: sb.lines }];
  eq(roicValue(sb.lines), null, "Starbucks as filed: withheld (capital under 6% of revenue)");
  const st = roicWithLeases(sb);
  eq([st.value, st.label], ["24%", "No figure on debt and equity alone, FY2026"], "with leases: 24%, and the label says there is no as-filed twin");
  ok(st.note.includes("debt and equity net of cash are the other $1.9B, under 6% of revenue, so no return on that base alone is computed."), "the note says why");
  // The as-filed tile on the same page gives the same reason for its missing latest year — the guard
  // that fired, not the non-operating-charge wording that belongs to a different guard.
  const hist9 = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025].map((fy) => ({ fy, lines: { operatingIncome: 4 * B, incomeTaxExpense: 1 * B, netIncome: 3 * B, totalDebt: 12 * B, stockholdersEquity: -4 * B, cashAndEquivalents: 3 * B, revenue: 30 * B } }));
  const plainSb = roic({ ...sb, history: [...hist9, { fy: 2026, lines: sb.lines }] });
  ok(plainSb.formula.endsWith("the latest year is left out — invested capital of $1.9B is under 6% of revenue"), `the as-filed tile names the thin base (${plainSb.formula})`);
  const aa = { operatingIncome: 3 * B, incomeTaxExpense: 200 * M, netIncome: 500 * M, interestExpense: 150 * M, totalDebt: 3 * B, stockholdersEquity: 5 * B, cashAndEquivalents: 1 * B, revenue: 12 * B };
  const plainAa = roic({ ticker: "AA", fy: 2026, sic: 3334, lines: aa, history: [...hist9.map((h) => ({ fy: h.fy, lines: { ...h.lines, stockholdersEquity: 6 * B } })), { fy: 2026, lines: aa }] });
  ok(plainAa.formula.endsWith("the latest year is left out — large non-operating charges put its operating line well above pretax profit"), "and keeps the non-operating wording for the year that guard withholds");

  // No debt on record for the year: the as-filed tile reads it as none, as the record's rows do,
  // and says so. It used to withhold the whole tile above a row that printed the return.
  const nd = { operatingIncome: 2 * B, incomeTaxExpense: 400 * M, netIncome: 1.6 * B, stockholdersEquity: 10 * B, cashAndEquivalents: 2 * B, revenue: 20 * B };
  const co = (lines) => ({ ticker: "ND", fy: 2026, sic: 3841, lines, history: [{ fy: 2026, lines }] });
  const plainNd = roic(co(nd));
  near(roicValue(nd), 0.2, 1e-12, "no debt on record: the row computes 20% on equity net of cash");
  eq([plainNd.value, plainNd.formula], ["20%", "NOPAT $1.6B ÷ invested capital $8.0B (equity − cash, no debt on record)"], "and the tile shows the same figure and names the base");
  eq(roic(co({ ...nd, totalDebt: 0 })).formula, "NOPAT $1.6B ÷ invested capital $8.0B (debt + equity − cash)", "a filed zero keeps the usual wording");
  const netCash = roic(co({ ...nd, cashAndEquivalents: 12 * B }));
  ok(netCash.value === "—" && netCash.formula.endsWith("− cash, no debt on record for FY2026"), `more cash than equity and no debt: not meaningful, and the formula says what the base is (${netCash.formula})`);
  eq(roic(co({ ...nd, interestExpense: 200 * M })).label, "Debt under-captured", "an interest bill with no debt on record is still turned away");
  eq(roic(co({ ...nd, stockholdersEquity: null })), null, "no equity → no tile");
  const hairline = roic(co({ ...nd, operatingIncome: -30 * M, netIncome: -40 * M, incomeTaxExpense: 0 }));
  ok(hairline.value === "0%" && !/-0%/.test(hairline.formula), `a return of -0.4% prints as 0%, never "-0%" (${hairline.value})`);
}

// The identity, on every company in the pool: wherever both figures exist on a positive capital
// base, the lease-adjusted return lies between the as-filed return and the after-tax lease rate —
// it is their capital-weighted average, and a figure outside that span is not the arithmetic the
// tile claims. No figure is pinned, so a data refresh cannot stale this.
if (existsSync("src/data/fundamentals.json")) {
  console.log("\nthe pool — lease-adjusted figures against their own arithmetic:");
  const pool = JSON.parse(readFileSync("src/data/fundamentals.json", "utf8")).companies || [];
  let tiles = 0, checked = 0; const bad = [];
  for (const c of pool) {
    const tile = roicWithLeases(c);
    if (tile) {
      tiles++;
      if (!leaseHeavy(c) || !/^-?\d+%$/.test(tile.value) || !tile.formula || !tile.note) bad.push(`${c.ticker} malformed tile`);
    }
    for (const L of [c.lines, ...(c.history || []).map((h) => h.lines)]) {
      const adj = roicWithLeasesValue(L, c), plain = roicValue(L), terms = operatingLeaseTerms(L, c);
      if (adj == null) continue;
      if (!Number.isFinite(adj) || !terms || !(terms.rate > 0 && terms.rate <= 0.3) || !(terms.liability > 0)) { bad.push(`${c.ticker} non-finite or termless figure`); continue; }
      if (plain == null) continue;
      const tax = L.incomeTaxExpense, ni = L.netIncome;
      const t = tax != null && ni != null && ni + tax > 0 ? Math.min(Math.max(tax / (ni + tax), 0), 0.5) : 0.21;
      const leaseRate = terms.rate * (1 - t);
      checked++;
      if (adj < Math.min(plain, leaseRate) - 1e-9 || adj > Math.max(plain, leaseRate) + 1e-9) bad.push(`${c.ticker} adjusted ${adj.toFixed(4)} outside [${plain.toFixed(4)}, ${leaseRate.toFixed(4)}]`);
    }
  }
  ok(bad.length === 0, `every lease-adjusted figure lies between the as-filed return and the after-tax lease rate (${checked} company-years, ${tiles} tiles)${bad.length ? ` — ${bad.slice(0, 5).join("; ")}` : ""}`);
}

// The ten-year row and the scorecard tile answer the same question, so one gate decides both. The
// row once ran on lease share alone and filled with the losses of companies that have no tile.
{
  console.log("\nthe ten-year row follows the tile:");
  const src = readFileSync("src/components/TenYear.astro", "utf8");
  ok(src.includes("const leaseRowOn = leaseAdjustedRecord(company)?.toReport === true;"), "the row is on where the tile's rule finds a return to report");
  ok(/roicLeases: \{[^\n]*if \(!leaseRowOn \|\| !debtOk\) return "—";/.test(src), "and every cell of the row waits on that gate");
  ok(!/leaseHeavy/.test(src), "lease share alone no longer switches it on");
}

if (fails) { console.error(`\n❌ leasesTest: ${fails} failure(s)`); process.exit(1); }
console.log("\n✅ leasesTest passed");
