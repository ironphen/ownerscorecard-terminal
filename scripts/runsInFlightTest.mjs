#!/usr/bin/env node
// Tests for scripts/runsInFlight.mjs — how the filing wire and the Fundamentals refresh keep out of
// each other's way on src/data/fundamentals.json (the why is at the top of that script). GitHub is
// never asked here: the answers are fixtures, the clock and the sleeps are fakes, and the two
// command-line checks run against a stand-in `gh` on PATH.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { inFlight, ask, waitUntilClear, MAX_AGE_HOURS } from "./runsInFlight.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, detail = "") => { console.log((cond ? "ok   " : "FAIL ") + name + (cond || !detail ? "" : ` — ${detail}`)); cond ? pass++ : fail++; };

const NOW = Date.parse("2026-12-18T12:00:00Z");
const run = (id, status, startedHoursAgo, extra = {}) => {
  const at = new Date(NOW - startedHoursAgo * 3_600_000).toISOString();
  return { id, name: "Fundamentals", event: "schedule", status, created_at: at, run_started_at: at, ...extra };
};

// ---- which runs count ----
{
  const got = inFlight([run(1, "completed", 1), run(2, "in_progress", 1), run(3, "queued", 0.1), run(4, "waiting", 2), run(5, "requested", 0), run(6, "pending", 3)], { now: NOW });
  ok("a finished run does not count; queued, running, waiting, requested and pending runs do", got.map((r) => r.id).join() === "2,3,4,5,6", got.map((r) => r.id).join());
  ok("nothing in flight reads as none", inFlight([run(1, "completed", 1), run(2, "completed", 30)], { now: NOW }).length === 0);
  ok(`a run that has "been going" longer than ${MAX_AGE_HOURS} hours is a stuck record, not a live run`,
    inFlight([run(7, "in_progress", MAX_AGE_HOURS + 0.1)], { now: NOW }).length === 0 && inFlight([run(8, "in_progress", MAX_AGE_HOURS - 0.1)], { now: NOW }).length === 1);
  ok("a run does not count itself", inFlight([run(9, "in_progress", 1), run(10, "in_progress", 1)], { now: NOW, selfId: "9" }).map((r) => r.id).join() === "10");
  const rerun = run(11, "in_progress", 1, { created_at: new Date(NOW - 40 * 3_600_000).toISOString() });
  ok("a run started again today counts by when it was started, not by when it was first created", inFlight([rerun], { now: NOW }).length === 1);
  ok("an answer that is not a list, or entries with no status or date, count as nothing and do not throw",
    inFlight(null, { now: NOW }).length === 0 && inFlight("x", { now: NOW }).length === 0 && inFlight([null, {}, { id: 1, status: "queued" }, { id: 2, status: "in_progress", created_at: "soon" }], { now: NOW }).length === 0);
}

// ---- asking GitHub ----
const answers = (...list) => {
  const calls = [];
  let i = 0;
  const gh = async (args) => {
    calls.push(args);
    const a = list[Math.min(i++, list.length - 1)];
    if (a instanceof Error) throw a;
    return typeof a === "string" ? a : JSON.stringify({ workflow_runs: a });
  };
  return { gh, calls };
};
const io = (src, extra = {}) => {
  const naps = [];
  return { io: { gh: src.gh, sleep: async (ms) => { naps.push(ms); }, now: () => NOW, repo: "owner/repo", selfId: null, log: () => {}, ...extra }, naps };
};

