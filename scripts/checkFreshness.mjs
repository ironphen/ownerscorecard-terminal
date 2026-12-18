#!/usr/bin/env node
// Heartbeat: fail (so GitHub emails the owner on the scheduled run) if the whole data pipeline has
// gone quiet — every refresh silently stopped. The site already shows the data's vintage in its
// masthead, but a visitor has to notice; this is the active alert behind that passive signal.
//
// The check is deliberately coarse: the FRESHEST top-level as-of stamp across the pools. If the
// pipeline is alive, the daily filing-wire refresh updates something every weekday, so the newest
// stamp is recent; if the whole thing dies, the newest stamp ages past the threshold and this fails.
// (It does not try to catch one monthly pool stalling while the daily wire runs — that is the
// coverage audit's job when those workflows execute. This catches "the whole thing stopped.")
//
// Caveat worth knowing: GitHub disables scheduled workflows after 60 days with no repo commits, which
// would also silence this heartbeat — but a live pipeline commits daily, and a dead one trips this
// within days, long before the 60-day window. So it covers the realistic outage.
//
//   node scripts/checkFreshness.mjs            # MAX_FRESH_DAYS defaults to 6 (covers a long weekend)
import fs from "node:fs";
import path from "node:path";
import { readHolds, describeHold } from "./quarantine.mjs";
import { ANCHORS } from "./bellwethers.mjs";
import { isStranded, fiscalYearEnd, monthsBehind, latestFy, STRANDED_MONTHS } from "./recordAge.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const MAX_FRESH_DAYS = Number(process.env.MAX_FRESH_DAYS || 6);
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")); } catch { return null; } };
const FILES = ["fundamentals.json", "fundamentals.adr.json", "fundamentals.jp.json", "fundamentals.eu.json", "language.json", "rates.json", "wire.json"];

const stamps = FILES.map((f) => ({ f, asOf: read(f)?.asOf })).filter((x) => typeof x.asOf === "string" && /^\d{4}-\d{2}-\d{2}/.test(x.asOf));
if (!stamps.length) { console.error("❌ No as-of stamps found — cannot verify freshness."); process.exit(1); }

const now = Date.now(); // run-time only, for an age delta; never written anywhere
const ageDays = (iso) => Math.floor((now - Date.parse(iso.slice(0, 10) + "T00:00:00Z")) / 86400000);

console.log(`Data freshness (threshold ${MAX_FRESH_DAYS} days on the newest pool):`);
let freshest = Infinity;
for (const s of stamps.sort((a, b) => (a.asOf < b.asOf ? 1 : -1))) {
  const a = ageDays(s.asOf);
  freshest = Math.min(freshest, a);
  console.log(`  ${s.f.padEnd(26)} as of ${s.asOf}  (${a}d ago)`);
}

const problems = [];
if (freshest > MAX_FRESH_DAYS) {
  problems.push(`STALE: the freshest pool is ${freshest} days old (> ${MAX_FRESH_DAYS}) — the data pipeline appears to have stopped. Check the Fundamentals and Filing Wire workflows.`);
}

// ---- the daily legs, each on its own calendar ----
// The freshest-pool test above is coarse BY DESIGN and cannot see one file stalling while the
// others keep running. That blind spot cost three days of stale wire in August 2026: the filing
// wire stopped committing on the 1st (a golden test pinned to live data broke when a filer
// reported, and the wire cron runs the suite BEFORE its commit step), while the fundamentals
// sweep kept refreshing normally — so the freshest stamp stayed young and this check stayed
// green while readers were served a three-day-old wire under a masthead that says "refreshed
// daily". The highest-cadence promise on the site gets its own threshold.
//
// Two days is the right line, not six: the wire runs weekdays and rewrites its as-of stamp on
// every run, so a healthy pipeline reads 0 days old every weekday afternoon. Two tolerates the
// Friday-to-Sunday gap and still fires on the Monday a run fails, rather than the Tuesday.
const dailyLeg = (file, maxDays, why) => {
  const s = stamps.find((x) => x.f === file);
  if (!s) { problems.push(`${file}: no as-of stamp — ${why}`); return; }
  const a = ageDays(s.asOf);
  console.log(`  ${file.padEnd(26)} as of ${s.asOf}  (${a}d ago)  [daily leg, max ${maxDays}d]`);
  if (a > maxDays) problems.push(`${file} is ${a} days old (> ${maxDays}) — ${why}`);
};
console.log("\nDaily legs (own calendar, independent of the freshest pool):");
dailyLeg("wire.json", 2, "the filing wire commits every weekday; a longer gap means its workflow is failing or its commit step is blocked, and the site is serving a stale wire under a daily promise");

