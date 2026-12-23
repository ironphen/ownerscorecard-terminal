#!/usr/bin/env node
// Which legs of the Fundamentals workflow run on which trigger. The workflow's steps each carry an
// `if:` that names crons and inputs, and one wrong clause makes a leg run never or twice without
// any run going red. This test reads .github/workflows/fundamentals.yml, evaluates every step's
// condition the way GitHub does for each trigger, and compares the result with the table below.
//
// It also holds the reason the monthly work is split over two days: in one run it took 5h33m and
// 5h54m (November and December 2026) and was cancelled at GitHub's six hour job limit in September,
// when the segment fetch alone ran for nearly three hours. The 1st now carries the universe,
// fundamentals, filing language and the ADR pool; the 2nd carries segments and drivers.
import fs from "node:fs";

let pass = 0, fail = 0;
const ok = (name, cond, detail = "") => { console.log((cond ? "ok   " : "FAIL ") + name + (cond || !detail ? "" : ` — ${detail}`)); cond ? pass++ : fail++; };

// ---- GitHub's expression language, the part these conditions use ----
// Strings in single quotes, == != && || !, parentheses, context paths, and the status functions.
// A missing value is null. Comparing two strings ignores case; comparing different types turns
// both into numbers (null and '' are 0, any other text is NaN, and NaN equals nothing).
export function evaluate(expr, ctx) {
  const src = String(expr).trim().replace(/^\$\{\{/, "").replace(/\}\}$/, "");
  const tokens = [];
  const word = /\s*(&&|\|\||==|!=|!|\(|\)|'(?:[^']|'')*'|[A-Za-z_][\w.-]*)/y;
  for (let m; (m = word.exec(src)); ) tokens.push(m[1]);
  // Every character must have been read as a token: a stray one means a condition this does not understand.
  if (tokens.reduce((n, t) => n + t.length, 0) !== src.replace(/'(?:[^']|'')*'|\s+/g, (x) => (x[0] === "'" ? x : "")).length) throw new Error(`cannot read the condition: ${src}`);
  let i = 0;
  const num = (v) => (v === null ? 0 : typeof v === "boolean" ? Number(v) : typeof v === "string" ? (v === "" ? 0 : Number(v)) : v);
  const eq = (a, b) => (typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : typeof a === typeof b && a !== null && b !== null ? a === b : num(a) === num(b));
  const truthy = (v) => !(v === null || v === false || v === "" || v === 0 || Number.isNaN(v));
  const path = (name) => name.split(".").reduce((o, k) => (o && typeof o === "object" && k in o ? o[k] : null), ctx.root);
  const primary = () => {
    const t = tokens[i++];
    if (t === "(") { const v = or(); if (tokens[i++] !== ")") throw new Error("missing )"); return v; }
    if (t === "!") return !truthy(primary());
    if (t?.startsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
    if (tokens[i] === "(") { i += 2; if (!(t in ctx.status)) throw new Error(`unknown function ${t}()`); return ctx.status[t]; }
    if (t === "true" || t === "false") return t === "true";
    if (t === "null") return null;
    if (!/^[A-Za-z_]/.test(t || "")) throw new Error(`unexpected ${t}`);
    return path(t);
  };
  const cmp = () => { const a = primary(); const op = tokens[i]; if (op !== "==" && op !== "!=") return a; i++; const b = primary(); return op === "==" ? eq(a, b) : !eq(a, b); };
  const and = () => { let v = cmp(); while (tokens[i] === "&&") { i++; const r = cmp(); v = truthy(v) ? r : v; } return v; };
  function or() { let v = and(); while (tokens[i] === "||") { i++; const r = and(); v = truthy(v) ? v : r; } return v; }
  const out = or();
  if (i !== tokens.length) throw new Error(`unread tokens in: ${src}`);
  return truthy(out);
}

