// The screener's rules: the figures it can test, the ready-made screens, and how a screen is matched,
// written into a link and read from typed words. Nothing here reads the data files, so the page's own
// script runs the same code the build does. How each figure is computed is in screen.mjs.

// unit: pct (0.12 prints 12%), pts (a change in points of a percentage), x (times), years, count, money.
const m = (key, group, label, unit, help, words = "") => ({ key, group, label, unit, help, words });
export const METRICS = [
  m("rev", "Size", "Revenue", "money", "Trailing year, in dollars", "sales|size"),
  m("ni", "Size", "Net income", "money", "Trailing year, in dollars", "profit|earnings"),
  m("oe", "Size", "Owner earnings", "money", "Operating cash less maintenance capex and stock pay, trailing year, in dollars"),
  m("assets", "Size", "Total assets", "money", "Latest balance sheet, in dollars", "assets"),

  m("gq", "Growth", "Revenue growth, quarter", "pct", "Latest quarter against the same quarter a year before", "quarterly growth|quarter growth|quarterly revenue growth"),
  m("accel", "Growth", "Growth change, quarter", "pts", "The latest quarter's growth less the growth of the quarter before it", "acceleration|growth acceleration"),
  m("g1", "Growth", "Revenue growth, year", "pct", "Last four quarters against the four before; the last two fiscal years where quarters are not filed", "growth|revenue growth|sales growth"),
  m("g5", "Growth", "Revenue growth, 5 years", "pct", "Annual rate over five fiscal years", "five year growth|5 year growth|5y growth"),
  m("streak", "Growth", "Years of growth in a row", "years", "Fiscal years of rising revenue, ending at the latest", "growth streak"),

  m("gm", "Margins", "Gross margin", "pct", "Trailing year"),
  m("om", "Margins", "Operating margin", "pct", "Trailing year", "margin"),
  m("omq", "Margins", "Operating margin, quarter", "pct", "Latest quarter", "quarterly margin|quarterly operating margin"),
  m("dom", "Margins", "Operating margin change", "pts", "Latest quarter against the same quarter a year before", "margin change|margin expansion"),
  m("omMed", "Margins", "Operating margin, median", "pct", "Median over the record, up to ten years; three needed", "median margin|median operating margin"),
  m("nmq", "Margins", "Net margin, quarter", "pct", "Latest quarter's net income over its revenue", "quarterly net margin"),
  m("nmqAgo", "Margins", "Net margin, year-ago quarter", "pct", "The same quarter a year before"),

  m("roic", "Returns", "Return on invested capital", "pct", "After tax, trailing year", "roic|return on capital"),
  m("roicMed", "Returns", "Return on capital, median", "pct", "Median over the record, up to ten years; three needed", "median roic"),
  m("roe", "Returns", "Return on equity", "pct", "Trailing year net income over equity", "roe"),

  m("oem", "Cash", "Owner earnings margin", "pct", "Owner earnings over revenue, trailing year", "owner margin"),
  m("conv", "Cash", "Cash from each dollar of profit", "x", "Operating cash over net income, last three fiscal years added up", "cash conversion"),
  m("capex", "Cash", "Capital spending", "pct", "Share of revenue, trailing year", "capex|capex share"),
  m("rd", "Cash", "Research and development", "pct", "Share of revenue, latest fiscal year", "r&d|research"),
  m("sbc", "Cash", "Stock pay", "pct", "Share of revenue, trailing year", "stock comp|sbc|stock compensation"),

  m("netCash", "Balance sheet", "Net cash", "pct", "Cash and short-term investments less debt, as a share of assets; negative is net debt", "net cash share"),
  m("debtYears", "Balance sheet", "Net debt, years of operating income", "x", "Zero where cash covers the debt", "leverage|net debt"),
  m("cover", "Balance sheet", "Interest cover", "x", "Operating income over interest, trailing year; 100 at most", "interest coverage|coverage"),
  m("cur", "Balance sheet", "Current ratio", "x", "Current assets over current liabilities"),
  m("due", "Balance sheet", "Debt due within a year, against cash", "x", "From the latest annual report's debt schedule", "debt due"),

  m("payout", "Owners", "Paid out of owner earnings", "pct", "Dividends, and buybacks beyond stock pay, latest fiscal year", "payout"),
  m("shares", "Owners", "Share count, yearly change", "pct", "Diluted, adjusted for splits, over three fiscal years", "share count|dilution|shares"),
  m("divYears", "Owners", "Years of dividends in a row", "years", "Ending at the latest fiscal year, up to ten", "dividend years|dividends"),
  m("profitYears", "Owners", "Profitable years in a row", "years", "Ending at the latest fiscal year, up to ten", "profitable years"),

  m("cust", "Concentration", "Largest customer", "pct", "Share of revenue, where the annual report names one", "customer concentration|top customer"),
];
export const GROUPS = [...new Set(METRICS.map((x) => x.group))];
export const metricOf = new Map(METRICS.map((x) => [x.key, x]));