// ---- per-pool legs, and the FLOOR the reader actually sees ----
// The coarse freshest-pool test above cannot see one pool stalling while the others run — and the
// site's "company pages as of" label reads the OLDEST of the four fundamentals pools, so a single
// stalled pool IS the reader-visible date. That is how the label read July 18 on August 4 (the
// discarded Aug-1 monthly run was only ever half-recovered; the ADR pool sat 17 days and every
// check here stayed green). All four pools refresh weekly as of 2026-08-05, so each gets a 10-day
// leg (one missed Monday tolerated, the second cannot hide), and the floor itself gets 14.
console.log("\nPool legs (each weekly as of 2026-08-05):");
const POOL_FILES = ["fundamentals.json", "fundamentals.adr.json", "fundamentals.jp.json", "fundamentals.eu.json"];
for (const f of POOL_FILES) dailyLeg(f, 10, "this pool refreshes weekly; past 10 days its workflow has missed two Mondays and the floor label is dragging");
const poolAges = POOL_FILES.map((f) => stamps.find((x) => x.f === f)).filter(Boolean).map((s) => ({ f: s.f, age: ageDays(s.asOf) }));
if (poolAges.length === POOL_FILES.length) {
  const floor = poolAges.reduce((a, b) => (b.age > a.age ? b : a));
  console.log(`  ${"FLOOR (reader-visible)".padEnd(26)} ${floor.f} at ${floor.age}d`);
  if (floor.age > 14) problems.push(`the reader-visible floor ("company pages as of") is ${floor.age} days old via ${floor.f} — the site is dating itself stale on every page`);
} else {
  problems.push("not all four fundamentals pools carry an as-of stamp — the floor label cannot be trusted");
}

// ---- the monthly leg: the qualitative layer, read per ENTRY rather than per file ----
// The stamp at the top of language.json moves whenever ANY run writes it, including a run of a
// dozen tickers, so it cannot tell a full heal from a touch. What matters is the OLDEST entry:
// the qualitative extractor only improves companies it actually re-visits, and the monthly full
// pass is the only thing that visits everyone.
//
// On 2026-08-01 that pass ran fetch:filings successfully for over three hours, passed every audit,
// then failed an unrelated test and skipped its commit. Hours of work were discarded, nothing
// downstream noticed, and entries stayed frozen at whatever the last landed pass produced —
// Berkshire's business description sat nine words long, extracted before a fix that had already
// shipped. Every check in this file stayed green throughout, because the daily wire kept running.
//
// 45 days is the line: the cron is monthly, so a healthy pool reads at most ~31 days plus slack
// for a long run and one retry. Two missed months cannot hide.
const MAX_LANG_DAYS = Number(process.env.MAX_LANG_DAYS || 45);
const lang = read("language.json");
if (lang?.companies) {
  // An entry held in quarantine (scripts/quarantine.mjs) is old ON PURPOSE: its fresh extraction
  // failed a gate and the published one was kept. It says nothing about whether the full pass
  // landed, so it is left out of this leg and aged by the quarantine leg below instead — otherwise
  // one held company would read as "the monthly re-extraction has not landed" for everyone.
  const entries = Object.values(lang.companies).filter((e) => !e?.quarantine);
  const stamped = entries.filter((e) => typeof e?.builtAt === "string" && /^\d{4}-\d{2}-\d{2}/.test(e.builtAt));
  const unstamped = entries.length - stamped.length;
  if (!stamped.length) {
    problems.push(`language.json: ${entries.length} entries and not one builtAt stamp — the qualitative layer predates the stamp, so a heal that never lands cannot be detected`);
  } else {
    const oldest = stamped.map((e) => e.builtAt.slice(0, 10)).sort()[0];
    const age = ageDays(oldest);
    console.log(`  ${"language.json (entries)".padEnd(26)} oldest extraction ${oldest}  (${age}d ago)  [monthly leg, max ${MAX_LANG_DAYS}d]`);
    if (age > MAX_LANG_DAYS) {
      problems.push(`the oldest language entry was extracted ${age} days ago (> ${MAX_LANG_DAYS}) — the monthly full re-extraction has not landed, so every extractor fix since is reaching only the companies that happened to file`);
    }
    // A pass that dies halfway leaves most of the pool unstamped while the rest looks current.
    if (unstamped > entries.length * 0.05) {
      problems.push(`${unstamped} of ${entries.length} language entries carry no builtAt stamp — the last full pass did not finish`);
    }
  }
}

