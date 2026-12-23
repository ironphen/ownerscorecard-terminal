// The screener's figures, one row a company, read through the same functions the company pages use, and
// what each new report changed in them. The rules that test the figures are in screenRules.mjs.
import { topLineRevenue, grossMargin, gmCorrupt, operatingMargin, revenueIsScale, oiReliable, roicOfRecord, ownerEarningsAbs, netDebtOf, debtReliable, debtTrusted, stockCompOf, returnedToOwners, recordMedian } from "./fundamentals.mjs";
import { returnOnEquity } from "./financials.mjs";
import { financialKind } from "./archetype.mjs";
import { usdTerms } from "./groupingColumns.mjs";
import { industryLabelOf, sectorOfIndustry } from "./shelves.mjs";
import { secondaryListings } from "./listings.mjs";
import { splitFactorsByFy } from "./capital.mjs";
import { firedRegisters } from "./flags.mjs";
import { recentQuarters } from "./quarters.mjs";
import { consecutiveYears } from "./recordNews.mjs";
import { headlineName } from "./newsdesk.mjs";
import { METRICS } from "./screenRules.mjs";

const DAY = 86400000;
const num = (v) => typeof v === "number" && Number.isFinite(v);
const over = (a, b) => (num(a) && num(b) && b > 0 ? a / b : null);
const KEYS = METRICS.map((x) => x.key);
export const STALE_DAYS = 550; // eighteen months: past that a company is not a candidate for anything
export const KEPT_DAYS = 31;
// The runs of years, and how far each falls short of the record's length at its longest.
const RUNS = { divYears: 0, profitYears: 0, streak: 1 };

// How many years, counted back from the latest, pass a test without a break. A year nobody read ends it.
function run(rows, test) {
  let n = 0;
  for (let i = rows.length - 1; i >= 0 && test(rows[i], rows[i - 1]); i--) n++;
  return n;
}

// A top line that cannot be the whole of a business: the very figure filed as net income (Novartis,
// Sanofi), or less than the operating profit or the cash said to come out of it (Herc's rental lines).
// The rest of the record may be sound, so only what rests on revenue is withheld.
export function topLineShort(L, kind) {
  if (kind || !(L?.revenue > 0)) return false;
  return L.revenue === L.netIncome || L.operatingIncome > L.revenue || L.cashFromOps > 0.95 * L.revenue;
}
const ON_REVENUE = ["rev", "gq", "accel", "g1", "g5", "streak", "gm", "om", "omq", "dom", "omMed", "nmq", "nmqAgo", "oem", "capex", "rd", "sbc"];

