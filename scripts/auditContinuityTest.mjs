#!/usr/bin/env node
// auditContinuityTest.mjs — the share-count step of the continuity audit (scripts/auditContinuity.mjs,
// C4), run for real on a scratch pool (never src/data).
//
// What it pins: a step of 250× or more between adjacent years fails the record, as it always has,
// UNLESS the record carries the witness of both years (net income ÷ printed EPS) and each year's
// count sits on the scale its own witness names. Then the step is a seam in the company's own
// history, as filed, and only warns. One side alone is never enough, a missing witness is never
// enough, and the baseline still holds a name the audit cannot clear.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const AUDIT = path.join(here, "auditContinuity.mjs");
let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "continuity-"));
const data = path.join(root, "src", "data");
fs.mkdirSync(data, { recursive: true });
const co = (ticker, shares, shareWitness) => {
  const fys = Object.keys(shares).map(Number).sort((a, b) => a - b);
  return { ticker, name: ticker, fy: fys[fys.length - 1], ...(shareWitness ? { shareWitness } : {}), history: fys.map((fy) => ({ fy, lines: { sharesDiluted: shares[fy], netIncome: -1e6 } })) };
};
const POOL = [
  // GeneDx's shape: 5,131 shares before the merger with a shell, 108 million after, and each
  // year's own witness beside it.
  co("SEAM", { 2020: 5131, 2021: 108077439, 2022: 10236960 }, { 2020: 5131, 2021: 108101322 }),
  // AlTi's shape: the later side sits 1.9× off its witness (two share classes). Same thousand.
  co("CLASSES", { 2022: 7007, 2023: 115815247 }, { 2022: 7007, 2023: 61327407 }),
  // A year tagged in thousands beside a correct one. The correct year stands on its witness; the
  // mistagged year's witness names the count it should have been.
  co("THOUSANDS", { 2021: 50000, 2022: 50000000 }, { 2021: 50000000, 2022: 50000000 }),
  // A year tagged a thousandfold HIGH beside a correct one.
  co("HIGH", { 2021: 300000000, 2022: 300000000000 }, { 2021: 300000000, 2022: 300000000 }),
  // American Bitcoin's shape: one side prints no usable EPS, so there is one witness only.
  co("ONESIDE", { 2022: 146393, 2023: 891762280 }, { 2022: 144646 }),
  // A record that carries no witness at all: a pool not yet refetched, or a filer with no EPS.
  co("BARE", { 2023: 204, 2024: 91684000 }),
  // Ranpak's shape: the step spans a missing year. It only ever warned.
  co("GAP", { 2018: 995, 2020: 72434802 }),
  co("PLAIN", { 2023: 50000000, 2024: 51000000, 2025: 52000000 }),
];
fs.writeFileSync(path.join(data, "fundamentals.json"), JSON.stringify({ asOf: "2026-12-18", companies: POOL }));
const run = (env = {}) => spawnSync(process.execPath, [AUDIT], { cwd: root, encoding: "utf8", env: { ...process.env, POOLS: "US", QUARANTINE_FILE: "", REPORT: path.join(root, "report.json"), ...env } });
const report = () => JSON.parse(fs.readFileSync(path.join(root, "report.json"), "utf8"));
const codesOf = (t) => report().findings.filter((f) => f.ticker === t).map((f) => `${f.level}:${f.code}`).sort().join(",");

// ---- no baseline: every error fails ----
let r = run();
check("the audit runs on the scratch pool and fails on its errors", r.status === 1, r.stdout + r.stderr);
check("a step both years' witnesses bear out only warns", codesOf("SEAM") === "warn:share-step,warn:share-step", codesOf("SEAM"));
check("…and says what it is, with both witnesses", /\[share-step\] US\/SEAM: share count steps 21064× FY2020→FY2021 .*net income ÷ printed EPS names \(5\.13e\+3, 1\.08e\+8\).*as filed/.test(r.stdout), r.stdout.split("\n").filter((l) => l.includes("SEAM")));
check("a later side 1.9× off its witness is still the same thousand", codesOf("CLASSES") === "warn:share-step", codesOf("CLASSES"));
check("a year in thousands beside a correct one is an error: one side proves nothing", codesOf("THOUSANDS") === "error:share-scale-mistag", codesOf("THOUSANDS"));
check("a year a thousandfold high beside a correct one is an error", codesOf("HIGH") === "error:share-scale-mistag", codesOf("HIGH"));
check("a step with a witness on one side only is an error", codesOf("ONESIDE") === "error:share-scale-mistag", codesOf("ONESIDE"));
check("a step on a record that carries no witness is an error, as before", codesOf("BARE") === "error:share-scale-mistag", codesOf("BARE"));
check("a step across a missing year only warns, as before", codesOf("GAP") === "warn:share-step", codesOf("GAP"));
check("an ordinary record is not mentioned", codesOf("PLAIN") === "", codesOf("PLAIN"));
check("the error map names exactly the four", JSON.stringify(report().errTickers) === JSON.stringify({ "US/share-scale-mistag": ["BARE", "HIGH", "ONESIDE", "THOUSANDS"] }), report().errTickers);

// ---- with the baseline: the known tail passes, a new name fails, a cleared name is prunable ----
const writeBaseline = (names) => fs.writeFileSync(path.join(data, "continuity-baseline.json"), JSON.stringify({ errors: { "US/share-scale-mistag": names } }));
writeBaseline(["BARE", "HIGH", "ONESIDE", "THOUSANDS"]);
r = run();
check("with the four in the baseline the audit passes", r.status === 0 && /auditContinuity passed/.test(r.stdout), r.stdout + r.stderr);
writeBaseline(["BARE", "HIGH", "THOUSANDS"]);
r = run();
check("a name the baseline does not hold fails, by name", r.status === 1 && /NEW break\(s\) not in the baseline/.test(r.stderr) && /US\/ONESIDE/.test(r.stderr) && !/US\/SEAM/.test(r.stderr), r.stderr);
writeBaseline(["BARE", "HIGH", "ONESIDE", "THOUSANDS", "SEAM"]);
r = run();
check("a baselined name whose step is now borne out shows as prunable", r.status === 0 && /1 baselined name\(s\) no longer error — prune from continuity-baseline\.json: US\/share-scale-mistag\/SEAM/.test(r.stdout), r.stdout);

// ---- the witness is read, not trusted: take it away and the same step fails again ----
fs.writeFileSync(path.join(data, "fundamentals.json"), JSON.stringify({ asOf: "2026-12-18", companies: POOL.map((c) => (c.ticker === "SEAM" ? co("SEAM", { 2020: 5131000, 2021: 108077439000 }, c.shareWitness) : c)) }));
writeBaseline(["BARE", "HIGH", "ONESIDE", "THOUSANDS"]);
r = run();
check("the same step with both counts a thousandfold off their witnesses fails", r.status === 1 && /US\/SEAM/.test(r.stderr), r.stderr);

fs.rmSync(root, { recursive: true, force: true });
console.log(`\nauditContinuityTest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
