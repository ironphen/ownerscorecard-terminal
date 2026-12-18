#!/usr/bin/env node
// auditIntegrity.mjs — the "silent failure" gate.
//
// auditCoverage catches a whole POOL cratering; auditData catches a figure that is wrong WHERE PRESENT.
// Neither catches the failure modes that shipped silently across 2026-07: a couple of mega-caps
// vanishing (XOM resolved to an empty reorg shell, Morgan Stanley stranded on a discontinued tag), a
// whole CATEGORY going hollow (foreign banks carried over with no top line for weeks, below the
// catastrophe floor), an IMPOSSIBLE figure (Marui's operating income exceeding its revenue 1.6×, a
// revenue understated 8×), and a value silently SWINGING between refreshes (a bank's gross-vs-net top
// line, a filer's currency flipping). None are a pool crater and none are a per-company contradiction
// the other gates model, so they slipped. This encodes them as invariants so the next one turns the
// run red before it ships. Runs the SAME lib functions the pages use, so a check can't drift from the
// display.
//
//   npm run audit:integrity
//   npm run audit:integrity -- --strict   # warnings also fail
//   PRIOR_DIR=/path/to/old/src/data npm run audit:integrity   # enable the cross-refresh delta check
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { topLineRevenue } from "../src/lib/fundamentals.mjs";
import { financialKind } from "../src/lib/archetype.mjs";
import { quarantine } from "./quarantine.mjs";
import { ANCHORS } from "./bellwethers.mjs";
import { isStranded, fiscalYearEnd, monthsBehind } from "./recordAge.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const STRICT = process.argv.includes("--strict");
const OPINC_SPIKE = 40; // count of opInc>rev in a pool above which it's a systematic break, not the known tail
const load = (dir, f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).companies || []; } catch { return []; } };

const POOLS = [
  { key: "US", file: "fundamentals.json" },
  { key: "ADR", file: "fundamentals.adr.json" },
  { key: "JP", file: "fundamentals.jp.json" },
  { key: "EU", file: "fundamentals.eu.json" },
];

// The bellwethers (scripts/bellwethers.mjs) must always be present with a plausible, recent top line.
// The published data, when the workflow passed its pre-fetch snapshot: it tells a record this
// refresh just made worse from one that was already live (the bellwether check and the delta below).
const PRIOR = process.env.PRIOR_DIR;
const hasPrior = !!(PRIOR && fs.existsSync(PRIOR));
const byTickerIn = (dir, file) => new Map(load(dir, file).map((c) => [String(c.ticker).toUpperCase(), c]));
// The filer behind a record: its SEC CIK, EDINET code or LEI. Two records are the same filer unless
// both carry one and they differ (a ticker reassigned to another company).
const filerId = (c) => c?.cik ?? c?.edinetCode ?? c?.lei ?? null;
const sameFiler = (a, b) => filerId(a) == null || filerId(b) == null || String(filerId(a)) === String(filerId(b));

const findings = [];
// A finding about ONE bellwether carries its pool and ticker (`at`), so a data refresh can hold that
// company at its published record instead of blocking the pool (see the report at the bottom).
const note = (level, code, msg, at = null) => findings.push({ level, code, msg, ...(at || {}) });
const latestFy = (c) => { const ys = (c.history || []).map((h) => h?.fy).filter((v) => v != null); const f = c.fy ?? (ys.length ? Math.max(...ys) : null); return f; };
const lines = (c) => c.ttm?.lines || c.lines || {};