export const POOLS = [["US", "United States"], ["ADR", "Foreign, listed in the US"], ["JP", "Japan"], ["EU", "Europe"]];

// A screen: { f: [[key, min|null, max|null]], pool, sector, industry, clean, sort, dir }. `clean` leaves
// out companies on any of the flag registers.
const s = (id, name, about, f, sort, more = {}) => ({ id, name, about, f, sort, dir: -1, ...more });
export const PRESETS = [
  s("compounders", "High returns, still growing", "Good returns on capital for years, and sales rising now", [["roicMed", 0.15, null], ["roic", 0.15, null], ["g1", 0.08, null], ["profitYears", 5, null], ["rev", 1e8, null]], "roic"),
  s("speeding-up", "Growth speeding up", "Sales growing faster than a quarter ago, at a wider margin than a year ago", [["gq", 0.1, null], ["accel", 0.03, null], ["dom", 0.01, null], ["omq", 0, null], ["rev", 1e8, null]], "accel"),
  s("back-to-profit", "Back to profit", "A loss in this quarter last year, a profit now, on higher sales", [["nmqAgo", null, -0.01], ["nmq", 0.01, 1], ["omq", 0, null], ["gq", 0, null], ["rev", 1e8, null]], "nmq"),
  s("margins-widening", "Margins widening", "Three to twenty points wider than a year ago, on higher sales, at a business that was profitable before", [["dom", 0.03, 0.2], ["omq", 0.1, null], ["omMed", 0.03, null], ["gq", 0.03, null], ["rev", 1e8, null]], "dom"),
  s("cash-machines", "Cash machines", "A fifth of sales left for owners after upkeep and stock pay", [["oem", 0.2, null], ["conv", 1, null], ["profitYears", 5, null], ["rev", 1e8, null]], "oem"),
  s("shrinking", "Fewer shares every year", "Share count falling by 3% a year or more, paid for out of profit", [["shares", null, -0.03], ["profitYears", 5, null], ["oem", 0.05, null], ["rev", 1e8, null]], "shares", { dir: 1 }),
  s("fortress", "No net debt, growing", "More cash than debt, profitable, and sales up a tenth or more", [["netCash", 0.1, null], ["g1", 0.1, null], ["om", 0.1, null], ["profitYears", 3, null], ["rev", 1e8, null]], "g1"),
  s("dividend", "Dividends with room", "Ten years of dividends and profits, with less than 70% of owner earnings paid out", [["divYears", 10, null], ["profitYears", 10, null], ["payout", 0.01, 0.7], ["g5", 0.03, null], ["rev", 5e8, null]], "g5"),
  s("small-and-good", "Small and very profitable", "Under a billion dollars of sales, with high returns and little debt", [["rev", 5e7, 1e9], ["roic", 0.15, null], ["om", 0.15, null], ["debtYears", null, 1], ["profitYears", 5, null]], "roic"),
  s("squeezed", "Debt coming due", "More debt due within a year than cash on hand, and profit under twice the interest bill", [["due", 1, null], ["cover", null, 2], ["rev", 1e8, null]], "due"),
  s("one-customer", "Leaning on one customer", "A single customer brings in 30% of sales or more", [["cust", 0.3, null], ["rev", 5e7, null]], "cust"),
  s("diluting", "Paying in shares", "Stock pay above a tenth of sales, and the share count still rising", [["sbc", 0.1, null], ["shares", 0.02, null], ["rev", 1e8, null]], "sbc"),
];

const has = (v) => typeof v === "number" && Number.isFinite(v);
export const within = (v, [, lo, hi]) => has(v) && (lo == null || v >= lo) && (hi == null || v <= hi);
// The figures alone: every filter's figure known and inside its bounds.
export const passes = (vals, f) => f.every((x) => within(vals[x[0]], x));
export function inScope(row, screen) {
  return (!screen.pool || row.pool === screen.pool) && (!screen.sector || row.sector === screen.sector)
    && (!screen.industry || row.industry === screen.industry) && (!screen.clean || !row.flags);
}

