// deepHistory.mjs — a record table that reaches further back than the ten-year window.
//
// Every record carries ten fiscal years in `history`, and the whole library is defined on that
// window: the ten-year medians, the owner-earnings sums, the durability strips, the audits. A few
// records are deepened by request (Take-Two to twenty years, 2026-12-18). Their extra years are
// read by the same fetcher code and pass the same per-year gates as the window, then ride beside
// it in `historyEarly`, oldest first. Only the record table joins the two (recordCompany), so a
// deeper record never moves a ten-year figure anywhere else on the site.

export const HISTORY_WINDOW = 10;

// Ticker → how many fiscal years the fetcher reads. XBRL begins in 2009 (fiscal years ending in
// 2008 for the earliest filers), so a twenty-year read reaches as far back as the source goes.
export const DEEP_HISTORY = { TTWO: 20 };

export function historyDepth(ticker) {
  return DEEP_HISTORY[String(ticker || "").toUpperCase()] || HISTORY_WINDOW;
}

// Moves every row older than the window into rec.historyEarly. A ten-year record is untouched.
export function splitDeepHistory(rec) {
  const h = Array.isArray(rec?.history) ? rec.history : [];
  if (h.length <= HISTORY_WINDOW) { delete rec.historyEarly; return rec; }
  rec.historyEarly = h.slice(0, h.length - HISTORY_WINDOW);
  rec.history = h.slice(-HISTORY_WINDOW);
  return rec;
}

// Rows strictly older than `first`, oldest first. A block that overlaps what follows it can never
// duplicate or reorder a year: the fresher source always wins the overlap.
const olderThan = (rows, first) =>
  (Array.isArray(rows) ? rows : [])
    .filter((h) => h?.lines && h.fy != null && (first == null || Number(h.fy) < Number(first)))
    .sort((a, b) => Number(a.fy) - Number(b.fy));

// The company as the record table reads it: the fetched early rows joined in front of the window,
// then any hand-transcribed pre-XBRL years (src/data/historyPreXbrl.json) in front of those.
export function recordCompany(company, preXbrl = null) {
  if (!company) return company;
  const window = company.history || [];
  const early = olderThan(company.historyEarly, window[0]?.fy);
  const fetched = [...early, ...window];
  const preRows = preXbrl?.companies?.[String(company.ticker || "").toUpperCase()];
  // Transcribed years join only where they meet the fetched record: a record still read ten years
  // deep (before its first deep refresh) must not show 2007 and 2008 beside 2017 with a hole between.
  let pre = olderThan(preRows, fetched[0]?.fy).map(({ fy, lines }) => ({ fy, lines, preXbrl: true }));
  if (pre.length && fetched.length && Number(fetched[0].fy) - Number(pre[pre.length - 1].fy) > 1) pre = [];
  if (!early.length && !pre.length) return company;
  return { ...company, history: [...pre, ...fetched] };
}
