#!/usr/bin/env node
// Builds src/data/osc500.json: the 500 largest companies filing quarterly reports with the SEC, chosen
// again every quarter back to 2010, and their figures added up (the rules are in src/lib/osc500.mjs).
//
// It keeps nothing between runs. Candidates come from the SEC's "frames", which give one figure for every
// filer in a period, so companies since bought or gone bankrupt are in the quarters they belong to. Then
// each candidate's whole record is read. About 5,000 requests, all to the SEC, free, about 15 minutes.
//   npm run fetch:osc500
//   OSC500_CACHE=dir   keep each candidate's figures there and reuse them (for working on the rules)
//   OSC500_ACCEPT=1    publish although settled quarters moved (after a change of rules)
import fs from "node:fs";
import path from "node:path";
import { fetch } from "undici";
import { readCompany, buildIndex, SOURCE_TAGS } from "../src/lib/osc500.mjs";
import { parseInstance } from "./filingFacts.mjs";
import { problems } from "./osc500Test.mjs";

const UA = process.env.SEC_USER_AGENT || "filings-reader/1.0";
const OUT = path.join(process.cwd(), "src", "data", "osc500.json");
const CACHE = process.env.OSC500_CACHE;
const DEEP = 720; // how far down each year's list a company still counts as a candidate
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The SEC allows ten requests a second; this keeps to seven.
let next = 0;
async function get(url, as = "json") {
  for (let a = 1; a <= 5; a++) {
    const at = Math.max(Date.now(), next);
    next = at + 140;
    await sleep(at - Date.now());
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" }, signal: AbortSignal.timeout(60_000) });
      if (res.ok) return await res[as]();
      await res.body?.cancel().catch(() => {});
      if (res.status === 404) return null;
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      if (a === 5) throw new Error(`${url}: ${e.message}`);
      await sleep(2000 * a);
    }
  }
}
const pool = (n, jobs, run) => Promise.all(Array.from({ length: n }, async () => { while (jobs.length) await run(jobs.shift()); }));

const PROFIT = ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"];
const SALES = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "RevenuesNetOfInterestExpense", "SalesRevenueGoodsNet", "SalesRevenueServicesNet", "InterestAndDividendIncomeOperating"];

async function candidates() {
  const saved = CACHE && path.join(CACHE, "candidates");
  if (saved && fs.existsSync(saved)) return JSON.parse(fs.readFileSync(saved, "utf8"));
  const year = new Date().getUTCFullYear(), quarter = Math.floor(new Date().getUTCMonth() / 3); // 0 to 3, the one under way
  const periods = [];
  for (let y = 2009; y < year; y++) periods.push(`CY${y}`);
  // A company new this year has no annual figure yet: read the last four finished quarters too.
  for (let k = 1; k <= 4; k++) { const n = year * 4 + quarter - k; periods.push(`CY${Math.floor(n / 4)}Q${(n % 4) + 1}`); }
  const found = new Set();
  const floor = [0, 0]; // what the last full year's 720th company earned and sold
  const read = async (period) => {
    for (const [i, tags] of [PROFIT, SALES].entries()) {
      const top = new Map();
      for (const tag of tags) {
        const d = await get(`https://data.sec.gov/api/xbrl/frames/us-gaap/${tag}/USD/${period}.json`);
        for (const r of d?.data || []) if (!(top.get(r.cik) >= r.val)) top.set(r.cik, r.val);
      }
      const list = [...top].sort((a, b) => b[1] - a[1]).slice(0, DEEP);
      if (period === `CY${year - 1}`) floor[i] = list.at(-1)?.[1] || 0;
      // Few companies tag a fourth quarter on its own, so a quarter's list is cut by size, not by place.
      for (const [cik, v] of list) if (period.length === 6 || v > floor[i] / 5) found.add(cik);
    }
  };
  await pool(4, periods.filter((p) => p.length === 6), read);
  await pool(4, periods.filter((p) => p.length > 6), read);
  if (found.size < 1500) throw new Error(`only ${found.size} candidates: the SEC's frames came back thin`);
  if (saved) fs.writeFileSync(saved, JSON.stringify([...found]));
  return [...found];
}

const keep = new Set(SOURCE_TAGS);