// The company's figures as they stood before the first report it filed on or after `since`: null where
// it has filed none. moves: [[filed, { key: before }], ...], oldest first, a figure that did not change
// left out and one that could not be read then held as null.
export function before(row, since) {
  const move = row.moves?.find((x) => x[0] >= since);
  return move ? { filed: move[0], vals: { ...row.v, ...move[1] } } : null;
}
// What the reports filed since a day changed for a screen. A company is new to it only where every
// figure tested was known before and at least one missed: a figure read for the first time is news
// about the record, not about the business.
export function changed(row, screen, since) {
  if (!row.moves?.length || !inScope(row, screen) || !screen.f.length) return null;
  const b = before(row, since);
  if (!b || !screen.f.every((x) => has(b.vals[x[0]]) && has(row.v[x[0]]))) return null;
  const was = passes(b.vals, screen.f), is = passes(row.v, screen.f);
  if (was === is) return null;
  // The figures that crossed their bound: what let it in, or what put it out.
  const by = screen.f.filter((x) => within(row.v[x[0]], x) !== within(b.vals[x[0]], x)).map((x) => [x[0], b.vals[x[0]], row.v[x[0]]]);
  return { way: is ? "in" : "out", filed: b.filed, by };
}
export function run(rows, screen) {
  return rows.filter((r) => inScope(r, screen) && passes(r.v, screen.f));
}
export function order(rows, key, dir) {
  const at = key === "name" ? (r) => r.name.toLowerCase() : key === "filed" ? (r) => r.filed || null : (r) => r.v[key] ?? null;
  return [...rows].sort((a, b) => {
    const x = at(a), y = at(b);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * dir || (b.v.rev ?? 0) - (a.v.rev ?? 0);
  });
}

// ---- figures as words ----
const trim = (x, d) => x.toFixed(d).replace(/\.0+$/, "");
export function show(key, v) {
  if (!has(v)) return "—";
  const u = metricOf.get(key)?.unit, minus = v < 0 ? "−" : "", a = Math.abs(v);
  if (u === "pct") return `${minus}${(a * 100).toFixed(a >= 1 ? 0 : 1)}%`;
  if (u === "pts") return `${v > 0 ? "+" : minus}${(a * 100).toFixed(1)} pts`;
  if (u === "x") return key === "cover" && a >= 100 ? (v > 0 ? "100×+" : "−100×+") : `${minus}${a.toFixed(a >= 10 ? 0 : 1)}×`;
  if (u === "money") {
    for (const [n, w] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]]) if (a >= n * 0.9995) return `${minus}$${a / n >= 100 ? Math.round(a / n) : (a / n).toFixed(1)}${w}`;
    return `${minus}$${Math.round(a / 1e3)}K`;
  }
  return String(Math.round(v));
}
// A bound as the reader types it: 15 for 15%, 250 for $250 million.
export const SCALE = { pct: 100, pts: 100, money: 1e-6, x: 1, years: 1 };
export const UNIT = { pct: "%", pts: "pts", money: "$M", x: "×", years: "yrs" };
export const typed = (key, v) => (v == null ? "" : String(Number((v * SCALE[metricOf.get(key).unit]).toPrecision(6))));
export const untyped = (key, t) => { const n = parseFloat(String(t).replace(/[,$%×]/g, "").replace("−", "-")); return Number.isFinite(n) ? n / SCALE[metricOf.get(key).unit] : null; };
const bound = (key, v) => { const u = metricOf.get(key).unit; return u === "years" ? String(v) : u === "money" ? show(key, v).replace(".0", "") : u === "x" ? `${trim(v, 2)}×` : `${v < 0 ? "−" : ""}${trim(Math.abs(v) * 100, 1)}${u === "pct" ? "%" : " pts"}`; };
export function say([key, lo, hi]) {
  const name = metricOf.get(key).label;
  return lo != null && hi != null ? `${name} ${bound(key, lo)} to ${bound(key, hi)}` : lo != null ? `${name} at least ${bound(key, lo)}` : hi != null ? `${name} at most ${bound(key, hi)}` : name;
}

// ---- a screen as a link ----
export function toQuery(sc) {
  const q = new URLSearchParams();
  for (const [k, lo, hi] of sc.f) q.append(k, `${typed(k, lo)}..${typed(k, hi)}`);
  for (const k of ["pool", "sector", "industry"]) if (sc[k]) q.set(k, sc[k]);
  if (sc.clean) q.set("clean", "1");
  if (sc.sort) q.set("sort", `${sc.dir > 0 ? "" : "-"}${sc.sort}`);
  return q.toString();
}
export function fromQuery(text) {
  const q = new URLSearchParams(text), sc = { f: [], sort: "rev", dir: -1 };
  for (const [k, v] of q) {
    if (!metricOf.has(k) || sc.f.some((x) => x[0] === k)) continue;
    const [lo, hi] = v.split("..");
    sc.f.push([k, untyped(k, lo), hi == null ? null : untyped(k, hi)]);
  }
  for (const k of ["pool", "sector", "industry"]) if (q.get(k)) sc[k] = q.get(k);
  if (q.get("clean")) sc.clean = true;
  const by = q.get("sort");
  if (by && (metricOf.has(by.replace("-", "")) || /^-?(name|filed)$/.test(by))) { sc.sort = by.replace("-", ""); sc.dir = by[0] === "-" ? -1 : 1; }
  return sc;
}
export const same = (a, b) => toQuery({ ...a, sort: null }) === toQuery({ ...b, sort: null });

