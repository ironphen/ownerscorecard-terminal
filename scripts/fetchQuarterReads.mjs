#!/usr/bin/env node
// Reads the latest 10-Q of each US company for the causes it gives (quarterRead.mjs) and keeps them in
// src/data/quarterReads.json. Only companies whose record has moved to a newer quarter than the one
// already read are fetched, so a daily run costs a few filings and a quiet day costs nothing.
//
//   npm run fetch:quarters
//   ONLY_TICKERS=CAT,DE npm run fetch:quarters     (read these, whatever is on file)
//   QUARTER_ALL=1 npm run fetch:quarters          (read every company again)
//   QUARTER_DUMP=1 ONLY_TICKERS=CAT …              (print the filings to the log, write nothing)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
// Pinned fetch, not the global: see fetchWire.mjs.
import { fetch } from "undici";
import { compactJson } from "../src/lib/dataFile.mjs";
import { quarterChanges, readQuarter } from "./quarterRead.mjs";

const HEADERS = { "User-Agent": process.env.SEC_USER_AGENT || "filing-reader/1.0", "Accept-Encoding": "gzip, deflate" };
const FILE = path.join(process.cwd(), "src", "data", "quarterReads.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url) {
  for (let a = 1; a <= 4; a++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
      if (res.status === 429) { await res.body?.cancel().catch(() => {}); await sleep(1000 * a); continue; }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${res.status} from ${new URL(url).host}`); }
      return await res.text();
    } catch (e) { if (a === 4) throw e; await sleep(600 * a); }
  }
  throw new Error("still refused after four tries");
}

// The 10-Q for a quarter, from the company's list of filings. An amendment is not the report.
export function tenQFor(submissions, end) {
  const r = submissions?.filings?.recent;
  if (!r) return null;
  for (let i = 0; i < r.form.length; i++) if (r.form[i] === "10-Q" && r.primaryDocument[i] && Math.abs(Date.parse(r.reportDate[i]) - Date.parse(end)) <= 7 * 86400000)
    return { filed: r.filingDate[i], url: `https://www.sec.gov/Archives/edgar/data/${Number(submissions.cik)}/${r.accessionNumber[i].replace(/-/g, "")}/${r.primaryDocument[i]}` };
  return null;
}

// The quarter this company's record stands at, when it is newer than its last annual report and
// newer than what has been read.
export function quarterDue(company, had) {
  const s = company?.quarterly?.series || [], end = s[s.length - 1]?.end;
  if (!company?.cik || !end || !(end > String(company.periodEnd || "")) || had?.end === end) return null;
  return quarterChanges(company, end) ? end : null;
}

async function main() {
  const { companies } = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src", "data", "fundamentals.json"), "utf8"));
  const old = (() => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")).companies || {}; } catch { return {}; } })();
  const only = new Set((process.env.ONLY_TICKERS || "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean));
  const dump = process.env.QUARTER_DUMP === "1";
  const until = Date.now() + 60_000 * (Number(process.env.QUARTER_MINUTES) || 300);
  const known = new Set(companies.map((c) => c.ticker));
  const out = Object.fromEntries(Object.entries(old).filter(([t]) => known.has(t)));
  // Share classes of one company file one report.
  const byFiling = new Map();
  let read = 0, gave = 0, failed = 0;
  const save = () => { if (!dump) { fs.writeFileSync(`${FILE}.tmp`, compactJson({ source: "SEC EDGAR, 10-Q Item 2", companies: out })); fs.renameSync(`${FILE}.tmp`, FILE); } };
  for (const c of companies) {
    if (only.size && !only.has(c.ticker.toUpperCase())) continue;
    const end = quarterDue(c, only.size || process.env.QUARTER_ALL === "1" ? null : old[c.ticker]);
    if (!end) continue;
    if (Date.now() > until) { console.log("Out of time; the rest are read next run."); break; }
    try {
      const key = `${c.cik}|${end}`;
      if (!byFiling.has(key)) {
        await sleep(150);
        const doc = tenQFor(JSON.parse(await fetchText(`https://data.sec.gov/submissions/CIK${String(c.cik).padStart(10, "0")}.json`)), end);
        await sleep(150);
        byFiling.set(key, doc && { ...doc, html: await fetchText(doc.url) });
      }
      const doc = byFiling.get(key);
      if (!doc) { console.log(`${c.ticker}: no 10-Q for ${end}`); continue; }
      read++;
      if (dump) {
        const b64 = zlib.gzipSync(doc.html).toString("base64"), parts = b64.match(/.{1,30000}/g);
        parts.forEach((x, i) => console.log(`@@Q|${c.ticker}|${i}|${parts.length}|${x}`));
        continue;
      }
      // A quarter read without a cause is kept too, so that it is not fetched again tomorrow.
      const r = readQuarter(doc.html, c, end);
      out[c.ticker] = { end, filed: doc.filed, url: doc.url, ...(r?.why ? { why: r.why } : {}), ...(r?.parts ? { parts: r.parts } : {}) };
      if (r) gave++;
      console.log(`${c.ticker}: ${r ? [...(r.why || []).map((x) => x.key), ...(r.parts ? ["parts"] : [])].join("/") : "—"}`);
      if (read % 200 === 0) save();
    } catch (e) { failed++; console.warn(`  ! ${c.ticker}: ${e.message}`); }
    // Only the filings of a company's other share classes are worth holding on to.
    if (byFiling.size > 12) byFiling.delete(byFiling.keys().next().value);
  }
  save();
  console.log(`Quarter reads: ${read} filings read, ${gave} give a cause, ${failed} failed.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) main().catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });
