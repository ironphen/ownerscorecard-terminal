// The last four quarters, each against the same quarter a year before: the honest comparison for a
// seasonal business. A fourth quarter is in the series only where the pipeline could derive it.
const DAY = 86400000;
const num = (v) => typeof v === "number" && Number.isFinite(v);
const over = (a, b) => (num(a) && num(b) && b > 0 ? a / b : null);

export function recentQuarters(company, n = 4) {
  const s = (company?.quarterly?.series || []).filter((e) => e?.end && num(e.revenue)).sort((a, b) => (a.end < b.end ? -1 : 1));
  const rows = s.map((q) => {
    const ago = s.find((e) => { const gap = (Date.parse(q.end) - Date.parse(e.end)) / DAY; return gap > 350 && gap < 380; });
    if (!ago) return null;
    return {
      end: q.end, revenue: q.revenue, netIncome: num(q.netIncome) ? q.netIncome : null, netIncomeAgo: num(ago.netIncome) ? ago.netIncome : null,
      growth: ago.revenue > 0 ? q.revenue / ago.revenue - 1 : null,
      margin: over(q.operatingIncome, q.revenue), marginAgo: over(ago.operatingIncome, ago.revenue),
    };
  }).filter(Boolean).slice(-n);
  // One quarter alone is the vital signs' toggle; this table is for the run of them. A report older than
  // the last annual one has nothing recent to say.
  return rows.length >= 2 && rows[rows.length - 1].end >= String(company.periodEnd || "") ? rows : [];
}