for (const P of POOLS) {
  const companies = load(dataDir, P.file);
  const byTicker = new Map(companies.map((c) => [String(c.ticker).toUpperCase(), c]));
  const published = hasPrior ? byTickerIn(PRIOR, P.file) : null;
  const n = companies.length;
  if (!n) { note("error", "empty-pool", `${P.key}: pool is empty (${P.file} unreadable or has no companies)`); continue; }

  // 1) ANCHORS — each must exist, resolve a positive top line, and not be two annual reports behind.
  for (const t of ANCHORS[P.key] || []) {
    const c = byTicker.get(t);
    const at = { pool: P.key, ticker: t };
    if (!c) { note("error", "anchor-missing", `${P.key}/${t}: bellwether absent from the pool — a silent drop (wrong CIK, stranded tag, or routed away)`, at); continue; }
    const tl = topLineRevenue(lines(c), c);
    if (!(tl != null && tl > 0)) { note("error", "anchor-hollow", `${P.key}/${t}: bellwether present but no top line reads — extraction hole`, at); continue; }
    // Stranded: the fiscal year ended 30+ months ago, so two annual reports are missing (measured
    // from the year end, not the calendar year: scripts/recordAge.mjs). Two different events read
    // the same here. A fetch that just REPLACED a good record with an old one (Campari on
    // 2026-12-07: FY2025 back to FY2022) is this refresh's doing: an error, and in quarantine mode
    // the company goes back to its published record. A record nobody made worse that simply aged
    // past the line is not: it is already live, and blocking every refresh over it would only make
    // the rest of the catalog stale too. So when the workflow's snapshot shows the published record
    // was no newer, it is a warning here and the alarm is the heartbeat's, which fails every day a
    // bellwether is stranded (scripts/checkFreshness.mjs). With no snapshot it is an error.
    if (isStranded(c)) {
      const was = published?.get(t);
      const aged = !!was && !(String(fiscalYearEnd(was) || "") > String(fiscalYearEnd(c) || ""));
      note(aged ? "warn" : "error", "anchor-stale", `${P.key}/${t}: bellwether stranded at FY${latestFy(c) ?? "?"} (fiscal year ended ${fiscalYearEnd(c)}, ${monthsBehind(c)} months ago: two annual reports behind) — ${aged ? "aged in place (the published record is no newer): the heartbeat carries the alarm, this refresh is not blocked" : "a stale carry-over"}`, aged ? null : at);
    }
  }

  // 2) CATEGORY COMPLETENESS — financials (SIC 6000-6499) must nearly all resolve a top line. A hole
  //    here is exactly the foreign-bank class: present, SIC-classified, but no revenue read.
  const fins = companies.filter((c) => { const s = Number(c.sic) || 0; return s >= 6000 && s <= 6499; });
  if (fins.length >= 20) {
    const withTop = fins.filter((c) => { const tl = topLineRevenue(lines(c), c); return tl != null && tl > 0; }).length;
    const rate = withTop / fins.length;
    if (rate < 0.9) note("error", "category-hollow", `${P.key}: only ${(100 * rate).toFixed(0)}% of ${fins.length} financials resolve a top line (floor 90%) — a financial-extraction cohort broke`);
  }

  // 3) IMPOSSIBLE RELATIONSHIPS — per operating company (financials read on the balance sheet, exempt).
  //    Operating income above revenue is arithmetically impossible for an operating business and is the
  //    tell of an understated revenue (Marui) or an overstated operating line.
  let opGtRev = 0, examples = [];
  for (const c of companies) {
    if (financialKind(c)) continue; // banks/insurers/fee: revenue is reconstructed, opInc n/a
    const L = lines(c);
    const rev = topLineRevenue(L, c), oi = L.operatingIncome;
    if (rev != null && rev > 0 && oi != null && oi > rev * 1.05) {
      opGtRev++; if (examples.length < 6) examples.push(`${c.ticker} (oi ${(oi / 1e9).toFixed(1)} > rev ${(rev / 1e9).toFixed(1)})`);
    }
  }
  // A persistent long tail of these exists (leasing/royalty/mortgage/rental filers whose net-revenue
  // presentation isn't matched), so a handful WARNS (surfaces for fixing) and only a SPIKE fails — a
  // taxonomy shift that understated revenue across a cohort would push the count far past this.
  if (opGtRev) note(opGtRev > OPINC_SPIKE ? "error" : "warn", "opinc-over-rev", `${P.key}: ${opGtRev} operating compan${opGtRev === 1 ? "y has" : "ies have"} operating income above revenue (impossible; understated top line): ${examples.join(", ")}`);
}

// 4) MOJIBAKE IN THE DATA — the committed JSON must not carry double-encoded text ("â€™" for an
//    apostrophe, "Ã©" for é). The rendered pages have the same tripwire in verifyStatic, but that
//    runs at DEPLOY time, after the commit: a data-borne artifact would land green, then fail every
//    deploy after it with the signal buried in the Cloudflare dashboard. Here it turns the data
//    workflow itself red, before the commit, with the file named. Raw-text scan, all data files —
//    base64 and legitimate accented/Japanese text cannot contain these sequences.
const MOJIBAKE = ["�", "â€", "â‚¬", "Ã©", "Ã¨", "Ã¤", "Ã¶", "Ã¼", "Ã±", "Ã¸", "Ã¥", "Â£", "Â¥", "Â«", "Â»"];
for (const f of fs.readdirSync(dataDir).filter((n) => n.endsWith(".json"))) {
  let raw = "";
  try { raw = fs.readFileSync(path.join(dataDir, f), "utf8"); } catch { continue; }
  for (const m of MOJIBAKE) {
    const i = raw.indexOf(m);
    if (i >= 0) { note("error", "mojibake-in-data", `${f}: contains ${JSON.stringify(m)} at offset ${i} (${JSON.stringify(raw.slice(Math.max(0, i - 40), i + 20))}) — double-encoded text committed; fix the producer, not the file`); break; }
  }
}

