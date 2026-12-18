#!/usr/bin/env node
// auditCoverage.mjs — the cross-pool ingestion guardrail.
//
// The other gates (auditData, auditJp, auditBelievability, auditLanguage) check that a figure, where
// present, is sane. This one checks the thing they don't: that the data the GBM analysis actually needs
// is PRESENT, FRESH, and hasn't quietly cratered for a whole pool. A scheduled fetch can fail softly —
// a taxonomy shift drops depreciation across a cohort, an API outage stops an entire pool refreshing,
// a carry-over masks a company that has gone stale for good — and none of that is a per-company
// contradiction, so none of the other gates catch it. It would just ship, quietly thinner each week.
//
// So this encodes what an owner needs to reason the GBM way, as enforced invariants across all three
// fundamentals pools (US, ADR, Japan):
//   - a top line (the headline),
//   - owner-earnings inputs — operating cash flow AND capex (Buffett's figure can't be formed without both),
//   - depreciation (without it, maintenance capex falls back to TOTAL capex and owner earnings are
//     overstated — a silent, systematic error if a cohort loses the tag),
//   - a multi-year record deep enough to read through a cycle (Graham's "average the years"),
//   - a share count (every per-share read and the reverse-DCF need it),
//   - and freshness — that a company isn't stranded on an old fiscal year while its pool moved on.
//
// Floors are set as CATASTROPHE lines — well below today's coverage, with headroom — so a real cliff
// turns the run red and blocks the commit, while normal week-to-week drift does not. The known-thin
// realities (the ADR pool carries less capital-allocation and depreciation history; Japan's EDINET
// five-year summary caps its record at ~5 years) are surfaced as WARNINGS, not failures: visible, never
// blocking, because they are properties of the source, not regressions to fix.
//
//   npm run audit:coverage
//   npm run audit:coverage -- --strict   # warnings also fail (for a hard pre-release check)

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isStranded } from "./recordAge.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const load = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")); } catch { return {}; } };
const STRICT = process.argv.includes("--strict");
const nowYear = new Date().getUTCFullYear();

// The language layer is keyed by ticker (US + ADR; Japanese filings are not machine-read by design).
const language = load("language.json").companies || {};
const segments = load("segments.json").companies || {};

// Owner-earnings inputs for a year's `lines`: operating cash flow AND capex both present.
const hasOE = (L) => L && L.cashFromOps != null && L.capex != null;
const latestFy = (c) => {
  const ys = (c.history || []).map((h) => h?.fy).filter((v) => v != null);
  return c.fy != null ? Number(c.fy) : ys.length ? Math.max(...ys.map(Number)) : null;
};
// Years in the record (history + the headline year) that carry owner-earnings inputs.
const oeYears = (c) => {
  const rows = [...(c.history || []).map((h) => h?.lines), c.lines].filter(Boolean);
  return rows.filter(hasOE).length;
};
const frac = (n, d) => (d ? n / d : 1);

const findings = [];
const note = (level, pool, code, msg) => findings.push({ level, pool, code, msg });

// Each pool: the file, the through-cycle depth its source can support (Japan's EDINET caps at ~5
// years; SEC reaches ~10), and whether the language layer covers it.
const POOLS = [
  { key: "US", file: "fundamentals.json", cycle: 7, hasLanguage: true, hasSegments: true },
  { key: "ADR", file: "fundamentals.adr.json", cycle: 7, hasLanguage: true, hasSegments: false, thinCapitalAlloc: true },
  { key: "JP", file: "fundamentals.jp.json", cycle: 5, hasLanguage: false, hasSegments: false, thinCapitalAlloc: true },
  // Europe (ESEF): thinnest of the pools by design. filings.xbrl.org gives every issuer's revenue,
  // earnings, balance sheet and (derived from EPS) share count cleanly, but capex and depreciation are
  // tagged idiosyncratically across countries — many ESEF filers report no clean capex line at all — so
  // owner earnings resolve for only about half the pool. oeFloor holds it to that ESEF reality: the guard
  // still catches a crater (a drop well below it) without false-failing on the data Europe simply lacks.
  { key: "EU", file: "fundamentals.eu.json", cycle: 5, hasLanguage: false, hasSegments: false, thinCapitalAlloc: true, oeFloor: 0.5, cycleFloor: 0.3 },
];