// Every figure for one company; null where it is not filed, not readable, or not a figure that fits the
// kind of business (a bank has no operating margin).
export function measures(company, { terms, lang = null } = {}) {
  const L = company.lines || {}, kind = financialKind(company);
  const T = company.ttm?.lines && !topLineShort(company.ttm.lines, kind) && num(topLineRevenue(company.ttm.lines, company)) && company.ttm.asOf >= (company.periodEnd || "") ? company.ttm.lines : null;
  // The trailing year where it carries the figure, the latest fiscal year where it does not.
  const latest = (read) => { const t = T ? read(T) : null; return num(t) ? t : read(L); };
  const usd = (v) => (num(v) && num(terms?.factor) && !terms.asFiled ? v * terms.factor : null);
  const rows = consecutiveYears(company), rev = (y) => (y ? topLineRevenue(y.lines, company) : null);
  const operating = !kind && oiReliable(company), margins = (!kind || kind === "fee") && oiReliable(company);
  const v = {};

  v.rev = usd(latest((x) => topLineRevenue(x, company)));
  v.ni = usd(latest((x) => x.netIncome));
  v.oe = kind ? null : usd(latest((x) => ownerEarningsAbs(x, company)));
  v.assets = usd(latest((x) => x.totalAssets));

  // The quarters. Revenue here is the tagged line, which for a bank or an insurer is not its top line.
  const plain = !kind || kind === "fee" || kind === "reit";
  const q = plain ? recentQuarters(company, 4) : [], now = q[q.length - 1], last = q[q.length - 2];
  const scale = now && (operating || margins) && num(now.margin) && num(now.marginAgo) && Math.abs(now.margin) < 5 && Math.abs(now.marginAgo) < 5;
  v.gq = now?.growth ?? null;
  const gap = now && last ? (Date.parse(now.end) - Date.parse(last.end)) / DAY : null;
  v.accel = num(now?.growth) && num(last?.growth) && gap > 80 && gap < 105 && Math.abs(now.growth) < 3 && Math.abs(last.growth) < 3 ? now.growth - last.growth : null;
  v.omq = margins && scale ? now.margin : null;
  v.dom = margins && scale ? now.margin - now.marginAgo : null;
  const net = (n, r) => { const x = over(n, r); return num(x) && Math.abs(x) < 5 ? x : null; };
  v.nmq = now ? net(now.netIncome, now.revenue) : null;
  v.nmqAgo = now && num(now.growth) ? net(now.netIncomeAgo, now.revenue / (1 + now.growth)) : null;

  const s = plain ? (company.quarterly?.series || []) : [];
  const eight = s.length >= 8 && s[s.length - 1].end >= (company.periodEnd || "") ? s.slice(-8) : null;
  const whole = eight && eight.every((e, i) => num(e.revenue) && (!i || Math.abs((Date.parse(e.end) - Date.parse(eight[i - 1].end)) / DAY - 91) < 15));
  const sum = (a) => a.reduce((t, e) => t + e.revenue, 0);
  const priorYear = whole ? sum(eight.slice(0, 4)) : rows.length > 1 ? rev(rows[rows.length - 2]) : null;
  const thisYear = whole ? sum(eight.slice(4)) : rows.length > 1 ? rev(rows[rows.length - 1]) : null;
  v.g1 = priorYear > 0 && num(thisYear) ? thisYear / priorYear - 1 : null;
  const end = rows[rows.length - 1], five = rows[rows.length - 6];
  v.g5 = five && rev(five) > 0 && rev(end) > 0 ? (rev(end) / rev(five)) ** 0.2 - 1 : null;
  v.streak = rows.length ? run(rows, (y, p) => p && num(rev(y)) && num(rev(p)) && rev(y) > rev(p)) : null;

  const gross = (x) => { const g = grossMargin(x); return num(g) && !gmCorrupt(g, company) ? g : null; };
  v.gm = kind ? null : latest(gross);
  v.om = margins ? latest(operatingMargin) : null;
  const median = (read) => { const r = recordMedian(company, read, 10); return r && r.years >= 3 ? r.value : null; };
  v.omMed = margins ? median(operatingMargin) : null;
  v.roic = operating ? latest((x) => roicOfRecord(x, company)) : null;
  v.roicMed = operating ? median(roicOfRecord) : null;
  // Equity worn thin by buybacks or losses makes the ratio a statement about the denominator.
  v.roe = latest((x) => (x.stockholdersEquity > 0.05 * (x.totalAssets || Infinity) || kind ? returnOnEquity(x) : null));

  const perSale = (read) => (kind ? null : latest((x) => (revenueIsScale(x) ? over(read(x), x.revenue) : null)));
  v.oem = perSale((x) => ownerEarningsAbs(x, company));
  v.capex = perSale((x) => (num(x.capex) ? Math.abs(x.capex) : null));
  v.sbc = perSale(stockCompOf);
  v.rd = kind || !revenueIsScale(L) ? null : over(L.researchDevelopment, L.revenue);
  const three = rows.slice(-3), add = (k) => (three.length === 3 && three.every((y) => num(y.lines[k])) ? three.reduce((t, y) => t + y.lines[k], 0) : null);
  v.conv = kind ? null : over(add("cashFromOps"), add("netIncome"));

  const debt = !kind || kind === "reit";
  const trusted = debt && debtTrusted(company) && !(company.market && !debtReliable(L, company));
  const netDebt = (x) => (trusted && num(x.totalAssets) && num(x.cashAndEquivalents) ? netDebtOf(x) : null);
  v.netCash = latest((x) => { const n = netDebt(x); return num(n) ? over(-n, x.totalAssets) : null; });
  v.debtYears = operating || kind === "reit" ? latest((x) => { const n = netDebt(x); return !num(n) ? null : n <= 0 ? 0 : over(n, x.operatingIncome); }) : null;
  v.cover = operating ? latest((x) => (x.interestExpense > 0 && num(x.operatingIncome) ? Math.max(-100, Math.min(100, x.operatingIncome / x.interestExpense)) : null)) : null;
  v.cur = kind ? null : latest((x) => over(x.currentAssets, x.currentLiabilities));
  const D = company.debtSchedule;
  v.due = debt && num(D?.dueNextYear) && D.asOf === company.periodEnd && num(L.cashAndEquivalents) ? over(D.dueNextYear, L.cashAndEquivalents + (L.shortTermInvestments || 0)) : null;

  const own = kind ? null : ownerEarningsAbs(L, company), out = kind ? null : returnedToOwners(L, company);
  v.payout = own > 0 && out ? out.returned / own : null;
  const pts = (company.history || []).filter((h) => h?.lines?.sharesDiluted > 0).map((h) => ({ fy: h.fy, shares: h.lines.sharesDiluted, revenue: h.lines.revenue, dividendsPaid: h.lines.dividendsPaid, totalAssets: h.lines.totalAssets }));
  const to = pts[pts.length - 1], from = to && pts.find((p) => p.fy === to.fy - 3), fac = from ? splitFactorsByFy(pts) : null;
  const ratio = from && to.fy === company.fy ? to.shares / (from.shares * (fac.get(from.fy) ?? 1)) : null;
  // Past a fourfold change the count moved to another basis (a listing, a merger), not year by year.
  v.shares = ratio > 0.25 && ratio < 4 ? ratio ** (1 / 3) - 1 : null;
  v.divYears = rows.length ? Math.min(10, run(rows, (y) => Math.abs(y.lines.dividendsPaid || 0) > 0)) : null;
  v.profitYears = rows.length ? Math.min(10, run(rows, (y) => y.lines.netIncome > 0)) : null;

  const c = (lang?.annual?.customers?.rows || []).map((r) => r.pct?.[0]).filter((x) => x > 0 && x <= 1);
  v.cust = c.length ? Math.max(...c) : null;

  if (topLineShort(L, kind)) for (const k of ON_REVENUE) v[k] = null;
  // Past these a figure says more about its denominator than about the company, or cannot be.
  const no = (k, bad) => { if (num(v[k]) && bad(v[k])) v[k] = null; };
  for (const k of ["om", "omq", "omMed", "oem"]) no(k, (x) => x > 1 || x < -5);
  no("netCash", (x) => x > 1);
  no("payout", (x) => x > 20);
  if (v.omq == null) v.dom = null;

  // Four figures are all a screen can use, and they keep the file small.
  for (const k of KEYS) v[k] = num(v[k]) ? Number(v[k].toPrecision(4)) : null;
  return v;
}

