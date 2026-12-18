#!/usr/bin/env node
// Fetches the European pool (src/data/fundamentals.eu.json) from ESEF Inline-XBRL annual reports,
// automatically — the extraction the EU pool used to do by hand, per name.
//
// Europe has no single filing system like the SEC's EDGAR or Japan's EDINET; each country's issuers
// file with their own national regulator (the "per-country access" problem). filings.xbrl.org — XBRL
// International's free, public filing index — solves it: it aggregates the ESEF filings from across the
// EEA and exposes each as xBRL-JSON (the tagged financial facts) under one JSON:API. Every ESEF filing
// uses the IFRS taxonomy, so the concept map below is the same one the ADR pipeline reads (ifrs-full:*).
//
//   universe.eu.json (curated: ticker → LEI + country + SIC) →  this fetcher  →  fundamentals.eu.json
//
// The universe stays hand-curated (which names, and their SIC, since Europe has no market-cap screener),
// but the FINANCIALS are fetched and parsed automatically, so the pool scales without hand-extraction.
//
// Depth: ESEF became mandatory for FY2020, and filings.xbrl.org holds one annual report per year with
// its comparatives, so the record runs ~5-6 years — the same realistic horizon as the Japanese pool,
// not the SEC pools' ten. It also lags the very latest year until a filing is processed and validated.
//
//   ONLY_EU=MC,OR node scripts/fetchEuFundamentals.mjs   # limit to a few tickers (the rest carry over)
//   EU_DEBUG=MC   node scripts/fetchEuFundamentals.mjs   # dump the concepts a filer actually tags

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
// Pinned fetch, not the global: newer node builds bundle an undici (6.26+) whose socket teardown
// asserts the process to death mid-parse (nodejs/undici#5360). See fetchWire.mjs for the full story.
import { fetch, Agent } from "undici";
import { compactJson } from "../src/lib/dataFile.mjs";
import { financialKind } from "../src/lib/archetype.mjs";