const report = [];
for (const P of POOLS) {
  const companies = load(P.file).companies || [];
  const n = companies.length;
  if (!n) { note("error", P.key, "pool-empty", `${P.file} has no companies — the pool failed to load or fetch`); continue; }

  const lead = Math.max(...companies.map(latestFy).filter((v) => v != null), 0);
  const withRev = companies.filter((c) => (c.lines?.revenue || 0) > 0).length;
  const withOE = companies.filter((c) => hasOE(c.lines)).length;
  const withDep = companies.filter((c) => c.lines?.depreciation != null).length;
  const withShares = companies.filter((c) => (c.lines?.sharesDiluted || 0) > 0).length;
  const withCycle = companies.filter((c) => oeYears(c) >= P.cycle).length;
  const langCount = P.hasLanguage ? companies.filter((c) => language[c.ticker]).length : 0;
  const segCount = P.hasSegments ? companies.filter((c) => segments[c.ticker]).length : 0;

  // Stale: a company that has missed two-plus annual filing cycles, the signature of a fetch that
  // has quietly stopped refreshing it while carry-over keeps it on the page. (Foreign 20-F filers
  // legitimately lag a year, so the threshold is generous: only a genuinely stranded name trips it,
  // not a normal filing delay.) Measured from the record's fiscal year end — 30 months — and not by
  // calendar year: nowYear − fy ≥ 3 turned every December-year-end record a year behind into
  // "stranded" on January 1, months before the second report is even due (scripts/recordAge.mjs).
  const stale = companies.filter((c) => isStranded(c));

  // Hard floors (a cliff fails the run); soft floors (a known-thin reality, warns only).
  const checks = [
    { label: "top line (revenue > 0)", v: frac(withRev, n), floor: 0.95, hard: true },
    { label: "owner-earnings inputs (CFO + capex)", v: frac(withOE, n), floor: P.oeFloor ?? (P.thinCapitalAlloc ? 0.8 : 0.85), hard: true },
    { label: "share count", v: frac(withShares, n), floor: 0.9, hard: true },
    { label: "depreciation (owner-earnings integrity)", v: frac(withDep, n), floor: P.depFloor ?? (P.thinCapitalAlloc ? 0.5 : 0.9), hard: !P.thinCapitalAlloc },
    { label: `through-cycle record (${P.cycle}+ yr of owner earnings)`, v: frac(withCycle, n), floor: P.cycleFloor ?? (P.thinCapitalAlloc ? 0.45 : 0.6), hard: !P.thinCapitalAlloc },
  ];
  if (P.hasLanguage) checks.push({ label: "filing language", v: frac(langCount, n), floor: P.key === "ADR" ? 0.7 : 0.88, hard: true });
  if (P.hasSegments) checks.push({ label: "segment breakdown", v: frac(segCount, n), floor: 0.5, hard: false });

  for (const ch of checks) {
    if (ch.v < ch.floor) note(ch.hard ? "error" : "warn", P.key, "coverage-cliff",
      `${ch.label}: ${(100 * ch.v).toFixed(0)}% (floor ${(100 * ch.floor).toFixed(0)}%) — a cohort lost this layer`);
  }

  // Freshness, two ways. Whole-pool: if even the freshest company is years behind the calendar, the
  // fetch has stopped entirely — a hard failure. Subset: a broad band of stranded names (a quarter of
  // the pool missing two-plus cycles) is a systematic refresh failure; a handful are just abandoned
  // listings worth pruning, surfaced as a warning.
  if (lead && lead < nowYear - 2) note("error", P.key, "pool-stale", `the freshest fiscal year in the pool is FY${lead}, ${nowYear - lead} years behind ${nowYear} — the fetch has stopped`);
  else if (lead && lead < nowYear - 1) note("warn", P.key, "pool-stale", `the freshest fiscal year is FY${lead}, over a year behind ${nowYear} — check the fetch`);
  if (frac(stale.length, n) > 0.25) note("error", P.key, "coverage-cliff", `${stale.length} of ${n} companies are two or more annual reports behind (fiscal year ended 30+ months ago) — a broad refresh failure`);
  else if (stale.length) note("warn", P.key, "stranded", `${stale.length} compan${stale.length === 1 ? "y" : "ies"} two or more annual reports behind (likely delisted/abandoned, worth pruning): ${stale.slice(0, 8).map((c) => `${c.ticker} (FY${latestFy(c)})`).join(", ")}${stale.length > 8 ? ", …" : ""}`);

  report.push({ pool: P.key, n, lead, checks, stale: stale.length });
}

// ---- catalog-shrink guard ----
// The per-field ratio floors above pass even when a whole COHORT is dropped rather than degraded —
// every surviving company still reads clean, so the percentages stay healthy while the catalog quietly
// shrinks (a mass-withholding, a truncated fetch). Guard the absolute count against a committed
// high-water baseline: a pool materially below its mark is a dropped cohort, not normal churn. Big
// pools fail hard; small ones (Japan) warn, since a few names there is noise, not a cliff.
const baseline = load("coverage-baseline.json");
for (const P of POOLS) {
  const n = (load(P.file).companies || []).length;
  const base = Number(baseline[P.key]) || 0;
  if (base >= 200 && n < base * 0.92)
    note("error", P.key, "catalog-shrink", `${n} companies, down from a high of ${base} (${(100 * (1 - n / base)).toFixed(0)}% drop) — a cohort was dropped, not just degraded`);
  else if (base >= 50 && n < base * 0.85)
    note("warn", P.key, "catalog-shrink", `${n} companies, down from ${base} — check the fetch`);
}

