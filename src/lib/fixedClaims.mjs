// What the business has promised to pay, and when: the debt note's maturity schedule and the lease
// note's payments. The page drew them as two ladders with two sets of totals; most filers date both
// notes to the same balance sheet, and there the years are one axis.
import { leaseObligations } from "./leases.mjs";
import { debtWallShown } from "./debt.mjs";

// Leases earn a place at a tenth of debt plus leases and $300M: the retailer, the airline, the data
// center. Below that the ladder is a sliver beside the debt.
export function leasesMaterial(company) {
  const lo = leaseObligations(company);
  if (!lo || lo.liability == null) return null;
  const total = (company?.lines?.totalDebt || 0) + lo.liability;
  return total > 0 && lo.liability / total >= 0.10 && lo.liability >= 3e8 ? lo : null;
}

// { debt, leases, ladders }: the schedules admitted, and the charts to draw them in. A ladder is
// { years: [{ year, debt, op, fin, total }], later, laterYear, kinds }. The two share one ladder when
// both notes carry the same date and both list five years: the nth year of each is the nth twelve
// months after that date, whatever the filer calls it (a January year end calls its next year 2027 in
// the debt note; the lease table carries no year names at all). Otherwise each keeps its own.
export function fixedClaims(company, wall) {
  // The company's own tagged table first. The one read from the filing's words is the second choice:
  // where the two differed (54 of 374), it had found a part of the debt or was a year off.
  const own = company?.debtSchedule;
  const debt = own && debtWallShown(own, company) ? own : debtWallShown(wall, company) ? wall : null;
  const leases = leasesMaterial(company);
  if (!debt && !leases) return null;
  const rung = (year, d, o, f) => ({ year, debt: d, op: o, fin: f, total: d + o + f });
  const ladder = (years, later) => ({
    years, later: later.total > 0 ? later : null, laterYear: years[years.length - 1]?.year ?? null,
    kinds: ["debt", "op", "fin"].filter((k) => later[k] > 0 || years.some((y) => y[k] > 0)),
  });
  const debtLater = debt?.thereafter > 0 ? debt.thereafter : 0;
  const together = debt && leases && debt.asOf && debt.asOf === leases.asOf && debt.schedule.length === leases.schedule.length;
  const ladders = together
    ? [ladder(debt.schedule.map((s, i) => rung(s.year, s.amount, leases.schedule[i].op, leases.schedule[i].fin)),
        rung(null, debtLater, leases.after.op, leases.after.fin))]
    : [
        debt && ladder(debt.schedule.map((s) => rung(s.year, s.amount, 0, 0)), rung(null, debtLater, 0, 0)),
        leases && ladder(leases.schedule.map((s) => rung(s.year, 0, s.op, s.fin)), rung(null, 0, leases.after.op, leases.after.fin)),
      ].filter(Boolean);
  return { debt, leases, ladders };
}