{
  const src = answers([run(1, "completed", 1), run(2, "in_progress", 1)]);
  const { io: o, naps } = io(src);
  const live = await ask("fundamentals.yml", o);
  ok("asks for that workflow's runs in this repository, once when GitHub answers", src.calls.length === 1 && src.calls[0].join(" ") === "api repos/owner/repo/actions/workflows/fundamentals.yml/runs?per_page=30" && !naps.length, JSON.stringify(src.calls));
  ok("returns the runs in flight", live?.length === 1 && live[0].id === 2);
}
{
  const src = answers(new Error("HTTP 502"), "not json", [run(3, "queued", 0)]);
  const { io: o, naps } = io(src);
  const live = await ask("wire.yml", o);
  ok("a failed call and an unreadable answer are each asked again after a pause", live?.length === 1 && src.calls.length === 3 && naps.join() === "10000,10000", `${src.calls.length} calls, naps ${naps.join()}`);
}
{
  const src = answers(new Error("HTTP 502"));
  const { io: o } = io(src);
  ok("three failures in a row are 'could not ask' (null), never 'none'", (await ask("wire.yml", o)) === null && src.calls.length === 3);
  const src2 = answers('{"message":"Not Found"}');
  ok("an answer with no list of runs is 'could not ask' too", (await ask("wire.yml", io(src2).io)) === null);
}
{
  const src = answers([]);
  ok("a name that is not a workflow file is refused without asking", (await ask("../../secrets", io(src).io)) === null && (await ask("", io(src).io)) === null && src.calls.length === 0);
  ok("no repository to ask about is 'could not ask'", (await ask("wire.yml", io(src, { repo: "" }).io)) === null && src.calls.length === 0);
  const self = answers([run(50, "in_progress", 0.2)]);
  ok("the asking run is left out of its own answer", (await ask("fundamentals.yml", io(self, { selfId: "50" }).io))?.length === 0);
}