const dataDir = path.join(process.cwd(), "src", "data");
const BASE = "https://filings.xbrl.org";
// Connection: close on every request. Node's undici throws an uncatchable `assert(!this.paused)` when a
// kept-alive socket is torn down by the server mid-parse (filings.xbrl.org closes connections between
// requests); forcing a fresh connection each time sidesteps the reuse-of-a-dead-socket that triggers it.
const UA = { "User-Agent": process.env.SEC_USER_AGENT || "OwnerScorecard research hello@ownerscorecard.com", Connection: "close" };
const AJ = { ...UA, Accept: "application/vnd.api+json" };
const THROTTLE_MS = 150;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const only = (process.env.ONLY_EU || "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean);
const debug = (process.env.EU_DEBUG || "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean);

// IFRS concept map — the ifrs-full tag(s) that carry each line, priority-ordered (first present wins per
// year). Mirrors the ADR pipeline's IFRS reads (both consume the same taxonomy); the financial lines let
// a European bank or insurer read on its own statements. US-GAAP fallbacks are kept for the handful of
// EEA issuers that file in US-GAAP under the ESEF regime.
const CONCEPTS = {
  // Net-of-excise concepts rank first: a spirits or beer maker reports gross "Revenue" INCLUDING the
  // excise duty it collects as an agent for the state (Diageo £28.0B gross vs £20.2B net; Heineken
  // €34.7B vs €28.7B), and the real top line is the net figure it books under a NetSales / revenue-less-
  // excise line. Only excise filers tag these, so they are a no-op for everyone else, where "Revenue"
  // (the IFRS total) wins.
  revenue: ["NetSales", "RevenueLessExciseTaxExpense", "Revenue", "RevenueFromContractsWithCustomers", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromRenderingOfTransportServices"],
  costOfRevenue: ["CostOfSales", "CostOfGoodsAndServicesSold", "CostOfRevenue"],
  // Operating profit. Beyond the plain IFRS concept, filers that carry equity-method results inside the
  // operating result tag a longer variant — LVMH books its €18,907M operating profit only under
  // "…AfterShareOfProfitLossOfAssociatesAndJointVentures…", so without these the derivation fell back to
  // a wrong €17,707M. Listed after the plain concept, so a filer that tags both keeps the standard one.
  operatingIncome: ["ProfitLossFromOperatingActivities", "OperatingIncomeLoss", "ProfitLossFromOperatingActivitiesAfterShareOfProfitLossOfAssociatesAndJointVenturesInOperatingActivity", "ProfitLossFromOperatingActivitiesAfterShareOfProfitLossOfAssociatesAndJointVentures"],
  // Attributable-to-owners first, then the total (which includes noncontrolling interest) only as a last
  // resort. Diageo tags its attributable line under the ...OrdinaryEquityHolders... variant rather than the
  // standard ...OwnersOfParent, so without it the read falls through to total ProfitLoss and overstates
  // owners' income by the NCI (Diageo FY2025: £2,354m attributable vs £2,538m total, a 7.8% overstatement).
  netIncome: ["ProfitLossAttributableToOwnersOfParent", "ProfitLossAttributableToOrdinaryEquityHoldersOfParentEntity", "ProfitLoss", "NetIncomeLoss"],
  incomeTaxExpense: ["IncomeTaxExpenseContinuingOperations", "IncomeTaxExpenseBenefit"],
  interestExpense: ["FinanceCosts", "InterestExpense", "InterestAndDebtExpense"],
  cashFromOps: ["CashFlowsFromUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivitiesContinuingOperations", "NetCashFlowsFromUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivities"],
  capex: [
    "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
    "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsAndOtherNoncurrentAssets",
    "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets",
    "OperatingInvestmentsClassifiedAsInvestingActivities", // LVMH and other French filers' term for capex
    "PurchaseOfPropertyPlantAndEquipment", "PaymentsToAcquirePropertyPlantAndEquipment",
    "AcquisitionOfPropertyPlantAndEquipment", "PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities",
  ],
  depreciation: [
    "DepreciationAndAmortisationExpense", "DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss",
    "AdjustmentsForDepreciationAndAmortisationExpense", "DepreciationDepletionAndAmortization",
    "AdjustmentsForDepreciationOfPropertyPlantAndEquipment", "DepreciationOfPropertyPlantAndEquipment", "DepreciationPropertyPlantAndEquipment", "Depreciation",
  ],
  dividendsPaid: ["DividendsPaidClassifiedAsFinancingActivities", "DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities", "DividendsPaid", "PaymentsOfDividends"],
  epsBasic: ["BasicEarningsLossPerShare", "BasicEarningsPerShare"],
  // balance sheet (instants)
  totalAssets: ["Assets"],
  currentAssets: ["CurrentAssets", "AssetsCurrent"],
  currentLiabilities: ["CurrentLiabilities", "LiabilitiesCurrent"],
  cashAndEquivalents: ["CashAndCashEquivalents", "CashAndCashEquivalentsAtCarryingValue"],
  receivables: ["TradeAndOtherCurrentReceivables", "CurrentTradeReceivables", "TradeReceivables"],
  inventory: ["Inventories"],
  netPPE: ["PropertyPlantAndEquipment"],
  goodwill: ["Goodwill"],
  equity: ["EquityAttributableToOwnersOfParent", "Equity"],
  longTermDebt: ["NoncurrentBorrowings", "LongtermBorrowings", "NoncurrentPortionOfNoncurrentBorrowings"],
  currentDebt: ["CurrentBorrowings", "ShorttermBorrowings", "CurrentPortionOfNoncurrentBorrowings"],
  sharesDiluted: ["WeightedAverageShares", "WeightedAverageNumberOfOrdinarySharesOutstandingDiluted", "AdjustedWeightedAverageShares"],
  // banks & insurers, so a European financial reads on its own statements (same reconstruction as ADR)
  netInterestIncome: ["InterestIncomeExpenseNet"],
  interestIncomeGross: ["InterestRevenueCalculatedUsingEffectiveInterestMethod", "InterestAndSimilarIncome", "RevenueFromInterest"],
  bankInterestExpense: ["InterestExpense", "InterestAndSimilarExpense", "FinanceCosts"],
  noninterestIncome: ["RevenueFromFeeAndCommissionIncome", "FeeAndCommissionIncome"],
  deposits: ["DepositsFromCustomers", "Deposits"],
  premiumsEarned: ["InsuranceRevenue", "PremiumsRevenue", "RevenueFromInsuranceContractsIssued"],
  investmentIncome: ["RevenueFromDividends", "InvestmentIncome"],
};
// Which lines are flows (income-statement / cash-flow, tagged over a period) vs instants (balance-sheet,
// tagged at a date). Everything not listed here is a flow.
const INSTANTS = new Set(["totalAssets", "currentAssets", "currentLiabilities", "cashAndEquivalents", "receivables", "inventory", "netPPE", "goodwill", "equity", "longTermDebt", "currentDebt", "deposits"]);

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
// EBIT proxy when a filer tags no standard operating-income line (LVMH books "profit from recurring
// operations" under an extension): pre-tax profit plus interest ≈ operating income. Returns the reported
// value untouched when present.
function deriveOpInc(op, rev, ni, tax, interest) {
  if (op != null) return op;
  if (ni != null && tax != null) return ni + tax + (interest != null && interest > 0 ? interest : 0);
  return null;
}

// A period string is a duration ("…start…/…end…") for a flow, or a single instant date. The fiscal year
// is the year the period closes in — with the Jan-1 convention normalised: an instant (or duration end)
// dated YYYY-01-01 is midnight of the prior Dec 31, i.e. the (YYYY-1) year-end, not a new year.
function fyOf(period) {
  const isFlow = period.includes("/");
  const end = isFlow ? period.split("/")[1] : period;
  const d = new Date(end);
  let y = d.getUTCFullYear();
  if (d.getUTCMonth() === 0 && d.getUTCDate() === 1) y -= 1; // YYYY-01-01 == (YYYY-1)-12-31
  return { fy: y, isFlow, end };
}
function annualDays(period) {
  if (!period.includes("/")) return 0;
  const [a, b] = period.split("/");
  return (new Date(b) - new Date(a)) / 86400000;
}

// Parse one filing's xBRL-JSON into { fy → { concept → value } } for the consolidated (no-dimension)
// facts. Rejects any fact carrying a segment/member axis (more than the four base dimensions), so a
// business-unit or geographic breakdown never displaces the group total.
function parseFacts(json, wantConcepts) {
  const facts = json?.facts || {};
  const byFy = {}; // fy → concept → { value, unit }
  const currencies = {};
  for (const id of Object.keys(facts)) {
    const f = facts[id];
    const d = f?.dimensions;
    if (!d || !("concept" in d) || !("period" in d)) continue;
    if (Object.keys(d).some((k) => k !== "concept" && k !== "entity" && k !== "period" && k !== "unit")) continue; // segment axis → skip
    const unit = d.unit || "";
    const isMoney = /^iso4217:/.test(unit), isShares = unit === "xbrli:shares";
    if (!isMoney && !isShares) continue; // skip text/ratio facts
    const concept = String(d.concept).replace(/^[^:]+:/, "");
    const line = wantConcepts[concept];
    if (!line) continue;
    const { fy, isFlow } = fyOf(d.period);
    if (INSTANTS.has(line) === isFlow) continue; // flow line needs a duration; instant line needs an instant
    if (isFlow && (annualDays(d.period) < 330 || annualDays(d.period) > 400)) continue; // annual only, not a quarter/half
    const v = num(f.value);
    if (v == null) continue;
    if (isMoney) currencies[unit.slice(8)] = (currencies[unit.slice(8)] || 0) + 1;
    byFy[fy] = byFy[fy] || {};
    // First tag with data wins the year within this filing (concept lists are priority-ordered); a fact
    // already set by a higher-priority concept for this line is left alone.
    if (!(line in byFy[fy]) || wantConceptRank(wantConcepts, concept) < wantConceptRank(wantConcepts, byFy[fy][`__c_${line}`]))
      { byFy[fy][line] = v; byFy[fy][`__c_${line}`] = concept; byFy[fy][`__u_${line}`] = unit; }
  }
  const currency = Object.keys(currencies).sort((a, b) => currencies[b] - currencies[a])[0] || "EUR";
  return { byFy, currency };
}
// Priority rank of a concept within its line's list (lower = higher priority). Used so a higher-priority
// tag isn't overwritten by a lower one within a single filing.
const _rankCache = new Map();
function wantConceptRank(wantConcepts, concept) {
  if (!concept) return 999;
  const key = concept;
  if (_rankCache.has(key)) return _rankCache.get(key);
  const line = wantConcepts[concept];
  const r = line ? (CONCEPTS[line] || []).indexOf(concept) : 999;
  _rankCache.set(key, r < 0 ? 999 : r);
  return _rankCache.get(key);
}

// concept → line reverse map
const CONCEPT_LINE = {};
for (const [line, tags] of Object.entries(CONCEPTS)) for (const t of tags) if (!(t in CONCEPT_LINE)) CONCEPT_LINE[t] = line;

// Node's undici throws an UNCATCHABLE `assert(!this.paused)` from a TLS socket torn down mid-parse — it
// surfaces on the socket, not the fetch promise, so a try/catch can't see it. Swallow that specific
// assertion at the process level (re-throwing anything else) so one dead socket doesn't kill an
// otherwise-idempotent run; the orphaned request's own timeout then rejects it, and the retry re-fetches.
process.on("uncaughtException", (e) => {
  if (e && (e.code === "ERR_ASSERTION" || /this\.paused/.test(e.message || ""))) { process.stderr.write("  · recovered from an undici socket teardown\n"); return; }
  throw e;
});

// What getJSON returns when a download failed for a reason that says nothing about the file itself:
// a connection the source did not take, a timeout, a body that would not parse, a refusal (5xx, 403,
// an unrelenting 429) after every attempt. Kept distinct from null, which is the server saying the
// file is not there (404 or 410). The difference decides whether a record may be built without that
// file: see fetchEntity.
export const FETCH_FAILED = Symbol("download failed");

// How long one download is persisted with. From early December 2026 the source stopped taking most
// connections from the Actions runners: an attempt hangs until the connect timeout, while the ones
// that are taken answer in a second as before. Four attempts of ten seconds each then lost between
// a fifth and a third of all downloads, and a seven-minute run took eighty or ninety. So an attempt
// that is going nowhere is given up sooner and there are more of them: the first QUICK_ATTEMPTS
// wait QUICK_CONNECT_MS for the connection, the rest wait the ten seconds every attempt used to, so
// a source that is slow to connect rather than deaf still gets what it always got. No attempt
// begins once PATIENCE_MS have gone by since the first, which keeps a dead download at about the 45
// seconds it cost before. On a healthy source none of this is reached: the first attempt answers.
const QUICK_CONNECT_MS = 4_000, PATIENT_CONNECT_MS = 10_000;
const QUICK_ATTEMPTS = 4, MAX_ATTEMPTS = 6, PATIENCE_MS = 45_000, RESPONSE_MS = 20_000;
let agents; // made on first use, so importing this module (the test) opens nothing
const dispatcherFor = (attempt) => {
  agents ||= { quick: new Agent({ connect: { timeout: QUICK_CONNECT_MS } }), patient: new Agent({ connect: { timeout: PATIENT_CONNECT_MS } }) };
  return attempt <= QUICK_ATTEMPTS ? agents.quick : agents.patient;
};
// What went wrong on the way, by kind, and how many downloads were given up: printed with the
// summary, so the next slow run says why it was slow instead of leaving it to be worked out from
// timestamps.
const trouble = new Map();
let givenUp = 0;
const KINDS = { UND_ERR_CONNECT_TIMEOUT: "connection not taken", TimeoutError: `no full answer in ${RESPONSE_MS / 1000}s`, SyntaxError: "answer was not JSON" };
const tally = (kind) => { const k = KINDS[kind] || kind; trouble.set(k, (trouble.get(k) || 0) + 1); };

// `io` lets the test drive this without the network or the clock: { fetch, sleep, now }.
async function getJSON(url, accept, io = {}) {
  const send = io.fetch || fetch, nap = io.sleep || sleep, now = io.now || Date.now;
  const began = now();
  let pause = 0; // before the next attempt: longer after each failure, longest when told to slow down
  for (let a = 1; a <= MAX_ATTEMPTS; a++) {
    if (a > 1) { if (now() - began >= PATIENCE_MS) break; await nap(pause); }
    try {
      const r = await send(url, { headers: accept === "api" ? AJ : UA, signal: AbortSignal.timeout(RESPONSE_MS), dispatcher: dispatcherFor(a) });
      // An abandoned body leaves undici's parser paused on a live socket — the exact state whose
      // teardown crashes the process — so every early exit discharges it first.
      if (r.ok) return await r.json();
      await r.body?.cancel().catch(() => {});
      if (r.status === 404 || r.status === 410) return null; // not there: an answer, not a failure
      tally(`HTTP ${r.status}`);
      pause = (r.status === 429 ? 1000 : 400) * a;
    } catch (e) { tally(e?.cause?.code || e?.name || "error"); pause = 400 * a; }
  }
  givenUp++;
  return FETCH_FAILED;
}

// `io.seen` is what an earlier pass over this same entity already downloaded, by URL: handed back in,
// it makes this call a retry that asks the source only for what failed then and rebuilds the record
// from all of it, in the same order as ever. It holds each filing's parsed facts (small), not the
// file. `io.fetchJson` and `io.throttleMs` let the test drive this without the network.
async function fetchEntity(u, io = {}) {
  const fetchJson = io.fetchJson || getJSON;
  const throttle = io.throttleMs ?? THROTTLE_MS;
  const seen = io.seen || new Map();
  // One download, unless an earlier pass has it; `keep` turns the file into what is remembered of it.
  const download = async (url, accept, keep) => {
    if (seen.has(url)) return seen.get(url);
    const json = await fetchJson(url, accept);
    await sleep(throttle);
    if (json === FETCH_FAILED) return FETCH_FAILED; // not remembered: a retry asks again
    const kept = keep(json);
    seen.set(url, kept);
    return kept;
  };
  const lei = u.lei;
  const list = await download(`${BASE}/api/entities/${encodeURIComponent(lei)}/filings?page[size]=25`, "api", (json) => json);
  // The index itself could not be downloaded: nothing is known about this entity today.
  if (list === FETCH_FAILED) return { merged: {}, units: {}, currency: "EUR", anchorFy: null, anchorEnd: null, sourceUrl: null, incomplete: ["its filing index"] };
  const filings = (list?.data || []).map((f) => f.attributes).filter((a) => a && a.json_url && a.period_end)
    .sort((a, b) => a.period_end.localeCompare(b.period_end)); // oldest first, so newer filings' restated values win
  if (!filings.length) return null;

  // Merge every filing's facts into one fy → line map; a later (more recent) filing overwrites an
  // earlier one's value for the same year, picking up restatements.
  const merged = {}; // fy → line → value
  const units = {};  // fy → line → unit
  const currencies = {};
  let anchorEnd = null, anchorFy = null, sourceUrl = null;
  // The filings the index lists but that could not be downloaded today. A record built from the
  // rest silently loses whatever only that filing carried, and when it is the newest one the whole
  // record moves back a year: on 2026-12-18 a slow source timed out a handful of downloads and six
  // companies came back one or two fiscal years behind the records already published (Capgemini
  // FY2024 → FY2022), each reported as fetched. So the fetch says which filings it is missing, and
  // the result is used only if it agrees with the record on file wherever that speaks (settleFetch).
  const incomplete = [];
  for (const f of filings) {
    const facts = await download(BASE + f.json_url, "raw", (json) => {
      if (!json) return null;
      if (debug.includes(u.ticker)) dumpConcepts(u.ticker, json, f);
      return parseFacts(json, CONCEPT_LINE);
    });
    if (facts === FETCH_FAILED) { incomplete.push(`its ${f.period_end} filing`); continue; }
    if (!facts) continue; // the server says this filing's JSON is not there: skipped, as before
    const { byFy, currency } = facts;
    currencies[currency] = (currencies[currency] || 0) + 1;
    for (const fy of Object.keys(byFy)) {
      merged[fy] = merged[fy] || {};
      units[fy] = units[fy] || {};
      for (const k of Object.keys(byFy[fy])) {
        if (k.startsWith("__")) continue;
        const nv = byFy[fy][k], ov = merged[fy][k];
        // Don't let a later filing collapse a good revenue to under a tenth of itself — that is a mis-tag
        // (Brunello Cucinelli's 2025 filing leaves the consolidated Revenue near-empty and puts the real
        // €1.4B under a related-parties axis), not a restatement, which stays within a sane band.
        if (k === "revenue" && ov != null && ov > 0 && nv != null && nv < ov * 0.1) continue;
        merged[fy][k] = nv; // otherwise the later filing wins (restatements)
        units[fy][k] = byFy[fy][`__u_${k}`];
      }
    }
    // The most recent filing's own reporting year anchors the record's fy/period/source.
    if (!anchorEnd || f.period_end > anchorEnd) { anchorEnd = f.period_end; anchorFy = new Date(f.period_end).getUTCFullYear(); sourceUrl = BASE + (f.viewer_url || f.report_url || f.json_url); }
  }
  const currency = Object.keys(currencies).sort((a, b) => currencies[b] - currencies[a])[0] || "EUR";
  return { merged, units, currency, anchorFy, anchorEnd, sourceUrl, incomplete };
}

// The share-count that turns a price into a market cap must not be a fragile inference. Where a filer
// tags no weighted-average share number, the count is DERIVED from attributable net income ÷ basic
// EPS — an identity that holds only when EPS is struck on net income itself, and breaks silently for
// an issuer whose EPS first deducts hybrid-bond coupons or preferred dividends (Telefónica: a −€49M
// loss but a −0.06 EPS after hybrid coupons derives 817M shares against a real ~5.7bn). A real share
// count barely moves year to year, so a DERIVED value swinging outside [0.6, 1.67]× the series median
// is that break showing — return its fiscal years so the caller withholds them (a wrong number is
// worse than a missing one). Directly-tagged counts (derived === false) are never flagged. Pure and
// exported for the test. (2026-07-17 EU pass.)
export function unstableDerivedShareYears(entries) {
  const series = entries.map((e) => e.shares).filter((v) => v != null && v > 0).sort((a, b) => a - b);
  const out = new Set();
  if (series.length < 2) return out;
  const median = series[Math.floor(series.length / 2)];
  for (const e of entries) {
    if (e.shares != null && e.shares > 0 && e.derived && (e.shares < median * 0.6 || e.shares > median * 1.67)) out.add(e.fy);
  }
  return out;
}

// The most fiscal years a record carries; older ones roll off as new ones arrive.
const HISTORY_YEARS = 11;

// Where a record rebuilt from an INCOMPLETE fetch departs from the record already on file: the
// first thing the record on file says that the rebuilt one does not say identically — its latest
// year, its currency, a year of its history, a line within a year, or that line's figure. Null when
// it departs nowhere, which leaves it free to ADD (a new year, a line the record on file lacks).
// A missing filing can do more than leave a hole. Each filing restates the year before it, and the
// newest filing to carry a figure wins, so without it the year before quietly reverts to what was
// first reported; and the record's currency is the one most of its filings report in, so a missing
// filing can flip it (Diageo came back in pounds on 2026-12-15 and in dollars a week earlier).
// None of that can be told from the rebuilt record alone. The record on file can tell it: a fetch
// that had the filing built it, so a rebuilt record that agrees with it everywhere it speaks has
// lost nothing to the missing download, and one that does not is not used. A filing that has never
// been readable passes for the same reason, because the record on file was built without it too;
// one that was readable once and no longer is holds its company at the record on file, which the
// heartbeat reports once it has lasted three weeks. Pure, and exported for the test.
export function departsFrom(rebuilt, onFile) {
  if (rebuilt?.fy == null || (onFile?.fy != null && rebuilt.fy < onFile.fy)) return `its latest year would go back from FY${onFile?.fy ?? "?"} to FY${rebuilt?.fy ?? "none"}`;
  if (onFile?.currency && rebuilt.currency !== onFile.currency) return `its currency would change from ${onFile.currency} to ${rebuilt.currency}`;
  const now = new Map((rebuilt.history || []).map((h) => [h.fy, h.lines || {}]));
  const full = (rebuilt.history || []).length >= HISTORY_YEARS, oldest = rebuilt.history?.[0]?.fy;
  for (const h of onFile?.history || []) {
    const row = now.get(h.fy);
    if (!row) { if (full && h.fy < oldest) continue; return `FY${h.fy} would drop out of its history`; } // (a year past the window rolls off anyway)
    for (const [line, v] of Object.entries(h.lines || {})) {
      if (v == null) continue;
      if (row[line] == null) return `FY${h.fy} would lose its ${line}`;
      if (row[line] !== v) return `FY${h.fy} ${line} would change from ${v} to ${row[line]}`;
    }
  }
  return null;
}

// Assemble the standard record from the merged fy→line map. Shares come out as whole numbers; money in
// the reporting currency's base unit. deriveOpInc fills a missing operating line; totalDebt sums the
// current and non-current borrowing lines.
function buildRecord(u, e) {
  // Null a revenue that collapsed to under a tenth of the prior good year — a consolidated line left
  // near-empty by a mis-tag (the newest filing, with no earlier value for the merge guard to protect),
  // never a real 90%+ drop. Frees the headline below to fall back to the last complete year.
  const chron = Object.keys(e.merged).map(Number).sort((a, b) => a - b);
  for (let i = 1; i < chron.length; i++) {
    const cur = e.merged[chron[i]], prev = e.merged[chron[i - 1]];
    if (cur?.revenue != null && prev?.revenue != null && prev.revenue > 0 && cur.revenue < prev.revenue * 0.1) cur.revenue = null;
  }
  const fys = Object.keys(e.merged).map(Number).filter((y) => y >= 2000 && y <= (e.anchorFy || 9999)).sort((a, b) => a - b).slice(-HISTORY_YEARS);
  const lineOf = (fy) => {
    const m = e.merged[fy] || {};
    const debt = (m.longTermDebt != null || m.currentDebt != null) ? (m.longTermDebt || 0) + (m.currentDebt || 0) : null;
    return {
      revenue: m.revenue ?? null,
      operatingIncome: deriveOpInc(m.operatingIncome ?? null, m.revenue ?? null, m.netIncome ?? null, m.incomeTaxExpense ?? null, m.interestExpense ?? null),
      netIncome: m.netIncome ?? null,
      interestExpense: m.interestExpense ?? null,
      incomeTaxExpense: m.incomeTaxExpense ?? null,
      costOfRevenue: m.costOfRevenue ?? null,
      cashFromOps: m.cashFromOps ?? null,
      capex: m.capex ?? null,
      depreciation: m.depreciation ?? null,
      dividendsPaid: m.dividendsPaid ?? null,
      epsBasic: m.epsBasic ?? null,
      // Share count: many ESEF filers tag no weighted-average share number, only EPS — so where it is
      // absent, derive it from attributable net income ÷ basic EPS, which is the weighted-average count by
      // identity. Falls back to null when neither the tag nor a usable EPS is present.
      sharesDiluted: m.sharesDiluted ?? (m.netIncome != null && m.epsBasic ? Math.round(m.netIncome / m.epsBasic) : null),
      stockholdersEquity: m.equity ?? null,
      totalAssets: m.totalAssets ?? null,
      currentAssets: m.currentAssets ?? null,
      currentLiabilities: m.currentLiabilities ?? null,
      cashAndEquivalents: m.cashAndEquivalents ?? null,
      receivables: m.receivables ?? null,
      inventory: m.inventory ?? null,
      netPPE: m.netPPE ?? null,
      goodwill: m.goodwill ?? null,
      totalDebt: debt,
      // financial lines (null for non-financials)
      netInterestIncome: m.netInterestIncome ?? null,
      noninterestIncome: m.noninterestIncome ?? null,
      deposits: m.deposits ?? null,
      premiumsEarned: m.premiumsEarned ?? null,
      investmentIncome: m.investmentIncome ?? null,
    };
  };
  const history = fys.map((fy) => ({ fy, lines: lineOf(fy) }));
  const byFyLine = new Map(history.map((h) => [h.fy, h.lines]));

  // Share-count sanity for the DERIVED count (net income ÷ basic EPS, used where a filer tags no
  // weighted-average share number). The identity holds only when EPS is struck on net income itself;
  // it silently breaks for an issuer whose EPS deducts hybrid-bond coupons or preferred dividends
  // first. Telefónica books a −€49M attributable loss but a −0.06 EPS (after hybrid coupons), so the
  // derivation returns 817M against a real ~5.7bn — a 7× understatement that would price the business
  // at a seventh of its value. A real share count barely moves year to year, so a derived value that
  // swings hard against the median of the series is the tell: withhold it (a wrong number is worse
  // than a missing one), keeping the years where the identity holds. Directly-tagged counts are never
  // touched. (2026-07-17 EU pass.)
  const shareDerived = (fy) => { const m = e.merged[fy] || {}; return m.sharesDiluted == null && m.netIncome != null && !!m.epsBasic; };
  const unstable = unstableDerivedShareYears(history.map((h) => ({ fy: h.fy, shares: h.lines.sharesDiluted, derived: shareDerived(h.fy) })));
  for (const h of history) if (unstable.has(h.fy)) h.lines.sharesDiluted = null;

  const hasTop = (l) => l.revenue != null || ((l.netInterestIncome || 0) + (l.noninterestIncome || 0)) > 0 || ((l.premiumsEarned || 0) + (l.investmentIncome || 0)) > 0;
  // Headline year: the latest with a real top line, so a malformed or not-yet-tagged latest year falls
  // back to the last complete one rather than heading a blank page. Drawn from `history` (not a fresh
  // lineOf) so the share-sanity nulling above carries into the headline record.
  const headFy = [...fys].reverse().find((fy) => hasTop(byFyLine.get(fy) || {})) ?? (fys.length ? fys[fys.length - 1] : null);
  const latest = headFy != null ? (byFyLine.get(headFy) || {}) : {};
  const periodEnd = headFy == null ? (e.anchorEnd || null) : (headFy === e.anchorFy && e.anchorEnd ? e.anchorEnd : `${headFy}-12-31`);
  return {
    ticker: u.ticker, name: u.name, market: u.market || "ESEF", currency: e.currency, country: u.country || null,
    isin: u.isin || null, lei: u.lei, sic: u.sic || null, accountingStandard: "IFRS",
    fy: headFy, periodEnd,
    form: "ESEF (Inline XBRL)", sourceUrl: e.sourceUrl || null,
    lines: latest, history,
  };
}

function dumpConcepts(ticker, json, f) {
  const facts = json?.facts || {};
  const seen = {};
  for (const id of Object.keys(facts)) {
    const d = facts[id]?.dimensions; if (!d) continue;
    if (Object.keys(d).some((k) => !["concept", "entity", "period", "unit"].includes(k))) continue;
    if (!/^iso4217:/.test(d.unit || "")) continue;
    const c = String(d.concept).replace(/^[^:]+:/, "");
    if (!seen[c]) seen[c] = num(facts[id].value);
  }
  console.log(`\n=== EU_DEBUG ${ticker} filing ${f.period_end}: money concepts (sample values, €M) ===`);
  for (const c of Object.keys(seen).sort()) if (Math.abs(seen[c]) > 1e6) console.log(`  ${c.padEnd(60)} ${(seen[c] / 1e6).toFixed(0)}`);
}

// A record earns a page only if it clears the same floor the other pools use: a positive top line plus
// at least one earnings figure. topLineRevenue reconstructs a bank/insurer top line from its components.
function passesFloor(rec) {
  const L = rec.lines || {};
  const fk = financialKind(rec);
  let top = L.revenue;
  if (fk === "bank") { const r = (L.netInterestIncome || 0) + (L.noninterestIncome || 0); if (r > (top || 0)) top = r; }
  if (fk === "insurer") { const r = (L.premiumsEarned || 0) + (L.investmentIncome || 0); if (r > (top || 0)) top = r; }
  if (!(top != null && top > 0)) return false;
  if (L.netIncome == null && L.cashFromOps == null) return false;
  return true;
}

// What today's fetch of one entity is worth: a record to publish ({ rec }, with a `note` when it
// was built around a missing download), or the reason it is not used ({ why }) — the name is then
// withheld and keeps the record on file. `onFile` is that record, if there is one.
//   - Some downloads failed: what did resolve is used only if it agrees with the record on file
//     wherever that record speaks (departsFrom), so it can add to it and nothing else. A name with
//     no record on file waits for a complete fetch.
//   - Nothing resolved, or the record is below the quality floor: not used, as before.
// Pure, and exported for the test.
export function settleFetch(u, e, onFile) {
  const resolved = !!e && Object.keys(e.merged || {}).length > 0;
  const missing = e?.incomplete || [];
  if (!missing.length && !resolved) return { why: "no ESEF filings/facts resolved" };
  const rec = resolved ? buildRecord(u, e) : null;
  let note = null;
  if (missing.length) {
    const what = `could not download ${missing.join(", ")}`;
    const loss = !rec ? "nothing else resolved" : !onFile ? "there is no record on file to check the rest against" : departsFrom(rec, onFile);
    if (loss) return { incomplete: true, why: `${what}: ${loss} — today's fetch is not used` };
    note = `${what}; the rest agrees with the record on file wherever that speaks, so it is used`;
  }
  return passesFloor(rec) ? { rec, note } : { floor: true, why: "withheld (below the quality floor)" };
}

// How a whole run persists. After the first pass over every entity, those with a download still
// missing are gone over again — up to ROUNDS passes in all, a pause before each — and a later pass
// asks the source only for what failed before (fetchEntity's `seen`). Two things end the asking
// early, and whatever was not read by then keeps its record on file: the run's time (RUN_BUDGET_MS
// from the start of the workflow step, so that a slow source costs some freshness and never the
// whole run to the job's time limit), and a source that has stopped answering (DEAF_AFTER downloads
// given up in a row, each after about 45 seconds of trying: six minutes of nothing, where a source
// that is merely slow keeps letting some through).
const ROUNDS = 3, ROUND_PAUSE_MS = 20_000, RUN_BUDGET_MS = 150 * 60_000, DEAF_AFTER = 8;

// Fetch and settle every entity in `rows`. Returns ticker → the outcome settleFetch gave its last
// fetch, in the order of `rows`. `io`: { stopAt, fetchJson, throttleMs, now, sleep, log } — the last
// five are for the test.
export async function fetchAll(rows, onFile, io = {}) {
  const now = io.now || Date.now, nap = io.sleep || sleep, ask = io.fetchJson || getJSON;
  const until = io.stopAt ?? Infinity;
  const say = io.log || ((line, warn) => (warn ? console.warn(line) : console.log(line)));
  let streak = 0, deaf = false;
  const halted = () => (deaf ? "the source had stopped answering" : now() >= until ? "the run's time was spent" : null);
  const fetchJson = async (url, accept) => {
    if (halted()) return FETCH_FAILED;
    const got = await ask(url, accept);
    streak = got === FETCH_FAILED ? streak + 1 : 0;
    if (streak >= DEAF_AFTER && !deaf) { deaf = true; say(`  ! ${DEAF_AFTER} downloads in a row were given up: the source is taken to be down, and nothing more is asked of it in this run`, true); }
    return got;
  };
  const outcome = new Map();
  // Settle one fetch and say so; true when a download is still missing (worth another pass).
  const settle = (u, e) => {
    const s = settleFetch(u, e, onFile.get(u.ticker));
    outcome.set(u.ticker, s);
    if (s.rec) { if (s.note) say(`  · ${u.ticker}: ${s.note}`, true); say(`  ✓ ${u.ticker} (${s.rec.currency}, ${s.rec.history.length}y, FY${s.rec.fy})`); }
    else if (s.floor) say(`  ⊘ ${u.ticker}: ${s.why}`);
    else say(`  ! ${u.ticker}: ${s.why}`, true);
    return (e?.incomplete || []).length > 0;
  };
  let pending = []; // { u, seen }: entities with a download still missing
  for (const u of rows) {
    const why = halted();
    if (why) { outcome.set(u.ticker, { incomplete: true, why: `not fetched, ${why} — it keeps the record on file` }); say(`  ! ${u.ticker}: ${outcome.get(u.ticker).why}`, true); continue; }
    const seen = new Map();
    if (settle(u, await fetchEntity(u, { fetchJson, throttleMs: io.throttleMs, seen }))) pending.push({ u, seen });
  }
  for (let round = 2; round <= ROUNDS && pending.length && !halted(); round++) {
    say(`\nPass ${round} of ${ROUNDS}: asking again for what could not be downloaded (${pending.length} of ${rows.length} companies)`);
    await nap(ROUND_PAUSE_MS);
    const still = [];
    for (const p of pending) if (halted() || settle(p.u, await fetchEntity(p.u, { fetchJson, throttleMs: io.throttleMs, seen: p.seen }))) still.push(p);
    pending = still;
  }
  return outcome;
}

// The order the entities are asked in: the universe's own, begun at a different name each day and
// far from the day (and the week) before. When the run's time is spent before everyone has had a
// turn, the ones left out are then different ones each run, not the end of the alphabet every week.
export function askOrder(rows, day) {
  const n = rows.length, k = Math.floor(n * ((day * 0.6180339887) % 1));
  return [...rows.slice(k), ...rows.slice(0, k)];
}

// A run that could not read more than this share of the universe is not counted as a refresh of the
// pool: what it did read is written, but the file keeps the date it had.
const MAX_UNREAD_SHARE = 1 / 3;

// What to write after a run: the pool on file with today's usable records laid over it. Pure, and
// exported for the test. `prior` is the parsed file on file (or null), `rows` the universe, `asked`
// the entities this run was to fetch, `outcome` what fetchAll settled for each.
//   - A name whose fetch was not used keeps its record on file: a fetch that came back empty,
//     unread or below the floor is a statement about today's fetch, not about the good record
//     already published — deleting it would turn a transient failure into a vanished company (the
//     JP fetcher's carry rule; docs/correctness-campaign.md N6). Only names no longer in the
//     universe are dropped.
//   - A record kept because the SOURCE COULD NOT BE READ for it is marked with the day that began
//     (`unreadSince`), and the mark goes when it is read again. The heartbeat fails on an old one
//     (scripts/checkFreshness.mjs), so a company the fetch can no longer reach is an alarm within
//     weeks instead of a page that quietly stops moving.
//   - The file's date (`asOf`) is the pool's freshness to the heartbeat and the site. It moves only
//     when this run asked for the whole universe and read at least two thirds of it; it used to
//     move on every run, so a run that read nothing stamped the pool fresh and no alarm could fire.
//   - A run that read nothing at all writes nothing (`file` is null).
export function composePool({ prior, rows, asked, outcome, today }) {
  const fresh = [], withheld = [], unread = [];
  for (const [ticker, s] of outcome) {
    if (s.rec) fresh.push(s.rec);
    else { withheld.push(ticker); if (s.incomplete) unread.push(ticker); }
  }
  if (asked.length && unread.length === asked.length) return { file: null, fresh, withheld, unread, carried: [], restamped: false };
  const inUniverse = new Set(rows.map((u) => String(u.ticker).toUpperCase()));
  const byTicker = new Map((prior?.companies || []).filter((c) => inUniverse.has(String(c.ticker).toUpperCase())).map((c) => [c.ticker, c]));
  const carried = withheld.filter((t) => byTicker.has(t));
  for (const t of carried) {
    const { unreadSince, ...rec } = byTicker.get(t);
    byTicker.set(t, unread.includes(t) ? { ...rec, unreadSince: unreadSince || today } : rec);
  }
  for (const r of fresh) byTicker.set(r.ticker, r);
  const restamped = !prior?.asOf || (asked.length === rows.length && unread.length <= asked.length * MAX_UNREAD_SHARE);
  return {
    file: {
      asOf: restamped ? today : prior.asOf,
      source: "Company ESEF annual reports (Inline XBRL) via filings.xbrl.org — XBRL International's free filing index; parsed from the IFRS xBRL-JSON facts.",
      market: "EU", currency: "mixed",
      note: "European issuers filing ESEF Inline-XBRL, one record per company, ~5-6 years (ESEF began FY2020). Fetched by scripts/fetchEuFundamentals.mjs from universe.eu.json.",
      companies: [...byTicker.values()].sort((a, b) => a.ticker.localeCompare(b.ticker)),
    },
    fresh, withheld, unread, carried, restamped,
  };
}

async function main() {
  const universe = JSON.parse(fs.readFileSync(path.join(dataDir, "universe.eu.json"), "utf8"));
  const rows = (universe.tickers || []).filter((u) => u.lei);
  console.log(`EU fundamentals: ${rows.length} entities from universe.eu.json`);
  // The last good file: what a withheld name keeps, and what a record rebuilt from an incomplete
  // fetch is checked against.
  let prior = null;
  try { prior = JSON.parse(fs.readFileSync(path.join(dataDir, "fundamentals.eu.json"), "utf8")); } catch { /* first run */ }
  const onFile = new Map((prior?.companies || []).map((c) => [c.ticker, c]));
  // EU_FETCH_STOP_AT (seconds since the epoch) comes from the workflow step, which may start this
  // script more than once: the time is the step's, not this attempt's.
  const stopAt = Number(process.env.EU_FETCH_STOP_AT) * 1000 || Date.now() + RUN_BUDGET_MS;
  const asked = askOrder(rows.filter((u) => !only.length || only.includes(u.ticker.toUpperCase())), Math.floor(Date.now() / 86_400_000));
  const outcome = await fetchAll(asked, onFile, { stopAt });
  const pool = composePool({ prior, rows, asked, outcome, today: new Date().toISOString().slice(0, 10) });
  const said = [...trouble].sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${n}× ${kind}`).join(", ");
  if (said) console.log(`\nDownload attempts that failed: ${said}. Downloads given up: ${givenUp}.`);
  if (!pool.file) {
    const msg = `None of the ${asked.length} companies could be read from filings.xbrl.org (${said || "no attempt was made"}). Nothing is written, and every record on file stays as it is.`;
    console.error(`\n❌ ${msg}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Europe source could not be read::${msg}`);
    process.exitCode = 1;
    return;
  }
  const kept = new Map(pool.file.companies.map((c) => [c.ticker, c]));
  for (const t of pool.carried) console.warn(`  ↩ ${t}: today's fetch withheld — carrying the prior record (FY${kept.get(t).fy})${kept.get(t).unreadSince ? `, unread since ${kept.get(t).unreadSince}` : ""}`);
  fs.writeFileSync(path.join(dataDir, "fundamentals.eu.json"), compactJson(pool.file));
  const n = pool.file.companies.length, unread = pool.unread;
  console.log(`\n✅ Wrote ${n} EU companies (${pool.fresh.length} fetched, ${n - pool.fresh.length} carried over, ${pool.withheld.length} withheld${unread.length ? `, ${unread.length} of them because the source could not be read` : ""})`);
  if (!pool.restamped) console.log(`   The file keeps its date, ${pool.file.asOf}: ${asked.length < rows.length ? `this run asked for ${asked.length} of the ${rows.length} companies` : `${unread.length} of ${asked.length} companies went unread, more than a third`}.`);
  // On the run's summary page, so a slow source is seen the day it happens and not when a page is
  // found stale. A company that kept its record this way is asked for again on the next run.
  if (process.env.GITHUB_ACTIONS && unread.length) console.log(`::warning title=Europe fetch incomplete::${unread.length} of ${asked.length} companies kept the record on file because the source could not be read for them today (${unread.join(", ")}).${pool.restamped ? "" : ` That is more than a third, so the pool keeps its date of ${pool.file.asOf}.`} The next run asks again.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(`\n❌ ${err.message}\n${err.stack}`); process.exit(1); });
}

export { parseFacts, fyOf, annualDays, deriveOpInc, CONCEPTS, CONCEPT_LINE, fetchEntity, buildRecord, getJSON };
