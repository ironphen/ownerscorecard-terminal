// tearSheet.mjs — the ten-year rows at the top of a company page.
//
// The record table (components/TenYear.astro) is the authority. This sheet shows a SUBSET of
// that table's rows, read by the same rules, so nothing here can disagree with the record
// beneath it:
//   - the row set follows the same business-model key (recordSetKey mirrors TenYear's setKey):
//     a bank is read on its spread and its book, never on an "operating income" line;
//   - the same years: history rows that carry revenue, fiscal years only (no TTM column);
//   - share counts on the latest split basis, from capital.mjs splitFactorsByFy over the same
//     column series the record uses (the fiscal years plus TTM when present);
//   - operating income only where oiReliable, total debt only where the captured debt is
//     reliable for both the latest annual and the TTM (the record's own company-level guards);
//   - capex, dividends and buybacks as magnitudes, exactly as the record prints them.
// Filed lines only: no ratio and no growth rate is computed here. A row prints its first and
// latest fiscal-year figures, which are the same two cells the record shows, and draws the
// years between as bars on a zero baseline. A line with no figure in the latest fiscal year
// is left to the record.
//
// scripts/tearSheetTest.mjs holds the subset rule against TenYear's own row sets, so a row the
// record drops for a business model cannot linger here.
import { classify, financialKind, financialSubtype } from "./archetype.mjs";
import { topLineRevenue, debtReliable, oiReliable, fmtMoney } from "./fundamentals.mjs";
import { splitFactorsByFy } from "./capital.mjs";

// The record's row-set key, as TenYear.astro resolves it. The Japanese pool carries a curated
// sector; the others resolve from the financial kind, then rate regulation, then the shape.
// resolveSetKey is the bare decision, apart from how its inputs are read off a company, so the
// test can hold it to the record's own expression on every combination of inputs and not only
// on the combinations today's pools happen to contain.
export function resolveSetKey({ curated, fk, life, rateRegulated, shape }) {
  return curated
    || (fk === "insurer" ? (life ? "lifeInsurer" : "insurer")
      : fk === "reit" ? "reit"
      : fk === "managedCare" ? "managedCare"
      : fk === "fee" ? "fee"
      : fk === "bank" ? "financial"
      : rateRegulated ? "utility"
      : shape);
}
export function recordSetKey(company) {
  const fk = financialKind(company);
  return resolveSetKey({
    curated: company?.sector,
    fk,
    life: fk === "insurer" && financialSubtype(company) === "life-insurer",
    rateRegulated: company?.rateRegulated,
    shape: classify(company).sector.key,
  });
}

const abs = (v) => (v != null ? Math.abs(v) : null);

// One entry per row. The key is the record table's own ROW key (the test maps on it); `read`
// takes a fiscal year's lines and the per-company context and returns a number or null.
export const TEAR_ROWS = {
  revenue: { label: () => "Revenue", read: (L, x) => topLineRevenue(L, x.company) },
  opIncome: { label: () => "Operating income", read: (L, x) => (x.oiOk ? L.operatingIncome : null) },
  pretax: { label: () => "Pretax income", read: (L) => L.pretaxIncome },
  netIncome: { label: () => "Net income", read: (L) => L.netIncome },
  cashFromOps: { label: () => "Operating cash flow", read: (L) => L.cashFromOps },
  cashOps: { label: () => "Cash from operations", read: (L) => L.cashFromOps },
  capex: { label: () => "Capex", read: (L) => abs(L.capex) },
  dividendsPaidAbs: { label: () => "Dividends paid", read: (L) => abs(L.dividendsPaid) },
  buybacksAbs: { label: () => "Buybacks", read: (L) => abs(L.buybacks) },
  shares: { label: (c) => (c?.sharesBasis === "basic" ? "Shares out (basic avg)" : "Shares out (diluted)"), count: true, read: (L) => (L.sharesDiluted > 0 ? L.sharesDiluted : null) },
  totalDebt: { label: () => "Total debt", read: (L, x) => (x.debtOk ? L.totalDebt : null) },
  totalAssets: { label: () => "Total assets", read: (L) => L.totalAssets },
  equity: { label: (c) => c?.equityLabel || "Shareholders’ equity", read: (L) => L.stockholdersEquity },
  // Banks
  nii: { label: () => "Net interest income", read: (L) => L.netInterestIncome },
  provision: { label: () => "Credit-loss provision", read: (L) => L.provisionForCreditLosses },
  loans: { label: () => "Loans held for investment", read: (L) => L.loansHeldForInvestment },
  deposits: { label: () => "Deposits", read: (L) => L.deposits },
  // Insurers and managed care
  premiums: { label: () => "Premiums earned", read: (L) => L.premiumsEarned },
  invInc: { label: () => "Investment income", read: (L) => L.investmentIncome },
  investmentsTotal: { label: () => "Investments (total)", read: (L) => L.investmentsTotal },
  // REITs
  realEstate: { label: () => "Real estate (gross)", read: (L) => L.realEstateGross },
};

