#!/usr/bin/env node
// takeRecoveredTest.mjs — offline test for scripts/takeRecovered.mjs: taking one layer out of the
// data a failed run kept, in place of fetching it again. Everything runs in a scratch directory.
//
// What it pins: a sound recovered layer is copied byte for byte; one that is missing, unparsable,
// empty, shrunken, older than the published file or more than three days old is refused and the
// published file is left exactly as it was; the newest attempt of a re-run is the one taken; and a
// name that is not a bare data file is never read.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { judgeRecovered, recoveredDir } from "./takeRecovered.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

// ---- the judgment ----
const TODAY = "2026-12-18";
const keyed = (n, asOf, extra = {}) => ({ asOf, companies: Object.fromEntries(Array.from({ length: n }, (_, i) => [`T${i}`, { fy: "2026", builtAt: asOf }])), ...extra });
const judge = (cur, rec, o = {}) => judgeRecovered(cur, rec, { today: TODAY, ...o });
check("a full layer computed today is taken over one from August", judge(keyed(3595, "2026-08-05"), keyed(3600, "2026-12-18")).length === 0, judge(keyed(3595, "2026-08-05"), keyed(3600, "2026-12-18")));
check("…and with no published file at all", judge(null, keyed(10, "2026-12-18")).length === 0);
check("a layer kept as a list counts its companies too", judge({ asOf: "2026-12-01", companies: [1, 2, 3] }, { asOf: "2026-12-18", companies: [1, 2, 3] }).length === 0);
check("a file that is not there or does not parse is refused", /not there or does not parse/.test(judge(keyed(5, "2026-08-05"), null).join()) && judge(keyed(5, "2026-08-05"), "x").length === 1);
check("a file with no companies is refused", /no companies/.test(judge(keyed(5, "2026-08-05"), { asOf: TODAY, companies: {} }).join()) && /no companies/.test(judge(null, { asOf: TODAY }).join()));
check("a file under 90% of the published count is refused as a fetch that did not finish", /did not finish/.test(judge(keyed(1000, "2026-08-05"), keyed(899, TODAY)).join()), judge(keyed(1000, "2026-08-05"), keyed(899, TODAY)));
check("…and one at exactly 90% is taken", judge(keyed(1000, "2026-08-05"), keyed(900, TODAY)).length === 0);
check("a file dated before the published one is refused", /before the published file \(2026-12-18\)/.test(judge(keyed(10, "2026-12-18"), keyed(10, "2026-12-17")).join()), judge(keyed(10, "2026-12-18"), keyed(10, "2026-12-17")));
check("…and one dated the same day is taken", judge(keyed(10, "2026-12-18"), keyed(10, "2026-12-18")).length === 0);
check("a file three days old is taken, one four days old is refused", judge(keyed(10, "2026-08-05"), keyed(10, "2026-12-15")).length === 0 && /4 days old/.test(judge(keyed(10, "2026-08-05"), keyed(10, "2026-12-14")).join()));
check("a file with no date is refused", /no date/.test(judge(keyed(10, "2026-08-05"), { companies: { A: {} } }).join()) && /no date/.test(judge(null, { asOf: "last week", companies: { A: {} } }).join()));
check("every reason is given, not only the first", judge(keyed(1000, "2026-12-18"), keyed(10, "2026-12-01")).length === 3, judge(keyed(1000, "2026-12-18"), keyed(10, "2026-12-01")));

// ---- where the kept data sits, and the whole step as the workflow runs it ----
const root = fs.mkdtempSync(path.join(os.tmpdir(), "recovered-"));
const data = path.join(root, "src", "data"), dl = path.join(root, "dl");
fs.mkdirSync(data, { recursive: true });
const put = (dir, f, obj) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, f), typeof obj === "string" ? obj : JSON.stringify(obj) + "\n"); };
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const run = (...args) => spawnSync(process.execPath, [path.join(here, "takeRecovered.mjs"), ...args], { cwd: root, encoding: "utf8", env: { ...process.env, RECOVER_MAX_DAYS: "" } });
const published = () => fs.readFileSync(path.join(data, "language.json"), "utf8");
const reset = () => { fs.rmSync(dl, { recursive: true, force: true }); put(data, "language.json", keyed(100, daysAgo(135))); };

