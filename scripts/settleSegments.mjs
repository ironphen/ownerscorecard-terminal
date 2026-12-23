#!/usr/bin/env node
// Two workflows write src/data/segments.json: Fundamentals (US and ADR companies) and the Japanese
// refresh. The file is one line, so git can never merge two versions of it, and the later push used
// to fail with its whole refresh unpublished. The companies in it never overlap, though. Run when a
// `git pull --rebase` has stopped: if that file is the only conflict, take each company this run
// changed from this run and every other from the branch, and let the rebase go on. Anything else is
// left alone and the exit code says so.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { compactJson } from "../src/lib/dataFile.mjs";

const FILE = "src/data/segments.json";

// base: the file both started from; branch: what is published now; mine: this run's version.
export function mergeByCompany(base, branch, mine) {
  const b = base.companies || {}, out = { ...(branch.companies || {}) }, m = mine.companies || {};
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  for (const t of Object.keys(m)) if (!same(m[t], b[t])) out[t] = m[t];
  for (const t of Object.keys(b)) if (!(t in m) && same(out[t], b[t])) delete out[t];
  return { ...branch, asOf: [branch.asOf, mine.asOf].filter(Boolean).sort().pop(), companies: out };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 30 });
  const conflicts = git("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
  if (conflicts.length !== 1 || conflicts[0] !== FILE) {
    console.error(`not a segments-only conflict: ${conflicts.join(", ") || "none"}`);
    process.exit(1);
  }
  // In a rebase, stage 2 is the branch and stage 3 is the commit being replayed.
  const [base, branch, mine] = [1, 2, 3].map((n) => JSON.parse(git("show", `:${n}:${FILE}`)));
  const merged = mergeByCompany(base, branch, mine);
  fs.writeFileSync(FILE, compactJson(merged));
  git("add", FILE);
  git("-c", "core.editor=true", "rebase", "--continue");
  console.log(`segments.json settled by company: ${Object.keys(merged.companies).length} companies`);
}
