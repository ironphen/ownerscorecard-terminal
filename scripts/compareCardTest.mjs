#!/usr/bin/env node
// compareCardTest.mjs — guards the head-to-head compare cards on two fronts.
//
// 1. valuationModel() must reproduce the company-page valuation. The expected values below were read
//    straight off the rendered data-* attributes of Valuation.astro (the figures that feed "What the
//    price implies"). If this drifts, a compare column would disagree with the company page — the one
//    thing the shared-module refactor exists to prevent.
// 2. buildCompareCard() must run for every company in all three pools without throwing, and produce a
//    well-formed card (a sparse record is fine; a crash or a wrong shape is not).

import fs from "node:fs";
import path from "node:path";
import { valuationModel } from "../src/lib/valuationInputs.mjs";
import { buildCompareCard } from "../src/lib/compareCard.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const load = (f) => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")).companies || [];
const us = load("fundamentals.json"), adr = load("fundamentals.adr.json"), jp = load("fundamentals.jp.json");
const language = JSON.parse(fs.readFileSync(path.join(dataDir, "language.json"), "utf8")).companies || {};
const all = [...us, ...adr, ...jp];
const byTicker = (t) => all.find((c) => String(c.ticker).toUpperCase() === t);

// THE GOLDEN SECTION RUNS ON FROZEN INPUTS, NOT THE LIVE POOL. It exists to prove one thing: that
// valuationModel() still reproduces the company page's construction. Pinning expected OUTPUTS while
// reading LIVE inputs made it a calendar bomb instead — every time a pinned filer reported, the
// arithmetic changed, the equality broke, and because the wire cron runs the suite BEFORE its
// commit step, a routine quarterly filing took the daily filing wire off the air. It happened twice
// in four days (AAPL 2026-07-31, PGR 2026-08-04, the second costing three days of wire staleness).
// Frozen inputs make the test say what it always meant: the MATH has not moved. Real breakage still
// surfaces below, where buildCompareCard runs across the live universe.
const frozen = JSON.parse(fs.readFileSync(path.join(process.cwd(), "scripts", "fixtures", "valuationGolden.json"), "utf8")).companies;
const goldenInput = (t) => frozen[t] || null;

let failures = 0;
const fail = (msg) => { console.error(`  ✗ ${msg}`); failures++; };
const ok = (msg) => console.log(`  ✓ ${msg}`);

// Read off the post-Phase-0 build — the figures the company page actually renders.
// Share counts (and everything divided by them) re-pinned 2026-07-09, when sharesForValue — the
// dated filing-cover count — replaced the weighted-average diluted count as the price-to-value
// share basis on both the company page and the compare card (they moved together, by design).
// netDebt re-pinned 2026-07-17: the headline figure now nets against cash + short-term only
// GOLDEN pins are construction-regression guards, not data freezes: they move whenever the
// pinned filer's record legitimately refreshes (AAPL re-pinned 2026-07-31 when its June-2026
// quarter arrived in the pool sweep — the stale pin blocked three deploys in CI while the local
// grep filter missed "1 failure(s)"; read npm's OWN exit code, not the filter's).
// (netDebtOf), the one shared definition — no longer liquidAssets (which folded in long-term
// marketable and sign-flipped a cash-rich name against the grouping table). AAPL: net cash → net
// debt, matching every surface.
const GOLDEN = {
  // Re-pinned 2026-12-18, a CONSTRUCTION change by owner ruling, not a data refresh: every
  // owner-earnings base is now after stock comp (oe and oeMaint each fall by exactly the `sbc`
  // beside them; oeNormalized and gDeliv follow the after-stock-comp margin and series), and
  // gDelivGross, the delivered rate with stock comp added back, reproduces the old gDeliv to the
  // last digit on all four US pins. The two Japanese pins carry no stock comp line and do not move.
  AAPL: { mode: "owner-earnings", oe: 122977000000, oeNormalized: 95741187107.45819, oeMaint: 120303000000, sbc: 13706000000, gDeliv: -0.005959914981408021, gDelivGross: 0.00386460187350135, netDebt: 19948000000, shares: 14594180000, eps3: 6.914651365590028, bvps: 7.367320397583146, rev: 466823000000, gRev: 0.06645550690783386, ni: 128930000000 },
  // Re-pinned 2026-07-29: Coca-Cola's Q2-2026 10-Q (quarter ended 2026-07-03) merged same-day via
  // the fresh-filing pipeline (310 facts, 295 comparatives agreed), advancing the TTM one quarter.
  KO: { mode: "owner-earnings", oe: 14031000000, oeNormalized: 9529758697.212517, oeMaint: 15026000000, sbc: 266000000, gDeliv: -0.12984268003767463, gDelivGross: -0.12679835295624164, netDebt: 29966000000, shares: 4302549243, eps3: 2.669115296863553, bvps: 8.401995644515624, rev: 50129000000, gRev: 0.07457823127133056, ni: 14316000000 },
  BX: { mode: "owner-earnings", oe: 2890030000, oeNormalized: 2726044697.927605, oeMaint: 2894161000, sbc: 1535125000, gDeliv: -0.11442230928160024, gDelivGross: -0.05961989346439878, netDebt: 10960020000, shares: 742879807, eps3: 3.2246589252088795, bvps: 11.268000450576253, rev: 14778402000, gRev: 0.07857203004397029, ni: 3054091000 },
  SD: { mode: "owner-earnings", oe: 23708000, oeNormalized: 57072666.666666664, oeMaint: 38161000, sbc: 2796000, gDeliv: -0.21074044224349509, gDelivGross: -0.20170296212102345, netDebt: -102749000, shares: 36918259, eps3: 1.7520327813941605, bvps: 14.246879843385898, rev: 163530000, gRev: 0.0029921570764133154, ni: 75824000 },
  7203: { mode: "owner-earnings", oe: 3324728000000, oeNormalized: 2652442044348.3223, oeMaint: 3324728000000, sbc: 0, gDeliv: 0.06139201436355113, gDelivGross: null, netDebt: -15929150000000, shares: 15794987000, eps3: 286.127005570396, bvps: 2527.3116084236094, gRev: 0.13982150393681048, ni: 3848098000000 },
  // Sony eps3 re-pinned 2026-07-18: the old 96.77 was computed on a history whose FY2025 netIncome
  // was the −¥326.9bn total INCLUDING the SFGI spin-off distribution loss — the exact figure the
  // continuing-ops concept fix removes. The refetched history (continuing-ops attributable, with
  // the restated prior year) averages to 166.34. Until the JP data workflow commits the refetched
  // pool this golden runs ahead of the local file by design — the workflow tests against the FRESH
  // data it fetches, so pinning the corrected value here is what lets it go green and commit.
  6758: { mode: "owner-earnings", oe: 1487936000000, oeNormalized: 1177925022483.8274, oeMaint: 1487936000000, sbc: 0, gDeliv: 0.31119300233641045, netDebt: -1581196000000, shares: 6149811000, eps3: 166.34099270151012, bvps: 1320.2049623964053, gRev: 0.10166254418780785, ni: 1030893000000 },
  JPM: { mode: "bank", tbvps: 115.70467582907683, bvpsBank: 135.85984278869753, rotce: 0.16381947326587082, epsBank: 21.981246134775756 },
  PGR: { mode: "bank", tbvps: 54.31134621097341, bvpsBank: 54.82971194486333, rotce: 0.22713453037625933, epsBank: 19.78141141641984 },
  // Realty Income's per-share anchor moved on 2026-07-25 from a reconstructed funds-from-operations
  // (3.7191) to operating cash per share (4.3681). The REIT desk established that no filer tags FFO
  // and that rebuilding it from the standard tags missed Simon Property by 50%; the compare card now
  // prices a trust on a figure taken straight from the cash-flow statement. The key is unchanged so
  // every surface that reads it keeps working.
  O: { mode: "reit", ffops: 4.368085475244156 },
};

