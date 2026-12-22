// Who files in the coming filing week: the companies whose own filing rhythm, or whose statutory
// deadline, lands in the next five business days. Shared by the wire page and the front page, so the
// two can never disagree. How the window is estimated, and why it is a filing date and never an
// announcement date, is written up in lib/filingRhythm.mjs and pages/wire.astro.
import { rollToBusinessDay, nextBusinessDays, estimateRange } from "./filingRhythm.mjs";
import { topLineRevenue } from "./fundamentals.mjs";
import { secondaryListingsCached } from "./listings.mjs";

export function weekAhead(upcoming, companies, items, today) {
  const revOf = new Map((companies || []).map((c) => [String(c.ticker).toUpperCase(), topLineRevenue(c.lines || {}, c) || 0]));
  // A preferred series is not a separate company coming due.
  const secondary = secondaryListingsCached(companies || []);
  const week = nextBusinessDays(rollToBusinessDay(today), 5);
  const weekStart = week[0], weekEnd = week[week.length - 1];
  const weekSet = new Set(week);
  const alreadyFiled = new Set((items || []).map((it) => `${String(it.ticker).toUpperCase()}|${it.form}`));
  const dueSoon = Object.entries(upcoming?.companies || {})
    .map(([t, c]) => ({ t, ...c, range: estimateRange(c, today) }))
    .filter((c) => c.range && !secondary.has(c.t) && !alreadyFiled.has(`${c.t}|${c.nextForm}`))
    // An estimate belongs in the week when its window overlaps it at all; a deadline belongs when the
    // due date itself lands in it. Two different claims, so they are kept apart and labelled apart.
    .filter((c) => (c.range.kind === "estimate"
      ? c.range.lo <= weekEnd && c.range.hi >= weekStart
      : weekSet.has(rollToBusinessDay(c.range.lo))))
    // Largest first: size is a filed fact, not a judgment. Ties break on ticker.
    .sort((a, b) => (revOf.get(b.t) || 0) - (revOf.get(a.t) || 0) || a.t.localeCompare(b.t));
  return { dueSoon, weekStart, weekEnd, alreadyFiled };
}
