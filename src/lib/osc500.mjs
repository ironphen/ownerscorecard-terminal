// The OSC 500: the 500 largest companies that file quarterly reports with the SEC, chosen again every
// quarter, and their figures added up. Pure functions only: scripts/fetchOsc500.mjs supplies the SEC's
// facts and writes src/data/osc500.json; the page reads that file.
//
// A fact is a row [start, end, value, form, filed, accession]; `start` is "" for a balance-sheet figure.
// Facts arrive as { tag: { unit: rows } }, trimmed from the SEC's companyfacts.

export const INDEX_SIZE = 500;

const DAY = 86400000;
const clock = new Map();
const t = (d) => { let v = clock.get(d); if (v == null) clock.set(d, (v = Date.parse(d + "T00:00:00Z"))); return v; };
const days = (a, b) => Math.round((t(b) - t(a)) / DAY);
const near = (a, b, tol = 10) => Math.abs(days(a, b)) <= tol;
const PERIODIC = /^10-(K|Q|KT|QT|K405)(\/A)?$/;

// ── Calendar quarters ───────────────────────────────────────────────────────────────────────────────
// A quarter is an integer (year × 4 + 0..3) while we count, and "2026Q3" when we write it down.
export const qName = (n) => `${Math.floor(n / 4)}Q${(n % 4) + 1}`;
export const qNum = (s) => Number(s.slice(0, 4)) * 4 + Number(s.slice(5)) - 1;
// A fiscal quarter belongs to the calendar quarter that holds its midpoint, taken as 45 days before
// its end: Walmart's May to July is the second quarter, its November to January the fourth.
const quarterHolding = (end) => {
  const d = new Date(t(end) - 45 * DAY);
  return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
};

// ── What each line is read from ─────────────────────────────────────────────────────────────────────
const NI = ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"];
const SALES = [
  "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet", "RegulatedAndUnregulatedOperatingRevenue", "RealEstateRevenueNet", "HealthCareOrganizationRevenue",
];
const SALES_PARTS = [["SalesRevenueGoodsNet", "SalesRevenueServicesNet"]];
const FIRST = (...tags) => (at) => { for (const g of tags) { const v = at(g); if (v != null) return v; } return null; };
const LARGEST = (...tags) => (at) => tags.reduce((m, g) => { const v = at(g); return v != null && (m == null || v > m) ? v : m; }, null);

// A year's total may be tagged twice. "Revenues" is the total where it is anything like the largest
// figure tagged (Philip Morris tags its sales with excise taxes too; Mastercard, its fees before rebates).
const salesTag = (at) => {
  let best = null, top = null;
  for (const g of SALES) { const v = at(g); if (v != null && (top == null || v > top)) { top = v; best = g; } }
  const r = at("Revenues");
  return r != null && (r >= 0.3 * top || top > 50 * r) ? "Revenues" : best; // fifty times it is a slip of units
};
const salesOf = (at) => {
  let v = LARGEST(...SALES)(at);
  if (v == null) for (const [a, b] of SALES_PARTS) { const x = at(a), y = at(b); if (x != null || y != null) v = (x || 0) + (y || 0); }
  return v;
};
// A bank's revenue is what it keeps after paying depositors: net interest income plus everything else.
const bankRevenue = (at) => {
  const net = at("RevenuesNetOfInterestExpense");
  if (net != null) return net;
  const nii = at("InterestIncomeExpenseNet"), non = at("NoninterestIncome");
  if (nii != null && non != null) return nii + non;
  return at("Revenues");
};

const FLOWS = {
  revenue: { read: null }, // set per company: bankRevenue or salesOf
  netIncome: { read: FIRST(...NI) },
  tax: { read: FIRST("IncomeTaxExpenseBenefit") },
  operatingCash: { read: FIRST("NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations") },
  capex: { read: LARGEST("PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsForCapitalImprovements", "PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties"), sparse: true },
  buybacks: { read: FIRST("PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity"), sparse: true },
  dividends: { read: FIRST("PaymentsOfDividends", "PaymentsOfDividendsCommonStock", "PaymentsOfOrdinaryDividends", "PaymentsOfDividendsAndDividendEquivalentsOnCommonStockAndRestrictedStockUnits"), sparse: true },
  stockComp: { read: FIRST("ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"), sparse: true },
  research: { read: LARGEST("ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"), sparse: true },
};