// ---- a screen typed as words ----
// "roic over 15%, revenue growth > 10, software, no debt". Each comma-separated part is a figure with a
// bound, or the name of a sector, an industry or a market. A part that is neither is handed back, so
// nothing typed is dropped silently.
const plain = (t) => t.toLowerCase().replace(/[^a-z0-9&.\- ]/g, " ").replace(/\s+/g, " ").trim();
const NAMES = METRICS.flatMap((x) => [x.label, ...(x.words ? x.words.split("|") : [])].map((w) => [plain(w), x.key])).sort((a, b) => b[0].length - a[0].length);
const FIXED = [
  [/^(no|zero|without)( net)? debt$|^net cash$/, () => ({ f: ["netCash", 0, null] })],
  [/^profitable$/, () => ({ f: ["ni", 0, null] })],
  [/^(buying back shares|shrinking share count)$/, () => ({ f: ["shares", null, -0.005] })],
  [/^(pays|paying)( a)? dividends?$/, () => ({ f: ["divYears", 1, null] })],
  [/^no( red)? flags$|^unflagged$/, () => ({ clean: true })],
  [/^(us|usa|united states|american)$/, () => ({ pool: "US" })],
  [/^(japan|japanese)$/, () => ({ pool: "JP" })],
  [/^(europe|european)$/, () => ({ pool: "EU" })],
  [/^(foreign|adrs?)$/, () => ({ pool: "ADR" })],
];
const BIG = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 };
const NUM = String.raw`\$?\s*([-−]?[\d,]*\.?\d+)\s*(%|×|x|pts|points|percent|years|yrs|thousand|million|billion|trillion|bn|mm|k|m|b|t)?`;
const value = (key, n, unit) => {
  const x = parseFloat(n.replace(/,/g, "").replace("−", "-")), u = metricOf.get(key).unit;
  if (u === "money") return x * (BIG[unit] ?? (Math.abs(x) >= 1e5 ? 1 : 1e6));
  return u === "pct" || u === "pts" ? x / 100 : x;
};
export function parse(text, { sectors = [], industries = [] } = {}) {
  const out = { f: [], left: [] };
  // A comma inside a number is not a break between two parts.
  for (const raw of text.toLowerCase().split(/\s*(?:,(?!\d{3})|;|\band\b)\s*/).filter(Boolean)) {
    const part = raw.trim(), words = plain(part);
    const fixed = FIXED.find(([re]) => re.test(words));
    if (fixed) { const got = fixed[1](); if (got.f) out.f.push(got.f); else Object.assign(out, got); continue; }
    const two = part.match(new RegExp(`^(.+?)\\s+(?:between|from)?\\s*${NUM}\\s*(?:to|-|–)\\s*${NUM}$`));
    const one = part.match(new RegExp(`^(.+?)\\s*(>=|<=|>|<|≥|≤|=|\\b(?:is |of )?(?:at least|at most|over|above|under|below|more than|less than|greater than|min|max)\\b)\\s*${NUM}\\s*(\\+|or more|or less)?$`))
      || part.match(new RegExp(`^(.+?)\\s+()${NUM}\\s*(\\+|or more|or less)?$`));
    const got = two || one, name = got && plain(got[1]);
    const key = got && NAMES.find(([w]) => w === name)?.[1];
    if (key && two) { const u = two[3] || two[5]; const a = value(key, two[2], u), b = value(key, two[4], two[5] || two[3]); out.f.push([key, Math.min(a, b), Math.max(a, b)]); continue; }
    if (key) {
      const v = value(key, one[3], one[4]), most = /<|≤|most|under|below|less|max/.test(one[2] + (one[5] || ""));
      out.f.push(most ? [key, null, v] : [key, v, null]);
      continue;
    }
    if (words.length >= 3) {
      const ind = industries.find((x) => plain(x) === words), sec = sectors.find((x) => plain(x) === words) || (!ind && sectors.find((x) => plain(x).startsWith(words)));
      const near = !ind && !sec && industries.filter((x) => plain(x).includes(words));
      if (ind || near?.length === 1) { out.industry = ind || near[0]; continue; }
      if (sec) { out.sector = sec; continue; }
    }
    out.left.push(raw);
  }
  // The same figure twice is one filter with both bounds.
  const f = new Map();
  for (const [k, lo, hi] of out.f) { const x = f.get(k) || [k, null, null]; f.set(k, [k, lo ?? x[1], hi ?? x[2]]); }
  return { ...out, f: [...f.values()] };
}