reset();
put(path.join(dl, "data-refresh-777-1"), "language.json", keyed(101, today, { attempt: 1 }));
put(path.join(dl, "data-refresh-777-2"), "language.json", keyed(102, today, { attempt: 2 }));
put(path.join(dl, "data-refresh-778-9"), "language.json", keyed(103, today, { attempt: 9 }));
put(path.join(dl, "data-refresh-777-2"), "fundamentals.json", { asOf: today, companies: [{ ticker: "A" }] });
check("the newest attempt of the named run is found, and another run's data is not", recoveredDir(dl, "777")?.attempt === 2 && /data-refresh-777-2$/.test(recoveredDir(dl, "777").dir) && recoveredDir(dl, 778)?.attempt === 9, recoveredDir(dl, "777"));
const wanted = fs.readFileSync(path.join(dl, "data-refresh-777-2", "language.json"), "utf8");
let r = run(dl, "777", "language.json");
check("the layer is taken from that attempt, byte for byte", r.status === 0 && published() === wanted && /✓ language\.json taken from run 777 \(attempt 2\): 102 companies/.test(r.stdout), r.stdout + r.stderr);
check("…and only the layer that was named: the pool file in the same artifact is left where it is", !fs.existsSync(path.join(data, "fundamentals.json")));

reset();
put(dl, "language.json", keyed(100, today));
r = run(dl, "777", "language.json");
check("a download that extracted straight into the directory is taken too", r.status === 0 && JSON.parse(published()).asOf === today, r.stdout + r.stderr);

reset();
const before = published();
put(path.join(dl, "data-refresh-777-1"), "language.json", keyed(40, today));
r = run(dl, "777", "language.json");
check("a shrunken layer is refused, the step fails and the published file is untouched", r.status === 1 && published() === before && /language\.json from run 777 is not taken: it holds 40 companies/.test(r.stderr), r.stdout + r.stderr);
put(path.join(dl, "data-refresh-777-1"), "language.json", "{ not json");
r = run(dl, "777", "language.json");
check("so is one that does not parse", r.status === 1 && published() === before && /does not parse/.test(r.stderr), r.stderr);
put(path.join(dl, "data-refresh-777-1"), "language.json", keyed(100, daysAgo(6)));
r = run(dl, "777", "language.json");
check("…and one from a run six days ago", r.status === 1 && published() === before && /6 days old/.test(r.stderr), r.stderr);
fs.rmSync(path.join(dl, "data-refresh-777-1", "language.json"));
r = run(dl, "777", "language.json");
check("an artifact without the layer is refused", r.status === 1 && published() === before && /not there/.test(r.stderr), r.stderr);
r = run(path.join(root, "nowhere"), "777", "language.json");
check("a download that never happened is refused", r.status === 1 && published() === before && /nothing was downloaded for run 777/.test(r.stderr), r.stderr);

// Two layers asked for, one of them bad: neither is copied.
reset();
put(data, "segments.json", keyed(50, daysAgo(40)));
const segBefore = fs.readFileSync(path.join(data, "segments.json"), "utf8");
put(path.join(dl, "data-refresh-777-1"), "language.json", keyed(100, today));
put(path.join(dl, "data-refresh-777-1"), "segments.json", keyed(3, today));
r = run(dl, "777", "language.json", "segments.json");
check("when one of two layers is refused, neither is copied", r.status === 1 && published() === before && fs.readFileSync(path.join(data, "segments.json"), "utf8") === segBefore && /Nothing was copied/.test(r.stderr), r.stdout + r.stderr);

// Names that are not a bare data file never reach the disk.
for (const name of ["../language.json", "sub/language.json", "language.txt", ".json", "/etc/passwd"]) {
  r = run(dl, "777", name);
  check(`"${name}" is not read as a layer`, r.status === 1 && /not a data file name/.test(r.stderr), r.stderr);
}
r = run(dl, "not-a-run", "language.json");
check("a run id that is not a number is refused", r.status === 1 && /usage:/.test(r.stderr), r.stderr);
r = run(dl, "777");
check("…and so is a call that names no layer", r.status === 1 && /usage:/.test(r.stderr), r.stderr);

fs.rmSync(root, { recursive: true, force: true });
console.log(`\ntakeRecoveredTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
