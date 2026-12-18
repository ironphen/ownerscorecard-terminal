#!/usr/bin/env node
// quarantineTest.mjs — offline test for the per-company quarantine (scripts/quarantine.mjs and
// scripts/applyQuarantine.mjs). It replays a month of refresh runs in a scratch data dir (never
// src/data): a monthly run where one company fails a pin, one fails on its filing-language entry, a
// bellwether is dropped by the fetch and a newcomer fails outright; the weekly and wire-style runs
// after it; and the runs that release each hold. What it pins: a held company goes back to its
// published state across every layer, a hold carries its start date from run to run, a hold
// releases itself when fresh data passes, a newcomer is withheld and tracked, and too many
// failures at once is refused as systemic.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compactJson } from "../src/lib/dataFile.mjs";
import { readHolds, describeHold } from "./quarantine.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const APPLY = path.join(here, "applyQuarantine.mjs");
let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "quarantine-"));
const data = path.join(root, "src", "data"), prior = path.join(root, "prior"), qfile = path.join(root, "q.jsonl");
fs.mkdirSync(data, { recursive: true });
// The calendar the replay runs on (applyQuarantine stamps its holds with QUARANTINE_TODAY).
const MONTHLY = "2026-12-01", WEEKLY = "2026-12-07", WIRE = "2026-12-08", LATER = "2026-12-29", NEXT_MONTHLY = "2027-01-01";
const read = (f, dir = data) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const raw = (f) => fs.readFileSync(path.join(data, f), "utf8");
// What a fetcher does: rewrite the whole file, top level included (so nothing but asOf + companies).
const writePool = (f, companies) => fs.writeFileSync(path.join(data, f), compactJson({ asOf: "2026-12-01", companies }));
const writeLayer = (f, companies) => fs.writeFileSync(path.join(data, f), compactJson({ asOf: "2026-12-01", companies }));
const rec = (f, t) => read(f).companies.find((c) => c.ticker === t);
const tickers = (f) => read(f).companies.map((c) => c.ticker).join(",");
// What the workflow does first: snapshot the committed data.
const snapshot = () => { fs.rmSync(prior, { recursive: true, force: true }); fs.cpSync(data, prior, { recursive: true }); };
// QUARANTINE_MAX_SHARE 1: the scratch pool is four companies, so the real 5% line would call any
// two failures systemic. The line itself is tested at the end, on a pool of realistic size.
const run = (day, failures, env = {}) => {
  fs.writeFileSync(qfile, failures.map((l) => JSON.stringify(l)).join("\n") + (failures.length ? "\n" : ""));
  return spawnSync(process.execPath, [APPLY], { cwd: root, env: { ...process.env, QUARANTINE_TODAY: day, QUARANTINE_FILE: qfile, PRIOR_DIR: prior, QUARANTINE_POOLS: "US", QUARANTINE_MAX: "", QUARANTINE_MAX_SHARE: "1", GITHUB_STEP_SUMMARY: "", GITHUB_ACTIONS: "", ...env }, encoding: "utf8" });
};
const holdOf = (t) => readHolds(data).find((h) => h.ticker === t);
const PIN = { pool: "US", ticker: "ADI", gate: "correctnessGates", reason: "pin" };
const SEAM = { pool: "US", ticker: "NEWCO", gate: "continuity:share-scale-mistag", reason: "ipo seam" };

// ---- the published state ----
writePool("fundamentals.json", [{ ticker: "AAPL", fy: 2025, v: "p" }, { ticker: "ADI", fy: 2025, v: "p" }, { ticker: "XOM", fy: 2025, v: "p" }, { ticker: "ZVRA", fy: 2025, v: "p" }]);
writePool("fundamentals.eu.json", [{ ticker: "CPR", fy: 2025, v: "p" }]);
writeLayer("language.json", { AAPL: { fy: "2025", builtAt: "2026-08-05" }, ADI: { fy: "2025", builtAt: "2026-08-05" }, ZVRA: { fy: "2025", builtAt: "2026-08-05" } });
writeLayer("segments.json", { AAPL: { fy: 2025 }, ADI: { fy: 2025 } });
snapshot();

