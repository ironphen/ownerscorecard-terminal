#!/usr/bin/env node
// compareKeyTest.mjs — the permanent gate on the cross-pool compare-card collision (2026-07-17).
//
// A dozen tickers name a different company in each of two pools: AIR is AAR Corp (US) and Airbus
// (Europe); BA is Boeing and BAE; EL, DG, AI, BC, RR, ORA, UCB, AD, BN, SU likewise. The compare
// card used to be keyed by the bare ticker, so the first pool won and the homonym was served the
// wrong company's record — the worst error this site can make. lib/compareKey.mjs now gives each
// company a unique compare key (the bare ticker, or ticker.POOL for the later claimant). This gate
// proves: (1) no two companies share a key; (2) every ticker that names a company in more than one
// pool resolves to each company on its own card; (3) every European card is labeled its own pool,
// not "US".
import { readFileSync } from "node:fs";
import { allCompareEntries, compareKeyOf, poolOf, POOL_ORDER } from "../src/lib/compareKey.mjs";
import { buildCompareCard } from "../src/lib/compareCard.mjs";

const load = (f) => { try { return JSON.parse(readFileSync("src/data/" + f, "utf8")).companies || []; } catch { return []; } };
const us = load("fundamentals.json"), adr = load("fundamentals.adr.json"), jp = load("fundamentals.jp.json"), eu = load("fundamentals.eu.json");

let failed = 0;
const t = (name, ok) => { if (!ok) { failed++; console.error(`✗ ${name}`); } else console.log(`ok ${name}`); };

// 1. Every compare key is unique across the whole universe — the collision cannot recur.
const entries = allCompareEntries();
const byKey = new Map();
for (const e of entries) {
  if (byKey.has(e.key)) {
    const other = byKey.get(e.key);
    console.error(`  key "${e.key}" shared by ${e.pool}:${e.company.name} and ${other.pool}:${other.company.name}`);
  } else byKey.set(e.key, e);
}
t(`every compare key is unique (${entries.length} companies → ${byKey.size} keys)`, byKey.size === entries.length);

// 2. Every ticker that names a company in more than one pool: the first pool in POOL_ORDER keeps the
//    bare ticker, each later pool is suffixed with its own name, no two of them share a key, and each
//    record is recognised as its own pool when a surface passes the company alone.
//
//    The homonyms are read from the pools, not from a list. A company can leave a pool (a delisting,
//    a merger, a ticker the SEC no longer lists), and the day it does there is one company under that
//    ticker and nothing left to keep apart. This gate used to carry the dozen names and fail when
//    one of them no longer spanned two pools; it runs on fresh data before every refresh is
//    committed, so on 2026-12-18 a fetch that lost Brookfield (BN, which Danone also trades under)
//    from the ADR pool cost the whole refresh, filing language and all. The dozen are still named
//    below, and one that has stopped being a homonym is reported, because the company left under
//    that ticker inherits the bare key and its old suffixed link stops resolving.
const byT = (cos) => new Map(cos.map((c) => [String(c.ticker).toUpperCase(), c]));
const M = { US: byT(us), ADR: byT(adr), JP: byT(jp), EU: byT(eu) };
const poolsOf = new Map(); // TICKER -> the pools that carry it, in POOL_ORDER
for (const pool of POOL_ORDER) for (const tk of M[pool].keys()) { if (!tk) continue; if (!poolsOf.has(tk)) poolsOf.set(tk, []); poolsOf.get(tk).push(pool); }
const homonyms = [...poolsOf].filter(([, pools]) => pools.length > 1);
for (const [tk, pools] of homonyms) {
  const recs = pools.map((p) => M[p].get(tk));
  const keys = recs.map((c, i) => compareKeyOf(c, pools[i]));
  const want = pools.map((p, i) => (i === 0 ? tk : `${tk}.${p}`));
  const later = pools.slice(1).map((p, i) => `${p} suffixed → "${keys[i + 1]}"`).join(", ");
  t(`${tk}: ${pools[0]} keeps bare "${tk}", ${later}`,
    keys.join() === want.join() && new Set(keys).size === keys.length
    && recs.every((c, i) => poolOf(c) === pools[i] && compareKeyOf(c) === keys[i]));
}
console.log(`   ${homonyms.length} ticker(s) name a company in more than one pool`);
const NAMED = ["AIR", "BA", "EL", "DG", "AI", "BC", "RR", "ORA", "UCB", "AD", "BN", "SU"];
for (const tk of NAMED) {
  const pools = poolsOf.get(tk) || [];
  if (pools.length > 1) continue;
  const left = pools.length ? M[pools[0]].get(tk) : null;
  console.log(`note ${tk} no longer names two companies: ${left ? `${left.name} (${pools[0]}) is the only one, keyed "${compareKeyOf(left, pools[0])}"` : "no pool carries it"}`);
}

// 3. Cross-surface proof: build BOTH cards for a homonym and confirm they are different companies —
//    the European card is Airbus (its own name, its own /eu link), not AAR. This is the bug's death.
const airUS = M.US.get("AIR"), airEU = M.EU.get("AIR");
if (airUS && airEU) {
  const cUS = buildCompareCard(airUS, null, "US");
  const cEU = buildCompareCard(airEU, null, "EU");
  t("AIR (US) compare card is AAR, keyed AIR, pool US", cUS.key === "AIR" && cUS.pool === "US" && /AAR/i.test(cUS.name));
  t("AIR (EU) compare card is Airbus, keyed AIR.EU, pool EU", cEU.key === "AIR.EU" && cEU.pool === "EU" && /airbus/i.test(cEU.name));
  t("the two AIR cards are different companies", cUS.name !== cEU.name && cUS.key !== cEU.key);
} else console.log("note AIR no longer names both AAR and Airbus, so the two-card proof has nothing to build");

// 4. No European card is mislabeled pool "US" (which linked it to a nonexistent /c/ page). Every EU
//    company resolves to pool EU and, on the card, carries it.
let euMislabeled = 0;
for (const c of eu) {
  const card = buildCompareCard(c, null, "EU");
  if (card.pool !== "EU") { euMislabeled++; if (euMislabeled <= 5) console.error(`  ${c.ticker} (${c.name}) card pool = ${card.pool}`); }
}
t(`every European card is labeled pool "EU" (${eu.length} companies)`, euMislabeled === 0);

if (failed) { console.error(`\n❌ compareKeyTest: ${failed} failure(s).`); process.exit(1); }
console.log("\n✅ compareKeyTest passed.");
