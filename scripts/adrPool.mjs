// adrPool.mjs — how one ADR fetch and the pool on file become the pool that is written.
//
// No network and no top-level I/O: the fetcher (scripts/fetchAdrFundamentals.mjs) builds what it
// could read and hands it here with the pool on file, so the rule can be tested without the SEC.
//
// The rule it replaces dropped a company the moment one fetch read it badly. On 2026-12-18 that
// took Brookfield, Brookfield Infrastructure, Cadeler and Navigator out of the pool in one run:
// all four were on file with a sound fiscal 2025 record, all four came back "below the quality
// floor", and the pool was written without them. Their registrants had filed no new financial
// facts since those records were read. What had changed is the SEC's ticker listing: Cadeler and
// Navigator deregistered in the United States that month and carry no ticker there any more, and
// the two Brookfield tickers are no longer listed under the Brookfield registrants. So the fetch
// was most likely reading another registrant under the same ticker (its log line now names the
// one it read). A company page disappeared for each, Danone inherited Brookfield's compare key,
// and the test that guards that key failed the whole refresh, filing language and all, two and a
// half hours in.
//
// A read that cannot be shown says the READ failed. It says nothing about the record on file, so:
//   - A fresh record below the quality floor does not displace a record on file that clears it.
//     The record on file is kept and marked with the day it was first not read (`unreadSince`).
//     With no sound record on file the company is withheld, as before.
//   - A company the run asked for and got nothing back for (no registrant behind the ticker, no
//     facts, a failed download) was always carried over. It is now marked the same way, so the
//     heartbeat can tell a record that was read this week from one nobody has read in months.
//     There were nineteen that day: ten tickers their company had since renamed and nine that had
//     left US listing or filed to, all still in the universe until its monthly rebuild.
//   - A company the run did not ask for (a targeted ONLY_ADR run) is carried untouched.
//   - A fresh record that clears the floor supersedes the one on file and carries no mark.
//   - A fresh record two annual reports behind is withheld and its record on file is dropped, as
//     before: that rule is about the filer's record, not about one read of it. Where the line
//     sits is below.
// The mark keeps its first date across runs. scripts/checkFreshness.mjs lists every marked record
// daily and fails once one has gone unread for ADR_UNREAD_MAX_DAYS.
import { passesQualityFloor } from "../src/lib/fundamentals.mjs";
import { financialKind } from "../src/lib/archetype.mjs";
import { isStranded } from "./recordAge.mjs";
import { FLOWS } from "./revenueRead.mjs";

// The withhold line: a foreign filer's record two annual reports behind is not shown. That is the
// pipeline's one definition of it, 30 whole months after the fiscal year end (scripts/recordAge.mjs
// has the arithmetic), the line the coverage and integrity audits and the heartbeat already use.
//
// It used to be 24 months to the day after the period end, on the reasoning that a current 20-F
// filer is never that far behind. Two things were wrong with that. A December filer's record for
// the year before last crosses 24 months on December 31, four months before the report after next
// is even due: one report behind, withheld on a calendar accident. And such records cross
// together. On 2026-12-18, 116 records sat at fiscal 2024. All 112 of their registrants had filed
// an annual report in 2026, and for the seven IFRS filers checked the SEC's company-facts API
// carried none of that report's figures. The first fetch after December 31 would have dropped 16%
// of the pool in one run, and the coverage audit's catalog-shrink guard would then have stopped
// every Fundamentals refresh. Rehearsed on that day's pool: 736 companies to 621, RESULT: FAIL.
//
// A record with no period end is not judged here; the quality floor decides it.
export const adrTooStale = (rec, now = Date.now()) => (rec?.periodEnd ? isStranded({ periodEnd: rec.periodEnd }, new Date(now)) : false);

const DAY = /^\d{4}-\d{2}-\d{2}/;
const up = (t) => String(t || "").toUpperCase();