const hrefOf = { US: "/c/", ADR: "/c/", JP: "/jp/", EU: "/eu/" };
export const idOf = (pool, ticker) => (pool === "US" ? ticker : `${pool}:${ticker}`);

// Every company worth screening: one row an issuer, with a report from the last eighteen months.
export function screenRows(pools, { language = {}, adrRatios, rates, today }) {
  const rows = [], out = { stale: 0 };
  for (const [pool, companies] of Object.entries(pools)) {
    const second = secondaryListings(companies);
    for (const c of companies) {
      const ticker = String(c.ticker || "").toUpperCase();
      if (!ticker || second.has(ticker)) continue;
      const period = [c.periodEnd, c.ttm?.asOf, c.quarterly?.asOf].filter(Boolean).sort().pop();
      if (!period || (Date.parse(today) - Date.parse(period)) / DAY > STALE_DAYS) { out.stale++; continue; }
      const lang = pool === "US" || pool === "ADR" ? language[c.ticker] || null : null;
      const industry = industryLabelOf(c);
      const v = measures(c, { terms: usdTerms(c, adrRatios, rates), lang });
      rows.push({ id: idOf(pool, ticker), ticker, name: headlineName(c.name) || ticker, pool, href: `${hrefOf[pool]}${encodeURIComponent(ticker)}`, sector: sectorOfIndustry(industry), industry, flags: firedRegisters(c, lang).length, period, years: consecutiveYears(c).length, v });
    }
  }
  return { rows, ...out };
}

