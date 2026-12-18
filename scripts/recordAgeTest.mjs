#!/usr/bin/env node
// recordAgeTest.mjs — offline test for the "two annual reports behind" rule (scripts/recordAge.mjs)
// and the two places that act on it: auditIntegrity's bellwether check and the heartbeat
// (scripts/checkFreshness.mjs). Everything runs in a scratch data dir, never src/data.
//
// What it pins: the rule has no New Year cliff (a December year-end record a year behind is not
// "stranded" on January 1); a refresh that REPLACES a bellwether with a stranded record is an
// error; one that merely aged in place does not block a refresh and fails the heartbeat instead;
// the heartbeat ages a quarantined record and a quarantined filing-language entry on their own
// clocks; it fails on a European record the source has not been readable for in three weeks, and
// on an ADR record the SEC read has not replaced in forty-five days; and it fails two months ahead
// of a cohort of ADR records reaching the fetch's withhold line together.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { STRANDED_MONTHS, fiscalYearEnd, monthsBehind, isStranded, latestFy } from "./recordAge.mjs";
import { ANCHORS } from "./bellwethers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };
const at = (iso) => new Date(iso + "T12:00:00Z");

// ---- the rule ----
const dec2024 = { fy: 2024, periodEnd: "2024-12-31" };
check("the line is 30 months after the fiscal year end", STRANDED_MONTHS === 30);
check("the fiscal year end is the record's periodEnd", fiscalYearEnd(dec2024) === "2024-12-31");
check("…or December 31 of its fiscal year when it carries no date", fiscalYearEnd({ fy: 2023 }) === "2023-12-31");
check("…or of the newest year in its history", fiscalYearEnd({ history: [{ fy: 2021 }, { fy: 2022 }] }) === "2022-12-31" && latestFy({ history: [{ fy: 2021 }, { fy: 2022 }] }) === 2022);
check("a record with no fiscal year at all is not judged", fiscalYearEnd({}) === null && monthsBehind({}) === null && isStranded({}) === false);
check("months are whole months", monthsBehind(dec2024, at("2027-06-30")) === 29 && monthsBehind(dec2024, at("2027-07-01")) === 30 && monthsBehind({ periodEnd: "2026-01-31" }, at("2026-02-28")) === 0);
// The New Year cliff: on 2027-01-01 the old rule (nowYear − fy ≥ 3) called this record stranded.
check("a December FY2024 record is not stranded on New Year's Day 2027 (one report behind, not two)", !isStranded(dec2024, at("2027-01-01")), monthsBehind(dec2024, at("2027-01-01")));
check("…nor through the spring, while the second report is still inside its filing window", !isStranded(dec2024, at("2027-04-30")) && !isStranded(dec2024, at("2027-06-30")));
check("…and is stranded from July 1, once that window has closed", isStranded(dec2024, at("2027-07-01")) && isStranded(dec2024, at("2028-01-01")));
check("a December FY2023 record is stranded today, as under the old rule", isStranded({ fy: 2023, periodEnd: "2023-12-31" }, at("2026-12-18")));
check("a January year-end is measured from its own date, not the calendar year", !isStranded({ fy: 2026, periodEnd: "2026-01-31" }, at("2028-07-30")) && isStranded({ fy: 2026, periodEnd: "2026-01-31" }, at("2028-07-31")));
check("a June year-end likewise", !isStranded({ fy: 2024, periodEnd: "2024-06-30" }, at("2026-12-29")) && isStranded({ fy: 2024, periodEnd: "2024-06-30" }, at("2026-12-30")));

