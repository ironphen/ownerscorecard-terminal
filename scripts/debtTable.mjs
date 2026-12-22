// When the debt falls due, from the maturity table in the filing's own debt note.
//
// The flattened text (debtMaturity.mjs) loses the table's columns, so it finds few schedules and can
// take one part of the debt for the whole. Here the table is read as a table: the years down the side
// or across the top, any number of columns. What proves a schedule is the balance sheet: the years
// and what follows them must come to the company's total debt. That settles which column is the
// whole, which unit the table is in, and that it is not the deposits, the leases or the receivables.

const YEAR = /^(?:(?:fiscal|calendar)\s+(?:year\s+)?|(?:for\s+the\s+)?(?:fiscal\s+)?years?\s+end(?:ing|ed)\s+(?:\w+\s+\d{1,2},?\s+)?|fy\s?|\w+\s+\d{1,2},\s+|due\s+in\s+)?(20[2-4]\d)(?:\s*\(\w{1,3}\))*\s*:?$/i;
const LATER = /^(?:years?\s+)?(?:thereafter|(?:and\s+)?(?:later|beyond|subsequent)(?:\s+years)?|(?:after|beyond)\s+(?:fiscal\s+)?(?:five\s+years|20[2-4]\d)|due\s+after.*|20[2-4]\d\s*(?:\+|(?:-|–|to|through)\s*(?:20[2-9]\d|thereafter|beyond)|(?:and|&)\s+(?:thereafter|beyond|after|later|subsequent)(?:\s+years)?)|20[2-4]\d\s*\/\s*thereafter)(?:\s*\(\w{1,3}\))*\s*:?$/i;
const DEBT = /\bdebt|notes?\b|borrowing|indebtedness|\bloans? payable|principal (?:payment|repayment|maturit)|mortgages? payable|credit facilit|debenture|maturities of/i;
const OTHER = /\bleases?\b|\bpension|\bbenefit|amortization (?:expense|of (?:intangible|acquired))|purchase (?:obligation|commitment)|\bdeposits?\b|certificates? of deposit|financing receivables|loans? (?:held|receivable)|policyholder|investment securities|fixed maturit|available[- ]for[- ]sale|unconsolidated|joint venture|interest (?:payments|expense)\b|including interest/i;
const NONE = /^(?:\$\s*)?(?:—|–|-|--|nil)$/;