// ---- run 1, the monthly pass: everything refetched. ADI's new year fails a pin, ZVRA's fresh
// filing-language entry carries a debt wall the believability audit refuses, NEWCO (never published)
// fails outright, and the fetch dropped XOM, a bellwether. AAPL is clean. ----
writePool("fundamentals.json", [{ ticker: "AAPL", fy: 2026, v: "f" }, { ticker: "ADI", fy: 2026, v: "f" }, { ticker: "NEWCO", fy: 2026, v: "f" }, { ticker: "ZVRA", fy: 2025, v: "f" }]);
writeLayer("language.json", { AAPL: { fy: "2026", builtAt: MONTHLY }, ADI: { fy: "2026", builtAt: MONTHLY }, NEWCO: { fy: "2026", builtAt: MONTHLY }, ZVRA: { fy: "2025", builtAt: MONTHLY, debtMaturity: { total: 63.6e9 } } });
writeLayer("segments.json", { AAPL: { fy: 2026 }, ADI: { fy: 2026 }, NEWCO: { fy: 2026 } });
const euBefore = raw("fundamentals.eu.json");
let r = run(MONTHLY, [
  PIN, PIN,
  { pool: "US", ticker: "ZVRA", gate: "believability:debt-wall-vs-balance-sheet", reason: "wrong table" },
  SEAM,
  { pool: "US", ticker: "XOM", gate: "integrity:anchor-missing", reason: "absent" },
]);
check("a handful of named companies is held, not fatal", r.status === 0, r.stderr + r.stdout);
check("the log reports how many were quarantined", /applyQuarantine: 4 quarantined this run, 0 released, 4 held or withheld/.test(r.stdout), r.stdout);
check("the clean company keeps its fresh record and fresh layers", rec("fundamentals.json", "AAPL").fy === 2026 && read("language.json").companies.AAPL.fy === "2026" && read("segments.json").companies.AAPL.fy === 2026);
check("the failing company goes back to its published record, marked", rec("fundamentals.json", "ADI").fy === 2025 && rec("fundamentals.json", "ADI").v === "p" && rec("fundamentals.json", "ADI").quarantine?.since === MONTHLY, rec("fundamentals.json", "ADI"));
check("the marker carries the gate once, deduplicated", rec("fundamentals.json", "ADI").quarantine.gates.length === 1 && rec("fundamentals.json", "ADI").quarantine.gates[0].gate === "correctnessGates");
check("its filing-language entry goes back with it, marked", read("language.json").companies.ADI.fy === "2025" && read("language.json").companies.ADI.quarantine?.since === MONTHLY, read("language.json").companies.ADI);
check("its segments entry goes back with it (unmarked: that layer never causes a hold)", read("segments.json").companies.ADI.fy === 2025 && !read("segments.json").companies.ADI.quarantine);
check("a company failing on its language entry is cured by the published entry", read("language.json").companies.ZVRA.debtMaturity == null && read("language.json").companies.ZVRA.builtAt === "2026-08-05" && rec("fundamentals.json", "ZVRA").v === "p");
check("a bellwether the fetch dropped is put back from the published pool", rec("fundamentals.json", "XOM")?.fy === 2025 && !!rec("fundamentals.json", "XOM").quarantine);
check("…in its place in the pool's ticker order", tickers("fundamentals.json") === "AAPL,ADI,XOM,ZVRA", tickers("fundamentals.json"));
check("a newcomer with no published record is left out of the pool", !rec("fundamentals.json", "NEWCO"));
check("the newcomer is listed in the pool file, so it is not silently never added", read("fundamentals.json").quarantineWithheld?.[0]?.ticker === "NEWCO" && read("fundamentals.json").quarantineWithheld[0].since === MONTHLY, read("fundamentals.json").quarantineWithheld);
check("the newcomer's layer entries are left as fetched (nothing reads them while it is out of the pool)", read("language.json").companies.NEWCO?.builtAt === MONTHLY && !read("language.json").companies.NEWCO.quarantine && read("segments.json").companies.NEWCO?.fy === 2026);
check("a pool this run does not publish is never rewritten", raw("fundamentals.eu.json") === euBefore);
const keptFresh = JSON.parse(fs.readFileSync(path.join(root, "quarantined-fresh.json"), "utf8")).companies;
check("the held-back fresh figures are kept for diagnosis", keptFresh.find((k) => k.ticker === "ADI")?.record?.fy === 2026 && keptFresh.find((k) => k.ticker === "ZVRA")?.layers?.["language.json"]?.debtMaturity?.total === 63.6e9, keptFresh.map((k) => k.ticker));
check("readHolds lists one row per company", readHolds(data).length === 4 && holdOf("ADI").record && holdOf("ADI").language && holdOf("NEWCO").action === "withheld", readHolds(data));
check("a run that changed the company does not call the hold futile", !/cannot cure/.test(r.stdout), r.stdout);