// ---- the two gates, on a scratch catalog of nothing but the bellwethers ----
const root = fs.mkdtempSync(path.join(os.tmpdir(), "recordage-"));
const data = path.join(root, "src", "data"), prior = path.join(root, "prior");
fs.mkdirSync(data, { recursive: true });
const FILES = { US: "fundamentals.json", ADR: "fundamentals.adr.json", JP: "fundamentals.jp.json", EU: "fundamentals.eu.json" };
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const monthsAgo = (n) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
const today = day(0);
// (LVMH's operating income is the figure euTest pins on the real pool, so the fixture carries it.)
const company = (ticker, end = monthsAgo(8)) => ({ ticker, name: ticker, sic: "3570", fy: Number(end.slice(0, 4)), periodEnd: end, lines: { revenue: 1e11, operatingIncome: ticker === "MC" ? 18907000000 : 1e10, netIncome: 1e9, sharesDiluted: 1e8 } });
const write = (dir, f, obj) => fs.writeFileSync(path.join(dir, f), JSON.stringify(obj) + "\n");
// A healthy catalog; `edit(pool, companies, top)` may change one pool before it is written.
const build = (dir, edit = () => {}) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [pool, f] of Object.entries(FILES)) {
    const top = { asOf: today, companies: ANCHORS[pool].map((t) => company(t)) };
    edit(pool, top.companies, top);
    write(dir, f, top);
  }
  write(dir, "wire.json", { asOf: today, items: [] });
  write(dir, "rates.json", { asOf: today, tenYear: 4.5, jp10yAsOf: today, jp10y: 2, fxAsOf: today, fx: { JPY: 1 / 150 } });
  write(dir, "language.json", { asOf: today, companies: Object.fromEntries(ANCHORS.US.map((t) => [t, { fy: "2026", builtAt: today }])) });
};
const strand = (ticker, end) => (pool, companies) => { const i = companies.findIndex((c) => c.ticker === ticker); if (i >= 0) companies[i] = company(ticker, end); };
const node = (script, env = {}) => spawnSync(process.execPath, [path.join(here, script)], { cwd: root, env: { ...process.env, PRIOR_DIR: "", QUARANTINE_FILE: "", QUARANTINE_POOLS: "", POOLS: "", GITHUB_ACTIONS: "", ...env }, encoding: "utf8" });
const integrity = (env) => node("auditIntegrity.mjs", env);
const heartbeat = () => node("checkFreshness.mjs");
const OLD = monthsAgo(40), OLDER = monthsAgo(52);

build(data);
let r = integrity();
check("a catalog of current bellwethers passes the integrity audit", r.status === 0, r.stdout + r.stderr);
r = heartbeat();
check("…and the heartbeat", r.status === 0, r.stdout + r.stderr);

// One bellwether two reports behind, with no snapshot to say how it got there: an error, as before.
build(data, strand("TSM", OLD));
r = integrity();
check("a stranded bellwether fails the audit when there is no snapshot to compare", r.status === 1 && /\[anchor-stale\] ADR\/TSM/.test(r.stdout), r.stdout);
// The same record was already the published one: it aged in place. No refresh is blocked…
build(prior, strand("TSM", OLD));
r = integrity({ PRIOR_DIR: prior });
check("a bellwether that aged in place only warns, so no refresh is blocked", r.status === 0 && /WARN\s+\[anchor-stale\] ADR\/TSM.*aged in place/.test(r.stdout), r.stdout);
// …even in the refresh of a different pool, which could not hold it anyway.
r = integrity({ PRIOR_DIR: prior, QUARANTINE_FILE: path.join(root, "q1.jsonl"), QUARANTINE_POOLS: "US" });
check("…nor recorded as a quarantine: nothing about it is being published", r.status === 0 && !fs.existsSync(path.join(root, "q1.jsonl")), r.stdout);
// …and the heartbeat is where it becomes an alarm.
r = heartbeat();
check("the heartbeat fails on a stranded bellwether and names it", r.status === 1 && /bellwether ADR\/TSM is stranded at FY\d{4}/.test(r.stderr), r.stderr);
// The published record was older still, and this fetch improved it without catching up: not a regression.
build(prior, strand("TSM", OLDER));
r = integrity({ PRIOR_DIR: prior });
check("a fetch that improves a stranded bellwether without catching up is not blocked either", r.status === 0, r.stdout);
// The published record was current and this fetch replaced it with a stranded one (Campari, 2026-12-07).
build(prior);
build(data, strand("CPR", OLD));
r = integrity({ PRIOR_DIR: prior });
check("a fetch that replaces a current bellwether with a stranded record is an error", r.status === 1 && /FAIL\s+\[anchor-stale\] EU\/CPR.*a stale carry-over/.test(r.stdout), r.stdout);
r = integrity({ PRIOR_DIR: prior, QUARANTINE_FILE: path.join(root, "q2.jsonl"), QUARANTINE_POOLS: "EU" });
const q2 = fs.existsSync(path.join(root, "q2.jsonl")) ? fs.readFileSync(path.join(root, "q2.jsonl"), "utf8") : "";
check("…which the EU refresh records, to hold that one company at its published record", r.status === 0 && /"pool":"EU","ticker":"CPR","gate":"integrity:anchor-stale"/.test(q2), q2 + r.stdout);
r = integrity({ PRIOR_DIR: prior, QUARANTINE_FILE: path.join(root, "q3.jsonl"), QUARANTINE_POOLS: "US,ADR" });
check("…and which still fails a refresh that does not publish the EU pool", r.status === 1 && !fs.existsSync(path.join(root, "q3.jsonl")), r.stdout);