// ---- file-size guard (keeps the $0 git-based pipeline under GitHub's push ceiling) ----
// The data is committed to the repo and served static, so a file GitHub refuses to accept on a push —
// its hard limit is 100 MB per file; it warns past 50 MB — would break the self-maintaining refresh,
// silently, at the push. So the size is watched HERE, with margin: an error well before the ceiling, so
// there is time to act (trim history, tighten the universe cap) before a push can fail; a warning at the
// same 50 MB GitHub flags. The universe is already bounded (top-N by market cap), so what this really
// guards is the per-company data growing as the product gains layers (debt walls, lease ladders, …).
const SIZE_WARN = 50e6, SIZE_FAIL = 80e6;
for (const f of ["fundamentals.json", "language.json", "fundamentals.adr.json", "segments.json", "fundamentals.jp.json"]) {
  let bytes = 0;
  try { bytes = fs.statSync(path.join(dataDir, f)).size; } catch { continue; }
  if (bytes > SIZE_FAIL)
    note("error", "ALL", "file-size", `${f} is ${(bytes / 1e6).toFixed(0)} MB — past the ${SIZE_FAIL / 1e6} MB guard and nearing GitHub's 100 MB push limit; trim the data before it blocks the refresh`);
  else if (bytes > SIZE_WARN)
    note("warn", "ALL", "file-size", `${f} is ${(bytes / 1e6).toFixed(0)} MB — past ${SIZE_WARN / 1e6} MB; headroom to GitHub's 100 MB push limit is shrinking`);
}

// ---- incentive-layer guard (US + ADR proxies) ----
// Insider ownership and the CEO pay ratio come from the DEF 14A — a different document and a
// shape-fragile parse that can null across the whole pool on an EDGAR format shift, overwriting prior
// good values while every other gate stays green. Floor each as a share of the proxy blocks present.
// The business description (the 10-K Item 1 lede) is the same kind of HTML parse, and once collapsed
// for the largest companies unnoticed — so floor it too, as a catastrophe line below today's coverage.
const langCos = Object.values(language);
const nLang = langCos.length;
if (nLang >= 200) {
  const withBiz = langCos.filter((c) => c?.business).length;
  if (frac(withBiz, nLang) < 0.6) note("error", "LANG", "coverage-cliff", `business description: ${(100 * frac(withBiz, nLang)).toFixed(0)}% of ${nLang} (floor 60%) — the lede parse cratered`);
}
const comps = Object.values(language).map((c) => c?.comp).filter(Boolean);
const nComp = comps.length;
if (nComp >= 200) {
  const withInsider = comps.filter((c) => c.insiderOwnership != null).length;
  const withPay = comps.filter((c) => c.payRatio != null).length;
  for (const [label, v, floor] of [
    ["insider ownership (of proxy blocks)", frac(withInsider, nComp), 0.5],
    ["CEO pay ratio (of proxy blocks)", frac(withPay, nComp), 0.25],
  ]) {
    if (v < floor) note("error", "INC", "coverage-cliff", `${label}: ${(100 * v).toFixed(0)}% of ${nComp} (floor ${(100 * floor).toFixed(0)}%) — the proxy parse cratered`);
  }
}

// ---- report ----
console.log(`\nOwner Scorecard, ingestion coverage guardrail`);
for (const r of report) {
  console.log(`\n${r.pool}  (${r.n} companies, leading FY${r.lead})`);
  for (const ch of r.checks) {
    const ok = ch.v >= ch.floor;
    const tag = ok ? "ok  " : ch.hard ? "FAIL" : "warn";
    console.log(`  ${tag} ${ch.label.padEnd(46)} ${(100 * ch.v).toFixed(0).padStart(3)}%  (floor ${(100 * ch.floor).toFixed(0)}%)`);
  }
  if (r.stale) console.log(`  ··   ${String(r.stale)} stranded 2+ yr behind the leading edge`);
}

const errs = findings.filter((f) => f.level === "error");
const warns = findings.filter((f) => f.level === "warn");
console.log(`\nFINDINGS  (${errs.length} error${errs.length === 1 ? "" : "s"}, ${warns.length} warning${warns.length === 1 ? "" : "s"})`);
for (const f of [...errs, ...warns]) console.log(`  ${f.level === "error" ? "FAIL" : "warn"}  ${f.pool.padEnd(3)} ${f.code.padEnd(14)} ${f.msg}`);
if (!findings.length) console.log("  none");

const fail = errs.length > 0 || (STRICT && warns.length > 0);
console.log(`\nRESULT: ${fail ? "FAIL" : "PASS"}  (${errs.length} cliffs, ${warns.length} warnings${STRICT ? ", strict" : ""})`);
if (warns.length && !fail) console.log("Note: warnings are known-thin source realities (ADR capital-allocation depth, Japan's ~5-year EDINET record), surfaced not blocked.");
console.log("");
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exit(fail ? 1 : 0);