// ---- quarantine: companies held at their last published state (scripts/quarantine.mjs) ----
// A refresh no longer blocks on one bad filer; it holds that company back and publishes the rest,
// so the pool stamps above stay fresh while the held company's page does not move. The hold must
// not become the new silent freeze: every hold is listed here daily, and an old one fails the
// heartbeat — by then the gate or the extraction needs a human, not another run of the prior data.
// A held record (or a name withheld from the pool) gets QUARANTINE_MAX_DAYS, default 30: the pools
// refetch weekly, so that is four failed attempts. A hold on the filing-language entry alone gets
// the monthly leg's own line (MAX_LANG_DAYS, 45): the language pass is monthly, so one that was only
// held alongside a record clears on the next pass, and one that fails two passes running cannot hide.
{
  const QMAX = Number(process.env.QUARANTINE_MAX_DAYS || 30);
  const holds = readHolds(dataDir);
  if (holds.length) console.log("\nQuarantine (held at the last published state while the rest of the pool refreshes):");
  for (const q of holds) {
    // The record (or the withheld name) and the language entry age on their own clocks: a record
    // that is held again today must not hide a language entry that has been held for two passes.
    const recAge = (q.record || q.action === "withheld") && q.since ? ageDays(q.since) : null;
    const langAge = q.language && q.languageSince ? ageDays(q.languageSince) : null;
    const gates = [...new Set((q.gates || []).map((g) => g.gate))].join(", ") || "gate not recorded";
    const ages = [recAge != null ? `${recAge}d [max ${QMAX}d]` : null, langAge != null ? `language ${langAge}d [max ${MAX_LANG_DAYS}d]` : null].filter(Boolean).join(", ");
    console.log(`  ${`${q.pool}/${q.ticker}`.padEnd(26)} ${describeHold(q)}, ${ages}  (${gates})`);
    const over = [recAge != null && recAge > QMAX ? `${recAge} days (> ${QMAX})` : null, langAge != null && langAge > MAX_LANG_DAYS ? `its filing-language entry ${langAge} days (> ${MAX_LANG_DAYS})` : null].filter(Boolean);
    if (over.length) problems.push(`${q.pool}/${q.ticker} has been quarantined ${over.join(", ")}: ${describeHold(q)}, on ${gates} — fix the gate or the extraction (node scripts/applyQuarantine.mjs --list shows the reason)`);
  }
}

// ---- European records the source could not be read for ----
// The Europe fetch keeps the record on file when a company's filings cannot be downloaded
// (scripts/fetchEuFundamentals.mjs), marks it with the day that began (`unreadSince`), and asks
// again on every run. Each is listed here daily. One that has gone unread for more than
// EU_UNREAD_MAX_DAYS (21: three weekly runs) fails the heartbeat: by then it is not a slow day at
// the source but a filing the fetch can no longer reach, and that company's page has stopped moving.
{
  const UMAX = Number(process.env.EU_UNREAD_MAX_DAYS || 21);
  const unreadEu = (read("fundamentals.eu.json")?.companies || []).filter((c) => typeof c.unreadSince === "string" && /^\d{4}-\d{2}-\d{2}/.test(c.unreadSince));
  if (unreadEu.length) console.log("\nEurope, not read from the source (the record on file is kept, and asked for again each run):");
  for (const c of unreadEu) {
    const a = ageDays(c.unreadSince);
    console.log(`  ${`EU/${c.ticker}`.padEnd(26)} unread since ${c.unreadSince}  (${a}d)  [max ${UMAX}d]`);
    if (a > UMAX) problems.push(`EU/${c.ticker} has not been read from filings.xbrl.org since ${c.unreadSince} (${a} days, > ${UMAX}) — its record is frozen at FY${c.fy ?? "?"}; the Fundamentals (Europe) run log names the download that fails`);
  }
}