// ---- the workflow file: its crons, its inputs with their defaults, its steps ----
const text = fs.readFileSync(".github/workflows/fundamentals.yml", "utf8");
const lines = text.split("\n").filter((l) => !/^\s*#/.test(l));
const crons = lines.map((l) => l.match(/^\s*- cron: "([^"]+)"/)?.[1]).filter(Boolean);
const defaults = {};
{
  const from = lines.findIndex((l) => /^    inputs:\s*$/.test(l));
  let name = null;
  for (let k = from + 1; k < lines.length && /^      /.test(lines[k]); k++) {
    const n = lines[k].match(/^      ([\w-]+):\s*$/);
    if (n) { name = n[1]; defaults[name] = ""; continue; }
    const d = lines[k].match(/^        default:\s*(.*?)\s*$/);
    if (d && name) defaults[name] = d[1].replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
}
const steps = lines.join("\n").split(/\n      - /).slice(1).map((chunk) => {
  const first = chunk.split("\n")[0];
  const label = chunk.match(/^name: (.*)$/m)?.[1] ?? first.replace(/^(uses|run): /, "");
  return { label: label.trim(), if: chunk.match(/^        if: (.*)$/m)?.[1] ?? null, body: chunk };
});
const step = (needle) => steps.find((s) => s.label.includes(needle));

// What each trigger looks like to an `if:`. On a cron there are no inputs at all.
const cron = (schedule) => ({ root: { github: { event_name: "schedule", event: { schedule } } }, status: { failure: false, cancelled: false, success: true, always: true } });
const dispatch = (inputs = {}) => ({ root: { github: { event_name: "workflow_dispatch", event: { inputs: { ...defaults, ...inputs } } } }, status: { failure: false, cancelled: false, success: true, always: true } });
const runs = (ctx) => steps.filter((s) => s.if === null || evaluate(s.if, ctx)).map((s) => s.label);

// The legs that fetch, by a short name, and the steps that judge and publish.
const LEG = {
  universe: "Rebuild universe", fundamentals: "Run fetch:fundamentals", rhythms: "Refresh filing rhythms", dimensional: "Refresh dimensional targets",
  filings: "Run fetch:filings", segments: "fetch:segments", adr: "npm run fetch:fundamentals:adr", adrSegments: "npm run fetch:segments:adr",
  adrRatios: "npm run fetch:adr:ratios", drivers: "npm run fetch:drivers",
};
const TAIL = ["Quarantine the companies that would fail a gate", "Audit data quality", "Audit believability", "Audit coverage", "Audit integrity", "Audit continuity", "Test against the fresh data", "Commit if changed"];
const legOf = (label) => Object.entries(LEG).find(([k, needle]) => (k === "segments" ? /^(npm run fetch:segments|timeout \S+ npm run fetch:segments)$/.test(label) || label === "Fetch segments" : label.includes(needle)))?.[0];
const legsOn = (ctx) => runs(ctx).map(legOf).filter(Boolean).sort().join(" ");
const tailOn = (ctx) => TAIL.every((t) => runs(ctx).includes(t));
const want = (...legs) => legs.sort().join(" ");

ok("the file was read: two or three crons, eleven inputs, every leg and gate found",
  crons.length >= 2 && Object.keys(defaults).length === 11 && Object.keys(LEG).every((k) => steps.some((s) => legOf(s.label) === k)) && TAIL.every((t) => step(t)), `${crons.join(" | ")}; ${Object.keys(defaults).length} inputs; legs ${steps.map((s) => legOf(s.label)).filter(Boolean).join(",")}`);

// ---- the evaluator itself ----
{
  const c = dispatch({ debug: "", fetch_adr: "true" });
  ok("evaluator: a missing input is not 'true', and compares equal to the empty string",
    evaluate("${{ github.event.inputs.nope != 'true' }}", cron("x")) && evaluate("${{ github.event.inputs.debug == '' }}", cron("x")) && !evaluate("${{ github.event.inputs.debug == 'x' }}", cron("x")));
  ok("evaluator: and, or, not and parentheses", evaluate("${{ (github.event.inputs.fetch_adr == 'true' || github.event.schedule == 'a') && !(github.event.inputs.debug != '') }}", c) && !evaluate("${{ github.event.inputs.fetch_adr == 'true' && github.event.inputs.debug != '' }}", c));
  ok("evaluator: text compares without regard to case, and a cron compares as text", evaluate("${{ github.event.inputs.fetch_adr == 'TRUE' }}", c) && evaluate("${{ github.event.schedule == '0 8 1 * *' }}", cron("0 8 1 * *")) && !evaluate("${{ github.event.schedule == '0 8 1 * *' }}", cron("0 8 2 * *")));
  ok("evaluator: the status functions", evaluate("${{ failure() || cancelled() }}", { ...c, status: { failure: true, cancelled: false } }) && !evaluate("${{ failure() || cancelled() }}", c));
  let threw = false;
  try { evaluate("${{ github.event.inputs.x === 'true' }}", c); } catch { threw = true; }
  ok("evaluator: a condition it cannot read is an error, never a guess", threw);
}

// ---- the table ----
const WEEKLY = "0 7 * * 1", FIRST = "0 8 1 * *", SECOND = "0 8 2 * *";
ok("the workflow has exactly these three crons", crons.join(" | ") === [WEEKLY, FIRST, SECOND].join(" | "), crons.join(" | "));

const table = [
  ["Monday (weekly): fundamentals, filing rhythms, dimensional targets, the ADR pool and the breakdowns that are behind", cron(WEEKLY), want("fundamentals", "rhythms", "dimensional", "adr", "segments")],
  ["the 1st: universe, fundamentals, rhythms, dimensional, filing language, the ADR pool and its ratios, and the breakdowns that are behind", cron(FIRST), want("universe", "fundamentals", "rhythms", "dimensional", "filings", "adr", "adrRatios", "segments")],
  ["the 2nd: segments, ADR segments and drivers, and nothing that the 1st already fetched", cron(SECOND), want("segments", "adrSegments", "drivers")],
  ["by hand, nothing ticked: fundamentals, rhythms, dimensional, filing language, segments, drivers", dispatch(), want("fundamentals", "rhythms", "dimensional", "filings", "segments", "drivers")],
  ["by hand, fundamentals only", dispatch({ fundamentals_only: "true" }), want("fundamentals", "rhythms", "dimensional")],
  ["by hand, fundamentals only with the ADR pool", dispatch({ fundamentals_only: "true", fetch_adr: "true" }), want("fundamentals", "rhythms", "dimensional", "adr", "adrSegments", "adrRatios")],
  ["by hand, filing language only", dispatch({ filings_only: "true" }), want("filings")],
  ["by hand, filing language with the ADR pool (the catch-up run of 2026-12-18)", dispatch({ filings_only: "true", fetch_adr: "true" }), want("filings", "adr", "adrSegments", "adrRatios")],
  ["by hand, filing language taken from a failed run, with the ADR pool (the recovery of 2026-12-18): no filing fetch", dispatch({ filings_only: "true", fetch_adr: "true", language_from: "50288732536" }), want("adr", "adrSegments", "adrRatios")],
  ["by hand, filing language taken from a failed run and nothing else ticked: every other leg as usual", dispatch({ language_from: "50288732536" }), want("fundamentals", "rhythms", "dimensional", "segments", "drivers")],
  ["by hand, segments only", dispatch({ segments_only: "true" }), want("segments")],
  ["by hand, drivers only", dispatch({ drivers_only: "true" }), want("drivers")],
  ["by hand, ADR segments only alongside segments only", dispatch({ segments_only: "true", fetch_adr_segments: "true" }), want("segments", "adrSegments")],
  ["by hand, rebuild the universe and refetch", dispatch({ rebuild_universe: "write" }), want("universe", "fundamentals", "rhythms", "dimensional", "filings", "segments", "drivers")],
  ["by hand, universe dry run: the fundamentals fetch is skipped", dispatch({ rebuild_universe: "dryrun" }), want("universe", "rhythms", "dimensional", "filings", "segments", "drivers")],
];
for (const [name, ctx, legs] of table) ok(name, legsOn(ctx) === legs, `runs: ${legsOn(ctx)}`);

ok("every trigger in the table judges and publishes what it fetched (quarantine, five audits, tests, commit)", table.every(([, ctx]) => tailOn(ctx)));
{
  const dry = dispatch({ debug: "AAPL" });
  ok("a debug dispatch fetches as usual and publishes nothing", legsOn(dry) === want("fundamentals", "rhythms", "dimensional", "filings", "segments", "drivers") && TAIL.every((t) => !runs(dry).includes(t)));
}
// ---- filing language from a failed run, in place of the fetch ----
{
  const RECOVER = ["Fetch the data a failed run kept", "Take its filing language"];
  const recovering = (ctx) => RECOVER.filter((l) => runs(ctx).includes(l)).length;
  const from = { language_from: "50288732536" };
  ok("the two recovery steps exist, the download before the take", RECOVER.every((l) => step(l)) && steps.findIndex((s) => s.label === RECOVER[0]) < steps.findIndex((s) => s.label === RECOVER[1]));
  ok("they run only when a run id is given: on no cron, and on no dispatch without one",
    [WEEKLY, FIRST, SECOND].every((c) => recovering(cron(c)) === 0) && table.filter(([, ctx]) => !ctx.root.github.event.inputs?.language_from).every(([, ctx]) => recovering(ctx) === 0) && recovering(dispatch(from)) === 2);
  ok("with a run id the filing fetch never runs, whatever else is ticked",
    [{}, { filings_only: "true" }, { filings_only: "true", fetch_adr: "true" }, { fetch_adr: "true" }, { rebuild_universe: "write" }, { debug: "AAPL" }].every((o) => !legsOn(dispatch({ ...o, ...from })).split(" ").includes("filings") && recovering(dispatch({ ...o, ...from })) === 2));
  ok("the recovered layer sits where the fetch would have put it: after the pools' own fetch and before every gate",
    steps.findIndex((s) => s.label === RECOVER[1]) > steps.findIndex((s) => s.label === "Run fetch:filings") && steps.findIndex((s) => s.label === RECOVER[1]) < steps.findIndex((s) => s.label === TAIL[0]));
  ok("a recovery is judged and published like any run (quarantine, five audits, tests, commit)", tailOn(dispatch({ filings_only: "true", fetch_adr: "true", ...from })));
  const take = step(RECOVER[1]), get = step(RECOVER[0]);
  ok("the run id reaches the shell through the environment, never spliced into the script", /^        run: node scripts\/takeRecovered\.mjs "\$RUNNER_TEMP\/recovered" "\$FROM_RUN" language\.json$/m.test(take.body) && /^          FROM_RUN: \$\{\{ github\.event\.inputs\.language_from \}\}$/m.test(take.body) && !/run:.*\$\{\{/.test(take.body));
  ok("only the filing language is taken, from that run's own kept data", /language\.json$/m.test(take.body) && !/fundamentals/.test(take.body) && /run-id: \$\{\{ github\.event\.inputs\.language_from \}\}/.test(get.body) && /pattern: data-refresh-\$\{\{ github\.event\.inputs\.language_from \}\}-\*/.test(get.body) && /path: \$\{\{ runner\.temp \}\}\/recovered/.test(get.body));
  ok("neither step may fail quietly: a recovery that cannot be honoured stops the run", !/continue-on-error/.test(take.body) && !/continue-on-error/.test(get.body));
}
// The segment leg also runs on the 1st and on Mondays, but only over the breakdowns that are behind.
const behindOnly = (ctx) => { const seg = steps.find((s) => legOf(s.label) === "segments"); return evaluate(seg.body.match(/SEG_BEHIND: (\$\{\{.*\}\})/)[1], ctx) === true; };
ok("each leg runs on at least one cron, and no leg runs in full on both the 1st and the 2nd",
  Object.keys(LEG).every((k) => [WEEKLY, FIRST, SECOND].some((c) => legsOn(cron(c)).split(" ").includes(k))) && !legsOn(cron(FIRST)).split(" ").some((k) => k !== "segments" && legsOn(cron(SECOND)).split(" ").includes(k)));
ok("the whole segment pool is read on the 2nd and by hand; Mondays and the 1st read only what is behind",
  behindOnly(cron(WEEKLY)) && behindOnly(cron(FIRST)) && !behindOnly(cron(SECOND)) && !behindOnly(dispatch({ segments_only: "true" })));
ok("both workflows that write segments.json settle a clash on it before giving up a push",
  [text, fs.readFileSync(new URL("../.github/workflows/fundamentals-jp.yml", import.meta.url), "utf8")].every((t) => /git pull --rebase origin "\$GITHUB_REF_NAME" \|\| node scripts\/settleSegments\.mjs \|\| \{ git rebase --abort; true; \}/.test(t)));

// ---- the segment fetch cannot take the whole job with it ----
{
  const seg = steps.find((s) => legOf(s.label) === "segments");
  const m = seg?.body.match(/timeout (\d+)m npm run fetch:segments/);
  const jobLimit = Number(text.match(/^    timeout-minutes: (\d+)/m)?.[1]);
  ok("the segment fetch is stopped well before the job's limit, so the legs and gates after it still run", !!m && Number(m[1]) <= jobLimit - 80 && /continue-on-error: true/.test(seg.body), `timeout ${m?.[1]} of ${jobLimit}`);
}


// ---- when the segment fetch is stopped, the run still publishes and then says so ----
{
  const seg = steps.find((s) => legOf(s.label) === "segments");
  const last = steps[steps.length - 1];
  ok("the last step of the job turns the run red when the segment fetch was cut, and only then",
    last.label === "Say so when the segment fetch ran out of time" && last.if === "${{ steps.segments.outputs.cut == '1' }}" && /^\s+exit 1$/m.test(last.body) && /^        id: segments$/m.test(seg.body)
    && evaluate(last.if, { root: { steps: { segments: { outputs: { cut: "1" } } } }, status: {} }) && !evaluate(last.if, { root: { steps: { segments: { outputs: {} } } }, status: {} }) && !evaluate(last.if, cron(SECOND)));
  ok("that step comes after the commit and after the artifact step, so a cut fetch never blocks publishing",
    steps.findIndex((s) => s.label === "Commit if changed") < steps.length - 1 && steps[steps.length - 2].label === "Preserve the computed data when the run fails");

  // The fetch step's own lines, run as the runner runs them, with a stand-in npm and a one second limit.
  const { spawnSync } = await import("node:child_process");
  const os = await import("node:os"), path = await import("node:path");
  if (spawnSync("bash", ["-c", "timeout --version"], { encoding: "utf8" }).status !== 0) console.log("skip the fetch-step checks: no bash with timeout on this machine (the runners have both)");
  else {
    const body = seg.body.split("\n");
    const at = body.findIndex((l) => /^        run: \|\s*$/.test(l));
    const script = body.slice(at + 1).filter((l, k, all) => all.slice(0, k + 1).every((x) => /^          /.test(x) || !x.trim())).map((l) => l.replace(/^          /, "")).join("\n").replace("timeout 270m", "timeout 1s");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "segstep-"));
    const go = (npm) => {
      fs.writeFileSync(path.join(dir, "npm"), `#!/bin/sh\n${npm}\n`, { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "out.txt"), "");
      const r = spawnSync("bash", ["-e", "-c", script], { encoding: "utf8", env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, GITHUB_OUTPUT: path.join(dir, "out.txt") } });
      return { ...r, output: fs.readFileSync(path.join(dir, "out.txt"), "utf8") };
    };
    let r = go("exit 0");
    ok("fetch step: a fetch that finishes is a success and marks nothing", /timeout 1s npm run fetch:segments/.test(script) && r.status === 0 && r.output === "" && !/::warning/.test(r.stdout), `${r.status} [${r.output}] ${r.stdout} ${r.stderr}`);
    r = go("sleep 5");
    ok("fetch step: a fetch stopped by the limit fails the step, marks the run and says why", r.status === 124 && r.output === "cut=1\n" && /^::warning title=Segment fetch stopped::/m.test(r.stdout), `${r.status} [${r.output}] ${r.stdout} ${r.stderr}`);
    r = go("exit 3");
    ok("fetch step: a fetch that fails on its own fails the step as before and is not marked as cut", r.status === 3 && r.output === "" && !/::warning/.test(r.stdout), `${r.status} [${r.output}] ${r.stdout}`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