// ---- waiting for the other workflow ----
{
  const src = answers([run(1, "completed", 1)]);
  const { io: o, naps } = io(src);
  const r = await waitUntilClear("wire.yml", 30, o);
  ok("nothing in flight: no wait at all", r.ended === "clear" && r.waited === 0 && !naps.length && src.calls.length === 1);
}
{
  const busy = [run(1, "in_progress", 0.1)];
  const src = answers(busy, busy, busy, [run(1, "completed", 0.2)]);
  const lines = [];
  const { io: o, naps } = io(src, { log: (s) => lines.push(s) });
  const r = await waitUntilClear("wire.yml", 30, o);
  ok("a wire in flight is waited for, a minute at a time, until it has finished", r.ended === "clear" && r.waited === 3 && naps.join() === "60000,60000,60000" && src.calls.length === 4, `${r.ended} after ${r.waited}, naps ${naps.join()}`);
  ok("each minute of the wait is said in the log, with the run named", lines.length === 3 && /Fundamentals 1 \(schedule, in_progress since /.test(lines[0]) && /minute 1 of 30/.test(lines[0]) && /minute 3 of 30/.test(lines[2]), lines[0]);
}
{
  const src = answers([run(1, "in_progress", 0.1)]);
  const { io: o, naps } = io(src);
  const r = await waitUntilClear("wire.yml", 5, o);
  ok("the wait stops when its minutes are spent, and says the run was still going", r.ended === "timeout" && r.waited === 5 && naps.length === 5 && src.calls.length === 6 && r.live?.[0]?.id === 1, `${r.ended} after ${r.waited}, ${naps.length} naps, ${src.calls.length} calls`);
  const zero = answers([run(1, "in_progress", 0.1)]);
  const z = io(zero);
  ok("a wait of no minutes looks once and does not sleep", (await waitUntilClear("wire.yml", 0, z.io)).ended === "timeout" && !z.naps.length && zero.calls.length === 1);
}
{
  const src = answers(new Error("HTTP 502"));
  ok("when GitHub cannot be asked the wait ends as 'unknown', not as 'clear'", (await waitUntilClear("wire.yml", 30, io(src).io)).ended === "unknown");
  const busy = [run(1, "in_progress", 0.1)];
  const mid = answers(busy, new Error("x"), new Error("x"), new Error("x"));
  const m = io(mid);
  const r = await waitUntilClear("wire.yml", 30, m.io);
  ok("losing GitHub in the middle of a wait ends it as 'unknown'", r.ended === "unknown" && r.waited === 1, `${r.ended} after ${r.waited}`);
}

// ---- the command line, against a stand-in gh ----
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inflight-"));
  fs.writeFileSync(path.join(dir, "gh"), '#!/bin/sh\necho "$*" >> "$GH_CALLS"\ncat "$GH_FIXTURE"\n', { mode: 0o755 });
  const fixture = path.join(dir, "answer.json"), calls = path.join(dir, "calls.txt");
  const cli = (args, runs, env = {}) => {
    fs.writeFileSync(fixture, JSON.stringify({ workflow_runs: runs }));
    fs.writeFileSync(calls, "");
    return spawnSync(process.execPath, ["scripts/runsInFlight.mjs", ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, GH_FIXTURE: fixture, GH_CALLS: calls, GITHUB_REPOSITORY: "owner/repo", GITHUB_RUN_ID: "", GITHUB_ACTIONS: "", ...env },
    });
  };
  const fresh = (id, status) => { const at = new Date(Date.now() - 600_000).toISOString(); return { id, name: "Fundamentals", event: "schedule", status, created_at: at, run_started_at: at }; };

  let r = cli(["fundamentals.yml"], [fresh(1, "completed"), fresh(2, "in_progress"), fresh(3, "queued")]);
  ok("count: prints the number in flight on stdout, names them on stderr, exits 0", r.status === 0 && r.stdout === "2\n" && /in flight: Fundamentals 2 /.test(r.stderr) && /in flight: Fundamentals 3 /.test(r.stderr), `${r.status} [${r.stdout}] ${r.stderr}`);
  ok("count: the call is gh api for that workflow's runs", fs.readFileSync(calls, "utf8").trim() === "api repos/owner/repo/actions/workflows/fundamentals.yml/runs?per_page=30", fs.readFileSync(calls, "utf8"));
  r = cli(["fundamentals.yml"], [fresh(1, "completed")]);
  ok("count: none in flight prints 0", r.status === 0 && r.stdout === "0\n", `${r.status} [${r.stdout}]`);
  r = cli(["fundamentals.yml"], [fresh(7, "in_progress")], { GITHUB_RUN_ID: "7" });
  ok("count: a run asking about its own workflow does not count itself", r.status === 0 && r.stdout === "0\n", `${r.status} [${r.stdout}]`);
  r = cli(["not-a-workflow"], []);
  ok("count: 'could not ask' exits 2 with nothing on stdout", r.status === 2 && r.stdout === "" && /could not ask/.test(r.stderr), `${r.status} [${r.stdout}]`);
  r = cli(["wire.yml", "--wait", "30"], [fresh(1, "completed")]);
  ok("wait: nothing in flight returns at once and says so", r.status === 0 && r.stdout === "No wire.yml run is in flight.\n", `${r.status} [${r.stdout}]`);
  r = cli(["wire.yml", "--wait", "0"], [fresh(4, "in_progress")], { GITHUB_ACTIONS: "true" });
  ok("wait: time spent is a warning on the run, and the run carries on (exit 0)", r.status === 0 && /^::warning title=Stopped waiting for the other workflow::A wire\.yml run was still in flight after 0 minutes/.test(r.stdout), `${r.status} [${r.stdout}]`);
  r = cli(["bad name", "--wait", "5"], [], { GITHUB_ACTIONS: "true" });
  ok("wait: 'could not ask' is a warning too, and the run carries on", r.status === 0 && /^::warning title=Could not ask GitHub about the other workflow::/.test(r.stdout), `${r.status} [${r.stdout}]`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- the two workflows are wired to it ----
{
  const wire = fs.readFileSync(".github/workflows/wire.yml", "utf8");
  const fund = fs.readFileSync(".github/workflows/fundamentals.yml", "utf8");
  const at = (text, needle) => text.indexOf(needle);
  const mayRead = (text) => /\npermissions:\n(?:  .*\n)*?  actions: read\b/.test(text);
  ok("both workflows may read the list of runs (actions: read)", mayRead(wire) && mayRead(fund));
  ok("the wire asks about Fundamentals before it refetches its filers",
    at(wire, "runsInFlight.mjs fundamentals.yml") > at(wire, "- name: Find the periodic filers") && at(wire, "runsInFlight.mjs fundamentals.yml") < at(wire, "- name: Refresh fundamentals for the filers") && at(wire, "- name: Find the periodic filers") > 0);
  ok("Fundamentals waits for a running wire, then takes what it published, before it snapshots the data",
    at(fund, "runsInFlight.mjs wire.yml --wait") > at(fund, "- uses: actions/setup-node@v4") && at(fund, "git pull --ff-only") > at(fund, "runsInFlight.mjs wire.yml --wait") && at(fund, "- name: Snapshot prior data") > at(fund, "git pull --ff-only") && at(fund, "- run: npm ci") > at(fund, "git pull --ff-only"));
  // Comment lines sit above the step they describe, so they are dropped before the steps are split.
  const steps = (text) => text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").split(/\n      - /).filter((s) => /node scripts\/runsInFlight\.mjs/.test(s));
  ok("each step that asks GitHub is given the token", [...steps(wire), ...steps(fund)].length === 2 && [...steps(wire), ...steps(fund)].every((s) => /GH_TOKEN: \$\{\{ github\.token \}\}/.test(s)));
}

// ---- the two steps themselves, run as the runner runs them (bash -e), against the stand-in gh ----
// The checks above prove the script and that the workflows call it. These prove what each step then
// does with the answer: the step's own lines are taken out of the workflow file and run.
const stepScript = (text, stepName) => {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  const runAt = at < 0 ? -1 : lines.findIndex((l, i) => i > at && /^        run: \|\s*$/.test(l));
  if (runAt < 0) return null;
  const body = [];
  for (let i = runAt + 1; i < lines.length && (/^          /.test(lines[i]) || !lines[i].trim()); i++) body.push(lines[i].replace(/^          /, ""));
  return body.join("\n");
};
const hasBash = spawnSync("bash", ["-c", "git --version"], { encoding: "utf8" }).status === 0;
if (!hasBash) console.log("skip the step checks: no bash and git on this machine (the runners have both)");
else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inflight-steps-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), '#!/bin/sh\ncat "$GH_FIXTURE"\n', { mode: 0o755 });
  const at = new Date(Date.now() - 600_000).toISOString();
  const answer = (name, status) => { const f = path.join(dir, `${status}.json`); fs.writeFileSync(f, JSON.stringify({ workflow_runs: [{ id: 1, name, event: "schedule", status, created_at: at, run_started_at: at }] })); return f; };
  const sh = (script, cwd, env) => spawnSync("bash", ["-e", "-c", script], { cwd, encoding: "utf8", env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GITHUB_ACTIONS: "true", GITHUB_RUN_ID: "", ...env } });

  // The wire's step, in a folder that holds a wire with two periodic filers dated today.
  const wireStep = stepScript(fs.readFileSync(".github/workflows/wire.yml", "utf8"), "Find the periodic filers");
  const site = path.join(dir, "site");
  fs.mkdirSync(path.join(site, "src", "data"), { recursive: true });
  fs.mkdirSync(path.join(site, "scripts"));
  fs.copyFileSync("scripts/runsInFlight.mjs", path.join(site, "scripts", "runsInFlight.mjs"));
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(site, "src", "data", "wire.json"), JSON.stringify({ items: [{ ticker: "aaa", form: "10-Q", date: today }, { ticker: "BBB", form: "10-K", date: today }, { ticker: "CCC", form: "8-K", date: today }, { ticker: "OLD", form: "10-K", date: "2020-01-01" }] }));
  const wireRun = (fixture, env = {}) => {
    const out = path.join(dir, "output.txt");
    fs.writeFileSync(out, "");
    const r = sh(wireStep || "exit 9", site, { GH_FIXTURE: fixture, GITHUB_REPOSITORY: "owner/repo", GITHUB_OUTPUT: out, ...env });
    return { ...r, output: fs.readFileSync(out, "utf8") };
  };
  let r = wireRun(answer("Fundamentals", "completed"));
  ok("wire step: no Fundamentals run in flight, so the filers are refetched as always", r.status === 0 && r.output === "tickers=AAA,BBB\n", `${r.status} [${r.output}] ${r.stderr}`);
  r = wireRun(answer("Fundamentals", "in_progress"));
  ok("wire step: a Fundamentals run in flight, so no filers this time and the file is left alone", r.status === 0 && r.output === "tickers=\n", `${r.status} [${r.output}] ${r.stderr}`);
  ok("wire step: it says so on the run, with the filers it left for next time", /^::notice title=Filers left for the next wire run::.*Not refetched this time: AAA,BBB$/m.test(r.stdout), r.stdout);
  r = wireRun(answer("Fundamentals", "queued"));
  ok("wire step: a Fundamentals run that is only queued counts too", r.status === 0 && r.output === "tickers=\n", `${r.status} [${r.output}]`);
  r = wireRun(answer("Fundamentals", "in_progress"), { GITHUB_REPOSITORY: "" });
  ok("wire step: when GitHub cannot be asked the filers are refetched as always, and the log says why", r.status === 0 && r.output === "tickers=AAA,BBB\n" && /Could not ask GitHub/.test(r.stdout), `${r.status} [${r.output}] ${r.stdout}`);
  fs.writeFileSync(path.join(site, "src", "data", "wire.json"), JSON.stringify({ items: [{ ticker: "CCC", form: "8-K", date: today }] }));
  r = wireRun(path.join(dir, "missing.json"));
  ok("wire step: with no periodic filers GitHub is not asked at all", r.status === 0 && r.output === "tickers=\n" && !/in flight|Could not ask/.test(r.stdout + r.stderr), `${r.status} [${r.output}] ${r.stdout} ${r.stderr}`);

  // Fundamentals' step, in a clone that is one commit behind what a wire run has just published.
  const fundStep = stepScript(fs.readFileSync(".github/workflows/fundamentals.yml", "utf8"), "Let a running wire publish first");
  const git = (cwd, ...args) => spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });
  const remote = path.join(dir, "remote.git"), seed = path.join(dir, "seed"), long = path.join(dir, "long");
  git(dir, "init", "-q", "--bare", remote);
  git(dir, "init", "-q", seed);
  fs.mkdirSync(path.join(seed, "scripts"));
  fs.mkdirSync(path.join(seed, "src", "data"), { recursive: true });
  fs.copyFileSync("scripts/runsInFlight.mjs", path.join(seed, "scripts", "runsInFlight.mjs"));
  fs.writeFileSync(path.join(seed, "src", "data", "fundamentals.json"), '{"asOf":"2026-12-16","companies":[{"ticker":"A","v":1}]}');
  git(seed, "add", "-A"); git(seed, "commit", "-q", "-m", "published"); git(seed, "branch", "-M", "main");
  git(seed, "remote", "add", "origin", remote); git(seed, "push", "-q", "origin", "main");
  git(dir, "clone", "-q", "--depth", "1", "--branch", "main", `file://${remote}`, long);
  fs.writeFileSync(path.join(seed, "src", "data", "fundamentals.json"), '{"asOf":"2026-12-18","companies":[{"ticker":"A","v":2}]}');
  git(seed, "add", "-A"); git(seed, "commit", "-q", "-m", "the wire's filers"); git(seed, "push", "-q", "origin", "main");
  const head = (cwd) => git(cwd, "log", "-1", "--format=%s").stdout.trim();
  const before = head(long);
  r = sh(fundStep || "exit 9", long, { GH_FIXTURE: answer("Filing Wire", "completed"), GITHUB_REPOSITORY: "owner/repo", GITHUB_REF_NAME: "main" });
  ok("Fundamentals step: with no wire in flight it does not wait, and starts from what the last wire published",
    r.status === 0 && before === "published" && head(long) === "the wire's filers" && /"v":2/.test(fs.readFileSync(path.join(long, "src", "data", "fundamentals.json"), "utf8")) && /No wire\.yml run is in flight\./.test(r.stdout), `${r.status} ${before} -> ${head(long)} ${r.stdout} ${r.stderr}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
