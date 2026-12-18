// tearSheet.mjs — the ten-year rows at the top of a company page.
//
// Filed lines only, drawn as bars: no ratio is derived here, so nothing on the sheet can
// disagree with the record table or the scorecard beneath it. One place to change which lines
// lead the page. A row renders only when at least three years carry the line, and total debt
// only when the captured debt is reliable (the same guard ROIC uses).
import { topLineRevenue, debtReliable, fmtMoney } from "./fundamentals.mjs";

const ROWS = [
  { key: "revenue", label: "Revenue", read: (L, c) => topLineRevenue(L, c) },
  { key: "operatingIncome", label: "Operating income", read: (L) => L.operatingIncome },
  { key: "netIncome", label: "Net income", read: (L) => L.netIncome },
  { key: "cashFromOps", label: "Cash from operations", read: (L) => L.cashFromOps },
  { key: "capex", label: "Capital spending", read: (L) => L.capex },
  { key: "dividendsPaid", label: "Dividends paid", read: (L) => L.dividendsPaid },
  { key: "buybacks", label: "Buybacks", read: (L) => L.buybacks },
  { key: "sharesDiluted", label: "Diluted shares", read: (L) => L.sharesDiluted, count: true },
  { key: "totalDebt", label: "Total debt", read: (L) => (debtReliable(L) ? L.totalDebt : null) },
  { key: "stockholdersEquity", label: "Shareholders' equity", read: (L) => L.stockholdersEquity },
];

const fmtCount = (v) => {
  const a = Math.abs(v);
  return a >= 1e9 ? (v / 1e9).toFixed(2) + "B" : a >= 1e6 ? (v / 1e6).toFixed(0) + "M" : a >= 1e3 ? (v / 1e3).toFixed(0) + "K" : String(v);
};

// → { years: [fy…], rows: [{ key, label, last, change, bars: [{ h, neg, none }] }] }
export function tearSheetRows(company, maxYears = 10) {
  const hist = (company?.history || []).filter((h) => h && h.fy && h.lines).slice(-maxYears);
  if (hist.length < 3) return { years: [], rows: [] };
  const ccy = company.currency || "USD";
  const rows = [];
  for (const r of ROWS) {
    const vals = hist.map((h) => {
      const v = r.read(h.lines, company);
      return typeof v === "number" && isFinite(v) ? v : null;
    });
    const have = vals.filter((v) => v != null);
    if (have.length < 3 || have.every((v) => v === 0)) continue;
    const max = Math.max(...have.map(Math.abs)) || 1;
    const firstIdx = vals.findIndex((v) => v != null);
    const lastIdx = vals.length - 1 - [...vals].reverse().findIndex((v) => v != null);
    const first = vals[firstIdx], last = vals[lastIdx];
    // Change over the span actually on file, stated only when both ends are positive.
    const change = first > 0 && last > 0 && lastIdx > firstIdx ? last / first - 1 : null;
    rows.push({
      key: r.key,
      label: r.label,
      last: r.count ? fmtCount(last) : fmtMoney(last, ccy),
      lastFy: hist[lastIdx].fy,
      change,
      span: hist[lastIdx].fy - hist[firstIdx].fy,
      bars: vals.map((v) => (v == null ? { none: true, h: 0 } : { h: Math.max(4, Math.round((Math.abs(v) / max) * 100)), neg: v < 0 })),
    });
  }
  return { years: hist.map((h) => h.fy), rows };
}