// ---- a record that went backwards between refreshes ----
// Not stranded, not a bellwether problem as such: last week's record ended a year later than this
// week's. A degraded fetch (the source served fewer filings) replaced the newer record.
const LAST_YEAR = monthsAgo(20);
build(prior);
build(data, strand("RMS", LAST_YEAR));
r = integrity();
check("without a snapshot a record that went backwards cannot be seen", r.status === 0, r.stdout);
r = integrity({ PRIOR_DIR: prior });
check("with one, a latest fiscal year that went backwards is an error", r.status === 1 && /FAIL\s+\[record-regressed\] EU\/RMS/.test(r.stdout), r.stdout);
build(data, (pool, companies) => { if (pool === "EU") companies.find((c) => c.ticker === "RMS").lines.revenue = 2e11; });
r = integrity({ PRIOR_DIR: prior });
check("a record that changed without going backwards is not", r.status === 0, r.stdout);
// A ticker reassigned to another company: the new filer's latest year may well end earlier.
const filer = (lei, end) => (pool, companies) => { const i = companies.findIndex((c) => c.ticker === "RMS"); if (i >= 0) companies[i] = { ...company("RMS", end), lei }; };
build(prior, filer("LEI-OF-THE-OLD-COMPANY"));
build(data, filer("LEI-OF-THE-NEW-COMPANY", LAST_YEAR));
r = integrity({ PRIOR_DIR: prior });
check("a ticker that now belongs to a different filer is not a record going backwards", r.status === 0 && !/record-regressed/.test(r.stdout), r.stdout);
build(data, filer("LEI-OF-THE-OLD-COMPANY", LAST_YEAR));
r = integrity({ PRIOR_DIR: prior });
check("…while the same filer going backwards still is", r.status === 1 && /FAIL\s+\[record-regressed\] EU\/RMS/.test(r.stdout), r.stdout);

// ---- the whole step, as the workflows run it: collect, then hold, then the gate runs strictly ----
build(prior);
build(data, strand("RMS", LAST_YEAR));
const qfile = path.join(root, "queue.jsonl");
const flow = { QUARANTINE_FILE: qfile, QUARANTINE_POOLS: "EU", POOLS: "EU", PRIOR_DIR: prior };
r = node("collectQuarantine.mjs", flow);
const queue = fs.readFileSync(qfile, "utf8");
check("collectQuarantine runs the per-company gates and records the company that went backwards", r.status === 0 && /"pool":"EU","ticker":"RMS","gate":"integrity:record-regressed"/.test(queue), queue + r.stdout);
check("…and nothing else from this catalog", queue.trim().split("\n").length === 1, queue);
r = node("applyQuarantine.mjs", flow);
const rms = JSON.parse(fs.readFileSync(path.join(data, FILES.EU), "utf8")).companies.find((c) => c.ticker === "RMS");
check("applyQuarantine puts it back on the published record, marked", r.status === 0 && rms.periodEnd === monthsAgo(8) && rms.quarantine?.gates?.[0]?.gate === "integrity:record-regressed", r.stdout + r.stderr);
r = integrity({ PRIOR_DIR: prior });
check("after which the audit passes strictly, and the refresh can publish the rest", r.status === 0, r.stdout);
r = node("collectQuarantine.mjs", { ...flow, QUARANTINE_FILE: "" });
check("collectQuarantine refuses to run without a queue file", r.status === 1);