// The SEC's feed misses filings: since the spring of 2026 most 10-Qs that a utility files together with its
// subsidiaries, and Citigroup's. The filing itself carries the same tagged figures, so it is read instead,
// and believed only where the figures it repeats from earlier filings agree with the feed.
let unread = 0;
async function addMissing(c, about) {
  const r = about?.filings?.recent;
  // Not for subsidiaries, listed for their bonds: in a shared filing the plain figures are the parent's.
  if (!r || !about.tickers?.length || !Object.keys(c.f).some((tag) => /^EarningsPerShare/.test(tag))) return;
  const filed = new Set(Object.values(c.f).flatMap((u) => Object.values(u).flatMap((rows) => rows.map((x) => x[4]))));
  for (let i = 0; i < r.form.length; i++) {
    if (!/^10-[KQ]T?$/.test(r.form[i]) || !r.isXBRL[i] || r.filingDate[i] < "2020-01-01" || filed.has(r.filingDate[i])) continue;
    const name = `${c.name} ${r.form[i]} for ${r.reportDate[i]}`;
    let read = false;
    try {
      const doc = r.primaryDocument[i].replace(/\.html?$/i, "_htm.xml");
      const xml = await get(`https://www.sec.gov/Archives/edgar/data/${c.cik}/${r.accessionNumber[i].replaceAll("-", "")}/${doc}`, "text");
      read = true;
      if (!xml) throw new Error("no tagged figures beside it");
      const { facts } = parseInstance(xml, { form: r.form[i], filed: r.filingDate[i], accn: r.accessionNumber[i] });
      const known = new Map();
      for (const [tag, u] of Object.entries(c.f)) for (const x of u.USD || []) known.set(`${tag}|${x[0]}|${x[1]}`, [...(known.get(`${tag}|${x[0]}|${x[1]}`) || []), x[2]]);
      let agree = 0, differ = 0;
      const add = [];
      for (const [tag, x] of Object.entries(facts["us-gaap"])) if (keep.has(tag)) for (const v of x.units.USD || []) {
        const k = known.get(`${tag}|${v.start || ""}|${v.end}`);
        if (k) k.some((y) => Math.abs(y - v.val) <= 0.005 * Math.abs(y)) ? agree++ : differ++;
        add.push([tag, [v.start || "", v.end, v.val, r.form[i], r.filingDate[i]]]);
      }
      if (agree < 3 || differ > agree / 2) throw new Error(`its earlier figures do not match the feed's (${agree} agree, ${differ} differ)`);
      for (const [tag, row] of add) ((c.f[tag] ||= {}).USD ||= []).push(row);
      console.log(`  + ${name}, from the filing`);
    } catch (e) { if (!read) unread++; console.warn(`  ! ${name}: ${e.message}`); }
  }
}

async function company(cik) {
  const file = CACHE && path.join(CACHE, `${cik}.json`);
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const id = String(cik).padStart(10, "0");
  const facts = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${id}.json`);
  const about = await get(`https://data.sec.gov/submissions/CIK${id}.json`);
  const f = {};
  for (const [tag, x] of Object.entries(facts?.facts?.["us-gaap"] || {})) {
    if (!keep.has(tag)) continue;
    for (const [unit, rows] of Object.entries(x.units)) if (/^USD/.test(unit)) (f[tag] ||= {})[unit] = rows.map((r) => [r.start || "", r.end, r.val, r.form, r.filed]);
  }
  const c = { cik, name: about?.name || facts?.entityName || String(cik), ticker: about?.tickers?.[0] || null, sic: about?.sic || "", f };
  if (Object.keys(f).length) await addMissing(c, about);
  if (file) fs.writeFileSync(file, JSON.stringify(c));
  return c;
}

const list = await candidates();
console.log(`${list.length} candidates`);
const companies = [];
let n = 0;
// A company that cannot be read stops the run: an index short of Walmart is wrong, not thin.
await pool(6, list, async (cik) => {
  companies.push(readCompany(await company(cik)));
  if (++n % 250 === 0) console.log(`  ${n} read`);
});
if (unread > 12) { console.error(`::error::OSC 500: ${unread} filings missing from the SEC's feed could not be fetched`); process.exit(1); }
companies.sort((a, b) => a.cik - b.cik);

const data = buildIndex(companies, { asOf: new Date().toISOString().slice(0, 10) });
const last = data.quarters.length - 1;
console.log(`${data.quarters[0]} to ${data.quarters[last]}: revenue $${Math.round(data.totals.revenue[last] / 1000)}B, net income $${Math.round(data.totals.netIncome[last] / 1000)}B`);
if (data.forming) console.log(`${data.forming.quarter} forming: ${data.forming.reported} of ${data.forming.of} reported`);

const before = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
const wrong = problems(data, process.env.OSC500_ACCEPT ? null : before);
if (wrong.length) {
  for (const w of wrong) console.error(`::error::OSC 500: ${w}`);
  process.exit(1);
}
const figures = (d) => d && JSON.stringify({ ...d, asOf: null });
if (figures(before) === figures(data)) { console.log("nothing new"); process.exit(0); }
fs.writeFileSync(OUT, JSON.stringify(data));
console.log(`wrote ${path.relative(process.cwd(), OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