const OPERATING = ["revenue", "opIncome", "netIncome", "cashFromOps", "capex", "dividendsPaidAbs", "buybacksAbs", "shares", "totalDebt", "equity"];
const INSURER = ["revenue", "premiums", "invInc", "netIncome", "cashFromOps", "dividendsPaidAbs", "buybacksAbs", "shares", "investmentsTotal", "equity"];
// Which rows lead the page for each of the record's row sets. Every list is a subset of the
// record's set of the same name.
export const TEAR_SETS = {
  general: OPERATING, utility: OPERATING, assetLight: OPERATING, consumer: OPERATING, capital: OPERATING, retail: OPERATING,
  financial: ["revenue", "nii", "provision", "netIncome", "dividendsPaidAbs", "buybacksAbs", "shares", "loans", "deposits", "equity"],
  insurer: INSURER,
  lifeInsurer: INSURER,
  fee: ["revenue", "pretax", "netIncome", "shares", "totalAssets", "equity"],
  managedCare: ["revenue", "premiums", "pretax", "netIncome", "shares", "totalAssets", "equity"],
  reit: ["revenue", "netIncome", "cashOps", "dividendsPaidAbs", "shares", "realEstate", "totalAssets", "totalDebt", "equity"],
};

// A plain count, formatted as the record formats its share row.
export const fmtCount = (v) => {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e8) return `${Math.round(v / 1e6)}M`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  return `${Math.round(v / 1e3)}K`;
};

// → { years, setKey, rows: [{ key, label, first, last, values, bars: [{ none } | { h, b, neg, text }] }] }
// `first` and `last` are the formatted first and latest fiscal-year cells ("—" where the year
// has no figure); bar heights `h` and offsets `b` are percentages of the row's own range.
export function tearSheetRows(company, { minYears = 3 } = {}) {
  const empty = { years: [], setKey: null, rows: [] };
  const hist = (company?.history || []).filter((h) => h?.lines?.revenue != null);
  if (hist.length < minYears) return empty;
  const setKey = recordSetKey(company);
  const keys = TEAR_SETS[setKey] || TEAR_SETS.general;
  const ccy = company.currency || "USD";
  const ctx = {
    company,
    oiOk: oiReliable(company),
    debtOk: debtReliable(company.lines || {}) && debtReliable(company.ttm?.lines || {}),
  };

  // The record's share basis: split factors over the same columns (fiscal years, then TTM).
  const cols = hist.map((h) => h.lines);
  if (company.ttm?.lines) cols.push(company.ttm.lines);
  const fac = splitFactorsByFy(cols.map((L, i) => ({ fy: i, shares: L?.sharesDiluted > 0 ? L.sharesDiluted : null, revenue: L?.revenue, dividendsPaid: L?.dividendsPaid, totalAssets: L?.totalAssets })));
  const lines = hist.map((h, i) => {
    const f = fac.get(i) ?? 1;
    return h.lines.sharesDiluted != null && f !== 1 ? { ...h.lines, sharesDiluted: h.lines.sharesDiluted * f } : h.lines;
  });

  const rows = [];
  for (const key of keys) {
    const def = TEAR_ROWS[key];
    const values = lines.map((L) => {
      const v = def.read(L, ctx);
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    });
    const have = values.filter((v) => v != null);
    // A row earns its place with a figure in the latest fiscal year (the column the sheet prints
    // in bold) and at least three years in all; anything thinner is left to the record below.
    if (values[values.length - 1] == null || have.length < 3 || have.every((v) => v === 0)) continue;
    const fmt = (v) => (v == null ? "—" : def.count ? fmtCount(v) : fmtMoney(v, ccy));
    // Bars on a zero baseline: a loss year hangs below the line rather than standing as a bar.
    // Where a row has both signs the line keeps 3% clear of either edge, so the smaller side
    // always has room for its sliver and no bar leaves the cell.
    const lo = Math.min(0, ...have), hi = Math.max(0, ...have), range = hi - lo || 1;
    const pct = (n) => Math.round(n * 1000) / 10;
    let zero = pct((0 - lo) / range);
    if (lo < 0 && hi > 0) zero = Math.min(97, Math.max(3, zero));
    rows.push({
      key,
      label: def.label(company),
      first: fmt(values[0]),
      last: fmt(values[values.length - 1]),
      values,
      zero,
      hasNeg: lo < 0,
      bars: values.map((v) => {
        if (v == null) return { none: true };
        if (v === 0) return { h: 0, b: zero, neg: false, text: fmt(v) };
        // A sliver of a year still shows: at least 3% tall, growing away from the zero line.
        const room = v > 0 ? 100 - zero : zero;
        const h = Math.min(room, Math.max(3, pct(Math.abs(v) / range)));
        return { h, b: v > 0 ? zero : Math.round((zero - h) * 10) / 10, neg: v < 0, text: fmt(v) };
      }),
    });
  }
  return { years: hist.map((h) => h.fy), setKey, rows };
}
