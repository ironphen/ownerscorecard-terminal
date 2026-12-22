#!/usr/bin/env node
// fetchSegments.mjs — "where the money comes from."
//
// Reportable-segment and geographic revenue (plus segment operating income, when a
// company discloses it) pulled from each 10-K's XBRL instance on EDGAR. This is the
// only free primary source that carries the breakdown: the companyfacts API we use
// for fundamentals returns consolidated totals only and strips the dimensions.
//
// Safety first, because wrong data is worse than none. The rules for which facts count
// are in segmentRead.mjs; every breakdown is reconciled against the consolidated revenue
// we already hold, and one that doesn't sum to within a sane band of it is not shown.
//
// SEG_BEHIND=1 reads only the companies whose breakdown is older than their record.
// SEG_DEBUG=facts prints each filing's segment facts to the log instead of a summary.
//
//   npm run fetch:segments
//   ONLY_TICKERS=AMZN,AAPL npm run fetch:segments   (audit a subset)

import fs from "node:fs";
import { compactJson } from "../src/lib/dataFile.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { annualFacts, dumpLines } from "./segmentFacts.mjs";
import { AGGREGATE, REV_TAGS, readBreakdowns, reconcile } from "./segmentRead.mjs";
// Pinned fetch, not the global: newer node builds bundle an undici (6.26+) whose socket teardown
// asserts the process to death mid-parse (nodejs/undici#5360). See fetchWire.mjs for the full story.
import { fetch } from "undici";

