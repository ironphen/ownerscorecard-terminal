#!/usr/bin/env node
// collectQuarantine.mjs — step one of the per-company quarantine (the flow is in
// scripts/quarantine.mjs): run the gates that can name the ONE company they fail on, in quarantine
// mode, so each such company is written to QUARANTINE_FILE. scripts/applyQuarantine.mjs then puts
// those companies back on their published state, and only after that do the workflow's own gate
// steps run — strictly, exactly as they always have — on the data as it will be committed.
//
// Nothing here decides whether the refresh may publish. A gate that fails for a reason no hold can
// cure (a pool-wide floor, a company in a pool this run does not publish) is only noted, and fails
// its own workflow step afterwards. So this exits 0 once every gate has had its turn.
//
//   QUARANTINE_FILE=… QUARANTINE_POOLS=US,ADR POOLS=US,ADR PRIOR_DIR=… npm run quarantine
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const QFILE = process.env.QUARANTINE_FILE;
if (!QFILE) {
  console.error("collectQuarantine: set QUARANTINE_FILE (the file the gates record failing companies in).");
  process.exit(1);
}
fs.writeFileSync(QFILE, ""); // a fresh queue, so a re-run of the step never doubles up

// The gates that know which company they failed on. Each runs to the end whatever the others did:
// a company is held once, however many of them name it.
const GATES = ["auditBelievability.mjs", "auditIntegrity.mjs", "auditContinuity.mjs", "correctnessGatesTest.mjs", "euTest.mjs"];
let recorded = 0;
for (const gate of GATES) {
  const r = spawnSync(process.execPath, [path.join(here, gate)], { env: process.env, encoding: "utf8", maxBuffer: 1 << 28 });
  const named = `${r.stdout || ""}\n${r.stderr || ""}`.split("\n").filter((l) => l.startsWith("⚠ quarantined "));
  for (const l of named) console.log(l);
  recorded += named.length;
  const still = r.status === 0 ? "" : ` — it still fails (exit ${r.status ?? r.signal}) on something a hold cannot cure; its own step below reports it`;
  console.log(`${r.status === 0 ? "·" : "!"} ${gate}: ${named.length} failure${named.length === 1 ? "" : "s"} recorded${still}`);
}
console.log(`\ncollectQuarantine: ${recorded} per-company failure${recorded === 1 ? "" : "s"} recorded for applyQuarantine.`);
