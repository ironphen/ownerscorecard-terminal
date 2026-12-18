// quarantine.mjs — per-company quarantine for the data-refresh gates.
//
// The gates (believability, continuity, the correctness pins, the EU canaries) were written to
// block the commit when ANY company fails, which is right for a systemic break and wrong for one
// odd filer: a single ticker's pin froze the whole US, ADR and EU refresh for weeks (Dec 2026 —
// ADI, FN and AVGO pins aging out on new filings, TEF's share count, ZVRA's debt wall). The rest of
// the pool was healthy and could not publish.
//
// Quarantine mode keeps the gates exactly as strict, but narrows what a per-company failure costs:
//   1. The refresh runs the gates with QUARANTINE_FILE set. A failure that belongs to ONE named
//      company is recorded there (JSON lines) instead of failing the step. Anything not tied to a
//      single company (a coverage cliff, a bellwether vanishing, a golden test) still fails as before.
//   2. scripts/applyQuarantine.mjs puts each recorded company back on its last published record
//      (or withholds it if it has none) and writes src/data/quarantine.json, so the hold is visible
//      and the heartbeat can age it. Past QUARANTINE_MAX companies the break is treated as systemic
//      and the run fails.
//   3. The workflow re-runs the same gates strictly. The held-back pool must pass with nothing
//      quarantined, or the commit is blocked exactly as before.
//
// Without QUARANTINE_FILE (local runs, CI on a pull request) every gate behaves as it always did.
import { appendFileSync } from "node:fs";

export const QUARANTINE_FILE = process.env.QUARANTINE_FILE || "";
export const quarantining = () => !!QUARANTINE_FILE;

// The pool name → data file each record lives in. One table, shared with applyQuarantine.
export const POOL_FILES = {
  US: "fundamentals.json",
  ADR: "fundamentals.adr.json",
  JP: "fundamentals.jp.json",
  EU: "fundamentals.eu.json",
};

// Record one company's gate failure. Returns true when recorded (the caller then treats the
// failure as quarantined, not fatal); false when quarantine mode is off or the failure cannot be
// pinned to one company in a known pool, in which case the caller must fail as before.
export function quarantine({ pool, ticker, gate, reason }) {
  if (!QUARANTINE_FILE || !ticker || !POOL_FILES[pool]) return false;
  appendFileSync(QUARANTINE_FILE, JSON.stringify({ pool, ticker: String(ticker), gate, reason: String(reason || "").slice(0, 300) }) + "\n");
  console.log(`⚠ quarantined ${pool}/${ticker} (${gate}): ${reason}`);
  return true;
}