// ---- ADR records the SEC read could not replace ----
// The ADR fetch keeps a sound record on file when today's read of that company cannot be shown: the
// read came back below the quality floor, or the SEC returned nothing for the ticker
// (scripts/adrPool.mjs). It marks the record with the day that began (`unreadSince`) and asks again
// on every run. Each is listed here daily, because the pool's own stamp moves with the rest and
// says nothing about them. One that has gone unread for more than ADR_UNREAD_MAX_DAYS (45) fails
// the heartbeat. That is six weekly runs and one monthly rebuild of the universe. The rebuild is
// what cures most of them: of the 19 tickers the SEC returned nothing for on 2026-12-18, ten had
// been renamed by their company and nine had left US listing or filed to, and a rebuilt universe
// carries neither. A record still marked after it is one the SEC does answer for, with something
// the fetch cannot show (four that day, Brookfield among them). The run log names the registrant
// it read, and only a person can say whether that is the company.
{
  const UMAX = Number(process.env.ADR_UNREAD_MAX_DAYS || 45);
  const unreadAdr = (read("fundamentals.adr.json")?.companies || []).filter((c) => typeof c.unreadSince === "string" && /^\d{4}-\d{2}-\d{2}/.test(c.unreadSince));
  if (unreadAdr.length) console.log("\nADR, not read from the SEC (the record on file is kept, and asked for again each run):");
  for (const c of unreadAdr) {
    const a = ageDays(c.unreadSince);
    console.log(`  ${`ADR/${c.ticker}`.padEnd(26)} unread since ${c.unreadSince}  (${a}d)  [max ${UMAX}d]`);
    if (a > UMAX) problems.push(`ADR/${c.ticker} has not been read from the SEC since ${c.unreadSince} (${a} days, > ${UMAX}) — its record is frozen at FY${c.fy ?? "?"}. The Fundamentals run log says why: "no CIK" is a ticker that was renamed or delisted, which leaves when the universe is rebuilt (the monthly run, or rebuild_universe on the Fundamentals workflow); "below quality floor as read today (CIK …)" names the registrant the SEC now lists under that ticker, and scripts/cikResolve.mjs holds the override if that is the wrong one`);
  }
}

// ---- the ADR withhold line, seen coming ----
// The ADR fetch withholds a record two annual reports behind (30 months after its fiscal year end,
// scripts/adrPool.mjs) and writes the pool without it, and the coverage audit fails a refresh whose
// ADR pool has fallen more than 8% below its high-water mark (catalog-shrink, auditCoverage.mjs).
// One company crossing the line is a page that goes dark, which is the rule working. A cohort
// crossing it together stops every Fundamentals refresh on the same day, with nothing about the
// data having changed. That was two weeks off when it was found, on 2026-12-18: 116 ADR records
// sat at fiscal 2024 because the SEC's company-facts API did not carry the 2025 reports their
// filers had filed, the line was then 24 months, and nothing anywhere said a word. So count the
// records that will have crossed within ADR_CLIFF_LEAD_MONTHS (2), and fail while their leaving
// would take the pool under the audit's floor. The same cohort reaches today's line on 2027-07-01
// if its records are still at fiscal 2024 by then, and this starts saying so on 2027-05-01.
{
  const LEAD = Number(process.env.ADR_CLIFF_LEAD_MONTHS || 2);
  const SHRINK_FLOOR = 0.92, SHRINK_MIN_BASE = 200; // the catalog-shrink guard's own numbers in auditCoverage.mjs: change both together
  const pool = read("fundamentals.adr.json")?.companies || [];
  const base = Number(read("coverage-baseline.json")?.ADR) || 0;
  const near = pool.filter((c) => typeof c.periodEnd === "string" && (monthsBehind({ periodEnd: c.periodEnd }) ?? -1) >= STRANDED_MONTHS - LEAD);
  const after = pool.length - near.length;
  if (near.length) console.log(`\nADR records within ${LEAD} months of the withhold line (${STRANDED_MONTHS} months after the fiscal year end): ${near.length} of ${pool.length}; the pool without them would be ${after}${base ? ` against a floor of ${Math.ceil(base * SHRINK_FLOOR)}` : ""}`);
  if (near.length && base >= SHRINK_MIN_BASE && after < base * SHRINK_FLOOR) {
    const some = near.slice(0, 8).map((c) => `${c.ticker} FY${c.fy ?? "?"}`).join(", ") + (near.length > 8 ? ", …" : "");
    problems.push(`${near.length} of ${pool.length} ADR records will be two annual reports behind within ${LEAD} months, and the fetch withholds a record at that line (${some}). The pool would fall to ${after}, under the coverage audit's floor of ${Math.ceil(base * SHRINK_FLOOR)} (92% of its high of ${base}), and every Fundamentals refresh would then stop on catalog-shrink. Their newer annual reports are not being read: fix that read, or lower ADR in src/data/coverage-baseline.json if these companies are to go`);
  }
}