// ---- run 2, a weekly pass six days on: fundamentals refetched (the fetcher rewrites the file's
// top level), language untouched. ADI fails its pin again; ZVRA's fresh record passes beside its
// held language entry; XOM fetches cleanly again; NEWCO fails again. ----
snapshot();
writePool("fundamentals.json", [{ ticker: "AAPL", fy: 2026, v: "f2" }, { ticker: "ADI", fy: 2026, v: "f2" }, { ticker: "NEWCO", fy: 2026, v: "f2" }, { ticker: "XOM", fy: 2026, v: "f2" }, { ticker: "ZVRA", fy: 2025, v: "f2" }]);
const langBefore = raw("language.json");
r = run(WEEKLY, [PIN, SEAM]);
check("a second failing run is still not fatal", r.status === 0, r.stderr);
check("a re-held record keeps the date its hold began", rec("fundamentals.json", "ADI").quarantine?.since === MONTHLY && rec("fundamentals.json", "ADI").fy === 2025, rec("fundamentals.json", "ADI"));
check("a layer this run never refetched is not rewritten", raw("language.json") === langBefore);
check("fresh data that passed replaces the held record: the marker is gone", rec("fundamentals.json", "ZVRA").v === "f2" && !rec("fundamentals.json", "ZVRA").quarantine && rec("fundamentals.json", "XOM").v === "f2" && !rec("fundamentals.json", "XOM").quarantine);
check("the language entry stays held after its record has moved on", holdOf("ZVRA")?.record === false && holdOf("ZVRA").language === true && holdOf("ZVRA").since === MONTHLY && holdOf("ZVRA").languageSince === MONTHLY, holdOf("ZVRA"));
check("a language-only hold says so", /filing language held/.test(describeHold(holdOf("ZVRA"))), describeHold(holdOf("ZVRA")));
check("the bellwether that fetched cleanly again is released", !holdOf("XOM") && /XOM released/.test(r.stdout), r.stdout);
check("the log says which records moved on while their language entry waits", /ZVRA: record released .* filing-language entry stays held/.test(r.stdout), r.stdout);
const w2 = read("fundamentals.json").quarantineWithheld?.[0];
check("a newcomer that fails again keeps its start date and is re-dated", w2?.ticker === "NEWCO" && w2.since === MONTHLY && w2.lastFailed === WEEKLY, w2);

