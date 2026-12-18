#!/usr/bin/env node
// applyQuarantine.mjs — hold back the companies the gates quarantined, so the rest of the pool
// publishes. See scripts/quarantine.mjs for the whole flow.
//
// Reads QUARANTINE_FILE (JSON lines written by the gates in quarantine mode). For each company:
//   - its last published record (PRIOR_DIR, the workflow's pre-fetch snapshot) is put back in place
//     of the fresh one: "held";
//   - if it has no published record, it is dropped from the pool: "withheld".
// Then src/data/quarantine.json is rewritten: the companies held this run, plus earlier holds whose
// record has not been replaced by fresh data that passed (a wire run that never refetched a held
// company must not release it). `since` survives across runs so the heartbeat can age a hold.
//
// More than QUARANTINE_MAX companies (default 15) is not "one bad ticker", it is a systemic break:
// the script fails and the run blocks exactly as it did before quarantine existed.
//
//   QUARANTINE_FILE=… PRIOR_DIR=… node scripts/applyQuarantine.mjs
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { compactJson } from "../src/lib/dataFile.mjs";
import { POOL_FILES } from "./quarantine.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const QFILE = process.env.QUARANTINE_FILE || "";
const PRIOR_DIR = process.env.PRIOR_DIR || "";
const MAX = Number(process.env.QUARANTINE_MAX || 15);
const OUT = path.join(dataDir, "quarantine.json");
const today = new Date().toISOString().slice(0, 10);

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
export const recordHash = (rec) => createHash("sha1").update(JSON.stringify(rec)).digest("hex").slice(0, 16);
const key = (pool, ticker) => `${pool}/${ticker}`;

// ---- what the gates recorded this run ----
const lines = QFILE && fs.existsSync(QFILE) ? fs.readFileSync(QFILE, "utf8").split("\n").filter(Boolean) : [];
const fresh = new Map();
for (const ln of lines) {
  let e; try { e = JSON.parse(ln); } catch { continue; }
  if (!POOL_FILES[e.pool] || !e.ticker) continue;
  const k = key(e.pool, e.ticker);
  if (!fresh.has(k)) fresh.set(k, { pool: e.pool, ticker: e.ticker, gates: [] });
  const g = fresh.get(k).gates;
  if (!g.some((x) => x.gate === e.gate && x.reason === e.reason)) g.push({ gate: e.gate, reason: e.reason });
}

if (fresh.size > MAX) {
  console.error(`❌ ${fresh.size} companies failed their gates (> QUARANTINE_MAX ${MAX}) — that is a systemic break, not one bad filer. Nothing is held back; the run blocks.`);
  for (const q of [...fresh.values()].slice(0, 30)) console.error(`   ${q.pool}/${q.ticker}: ${q.gates.map((g) => g.gate).join(", ")}`);
  process.exit(1);
}
if (fresh.size && !PRIOR_DIR) {
  console.error("❌ companies were quarantined but PRIOR_DIR is not set — there is no published record to hold them at.");
  process.exit(1);
}

// ---- hold each company at its last published record ----
const prevList = readJson(OUT)?.companies || [];
const prev = new Map(prevList.map((q) => [key(q.pool, q.ticker), q]));
const held = [];
const byPool = {};
for (const q of fresh.values()) (byPool[q.pool] ||= []).push(q);
for (const [pool, qs] of Object.entries(byPool)) {
  const file = path.join(dataDir, POOL_FILES[pool]);
  const cur = readJson(file);
  if (!cur?.companies) { console.error(`❌ ${POOL_FILES[pool]} is missing or unreadable — cannot quarantine ${qs.map((q) => q.ticker).join(", ")}.`); process.exit(1); }
  const prior = readJson(path.join(PRIOR_DIR, POOL_FILES[pool]))?.companies || [];
  const priorBy = new Map(prior.map((c) => [String(c.ticker), c]));
  for (const q of qs) {
    const idx = cur.companies.findIndex((c) => String(c.ticker) === q.ticker);
    const back = priorBy.get(q.ticker);
    let action, heldHash = null, heldFy = null;
    if (back) {
      if (idx >= 0) cur.companies[idx] = back; else cur.companies.push(back);
      action = "held"; heldHash = recordHash(back); heldFy = back.fy ?? null;
    } else {
      if (idx >= 0) cur.companies.splice(idx, 1);
      action = "withheld";
    }
    const since = prev.get(key(pool, q.ticker))?.since || today;
    held.push({ pool, ticker: q.ticker, action, since, heldFy, heldHash, gates: q.gates });
    console.log(`⚠ ${pool}/${q.ticker} ${action === "held" ? `held at its published record (FY${heldFy ?? "?"})` : "withheld (no published record to fall back to)"} — ${q.gates.map((g) => `${g.gate}: ${g.reason}`).join(" | ")}`);
  }
  fs.writeFileSync(file + ".tmp", compactJson(cur));
  fs.renameSync(file + ".tmp", file);
}

// ---- carry forward earlier holds that fresh, passing data has not replaced ----
const poolCache = {};
const poolBy = (pool) => (poolCache[pool] ||= new Map((readJson(path.join(dataDir, POOL_FILES[pool]))?.companies || []).map((c) => [String(c.ticker), c])));
const released = [];
for (const q of prevList) {
  if (fresh.has(key(q.pool, q.ticker)) || !POOL_FILES[q.pool]) continue;
  const rec = poolBy(q.pool).get(q.ticker);
  const stillHeld = q.action === "withheld" ? !rec : (rec && recordHash(rec) === q.heldHash);
  if (stillHeld) held.push(q); else released.push(q);
}
for (const q of released) console.log(`✓ ${q.pool}/${q.ticker} released from quarantine (fresh data passed every gate)`);

held.sort((a, b) => a.pool.localeCompare(b.pool) || a.ticker.localeCompare(b.ticker));
// Written only when the set of holds actually changes: every data workflow commits this file, and a
// daily-churning stamp would make their rebase-and-retry pushes collide on it.
if (JSON.stringify(held) !== JSON.stringify(prevList)) {
  fs.writeFileSync(OUT, JSON.stringify({
    updated: today,
    note: "Companies whose fresh refresh failed a correctness gate and are held at their last published record (or withheld) while the rest of the pool publishes. See scripts/quarantine.mjs.",
    companies: held,
  }, null, 1) + "\n");
}
console.log(`\napplyQuarantine: ${fresh.size} quarantined this run, ${held.length} held in total, ${released.length} released.`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `held=${fresh.size}\n`);