// The last record of every company's figures, moved on to today's. Where a company's latest period is
// newer than the one on file, a report came in: the figures it replaced are kept, under the day it was
// filed. A figure that changes without a new period is a correction to the record, and is not news.
// A US report whose filing day nobody recorded is an old one the record caught up with, and is not news
// either; the other markets' reports carry no filing day here, so theirs is the day they were read.
// A run of years that already took in the whole record grows by a year because the record did, so it is
// held to have been no shorter before (ABM has paid a dividend for decades; its record starts in 2017).
//   prev: { rows: { id: [period, years on record, ...values] }, moves: { id: [[filed, { key: before }]] }, keys }
export function advance(prev, rows, { filedOn = () => null, today }) {
  const cut = new Date(Date.parse(today) - KEPT_DAYS * DAY).toISOString().slice(0, 10);
  const moves = {}, held = {};
  for (const r of rows) {
    const list = (prev?.moves?.[r.id] || []).filter((x) => x[0] >= cut);
    const old = prev?.rows?.[r.id];
    if (old && r.period > old[0]) {
      const filed = filedOn(r.ticker, r.pool, r.period) || (r.pool === "US" ? null : today);
      const was = {};
      KEYS.forEach((k) => {
        const i = prev.keys.indexOf(k), b = i < 0 ? null : old[i + 2] ?? null;
        const whole = k in RUNS && num(b) && b >= Math.min(10, old[1]) - RUNS[k] && r.v[k] > b;
        if (b !== r.v[k] && !whole) was[k] = b;
      });
      if (filed && filed >= cut && Object.keys(was).length) list.push([filed, was]);
    }
    list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (list.length) moves[r.id] = list;
    held[r.id] = [r.period, r.years, ...KEYS.map((k) => r.v[k])];
  }
  return { asOf: today, keys: KEYS, rows: held, moves };
}

// The file as it is written: a company to a line, so a day's change is a day's lines.
export function screenFile(d) {
  const lines = (o) => `{\n${Object.entries(o).map(([k, x]) => `${JSON.stringify(k)}:${JSON.stringify(x)}`).join(",\n")}\n}`;
  return `{"asOf":${JSON.stringify(d.asOf)},"keys":${JSON.stringify(d.keys)},\n"moves":${lines(d.moves)},\n"rows":${lines(d.rows)}}\n`;
}

// The day a company filed its latest periodic report, from the wire's items: only a report filed after
// the period it is about, and within the time a late filer takes.
export function filingDays(items) {
  const by = new Map();
  for (const i of items) {
    if (!/^(10-K|10-Q)/.test(i.form)) continue;
    const t = String(i.ticker).toUpperCase();
    if (!by.has(t)) by.set(t, []);
    by.get(t).push(i.date);
  }
  return (ticker, pool, period) => (pool === "US" ? (by.get(ticker) || []).filter((d) => d > period && (Date.parse(d) - Date.parse(period)) / DAY < 200).sort()[0] || null : null);
}