const amount = (x) => {
  const s = String(x ?? "").replace(/(\S)\s*\((?:[a-z]|\d{1,2})\)\s*$/i, "$1").trim();
  if (NONE.test(s)) return 0;
  const m = s.match(/^(\()?\s*\$?\s*(\()?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*\)?$/);
  if (!m) return null;
  const v = Number(m[3].replace(/,/g, "") + (m[4] || ""));
  return m[1] || m[2] ? -v : v;
};
const cells = (r) => r.map((x) => String(x ?? "").trim()).filter((x) => x && x !== "$" && x !== ")" && x !== "%");

// Every run of figures a table sets against the years ahead: { label, years: [amount], later }.
function runsOf(rows, first) {
  const out = [];
  const R = rows.map(cells);
  // Years down the side. A year with nothing due may be left out of the list; it is nothing here.
  for (let i = 0; i < R.length; i++) {
    const start = Number(R[i][0]?.match(YEAR)?.[1]);
    if (!(start >= first && start <= first + 3) || YEAR.test(R[i - 1]?.[0] || "")) continue;
    const lines = [], later = [];
    let j = i, width = 0, seen = 0;
    for (; j < R.length; j++) {
      const y = Number(R[j][0]?.match(YEAR)?.[1]);
      if (y >= first + lines.length && y <= first + 15) {
        while (lines.length < y - first) lines.push(null);
        lines.push(R[j].slice(1).map(amount).filter((x) => x != null));
        width = Math.max(width, lines.at(-1).length); seen++;
      } else if (LATER.test(R[j][0] || "")) { later.push(R[j].slice(1).map(amount).filter((x) => x != null)); j++; break; }
      else if (R[j].length) break;
    }
    const at = i;
    i = j - 1;
    if (seen + later.length < 3 || !width) continue;
    // A row with fewer figures than the rest cannot be set in its columns.
    if ([...lines, ...later].some((r) => r && r.length !== width)) continue;
    const head = R.slice(Math.max(0, at - 3), at).flat().join(" ");
    while (lines.length < 5) lines.push(null);
    const col = (f) => ({ years: lines.map((r) => (r ? f(r) : 0)), later: later[0] ? f(later[0]) : null });
    for (let k = 0; k < width; k++) out.push({ label: head, ...col((r) => r[k]) });
    if (width > 1) out.push({ label: head, joined: true, ...col((r) => r.reduce((x, y) => x + y, 0)) });
  }
  // Years across the top.
  for (let i = 0; i < R.length; i++) {
    const at = R[i].findIndex((x) => Number(x.match(YEAR)?.[1]) === first);
    if (at < 0 || at > 3 || YEAR.test(R[i][at - 1] || "")) continue;
    let n = 1;
    while (Number(R[i][at + n]?.match(YEAR)?.[1]) === first + n) n++;
    if (n < 4) continue;
    const rest = R[i].slice(at + n), hasLater = LATER.test(rest[0] || "");
    const lead = R[i].slice(0, at).some((x) => /^total/i.test(x)) ? 1 : 0;
    const need = lead + n + (hasLater ? 1 : 0);
    for (const r of R.slice(i + 1)) {
      const figs = r.map(amount);
      let from = figs.findIndex((x) => x != null);
      // Under a list of the notes, the total row carries the average rate in front of its figures.
      const rated = from === 2 && /\btotal\b/i.test(r[0]) && /%$/.test(r[1]);
      if (from < 0 || (from > 1 && !rated)) continue;
      const v = figs.slice(from);
      if (v.length < need || v.slice(0, need).some((x) => x == null)) continue;
      const row = v.slice(lead);
      out.push({ label: from ? r[0] : "", years: row.slice(0, n), later: hasLater ? row[n] : null, total: lead ? v[0] : row[need - lead] ?? null });
    }
  }
  return out;
}

// "$508 million in 2026, $1,281 million in 2027 ... and $2,343 million thereafter"; or "in 2026 and in
// the four succeeding years are $1.3 billion, $1.3 billion, ... and $2.4 billion, respectively".
const SUM = String.raw`(\$\s?[\d,]+(?:\.\d+)?\s*(?:million|billion|thousand)?|none|zero)`;
const dollars = (x) => {
  const m = x.match(/([\d,]+(?:\.\d+)?)\s*(million|billion|thousand)?/);
  return m ? Number(m[1].replace(/,/g, "")) * ({ million: 1e6, billion: 1e9, thousand: 1e3 }[m[2]] || 1) : 0;
};
function toldIn(x, first) {
  for (const s of x.split(/(?<=\.)\s+(?=[A-Z])/)) {
    if (!/matur|repay|principal|due/i.test(s) || !DEBT.test(s) || OTHER.test(s) || s.length > 700) continue;
    const by = {};
    for (const m of s.matchAll(new RegExp(`${SUM}(?:\\s+(?:is|are|will be|becomes?|matur\\w+|due|payable|of|principal|debt|in|during|for))*\\s+(?:fiscal\\s+(?:year\\s+)?)?(20[2-4]\\d)\\b`, "gi"))) by[m[2]] ??= dollars(m[1]);
    const years = Object.keys(by).map(Number).sort();
    const after = s.match(new RegExp(`${SUM}\\s+(?:is\\s+|are\\s+|due\\s+|maturing\\s+|in\\s+)*(?:thereafter|in\\s+later\\s+years|after\\s+20[2-4]\\d|beyond)`, "i")) || s.match(new RegExp(`thereafter,?\\s+(?:is\\s+|are\\s+)?${SUM}`, "i"));
    if (years.length >= 3 && years[0] >= first && years.at(-1) < first + 12) {
      const n = Math.max(5, years.at(-1) - first + 1);
      return { years: Array.from({ length: n }, (_, i) => by[first + i] || 0), later: after ? dollars(after[1]) : null, words: true };
    }
    const list = s.match(/(20[2-4]\d)\s+and\s+(?:in\s+)?(?:each\s+of\s+)?the\s+(?:next\s+)?(?:4|four)\s+(?:succeeding|following|subsequent)\s+(?:fiscal\s+)?years\b/i);
    const all = [...s.matchAll(new RegExp(SUM, "gi"))].map((m) => dollars(m[1]));
    if (list && Number(list[1]) === first && all.length === 5) return { years: all, later: null, words: true };
  }
  return null;
}

// The company's own total row, under a caption that says the table is all of its long-term debt: such
// a table may leave out commercial paper, so it may come to less than the balance sheet's debt.
const WHOLE = /(?:maturities|payments|repayments)\b[^.]{0,60}\b(?:long[- ]term debt|(?:our|total|outstanding|consolidated)\s+(?:debt|borrowings|indebtedness))\b/i;
const PART = /senior notes|term loan|mortgage|convertible|excluding|parent|subsidiar|credit facilit|revolv|securiti[sz]/i;
export const WHOLE_FLOOR = 0.6;

// blocks: the filing (filingBlocks.mjs). debt: total debt in dollars. Returns the schedule in $ millions,
// shaped as extractDebtMaturity's, or null.
export const TIES = 0.1;
export function debtTable(blocks, periodEnd, debt) {
  if (!(debt > 0) || !periodEnd) return null;
  const end = Number(periodEnd.slice(0, 4)), found = [];
  blocks.forEach((b, i) => {
    if (b.k !== "t") {
      for (const first of [end + 1, end]) {
        const r = b.x && b.x.includes(String(first)) ? toldIn(b.x, first) : null;
        if (!r) continue;
        const sum = r.years.reduce((a, x) => a + x, 0) + (r.later || 0), off = Math.abs(sum - debt) / debt;
        if (off <= TIES) found.push({ ...r, unit: 1, off, first, sum });
        else if (r.later == null && WHOLE.test(b.x) && !PART.test(b.x) && sum < debt && sum > 0.1 * debt) found.push({ ...r, unit: 1, off: 1 + off, first, sum, near: true });
        break;
      }
      return;
    }
    if (b.rows.length > 60) return;
    const near = [];
    for (let j = i - 1; j >= 0 && j >= i - 4 && near.length < 3; j--) { if (blocks[j].k === "t") break; near.unshift(blocks[j].x); }
    const last = near.at(-1) || "", said = `${near.slice(-2).join(" ")}`;
    // A January year end is fiscal 2025 to some and 2026 to others: the first year follows the table.
    for (const first of [end + 1, end]) {
      const runs = runsOf(b.rows, first), tied = [];
      for (const r of runs) {
        const about = `${last} ${r.label}`.replace(/(?:including|and)\s+(?:finance|capital)\s+leases?(?:\s+obligations?)?/gi, "");
        if (OTHER.test(about) || !DEBT.test(`${said} ${r.label}`)) continue;
        if (r.years.some((x) => x == null || x < 0) || r.later < 0) continue;
        const sum = r.years.reduce((a, x) => a + x, 0) + (r.later || 0);
        if (!(sum > 0) || r.years.filter((x) => x > 0).length + (r.later > 0 ? 1 : 0) < 2) continue;
        for (const unit of [1, 1e3, 1e6, 1e9]) {
          const off = Math.abs(sum * unit - debt) / debt;
          const totals = r.total != null && Math.abs(r.total - sum) <= 0.02 * sum;
          if (r.total != null && !totals) continue;
          if (off > (r.joined ? 0.03 : TIES)) {
            const whole = !r.joined && r.later != null && WHOLE.test(last) && !PART.test(last) && !(r.label && !/total|debt$/i.test(r.label) && r.total != null);
            if (!whole || sum * unit > debt || sum * unit < WHOLE_FLOOR * debt) continue;
            tied.push({ ...r, unit, off: 1 + off, first, sum });
          } else tied.push({ ...r, unit, off, first, sum });
        }
      }
      // Several columns can come near the debt: principal, and principal net of the costs of issuing it.
      if (tied.length) found.push(tied.sort((x, y) => y.sum * y.unit - x.sum * x.unit)[0]);
      if (runs.length) break;
    }
  });
  if (!found.length) return null;
  const r = found.sort((a, b) => a.off - b.off)[0], m = (x) => Math.round((x * r.unit) / 1e3) / 1e3;
  const years = r.years.slice(0, 5), beyond = r.years.slice(5).reduce((a, x) => a + x, 0) + (r.later || 0);
  const schedule = years.map((x, i) => ({ year: r.first + i, amount: m(x) }));
  const peak = schedule.slice().sort((a, b) => b.amount - a.amount)[0], two = schedule[0].amount + schedule[1].amount;
  return {
    layout: "T", basis: "balance-sheet", schedule, thereafter: r.near ? null : m(beyond), fiveYearOnly: !!r.near, total: m(r.sum), declaredTotal: null,
    dueNextYear: schedule[0].amount, within2yr: two, within2pct: Math.round((two / m(r.sum)) * 100), peakYear: peak.year, peakAmount: peak.amount,
  };
}
