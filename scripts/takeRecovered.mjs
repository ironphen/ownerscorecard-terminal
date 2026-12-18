#!/usr/bin/env node
// takeRecovered.mjs — publish a layer that a failed run computed, without fetching it again.
//
// A red gate or test stops a refresh from committing, and the refresh is hours of fetching. So the
// Fundamentals workflow keeps what such a run computed as an artifact (data-refresh-<run>-<attempt>:
// src/data as it stood when the run failed), "so the fix is download and commit rather than
// recompute overnight and hope". This is the download-and-commit, as a step of the workflow: a
// later run downloads that artifact and this script takes the named layer out of it, in place of
// the fetch that would rebuild it. Everything after that is an ordinary run. The quarantine step,
// the audits and the tests judge the recovered layer exactly as they judge a fresh one, and only
// then is it committed.
//
// It exists for the filing-language layer (language.json): ninety minutes to fetch, written by no
// other workflow, and on 2026-12-18 computed in full by a run that then failed one test over a
// different file. The pool files are deliberately NOT taken this way. They are quick to refetch,
// and the filing wire rewrites fundamentals.json every day, so a copy from a failed run would
// undo whatever was published since.
//
// A recovered layer is refused, and the file on disk left alone, when it:
//   - is not there, does not parse, or carries no companies;
//   - holds fewer than 90% of the companies the published file holds (a fetch that died halfway);
//   - is dated before the published file (never go backwards);
//   - is more than RECOVER_MAX_DAYS (3) old. Past that it is not this week's work and a fresh
//     fetch is the honest thing to run.
//
//   node scripts/takeRecovered.mjs <download dir> <run id> language.json
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const countOf = (j) => (Array.isArray(j?.companies) ? j.companies.length : j?.companies && typeof j.companies === "object" ? Object.keys(j.companies).length : 0);
const dayOf = (j) => (typeof j?.asOf === "string" && ISO_DATE.test(j.asOf) ? j.asOf.slice(0, 10) : null);

// Why a recovered layer must not be taken: a list of reasons, empty when it may be.
// `current` is the published file (null when there is none yet), `recovered` the one from the run.
export function judgeRecovered(current, recovered, { today = new Date().toISOString().slice(0, 10), maxDays = 3, minShare = 0.9 } = {}) {
  const why = [];
  if (!recovered || typeof recovered !== "object") return ["it is not there or does not parse"];
  const n = countOf(recovered), had = countOf(current);
  if (!n) return ["it carries no companies"];
  if (had && n < had * minShare) why.push(`it holds ${n} companies where the published file holds ${had} (under ${Math.round(minShare * 100)}%): the fetch behind it did not finish`);
  const day = dayOf(recovered), pub = dayOf(current);
  if (!day) why.push("it carries no date (asOf)");
  else {
    if (pub && day < pub) why.push(`it is dated ${day}, before the published file (${pub})`);
    const age = Math.floor((Date.parse(today) - Date.parse(day)) / 86400000);
    if (age > maxDays) why.push(`it is ${age} days old (more than ${maxDays}): fetch it again instead`);
  }
  return why;
}

// Where the run's kept data sits under the download directory. actions/download-artifact puts each
// artifact in a directory of its own name when it matches by pattern, and a run that was re-run
// keeps one artifact per attempt: take the newest attempt. A download that extracted straight into
// the directory is accepted too.
export function recoveredDir(dir, runId) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return null; }
  const attempts = names.map((n) => ({ n, m: n.match(/^data-refresh-(\d+)-(\d+)$/) })).filter((x) => x.m && x.m[1] === String(runId)).sort((a, b) => Number(b.m[2]) - Number(a.m[2]));
  if (attempts.length) return { dir: path.join(dir, attempts[0].n), attempt: Number(attempts[0].m[2]) };
  return fs.existsSync(dir) ? { dir, attempt: null } : null;
}

function main() {
  const [dir, runId, ...files] = process.argv.slice(2);
  if (!dir || !/^\d+$/.test(runId || "") || !files.length) {
    console.error("usage: node scripts/takeRecovered.mjs <download dir> <run id> <file.json> [...]");
    process.exit(1);
  }
  const bad = files.filter((f) => !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(f));
  if (bad.length) { console.error(`❌ not a data file name: ${bad.join(", ")} (a bare name such as language.json)`); process.exit(1); }
  const from = recoveredDir(dir, runId);
  if (!from) { console.error(`❌ nothing was downloaded for run ${runId} (${dir} does not exist). The run keeps its data only when it fails, and for 14 days.`); process.exit(1); }
  const dataDir = path.join(process.cwd(), "src", "data");
  const read = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
  const maxDays = Number(process.env.RECOVER_MAX_DAYS || 3);

  // Judge every file before any is copied: a recovery takes all it was asked for or nothing.
  const plan = files.map((f) => {
    const src = path.join(from.dir, f), dst = path.join(dataDir, f);
    const recovered = fs.existsSync(src) ? read(src) : null, current = read(dst);
    return { f, src, dst, recovered, current, why: judgeRecovered(current, recovered, { maxDays }) };
  });
  const refused = plan.filter((p) => p.why.length);
  if (refused.length) {
    for (const p of refused) console.error(`❌ ${p.f} from run ${runId} is not taken: ${p.why.join("; ")}.`);
    console.error("Nothing was copied. Run the fetch instead (leave language_from empty).");
    process.exit(1);
  }
  for (const p of plan) {
    fs.copyFileSync(p.src, p.dst);
    console.log(`✓ ${p.f} taken from run ${runId}${from.attempt ? ` (attempt ${from.attempt})` : ""}: ${countOf(p.recovered)} companies as of ${dayOf(p.recovered)}, in place of ${countOf(p.current)} as of ${dayOf(p.current) ?? "no published file"}. The gates and tests below judge it like any fresh data.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