// ---- run 3, a wire-style pass the next day: ZVRA filed, was refetched, and now fails a pin of its
// own. Nothing else was fetched: the fetcher rewrote the top level (dropping the withheld list) and
// carried ADI's held record over whole. ----
snapshot();
writePool("fundamentals.json", read("fundamentals.json").companies.map((c) => (c.ticker === "ZVRA" ? { ticker: "ZVRA", fy: 2026, v: "f3" } : c)));
r = run(WIRE, [{ pool: "US", ticker: "ZVRA", gate: "correctnessGates", reason: "pin" }]);
check("a hold the run never refetched stays held", r.status === 0 && holdOf("ADI")?.record === true && holdOf("ADI").since === MONTHLY, r.stderr);
check("the withheld list survives a fetcher rewriting the file", read("fundamentals.json").quarantineWithheld?.[0]?.ticker === "NEWCO" && read("fundamentals.json").quarantineWithheld[0].since === MONTHLY, read("fundamentals.json").quarantineWithheld);
check("a record held today beside a language entry held earlier keeps both dates", holdOf("ZVRA")?.record === true && holdOf("ZVRA").since === WIRE && holdOf("ZVRA").languageSince === MONTHLY && rec("fundamentals.json", "ZVRA").v === "f2", holdOf("ZVRA"));

// ---- run 4, three weeks on: ZVRA's fix landed and it refetches clean; NEWCO has not failed since
// the weekly pass. An absent company cannot show it would pass, so its entry lapses rather than
// lingering for ever. ----
snapshot();
writePool("fundamentals.json", read("fundamentals.json").companies.map((c) => (c.ticker === "ZVRA" ? { ticker: "ZVRA", fy: 2026, v: "f4" } : c)));
r = run(LATER, []);
check("a run with nothing to hold reports zero", r.status === 0 && /applyQuarantine: 0 quarantined this run/.test(r.stdout), r.stdout + r.stderr);
check("a withheld name that has not failed in three weeks lapses", !read("fundamentals.json").quarantineWithheld && !holdOf("NEWCO"), read("fundamentals.json").quarantineWithheld);
check("the record is released while its language entry waits for the monthly pass", holdOf("ZVRA")?.record === false && holdOf("ZVRA").language === true, holdOf("ZVRA"));

// ---- run 5, the next monthly pass with ADI's pin fixed: every record and language entry is
// rebuilt from scratch by the fetchers and nothing fails, so every hold releases itself. ----
snapshot();
writePool("fundamentals.json", [{ ticker: "AAPL", fy: 2026, v: "f5" }, { ticker: "ADI", fy: 2026, v: "f5" }, { ticker: "XOM", fy: 2026, v: "f5" }, { ticker: "ZVRA", fy: 2026, v: "f5" }]);
writeLayer("language.json", { AAPL: { fy: "2026", builtAt: NEXT_MONTHLY }, ADI: { fy: "2026", builtAt: NEXT_MONTHLY }, ZVRA: { fy: "2026", builtAt: NEXT_MONTHLY } });
r = run(NEXT_MONTHLY, []);
check("fresh passing data releases every hold with nothing to clean up", readHolds(data).length === 0 && /ADI released/.test(r.stdout) && /ZVRA released/.test(r.stdout), r.stdout);

// ---- a withheld newcomer that finally enters the pool drops off the list ----
{
  const f = read("fundamentals.json");
  f.quarantineWithheld = [{ ticker: "NEWCO", since: MONTHLY, lastFailed: "2026-12-28", gates: [] }];
  fs.writeFileSync(path.join(data, "fundamentals.json"), compactJson(f));
  snapshot();
  writePool("fundamentals.json", [...read("fundamentals.json").companies, { ticker: "NEWCO", fy: 2026, v: "f6" }]);
  r = run(NEXT_MONTHLY, []);
  check("a newcomer that passes enters the pool and leaves the list", !!rec("fundamentals.json", "NEWCO") && !read("fundamentals.json").quarantineWithheld, read("fundamentals.json").quarantineWithheld);
}

// ---- a failure this run did nothing to cause: the published state itself fails the gate ----
snapshot();
r = run(NEXT_MONTHLY, [{ pool: "US", ticker: "AAPL", gate: "correctnessGates", reason: "pin" }]);
check("a company this run did not change is still held, and the log says the hold cannot cure it", r.status === 0 && !!rec("fundamentals.json", "AAPL").quarantine && /AAPL: nothing about this company changed in this run/.test(r.stdout), r.stdout);

