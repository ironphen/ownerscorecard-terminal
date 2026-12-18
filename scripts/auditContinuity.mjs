#!/usr/bin/env node
// auditContinuity.mjs — the series gate (docs/correctness-campaign.md, N3).
//
// auditIntegrity reads the latest figures; auditBelievability reads each figure against its
// neighbors on the same page. Neither reads a company's record AS A SERIES, so a whole class of
// series breaks ships silently: a phantom or duplicated fiscal year (the xBRL Jan-1 trap's
// symptom), a share count that steps 4× mid-history because one year came from a later filing's
// split-adjusted comparatives while its neighbor came from the original as-filed figure (AAPL's
// committed FY2017→FY2018 series does exactly this), a TTM block frozen at a vintage older than
// the annual record it sits beside (the Franco-Nevada class — the fetcher guards revenue only),
// and a top line that collapses 90% between adjacent years because a tag changed mid-record.
// This reads every pool's history[] and ttm as series and flags the breaks.
//
// Tiering, deliberately: structural impossibilities (duplicate fy, future fy, ttm older than the
// record it sits beside, fy/history desync, a record with no fiscal year at all, share
// scale-mistags ≥250× across ADJACENT years that the filer's own per-share arithmetic does not
// bear out) are ERRORS; discontinuities that have legitimate
// causes (splits, real collapses, divestitures, multi-year gaps) are WARNINGS — they are the
// campaign's suspect list, each to be verified against the filing before it counts, never
// auto-"fixed".
//
// The gate is held to a committed IDENTITY baseline (src/data/continuity-baseline.json): the
// ticker set per pool/code found at the 2026-07-15 kickoff. An error on a ticker IN the set is
// the known pre-campaign tail and passes; an error on any ticker NOT in the set is a NEW break
// and fails, by name. Fixed tickers show up as prunable and are removed in the same change that
// fixed the data — the baseline only ever shrinks. Identity, not counts: a refresh that fixed one
// company and broke another would leave a count unchanged, and a universe rebuild that dropped
// ten old offenders must not open headroom for ten new ones.
//
//   npm run audit:continuity
//   npm run audit:continuity -- --strict        # warnings also fail
//   POOLS=JP npm run audit:continuity           # gate only the pools a workflow writes
//   REPORT=/path/out.json npm run audit:continuity   # dump machine-readable findings (the error map)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { topLineRevenue } from "../src/lib/fundamentals.mjs";
import { financialKind } from "../src/lib/archetype.mjs";
import { quarantine } from "./quarantine.mjs";
import { SHARE_SEAM_STEP, seamBorneOut } from "../src/lib/shareScale.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const STRICT = process.argv.includes("--strict");
const nowYear = new Date().getUTCFullYear();
const load = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")).companies || []; } catch { return []; } };