// ---- the heartbeat's quarantine leg ----
const hold = (since) => ({ since, gates: [{ gate: "correctnessGates", reason: "pin" }] });
// A healthy catalog with AAPL's record and/or its filing-language entry held since the given days.
const scenario = ({ record, language }) => {
  build(data, (pool, companies) => { if (pool === "US" && record) companies.find((c) => c.ticker === "AAPL").quarantine = hold(record); });
  if (language) {
    const f = JSON.parse(fs.readFileSync(path.join(data, "language.json"), "utf8"));
    f.companies.AAPL = { fy: "2025", builtAt: day(120), quarantine: hold(language) };
    write(data, "language.json", f);
  }
  return heartbeat();
};

r = scenario({ record: day(20) });
check("a record held for 20 days is listed but does not fail the heartbeat", r.status === 0 && /US\/AAPL\s+held at its published FY\d{4} record, \d+d \[max 30d\]/.test(r.stdout), r.stdout + r.stderr);
r = scenario({ record: day(40) });
check("a record held for 40 days fails it", r.status === 1 && /US\/AAPL has been quarantined \d+ days \(> 30\)/.test(r.stderr), r.stderr);
r = scenario({ language: day(35) });
check("a held filing-language entry does not read as a missed monthly pass, and gets 45 days", r.status === 0 && /filing language held/.test(r.stdout), r.stdout + r.stderr);
r = scenario({ language: day(55) });
check("…and fails the heartbeat after that", r.status === 1 && /its filing-language entry \d+ days \(> 45\)/.test(r.stderr), r.stderr);
r = scenario({ record: day(3), language: day(55) });
check("a record held again this week does not hide a language entry held for two passes", r.status === 1 && /US\/AAPL has been quarantined its filing-language entry \d+ days/.test(r.stderr), r.stderr);
// An entry nobody is holding that is simply old IS the missed monthly pass.
build(data);
{
  const f = JSON.parse(fs.readFileSync(path.join(data, "language.json"), "utf8"));
  f.companies.AAPL = { fy: "2025", builtAt: day(120) };
  write(data, "language.json", f);
}
r = heartbeat();
check("an old entry that is not held still fails the monthly leg", r.status === 1 && /oldest language entry was extracted \d+ days ago/.test(r.stderr), r.stderr);

// ---- the heartbeat's Europe leg: a record the source could not be read for ----
// The Europe fetch keeps such a record and marks it with the day that began (`unreadSince`,
// scripts/fetchEuFundamentals.mjs). Three weekly runs is the line.
const unreadSince = (since) => { build(data, (pool, companies) => { if (pool === "EU") companies.find((c) => c.ticker === "RMS").unreadSince = since; }); return heartbeat(); };
r = unreadSince(day(8));
check("a European record unread for 8 days is listed but does not fail the heartbeat", r.status === 0 && /EU\/RMS\s+unread since \d{4}-\d{2}-\d{2}\s+\(8d\)\s+\[max 21d\]/.test(r.stdout), r.stdout + r.stderr);
r = unreadSince(day(21));
check("…nor on the day of the third weekly run", r.status === 0, r.stdout + r.stderr);
r = unreadSince(day(22));
check("one unread for longer than three weeks fails it, by name", r.status === 1 && /EU\/RMS has not been read from filings\.xbrl\.org since \d{4}-\d{2}-\d{2} \(22 days, > 21\)/.test(r.stderr), r.stderr);
build(data);
r = heartbeat();
check("with no record marked the heartbeat says nothing about it", r.status === 0 && !/unread since/.test(r.stdout), r.stdout);

