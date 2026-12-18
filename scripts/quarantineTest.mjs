#!/usr/bin/env node
// quarantineTest.mjs — offline test for the per-company quarantine (scripts/quarantine.mjs and
// scripts/applyQuarantine.mjs): a company a gate named is held at its published record, a company
// with no published record is withheld, holds survive runs that never refetched them, fresh data
// that passed releases them, and too many failures is refused as systemic. Runs applyQuarantine in a
// scratch data dir, never against src/data.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const APPLY = path.join(here, "applyQuarantine.mjs");
let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "quarantine-"));
const data = path.join(root, "src", "data"), prior = path.join(root, "prior"), qfile = path.join(root, "q.jsonl");
fs.mkdirSync(data, { recursive: true }); fs.mkdirSync(prior);
const write = (dir, f, companies) => fs.writeFileSync(path.join(dir, f), JSON.stringify({ asOf: "2026-12-18", companies }) + "\n");
const read = (f) => JSON.parse(fs.readFileSync(path.join(data, f), "utf8"));
const run = (lines, env = {}) => {
  fs.writeFileSync(qfile, lines.map((l) => JSON.stringify(l)).join("\n") + (lines.length ? "\n" : ""));
  return spawnSync(process.execPath, [APPLY], { cwd: root, env: { ...process.env, QUARANTINE_FILE: qfile, PRIOR_DIR: prior, GITHUB_OUTPUT: "", ...env }, encoding: "utf8" });
};

// The published pool, and a fresh refresh in which ADI's new figure fails a gate and NEWCO (never
// published) fails one too. AAPL refreshed cleanly.
write(prior, "fundamentals.json", [{ ticker: "AAPL", fy: 2025, v: 1 }, { ticker: "ADI", fy: 2025, v: 1 }]);
write(data, "fundamentals.json", [{ ticker: "AAPL", fy: 2026, v: 2 }, { ticker: "ADI", fy: 2026, v: 2 }, { ticker: "NEWCO", fy: 2026, v: 2 }]);
let r = run([
  { pool: "US", ticker: "ADI", gate: "correctnessGates", reason: "pin" },
  { pool: "US", ticker: "ADI", gate: "correctnessGates", reason: "pin" },
  { pool: "US", ticker: "NEWCO", gate: "believability:x", reason: "bad" },
]);
check("applyQuarantine exits 0 for a handful of named companies", r.status === 0, r.stderr);
let pool = read("fundamentals.json").companies;
const by = (t) => pool.find((c) => c.ticker === t);
check("the clean company keeps its fresh record", by("AAPL")?.fy === 2026);
check("the failing company is held at its published record", by("ADI")?.fy === 2025 && by("ADI")?.v === 1);
check("a failing company with no published record is withheld", !by("NEWCO"));
let q = read("quarantine.json").companies;
check("quarantine.json lists both, deduplicated", q.length === 2 && q.find((x) => x.ticker === "ADI")?.gates.length === 1, q);
check("each hold says what was done", q.find((x) => x.ticker === "ADI")?.action === "held" && q.find((x) => x.ticker === "NEWCO")?.action === "withheld", q);

// A later run that never refetched ADI (a wire day without its filing): nothing fails, ADI is still
// the held record, so the hold must carry forward with its original since date.
fs.writeFileSync(path.join(data, "quarantine.json"), JSON.stringify({ companies: q.map((x) => ({ ...x, since: "2026-12-01" })) }));
fs.copyFileSync(path.join(data, "fundamentals.json"), path.join(prior, "fundamentals.json"));
r = run([]);
q = read("quarantine.json").companies;
check("an untouched hold carries forward with its since date", q.find((x) => x.ticker === "ADI")?.since === "2026-12-01", q);
check("a withheld company stays withheld while it is still absent", q.some((x) => x.ticker === "NEWCO"), q);

// Fresh ADI data that passed every gate replaces the held record: the hold is released.
pool = read("fundamentals.json").companies.map((c) => (c.ticker === "ADI" ? { ...c, fy: 2026, v: 3 } : c));
write(data, "fundamentals.json", pool);
r = run([]);
q = read("quarantine.json").companies;
check("fresh passing data releases the hold", !q.some((x) => x.ticker === "ADI"), q);

// A failure that cannot name a known pool is never recorded (the gate must fail instead).
// (Skipped inside a quarantine-mode run, where calling it would record a real hold.)
if (!process.env.QUARANTINE_FILE) {
  const { quarantine } = await import("./quarantine.mjs");
  check("quarantine mode is off without QUARANTINE_FILE", quarantine({ pool: "US", ticker: "X", gate: "g", reason: "r" }) === false);
}

// Too many companies at once is a systemic break: refused, nothing held back.
const many = Array.from({ length: 16 }, (_, i) => ({ pool: "US", ticker: `T${i}`, gate: "g", reason: "r" }));
const before = fs.readFileSync(path.join(data, "fundamentals.json"), "utf8");
r = run(many);
check("more than QUARANTINE_MAX companies fails the run", r.status === 1, r.status);
check("a systemic refusal leaves the pool untouched", fs.readFileSync(path.join(data, "fundamentals.json"), "utf8") === before);

fs.rmSync(root, { recursive: true, force: true });
console.log(`\nquarantineTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
