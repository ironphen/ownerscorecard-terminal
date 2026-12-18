// quarantine.mjs — per-company quarantine for the data-refresh gates.
//
// The gates (believability, continuity, integrity's bellwethers and its went-backwards check, the
// correctness pins, the EU canaries) block the commit when ANY company fails. That is right for a
// systemic break and wrong for one odd filer: in Nov-Dec 2026 a handful of single-company failures
// (pins on ADI, FN and AVGO aging out on new filings, TEF's share count, the debt walls of NHC and
// ZVRA, one degraded fetch of CPR) froze the US, ADR and EU refreshes and the filing-language layer
// for weeks, while every other company in those pools was healthy and could not publish.
//
// Quarantine leaves the gates exactly as strict and narrows what a per-company failure costs. In
// each data workflow, after the fetch and BEFORE the gate steps, `npm run quarantine` does two things:
//
//   1. COLLECT (scripts/collectQuarantine.mjs). The per-company gates run with QUARANTINE_FILE set.
//      A failure that belongs to ONE named company, in a pool this workflow publishes
//      (QUARANTINE_POOLS), is recorded there (JSON lines) instead of counting as a failure.
//   2. HOLD (scripts/applyQuarantine.mjs). Each recorded company goes back to its last PUBLISHED
//      state — its record, and its entries in the per-company layers beside it (filing language,
//      segments, drivers) — and the record is marked `quarantine: { since, gates }`. A company with
//      no published record is left out of the pool and listed under the pool file's top-level
//      `quarantineWithheld`. Too many companies at once is a systemic break: nothing is held and
//      the run fails.
//
// Then the workflow's gate steps run as they always have, strictly, on the data exactly as it will
// be committed. They are the only judge: a hold that did not cure its failure, a pool-wide floor,
// a golden test, a company in another pool — all block the commit as before.
//
// The state rides in the pool files themselves, deliberately: there is no shared list file for the
// four data workflows to collide on in their Monday push races, and a hold releases itself — every
// fetcher builds a fresh record from scratch, so the marker is gone the first time fresh data for
// that company passes the gates. scripts/checkFreshness.mjs (the heartbeat) lists every hold daily
// and fails on one older than 30 days (45 for a filing-language entry, which only the monthly pass
// can replace); `node scripts/applyQuarantine.mjs --list` prints them.
//
// Without QUARANTINE_FILE (the workflows' gate steps, local runs, CI on a pull request) every gate
// behaves as it always did.
import fs from "node:fs";
import path from "node:path";

export const QUARANTINE_FILE = process.env.QUARANTINE_FILE || "";
// The pools this run is about to publish. A hold can only help in a pool this workflow commits, so
// a failure elsewhere is not recorded and fails its gate at once, as before. Unset = any pool.
const ONLY_POOLS = (process.env.QUARANTINE_POOLS || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);

// Pool → the file its records live in, and the per-company layers (objects keyed by ticker under
// `companies`) that are published beside the record and held back with it.
export const POOL_FILES = {
  US: "fundamentals.json",
  ADR: "fundamentals.adr.json",
  JP: "fundamentals.jp.json",
  EU: "fundamentals.eu.json",
};
export const POOL_LAYERS = {
  US: ["language.json", "segments.json", "drivers.json", "dimensional.json"],
  ADR: ["language.json", "segments.json"],
  JP: ["segments.json"],
  EU: [],
};

// Record one company's gate failure. Returns true when recorded (the caller then treats the
// failure as quarantined, not fatal); false when quarantine mode is off or the failure cannot be
// pinned to one company in a pool this run publishes, in which case the caller fails as before.
export function quarantine({ pool, ticker, gate, reason }) {
  if (!QUARANTINE_FILE || !ticker || !POOL_FILES[pool]) return false;
  if (ONLY_POOLS.length && !ONLY_POOLS.includes(pool)) return false;
  fs.appendFileSync(QUARANTINE_FILE, JSON.stringify({ pool, ticker: String(ticker), gate, reason: String(reason || "").slice(0, 300) }) + "\n");
  console.log(`⚠ quarantined ${pool}/${ticker} (${gate}): ${reason}`);
  return true;
}

// The layers whose held entry carries its own `quarantine` marker. Filing language is the one layer
// that can CAUSE a hold (the debt wall the believability audit reads) and the one the heartbeat ages
// entry by entry, so a held entry must be recognisable after the record beside it has moved on.
export const MARKED_LAYERS = ["language.json"];

// Every hold currently in the data, one row per company: a record carrying the marker, a marked
// filing-language entry, or both; plus the names withheld from each pool.
//   { pool, ticker, action: "held" | "withheld", record, language, since, languageSince, fy, gates }
// `record` / `language` say which part is held. `since` is when the record was held (or the name
// withheld), and for a language-only hold when the entry was; `languageSince` is always the
// entry's own date, which can be older than the record's: the two parts age on separate clocks.
export function readHolds(dataDir) {
  const out = [];
  const byKey = new Map();
  const poolOf = new Map();
  for (const [pool, file] of Object.entries(POOL_FILES)) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf8")); } catch { continue; }
    for (const c of d.companies || []) {
      const T = String(c.ticker).toUpperCase();
      if (!poolOf.has(T)) poolOf.set(T, { pool, ticker: String(c.ticker) });
      if (!c.quarantine) continue;
      const h = { pool, ticker: String(c.ticker), action: "held", record: true, language: false, since: c.quarantine.since || null, languageSince: null, fy: c.fy ?? null, gates: c.quarantine.gates || [] };
      out.push(h); byKey.set(`${pool}/${T}`, h);
    }
    for (const w of d.quarantineWithheld || []) {
      out.push({ pool, ticker: String(w.ticker), action: "withheld", record: false, language: false, since: w.since || null, languageSince: null, lastFailed: w.lastFailed || null, fy: null, gates: w.gates || [] });
    }
  }
  for (const file of MARKED_LAYERS) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf8")); } catch { continue; }
    for (const [k, e] of Object.entries(d.companies || {})) {
      if (!e?.quarantine) continue;
      const at = poolOf.get(String(k).toUpperCase()) || { pool: "US", ticker: String(k) };
      const h = byKey.get(`${at.pool}/${String(k).toUpperCase()}`);
      if (h) { h.language = true; h.languageSince = e.quarantine.since || null; continue; }
      out.push({ pool: at.pool, ticker: at.ticker, action: "held", record: false, language: true, since: e.quarantine.since || null, languageSince: e.quarantine.since || null, fy: e.fy ?? null, gates: e.quarantine.gates || [] });
    }
  }
  return out;
}

// One hold in words, for the logs, the heartbeat and `applyQuarantine --list`.
export function describeHold(h) {
  if (h.action === "withheld") return "withheld from the pool (no published record)";
  if (h.record) return `held at its published FY${h.fy ?? "?"} record${h.language ? " and filing-language entry" : ""}`;
  return `filing language held at its published FY${h.fy ?? "?"} entry (the record is current)`;
}
