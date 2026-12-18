#!/usr/bin/env node
// runsInFlight.mjs — is another data workflow queued or running right now?
//
// Two workflows rewrite src/data/fundamentals.json: the filing wire (the day's filers, twice a
// weekday, about a quarter of an hour a run) and Fundamentals (the whole pool, or a hold marker
// from its quarantine step, over two to six hours). The file is one line, so two changes to it can
// never be rebased: whichever run pushes second fails its push after the retries and its work is
// gone. For the wire that is a quarter of an hour, and the next run heals it. For Fundamentals it
// is the whole refresh, lost at the last step.
//
// So the two give way to each other, and each asks GitHub through this script:
//   - the wire, before it refetches its filers: if a Fundamentals run is in flight, the wire leaves
//     fundamentals.json alone this time and still publishes the wire itself. Its filers are picked
//     up by the next wire run (the window is two days) or by the weekly refresh.
//       node scripts/runsInFlight.mjs fundamentals.yml          → prints how many are in flight
//   - Fundamentals, before it reads the data: a wire run already in flight may have looked before
//     this run existed and be about to publish the file, so this run waits for it to finish and
//     then starts from what it published.
//       node scripts/runsInFlight.mjs wire.yml --wait 30        → returns when none is in flight
//
// Asking: `gh api` on the runner, with GH_TOKEN from the workflow (it needs `actions: read`).
// Count mode exits 0 with the count on stdout, or 2 with nothing on stdout when GitHub could not
// be asked, so a caller never mistakes "could not ask" for "none". Wait mode always exits 0: the
// run carries on either way, and says in the log which way it was.
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";

// No run can still be going after this long: the job limit is six hours, and a run can wait behind
// one other run of its own workflow. Past that, a run that never reported "completed" is a stuck
// record, and counting it would make the wire skip its filers for ever.
export const MAX_AGE_HOURS = 14;
const ASK_TRIES = 3, ASK_PAUSE_MS = 10_000, POLL_MS = 60_000;

// Every status but "completed" means the run exists and has not published yet: queued,
// in_progress, waiting, requested, pending.
export function inFlight(runs, { now = Date.now(), maxAgeHours = MAX_AGE_HOURS, selfId = null } = {}) {
  return (Array.isArray(runs) ? runs : []).filter((r) => {
    if (!r || !r.status || r.status === "completed") return false;
    if (selfId != null && String(r.id) === String(selfId)) return false;
    const born = Date.parse(r.run_started_at || r.created_at || "");
    return Number.isFinite(born) && now - born <= maxAgeHours * 3_600_000;
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gh = (args) => new Promise((resolve, reject) => {
  execFile("gh", args, { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

// The runs of `workflow` in flight now, or null when GitHub could not be asked after three tries.
export async function ask(workflow, io = {}) {
  const run = io.gh || gh, nap = io.sleep || sleep, now = io.now || Date.now;
  const repo = io.repo ?? process.env.GITHUB_REPOSITORY;
  if (!repo || !/^[\w.-]+\.ya?ml$/.test(workflow || "")) return null;
  for (let a = 1; a <= ASK_TRIES; a++) {
    try {
      const runs = JSON.parse(await run(["api", `repos/${repo}/actions/workflows/${workflow}/runs?per_page=30`])).workflow_runs;
      if (Array.isArray(runs)) return inFlight(runs, { now: now(), selfId: io.selfId ?? process.env.GITHUB_RUN_ID ?? null });
    } catch { /* asked again below */ }
    if (a < ASK_TRIES) await nap(ASK_PAUSE_MS);
  }
  return null;
}

const name = (r) => `${r.name || "run"} ${r.id} (${r.event}, ${r.status} since ${r.run_started_at || r.created_at})`;

// Wait until no run of `workflow` is in flight, at most `minutes`. Returns how it ended:
// "clear" (none in flight), "timeout" (still in flight when the time was up), "unknown" (could not ask).
export async function waitUntilClear(workflow, minutes, io = {}) {
  const nap = io.sleep || sleep, log = io.log || console.log;
  for (let waited = 0; ; waited++) {
    const live = await ask(workflow, io);
    if (!live) return { ended: "unknown", waited };
    if (!live.length) return { ended: "clear", waited };
    if (waited >= minutes) return { ended: "timeout", waited, live };
    log(`In flight: ${live.map(name).join("; ")}. Waiting for it to finish (minute ${waited + 1} of ${minutes})…`);
    await nap(POLL_MS);
  }
}

async function main() {
  const [workflow, flag, n] = process.argv.slice(2);
  const note = (kind, title, text) => console.log(process.env.GITHUB_ACTIONS ? `::${kind} title=${title}::${text}` : `${title}: ${text}`);
  if (flag === "--wait") {
    const minutes = Math.max(0, Number(n) || 0);
    const r = await waitUntilClear(workflow, minutes);
    if (r.ended === "clear") console.log(r.waited ? `No ${workflow} run is in flight any more (waited ${r.waited} minute${r.waited === 1 ? "" : "s"}).` : `No ${workflow} run is in flight.`);
    else if (r.ended === "timeout") note("warning", "Stopped waiting for the other workflow", `A ${workflow} run was still in flight after ${minutes} minutes (${r.live.map(name).join("; ")}). If it publishes src/data/fundamentals.json during this run, this run's push will fail.`);
    else note("warning", "Could not ask GitHub about the other workflow", `Could not tell whether a ${workflow} run is in flight; carrying on without waiting.`);
    return;
  }
  const live = await ask(workflow);
  if (!live) { console.error(`runsInFlight: could not ask GitHub about ${workflow}.`); process.exit(2); }
  for (const r of live) console.error(`  in flight: ${name(r)}`);
  console.log(String(live.length));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) main();