const approx = (a, b) => {
  if (b === null) return a == null;
  if (a == null || !Number.isFinite(a)) return false;
  const denom = Math.max(1, Math.abs(b));
  return Math.abs(a - b) / denom < 1e-9;
};

console.log("valuationModel reproduces the company-page valuation:");
for (const [ticker, exp] of Object.entries(GOLDEN)) {
  const c = goldenInput(ticker);
  if (!c) { fail(`${ticker}: not found in any pool`); continue; }
  const vm = valuationModel(c);
  let bad = [];
  for (const [k, v] of Object.entries(exp)) {
    if (k === "mode") { if (vm.mode !== v) bad.push(`mode ${vm.mode}≠${v}`); continue; }
    if (!approx(vm[k], v)) bad.push(`${k} ${vm[k]}≠${v}`);
  }
  if (bad.length) fail(`${ticker}: ${bad.join(", ")}`);
  else ok(`${ticker} (${exp.mode})`);
}

console.log("\nbuildCompareCard runs across the whole universe:");
let built = 0, modes = {};
for (const c of all) {
  try {
    const card = buildCompareCard(c, language[String(c.ticker).toUpperCase()] || null);
    if (!card.ticker || !card.archetype || !card.quality || !card.survival || !card.price || !card.price.mode)
      throw new Error("malformed card");
    modes[card.price.mode] = (modes[card.price.mode] || 0) + 1;
    built++;
  } catch (e) {
    fail(`${c.ticker}: ${e.message}`);
  }
}
if (built === all.length) ok(`${built}/${all.length} cards built — modes: ${JSON.stringify(modes)}`);
else fail(`only ${built}/${all.length} cards built`);

// A representative card, fully formed, so the shape is visible in the test log.
const sample = buildCompareCard(byTicker("AAPL"), language.AAPL || null);
console.log("\nSample card (AAPL):");
console.log(JSON.stringify(sample, null, 2).split("\n").slice(0, 1).join("") + " …");
// Candour was removed from the Compare page and the card (2026-07-05, Ryan's call) — never re-add.
for (const band of ["quality", "compounding", "survival", "stewardship", "price"])
  if (!(band in sample)) fail(`AAPL card missing band: ${band}`);
if ("candor" in sample) fail("AAPL card still carries the removed candor band");

if (failures) { console.error(`\n❌ compareCardTest: ${failures} failure(s)`); process.exit(1); }
console.log("\n✅ compareCardTest passed");
