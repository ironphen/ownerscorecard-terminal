// Stock comp where the cash flow statement does not tag it (2026-12-19).
//
// Owner earnings deduct stock comp (fundamentals.mjs ownerEarningsAbs), read from the cash flow
// statement's add-back (us-gaap ShareBasedCompensation). 223 non-financial US records carry no
// add-back in their latest year, so every year of theirs reads "before stock comp". Most of them
// tag the expense in the notes instead. One notes figure is not enough: measured on the latest
// 10-K of 2,546 filers that tag the add-back, the notes expense (AllocatedShareBasedCompensation
// Expense) agrees with it within 5% at 1,403 of 1,603 filers, 88%; the equity statement's
// recognition line (AdjustmentsToAdditionalPaidInCapitalSharebasedCompensationRequisiteService
// PeriodRecognitionValue) at 1,286 of 1,599, 80%. Where the two agree with each other within 2%
// they agree with the add-back at 712 of 730 filers, 97.5%, and several of the 18 others are the
// add-back's own odd years (Alaska Air's $10M beside $69M in both notes). So a year is filled only
// where both witnesses stand and agree.
//
// A record that reads before stock comp changes basis only where every year it shows can be
// read on the new one: the basis rule withholds a year without the line rather than mix bases,
// so a fill that left years uncovered would trade years of owner earnings for one figure
// (Caterpillar's two witnesses agree in 4 of its 10 years). A record already after stock comp
// takes every year the witnesses can fill, since each one only restores a withheld year.

export const STOCK_COMP_EXPENSE = "AllocatedShareBasedCompensationExpense";
export const STOCK_COMP_EQUITY = "AdjustmentsToAdditionalPaidInCapitalSharebasedCompensationRequisiteServicePeriodRecognitionValue";
export const STOCK_COMP_AGREE = 0.02;

// One period's figure from the two notes witnesses, or null where they do not both stand and agree.
export function stockCompWitnessed(expense, equity) {
  if (!(expense > 0) || !(equity > 0)) return null;
  return Math.abs(expense - equity) <= STOCK_COMP_AGREE * Math.max(expense, equity) ? expense : null;
}

// cashFlow, expense, equity: { fy: value } as the pipeline collects them. years: the fiscal years
// the record shows owner earnings for (its history rows with operating cash). Returns the series
// to store and the years filled; `refused` names the first uncovered year where a record reading
// before stock comp could not move whole.
export function stockCompFromNotes({ cashFlow = {}, expense = {}, equity = {}, years = [] } = {}) {
  const series = { ...cashFlow };
  const ys = [...new Set(years.map(String))].sort();
  if (!ys.length) return { series, filled: [], refused: null };
  const latest = ys[ys.length - 1];
  const witnessed = (fy) => stockCompWitnessed(expense[fy], equity[fy]);
  const fill = ys.filter((fy) => series[fy] == null && witnessed(fy) != null);
  if (cashFlow[latest] == null) {
    const gap = ys.find((fy) => series[fy] == null && witnessed(fy) == null);
    if (gap) return { series, filled: [], refused: gap };
  }
  for (const fy of fill) series[fy] = witnessed(fy);
  return { series, filled: fill, refused: null };
}
