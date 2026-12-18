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

// The company as the record table reads it: the early rows joined in front of the window. Only
// rows strictly older than the window's first year join, so a stale early block can never
// duplicate or reorder a year.
export function recordCompany(company) {
  const early = Array.isArray(company?.historyEarly) ? company.historyEarly : [];
  if (!early.length) return company;
  const first = (company.history || [])[0]?.fy;
  const before = early.filter((h) => h?.lines && (first == null || Number(h.fy) < Number(first)));
  return before.length ? { ...company, history: [...before, ...(company.history || [])] } : company;
}