const UA = process.env.SEC_USER_AGENT || "Owner Scorecard research (ryanreinsant@gmail.com)";
const HEADERS = { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" };
const dataDir = path.join(process.cwd(), "src", "data");
const fundamentals = JSON.parse(fs.readFileSync(path.join(dataDir, "fundamentals.json"), "utf8"));
const language = (() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, "language.json"), "utf8")).companies || {}; } catch { return {}; } })();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ONLY = (process.env.ONLY_TICKERS || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
const BEHIND = process.env.SEG_BEHIND === "1";
const DEBUG = (process.env.SEG_DEBUG || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);

// ---- fetch with retry/backoff, EDGAR is polite-rate only ----
async function fetchText(url) {
  for (let a = 1; a <= 4; a++) {
    try {
      // 60s per-attempt timeout so a hung server can't freeze the run; an abort retries like any failure.
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
      // An abandoned body leaves undici's parser paused on a live socket — the exact state whose
      // teardown crashes the process — so every early exit discharges it first.
      if (res.status === 429) { await res.body?.cancel().catch(() => {}); await sleep(1000 * a); continue; }
      if (res.status === 404) { await res.body?.cancel().catch(() => {}); return null; }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${res.status}`); }
      return await res.text();
    } catch (e) { if (a === 4) throw e; await sleep(500 * a); }
  }
}

// The concepts, the axes and the rules for reading them live in segmentRead.mjs.
const local = (qn) => (qn || "").split(":").pop();
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

// ---- parse the instance: contexts (period + dimensions) and facts ----
function parseContexts(xml, periodEnd) {
  const out = new Map();
  const ctxRe = /<(?:[\w.-]+:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?context>/g;
  let m;
  while ((m = ctxRe.exec(xml))) {
    const id = m[1], block = m[2];
    const start = (block.match(/<(?:[\w.-]+:)?startDate>\s*([\d-]+)\s*</) || [])[1] || null;
    const end = (block.match(/<(?:[\w.-]+:)?endDate>\s*([\d-]+)\s*</) || [])[1] || null;
    const dims = [];
    const memRe = /<(?:[\w.-]+:)?explicitMember\b[^>]*\bdimension="([^"]+)"[^>]*>\s*([^<\s][^<]*?)\s*<\/(?:[\w.-]+:)?explicitMember>/g;
    let d;
    while ((d = memRe.exec(block))) dims.push({ axisLocal: local(d[1]), member: d[2].trim(), memberLocal: local(d[2].trim()) });
    // A typed mark is a dimension too: without it, a slice of a segment would read as the whole.
    for (const t of block.matchAll(/<(?:[\w.-]+:)?typedMember\b[^>]*\bdimension="([^"]+)"/g)) dims.push({ axisLocal: local(t[1]), member: "typed", memberLocal: "typed" });
    // current full fiscal year: a ~annual duration ending on the filing's period end.
    const annual = !!(start && end && days(start, end) >= 350 && days(start, end) <= 380);
    const current = annual && days(end, periodEnd) <= 5;
    // prior full fiscal year: same filing, the comparative-year contexts (ends ~one fiscal year
    // before the period end; the 330–400 band absorbs 52/53-week calendars). Powers the
    // year-over-year figures the MD&A-drivers verification checks against.
    const prior = annual && !current && days(end, periodEnd) >= 330 && days(end, periodEnd) <= 400;
    out.set(id, { dims, current, prior });
  }
  return out;
}

function parseFacts(xml, tag) {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*\\bcontextRef="([^"]+)"[^>]*>\\s*(-?[0-9][0-9.]*)\\s*<`, "g");
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push({ ctx: m[1], val: parseFloat(m[2]) });
  return out;
}

// ---- labels: MetaLinks.json carries the human label for every member ----
// MetaLinks keys its tags with underscores (aapl_IPhoneMember), not the colon form
// used inside the instance, so we index every label under both forms and the bare
// local name to be sure the member resolves.
function buildLabels(meta) {
  const map = {};
  try {
    const insts = meta?.instance ? Object.values(meta.instance) : [];
    for (const inst of insts) {
      const tags = inst?.tag || {};
      for (const [rawKey, t] of Object.entries(tags)) {
        const langs = t?.lang;
        if (!langs || typeof langs !== "object") continue;
        const en = langs["en-US"] || langs["en-us"] || Object.values(langs)[0];
        const role = en?.role;
        if (!role || typeof role !== "object") continue;
        let cands = [];
        for (const [k, v] of Object.entries(role)) { if (typeof v === "string" && !/documentation/i.test(k)) cands.push(v); }
        cands = cands.map((s) => s.replace(/\s*\[member\]\s*$/i, "").trim()).filter(Boolean);
        if (!cands.length) continue;
        cands.sort((a, b) => a.length - b.length);
        const label = cands[0];
        map[rawKey] = label;
        map[rawKey.replace("_", ":")] = label;
        const localK = rawKey.split(/[:_]/).pop();
        if (!(localK in map)) map[localK] = label;
      }
    }
  } catch {}
  return map;
}
function prettify(localName) {
  return localName
    .replace(/Member$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\bI (Phone|Pad|Pod|Mac|Cloud|Tunes|Watch|OS|Message)\b/g, "i$1") // I Phone -> iPhone
    .trim();
}
// ISO country codes (country:US) to country names, plus the standard region and
// product members whose filed label is just a code or an abbreviation.
const REGION = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
const STD_LABELS = {
  "us-gaap:NonUsMember": "International", "us-gaap:ProductMember": "Products", "us-gaap:ServiceMember": "Services",
  "us-gaap:EMEAMember": "EMEA", "us-gaap:AsiaPacificMember": "Asia Pacific",
  "srt:AmericasMember": "Americas", "srt:NorthAmericaMember": "North America", "srt:SouthAmericaMember": "South America",
  "srt:LatinAmericaMember": "Latin America", "srt:EuropeMember": "Europe", "srt:AsiaPacificMember": "Asia Pacific",
  "srt:AsiaMember": "Asia", "srt:EuropeanUnionMember": "European Union", "srt:MiddleEastMember": "Middle East", "srt:AfricaMember": "Africa",
};
function labelFor(qn, localName, labels) {
  if (/^country:/.test(qn) && REGION) { const code = qn.split(":")[1]; try { const n = REGION.of(code); if (n && n !== code) return n; } catch {} }
  if (STD_LABELS[qn]) return STD_LABELS[qn];
  const meta = labels[qn] || labels[qn.replace(":", "_")] || labels[localName];
  if (meta) return meta;
  return prettify(localName);
}

async function instanceUrls(sourceUrl) {
  // The instance and MetaLinks sit beside the primary 10-K document.
  const folder = sourceUrl.slice(0, sourceUrl.lastIndexOf("/") + 1);
  let instUrl = sourceUrl.replace(/\.htm[l]?$/i, "_htm.xml");
  // Confirm/repair via the folder index if the derived name is wrong (older layouts).
  return { folder, instUrl };
}

async function forCompany(c) {
  if (!c.sourceUrl || !c.periodEnd) return null;
  const total = c.lines?.revenue ?? null;
  const oiTotal = c.lines?.operatingIncome ?? null;
  // One record in twelve carries a search link in place of its filing (most banks among them). The
  // language reader has already found the document itself; its address stands when the year agrees.
  const read = language[c.ticker];
  const doc = read?.sourceUrl && Number(read.fy) === Number(c.fy) && /\/Archives\/edgar\/data\/.+\.html?$/i.test(read.sourceUrl) ? read.sourceUrl : c.sourceUrl;
  const { folder, instUrl } = await instanceUrls(doc);

  let xml = await fetchText(instUrl);
  if (!xml) {
    // Fallback: read the folder index and find the instance (.xml that isn't a linkbase/schema).
    try {
      const idx = JSON.parse((await fetchText(folder + "index.json")) || "{}");
      const names = (idx.directory?.item || []).map((i) => i.name);
      const cand = names.find((n) => /_htm\.xml$/i.test(n)) ||
        names.find((n) => /\.xml$/i.test(n) && !/_(cal|def|lab|pre)\.xml$/i.test(n) && !/\.xsd$/i.test(n));
      if (cand) xml = await fetchText(folder + cand);
    } catch {}
  }
  if (!xml) return null;

  const meta = await (async () => { try { return JSON.parse((await fetchText(folder + "MetaLinks.json")) || "{}"); } catch { return {}; } })();
  const labels = buildLabels(meta);
  const contexts = parseContexts(xml, c.periodEnd);

  if (DEBUG.includes("FACTS")) for (const line of dumpLines(c.ticker, annualFacts(xml, contexts), labels)) console.log(line);
  if (DEBUG.includes(String(c.ticker).toUpperCase())) {
    const axes = {};
    for (const tag of [...REV_TAGS, "OperatingIncomeLoss"]) {
      for (const f of parseFacts(xml, tag)) {
        const cx = contexts.get(f.ctx);
        if (!cx || !cx.current || cx.dims.length !== 1) continue;
        const ax = cx.dims[0].axisLocal;
        (axes[ax] ||= new Set()).add(`${cx.dims[0].member}=${(f.val / 1e9).toFixed(1)}B`);
      }
    }
    console.log(`\n=== ${c.ticker} (total rev ${(total / 1e9).toFixed(1)}B) single-dim current-year axes ===`);
    for (const [ax, ms] of Object.entries(axes)) console.log(`  ${ax}: ${[...ms].join(", ")}`);
    const lk = Object.keys(labels);
    console.log(`  labels resolved: ${lk.length}; sample: ${lk.slice(0, 5).map((k) => `${k}=${labels[k]}`).join(" | ")}`);
    console.log("");
  }

  // Prior-year consolidated totals from the record we already hold, for reconciling the
  // comparative-year breakdown. history entries are {fy, lines}; take fy - 1 exactly.
  const priorEntry = (c.history || []).find((h) => h.fy === c.fy - 1) || null;
  const priorTotal = priorEntry?.lines?.revenue ?? null;

  return buildRecord(xml, contexts, labels, { fy: c.fy, periodEnd: c.periodEnd, sourceUrl: doc, total, oiTotal, priorTotal });
}

// Extract the three breakdowns from a parsed instance — shared by the US (10-K) and ADR (20-F) fetchers,
// since both are EDGAR XBRL once the instance and labels are in hand. We keep every member on each axis
// except the named roll-up subtotals (handled by AGGREGATE), because some filers report segments with
// standard geographic members rather than company-defined ones; reconciliation is the real safety net.
function buildRecord(xml, contexts, labels, about) {
  return readBreakdowns(annualFacts(xml, contexts), {
    ...about,
    label: (qname, localName) => labelFor(qname, localName, labels),
    tagLabel: (tag) => labels[tag] || labels[tag.replace(":", "_")] || null,
  });
}

// A breakdown from an earlier year than the record it sits beside. A company that never had one is not
// behind: the monthly pass over the whole pool looks at those.
export const isBehind = (company, entry) => !!(entry?.periodEnd && company?.periodEnd && Date.parse(company.periodEnd) - Date.parse(entry.periodEnd) > 30 * 86400000);

async function main() {
  const outPath = path.join(dataDir, "segments.json");
  let prior = {};
  try { prior = JSON.parse(fs.readFileSync(outPath, "utf8")).companies || {}; } catch {}
  const companies = (fundamentals.companies || []).filter((c) => (!ONLY.length || ONLY.includes(String(c.ticker).toUpperCase())) && (!BEHIND || isBehind(c, prior[c.ticker])));
  if (BEHIND) console.log(`Only the breakdowns that are behind their record: ${companies.length}`);
  const result = {};
  let hit = 0;
  for (const c of companies) {
    await sleep(200);
    let r = null;
    try { r = await forCompany(c); } catch (e) { console.warn(`  ! ${c.ticker}: ${e.message}`); continue; }
    if (!r) { console.log(`${c.ticker}: —`); continue; }
    result[c.ticker] = r;
    hit++;
    const seg = r.bySegment ? `seg ${r.bySegment.items.length}${r.bySegment.hasOperatingIncome ? "+OI" : ""} (×${r.bySegment.reconcile})` : "seg —";
    const geo = r.byGeography ? `geo ${r.byGeography.items.length} (×${r.byGeography.reconcile})` : "geo —";
    const prod = r.byProduct ? `prod ${r.byProduct.items.length} (×${r.byProduct.reconcile})` : "prod —";
    console.log(`${c.ticker}: ${seg} | ${geo} | ${prod}`);
  }

  // Preserve companies we didn't process this run (subset/audit runs) so we never wipe data.
  // Preserve entries from the OTHER pool (ADR writes its breakdowns into this same file), keyed by
  // ticker: a full US run replaces only US tickers, never the ADR breakdowns.
  const universe = new Set((fundamentals.companies || []).map((c) => String(c.ticker).toUpperCase()));
  const otherPool = Object.fromEntries(Object.entries(prior).filter(([t]) => !universe.has(t.toUpperCase())));
  const merged = ONLY.length || BEHIND ? { ...prior, ...result } : { ...otherPool, ...result };
  const out = { asOf: new Date().toISOString().slice(0, 10), source: "SEC EDGAR XBRL, reportable-segment and geographic disclosures", companies: merged };
  fs.writeFileSync(outPath, compactJson(out));
  console.log(`\n✅ Segments: ${hit}/${companies.length} companies with a usable breakdown (${Object.keys(merged).length} total in file)`);
}

export { parseContexts, parseFacts, reconcile, prettify, AGGREGATE, buildRecord, buildLabels };

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });
}
