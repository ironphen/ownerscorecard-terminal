// What a new annual or quarterly report changes on the company's own record: a first loss, a
// margin at a ten-year high, a dividend that stopped. Pure functions over a fundamentals row and the
// wire's figures for the filing. Every sentence is a count or a comparison of filed numbers. Nothing
// is said when the record and the filing's own figures disagree.
import { topLineRevenue, operatingMargin, revenueIsScale, oiReliable } from "./fundamentals.mjs";

const DAY = 86400000;
const ms = (iso) => Date.parse(iso + "T00:00:00Z");
const near = (a, b, tol = 0.02) => a != null && b != null && Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

// "$63.6 billion", "$105 million": figures the way a headline prints them.
export function moneyWords(v) {
  if (v == null || !Number.isFinite(v)) return null;
  const a = Math.abs(v), s = v < 0 ? "-$" : "$";
  const f = (x) => (x >= 100 ? Math.round(x).toLocaleString("en-US") : x.toFixed(1).replace(/\.0$/, ""));
  // 999.95 million rounds to a thousand million: promote it before printing.
  if (a >= 999.5e9) return `${s}${(a / 1e12).toFixed(2)} trillion`;
  if (a >= 999.5e6) return `${s}${f(a / 1e9)} billion`;
  if (a >= 1e6) return `${s}${f(a / 1e6)} million`;
  return `${s}${(Math.round(a / 1e3) * 1e3).toLocaleString("en-US")}`;
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const countWord = (n) => WORDS[n] ?? String(n);
const pct = (x) => `${Math.abs(x) >= 10 ? Math.round(Math.abs(x)) : Math.abs(x).toFixed(1).replace(/\.0$/, "")}%`;
const ptsPct = (m) => `${(m * 100).toFixed(1)}%`;

// "up 12%", "down 4.1%", "level". A change too large to mean much as a percentage prints as from/to.
export function movePhrase({ yoy, cur, prior }) {
  if (Math.abs(yoy) < 0.5) return "level";
  if (yoy > 400) return `up from ${moneyWords(prior)}`;
  return `${yoy > 0 ? "up" : "down"} ${pct(yoy)}`;
}

// How many years, ending the year before the latest, satisfy the test without a break.
function runBefore(rows, read, test) {
  let n = 0;
  for (let i = rows.length - 2; i >= 0; i--) {
    const v = read(rows[i], rows[i - 1]);
    if (v == null || !test(v)) break;
    n++;
  }
  return n;
}

// The unbroken run of fiscal years ending at the latest. A gap in the record ends it: "first loss
// since" cannot be said across a year nobody read.
export function consecutiveYears(company) {
  const h = [...(company?.history || [])].filter((y) => y?.fy != null && y.lines).sort((a, b) => a.fy - b.fy);
  let i = h.length - 1;
  while (i > 0 && h[i].fy - h[i - 1].fy === 1) i--;
  return h.slice(Math.max(0, i));
}

// The facts of one annual report, strongest first: { key, weight, text, tail, metric }.
//   text: the predicate a headline takes after the company's name
//   tail: the same fact as a sentence for the line below
export function annualFacts(company, perf) {
  const rows = consecutiveYears(company);
  if (rows.length < 5) return [];
  const last = rows[rows.length - 1], prev = rows[rows.length - 2];
  const since = rows[0].fy, n = rows.length;
  const rev = (y) => (y ? topLineRevenue(y.lines, company) : null);
  const ni = (y) => y?.lines?.netIncome ?? null;
  const out = [];
  const add = (key, weight, text, tail, metric) => out.push({ key, weight, text, tail, metric });

  const niNow = ni(last), niPrev = ni(prev);
  const allNi = rows.every((y) => ni(y) != null);
  if (niNow != null && niPrev != null) {
    if (niNow < 0) {
      const profits = runBefore(rows, ni, (v) => v > 0);
      if (allNi && profits === n - 1) add("firstLoss", 60, `posts its first annual loss since at least ${since}`, `The net loss of ${moneyWords(-niNow)} is the first in the ${countWord(n)} years on record.`, "netIncome");
      else if (profits >= 3) add("firstLoss", 45, `posts its first annual loss in ${countWord(profits + 1)} years`, `Net loss of ${moneyWords(-niNow)}, after ${countWord(profits)} profitable years.`, "netIncome");
      else if (profits > 0) add("loss", 30, `swings to an annual loss of ${moneyWords(-niNow)}`, `Net loss of ${moneyWords(-niNow)}, against a profit of ${moneyWords(niPrev)} the year before.`, "netIncome");
      else {
        const losses = runBefore(rows, ni, (v) => v < 0);
        add("lossAgain", 10, `loses ${moneyWords(-niNow)}, its ${ord(losses + 1)} annual loss in a row`, `Net loss of ${moneyWords(-niNow)}, the ${ord(losses + 1)} in a row.`, "netIncome");
      }
    } else if (niNow > 0) {
      const losses = runBefore(rows, ni, (v) => v < 0);
      if (losses >= 1) add("backToProfit", losses >= 2 ? 45 : 30, losses >= 2 ? `returns to profit after ${countWord(losses)} years of losses` : `returns to profit`, `Net income of ${moneyWords(niNow)}, against a loss of ${moneyWords(-niPrev)} the year before.`, "netIncome");
      else if (niPrev > 0 && niNow >= 2 * niPrev) add("profitDoubled", 30, `annual profit ${niNow >= 3 * niPrev ? `climbs to ${moneyWords(niNow)} from ${moneyWords(niPrev)}` : `more than doubles to ${moneyWords(niNow)}`}`, `Net income was ${moneyWords(niNow)}, against ${moneyWords(niPrev)} the year before.`, "netIncome");
      else if (niPrev > 0 && niNow <= niPrev / 2) add("profitHalved", 38, `annual profit falls ${pct((1 - niNow / niPrev) * 100)} to ${moneyWords(niNow)}`, `Net income was ${moneyWords(niNow)}, against ${moneyWords(niPrev)} the year before.`, "netIncome");
    }
  }

  const r = rev(last), rp = rev(prev);
  if (r > 0 && rp > 0) {
    const g = (r / rp - 1) * 100;
    const grew = runBefore(rows, (y, p) => (p && rev(p) > 0 && rev(y) != null ? rev(y) - rev(p) : null), (d) => d > 0);
    const fell = runBefore(rows, (y, p) => (p && rev(p) > 0 && rev(y) != null ? rev(y) - rev(p) : null), (d) => d < 0);
    if (g <= -1 && grew >= 4) add("firstDecline", 38, `annual revenue falls for the first time in ${countWord(grew + 1)} years`, `Revenue of ${moneyWords(r)} was ${pct(g)} lower, after ${countWord(grew)} years of growth.`, "revenue");
    else if (g <= -1 && fell >= 2) add("declineAgain", 30, `annual revenue falls for a ${ord(fell + 1)} year running`, `Revenue of ${moneyWords(r)} was ${pct(g)} lower.`, "revenue");
    if (g >= 25) add("revenueJump", Math.min(45, 25 + g / 5), `annual revenue ${g > 400 ? `reaches ${moneyWords(r)}, from ${moneyWords(rp)}` : `jumps ${pct(g)} to ${moneyWords(r)}`}`, `Revenue was ${moneyWords(r)}, against ${moneyWords(rp)} the year before.`, "revenue");
    if (g <= -20) add("revenueDrop", 36, `annual revenue drops ${pct(g)} to ${moneyWords(r)}`, `Revenue was ${moneyWords(r)}, against ${moneyWords(rp)} the year before.`, "revenue");
    if (g >= 1 && rows.every((y) => rev(y) != null) && rows.slice(0, -1).every((y) => rev(y) < r) && n >= 8)
      add("recordRevenue", grew === n - 2 ? 16 : 12, grew === n - 2 ? `annual revenue rises for the ${ord(grew + 1)} year running, to ${moneyWords(r)}` : `annual revenue reaches ${moneyWords(r)}, the most on its record`, grew === n - 2 ? `Revenue has grown in every year since ${since}.` : `Revenue of ${moneyWords(r)} is the highest since at least ${since}.`, "revenue");
  }

  // The operating line as the filing itself states it.
  if (perf?.oi && perf.oi.cur > 0 && perf.oi.yoy <= -15) add("operatingDrop", 27, `annual operating income falls ${pct(perf.oi.yoy)} to ${moneyWords(perf.oi.cur)}`, `Operating income was ${moneyWords(perf.oi.cur)}, against ${moneyWords(perf.oi.prior)} the year before.`, "operatingIncome");
  else if (perf?.oi && perf.oi.cur > 0 && perf.oi.yoy >= 25 && perf.oi.yoy <= 400) add("operatingJump", 20, `annual operating income rises ${pct(perf.oi.yoy)} to ${moneyWords(perf.oi.cur)}`, `Operating income was ${moneyWords(perf.oi.cur)}, against ${moneyWords(perf.oi.prior)} the year before.`, "operatingIncome");

  // Margins only where revenue is a scale the margin can rest on (not a biotech's grant income) and
  // the operating line is the business's own (fundamentals.mjs holds both tests).
  if (oiReliable(company) && rows.every((y) => revenueIsScale(y.lines) && operatingMargin(y.lines) != null) && n >= 8) {
    const m = rows.map((y) => operatingMargin(y.lines));
    const now = m[m.length - 1], rest = m.slice(0, -1);
    const hi = Math.max(...rest), lo = Math.min(...rest);
    if (now > hi + 0.005) add("marginHigh", 28, `operating margin hits ${ptsPct(now)}, the widest since at least ${since}`, `The operating margin of ${ptsPct(now)} is the widest on a record that starts in ${since}. The previous high was ${ptsPct(hi)}.`, "margin");
    else if (now < lo - 0.005) add("marginLow", 34, now < 0 ? `runs its largest operating loss, against sales, since at least ${since}` : `operating margin slips to ${ptsPct(now)}, the thinnest since at least ${since}`, `The operating margin of ${ptsPct(now)} is the thinnest on a record that starts in ${since}. The previous low was ${ptsPct(lo)}.`, "margin");
  }

  const div = (y) => (y?.lines?.dividendsPaid != null ? Math.abs(y.lines.dividendsPaid) : null);
  const dNow = div(last), dPrev = div(prev);
  // A dividend that is missing from the filing is unread, never stopped: only a filed zero counts.
  if (dNow === 0 && dPrev > 0) add("dividendStopped", 45, `pays no dividend for the first time in ${countWord(runBefore(rows, div, (v) => v > 0) + 1)} years`, `It paid ${moneyWords(dPrev)} the year before.`, "dividends");

  const sh = (y) => y?.lines?.sharesDiluted ?? null;
  const shrink = rows.every((y) => sh(y) > 0) ? runBefore([...rows, last], (y, p) => (p ? sh(y) / sh(p) - 1 : null), (d) => d < 0 && d > -0.3) : 0;
  if (shrink >= 5) {
    const base = rows[rows.length - 1 - shrink];
    add("sharesDown", 8, `cuts its share count for the ${ord(shrink)} year running`, `Diluted shares are down ${pct((sh(last) / sh(base) - 1) * 100)} since ${base.fy}, falling every year.`, "shares");
  }
  return out.sort((a, b) => b.weight - a.weight);
}

export function ord(n) {
  const W = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  if (W[n]) return W[n];
  const t = n % 100, s = n % 10;
  return `${n}${t > 10 && t < 14 ? "th" : s === 1 ? "st" : s === 2 ? "nd" : s === 3 ? "rd" : "th"}`;
}

// The facts of one quarterly report: the filing's own year-over-year figures, and where the quarter
// stands among the last eight.
export function quarterFacts(company, perf) {
  const out = [];
  const { rev, oi, basis } = perf;
  const span = basis === "ytd" ? "year-to-date" : "quarterly";
  const add = (key, weight, text, tail, metric) => out.push({ key, weight, text, tail, metric });
  if (oi && oi.cur < 0) add("quarterLoss", 45, `swings to ${basis === "ytd" ? "a year-to-date" : "a quarterly"} operating loss of ${moneyWords(-oi.cur)}`, `It earned ${moneyWords(oi.prior)} from operations in the same period a year earlier.`, "operatingIncome");
  if (rev && Math.abs(rev.yoy) >= 20) {
    const up = rev.yoy > 0;
    add(up ? "revenueJump" : "revenueDrop", Math.min(45, 25 + Math.abs(rev.yoy) / 5), `${span} revenue ${rev.yoy > 400 ? `reaches ${moneyWords(rev.cur)}, from ${moneyWords(rev.prior)}` : `${up ? "jumps" : "drops"} ${pct(rev.yoy)} to ${moneyWords(rev.cur)}`}`, `Revenue was ${moneyWords(rev.cur)}, against ${moneyWords(rev.prior)} a year earlier.`, "revenue");
  }
  if (oi && oi.cur > 0 && Math.abs(oi.yoy) >= 20) {
    const up = oi.yoy > 0;
    add(up ? "profitJump" : "profitDrop", up ? 24 : 32, `${span} operating income ${oi.yoy > 400 ? `reaches ${moneyWords(oi.cur)}, from ${moneyWords(oi.prior)}` : `${up ? "rises" : "falls"} ${pct(oi.yoy)} to ${moneyWords(oi.cur)}`}`, `Operating income was ${moneyWords(oi.cur)}, against ${moneyWords(oi.prior)} a year earlier.`, "operatingIncome");
  }
  const s = quarterSeries(company, perf);
  if (s && s.length >= 8 && rev && s.every((q) => q.revenue != null)) {
    const cur = s[s.length - 1].revenue;
    if (s.slice(0, -1).every((q) => q.revenue < cur)) add("quarterHigh", 8, `${span} revenue reaches ${moneyWords(cur)}, the most in ${countWord(s.length)} quarters`, `Revenue was the highest of the last ${countWord(s.length)} quarters.`, "revenue");
  }
  return out.sort((a, b) => b.weight - a.weight);
}

// The stored quarters, only when the newest of them is the quarter the filing reports.
export function quarterSeries(company, perf) {
  const s = company?.quarterly?.series || [];
  const tail = s[s.length - 1];
  if (!tail || perf.basis === "ytd" || Math.abs(ms(tail.end) - ms(perf.period)) > 20 * DAY) return null;
  if (perf.rev && !near(tail.revenue, perf.rev.cur)) return null;
  return s.slice(-8);
}

// Does the stored annual record describe the year this 10-K reports, with the same figures?
export function recordAgrees(company, perf) {
  if (!company?.periodEnd || !perf?.period || Math.abs(ms(company.periodEnd) - ms(perf.period)) > 20 * DAY) return false;
  const rows = consecutiveYears(company);
  const last = rows[rows.length - 1];
  return !perf.rev || near(topLineRevenue(last?.lines || {}, company), perf.rev.cur);
}

// Bars behind a headline: the metric it names, year by year or quarter by quarter.
export function chartFor(company, perf, metric) {
  if (perf.basis === "fy") {
    if (!recordAgrees(company, perf)) return null;
    const rows = consecutiveYears(company).slice(-10);
    const read = {
      revenue: (y) => topLineRevenue(y.lines, company),
      netIncome: (y) => y.lines.netIncome,
      margin: (y) => operatingMargin(y.lines),
      dividends: (y) => (y.lines.dividendsPaid != null ? Math.abs(y.lines.dividendsPaid) : null),
      shares: (y) => y.lines.sharesDiluted,
      operatingIncome: (y) => y.lines.operatingIncome,
    }[metric];
    const pts = rows.map((y) => ({ label: String(y.fy), v: read(y) ?? null }));
    return pts.filter((p) => p.v != null).length >= 5 ? { metric, unit: metric === "margin" ? "pct" : metric === "shares" ? "count" : "usd", pts } : null;
  }
  const s = quarterSeries(company, perf);
  const key = metric === "netIncome" ? "netIncome" : metric === "operatingIncome" ? "operatingIncome" : "revenue";
  if (!s || s.filter((q) => q[key] != null).length < 5) return null;
  return { metric: key, unit: "usd", pts: s.map((q) => ({ label: q.end, v: q[key] ?? null })) };
}
export { near, pct };
