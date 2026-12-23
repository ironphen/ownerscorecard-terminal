// quarterRead.mjs — why the latest quarter moved, in the filer's own words, from Item 2 of its 10-Q.
//
// The rules that read the year out of a 10-K (filingRead.mjs) are the ones used here. A 10-Q adds two
// traps. It discusses the quarter and the year to date side by side, and some filers compare with the
// quarter before instead of the year before. So each sentence is sorted first: those about the longer
// period, or about the previous quarter, are taken out, and the period words of the rest are put the
// way a 10-K would put them ("for the three months ended" becomes "for the year ended") for the rules
// to read. What is returned is always the sentence as filed.
//
// A cause counts only when the change it states ties to the quarter on record, or when the sentence
// itself says it is about the quarter.

import { blocksOf } from "./filingBlocks.mjs";
import { itemsOf, partsMoved, sentencesOf, whyMoved } from "./filingRead.mjs";

const NTH = "(?:first|second|third|fourth)";
const THREE = "(?:three|3|thirteen|13|fourteen|14|twelve|12|sixteen|16)";
const LONGER = "(?:six|nine|6|9|twenty-six|26|twenty-seven|27|twenty-eight|28|thirty-nine|39|forty|40|thirty-six|36|twenty-four|24)";
const YTD = new RegExp(`\\b${LONGER}[- ](?:months?|weeks?)\\b|\\byear[- ]to[- ]date\\b|\\bfirst (?:half|six|nine|two quarters|three quarters)\\b|\\b(?:six|nine)[- ]month|\\bYTD\\b`, "i");
const QUARTER = new RegExp(`\\b${THREE}(?:[- ](?:months?|weeks?))\\b|\\bquarter(?:ly|s)?\\b|\\bQ[1-4]\\b|\\b${THREE}(?:,)? and (?:the )?${LONGER}[- ](?:months?|weeks?)`, "i");

// "Compared to the second quarter of 2026" in the report on the third: the quarter before, not the year.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function sequential(s, end) {
  if (/\b(?:linked|previous|preceding|sequential(?:ly)?)\b(?:[- ]quarter)?|\bquarter[- ]over[- ]quarter\b|\bprior quarter\b(?! (?:of|last) )/i.test(s)) return true;
  const d = new Date(`${end}T00:00:00Z`);
  // A period end given after the comparison, less than eleven months before this one.
  for (const m of s.matchAll(new RegExp(`\\b(?:compared (?:to|with)|versus|from|vs\\.?|over)\\b[^.;$]{0,60}?\\b(${MONTHS.join("|")}) (\\d{1,2}), (20\\d\\d)`, "gi"))) {
    const gap = (d - Date.UTC(Number(m[3]), MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase()), Number(m[2]))) / 86400000;
    if (gap > 20 && gap < 330) return true;
  }
  // Two quarters named, and not the same one of two years.
  const named = [...s.matchAll(new RegExp(`\\b(${NTH}) (?:fiscal )?quarter\\b`, "gi"))].map((m) => m[1].toLowerCase());
  return new Set(named).size > 1;
}