// 5) CROSS-REFRESH DELTA — if a prior data dir is provided, flag a company whose top line swung by more
//    than 60% or whose reporting currency flipped between refreshes (warnings), or whose latest
//    fiscal year went backwards (an error). Catches re-tags (gross↔net), a stale carry-over
//    resurfacing, a currency mis-detection, a degraded fetch. Off by default (needs a prior snapshot).
if (hasPrior) {
  for (const P of POOLS) {
    const now = byTickerIn(dataDir, P.file);
    const was = byTickerIn(PRIOR, P.file);
    let swings = 0, examples = [];
    for (const [t, c] of now) {
      const p = was.get(t); if (!p) continue;
      // A latest fiscal year that went BACKWARDS between refreshes: the source served fewer filings
      // than last time and a newer record was replaced with an older one. Campari on 2026-12-07 was
      // the bellwether case (FY2025 back to FY2022, caught above only because it is an anchor); the
      // same degraded EU fetches moved other names back a year with nothing watching. An error for
      // any company: in quarantine mode it is held at its published record, which is strictly the
      // better one. Never seen in 46 consecutive healthy refreshes (US and Japan, Nov-Dec 2026). A
      // deliberate correction that really does move a year back is committed by hand. (A ticker
      // that now belongs to a different filer is a new company, not a record that went backwards.)
      const end = fiscalYearEnd(c), endWas = fiscalYearEnd(p);
      if (sameFiler(c, p) && end && endWas && end < endWas) { note("error", "record-regressed", `${P.key}/${t}: the latest fiscal year went backwards between refreshes (${endWas} → ${end}) — a degraded fetch replaced a newer record with an older one`, { pool: P.key, ticker: String(c.ticker) }); continue; }
      if (c.currency && p.currency && c.currency !== p.currency) { swings++; if (examples.length < 6) examples.push(`${t} ${p.currency}→${c.currency}`); continue; }
      const a = topLineRevenue(lines(c), c), b = topLineRevenue(lines(p), p);
      if (a != null && b != null && b > 0 && Math.abs(a - b) / b > 0.6) { swings++; if (examples.length < 6) examples.push(`${t} ${(b / 1e9).toFixed(1)}→${(a / 1e9).toFixed(1)}`); }
    }
    if (swings) note("warn", "refresh-swing", `${P.key}: ${swings} compan${swings === 1 ? "y" : "ies"} swung top line >60% or changed currency vs the prior refresh (re-tag / carry-over / currency): ${examples.join(", ")}`);
  }
} else {
  note("info", "delta-skipped", "cross-refresh delta skipped (set PRIOR_DIR to a prior src/data to enable)");
}

// ---- report ----
const errs = findings.filter((f) => f.level === "error");
const warns = findings.filter((f) => f.level === "warn");
const order = { error: 0, warn: 1, info: 2 };
for (const f of findings.sort((a, b) => order[a.level] - order[b.level])) {
  const tag = f.level === "error" ? "❌ FAIL" : f.level === "warn" ? "⚠️  WARN" : "·  info";
  console.log(`${tag}  [${f.code}] ${f.msg}`);
}
console.log(`\nauditIntegrity: ${errs.length} error(s), ${warns.length} warning(s).`);
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  // In quarantine mode (collectQuarantine, before the workflow's gate steps) a bellwether that went
  // missing, hollow or stale in the fresh fetch, or any company whose record went backwards, is
  // recorded so applyQuarantine puts it back on its published record and the rest of the pool
  // publishes: on 2026-12-07 one degraded fetch of Campari (four years back instead of seven)
  // blocked the whole EU refresh. This audit's own workflow step then runs strictly, so a company
  // whose published record is no better still blocks. Pool-wide findings are never held. See
  // scripts/quarantine.mjs.
  const unheld = errs.filter((f) => !(f.ticker && quarantine({ pool: f.pool, ticker: f.ticker, gate: `integrity:${f.code}`, reason: f.msg })));
  if (unheld.length || (STRICT && warns.length)) { console.error("\n❌ auditIntegrity failed.\n"); process.exit(1); }
  console.log(`✅ auditIntegrity passed${errs.length ? ` (${errs.length} per-company finding(s) quarantined)` : ""}.`);
}
