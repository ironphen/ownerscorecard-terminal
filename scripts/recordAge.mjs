// recordAge.mjs — how far a company's record is behind the calendar, measured the way annual reports
// actually arrive.
//
// Two gates ask "has this company missed two annual filing cycles?": auditCoverage's stranded count
// (a quarter of a pool stranded is a refresh failure) and auditIntegrity's bellwether check. Both
// used to answer with calendar-year arithmetic — stranded when nowYear − fy ≥ 3 — and that is wrong
// for the first months of every year. On January 1 a December-year-end record from three calendar
// years back turns "three years old" overnight, although the report after next is not due for
// months: the company has missed ONE cycle, not two.
//
// The pipeline had never crossed a New Year when this was found (2026-12-18). On 2027-01-01 the old
// rule would have called 16 of the 45 EU companies stranded (a "coverage cliff"), and TSM and LVMH
// stranded bellwethers — in every data workflow at once, with nothing about the data having changed —
// and frozen every refresh, the daily wire included.
//
// So measure from the record's own fiscal year end. The report for the year AFTER NEXT is due 24
// months after that date plus the filing lag (60–90 days for a 10-K, about three months for a
// yuho, four for a 20-F or an ESEF report), plus time for the source to ingest it: 30 months. Past
// that the company really has missed two cycles. For a December year-end this is July 1 where the
// old rule said January 1; the two rules agree on every record in all four pools as of 2026-12-18.
export const STRANDED_MONTHS = 30;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

// The latest fiscal year a record carries: its headline year, else the newest in its history.
export const latestFy = (c) => {
  if (c?.fy != null) return Number(c.fy);
  const ys = (c?.history || []).map((h) => h?.fy).filter((v) => v != null).map(Number);
  return ys.length ? Math.max(...ys) : null;
};

// The date the record's latest fiscal year ended (YYYY-MM-DD): its periodEnd, else December 31 of
// its latest fiscal year. Null when the record carries neither.
export function fiscalYearEnd(c) {
  if (typeof c?.periodEnd === "string" && ISO_DATE.test(c.periodEnd)) return c.periodEnd.slice(0, 10);
  const fy = latestFy(c);
  return fy != null && Number.isFinite(fy) ? `${fy}-12-31` : null;
}

// Whole months from the record's fiscal year end to `now`. Null when the end date is unknown.
export function monthsBehind(c, now = new Date()) {
  const end = fiscalYearEnd(c);
  if (!end) return null;
  const e = new Date(end + "T00:00:00Z");
  if (Number.isNaN(e.getTime())) return null;
  return (now.getUTCFullYear() - e.getUTCFullYear()) * 12 + (now.getUTCMonth() - e.getUTCMonth()) - (now.getUTCDate() < e.getUTCDate() ? 1 : 0);
}

// Two annual reports behind. A record with no fiscal year at all is not judged here (the coverage
// floors catch a pool of those).
export const isStranded = (c, now = new Date()) => {
  const m = monthsBehind(c, now);
  return m != null && m >= STRANDED_MONTHS;
};