// Field-level carry-over: keep the value on file for any secondary field (capex, depreciation,
// debt, a share count) that came back null on a transient tag miss, when this run re-fetched the
// SAME fiscal year — so a fresh record clearing the floor can't overwrite a good value with a
// hole. FY-guarded, so one year's figure is never carried into another. Returns the count carried.
//
// A flow is carried only if the record on file holds it in its own row for that year. Until
// 2026-12-23 the reader served an abandoned element's last value as current, and net income as
// revenue where it found none: such a figure stands in no year's row, and carrying it would undo
// the fix on every run.
const yearRow = (c) => (c.history || []).find((h) => h.fy === c.fy)?.lines;
const netIncomeAsRevenue = (c) => { const y = yearRow(c), r = (c.ttm?.lines || c.lines)?.revenue; return !!y && y.revenue == null && r != null && r === y.netIncome; };
function carryFields(fresh, onFile) {
  if (!onFile?.lines || !fresh?.lines || fresh.fy == null || fresh.fy !== onFile.fy) return 0;
  // A bank's null revenue is deliberate — it reconstructs from net interest income + noninterest
  // income, so carrying the prior "revenue" back would restore the gross figure the fix removes.
  const bankRev = financialKind(fresh) === "bank";
  const row = yearRow(onFile);
  let n = 0;
  for (const k of Object.keys(onFile.lines)) {
    if (bankRev && k === "revenue") continue;
    if (row && FLOWS.has(k) && row[k] == null) continue;
    if (fresh.lines[k] == null && onFile.lines[k] != null) { fresh.lines[k] = onFile.lines[k]; n++; }
  }
  return n;
}

// prior       the companies on file
// universe    every ticker in the ADR universe (upper case); anything else on file is dropped
// asked       the tickers this run asked the SEC for: the whole universe, or ONLY_ADR's few
// fresh       records built this run that clear the floor and are not stale
// stale       tickers whose fresh record is two annual reports behind (adrTooStale)
// belowFloor  tickers whose fresh record does not clear the quality floor
// today       "YYYY-MM-DD", the day a record first goes unread
export function composeAdrPool({ prior = [], universe, asked, fresh = [], stale = new Set(), belowFloor = new Set(), today, now = Date.now() }) {
  const inUniverse = new Set([...universe].map(up));
  const wasAsked = new Set([...(asked || [])].map(up));
  const isStale = new Set([...stale].map(up));
  const isBelow = new Set([...belowFloor].map(up));
  const freshBy = new Map(fresh.map((c) => [up(c.ticker), c]));
  const priorBy = new Map(prior.map((c) => [up(c.ticker), c]));
  const sinceOf = (c) => (typeof c.unreadSince === "string" && DAY.test(c.unreadSince) ? c.unreadSince : today);

  const byTicker = new Map();
  const kept = [];      // below the floor today, sound on file: kept and marked
  const unread = [];    // asked for, nothing came back: carried and marked
  const withheld = [];  // stale, or below the floor with nothing sound on file
  let fieldsCarried = 0;

  for (const [t, c] of priorBy) {
    if (!inUniverse.has(t) || freshBy.has(t)) continue;
    if (isStale.has(t)) continue;
    if (isBelow.has(t)) {
      if (!passesQualityFloor(c) || netIncomeAsRevenue(c) || adrTooStale(c, now)) continue;
      const rec = { ...c, unreadSince: sinceOf(c) };
      byTicker.set(t, rec); kept.push(rec);
      continue;
    }
    if (wasAsked.has(t)) {
      const rec = { ...c, unreadSince: sinceOf(c) };
      byTicker.set(t, rec); unread.push(rec);
      continue;
    }
    byTicker.set(t, c);
  }
  for (const t of new Set([...isStale, ...isBelow])) if (!byTicker.has(t) && !freshBy.has(t)) withheld.push(t);
  for (const [t, c] of freshBy) {
    fieldsCarried += carryFields(c, priorBy.get(t));
    byTicker.set(t, c); // a freshly fetched record supersedes the one on file, mark and all
  }

  const companies = [...byTicker.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
  return { companies, fieldsCarried, kept, unread, withheld: withheld.sort(), carried: companies.length - fresh.length };
}
