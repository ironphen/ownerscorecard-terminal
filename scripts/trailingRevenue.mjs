// The trailing twelve months and the quarters of revenue, read under the element that won the year.
//
// The annual top line is settled by more than a tag chain (the identity on the face of the statement,
// the below-cost repair, a bank's two halves). The quarters used to walk the chain alone, so at 118
// companies they read another element: Archer-Daniels' trailing revenue was its $25B of contract
// revenue beside an $80B year, SoFi's a sixth of its year, Sunoco's twice it (2026-12-22). Here an
// element speaks for the quarters only if its own latest year is the year on record.
const DAY = 86400000;
const gap = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.abs(b);

// One element's spans, the latest filing winning each: { "start|end": { start, end, dur, val, filed,
// was } }, where `was` is the figure as first filed.
function spansOf(facts, tag) {
  const out = {};
  for (const u of facts?.facts?.["us-gaap"]?.[tag]?.units?.USD || []) {
    if (!u.start || !u.end || !/^10-[KQ]/.test(u.form || "")) continue;
    // A quarterly report has no year of its own: a year tagged in one is a table's (Comfort Systems').
    if (gap(u.start, u.end) > 349 && !u.form.startsWith("10-K")) continue;
    const k = u.start + "|" + u.end, filed = u.filed || "", o = out[k];
    if (!o) out[k] = { start: u.start, end: u.end, dur: gap(u.start, u.end), val: u.val, filed, was: { val: u.val, filed } };
    else {
      if (filed > o.filed) { o.val = u.val; o.filed = filed; }
      if (filed < o.was.filed) o.was = { val: u.val, filed };
    }
  }
  return out;
}

// Two elements that only add up to the top line together (a bank's net interest and noninterest income).
function summed(a, b) {
  const out = {};
  for (const k in a) if (b[k]) out[k] = { ...a[k], val: a[k].val + b[k].val, was: { val: a[k].was.val + b[k].was.val }, filed: a[k].filed > b[k].filed ? a[k].filed : b[k].filed };
  return out;
}

const isYear = (s) => s.dur >= 350 && s.dur <= 380;
const isQuarter = (s) => s.dur >= 80 && s.dur <= 100;

// Prior full year plus this year to date less the same months a year ago, all from one element. Where
// a later report restated those months (a business sold since), the year is on the old footing and the
// months on the new, and there is no trailing figure: Honeywell's would have added the two companies.
function trailing(spans, year) {
  const all = Object.values(spans);
  const after = all.filter((s) => gap(year.end, s.end) > 14 && Math.abs(gap(year.end, s.start)) <= 15);
  if (!after.length) return { val: year.val, asOf: year.end, isFY: true };
  const end = after.reduce((m, s) => (s.end > m ? s.end : m), "");
  const cur = after.filter((s) => s.end === end).sort((a, b) => b.dur - a.dur)[0];
  const ago = all.filter((s) => Math.abs(gap(s.end, cur.end) - 365) <= 20 && Math.abs(s.dur - cur.dur) <= 25).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0];
  return ago && near(ago.val, ago.was.val, 0.05) ? { val: year.val + cur.val - ago.val, asOf: cur.end, isFY: false } : null;
}

// The quarters by end date. A fourth quarter is the year less its first nine months, and it stands
// only where the year's four quarters then make the year: after a business is sold the year is
// restated and the nine months are not, and the remainder is no quarter at all.
function quartersOf(spans) {
  const all = Object.values(spans), out = {};
  // A year's total tagged on its last quarter (NiSource, 2025) is not that quarter.
  const wholeYear = (s) => all.some((y) => isYear(y) && y.end === s.end && s.val > 0 && s.val === y.val);
  for (const s of all) if (isQuarter(s) && !wholeYear(s) && (!out[s.end] || s.filed > out[s.end].filed)) out[s.end] = s;
  for (const y of all.filter(isYear)) {
    if (out[y.end]) continue;
    const nine = all.filter((s) => s.start === y.start && gap(s.end, y.end) >= 80 && gap(s.end, y.end) <= 100).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0];
    if (!nine) continue;
    const val = y.val - nine.val;
    const first = Object.values(out).filter((q) => q.end > y.start && q.end < y.end);
    if (val < 0 || val > y.val) continue;
    if (first.length === 3 && !near(first.reduce((a, q) => a + q.val, 0) + val, y.val, 0.03)) continue;
    out[y.end] = { end: y.end, val, filed: y.filed };
  }
  return out;
}

// A filer sometimes moves its quarters to another element between one report and the next. The new
// element carries on the old one's series where the spans both hold are the same figure, never else.
function carriesOn(spans, other, year) {
  const shared = Object.keys(other).filter((k) => spans[k] && gap(spans[k].end, year.end) < 400);
  return shared.length > 0 && shared.every((k) => near(other[k].val, spans[k].val, 0.001));
}

// facts: the company's facts. year: { val, end }, the latest annual top line on record. tags: the
// elements to try, the company's own chain first. pairs: two-element sums to try after them.
// Returns { ttm, quarters } or null where no element of the quarters makes the year on record.
export function revenueTrail(facts, year, tags, pairs = []) {
  if (!year?.end || !(year.val > 0)) return null;
  const every = [
    ...[...new Set(tags)].map((t) => spansOf(facts, t)),
    ...pairs.map(([a, b]) => summed(spansOf(facts, a), spansOf(facts, b))),
  ].filter((s) => Object.keys(s).length);
  const isRecord = (s) => Object.values(s).some((x) => isYear(x) && Math.abs(gap(x.end, year.end)) <= 14 && near(x.val, year.val, 0.005));
  const spans = Object.assign({}, ...every.filter(isRecord).reverse());
  if (!Object.keys(spans).length) return null;
  for (const o of every) if (!isRecord(o) && carriesOn(spans, o, year)) for (const k in o) spans[k] ??= o[k];
  const q = quartersOf(spans);
  return { ttm: trailing(spans, year), quarters: Object.fromEntries(Object.entries(q).map(([end, s]) => [end, s.val])) };
}

// Do a set of quarters make the year they belong to? Null where four are not on hand.
export function quartersMakeYear(quarters, year) {
  const ends = Object.keys(quarters || {}).filter((e) => quarters[e] != null && gap(e, year.end) >= -5 && gap(e, year.end) < 340);
  if (ends.length !== 4 || !(year?.val > 0)) return null;
  return near(ends.reduce((a, e) => a + quarters[e], 0), year.val, 0.03);
}

// What the record ships. `chain` is the old reading by tag order alone, { ttm, quarters }: it stands
// where no element makes the year but its own four quarters do (a mortgage trust's top line is put
// together from several), and otherwise the page has the fiscal year, which is right and dated.
export function recordTrail(facts, year, tags, pairs, chain) {
  const own = revenueTrail(facts, year, tags, pairs);
  if (!year?.end || !(year.val > 0)) return chain;
  if (!own) return quartersMakeYear(chain.quarters, year) ? chain : { ttm: null, quarters: {} };
  // The other trailing lines run to the chain's date; an element that stopped short of it cannot
  // stand beside them under one date.
  const short = own.ttm && chain.ttm?.asOf && gap(own.ttm.asOf, chain.ttm.asOf) > 14;
  return { ttm: short ? null : own.ttm, quarters: own.quarters };
}
