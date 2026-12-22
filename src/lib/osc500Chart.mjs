// The OSC 500's charts, as SVG text: drawn once at build and again in the reader's browser when a figure
// or a span is picked, by the same function. Values are in the unit they are shown in; null is a gap.

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ESCAPES[c]);

/** Millions of dollars, as a reader says them: $727B, $1.90T, −$4.2B. */
export function money(m, places) {
  if (m == null) return "—";
  const a = Math.abs(m), s = m < 0 ? "−" : "";
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(places ?? 2)}T`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(places ?? (a < 1e4 ? 1 : 0))}B`;
  return `${s}$${Math.round(a)}M`;
}
export const percent = (v, places = 1) => (v == null ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(places)}%`);
export const change = (v) => (v == null ? "—" : `${v < 0 ? "−" : "+"}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.0995 ? 1 : 0)}%`);

function step(span) {
  const p = Math.pow(10, Math.floor(Math.log10(span / 4)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => span / s <= 5);
}

export const LEFT = 58;
const RIGHT = 10, RIGHT_NAMED = 132;

/** series: [{ name, values, color }]; kind: "bars" (one series) or "line". */
export function chart({ labels, series, kind = "bars", unit = "money", width = 1000, height = 320, title }) {
  const L = LEFT, R = series.length > 1 ? RIGHT_NAMED : RIGHT, T = 12, B = 26;
  const W = width - L - R, H = height - T - B, n = labels.length;
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  if (!all.length) return "";
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const by = step(hi - lo || 1);
  lo = Math.floor(lo / by + 1e-9) * by;
  hi = Math.ceil(hi / by - 1e-9) * by;
  const x = (i) => L + ((i + 0.5) / n) * W, y = (v) => T + ((hi - v) / (hi - lo)) * H;
  const say = (v) => (unit === "percent" ? percent(v, 0) : v === 0 ? "$0" : money(v, Math.abs(v) >= 1e6 ? 1 : 0));
  const out = [`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">`];
  for (let k = 0; lo + k * by <= hi + by / 2; k++) {
    const v = Math.abs(lo + k * by) < by / 1e6 ? 0 : lo + k * by, at = y(v).toFixed(1);
    out.push(`<line x1="${L}" x2="${L + W}" y1="${at}" y2="${at}" class="${v === 0 ? "zero" : "grid"}"/>`);
    out.push(`<text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" class="tick" text-anchor="end">${say(v)}</text>`);
  }
  // A year under its first quarter; fewer where they would touch.
  const every = Math.max(1, Math.ceil(44 / ((W / n) * 4)));
  let k = 0;
  labels.forEach((l, i) => {
    if (!l.endsWith("Q1")) return;
    if (k++ % every === 0) out.push(`<text x="${x(i).toFixed(1)}" y="${height - 7}" class="tick" text-anchor="middle">${l.slice(0, 4)}</text>`);
  });
  if (kind === "bars") {
    const w = Math.max(2, Math.min(24, W / n - 2));
    series[0].values.forEach((v, i) => {
      if (v == null) return;
      const top = y(Math.max(v, 0)), h = Math.max(1, Math.abs(y(v) - y(0))), r = Math.min(3, w / 2, h);
      const l = x(i) - w / 2, b = top + h, flat = w - 2 * r;
      const d = v >= 0
        ? `M${l},${b}V${top + r}q0,${-r} ${r},${-r}h${flat}q${r},0 ${r},${r}V${b}z`
        : `M${l},${top}V${b - r}q0,${r} ${r},${r}h${flat}q${r},0 ${r},${-r}V${top}z`;
      out.push(`<path d="${d}" class="bar${i === n - 1 ? " now" : ""}" data-i="${i}"/>`);
    });
  } else {
    const ends = [];
    for (const s of series) {
      let d = "", pen = false;
      s.values.forEach((v, i) => {
        if (v == null) { pen = false; return; }
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      out.push(`<path d="${d}" class="line" style="stroke:${s.color}"/>`);
      const last = s.values[n - 1];
      if (last == null) continue;
      out.push(`<circle cx="${x(n - 1).toFixed(1)}" cy="${y(last).toFixed(1)}" r="4" class="dot" style="fill:${s.color}"/>`);
      ends.push([y(last), s.name]);
    }
    if (series.length > 1) {
      ends.sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < ends.length; i++) ends[i][0] = Math.max(ends[i][0], ends[i - 1][0] + 16);
      for (const [at, name] of ends) out.push(`<text x="${L + W + 8}" y="${(at + 4).toFixed(1)}" class="name">${esc(name)}</text>`);
    }
  }
  out.push(`<line class="cross" y1="${T}" y2="${T + H}" x1="0" x2="0" visibility="hidden"/></svg>`);
  return out.join("");
}

/** Which quarter a pointer is over, and where its middle is, given how far across the drawing it is (0 to 1). */
export function quarterAt(share, n, { width = 1000, named = false } = {}) {
  const W = width - LEFT - (named ? RIGHT_NAMED : RIGHT);
  const i = Math.floor(((share * width - LEFT) / W) * n);
  return i < 0 || i >= n ? null : { i, x: LEFT + ((i + 0.5) / n) * W };
}

/** Four-quarter sums; null until four quarters exist. */
export const trailingYear = (v) => v.map((_, i) => (i < 3 || v.slice(i - 3, i + 1).some((x) => x == null) ? null : v[i] + v[i - 1] + v[i - 2] + v[i - 3]));

export const FIGURES = [
  ["netIncome", "Net income"], ["revenue", "Revenue"], ["margin", "Net margin"], ["operatingCash", "Operating cash flow"],
  ["capex", "Capital spending"], ["free", "Free cash flow"], ["buybacks", "Buybacks"], ["dividends", "Dividends"],
  ["research", "Research"], ["stockComp", "Stock pay"], ["tax", "Income tax"],
  ["growthRevenue", "Revenue growth"], ["growthNetIncome", "Net income growth"],
];
export const NOTES = {
  margin: "Net income over revenue.",
  free: "Operating cash flow less capital spending and stock pay. Banks, brokers and insurers left out.",
  growthRevenue: "Against the same quarter a year before, for this quarter's members only, so a change of members is not counted as growth.",
  growthNetIncome: "Against the same quarter a year before, for this quarter's members only, so a change of members is not counted as growth.",
};
for (const k of ["operatingCash", "capex", "buybacks", "dividends", "research", "stockComp"]) NOTES[k] = "Banks, brokers and insurers left out.";

/** One figure over all quarters, by the quarter or by the trailing year. */
export function figure(d, key, span) {
  const roll = span === "year" ? trailingYear : (v) => v;
  const T = d.totals;
  const over = (a, b) => a.map((v, i) => (v == null || !b[i] ? null : v / b[i]));
  const growth = (pairs) => {
    const now = roll(pairs.map((p) => p[0])), then = roll(pairs.map((p) => p[1]));
    return now.map((v, i) => (v == null || !(then[i] > 0) ? null : v / then[i] - 1));
  };
  if (key === "margin") return { values: over(roll(T.netIncome), roll(T.revenue)), unit: "percent", kind: "line" };
  if (key === "free") return { values: roll(T.operatingCash.map((v, i) => v - T.capex[i] - T.stockComp[i])), unit: "money", kind: "bars" };
  if (key === "growthRevenue") return { values: growth(d.same.revenue), unit: "percent", kind: "bars" };
  if (key === "growthNetIncome") return { values: growth(d.same.netIncome), unit: "percent", kind: "bars" };
  return { values: roll(T[key]), unit: "money", kind: "bars" };
}
