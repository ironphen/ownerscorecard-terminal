// recordSummary.mjs: the record table's summary columns (components/TenYear.astro), the fold-out
// that sits between the latest fiscal year and the TTM so the freshest twelve months read against
// what the record has done.
//
// Each row picks one reading by what it is:
//   g   a level or a flow (revenue, owner earnings, receivables, shares): the compound annual rate
//       from the year N before the latest fiscal year to the latest fiscal year
//   a   a ratio (margins, returns, payout): the plain mean of the latest N fiscal years
//   ax  a multiple (coverage, current ratio): the same mean, printed as a multiple
//   t   a flow whose sum is the fact (buybacks, acquisitions, cash-flow legs): the latest N years added
//   t0  as t, where a blank year means none (a goodwill write-down)
//
// Every window ends on the latest fiscal year, never the TTM. A year counts only where the record's
// own cell printed a figure, so the summary cannot show what the table withholds. A windowed cell
// needs its whole window (both endpoints for a rate, every year for a mean or total); the full-record
// column takes what the record has, and a rate there says its span where the series starts late.

export const WINDOW_YEARS = [3, 5, 10];

// The windows a record supports. fys: the record's fiscal years, ascending (TTM excluded).
export function summaryWindows(fys) {
  if (!fys.length) return [];
  const span = fys[fys.length - 1] - fys[0];
  if (span < 2) return [];
  const out = WINDOW_YEARS.filter((n) => n < span).map((n) => ({ n, full: false, label: `${n}-yr` }));
  out.push({ n: span, full: true, label: `${span}-yr` });
  return out;
}

// points: [{ fy, v }] for the years whose cell printed, ascending. fys: the record's fiscal years.
// Returns null (no figure), { nm: true } (a rate with an endpoint at or below zero), or
// { value, yrs, count, from, to }.
export function summarize(points, mode, win, fys) {
  if (!win || !fys.length) return null;
  const lastFy = fys[fys.length - 1];
  const lo = win.full ? -Infinity : lastFy - win.n; // windowed mean or total: the latest N fiscal years
  const pts = points.filter((p) => p.v != null && Number.isFinite(p.v));
  if (mode === "t0") {
    // A blank year is a year with none, so the total stands wherever the record covers the window.
    const covered = fys.filter((fy) => fy > lo).length;
    if (!win.full && covered !== win.n) return null;
    const total = pts.filter((p) => p.fy > lo).reduce((a, p) => a + p.v, 0);
    return { value: total, count: covered, from: win.full ? fys[0] : lo + 1, to: lastFy };
  }
  if (!pts.length) return null;
  const end = pts[pts.length - 1];
  if (end.fy !== lastFy) return null; // every reading runs up to the latest fiscal year
  if (mode === "g") {
    const start = win.full ? pts[0] : pts.find((p) => p.fy === lastFy - win.n);
    if (!start || start === end) return null;
    const yrs = end.fy - start.fy;
    if (yrs < 2) return null;
    if (!(start.v > 0) || !(end.v > 0)) return { nm: true, from: start.fy, to: end.fy };
    return { value: Math.pow(end.v / start.v, 1 / yrs) - 1, yrs, from: start.fy, to: end.fy };
  }
  const inWin = pts.filter((p) => p.fy > lo);
  if (win.full) { if (inWin.length < 3) return null; }
  else if (inWin.length !== win.n) return null;
  const sum = inWin.reduce((a, p) => a + p.v, 0);
  return { value: mode === "t" ? sum : sum / inWin.length, count: inWin.length, from: inWin[0].fy, to: lastFy };
}

export const pctSigned = (r) => `${r >= 0 ? "+" : "−"}${Math.abs(r * 100).toFixed(1)}%`;
export const pctPlain = (r) => `${r < 0 ? "−" : ""}${Math.abs(r * 100).toFixed(1)}%`;
