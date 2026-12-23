// The rows the page prints for a year's or a quarter's causes: revenue first, then the parts of it,
// then the lines below. The same sentence is never printed twice.
import { fmtMoney } from "./fundamentals.mjs";

// Past a thousand per cent the prior period is a sliver and the ratio says nothing.
export const pctMove = (p) => (p == null ? "" : Math.abs(p) > 1000 ? "n/m" : `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`);
const rate = (v) => `${(v * 100).toFixed(1)}%`;
const key = (s) => String(s).replace(/\W+/g, " ").trim().toLowerCase();

// why: [{ key, label, pct, quote, points?, margin?, span? }], parts: [{ name, change, quote, points? }],
// others: rows already made (segments), set after the parts.
export function causeRows({ why = [], parts = [], others = [] }, currency = "USD") {
  const rows = [], said = new Set();
  // A sentence that opens a list is no cause without the list.
  const add = (r) => { if (/:\s*$/.test(r.quote) && !r.points?.length) return; const k = key(r.quote); if (said.has(k)) return; said.add(k); rows.push(r); };
  const row = (x) => ({
    name: x.margin ? "Gross margin" : x.label,
    move: x.margin ? `${rate(x.margin[0])} to ${rate(x.margin[1])}` : x.span ? `${fmtMoney(x.span[0], currency)} to ${fmtMoney(x.span[1], currency)}` : pctMove(x.pct),
    quote: x.quote, points: x.points,
  });
  why.filter((x) => x.key === "revenue").forEach((x) => add(row(x)));
  parts.forEach((x) => add({ name: x.name, move: `${x.change > 0 ? "+" : "−"}${fmtMoney(Math.abs(x.change), currency)}`, quote: x.quote, points: x.points, part: true }));
  others.forEach(add);
  why.filter((x) => x.key !== "revenue").forEach((x) => add(row(x)));
  return rows;
}
