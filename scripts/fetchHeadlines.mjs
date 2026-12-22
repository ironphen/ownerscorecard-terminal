#!/usr/bin/env node
// Reads the documents behind the wire's 8-Ks: the press release each one attaches, and the first
// sentences under each item. The front page's headlines are made from what this keeps
// (src/lib/newsdesk.mjs). It keeps the company's own words only, one file for each filing day in
// src/data/news-days, and reads a filing once. A filing that could not be fetched is not recorded,
// so the next run tries it again; nothing here can fail the wire.
//   npm run fetch:headlines
//   node scripts/fetchHeadlines.mjs --sample=240 [--offset=0]   print raw documents to the job log
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { fetch } from "undici"; // the pinned client, for the reason fetchWire.mjs gives
import { readRelease, readItems } from "./releaseRead.mjs";
import { dayRows } from "../src/lib/newsdesk.mjs";

const UA = process.env.SEC_USER_AGENT || "filings-reader/1.0";
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split("=")[1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dataDir = path.join(process.cwd(), "src", "data");

async function getText(url) {
  for (let a = 1; a <= 3; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        if (res.status === 404) return null;
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.text();
    } catch (e) { if (a === 3) { console.warn(`  ! ${url}: ${e.message}`); return null; } await sleep(1000 * a); }
  }
}

// The filing index lists every document with its type: the 8-K itself and its exhibits.
export function parseIndex(html) {
  const docs = [];
  for (const tr of String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 4) continue;
    const href = /href="([^"]+)"/i.exec(tds[2])?.[1];
    const type = tds[3].replace(/<[^>]+>|&nbsp;/g, " ").trim().toUpperCase();
    if (!href || !type) continue;
    docs.push({ type, href: href.replace(/^\/ix\?doc=/, "") });
  }
  return docs;
}

async function documentsFor(it) {
  const dir = it.url.slice(0, it.url.lastIndexOf("/"));
  const idx = await getText(`${dir}/${it.accn}-index.htm`);
  await sleep(150);
  if (!idx) return [];
  const docs = parseIndex(idx).filter((d) => /\.(htm|html|txt)$/i.test(d.href));
  const primary = docs.find((d) => d.type === it.form) || { type: it.form, href: new URL(it.url).pathname };
  const press = docs.filter((d) => /^EX-99/.test(d.type)).slice(0, 2);
  const out = [];
  for (const d of [primary, ...press]) {
    const html = await getText(`https://www.sec.gov${d.href}`);
    await sleep(150);
    if (html) out.push({ ...d, html });
  }
  return out;
}

async function sample(n, offset) {
  const wire = JSON.parse(fs.readFileSync(path.join(dataDir, "wire.json"), "utf8"));
  const pool = wire.items.filter((x) => x.form === "8-K" && x.url);
  const step = Math.max(1, Math.floor(pool.length / n));
  for (let i = offset; i < pool.length; i += step) {
    const it = pool[i];
    for (const d of await documentsFor(it)) {
      const slim = d.html.replace(/<ix:header[\s\S]*?<\/ix:header>/gi, "").replace(/ (?:id|contextref|name)="[^"]*"/gi, "").replace(/data:image[^"')]+/g, "").slice(0, 90_000);
      const b = zlib.gzipSync(slim, { level: 9 }).toString("base64");
      console.log(`@@D|${it.ticker}|${it.accn}|${d.type}|${b.length}`);
      for (let k = 0; k < b.length; k += 4000) console.log(`@@B|${b.slice(k, k + 4000)}`);
    }
  }
}

const BUDGET_MS = 20 * 60_000; // the first run reads a week of filings; an ordinary one, a day's

export function readFiling(docs, it) {
  const main = docs.find((d) => d.type === it.form), press = docs.filter((d) => /^EX-99/.test(d.type));
  let release = null;
  // The first exhibit that reads as a release. A filing often attaches a slide deck beside it.
  for (const d of press) { const r = readRelease(d.html, it.name, it.ticker); if (r && !r.skip && (r.headline || !release)) { release = r; if (r.headline) break; } }
  const items = main ? readItems(main.html).map((x) => ({ code: x.code, text: x.text.slice(0, 2) })) : [];
  return { items, release };
}

export function archiveDay(day, items, companies) {
  const reads = {};
  const { news, routine } = dayRows(items.filter((i) => i.form === "8-K" && day.reads[i.accn]), companies, day.reads);
  for (const s of [...news, ...routine]) if (!s.bare) reads[s.accn] = { story: { kind: s.kind, section: s.section, weight: Math.round(s.weight), source: s.source, headline: s.headline, ...(s.sum ? { sum: s.sum } : {}) } };
  return { date: day.date, archived: true, reads: Object.fromEntries(Object.entries(reads).sort(([a], [b]) => a.localeCompare(b))) };
}

async function main() {
  const started = Date.now();
  const wire = JSON.parse(fs.readFileSync(path.join(dataDir, "wire.json"), "utf8"));
  const outDir = path.join(dataDir, "news-days");
  fs.mkdirSync(outDir, { recursive: true });
  const byDate = new Map();
  for (const it of wire.items) if (it.form === "8-K" && it.url && it.accn) byDate.set(it.date, [...(byDate.get(it.date) || []), it]);
  let read = 0, failed = 0, heads = 0;
  for (const date of [...byDate.keys()].sort().reverse()) {
    const file = path.join(outDir, `${date}.json`);
    let reads = {};
    try { reads = JSON.parse(fs.readFileSync(file, "utf8")).reads || {}; } catch { /* the day's first read */ }
    const before = Object.keys(reads).length;
    for (const it of byDate.get(date)) {
      if (reads[it.accn] || Date.now() - started > BUDGET_MS) continue;
      const docs = await documentsFor(it);
      if (!docs.some((d) => d.type === it.form)) { failed++; continue; }
      reads[it.accn] = readFiling(docs, it);
      read++; if (reads[it.accn].release?.headline) heads++;
    }
    if (Object.keys(reads).length === before) continue;
    const sorted = Object.fromEntries(Object.entries(reads).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(file, JSON.stringify({ date, reads: sorted }, null, 1) + "\n");
  }
  // Once a day has left the wire its page still shows a line for each filing. The line is kept as it
  // ran and the sentences behind it are let go, so the archive stays small.
  const live = new Set(wire.items.map((x) => x.date));
  const old = fs.readdirSync(outDir).map((f) => f.replace(/\.json$/, "")).filter((d) => !live.has(d))
    .map((d) => JSON.parse(fs.readFileSync(path.join(outDir, `${d}.json`), "utf8"))).filter((day) => !day.archived);
  const companies = old.length ? JSON.parse(fs.readFileSync(path.join(dataDir, "fundamentals.json"), "utf8")).companies : [];
  for (const day of old) {
    let items = [];
    try { items = JSON.parse(fs.readFileSync(path.join(dataDir, "wire-days", `${day.date}.json`), "utf8")).items || []; } catch { continue; }
    fs.writeFileSync(path.join(outDir, `${day.date}.json`), JSON.stringify(archiveDay(day, items, companies), null, 1) + "\n");
  }
  console.log(`✅ Headlines: ${read} filings read, ${heads} with a release headline, ${failed} left for the next run`);
}

const direct = import.meta.url === pathToFileURL(process.argv[1] || "").href;
if (direct && !arg("sample")) await main();
if (direct && arg("sample")) await sample(Number(arg("sample")), Number(arg("offset", 0)));