// ---- the heartbeat's ADR leg: a record the SEC read could not replace ----
// The ADR fetch keeps a sound record on file when today's read cannot be shown or nothing came back
// for the ticker, and marks it the same way (scripts/adrPool.mjs). Six weekly runs and one monthly
// rebuild of the universe is the line.
const adrUnreadSince = (since, ticker = "SAP") => { build(data, (pool, companies) => { if (pool === "ADR") companies.find((c) => c.ticker === ticker).unreadSince = since; }); return heartbeat(); };
r = adrUnreadSince(day(8));
check("an ADR record unread for 8 days is listed but does not fail the heartbeat", r.status === 0 && /ADR\/SAP\s+unread since \d{4}-\d{2}-\d{2}\s+\(8d\)\s+\[max 45d\]/.test(r.stdout), r.stdout + r.stderr);
r = adrUnreadSince(day(45));
check("…nor on the forty-fifth day", r.status === 0 && /ADR\/SAP\s+unread since/.test(r.stdout), r.stdout + r.stderr);
r = adrUnreadSince(day(46));
check("one unread for longer than that fails it, by name", r.status === 1 && /ADR\/SAP has not been read from the SEC since \d{4}-\d{2}-\d{2} \(46 days, > 45\)/.test(r.stderr), r.stderr);
check("…and the European line is not applied to it", !/EU\/SAP/.test(r.stdout + r.stderr) && !/filings\.xbrl\.org/.test(r.stderr), r.stderr);
r = adrUnreadSince("not a date");
check("a mark that is not a date is not read as one", r.status === 0 && !/unread since/.test(r.stdout), r.stdout + r.stderr);

// ---- the heartbeat's early warning: a cohort nearing the ADR withhold line ----
// The ADR fetch withholds a record two annual reports behind (30 months, scripts/adrPool.mjs), and
// the coverage audit fails a refresh whose ADR pool has fallen more than 8% below its high. So a
// cohort that reaches the line together stops every refresh on one day. A pool of 314 with a high
// of 314 has a floor of 289: 25 records leaving is survivable, 26 is not.
const fillers = (count, months) => (pool, companies) => { if (pool === "ADR") for (let i = 0; i < 300; i++) companies.push(company(`F${String(i).padStart(3, "0")}`, i < count ? monthsAgo(months) : monthsAgo(8))); };
const cohort = (count, months, baseline = 314) => {
  build(data, fillers(count, months));
  if (baseline != null) write(data, "coverage-baseline.json", { ADR: baseline });
  return heartbeat();
};
r = cohort(25, 28);
check("25 of 314 ADR records two months from the withhold line are counted, and the pool survives their leaving", r.status === 0 && /ADR records within 2 months of the withhold line \(30 months after the fiscal year end\): 25 of 314; the pool without them would be 289 against a floor of 289/.test(r.stdout), r.stdout + r.stderr);
r = cohort(26, 28);
check("26 would take the pool under the audit's floor, so the heartbeat fails two months ahead", r.status === 1 && /26 of 314 ADR records will be two annual reports behind within 2 months.*The pool would fall to 288, under the coverage audit's floor of 289 \(92% of its high of 314\)/.test(r.stderr), r.stderr);
check("…naming some of them, with the year each is stuck at", /\(F000 FY\d{4}, F001 FY\d{4}, .*, …\)/.test(r.stderr), r.stderr);
r = cohort(26, 27);
check("the same cohort three months from the line is not counted yet", r.status === 0 && !/withhold line/.test(r.stdout), r.stdout + r.stderr);
r = cohort(26, 40);
check("records already past the line and still in the pool count too", r.status === 1 && /26 of 314 ADR records/.test(r.stderr), r.stderr);
r = cohort(26, 28, null);
check("with no high-water mark on file the count is printed and nothing fails", r.status === 0 && /: 26 of 314; the pool without them would be 288$/m.test(r.stdout), r.stdout + r.stderr);
// The heartbeat's floor is the coverage audit's own: take the cohort out, as the fetch would, and
// the audit's catalog-shrink guard fails at 26 and not at 25.
const shrunk = (count) => {
  build(data, (pool, companies) => { if (pool === "ADR") { fillers(0, 8)(pool, companies); companies.splice(companies.length - count, count); } });
  write(data, "coverage-baseline.json", { ADR: 314 });
  return node("auditCoverage.mjs");
};
r = shrunk(26);
check("the coverage audit fails a pool of 288 against a high of 314", /FAIL\s+ADR\s+catalog-shrink\s+288 companies, down from a high of 314/.test(r.stdout), r.stdout.slice(-1500) + r.stderr);
r = shrunk(25);
check("…and passes one of 289, the same line the heartbeat draws", !/catalog-shrink/.test(r.stdout) && /ADR\s+\(289 companies/.test(r.stdout), r.stdout.slice(-1500) + r.stderr);

fs.rmSync(root, { recursive: true, force: true });
console.log(`\nrecordAgeTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