// Every tag the readers above and the ownership test below ask for.
export const SOURCE_TAGS = [
  ...NI, ...SALES, ...SALES_PARTS.flat(), "RevenuesNetOfInterestExpense", "InterestIncomeExpenseNet", "NoninterestIncome",
  "IncomeTaxExpenseBenefit", "NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
  "PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsToAcquireOtherPropertyPlantAndEquipment",
  "PaymentsForCapitalImprovements", "PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties",
  "PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity",
  "PaymentsOfDividends", "PaymentsOfDividendsCommonStock", "PaymentsOfOrdinaryDividends", "PaymentsOfDividendsAndDividendEquivalentsOnCommonStockAndRestrictedStockUnits",
  "ShareBasedCompensation", "AllocatedShareBasedCompensationExpense", "ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
  "EarningsPerShareBasic", "EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted",
  "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax", "NetIncomeLossPerOutstandingLimitedPartnershipUnit", "NetIncomeLossNetOfTaxPerOutstandingLimitedPartnershipUnitDiluted",
];

// ── One company's facts, looked up by period ────────────────────────────────────────────────────────
// Each tag's rows from 10-K and 10-Q filings, grouped by exact period, oldest filing first.
function index(facts) {
  const tags = new Map();
  for (const [tag, units] of Object.entries(facts)) {
    if (!units.USD) continue;
    const by = new Map();
    for (const r of units.USD) {
      if (!PERIODIC.test(r[3])) continue;
      const k = `${r[0]}|${r[1]}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(r);
    }
    for (const v of by.values()) v.sort((a, b) => (a[4] < b[4] ? -1 : a[4] > b[4] ? 1 : 0));
    tags.set(tag, by);
  }
  return tags;
}

/** Quarterly figures for one company: Map(calendar quarter → { end, filed, live, ...lines }). */
export function companyQuarters(facts, { bank = false } = {}) {
  // bank: banks, brokers and insurers, whose revenue is read net of interest and can swing or go negative.
  const tags = index(facts);
  // Every period any top or bottom line was filed for.
  const periods = new Map(); // "s|e" → { s, e, n, first filed, annual form? }
  for (const g of [...NI, ...SALES, "RevenuesNetOfInterestExpense", "InterestIncomeExpenseNet"]) {
    for (const [k, rows] of tags.get(g) || []) {
      const [s, e] = k.split("|");
      if (!s) continue;
      const p = periods.get(k) || { s, e, n: days(s, e) + 1, filed: rows[0][4] };
      if (rows[0][4] < p.filed) p.filed = rows[0][4];
      periods.set(k, p);
    }
  }
  const all = [...periods.values()];
  const years = dedupe(all.filter((p) => p.n >= 345 && p.n <= 385));
  const isQuarter = (p) => p.n >= 70 && p.n <= 125;
  // Quarter ends: every end of a quarter-long period, every year end, and the start of any quarter
  // (the day before it is the end of the one before, which a later filing's six-month figure can give).
  const ends = [];
  const addEnd = (d) => { if (!ends.some((x) => near(x, d, 12))) ends.push(d); };
  for (const y of years) addEnd(y.e);
  for (const p of all.filter(isQuarter).sort((a, b) => (a.e < b.e ? -1 : 1))) addEnd(p.e);
  for (const y of years) addEnd(shift(y.s, -1));
  for (const p of all.filter(isQuarter)) addEnd(shift(p.s, -1));
  ends.sort();
  if (!ends.length) return new Map();

  const lastYearEnd = years.length ? years[years.length - 1].e : null;
  // When a period was first reported, and whether that was at the time.
  const firstFiled = (e) => {
    let f = null;
    for (const p of all) if (near(p.e, e, 12) && (f == null || p.filed < f)) f = p.filed;
    return f;
  };

  // The calendar quarter of each end, counted from the fiscal year end so that 12 and 16 week quarters
  // (Costco, Kroger, PepsiCo) still land one to a quarter.
  const placed = new Map();
  for (const e of ends) {
    const fy = years.find((y) => e >= shift(y.s, -12) && e <= shift(y.e, 12) && !near(e, shift(y.s, -1), 12));
    let q = quarterHolding(e);
    if (fy) {
      const inYear = ends.filter((x) => x > shift(y0(fy), 12) && x <= shift(fy.e, 12));
      if (inYear.length === 4) q = quarterHolding(fy.e) - (3 - inYear.indexOf(e));
    } else if (lastYearEnd && e > lastYearEnd) {
      const after = ends.filter((x) => x > shift(lastYearEnd, 12) && x <= e);
      const contiguous = after.every((x, i) => { const n = days(i ? after[i - 1] : lastYearEnd, x); return n >= 70 && n <= 125; });
      if (contiguous && after.length <= 4) q = quarterHolding(lastYearEnd) + after.length;
    }
    placed.set(e, q);
  }

  const out = new Map();
  // A figure for a period, as a line's reader resolves it. `late` takes the last filing's figure
  // rather than the first's.
  const ending = new Map(); // "tag|end" → [start, rows] of each period of that tag ending within days of it
  const endingAt = (tag, e) => {
    const k = `${tag}|${e}`;
    let list = ending.get(k);
    if (!list) {
      list = [];
      for (const [p, rows] of tags.get(tag) || []) { const bar = p.indexOf("|"); if (bar && near(p.slice(bar + 1), e, 6)) list.push([p.slice(0, bar), rows]); }
      ending.set(k, list);
    }
    return list;
  };
  const lookup = (read, s, e, late) => read((tag) => {
    let best = null;
    for (const [start, rows] of endingAt(tag, e)) {
      if (!near(start, s)) continue;
      const r = late ? rows[rows.length - 1] : rows[0];
      if (!best || (late ? r[4] > best[4] : r[4] < best[4])) best = r;
    }
    return best ? best[2] : null;
  });

  // The tag each fiscal year's total is on; its quarters are read from the same one first.
  const yearTag = new Map();
  if (!bank) for (const y of years) yearTag.set(y, lookup(salesTag, y.s, y.e));
  const lastTag = years.length ? yearTag.get(years[years.length - 1]) : null;
  for (let i = 0; i < ends.length; i++) {
    const e = ends[i];
    const p = i ? ends[i - 1] : null;
    const contiguous = p && days(p, e) >= 70 && days(p, e) <= 125;
    const filed = firstFiled(e);
    const row = { end: e, filed, live: filed != null && days(e, filed) <= 300 };
    if (years.some((y) => near(y.e, e, 12))) row.closes = true;
    const fy = years.find((y) => near(y.e, e, 12));
    const inFy = years.find((y) => e > y.s && e <= shift(y.e, 12));
    const from = inFy ? inFy.s : lastYearEnd && e > lastYearEnd ? shift(lastYearEnd, 1) : null; // the fiscal year's first day
    const tag = inFy ? yearTag.get(inFy) : lastTag;
    const revenue = { read: bank ? bankRevenue : (at) => (tag ? at(tag) : null) ?? salesOf(at) };
    for (const [name, line] of Object.entries({ ...FLOWS, revenue })) {
      const see = (s, x, late) => lookup(line.read, s, x, late);
      let v = null;
      if (contiguous) {
        const s = shift(p, 1);
        if (!fy) v = see(s, e);
        if (v == null && from) {
          const whole = fy ? see(fy.s, fy.e) : see(from, e);
          if (whole != null) {
            let before = see(from, p);
            if (before == null) before = sumBack(ends, i, from, (a, b) => see(a, b));
            if (before == null && line.sparse) before = 0;
            if (before != null) v = whole - before;
          }
        }
        if (v == null) v = see(s, e);
        // A quarter nobody filed on its own can still be a later six (or nine) months less what followed.
        if (v == null && from && ends[i + 1]) {
          const long = see(from, ends[i + 1]), next = see(shift(e, 1), ends[i + 1]);
          const mine = long != null && next != null ? long - next : null;
          if (mine != null) { const b = near(p, shift(from, -1), 12) ? 0 : see(from, p); if (b != null) v = mine - b; }
        }
        // Every other way the filings give the same quarter, for the check on the whole series below.
        if (name === "revenue" || name === "netIncome") {
          const others = [see(s1(p), e), see(s1(p), e, true)];
          if (from) for (const [a, b] of [[false, true], [true, true]]) {
            const whole = fy ? see(fy.s, fy.e, a) : see(from, e, a), before = see(from, p, b);
            if (whole != null && before != null) others.push(whole - before);
          }
          if (name === "revenue" && !bank) others.push(lookup(salesOf, s1(p), e), lookup(salesOf, s1(p), e, true));
          (row.others ||= {})[name] = others.filter((x) => x != null && x !== v);
        }
      }
      row[name] = v;
      if (fy) (row.year ||= {})[name] = see(fy.s, fy.e);
    }
    const q = placed.get(e);
    const held = out.get(q);
    if (!held || (held.revenue == null && held.netIncome == null)) out.set(q, row);
    else if (row.revenue != null || row.netIncome != null) if (row.live && !held.live) out.set(q, row);
  }
  for (const [q, r] of out) if (r.revenue == null && r.netIncome == null && !r.year) out.delete(q);
  settle(out, bank);
  return out;
}

const s1 = (p) => shift(p, 1);
const middle = (list) => { const l = [...list].sort((a, b) => a - b); return l.length ? l[Math.floor(l.length / 2)] : null; };

// Filers mistag: a figure in thousands read as dollars, a year's figure dated as a quarter's. A quarter
// far off the ones around it is read another way the filings allow; where they allow none, one that is
// eight times its neighbours or more is left out. A real jump (an airline in 2020, Prudential's 2012
// pension deals) is the same whichever way it is read, and stays.
function settle(out, bank) {
  const qs = [...out.keys()].sort((a, b) => a - b);
  const around = (q, name) => middle([-3, -2, -1, 1, 2, 3].map((d) => out.get(q + d)?.[name]).filter((v) => v != null && v !== 0).map(Math.abs));
  for (const q of qs) {
    const r = out.get(q), m = around(q, "revenue");
    if (m) {
      const fits = (v) => v != null && v > m * 0.55 && v < m * 1.8;
      if (!fits(r.revenue)) {
        const alt = (r.others?.revenue || []).find(fits);
        if (alt != null) r.revenue = alt;
        else if (r.revenue != null && (r.revenue > 8 * m || (!bank && (r.revenue < 0 || (r.closes && r.revenue > 3 * m))))) r.revenue = null;
      }
      if (r.year?.revenue > 8 * 4 * m) r.year.revenue = null;
    }
  }
  // Quarters still missing their revenue share what the year's total leaves over.
  for (const q of qs) {
    const total = out.get(q).year?.revenue;
    if (total == null) continue;
    const four = [q - 3, q - 2, q - 1, q].map((k) => out.get(k));
    if (four.some((r) => !r)) continue;
    const gaps = four.filter((r) => r.revenue == null);
    const left = total - four.reduce((s, r) => s + (r.revenue || 0), 0);
    if (gaps.length && left > 0 && left / gaps.length < total / 2) for (const r of gaps) { r.revenue = left / gaps.length; r.estimated = true; }
  }
  for (const q of qs) {
    const r = out.get(q);
    // One with no year to go by, between two that have it, takes their average.
    if (r.revenue == null) {
      const a = out.get(q - 1)?.revenue, b = out.get(q + 1)?.revenue;
      if (a != null && b != null) { r.revenue = (a + b) / 2; r.estimated = true; }
    }
    const m = around(q, "netIncome"), size = Math.max(Math.abs(r.revenue || 0), around(q, "revenue") || 0);
    const wild = (v) => m != null && Math.abs(v) > 30 * m && Math.abs(v) > 8 * size;
    if (r.netIncome != null && wild(r.netIncome)) r.netIncome = (r.others?.netIncome || []).find((v) => !wild(v)) ?? null;
    if (r.year?.netIncome != null && m != null && Math.abs(r.year.netIncome) > 100 * m && Math.abs(r.year.netIncome) > 30 * size) r.year.netIncome = null;
    if (size) for (const k of ["tax", "operatingCash", "capex", "buybacks", "dividends", "stockComp", "research"]) if (!bank && r[k] != null && Math.abs(r[k]) > 25 * size && Math.abs(r[k]) > 1e9) r[k] = null;
    delete r.others;
    delete r.closes;
  }
}

function sumBack(ends, i, from, see) {
  let sum = 0, k = i - 1;
  while (k > 0 && ends[k] > from) {
    const v = see(shift(ends[k - 1], 1), ends[k]);
    if (v == null) return null;
    sum += v;
    k--;
  }
  return i - 1 === k ? null : sum;
}
function shift(d, n) { return new Date(t(d) + n * DAY).toISOString().slice(0, 10); }
const y0 = (fy) => shift(fy.s, -1);
function dedupe(list) {
  const out = [];
  for (const p of [...list].sort((a, b) => (a.e < b.e ? -1 : a.e > b.e ? 1 : a.filed < b.filed ? -1 : 1))) {
    if (!out.length || !near(out[out.length - 1].e, p.e, 12)) out.push(p);
  }
  return out;
}

/** The trailing year through quarter q: four quarters, or the fiscal year itself where q closes one. */
export function trailing(quarters, q, line) {
  let sum = 0;
  for (let k = 0; k < 4; k++) {
    const v = quarters.get(q - k)?.[line];
    if (v == null) { sum = null; break; }
    sum += v;
  }
  if (sum != null) return sum;
  for (let k = 0; k < 4; k++) { const y = quarters.get(q - k)?.year?.[line]; if (y != null) return y; }
  return null;
}

// ── Who is in ───────────────────────────────────────────────────────────────────────────────────────
// Earnings per share is what separates a company with public owners from the finance arms, utilities and
// holding shells that file only because of their bonds. These have public owners and tag it another way.
const EPS = /^(EarningsPerShare|NetIncomeLossPer|NetIncomeLossNetOfTaxPer)/;
const NOT_OWNED = new Set([1376986 /* TVA */, 811830 /* Santander Holdings USA */, 68622 /* Qwest Corp */, 1254699 /* QVC */, 1618755 /* Restaurant Brands LP */]);
// In conservatorship since 2008, with every profit owed to the Treasury.
const CONSERVED = new Set([310522 /* Fannie Mae */, 1026214 /* Freddie Mac */]);
// Listed companies whose sales are already inside a parent's that is also a candidate. [from, to], inclusive.
const ALWAYS = ["2009Q1", "2099Q4"];
const INSIDE_PARENT = {
  909281: ALWAYS, // ONEOK Partners, in ONEOK
  888228: ALWAYS, // Kinder Morgan Energy Partners, in Kinder Morgan
  1324518: ALWAYS, // Williams Partners (the first), in Williams
  1483096: ["2014Q3", "2099Q4"], // Access Midstream, then Williams Partners
  1161154: ALWAYS, 1012569: ALWAYS, 1338613: ["2010Q3", "2099Q4"], // Energy Transfer's operating partnerships, Regency
  1552275: ["2014Q3", "2099Q4"], 2089661: ALWAYS, // Sunoco LP and SunocoCorp, in Energy Transfer
  1581990: ALWAYS, // Plains GP Holdings: the same sales as Plains All American
  1179060: ALWAYS, 1592000: ["2009Q1", "2018Q2"], // EnLink, in Devon until it was sold
  1338065: ["2022Q3", "2099Q4"], // DCP Midstream, in Phillips 66
  1552000: ALWAYS, // MPLX, in Marathon Petroleum
  1383650: ALWAYS, // Cheniere Energy Partners, in Cheniere
  1379661: ALWAYS, // Targa Resources Partners, in Targa
  1578685: ALWAYS, // Midcoast, in Enbridge Energy Partners
  21175: ALWAYS, // CNA, in Loews
  1527469: ["2022Q1", "2099Q4"], // Athene, in Apollo
  1889539: ["2009Q1", "2024Q1"], // Corebridge, in AIG
  1124610: ["2009Q1", "2021Q3"], // VMware, in EMC and then Dell
  1701605: ["2009Q1", "2019Q2"], 808362: ["2017Q3", "2099Q4"], // Baker Hughes, in General Electric
  1669600: ALWAYS, // Liberty Expedia, which consolidated Expedia
  908937: ["2013Q1", "2024Q2"], // Sirius XM, in Liberty Media
  821130: ALWAYS, // US Cellular, in Telephone and Data Systems
  1034563: ALWAYS, 1419581: ALWAYS, 1376139: ["2012Q2", "2099Q4"], // Icahn Enterprises' other filer, Federal-Mogul, CVR Energy
  1001082: ["2023Q4", "2099Q4"], // DISH, in EchoStar
  // Spun off in 2011; earlier quarters are inside the company each came from.
  1501585: ["2009Q1", "2010Q4"], 1495569: ["2009Q1", "2010Q4"], 1510295: ["2009Q1", "2011Q2"],
  1534701: ["2009Q1", "2012Q1"], // Phillips 66, in ConocoPhillips until May 2012
};
export const isFinancial = (sic) => /^6[0-4]/.test(sic || "") && sic !== "6324" && sic !== "6411";

const SECTOR_OF = { 1403161: "Financials", 1141391: "Financials", 1633917: "Financials", 798354: "Financials", 55785: "Consumer goods", 40545: "Industrials", 1467373: "Technology", 66740: "Industrials" };
export const SECTORS = ["Technology", "Financials", "Health care", "Retail", "Consumer goods", "Industrials", "Energy", "Communications", "Utilities", "Materials", "Services", "Real estate"];
/** The sector of a company, from the industry code the SEC files it under. */
export function sectorOf(cik, sic) {
  if (SECTOR_OF[cik]) return SECTOR_OF[cik];
  const n = Number(sic) || 0, is = (...r) => r.some((x) => (Array.isArray(x) ? n >= x[0] && n <= x[1] : n === x));
  if (is([2833, 2836], [3841, 3851], 5047, 5122, 5912, 6324, [8000, 8099], 8731, 3826)) return "Health care";
  if (is([3570, 3579], [3661, 3679], [7370, 7379], 5045, 5065, 3559, 3825, 3827)) return "Technology";
  if (is([1300, 1389], [2900, 2999], [4600, 4699], 4922, 4923, 5171, 5172, 1220, 1221, 3533)) return "Energy";
  if (is([4800, 4899], [2700, 2799], [7810, 7841])) return "Communications";
  if (is(4950, 4953, 4955)) return "Industrials";
  if (is([4900, 4991])) return "Utilities";
  if (is([6000, 6499])) return "Financials";
  if (is([6500, 6799])) return "Real estate";
  if (is([5200, 5799], [5900, 5999])) return "Retail";
  if (is([2000, 2399], [2500, 2599], [2840, 2844], [3100, 3199], [3630, 3659], [3711, 3716], 3751, [3900, 3999], [5130, 5159], 5180, 200, 900)) return "Consumer goods";
  if (is([1000, 1499], [2400, 2499], [2600, 2899], [3000, 3399], 100, 700, 800)) return "Materials";
  if (is([5800, 5899], [7000, 7369], [7380, 7809], [7842, 7999], [8100, 8999], 4400, 4700, 6411)) return "Services";
  return "Industrials";
}

// Goldman Sachs tagged its revenue under names of its own until 2012. From its quarterly reports, in
// millions; each year's four add to the revenue in its 10-K ($45,173, $39,161 and $28,811).
const AS_PRINTED = {
  886982: { "2009Q1": 9425, "2009Q2": 13761, "2009Q3": 12372, "2009Q4": 9615, "2010Q1": 12775, "2010Q2": 8841, "2010Q3": 8903, "2010Q4": 8642, "2011Q1": 11894, "2011Q2": 7281, "2011Q3": 3587, "2011Q4": 6049, "2012Q1": 9950, "2012Q2": 6627 },
};

/** One candidate, ready for the index. */
export function readCompany({ cik, name, ticker, sic, f }) {
  const financial = isFinancial(sic);
  const eps = new Set();
  let first = null;
  for (const [tag, units] of Object.entries(f)) for (const rows of Object.values(units)) for (const r of rows) {
    if (EPS.test(tag)) eps.add(Number(r[1].slice(0, 4)));
    if (PERIODIC.test(r[3]) && (!first || r[4] < first)) first = r[4];
  }
  const q = companyQuarters(f, { bank: financial });
  for (const [k, v] of Object.entries(AS_PRINTED[cik] || {})) {
    const r = q.get(qNum(k));
    if (r) { r.revenue = v * 1e6; delete r.estimated; }
  }
  return { cik, name, ticker: ticker || null, sic, sector: sectorOf(cik, sic), financial, eps, first, q };
}

// The SEC phased tagging in from 2009 to the summer of 2011, largest companies first. Until then a quarter
// counts when a later filing gives it; after, the company must have filed it at the time.
const ALL_TAGGED = qNum("2011Q2");
function eligible(c, q) {
  const r = c.q.get(q);
  if (!r || c.sic === "6221" || NOT_OWNED.has(c.cik) || CONSERVED.has(c.cik)) return false; // 6221: commodity and coin trusts
  const y = Number(r.end.slice(0, 4));
  if (!c.ticker && ![y - 1, y, y + 1].some((k) => c.eps.has(k))) return false;
  const inside = INSIDE_PARENT[c.cik];
  if (inside && q >= qNum(inside[0]) && q <= qNum(inside[1])) return false;
  return r.live || (q < ALL_TAGGED && c.first <= "2011-11-30");
}

// Two filers for one company (a parent and its successor, a holding company and its partnership) report the
// same profit on the same sales two quarters running.
function sameCompany(a, b, q) {
  const same = (k) => {
    const x = a.q.get(k), y = b.q.get(k);
    return x && y && x.netIncome != null && x.netIncome === y.netIncome && Math.abs((x.revenue || 0) - (y.revenue || 0)) <= 0.01 * Math.abs(x.revenue || 0);
  };
  return same(q) && (same(q - 1) || same(q + 1));
}

/** A company that moves to a new filer number (Google to Alphabet, Exxon Mobil in 2026) leaves its history
 *  under the old one, and the SEC's feed sometimes puts a parent's figures under a subsidiary's (Duke
 *  Energy's 2026 quarters under Duke Energy Progress). Two filers with the same profit and sales in two
 *  quarters or more are one company: the listed one, or else the later one, takes the quarters it lacks
 *  from the other, which drops out. Returns the companies left. */
export function joinFilers(companies) {
  const seen = new Map();
  for (const c of companies) for (const [q, r] of c.q) {
    if (!r.netIncome || !(r.revenue > 1e9)) continue;
    const k = `${q}|${r.netIncome}|${r.revenue}`;
    seen.set(k, [...(seen.get(k) || []), c]);
  }
  const pairs = new Map();
  for (const l of seen.values()) for (const a of l) for (const b of l) if (a.cik < b.cik) {
    const k = `${a.cik}|${b.cik}`, p = pairs.get(k) || { a, b, n: 0 };
    p.n++;
    pairs.set(k, p);
  }
  const gone = new Set();
  const newest = (c) => Math.max(...c.q.keys());
  for (const { a, b, n } of pairs.values()) {
    if (n < 2) continue;
    const heir = !a.ticker !== !b.ticker ? (a.ticker ? a : b) : a.ticker ? (a.eps.size > b.eps.size ? a : b) : newest(b) >= newest(a) ? b : a, old = heir === a ? b : a;
    for (const [q, r] of old.q) {
      const own = heir.q.get(q);
      // The old filer's quarter was filed at the time; the heir's copy of it came later.
      if (!own || ((own.revenue == null || own.netIncome == null) && r.revenue != null && r.netIncome != null) || (r.live && !own.live && r.netIncome != null)) heir.q.set(q, r);
    }
    for (const y of old.eps) heir.eps.add(y);
    if (old.first < heir.first) heir.first = old.first;
    gone.add(old);
  }
  return companies.filter((c) => !gone.has(c));
}

/** The members of quarter q: the largest by trailing-year revenue. [{ c, r, size }], largest first. */
export function membersOf(companies, q, { size = INDEX_SIZE, by = "revenue" } = {}) {
  const list = [];
  for (const c of companies) {
    if (!eligible(c, q)) continue;
    const v = trailing(c.q, q, by);
    if (v != null) list.push({ c, r: c.q.get(q), size: v });
  }
  list.sort((a, b) => b.size - a.size || a.c.cik - b.c.cik);
  const out = [], byProfit = new Map();
  for (const m of list) {
    const k = m.r.netIncome;
    const twin = k ? (byProfit.get(k) || []).find((o) => sameCompany(o.c, m.c, q)) : null;
    if (twin) {
      // Keep the filer that was reporting at the time, or the one that reported first.
      if ((!twin.r.live && m.r.live) || (twin.r.live === m.r.live && m.r.filed < twin.r.filed)) { const i = out.indexOf(twin); if (i >= 0) out[i] = m; }
      continue;
    }
    if (k) byProfit.set(k, [...(byProfit.get(k) || []), m]);
    if (out.length < size) out.push(m);
    else if (out.length === size && list.indexOf(m) > size + 60) break;
  }
  return out;
}

export const LINES = ["revenue", "netIncome", "tax", "operatingCash", "capex", "buybacks", "dividends", "stockComp", "research"];
// Cash lines leave banks, brokers and insurers out: there, operating cash is deposits and trades moving.
const CASH = new Set(["operatingCash", "capex", "buybacks", "dividends", "stockComp", "research"]);
const inLine = (c, line) => !CASH.has(line) || !c.financial;
const add = (members, line, at = (m) => m.r) => members.reduce((s, m) => s + (inLine(m.c, line) ? at(m)?.[line] ?? 0 : 0), 0);
const M = (v) => (v == null ? null : Math.round(v / 1e6)); // the file is in millions of dollars

export const FIRST_QUARTER = "2010Q1";
// A quarter is published once this share of the quarter before's members has reported it.
export const ENOUGH = 0.95;

/** The whole index, as src/data/osc500.json holds it. */
export function buildIndex(companies, { asOf, size = INDEX_SIZE }) {
  companies = joinFilers(companies);
  const from = qNum(FIRST_QUARTER);
  const newest = Math.max(...companies.flatMap((c) => [...c.q.keys()]));
  const quarters = [];
  let forming = null;
  for (let q = from; q <= newest; q++) {
    const prior = quarters[quarters.length - 1];
    if (prior && q > ALL_TAGGED) {
      const in_ = prior.members.filter((m) => m.c.q.get(q)?.netIncome != null);
      if (in_.length < ENOUGH * prior.members.length) { if (in_.length) forming = { q, in_, of: prior.members.length }; break; }
    }
    quarters.push({ q, members: membersOf(companies, q, { size }) });
  }

  const ids = new Map(), list = [];
  const id = (c) => { if (!ids.has(c)) { ids.set(c, list.length); list.push([c.cik, c.name, c.ticker, SECTORS.indexOf(c.sector)]); } return ids.get(c); };
  // The same companies a year before: only members with both figures, so a change of members is not growth.
  const pair = (members, q, line) => {
    let now = 0, then = 0;
    for (const m of members) {
      const a = m.c.q.get(q)?.[line], b = m.c.q.get(q - 4)?.[line];
      if (!inLine(m.c, line) || a == null || b == null) continue;
      now += a; then += b;
    }
    return [M(now), M(then)];
  };
  const totals = Object.fromEntries(LINES.map((l) => [l, quarters.map((x) => M(add(x.members, l)))]));
  const sectors = SECTORS.map((name) => {
    const of = quarters.map((x) => x.members.filter((m) => m.c.sector === name));
    return { name, n: of.map((l) => l.length), revenue: of.map((l) => M(add(l, "revenue"))), netIncome: of.map((l) => M(add(l, "netIncome"))) };
  });
  const same = { revenue: quarters.map((x) => pair(x.members, x.q, "revenue")), netIncome: quarters.map((x) => pair(x.members, x.q, "netIncome")) };
  const members = quarters.map((x) => x.members.map((m) => [id(m.c), M(m.size), M(m.r.revenue), M(m.r.netIncome), M(m.c.q.get(x.q - 4)?.netIncome)]));
  return {
    asOf, size, quarters: quarters.map((x) => qName(x.q)), totals, sectors, same,
    losses: quarters.map((x) => x.members.filter((m) => m.r.netIncome < 0).length),
    estimated: quarters.map((x) => x.members.filter((m) => m.r.estimated || m.r.netIncome == null).length),
    companies: list, members,
    forming: forming && {
      quarter: qName(forming.q), reported: forming.in_.length, of: forming.of,
      revenue: pair(forming.in_, forming.q, "revenue"), netIncome: pair(forming.in_, forming.q, "netIncome"),
    },
  };
}