const PERIOD = "(?:months?|weeks?)(?: periods?)?";
const WORDS = [
  [/ percent\b/gi, "%"],
  // "Compared to the September 2025 quarter, total revenue increased…"
  [/^(?:when )?(?:as )?compared (?:to|with) [^,]{5,70}, ([a-z])/i, "$1"],
  [new RegExp(`\\b${THREE}(?:[- ]${PERIOD})?,? and (?:the )?(?:first )?${LONGER}[- ]${PERIOD}\\b`, "gi"), "year"],
  [new RegExp(`\\b(?:the )?${NTH} (?:fiscal )?quarter(?: of)? and (?:the )?(?:first )?${LONGER}[- ]${PERIOD}(?: of)?(?: fiscal)?(?: year)?\\b`, "gi"), "fiscal"],
  [new RegExp(`\\b${THREE}[- ]${PERIOD}\\b`, "gi"), "year"],
  [new RegExp(`\\b(?:the )?(?:fiscal )?${NTH} (?:fiscal )?quarters?(?: of)?(?: the)?(?: fiscal)?(?: years?)?(?= 20\\d\\d)`, "gi"), "fiscal"],
  [/\bQ[1-4](?= (?:fiscal )?20\d\d)/g, "fiscal"],
  [new RegExp(`\\b(?:the )?(?:fiscal )?${NTH} (?:fiscal )?quarters?(?: of)?(?: the)?(?: fiscal)?(?: years?)?\\b`, "gi"), "fiscal year"],
  [/\b(?:same|corresponding|comparable|comparative|respective) (?:year|quarter|period|quarterly period)s?(?: (?:in|of|from) (?:the )?(?:prior|previous|last|preceding) (?:fiscal )?year| last year| a year ago)?\b/gi, "prior year"],
  [/\b(?:prior|previous|last)[- ]year(?:'s)? (?:quarter|period|year)\b/gi, "prior year"],
  [/\b(?:year[- ]ago) (?:quarter|period|year)\b/gi, "prior year"],
  [/\b(?:current|this|the) (?:fiscal )?quarter\b/gi, "the year"],
  [/\bquarters? ended\b/gi, "year ended"],
  [/\bquarter\b/gi, "year"],
  [/\bquarterly\b/gi, "annual"],
  [/\byear (?:in|of) (?=20\d\d)/gi, "year "],
  [/\b(in|during) (?:the|our|this) year\b(?! ended)/gi, "$1 fiscal year"],
  [/\bthe the\b/gi, "the"],
];
export const asYear = (s) => WORDS.reduce((x, [re, to]) => x.replace(re, to), s).replace(/\s+/g, " ");

// Item 2 of Part I as the 10-K rules expect to see it, and the way back from each sentence to the filing.
function prepared(blocks, end) {
  const it = itemsOf(blocks)["2"];
  let md = it && it[1] - it[0] >= 12 && !/unregistered/i.test(blocks[it[0]].x) ? blocks.slice(it[0] + 1, it[1]) : null;
  if (!md) {
    // No numbered heading, or only Part II's: from the title where there is one, else the whole of Part I.
    const at = blocks.findIndex((b, i) => b.k !== "t" && b.x.length < 200 && /management'?s?\s+(?:financial\s+)?discussion/i.test(b.x) && blocks.slice(i + 1, i + 40).filter((n) => n.k === "p" && n.x.length > 200).length > 3);
    const to = blocks.findIndex((b, i) => i > at + 60 && b.k !== "t" && b.x.length < 200 && /^(?:item\s*[34]\b|quantitative and qualitative disclosures|controls and procedures|part\s+ii\b|item\s*2\W+unregistered)/i.test(b.x));
    md = blocks.slice(at + 1, to < 0 ? blocks.length : to);
  }
  // The item's own heading repeated at the head of each page would cut it short.
  md = md.filter((b) => b.k === "t" || b.x.length > 200 || !/^\W*(?:part\s+[iv]+\W+)?item\s*\d/i.test(b.x));
  const raw = new Map();
  const put = (x) => { const y = asYear(x); if (!raw.has(y)) raw.set(y, x); return y; };
  const out = [{ k: "h", x: "Item 7. Management's Discussion and Analysis" }];
  let longer = false;
  for (const b of md) {
    if (b.k === "t") { out.push(b); continue; }
    if (b.k === "h") {
      if (QUARTER.test(b.x)) longer = false; else if (YTD.test(b.x)) longer = true;
      out.push({ ...b, x: asYear(b.x) });
      continue;
    }
    if (b.lead) { if (QUARTER.test(b.lead)) longer = false; else if (YTD.test(b.lead)) longer = true; }
    let past = false; // a sentence on the longer period carries over to "The increase was due to…"
    const kept = [];
    for (const s of sentencesOf(b.x)) {
      const q = QUARTER.test(s), y = YTD.test(s);
      if (y && !q) past = true; else if (q) past = false;
      else if (past && !/^(?:the|this|these|such) /i.test(s)) past = false;
      if (past || (longer && !q) || sequential(s, end)) continue;
      kept.push(put(s));
    }
    if (!kept.length) continue;
    // Bullets set in one paragraph are split later; each half has to find its way back too.
    for (const part of b.x.split(/\s*[•●▪■◦]\s*/)) put(part.trim());
    out.push({ ...b, x: kept.join(" "), ...(b.lead ? { lead: asYear(b.lead) } : {}) });
  }
  while (out.length < 30) out.push({ k: "p", x: "" });
  out.push({ k: "h", x: "Item 8. Financial Statements" });
  // The breakdowns of revenue stand in the notes, which a 10-Q prints before its discussion.
  const own = new Set(md);
  for (const b of blocks) if (b.k === "t" && !own.has(b)) out.push(b);
  return { blocks: out, raw };
}

const num = (v) => typeof v === "number" && Number.isFinite(v);
// The latest quarter against the same one a year before, from the record's own series.
export function quarterChanges(company, end) {
  const s = company?.quarterly?.series || [], q = s.find((e) => e?.end === end);
  const ago = q && s.find((e) => { const gap = (Date.parse(end) - Date.parse(e.end)) / 86400000; return gap > 350 && gap < 380; });
  if (!ago) return null;
  const out = {};
  for (const k of ["revenue", "operatingIncome", "netIncome"]) if (num(q[k]) && num(ago[k]) && ago[k]) out[k] = { pct: (100 * (q[k] - ago[k])) / Math.abs(ago[k]), delta: q[k] - ago[k], cur: q[k] };
  return Object.keys(out).length ? out : null;
}

// Lam Research sets the September quarter against the June one as well: that is not the year before.
const MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
export function lastQuarter(s, end) {
  const m = s.match(new RegExp(`\\b(?:compared (?:to|with)|versus|from|over) (?:the )?(?:quarter ended )?${MONTH}(?: \\d{1,2},)? (20\\d\\d)(?: quarter)?\\b`, "i"));
  return (!!m && m[1] === end.slice(0, 4)) || /\b(?:compared (?:to|with)|versus|from|over) the (?:prior|previous|preceding|immediately preceding) (?:fiscal )?quarter\b(?!.{0,40}\byear)/i.test(s);
}

// { end, why: [...], parts: [...] } or null when the filing gives no cause that can be checked.
export function readQuarter(html, company, end) {
  const changes = quarterChanges(company, end);
  if (!changes) return null;
  const p = prepared(blocksOf(html), end);
  if (!p) return null;
  const year = Number(end.slice(0, 4));
  const back = (r) => {
    const quote = p.raw.get(r.quote);
    if (!quote) return null;
    const points = r.points?.map((x) => p.raw.get(x) || (asYear(x) === x ? x : null)).filter(Boolean);
    return { ...r, quote, ...(points ? { points } : {}) };
  };
  const why = whyMoved(p.blocks, changes, year, end, company.name).filter((r) => !lastQuarter(p.raw.get(r.quote) || "", end)).filter((r) => r.check === "figure" || QUARTER.test(p.raw.get(r.quote) || "")).map(back).filter(Boolean);
  const parts = why.some((r) => r.key === "revenue") || !changes.revenue ? [] : partsMoved(p.blocks, changes.revenue, year, end).map(back).filter((r) => r && !lastQuarter(r.quote, end));
  return why.length || parts.length ? { end, ...(why.length ? { why } : {}), ...(parts.length ? { parts } : {}) } : null;
}