// ---- the limits ----
// A failure in a pool this run does not publish cannot be held here: applyQuarantine refuses it…
snapshot();
const usBefore = raw("fundamentals.json");
r = run(NEXT_MONTHLY, [{ pool: "EU", ticker: "CPR", gate: "euTest", reason: "x" }]);
check("a failure recorded for a pool this run does not publish is refused", r.status === 1 && raw("fundamentals.eu.json") === euBefore, r.status);
// …and the gates never record one in the first place, so they fail as they always did.
const probe = (env) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { quarantine } from ${JSON.stringify(path.join(here, "quarantine.mjs"))}; process.stdout.write(String(quarantine({ pool: "EU", ticker: "CPR", gate: "g", reason: "r" })));`], { env: { ...process.env, QUARANTINE_FILE: path.join(root, "probe.jsonl"), QUARANTINE_POOLS: "", ...env }, encoding: "utf8" }).stdout;
check("a gate records a company in a pool this run publishes", probe({ QUARANTINE_POOLS: "EU" }).endsWith("true"));
check("a gate does not record a company outside the pools this run publishes", probe({ QUARANTINE_POOLS: "US,ADR" }).endsWith("false"));
check("quarantine mode is off without QUARANTINE_FILE", probe({ QUARANTINE_FILE: "" }).endsWith("false"));
// --list reads the holds straight from the data.
{
  const l = spawnSync(process.execPath, [APPLY, "--list"], { cwd: root, encoding: "utf8" });
  check("--list prints the holds in the data and changes nothing", l.status === 0 && /US\/AAPL held at its published FY2026 record since 2027-01-01/.test(l.stdout) && /1 company quarantined/.test(l.stdout) && raw("fundamentals.json") === usBefore, l.stdout);
}

// Too many companies at once is a systemic break: refused, nothing held back.
r = run(NEXT_MONTHLY, Array.from({ length: 16 }, (_, i) => ({ pool: "US", ticker: `T${i}`, gate: "g", reason: "r" })));
check("more than QUARANTINE_MAX companies fails the run", r.status === 1 && /systemic break/.test(r.stderr), r.stderr);
check("a systemic refusal leaves the pool untouched", raw("fundamentals.json") === usBefore);
// The line is per pool and scales with it: 5% of the published pool, never under 3 nor over 15.
{
  const pool = (n) => Array.from({ length: n }, (_, i) => ({ ticker: `E${String(i).padStart(4, "0")}`, fy: 2025, v: "p" }));
  const fails = (poolKey, n) => Array.from({ length: n }, (_, i) => ({ pool: poolKey, ticker: `E${String(i).padStart(4, "0")}`, gate: "g", reason: "r" }));
  const attempt = (poolKey, file, size, n) => {
    writePool(file, pool(size)); snapshot();
    writePool(file, pool(size).map((c) => ({ ...c, v: "f" })));
    return run(NEXT_MONTHLY, fails(poolKey, n), { QUARANTINE_POOLS: poolKey, QUARANTINE_MAX_SHARE: "" });
  };
  check("three of 45 European names is three bad filers", attempt("EU", "fundamentals.eu.json", 45, 3).status === 0);
  check("four of 45 is a degraded source: refused", attempt("EU", "fundamentals.eu.json", 45, 4).status === 1);
  check("eleven of 204 Japanese names is held", attempt("JP", "fundamentals.jp.json", 204, 11).status === 0);
  check("twelve of 204 is refused", attempt("JP", "fundamentals.jp.json", 204, 12).status === 1);
  check("fifteen of 2,850 US names is held", attempt("US", "fundamentals.json", 2850, 15).status === 0);
  check("sixteen is refused however large the pool", attempt("US", "fundamentals.json", 2850, 16).status === 1);
}
fs.rmSync(root, { recursive: true, force: true });
console.log(`\nquarantineTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