// ---- bellwethers two annual reports behind ----
// auditIntegrity blocks a refresh that REPLACES a bellwether's record with a stranded one. A
// bellwether whose published record simply ages past the line (30 months after its fiscal year end,
// scripts/recordAge.mjs) is a different event: blocking every refresh over a record that is already
// live protects nothing, so the audit only warns — and this is where it becomes an alarm, daily,
// until that company's fetch picks up its newer filings.
{
  const POOL_OF = { US: "fundamentals.json", ADR: "fundamentals.adr.json", JP: "fundamentals.jp.json", EU: "fundamentals.eu.json" };
  for (const [pool, tickers] of Object.entries(ANCHORS)) {
    const by = new Map((read(POOL_OF[pool])?.companies || []).map((c) => [String(c.ticker).toUpperCase(), c]));
    for (const t of tickers) {
      const c = by.get(t);
      if (c && isStranded(c)) problems.push(`bellwether ${pool}/${t} is stranded at FY${latestFy(c) ?? "?"}: its fiscal year ended ${fiscalYearEnd(c)}, ${monthsBehind(c)} months ago, so two annual reports are missing — its fetch is not picking up the newer filings`);
    }
  }
}

// ---- rates legs: the valuation's bond anchor and every ADR/JP translation's USD basis ----
// Each leg of fetchRates fails soft and carries its prior value forever, so a permanently
// broken source (URL change, key requirement) freezes a leg silently while the wire keeps the
// masthead fresh. Assert each leg's own age here, plus a plausibility band so a mis-parsed
// value (0.42 where 4.2 was meant) can't sit unnoticed either.
const rates = read("rates.json");
if (rates) {
  console.log("\nRates legs:");
  const leg = (name, asOf, maxDays, val, lo, hi) => {
    if (!asOf) { problems.push(`rates.${name}: no as-of stamp`); return; }
    const a = ageDays(asOf);
    console.log(`  ${name.padEnd(24)} as of ${asOf}  (${a}d ago)  value ${val}`);
    if (a > maxDays) problems.push(`rates.${name} is ${a} days old (> ${maxDays}) — its source has likely broken while other refreshes kept running`);
    if (typeof val !== "number" || val < lo || val > hi) problems.push(`rates.${name} value ${val} is outside the plausibility band ${lo}–${hi}`);
  };
  // Thresholds carry each source's own calendar: DGS10 is daily but lags a business day and
  // pauses over holidays (10d covers the worst holiday cluster); the JGB series is MONTHLY and
  // publishes 5-8 weeks behind, so a May point in July is normal (100d catches a true freeze);
  // FX is daily (5d covers a long weekend).
  leg("tenYear (US 10-yr)", rates.asOf, 10, rates.tenYear, 0.3, 15);
  leg("jp10y (10-yr JGB)", rates.jp10yAsOf, 100, rates.jp10y, -1, 10);
  leg("fx (USDJPY sanity)", rates.fxAsOf, 5, rates.fx?.JPY ? 1 / rates.fx.JPY : undefined, 60, 300);
} else {
  problems.push("rates.json missing or unreadable — valuation bond anchor and ADR FX are unverified");
}

if (problems.length) {
  console.error("\n❌ " + problems.join("\n❌ "));
  process.exit(1);
}
console.log(`\n✅ Pipeline alive: freshest pool is ${freshest} day(s) old; rates legs current and plausible.`);
