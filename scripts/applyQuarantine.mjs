#!/usr/bin/env node
// applyQuarantine.mjs — hold back the companies the gates quarantined, so the rest of the pool
// publishes. Step two of `npm run quarantine`; the whole flow is described in scripts/quarantine.mjs.
//
// Reads QUARANTINE_FILE (JSON lines the per-company gates wrote under collectQuarantine). For each
// company named:
//   - HELD: its last published record (PRIOR_DIR, the workflow's pre-fetch snapshot) replaces the
//     fresh one and is marked `quarantine: { since, gates }`; its entries in the per-company layers
//     (filing language, segments, drivers, dimensional) go back to the published ones too, so the
//     company reads exactly as it did before this run, never as a mix of two vintages. A held
//     filing-language entry carries the same marker: it is the layer a hold can originate in (the
//     debt wall), and it stays held after the weekly refetch has moved the record on.
//   - WITHHELD: a company with no published record is left out of the pool and listed under the
//     pool file's top-level `quarantineWithheld`, so it is not silently never added. Its layer
//     entries stay as fetched: nothing reads them while the company is out of the pool.
// A hold releases itself: the fetchers build every fresh record from scratch, so the marker is gone
// as soon as fresh data for that company passes the gates. A withheld name drops off the list when
// it enters the pool, or after QUARANTINE_WITHHELD_DAYS (21) without failing again.
//
// Too many companies at once is not "one bad filer", it is a systemic break (a broken extractor, a
// degraded source): nothing is held and the script fails, so the run blocks exactly as it did before
// quarantine existed. The line is per pool: 5% of its published companies, at least 3 and at most
// QUARANTINE_MAX (15) — 15 for the US and ADR pools, 11 for Japan, 3 for the 45 European names.
//
//   QUARANTINE_FILE=… PRIOR_DIR=… QUARANTINE_POOLS=US,ADR node scripts/applyQuarantine.mjs
//   node scripts/applyQuarantine.mjs --list      # print the holds currently in src/data
import fs from "node:fs";
import path from "node:path";
import { compactJson } from "../src/lib/dataFile.mjs";
import { POOL_FILES, POOL_LAYERS, MARKED_LAYERS, readHolds, describeHold } from "./quarantine.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const QFILE = process.env.QUARANTINE_FILE || "";
const PRIOR_DIR = process.env.PRIOR_DIR || "";
const MAX = Number(process.env.QUARANTINE_MAX || 15);
const MAX_SHARE = Number(process.env.QUARANTINE_MAX_SHARE || 0.05);
const WITHHELD_DAYS = Number(process.env.QUARANTINE_WITHHELD_DAYS || 21);
const ONLY = (process.env.QUARANTINE_POOLS || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
const POOLS = Object.keys(POOL_FILES).filter((p) => !ONLY.length || ONLY.includes(p));
// QUARANTINE_TODAY pins the date the holds are stamped with: for the tests, which replay a month of runs.
const today = /^\d{4}-\d{2}-\d{2}$/.test(process.env.QUARANTINE_TODAY || "") ? process.env.QUARANTINE_TODAY : new Date().toISOString().slice(0, 10);
const daysSince = (iso) => (iso ? Math.floor((Date.parse(today) - Date.parse(String(iso).slice(0, 10))) / 86400000) : 0);

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
// The data files are written compact (src/lib/dataFile.mjs) and round-trip byte-for-byte, so a
// rewrite here changes only the entries it means to. Atomic, like the fetchers' own writes.
const writeCompact = (p, obj) => { fs.writeFileSync(p + ".tmp", compactJson(obj)); fs.renameSync(p + ".tmp", p); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const why = (h) => (h.gates || []).map((g) => `${g.gate}: ${g.reason}`).join(" | ");
const line = (h) => `${h.pool}/${h.ticker} ${describeHold(h)} since ${h.since} (${daysSince(h.since)}d) — ${why(h)}`;

if (process.argv.includes("--list")) {
  const holds = readHolds(dataDir);
  for (const h of holds) console.log(line(h));
  console.log(`${holds.length} compan${holds.length === 1 ? "y" : "ies"} quarantined.`);
  process.exit(0);
}

// ---- what the gates recorded this run ----
const failures = new Map();
for (const ln of QFILE && fs.existsSync(QFILE) ? fs.readFileSync(QFILE, "utf8").split("\n") : []) {
  if (!ln.trim()) continue;
  let e;
  try { e = JSON.parse(ln); } catch { continue; }
  if (!POOL_FILES[e.pool] || !e.ticker) continue;
  const k = `${e.pool}/${e.ticker}`;
  if (!failures.has(k)) failures.set(k, { pool: e.pool, ticker: String(e.ticker), gates: [] });
  const g = failures.get(k).gates;
  if (g.length < 6 && !g.some((x) => x.gate === e.gate && x.reason === e.reason)) g.push({ gate: e.gate, reason: e.reason });
}
const all = [...failures.values()];

const stray = all.filter((q) => !POOLS.includes(q.pool));
if (stray.length) {
  console.error(`❌ gate failures were recorded for a pool this run does not publish (${stray.map((q) => `${q.pool}/${q.ticker}`).join(", ")}; QUARANTINE_POOLS=${ONLY.join(",")}) — there is nothing here to hold them at.`);
  process.exit(1);
}
if (all.length && !(PRIOR_DIR && fs.existsSync(PRIOR_DIR))) {
  console.error("❌ companies were quarantined but PRIOR_DIR is not a directory — there is no published state to hold them at.");
  process.exit(1);
}
// Systemic or one bad filer? Judged per pool, against the size of the pool as published, before
// anything is touched.
for (const pool of POOLS) {
  const qs = all.filter((q) => q.pool === pool);
  if (!qs.length) continue;
  const size = (readJson(path.join(PRIOR_DIR, POOL_FILES[pool]))?.companies || readJson(path.join(dataDir, POOL_FILES[pool]))?.companies || []).length;
  const cap = Math.min(MAX, Math.max(3, Math.ceil(size * MAX_SHARE)));
  if (qs.length > cap) {
    console.error(`❌ ${qs.length} ${pool} companies failed their gates (more than ${cap}, the line for a pool of ${size}) — that is a systemic break, not one bad filer. Nothing is held back; the run blocks.`);
    for (const q of qs.slice(0, 30)) console.error(`   ${q.pool}/${q.ticker}: ${q.gates.map((g) => g.gate).join(", ")}`);
    process.exit(1);
  }
}

const publishedHolds = PRIOR_DIR && fs.existsSync(PRIOR_DIR) ? readHolds(PRIOR_DIR).filter((h) => POOLS.includes(h.pool)) : [];
const kept = []; // the fresh data that was held back, for the diagnosis artifact
const heldTickers = new Set(); // pool/ticker of the companies held (not withheld) this run

// ---- the pool files: hold or withhold each company, and carry the withheld list forward ----
for (const pool of POOLS) {
  const file = path.join(dataDir, POOL_FILES[pool]);
  const qs = all.filter((q) => q.pool === pool);
  const cur = readJson(file);
  if (!cur?.companies) {
    if (qs.length) { console.error(`❌ ${POOL_FILES[pool]} is missing or unreadable — cannot quarantine ${qs.map((q) => q.ticker).join(", ")}.`); process.exit(1); }
    continue;
  }
  const prior = PRIOR_DIR ? readJson(path.join(PRIOR_DIR, POOL_FILES[pool])) : null;
  const priorBy = new Map((prior?.companies || []).map((c) => [String(c.ticker), c]));
  // The withheld list as last published. Every fetcher rewrites the file's top level, so the list
  // is read from the snapshot (falling back to the file itself when this run never refetched it).
  const publishedWithheld = prior?.quarantineWithheld ?? cur.quarantineWithheld ?? [];
  const wasWithheld = new Map(publishedWithheld.map((w) => [String(w.ticker), w]));
  let changed = false;
  const withheldNow = [];

  for (const q of qs) {
    const idx = cur.companies.findIndex((c) => String(c.ticker) === q.ticker);
    const freshRec = idx >= 0 ? cur.companies[idx] : null;
    const back = priorBy.get(q.ticker);
    kept.push({ pool, ticker: q.ticker, gates: q.gates, record: freshRec, layers: {} });
    if (back) {
      const since = back.quarantine?.since || today;
      const heldRec = { ...back, quarantine: { since, gates: q.gates } };
      if (idx >= 0) cur.companies[idx] = heldRec;
      else {
        // The fetch dropped the company altogether: put it back where the pool's ticker order has it.
        const at = cur.companies.findIndex((c) => String(c.ticker) > q.ticker);
        cur.companies.splice(at < 0 ? cur.companies.length : at, 0, heldRec);
      }
      heldTickers.add(`${pool}/${q.ticker}`);
      // Did this run change the company at all? (The refetch stamp and the marker are not content.)
      const { quarantine: _m1, fetchedAt: _f1, ...published } = back;
      const { quarantine: _m2, fetchedAt: _f2, ...refetched } = freshRec || {};
      q.unchanged = !!freshRec && same(published, refetched);
      console.log(`⚠ ${pool}/${q.ticker} held at its published FY${back.fy ?? "?"} record${since !== today ? ` (held since ${since})` : ""} — ${why(q)}`);
    } else {
      if (idx >= 0) cur.companies.splice(idx, 1);
      withheldNow.push({ ticker: q.ticker, since: wasWithheld.get(q.ticker)?.since || today, lastFailed: today, gates: q.gates });
      console.log(`⚠ ${pool}/${q.ticker} withheld (no published record to fall back to) — ${why(q)}`);
    }
    changed = true;
  }

  // A withheld name stays listed while it is still out of the pool and has failed recently: an
  // absent company cannot show it would pass, so the entry lapses if it stops being re-asserted
  // (it left the universe, or the fetch itself now drops it).
  const present = new Set(cur.companies.map((c) => String(c.ticker)));
  const carried = publishedWithheld.filter((w) => !withheldNow.some((x) => x.ticker === String(w.ticker)) && !present.has(String(w.ticker)) && daysSince(w.lastFailed || w.since) <= WITHHELD_DAYS);
  const withheld = [...withheldNow, ...carried].sort((a, b) => (String(a.ticker) < String(b.ticker) ? -1 : String(a.ticker) > String(b.ticker) ? 1 : 0));
  if (!same(withheld, cur.quarantineWithheld || [])) {
    if (withheld.length) cur.quarantineWithheld = withheld; else delete cur.quarantineWithheld;
    changed = true;
  }
  if (changed) writeCompact(file, cur);
}

// ---- the per-company layers: each HELD company goes back to its published entry ----
// A withheld company is not in the pool, so no page and no gate reads its layer entries: they are
// left as fetched (putting an old entry back would only make the heartbeat read the filing-language
// pass as stale).
const layerTickers = new Map();
for (const q of all) {
  if (!heldTickers.has(`${q.pool}/${q.ticker}`)) continue;
  for (const f of POOL_LAYERS[q.pool] || []) { if (!layerTickers.has(f)) layerTickers.set(f, []); layerTickers.get(f).push(q); }
}
for (const [f, qs] of layerTickers) {
  const file = path.join(dataDir, f);
  const cur = readJson(file), prior = readJson(path.join(PRIOR_DIR, f));
  // A layer that does not exist yet on either side has nothing to restore from; leave it alone.
  if (!cur?.companies || Array.isArray(cur.companies) || !prior?.companies || Array.isArray(prior.companies)) continue;
  let changed = false;
  for (const q of qs) {
    for (const k of new Set([q.ticker, q.ticker.toUpperCase()])) {
      const a = cur.companies[k], b = prior.companies[k];
      if (same(a, b)) continue;
      const slot = kept.find((x) => x.pool === q.pool && x.ticker === q.ticker);
      if (slot && a !== undefined) slot.layers[f] = a;
      if (b === undefined) delete cur.companies[k];
      else if (MARKED_LAYERS.includes(f) && b && typeof b === "object") cur.companies[k] = { ...b, quarantine: { since: b.quarantine?.since || today, gates: q.gates } };
      else cur.companies[k] = b;
      changed = true;
      q.unchanged = false;
      console.log(`  ↩ ${q.pool}/${q.ticker}: ${f} entry ${b === undefined ? "removed (none was published)" : "put back to the published one"}`);
    }
  }
  if (changed) writeCompact(file, cur);
}
// Holding a company only helps when this run changed something about it. Where the fresh record and
// every layer came out exactly as published, the published state itself now fails the gate (a pin
// or an audit that changed, or a shared input): the gate steps that follow will fail on it, and
// they should.
for (const q of all) if (q.unchanged) console.log(`⚠ ${q.pool}/${q.ticker}: nothing about this company changed in this run, so holding it cannot cure the failure — the gate, or an input it shares, needs attention.`);

// ---- report ----
const holds = readHolds(dataDir);
const isHeld = new Set(holds.map((h) => `${h.pool}/${h.ticker}`));
const released = publishedHolds.filter((h) => !isHeld.has(`${h.pool}/${h.ticker}`));
for (const h of released) console.log(`✓ ${h.pool}/${h.ticker} released from quarantine (${h.action === "held" ? "fresh data replaced what was held and passed every gate" : "it entered the pool, or stopped failing"})`);
// A record that has moved on while its filing-language entry waits for the next monthly pass.
const nowBy = new Map(holds.map((h) => [`${h.pool}/${h.ticker}`, h]));
for (const h of publishedHolds) if (h.record && nowBy.get(`${h.pool}/${h.ticker}`)?.record === false) console.log(`✓ ${h.pool}/${h.ticker}: record released (fresh data passed every gate); its filing-language entry stays held until the monthly pass rebuilds it`);
console.log(`\napplyQuarantine: ${all.length} quarantined this run, ${released.length} released, ${holds.length} held or withheld across all pools.`);

if (all.length && QFILE) {
  // The fresh figures that were held back never reach the repo, and they are what tells a stale pin
  // from a bad extraction. Kept beside the queue file for the workflow to upload as an artifact.
  fs.writeFileSync(path.join(path.dirname(QFILE), "quarantined-fresh.json"), JSON.stringify({ asOf: today, companies: kept }, null, 1) + "\n");
}
// One annotation per company on the run's summary page (workflow-command data escapes % CR LF).
const esc = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
if (process.env.GITHUB_ACTIONS) for (const q of all) console.log(`::warning title=Quarantined ${q.pool}/${q.ticker}::${esc(why(q))}`);
if (process.env.GITHUB_STEP_SUMMARY && holds.length) {
  const rows = holds.map((h) => `| ${h.pool}/${h.ticker} | ${describeHold(h)} | ${h.since} | ${why(h).replace(/\|/g, "\\|")} |`).join("\n");
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Quarantined companies\n\nThese are held at their last published state (or withheld) while the rest of the pool publishes. See \`scripts/quarantine.mjs\`.\n\n| Company | State | Since | Gate |\n|---|---|---|---|\n${rows}\n`);
}