const ALL_POOLS = [
  { key: "US", file: "fundamentals.json" },
  { key: "ADR", file: "fundamentals.adr.json" },
  { key: "JP", file: "fundamentals.jp.json" },
  { key: "EU", file: "fundamentals.eu.json" },
];
// Each data workflow gates on the pools it writes (POOLS=US,ADR / JP / EU), so a break in one
// pool can only redden the workflow responsible for it, never block a healthy refresh elsewhere.
// Unset (local runs, npm test) reads everything.
const POOL_FILTER = (process.env.POOLS || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
const POOLS = POOL_FILTER.length ? ALL_POOLS.filter((p) => POOL_FILTER.includes(p.key)) : ALL_POOLS;

// Swing thresholds. Revenue below the floor is skipped — percentage moves on tiny bases are noise,
// and the floor is deliberately currency-agnostic (a warn tier reads fine either way).
const SWING = 0.7;          // |YoY change| beyond this warns
const SWING_FLOOR = 5e7;    // prior-year value must be at least this to judge a swing
const SWING_MAX_GAP = 3;    // compare across a history gap up to this many years (a re-tag often IS the gap)
const SHARE_STEP = 2.5;     // adjacent-year share ratio beyond this (or under 1/this) warns: split, or a basis seam
const SHARE_MISTAG = SHARE_SEAM_STEP; // 250×: beyond this, between ADJACENT years, it is a scale mistag (error) unless the filer's own per-share arithmetic bears the step out
// The core lines a record states twice: once as its current figures, once in the row for the same
// fiscal year. They are one figure, so they must agree (C6).
const CURRENT_VS_RECORD = ["revenue", "operatingIncome", "netIncome", "totalDebt", "stockholdersEquity", "cashAndEquivalents"];

const findings = [];
const note = (level, code, pool, ticker, msg) => findings.push({ level, code, pool, ticker, msg });

for (const P of POOLS) {
  const companies = load(P.file);
  for (const c of companies) {
    const t = String(c.ticker || "?").toUpperCase();
    const hist = (c.history || []).filter((h) => h && h.fy != null);

    // C0 — a record that carries data but no fiscal year at all is invisible to every dated
    // check on the page and in this file; the most broken record must not be the least flagged.
    if (c.fy == null && (hist.length || c.ttm)) {
      note("error", "fy-missing", P.key, t, `record carries ${hist.length ? `a ${hist.length}-year history` : "a ttm block"} but no top-level fy — undated, so every vintage check is blind to it`);
    }

    // C1 — fiscal-year structure: duplicates and future years are impossible; either means the
    // period selection mis-keyed a filing (the Jan-1 trap files a duration ending Jan 1 under the
    // wrong year). Interior gaps are common enough to count silently (a missing filing year).
    const fys = hist.map((h) => Number(h.fy)).sort((a, b) => a - b);
    const dup = fys.find((y, i) => i && y === fys[i - 1]);
    if (dup != null) note("error", "fy-duplicate", P.key, t, `history carries FY${dup} twice — period selection double-keyed a filing`);
    const future = fys.find((y) => y > nowYear + 1);
    if (future != null) note("error", "fy-future", P.key, t, `history carries FY${future} (beyond ${nowYear + 1}) — a phantom year from a mis-normalized period end`);

    // C2 — the record and the headline must agree on which year is latest.
    if (c.fy != null && fys.length && Number(c.fy) < fys[fys.length - 1]) {
      note("error", "fy-behind-history", P.key, t, `headline fy=FY${c.fy} but history reaches FY${fys[fys.length - 1]} — record/headline desync`);
    }

    // C2b — the ANNUAL revenue series itself going stale behind the headline: the record has
    // recent years but their revenue is null because the filer's revenue tag stranded (L3Harris's
    // pattern). Warn tier — it also catches companies whose revenue genuinely ceased — but it
    // guards the prune flow: a name whose frozen TTM was honestly dropped must not read as fixed
    // while its annual top line is still missing recent years. Financials exempt (reconstructed).
    if (!financialKind(c) && c.fy != null) {
      const revYears = hist.filter((h) => h.lines && topLineRevenue(h.lines, c) != null).map((h) => Number(h.fy));
      if (revYears.length && Math.max(...revYears) < Number(c.fy) - 1) {
        note("warn", "revenue-record-stale", P.key, t, `latest year with a readable top line is FY${Math.max(...revYears)}, ${Number(c.fy) - Math.max(...revYears)} behind the FY${c.fy} headline — a stranded revenue tag, or revenue genuinely ceased; verify before treating the record as current`);
      }
    }

    // C3 — TTM vintage: a TTM block dated before the annual period end it sits beside is a frozen
    // carry-over shown as current (the fetcher's anti-freeze guards cover pieces; this covers every
    // pool and every line, because one shared asOf stamps the whole block). Full-date compare
    // against periodEnd where the record carries one — a TTM frozen eleven months inside the same
    // calendar year must not hide behind a year-granularity check — with a 14-day tolerance for
    // 52/53-week fiscal calendars; year-compare where periodEnd is absent. isFY does NOT exempt:
    // the honest freshest-is-the-FY case carries asOf equal to periodEnd and passes on the date;
    // an isFY block dated a year earlier is an OLD annual masquerading as current (BlackRock's
    // committed block sat at 2024-12-31 beside a FY2025 record, isFY true, and was exactly this).
    if (c.ttm && typeof c.ttm.asOf === "string") {
      const ty = Number(c.ttm.asOf.slice(0, 4));
      if (typeof c.periodEnd === "string" && c.periodEnd.length >= 10) {
        const tol = new Date(Date.parse(c.periodEnd.slice(0, 10) + "T00:00:00Z") - 14 * 86400000).toISOString().slice(0, 10);
        if (c.ttm.asOf.slice(0, 10) < tol) {
          note("error", "ttm-stale", P.key, t, `ttm asOf ${c.ttm.asOf} predates the FY${c.fy} period end ${c.periodEnd.slice(0, 10)} — a frozen TTM shown as current`);
        }
      } else if (Number.isFinite(ty) && c.fy != null && ty < Number(c.fy)) {
        note("error", "ttm-stale", P.key, t, `ttm asOf ${c.ttm.asOf} predates the FY${c.fy} record — a frozen TTM shown as current`);
      }
    }

    // C4 — share-count series. Between ADJACENT fiscal years a huge step is a scale mistag
    // (units vs thousands) and errors; a modest step is a real split OR a basis seam (one year
    // split-adjusted from a later filing's comparatives, its neighbor as-filed — per-share
    // arithmetic across that seam is wrong either way) and warns. Across a GAP even a huge step
    // only warns: BRCC's FY2019→FY2021 853× is a real SPAC recapitalization spanning a missing
    // year, and the error tier must never cry wolf on as-filed truth.
    // The same holds between adjacent years when the filer's own arithmetic bears the step out. A
    // record whose count steps this far carries the witness of both years (shareWitness: net
    // income ÷ printed EPS, the count the filer divided by; src/lib/shareScale.mjs). Where each
    // year's count sits on the scale its own witness names, the step is a real seam in the
    // company's history, as filed, and warns: GeneDx's 5,131 shares before its merger with a
    // shell and 108 million after, Loar's 204 units before its IPO. A year tagged in thousands
    // does not pass this way, because its witness names the count it should have been; and one
    // side alone proves nothing, because the correct year beside a mistag stands on its witness
    // too. A step with a witness missing on either side stays an error.
    const shares = hist
      .map((h) => ({ fy: Number(h.fy), v: h.lines?.sharesDiluted ?? null }))
      .filter((s) => s.v != null && s.v > 0)
      .sort((a, b) => a.fy - b.fy);
    for (let i = 1; i < shares.length; i++) {
      const r = shares[i].v / shares[i - 1].v;
      const step = r > 1 ? r : 1 / r;
      const adjacent = shares[i].fy - shares[i - 1].fy === 1;
      if (step >= SHARE_MISTAG && adjacent && seamBorneOut(shares[i - 1], shares[i], c.shareWitness)) {
        note("warn", "share-step", P.key, t, `share count steps ${step.toFixed(0)}× FY${shares[i - 1].fy}→FY${shares[i].fy} (${shares[i - 1].v.toExponential(2)}→${shares[i].v.toExponential(2)}), and each year's count is the one its own net income ÷ printed EPS names (${Number(c.shareWitness[shares[i - 1].fy]).toExponential(2)}, ${Number(c.shareWitness[shares[i].fy]).toExponential(2)}) — a seam in the company's own history (an IPO, a merger with a shell, a reverse split restated on one side), as filed`);
      } else if (step >= SHARE_MISTAG && adjacent) {
        note("error", "share-scale-mistag", P.key, t, `share count steps ${step.toFixed(0)}× FY${shares[i - 1].fy}→FY${shares[i].fy} (${shares[i - 1].v.toExponential(2)}→${shares[i].v.toExponential(2)}) — a units-vs-thousands mistag, no real split is this large`);
      } else if (step >= SHARE_STEP) {
        note("warn", "share-step", P.key, t, `share count steps ${step.toFixed(1)}× FY${shares[i - 1].fy}→FY${shares[i].fy}${adjacent ? "" : " (across a history gap)"} — a split, a recapitalization, or a split-adjusted/as-filed basis seam; verify against the filings`);
      }
    }

    // C5 — top-line continuity: a swing past the threshold against the NEAREST prior year on a
    // real base. Nearest-prior, not strictly adjacent: a re-tag and a missing middle year are
    // commonly the same event, so a gap must not exempt the swing (capped at SWING_MAX_GAP years —
    // beyond that a big move is ordinary drift). Financials are exempt (their top line is
    // reconstructed and legitimately jumpy). Real collapses exist — warn tier, verified before
    // counted.
    if (!financialKind(c)) {
      const revs = hist
        .map((h) => ({ fy: Number(h.fy), v: topLineRevenue(h.lines || {}, c) }))
        .filter((r) => r.v != null)
        .sort((a, b) => a.fy - b.fy);
      for (let i = 1; i < revs.length; i++) {
        const gap = revs[i].fy - revs[i - 1].fy;
        if (gap > SWING_MAX_GAP) continue;
        const a = revs[i].v, b = revs[i - 1].v;
        if (b >= SWING_FLOOR && Math.abs(a - b) / b > SWING) {
          note("warn", "revenue-swing", P.key, t, `top line ${a > b ? "jumps" : "collapses"} ${(100 * Math.abs(a - b) / b).toFixed(0)}% FY${revs[i - 1].fy}→FY${revs[i].fy}${gap > 1 ? " (across a history gap)" : ""} (${(b / 1e9).toFixed(2)}B→${(a / 1e9).toFixed(2)}B) — re-tag, acquisition, or divestiture; verify`);
        }
      }
    }

    // C6 — the current lines against the record's own latest year. `lines` and the history row
    // for the headline year describe one fiscal year, so a core figure that differs between them
    // was read from another year or another vintage: the stale-current class. Williams-Sonoma's
    // repaid 2019 term loan stood as fiscal 2026 debt and TJX's fiscal 2019 operating income as
    // fiscal 2026's until the US fetcher was corrected (2026-12-18); 781 US records carried one or
    // the other. Warn tier: this is the suspect list, and a pool's count falls as its records are
    // re-extracted. A figure present on one side only counts — that is the commonest form.
    const yearRow = c.fy != null ? hist.find((h) => Number(h.fy) === Number(c.fy))?.lines : null;
    if (yearRow && c.lines) {
      const off = CURRENT_VS_RECORD.filter((k) => {
        const a = c.lines[k] ?? null, b = yearRow[k] ?? null;
        if (a == null && b == null) return false;
        if (a == null || b == null) return true;
        return Math.abs(a - b) > Math.max(1, 0.005 * Math.max(Math.abs(a), Math.abs(b)));
      });
      if (off.length) note("warn", "current-off-record", P.key, t, `current ${off.join(", ")} ${off.length === 1 ? "is" : "are"} not the FY${c.fy} row's — read from another year or vintage`);
    }
  }
}

// ---- the identity baseline (docs/correctness-campaign.md, N7) ----
// The kickoff found 200+ pre-existing errors: fixing them is pipeline work (fixShareScale for the
// ADR pool, TTM purges) that lands over weeks, and the gate must block NEW breaks in the meantime
// without blocking every refresh on the known tail. Baseline shape:
//   { "errors": { "US/ttm-stale": ["ASB", "BLK", ...], ... } }
// A missing FILE is a legitimate raw gate (any error fails). A file that exists but does not
// parse, or parses without an errors object, fails LOUDLY as its own headline — the ratchet-down
// flow invites hand edits, and a trailing comma must point at itself, not at 200 known findings.
const baselinePath = path.join(dataDir, "continuity-baseline.json");
let baseline = null;
let baselineBroken = null;
if (fs.existsSync(baselinePath)) {
  try {
    baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    if (!baseline || typeof baseline.errors !== "object" || Array.isArray(baseline.errors)) baselineBroken = "parsed but has no errors object";
  } catch (e) {
    baselineBroken = `does not parse (${e.message})`;
  }
}

// ---- report ----
const errs = findings.filter((f) => f.level === "error");
const warns = findings.filter((f) => f.level === "warn");
const byCode = {};
for (const f of findings) byCode[f.code] = (byCode[f.code] || 0) + 1;

const ERR_SHOWN = 25;
for (const f of errs.slice(0, ERR_SHOWN)) console.log(`❌ FAIL  [${f.code}] ${f.pool}/${f.ticker}: ${f.msg}`);
if (errs.length > ERR_SHOWN) console.log(`   … ${errs.length - ERR_SHOWN} more errors (REPORT=out.json for all)`);
const WARN_SHOWN = 15;
for (const f of warns.slice(0, WARN_SHOWN)) console.log(`⚠️  WARN  [${f.code}] ${f.pool}/${f.ticker}: ${f.msg}`);
if (warns.length > WARN_SHOWN) console.log(`   … ${warns.length - WARN_SHOWN} more warnings (REPORT=out.json for all)`);
console.log(`\nauditContinuity: ${errs.length} error(s), ${warns.length} warning(s)${POOL_FILTER.length ? ` (pools: ${POOLS.map((p) => p.key).join(",")})` : ""}. By code: ${Object.entries(byCode).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`);

if (process.env.REPORT) {
  const errTickers = {};
  for (const f of errs) { const k = `${f.pool}/${f.code}`; (errTickers[k] = errTickers[k] || new Set()).add(f.ticker); }
  for (const k of Object.keys(errTickers)) errTickers[k] = [...errTickers[k]].sort();
  fs.writeFileSync(process.env.REPORT, JSON.stringify({ asOf: new Date().toISOString().slice(0, 10), errTickers, findings }, null, 1));
  console.log(`report written: ${process.env.REPORT}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  let failed = false;
  if (baselineBroken) {
    console.error(`\n❌ continuity-baseline.json exists but ${baselineBroken} — fix the baseline file itself; the findings above are the long-known tail, not the cause.\n`);
    failed = true;
  } else if (baseline) {
    const fresh = [];
    const known = new Set();
    for (const f of errs) {
      const set = baseline.errors[`${f.pool}/${f.code}`];
      if (Array.isArray(set) && set.includes(f.ticker)) known.add(`${f.pool}/${f.code}/${f.ticker}`);
      else fresh.push(f);
    }
    // Prunable: baselined tickers that no longer error — remove them in the same change that
    // fixed the data, so the baseline only ever shrinks.
    const prunable = [];
    for (const [k, set] of Object.entries(baseline.errors)) {
      if (!POOL_FILTER.length || POOL_FILTER.includes(k.split("/")[0])) {
        for (const tk of set) if (!known.has(`${k}/${tk}`)) prunable.push(`${k}/${tk}`);
      }
    }
    // In quarantine mode (collectQuarantine, before a data refresh's gate steps) a new break
    // belongs to one company: that company is recorded, put back on its published record, and the
    // rest of the pool publishes. This gate's own workflow step then runs strictly on the held
    // data. See scripts/quarantine.mjs.
    const unheld = fresh.filter((f) => !quarantine({ pool: f.pool, ticker: f.ticker, gate: `continuity:${f.code}`, reason: f.msg }));
    if (unheld.length) {
      console.error(`\n❌ auditContinuity: ${unheld.length} NEW break(s) not in the baseline:`);
      for (const f of unheld) console.error(`   [${f.code}] ${f.pool}/${f.ticker}: ${f.msg}`);
      failed = true;
    }
    if (prunable.length) console.log(`⤵ ${prunable.length} baselined name(s) no longer error — prune from continuity-baseline.json: ${prunable.slice(0, 12).join(", ")}${prunable.length > 12 ? ` … +${prunable.length - 12}` : ""}`);
    if (!failed) console.log("✅ auditContinuity passed (no breaks beyond the baselined tail).");
  } else {
    if (errs.length) failed = true;
    if (!failed) console.log("✅ auditContinuity passed.");
  }
  if (STRICT && warns.length) failed = true;
  if (failed) { console.error("❌ auditContinuity failed."); process.exit(1); }
}
