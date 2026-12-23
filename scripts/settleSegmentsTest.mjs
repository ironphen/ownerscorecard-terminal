#!/usr/bin/env node
// settleSegments.mjs: the merge by company, then a real rebase between two clones.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { mergeByCompany } from "./settleSegments.mjs";

let pass = 0, fail = 0;
const check = (name, cond) => { if (!cond) console.error(`FAIL ${name}`); cond ? pass++ : fail++; };

const base = { asOf: "2026-01-01", companies: { AAPL: { fy: 2025 }, GONE: { fy: 2020 }, 7203: { fy: 2025 } } };
const branch = { asOf: "2026-02-02", companies: { AAPL: { fy: 2025 }, GONE: { fy: 2020 }, 7203: { fy: 2026 }, 6758: { fy: 2026 } } };
const mine = { asOf: "2026-02-01", companies: { AAPL: { fy: 2026 }, NEW: { fy: 2026 }, 7203: { fy: 2025 } } };
const m = mergeByCompany(base, branch, mine);
check("each side keeps the companies it changed", m.companies.AAPL.fy === 2026 && m.companies[7203].fy === 2026 && m.companies[6758] && m.companies.NEW);
check("a company this run dropped is dropped", !("GONE" in m.companies));
check("the later date stands", m.asOf === "2026-02-02");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "settle-"));
try {
  const script = path.join(process.cwd(), "scripts", "settleSegments.mjs");
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const put = (repo, x, other) => { fs.mkdirSync(path.join(repo, "src/data"), { recursive: true }); fs.writeFileSync(path.join(repo, "src/data/segments.json"), JSON.stringify(x) + "\n"); if (other) fs.writeFileSync(path.join(repo, "src/data/other.json"), other); git(repo, "add", "."); git(repo, "commit", "-qm", "x"); };
  const [hub, one, two] = ["hub.git", "one", "two"].map((x) => path.join(dir, x));
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", hub]);
  execFileSync("git", ["clone", "-q", hub, one], { stdio: "pipe" });
  git(one, "checkout", "-q", "-B", "main");
  put(one, base, "1\n"); git(one, "push", "-q", "origin", "main");
  execFileSync("git", ["clone", "-q", hub, two], { stdio: "pipe" });
  put(one, branch); git(one, "push", "-q", "origin", "main");
  put(two, mine);
  const pull = () => spawnSync("git", ["-c", "commit.gpgsign=false", "pull", "-q", "--rebase", "origin", "main"], { cwd: two, env }).status;
  const settle = () => spawnSync("node", [script], { cwd: two, env, encoding: "utf8" }).status;
  check("git itself cannot merge the two files", pull() !== 0);
  check("the conflict is settled and the rebase finishes", settle() === 0 && !fs.existsSync(path.join(two, ".git/rebase-merge")));
  const got = JSON.parse(fs.readFileSync(path.join(two, "src/data/segments.json"), "utf8")).companies;
  check("the published file holds both runs", got.AAPL.fy === 2026 && got[7203].fy === 2026);
  git(two, "push", "-q", "origin", "HEAD:main");
  put(one, { ...branch, companies: {} }, "2\n"); put(two, { ...mine, companies: { A: {} } }, "3\n");
  git(one, "pull", "-q", "--rebase", "-X", "theirs", "origin", "main"); git(one, "push", "-q", "origin", "HEAD:main");
  check("a conflict in another file as well is left alone", pull() !== 0 && settle() === 1);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

console.log(`${fail ? "❌" : "✅"} settleSegmentsTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
