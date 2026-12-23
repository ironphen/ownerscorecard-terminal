// filingRead.mjs — three questions put to the annual report, answered in the filer's own words and
// checked against the filed figures:
//
//   whyMoved     why did revenue, margins, costs and cash move this year?   (Item 7)
//   customersOf  who pays the company, and how much of the revenue is it?   (tagged notes facts)
//   afterYearEnd what happened after the balance sheet was struck?          (subsequent-events note)
//
// It reads the document as blocks (filingBlocks.mjs), so a heading is a heading and names the
// subject of the paragraph under it. A sentence ships only when its subject is the company's own
// line, its direction agrees with the record, and any change it states ties to the record. Nothing
// is paraphrased: every string returned is the filer's, whole.

import { blocksOf, factsOf } from "./filingBlocks.mjs";

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";

// ---- sentences ----
// Abbreviations that end in a period without ending a sentence.
const ABBR = /(?:\b(?:Inc|Corp|Co|Ltd|L\.P|LLC|No|Nos|Mr|Ms|Mrs|Dr|St|vs|approx|Jr|Sr|U\.S|U\.K|U\.S\.C|E\.U|N\.V|S\.A|N\.A|i\.e|e\.g|etc|al|Art|Sec|Fig)|\b[A-Z])\.$/;
export function sentencesOf(x) {
  const parts = String(x || "").split(/(?<=[.!?]["')]?)\s+(?=["'(]?[A-Z0-9$•])/);
  const out = [];
  for (const p of parts) {
    if (out.length && ABBR.test(out[out.length - 1])) out[out.length - 1] += ` ${p}`;
    else out.push(p);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

// ---- sections ----
const ITEM = /^(?:part\s+[iv]+\W+)?items?\s*(\d{1,2}[abc]?)\s*(?:[.:|–—-]|\b)/i;
// What a page can print in front of the item on the same line: the running header, a stray footnote
// mark, the reserved Item 6 above it.
const BEFORE_ITEM = /^(?:0(?=item)|table of contents\s+|(?:item\s*6\W*)?\[?reserved\]?\W*(?=item))+/i;
const COMPANY_HEADER = /^[A-Z][A-Z .,&'’-]{3,60}? (?=ITEM \d)/;
// The blocks of each numbered item. A table of contents names every item too, so the longest span wins.
export function itemsOf(blocks) {
  const marks = [];
  blocks.forEach((b, i) => {
    if (b.k === "t") return;
    const head = b.lead && ITEM.test(b.lead) ? b.lead : b.x;
    const m = head.length <= 260 ? ITEM.exec(head.replace(BEFORE_ITEM, "").replace(COMPANY_HEADER, "")) : null;
    // "Item 7 of this report describes…" is a sentence about an item, not its heading.
    if (!m || /\b(?:of this|above|below|see|refer|included|herein)\b/i.test(head)) return;
    // A header repeated on every page of the item is the same item going on.
    if (marks[marks.length - 1]?.item !== m[1].toLowerCase()) marks.push({ item: m[1].toLowerCase(), i });
  });
  const out = {};
  marks.forEach((m, n) => {
    const to = marks[n + 1]?.i ?? blocks.length;
    if (!out[m.item] || to - m.i > out[m.item][1] - out[m.item][0]) out[m.item] = [m.i, to];
  });
  return out;
}
const TALKS_CHANGE = /\b(?:increased?|decreased?|higher|lower|grew|declined?|up|down)\b[^.]*\b(?:compared|due to|driven|reflect|result|attribut|primarily)/i;
const STOP_HEAD = /^(?:reports? of independent registered|item\s*\d|notes to (?:the )?(?:consolidated )?financial|quantitative and qualitative disclosures|consolidated (?:balance sheets?|statements? of (?:consolidated )?(?:income|operations|earnings)))/i;
// The filing's own discussion of its results, or null when this document does not hold it.
export function mdnaBlocks(blocks) {
  const it = itemsOf(blocks)["7"];
  if (it && it[1] - it[0] >= 25) return blocks.slice(it[0], it[1]);
  // No numbered heading in the body: the longest run from the bare title to the auditor's report.
  let best = null;
  blocks.forEach((b, i) => {
    if (b.k === "t" || b.x.length > 160 || !/^management'?s?\s+discussion\s+and\s+analysis/i.test(b.x)) return;
    let j = i + 1;
    while (j < blocks.length && !(blocks[j].k !== "t" && blocks[j].x.length <= 160 && /^(?:report of independent registered|item\s*(?:7a|8)\b|quantitative and qualitative disclosures|consolidated (?:balance sheets?|statements? of (?:income|operations|earnings)))/i.test(blocks[j].x))) j++;
    if (!best || j - i > best[1] - best[0]) best = [i, j];
  });
  if (best && best[1] - best[0] >= 25) return blocks.slice(best[0], best[1]);
  // An annual report bound into the form carries no such title (Exxon, JPMorgan, Chevron): the stretch
  // or stretches between statements, notes and items that talk about what rose and fell, and why.
  let from = 0, count = 0, open = true;
  const runs = [];
  const close = (to) => { if (open && count >= 5) runs.push([from, to]); };
  blocks.forEach((b, i) => {
    if (b.k !== "t" && b.x.length <= 160 && STOP_HEAD.test(b.x)) {
      close(i);
      from = i; count = 0;
      open = !/^(?:notes|item\s*(?:1[abc]?|2|3)\b)/i.test(b.x);
    } else if (b.k === "p" && TALKS_CHANGE.test(b.x)) count++;
  });
  close(blocks.length);
  return runs.length ? runs.flatMap(([a, z]) => blocks.slice(a, z)) : it && it[1] - it[0] >= 12 ? blocks.slice(it[0], it[1]) : null;
}

// ---- why it moved ----
// The lines worth a cause, in the order a reader takes an income statement. `name` is how filers
// write the line; `head` is a heading that makes the line the subject of the paragraph below it.
const line = (key, label, name) => ({ key, label, name, full: new RegExp(`^(?:${name})$`, "i") });
const LINES = [
  line("revenue", "Revenue", "net revenues?|total net revenues?|revenues?|net sales|net sales and revenues?|sales and revenues?|sales|net operating revenues?|operating revenues?|total revenues?|total net sales|revenues?, net|net revenues? and other"),
  line("netInterestIncome", "Net interest income", "net interest income"),
  line("premiumsEarned", "Net premiums earned", "net premiums earned|net earned premiums?|premiums earned|earned premiums?|premiums"),
  line("grossProfit", "Gross profit", "gross profit|gross margin|gross profit and gross margin|gross profit margin|gross margins"),
  line("sgaExpense", "Selling, general & administrative", "selling,? general,? and administrative(?: \\(sg&a\\))?(?: expenses?)?(?: \\(sg&a\\))?|sg&a(?: expenses?)?|general and administrative(?: expenses?)?|selling and administrative(?: expenses?)?"),
  line("researchDevelopment", "Research & development", "research and development(?: \\(r&d\\))?(?: expenses?| costs?)?(?: \\(r&d\\))?|r&d(?: expenses?)?|research,? development,? and engineering(?: expenses?)?|product development(?: expenses?| costs?)?"),
  line("provisionForCreditLosses", "Provision for credit losses", "(?:the )?provision for (?:credit|loan) losses"),
  line("operatingIncome", "Operating income", "operating (?:income|profit) \\(loss\\)|operating income|income from operations|operating profit|operating earnings|operating loss|loss from operations|earnings from operations"),
  line("netIncome", "Net income", "(?:consolidated )?net (?:income ?/? ?\\(loss\\)|earnings ?/? ?\\(loss\\)|\\(loss\\) ?/? ?(?:income|earnings)|(?:income|earnings|loss)(?! ?/? ?\\())(?: (?:attributable|available|applicable) to (?!noncontrolling|non-controlling)[^,.$%]{3,60}?(?= (?:was|were|for|in|of|increased|decreased|declined|grew|rose|fell|improved)\\b|,))?"),
  line("cashFromOps", "Cash from operations", "(?:net )?cash (?:flows? )?(?:provided by|from|generated by|generated from|provided from|used in|provided by \\(used in\\))(?: \\(used in\\))? ?(?:our )?operating activities|operating cash flows?|operating activities|cash flows? from operations"),
];
export const WHY_KEYS = LINES.map((l) => l.key);

const UPN = "increase|growth|improvement|rise";
const DOWNN = "decrease|decline|reduction|drop";
const UPV = "increased|grew|rose|improved|expanded|were higher|was higher|were up|was up|up(?= \\$?\\d)|[\\d.]+% higher";
const DOWNV = "decreased|declined|fell|dropped|were lower|was lower|were down|was down|contracted|down(?= \\$?\\d)|[\\d.]+% lower";
const CAUSE = /(?<!(?:income|loss|earnings|EPS)\)? )\b(?:driven (?:primarily |largely |mainly |principally |predominantly )?by|due (?:primarily |mainly |largely |principally |predominantly )?to|attribut(?:able|ed) (?:primarily |mainly |largely |principally |predominantly )?to|result(?:ed|ing|s)? (?:primarily |mainly |largely |principally |predominantly )?(?:from|of)|as a result of|because of|reflect(?:s|ed|ing)?|led by|caused by|related to|the result of|owing to|on account of|(?:primarily|mainly|principally|largely) from)\b/i;
const FORWARD = /\b(?:we expect|is expected to|are expected to|we anticipate|may|might|could|if we|outlook|we believe that .{0,40}will)\b/i;
// A figure on a basis of the company's own making is not the filed line.
const OWN_BASIS = /\b(?:adjusted|non-gaap|pro forma|constant[- ]currency|organic(?:ally)?|same[- ]store|comparable)\b/i;
// A loss that increased is a result that fell.
const LOSS_NAME = /\b(?:net loss|operating loss|loss from operations)\b(?! \(income\))/i;
const POSS = "(?:our |the company's |(?:share|stock)holders' |total |consolidated |overall |company |reported |the |worldwide |annual |(?:fiscal )?20\\d\\d )*";

// "For the fiscal year ended June 30, 2026, …" in front of the subject.
const LEAD = `^(?:(?:in|during|for) (?:the )?(?:fiscal |year |years |full |twelve |months |ended |of |(?:${MONTHS}) ?|\\d{1,2}, ?|20\\d\\d|52|53|-|weeks? )*,? ?)?(?:we (?:recorded|reported|generated|had|earned) )?`;
// The marks a list item opens with.
const MARK = /^[•·●▪■○◦–—-]\s*/;

const num = (s) => parseFloat(s.replace(/,/g, ""));
const money = (n, unit) => num(n) * (/billion/i.test(unit) ? 1e9 : /million/i.test(unit) ? 1e6 : /thousand/i.test(unit) ? 1e3 : 1);
// A figure with no unit is in the filing's own scale, which is dollars, thousands or millions.
const amounts = (n, unit) => (unit ? [money(n, unit)] : [1, 1e3, 1e6].map((k) => num(n) * k));

// What the sentence states as the change, against what the record computes. "tie" when a stated
// percentage or dollar change agrees, "clash" when changes are stated for the line and none does,
// null when it states none. Only the clause before the cause speaks for the line itself.
export function tieChange(s, chg, moneyOnly = false) {
  const cut = s.search(CAUSE);
  const head = cut > 0 ? s.slice(0, cut) : s;
  let stated = false;
  for (const m of head.matchAll(/(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(?:%|percent\b)(?!\s*(?:of|as a)\b)/g)) {
    stated = true;
    if (!moneyOnly && Math.abs(num(m[1]) - Math.abs(chg.pct)) <= 0.6) return "tie";
  }
  const CHANGE = new RegExp(`(?:\\b(?:by|of|or|${UPV}|${DOWNV})(?: by)?(?: approximately)?(?: a net)?|\\()\\s*\\$\\s*([\\d,]*\\d(?:\\.\\d+)?)\\s*(billion|million|thousand)?`, "gi");
  const CHANGE_FIRST = new RegExp(`\\$\\s*([\\d,]*\\d(?:\\.\\d+)?)\\s*(billion|million|thousand)?(?: year[- ]over[- ]year| net)? (?:${UPN}|${DOWNN})\\b`, "gi");
  for (const m of [...head.matchAll(CHANGE), ...head.matchAll(CHANGE_FIRST)]) {
    stated = true;
    const d = Math.abs(chg.delta);
    if (amounts(m[1], m[2]).some((v) => Math.abs(v - d) <= Math.max(0.03 * d, /billion/i.test(m[2] || "") ? 6e7 : 0))) return "tie";
  }
  if (new RegExp(`\\b(?:${UPV}|${DOWNV}) to (?:approximately )?\\$`, "i").test(head)) stated = true;
  for (const m of head.matchAll(/(?:\bto|was|were|totaled)\s+\$\s*([\d,]*\d(?:\.\d+)?)\s*(billion|million|thousand)?/gi)) {
    if (amounts(m[1], m[2]).some((v) => Math.abs(v - Math.abs(chg.cur)) <= 0.006 * Math.abs(chg.cur))) return "tie";
  }
  return stated ? "clash" : null;
}

// "were $28.44 billion in 2025 compared to $33.66 billion in 2024": no verb, but both years' figures.
const TWO_FIGURES = "\\$([\\d,]*\\d(?:\\.\\d+)?)( billion| million)?[^$]{0,60}?\\b(?:compared (?:to|with)|versus|from) (?:[a-z ]{0,30})?\\$([\\d,]*\\d(?:\\.\\d+)?)( billion| million)?";
const twoFigures = ([a, au, b, bu], chg) => [[a, au, chg.cur], [b, bu, chg.cur - chg.delta]].every(([n, u, v]) => amounts(n, u).some((x) => Math.abs(x - v) <= 0.006 * Math.abs(v)));

// The clause before the cause compares two periods, and neither is the year being read: last year's
// discussion, repeated in this year's filing, or a quarter's. `yearEnd` is the record's year end.
export function wrongPeriod(s, yearEnd) {
  const cut = s.search(CAUSE);
  const head = cut > 0 ? s.slice(0, cut) : s;
  if (/\b(?:compared (?:to|with)|versus|from) (?:the )?(?:first|second|third|fourth) (?:fiscal )?quarter\b/i.test(head)) return true;
  const end = new Date(yearEnd);
  if (Number.isNaN(end.getTime())) return false;
  // A year that ends before June may carry the name of the year before.
  const oldest = end.getUTCFullYear() - (end.getUTCMonth() < 5 ? 1 : 0);
  const years = new Set([...head.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1])));
  if (!years.size || Math.max(...years) >= oldest) return false;
  // One old year alone: "in 2024, cash from operations fell", but not "to $8.3 billion, compared to $7.7 billion in 2024".
  return years.size > 1 || /^(?:(?!\b(?:compared|versus|from|over)\b).)*\b(?:in|during|for) (?:fiscal )?(?:year )?20\d\d\b/i.test(head);
}
// "The increase was partially offset by…" gives what held it back and not what caused it.
const ONLY_OFFSET = /\boffset\b/i;

// Every year it names is past, and none of them is what this year is compared with.
export function staleYears(s, fy) {
  const years = [...s.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1]));
  return years.length > 0 && Math.max(...years) < fy && !(years.every((y) => y === fy - 1) && /\b(?:from|versus|vs\.?|than|over|compared (?:to|with)) (?:fiscal )?(?:year )?20\d\d\b/i.test(s));
}
function yearOk(s, fy) {
  const years = [...s.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1]));
  // Retailers call the year that ends in January 2026 "fiscal 2025".
  return !years.length || Math.max(...years) >= fy - 1;
}

// What may follow the line's name when it is the whole subject: its verb, a comma, the period. Anything
// else ("revenues under collaborative agreements", "sales of ASCENIV") names a part of the line.
const AFTER_LINE = new RegExp(`^(?:\\s*\\([^)]{1,40}\\))?(?:\\s*[,.]|\\s+(?:was|were|is|are|can be|of (?:approximately )?(?:\\$|\\d)|by|in the (?:company\'s )?consolidated statements?|in the amount of|and (?:diluted|basic|earnings|net income)[^,]{0,40}per (?:diluted |common )?shares?|as compared|compared|when compared|relative|versus|year[- ]over[- ]year|during|over|on (?:a|an) (?:absolute|consolidated|reported)|driven|due|primarily|resulted|reflect|(?:in|for|from) (?:the )?(?:fiscal|year|twelve|full|current|prior|20\\d\\d|52|53|${MONTHS})))`, "i");
const NEUTRAL_HEAD = /^(?:(?:consolidated |our |selected |discussion of |review of |summary of |analysis of |comparison of |condensed )*(?:results? of (?:our )?(?:consolidated )?operations|operating results|results|financial (?:results|performance|review|highlights|overview|summary)|overview|executive (?:overview|summary)|general|highlights|liquidity(?: and capital resources)?|cash flows?(?: (?:analysis|summary|discussion))?|sources and uses of (?:cash|funds)|operating expenses|costs and expenses|expenses|operating costs and expenses|statements? of (?:operations|income|cash flows)|net sales and gross profit|performance summary|consolidated)\b.*|.*\b(?:compared (?:to|with)|versus|vs\.?|years? ended|fiscal years?)\b.*|(?:fiscal )?20\d\d.*|item\s*7.*|management'?s? discussion.*)$/i;
const WHOLE = /[.!?:]["')]*$/;
// A cause that names nothing, or sends the reader elsewhere.
const EMPTY_CAUSE = /\bcontinued execution of our \w+ (?:strategy|plan)\.$|\bthe same (?:factors|reasons)\b|\bthe following (?:reasons|factors|items)\.$|\b(?:increases?|decreases?|growth|declines?) (?:at|in|across) (?:all|each|both) (?:of )?our (?:reportable |operating |business )?segments?\.$|\bincreases? in (?:sales in )?(?:all|both|each)\b[^,.;]{0,40}\b(?:channels|regions|geographies|segments|internationally\b.{0,12})\.?$|\bincreases? in both the U\.?S\b[^,.;]{0,12} and (?:\w+ )?international|\bvarious factors\b|\bnone of which\b|\baforementioned\b|\b(?:items?|factors|changes[^.]{0,30}|reasons?) (?:noted|described|discussed|mentioned|listed|above)\b|\b(?:described|discussed|noted|explained) (?:above|below|elsewhere)\b|\b(?:items?|factors|reasons?|changes) (?:previously|outlined|set forth|explained)\b|\bthe foregoing\b|\bpreviously (?:described|discussed|mentioned|noted)\b|\breflects? (?:an? )?(?:increase|decrease|growth) of [\d.]+(?:%| percent) on an underlying basis\b|\bas discussed in ["“]/i;
// A cause that is no cause of this line: net income up on "an increase in net income", or revenue up on
// the payroll, which is an expense paragraph standing where the revenue one should.
export function hollowCause(s, key) {
  if (EMPTY_CAUSE.test(s)) return true;
  const at = s.search(CAUSE);
  const cause = at < 0 ? "" : s.slice(at);
  if (key === "netIncome") return /^[^,;]{0,45}\b(?:increase|decrease)s? in (?:our )?net (?:income|earnings|loss)\.$/i.test(cause);
  if (key === "revenue") return /^[^,;]{0,30}\b(?:increase|decrease)s? in (?:personnel|payroll|compensation|headcount|employee|professional fees|operating expenses)\b/i.test(cause);
  return false;
}
// "(millions of dollars)" on a line of its own names no subject.
const UNITS = /^\(?(?:(?:dollars|amounts|u\.?s\.? dollars|in|of|usd|\$|millions?|thousands?|billions?|except|per|share|amounts?|data|and|,)\s*)+\)?$/i;
const cleanHead = (x) => x.replace(/\s*\((?:in|dollars|amounts)\b[^)]*\)?$/i, "").replace(/^[•(]?\s*(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)]\s+/i, "").replace(/\s*\(\d+\)$/, "").replace(/[.:]$/, "").trim();

// Two rates stated for the margin ("47.2% compared to 49.2%") must include the record's own.
export const rateTies = (head, chg) => {
  const rates = [...head.matchAll(/(\d{1,2}(?:\.\d+)?)\s*(?:%|percent\b)/g)].map((m) => Number(m[1]));
  return rates.length < 2 || !chg.margins || rates.some((r) => Math.abs(r - 100 * chg.margins[1]) <= 0.6);
};

const prevUp = (s, l) => new RegExp(`^(?:[^.]{0,60}, )?${POSS}(?:${l.name})(?= |,)`, "i").test(s) && AFTER_LINE.test(s.replace(new RegExp(`^(?:[^.]{0,60}, )?${POSS}(?:${l.name})(?= |,)`, "i"), "").replace(/^ (?:increased|decreased|grew|declined|rose|fell)\b/, " was"));

// Several bullets set in one paragraph are several points.
export const splitBullets = (x) => x.replace(MARK, "").split(/\s*[•●▪■◦]\s*/).map((p) => p.trim().replace(/[;,]?\s*and$/, "")).filter(Boolean);

// The list that follows "…due to the following:".
function pointsAfter(md, i) {
  const points = [];
  for (let k = i + 1; k < md.length && points.length < 5 && (md[k].b || /^[•·●▪■○◦–-]/.test(md[k].x)); k++) for (const x of splitBullets(md[k].x)) points.push(x.replace(/,? (?:primarily|mainly) (?:from|due to|driven by):$/i, "").replace(/[;,.]?(?: and)?$/, ""));
  // A list of highlights runs on to other lines; those are not causes of this one.
  return points.slice(0, 5).filter((p) => !/^(?:total )?(?:noninterest |operating )?expenses\b|^net cash (?:provided|used)|^(?:pre-?tax|net income (?:was|increased|decreased)|diluted|return on)/i.test(p));
}

// changes: { [line key]: { pct, delta, cur } } from the record. -> [{ key, label, pct, quote, points?, check }]
export function whyMoved(blocks, changes, fy, yearEnd, company = "") {
  // "Duke Energy's 2025 net income increased" is said of the company; "Space's operating profit" is not.
  const token = company.replace(/^the\s+/i, "").split(/[\s,]+/)[0].replace(/[^\w&-]/g, "");
  const OWNED = token.length > 2 ? new RegExp(`\\b${token}\\b(?: [A-Z][\\w&.-]*,?){0,3}['’]s (?!segment|division|group)`, "gi") : null;
  const md = mdnaBlocks(blocks);
  if (!md) return [];
  const best = {};
  const parts = revenueParts(blocks, changes.revenue);
  let zone = -1; // where the segment discussion being read began, or -1
  let heads = []; // the last headings seen, newest last
  const headLine = (h) => LINES.find((l) => l.full.test(cleanHead(h).replace(new RegExp(`^${POSS}`, "i"), "")));
  for (let i = 0; i < md.length; i++) {
    const b = md[i];
    if (b.k === "t") continue;
    if (b.k === "h") {
      if (UNITS.test(b.x)) continue;
      heads = [...heads, b.x].slice(-4);
      // Once the filing turns to its segments, "revenue increased" is a segment's until it comes back
      // to the company. A bare "Results of Operations" just below a segment's title is still its own.
      const k = partKey(cleanHead(b.x));
      if (/\bsegments?\b/i.test(b.x) || (k.length > 3 && parts.has(k))) zone = i;
      else if (/\b(?:consolidated|liquidity|capital resources|cash flows?|critical accounting)\b/i.test(b.x) || (/^(?:overview|(?:our )?results of operations)\b/i.test(b.x) && heads.length > 1 && i - zone > 12)) zone = -1;
      continue;
    }
    const own = b.lead || heads[heads.length - 1] || "";
    const subject = headLine(own);
    // A paragraph under a heading that is neither a line of the statement nor a general title belongs
    // to something narrower: a segment, a product, a region.
    // The newest heading above the line headings decides (Results > Segment X > Net sales).
    const above = (b.lead ? heads : heads.slice(0, -1)).filter((h) => !headLine(h));
    const parent = above.length ? cleanHead(above[above.length - 1]) : "";
    const scoped = !!(own && !subject && !NEUTRAL_HEAD.test(cleanHead(own))) || !!(subject && parent && !NEUTRAL_HEAD.test(parent));
    const sents = sentencesOf(b.x.replace(MARK, "").replace(/^[A-Z][\w ,&]{2,50}[–—]{2}\s*/, ""));
    for (let j = 0; j < sents.length; j++) {
      const whole0 = sents[j], s = (OWNED ? whole0.replace(OWNED, "") : whole0).replace(/[“”"]/g, "");
      if (s.length < 45 || s.length > 620 || !WHOLE.test(s) || !yearOk(s, fy) || EMPTY_CAUSE.test(s) || wrongPeriod(s, yearEnd)) continue;
      // "…, which includes $3.1 billion of Foot Locker sales" gives a cause only beside a tied figure.
      const loose = !CAUSE.test(s);
      const cut = loose ? s.search(/,? (?:which )?includ(?:es|ed|ing)\b|,? on (?:strong|higher|lower)\b/i) : s.search(CAUSE);
      if (cut < 0 || (loose && /percentage points?/i.test(s.slice(cut)))) continue;
      const head = s.slice(0, cut);
      if (FORWARD.test(head) || (ONLY_OFFSET.test(head) && !loose) || /\balso\b/i.test(head)) continue;
      for (const l of LINES) {
        const chg = changes[l.key];
        if (!chg || !Number.isFinite(chg.pct)) continue;
        if (hollowCause(s, l.key)) continue;
        if (l.key !== "revenue" && l.key !== "grossProfit" && Math.abs(chg.pct) < 1) continue; // nothing moved
        const NAME = `(?:${l.name})`;
        let up = null, anchored = false, m;
        if ((m = new RegExp(`${LEAD}(?:the |this |an? )?(?:[\\d.]+% |\\$[\\d.,]+ (?:million|billion) )?(?:year[- ]over[- ]year |period[- ]over[- ]period |overall |net |slight |modest )*(${UPN}|${DOWNN})s? (?:of [^;]{1,60}? )?in ${POSS}${NAME}(?!\\w)(.{0,40})`, "i").exec(s))) {
          if (!AFTER_LINE.test(m[2])) continue;
          up = new RegExp(UPN, "i").test(m[1]); anchored = true;
        } else if ((m = new RegExp(`${LEAD}${POSS}${NAME}(?!\\w)(.{0,140}?)\\b(${UPV}|${DOWNV}|an? (?:[\\d.]+% )?(?:${UPN}|${DOWNN}))\\b`, "i").exec(s)) && m.index + m[0].length <= cut + 4) {
          // The words between the line and its verb must not name another subject.
          if (m[1].trim() && !AFTER_LINE.test(l.key === "grossProfit" ? m[1].replace(/^ percentage/i, "") + " was" : m[1])) continue;
          if (/^\s*(?:from (?!continuing)|for (?!the (?:year|fiscal|twelve)|fiscal|20\d\d|the (?:52|53))|in (?:the |our )?(?!fiscal|20\d\d|year)[A-Za-z]|to (?:the|our|external)\b|of (?!\$|approximately)[a-z]|per\b|related|attributable|generated|and\b|as a percent|margin|growth|segment|backlog|mix)/i.test(m[1]) || /\b(?:segment|division|region|as a percentage)\b/i.test(m[1])) continue;
          up = new RegExp(`^(?:${UPV}|an? (?:[\\d.]+% )?(?:${UPN}))$`, "i").test(m[2]); anchored = true;
        } else if ((subject?.key === l.key || (j > 0 && prevUp(sents[j - 1], l) && tieChange(sents[j - 1], chg) === "tie")) && (m = new RegExp(`^(?:the|this|these) (?:[\\w-]+ )?(${UPN}|${DOWNN})s?\\b(?! (?:in|at) )`, "i").exec(s))) {
          // "The increase was primarily due to…" under the line's own heading.
          up = new RegExp(UPN, "i").test(m[1]);
        }
        else if ((m = new RegExp(`^(?:the )?(?:overall |net )?change in ${POSS}${NAME}(?!\\w)(.{0,40})`, "i").exec(s)) && AFTER_LINE.test(m[1])) {
          // "The change in net sales primarily reflects…" takes its direction from the record.
          up = chg.delta > 0; anchored = true;
        }
        else if ((m = new RegExp(`${LEAD}${POSS}${NAME}(?!\\w)[^$]{0,60}(?:was|were|totaled|of) ${TWO_FIGURES}`, "i").exec(s)) && twoFigures(m.slice(-4), chg)) { up = chg.delta > 0; anchored = true; }
        // "Sales, general and administrative expenses" is not sales.
        if (up == null || (l.key === "revenue" && /\bsales, (?:general|marketing|administrative)\b/i.test(head))) continue;
        if (LOSS_NAME.test(head)) { if (!(chg.cur < 0) || chg.cur - chg.delta > 0) continue; if (!/\bchange in\b/i.test(head)) up = !up; }
        if (OWN_BASIS.test(head)) continue;
        // A margin can fall while the profit rises: a sentence about the rate is not about the dollars.
        if (l.key === "grossProfit" && /gross margins?\b|gross profit margin|percentage of|basis points/i.test(head)) {
          if (chg.rate == null || Math.abs(chg.rate) < 0.002 || up !== chg.rate > 0 || !rateTies(head, chg)) continue;
        } else if (up !== chg.delta > 0) continue;
        const tie = tieChange(s, chg);
        if (loose && tie !== "tie") continue;
        // A small percentage agrees by luck: alone it counts only when that sentence names the line.
        const prevTie = j > 0 && tieChange(sents[j - 1], chg, !prevUp(sents[j - 1], l)) === "tie";
        if (tie === "clash" && !prevTie && !/percentage of|basis points|gross margin/i.test(head)) continue;
        // "The increase was due to…" speaks of whatever the sentence before it named.
        if (!anchored && !(tie === "tie" || prevTie) && j > 0 && !(prevUp(sents[j - 1], l))) continue;
        const proven = tie === "tie" || prevTie;
        // "Total revenue" said outright is the company's, whatever the heading, except under a segment's.
        const whole = anchored && /\b(?:total|consolidated) (?:net )?(?:revenues?|sales|operating)\b/i.test(head) && !/segment|division|group/i.test(`${own} ${parent}`) && ![own, parent].some((x) => partKey(x) && parts.has(partKey(x)));
        if (scoped && !proven && !whole) continue;
        if (zone >= 0 && !proven && !["cashFromOps", "grossProfit", "sgaExpense", "researchDevelopment"].includes(l.key) && !/\bconsolidated\b/i.test(head)) continue;
        // Without a tied figure the subject has to be the line's own section, or stand under a general title.
        if (!proven && !(subject?.key === l.key) && !anchored) continue;
        // "…due to the following:" keeps its list.
        let points;
        if (/:$/.test(s)) {
          points = j === sents.length - 1 ? pointsAfter(md, i) : [];
          if (!points.length) continue;
        }
        const score = (proven ? 4 : 0) + (subject?.key === l.key ? 3 : 0) + (scoped && !whole ? -3 : 0) + (/primarily|driven|mainly|principally|largely/i.test(s) ? 1 : 0) + (s.length > 420 ? -1 : 0) + (points ? 1 : 0);
        if (!best[l.key] || score > best[l.key].score) {
          best[l.key] = { score, key: l.key, label: l.label, pct: Number(chg.pct.toFixed(1)), ...(l.key === "grossProfit" && chg.rate != null && /gross margins?\b|gross profit margin|percentage of|basis points/i.test(head) ? { margin: chg.margins } : {}), ...(["operatingIncome", "netIncome", "cashFromOps"].includes(l.key) && (chg.cur <= 0 || chg.cur - chg.delta <= 0) ? { span: [chg.cur - chg.delta, chg.cur] } : {}), quote: whole0, ...(points ? { points } : {}), check: proven ? "figure" : "direction" };
        }
      }
    }
  }
  return LINES.map((l) => best[l.key]).filter(Boolean).map(({ score, ...r }) => r);
}

// ---- the parts that moved revenue ----
// Many filers never give a cause for the total: they explain each product line or segment. A part
// counts when the filing states its change in dollars, the change is a fair share of the total's, and
// a cause is given in the same sentence or the next.
const PART = new RegExp(`^(?:(?:in|during|for) (?:the )?(?:fiscal |year |full |twelve |months |ended |(?:${MONTHS}) ?|\\d{1,2}, ?|20\\d\\d)*,? ?)?(?:our |the |total |net )*([A-Z®™a-z0-9][^.,$%:;]{2,70}?)(?:, net,?)?(?: (?:for|in|during) (?:the )?(?:fiscal|year|twelve|20\\d\\d)[^$]{0,45}?)? (?:(${UPV})|(${DOWNV}))(?: by)?(?: approximately)? \\$\\s?([\\d,.]+\\d) ?(billion|million|thousand)?`, "i");
const PART_ALT = new RegExp(`^(?:our |the |total |net )*([A-Z®™a-z0-9][^.,$%:;]{2,70}?)(?:, net,?)? (?:was|were) (?:approximately )?\\$[^;]{5,160}?, (?:an? |representing an? )(?:(${UPN})|(${DOWNN})) of (?:approximately )?\\$\\s?([\\d,.]+\\d) ?(billion|million|thousand)?`, "i");
// "Media services revenues decreased by 24.3% from $1,523.1 million in 2024 to $1,153.4 million in 2025"
const PART_SPAN = new RegExp(`^(?:(?:in|during|for) (?:the )?(?:fiscal |year |full |twelve |months |ended |(?:${MONTHS}) ?|\\d{1,2}, ?|20\\d\\d)*,? ?)?(?:our |the |total |net )*([A-Z®™a-z0-9][^.,$%:;]{2,70}?)(?:, net,?)?(?: (?:for|in|during) (?:the )?(?:fiscal|year|twelve|20\\d\\d)[^$]{0,45}?)? (?:(${UPV})|(${DOWNV}))(?: by)?(?: approximately)?(?: (?:a )?[\\d.]+%)?,?(?: [^$.;]{0,50}?)? (from|to) \\$\\s?([\\d,.]+\\d)( billion| million)[^$;]{0,110}?\\b(?:from|to|compared (?:to|with)|as against) \\$\\s?([\\d,.]+\\d)( billion| million)([^$.;]{0,40})`, "i");
const PART_NAME = /\b(?:revenues?|sales|fees|premiums|royalt(?:y|ies)|income from|subscriptions?|services|segment)$|\b(?:revenues?|net sales|sales)\b/i;
const NOT_PART = /\b(?:earnings|cost|costs|expenses?|profit|margin|income|ebitda|noi|loss|receivables?|deferred|inventor|backlog|bookings|proceeds|marketing|taxe?s?|cash|adjusted|organic|same|comparable|gain|commissions? expense|unbilled|allowance|quarter)\b/i;
const WHOLE_LINE = new RegExp(`^(?:${POSS})(?:${LINES[0].name})$`, "i");
// The name a part goes by, without the words that belong to its sentence, or null when it names the
// whole ("revenue for 2025"), a measure of the company's own, or nothing ("segment sales").
export function partName(raw) {
  const n = raw.replace(/(^|\s)\([^)]*\)/g, "").replace(/^(?:fiscal )?20\d\d /i, "").replace(/ also$/i, "").replace(/ (?:generated )?(?:for|in) (?:fiscal (?:year )?)?20\d\d(?: and 20\d\d)?$/i, "").replace(/\s+(?:for|in|during|from)$/i, "").trim();
  if (WHOLE_LINE.test(n) || /^(?:segment|gross|combined|as-reported|consolidated (?:contract|premiums?)) ?(?:contract |premiums? )?(?:net )?(?:sales|revenues?)$|\b(?:non-gaap|decline|driven|which)\b|[()]/i.test(n)) return null;
  return n;
}
// The figures in a table row, in order. "$", "%" and a lone ")" sit in cells of their own; a rate is
// not a figure.
function rowFigures(row) {
  const out = [];
  row.slice(1).forEach((c, i) => {
    const x = c.replace(/[$\s]/g, "");
    const m = /^(\()?(-|–|—)?([\d,]*\d(?:\.\d+)?)(\))?$/.exec(x);
    if (!m) { if (/^[—–-]$/.test(x)) out.push(0); return; }
    if (/^\)?\s*%/.test(row[i + 2] || "")) return;
    out.push(num(m[3]) * (m[1] || m[2] ? -1 : 1));
  });
  return out;
}
// The filing's own breakdowns of revenue. A table counts only when one of its rows is the record's
// revenue for both years: that row gives the scale and says which columns are the two years. The rows
// above it, back to the row before that is itself a total, are the parts.
const readParts = new WeakMap(); // the breakdowns already read in each document
const readRows = new WeakMap(); // table block -> its rows, labelled and in figures
function rowsOf(b) {
  let rows = readRows.get(b);
  if (rows) return rows;
  let group = "";
  rows = b.rows.map((r) => {
    let label = cleanHead(String(r[0] || "").replace(/\s*\((?:[a-z\d]{1,2}|1\)\(2)\)/gi, ""));
    const v = rowFigures(r);
    // "Skyrizi | United States | …", "International | …", "Total | …": the total is Skyrizi's.
    if (r.length > 1 && /^united states$/i.test(r[1])) { group = label; label = r[1]; }
    else if (/^total$/i.test(label) && group) { label = group; group = ""; }
    else if (!v.length) group = "";
    return { label, v };
  });
  readRows.set(b, rows);
  return rows;
}
export function revenueParts(blocks, chg) {
  if (!chg) return new Map();
  if (!readParts.has(blocks)) readParts.set(blocks, new Map());
  const known = readParts.get(blocks);
  if (known.has(chg)) return known.get(chg);
  const out = new Map();
  known.set(chg, out);
  addParts(blocks, chg, out);
  // A segment's own table breaks down the segment: its total is a part already known.
  for (const p of [...out.values()]) if (Math.abs(p.cur - chg.cur) > 0.02 * chg.cur) addParts(blocks, p, out);
  return out;
}
function addParts(blocks, chg, out) {
  const cur = chg.cur, prior = chg.cur - chg.delta;
  if (!(cur > 0) || !(prior > 0)) return;
  for (const b of blocks) {
    if (b.k !== "t") continue;
    const rows = rowsOf(b);
    let at = -1, i = -1, j = -1, scale = 0;
    for (let n = 1; n < rows.length && at < 0; n++) for (const k of [1e6, 1e3, 1]) {
      const near = (x, y) => Math.abs(x) >= 100 && Math.abs(x * k - y) <= Math.max(0.6 * k, 1e-6 * y);
      const a = rows[n].v.findIndex((x) => near(x, cur)), p = rows[n].v.findIndex((x) => near(x, prior));
      if (a >= 0 && p >= 0 && a !== p) { at = n; i = a; j = p; scale = k; break; }
    }
    for (let n = at - 1; n >= 0; n--) {
      const { label, v } = rows[n];
      if (/^total\b.*\b(?:costs?|expenses?|assets)\b/i.test(label)) break;
      if (v.length !== rows[at].v.length || !/[a-z]{3}/i.test(label) || label.length > 70) continue;
      const a = v[i] * scale, p = v[j] * scale;
      if (!(a > 0) || !(p > 0) || a > 0.98 * cur) continue;
      const key = partKey(label);
      if (/\b(?:in|except|amounts?|dollars|millions|thousands|ended|per)\b.*\b(?:millions?|thousands?|share|december|dollars)\b/i.test(label)) continue;
      if (key && !NOT_PART.test(label) && !out.has(key)) out.set(key, { label, cur: a, delta: a - p, pct: (100 * (a - p)) / p });
    }
  }
}
const partKey = (x) => x.toLowerCase().replace(/&/g, "and").replace(/[®™,]/g, "").replace(/\b(?:sales and revenues?|revenues? and other)\b/g, " ").replace(/\b(?:our|the|total|net|operating|revenues?|sales|segments?|consolidated|reported)\b/g, " ").replace(/^\s*(?:for|from|of|in)\s/, " ").replace(/\bend markets?\b/, " ").replace(/\b(americ|afric|austral)(?:a|ia)?n\b/g, "$1a").replace(/-/g, " ").replace(/\s+/g, " ").trim();
// 'Environmental Services ("EVS")': the short name the filing then uses, and a segment's initials.
function shortNames(blocks, table) {
  const out = new Map();
  for (const [key, part] of table) {
    const words = part.label.replace(/\bsegment\b.*$/i, "").match(/[A-Za-z]+/g) || [];
    const initials = words.filter((w) => !/^(?:and|of|the|for)$/i.test(w)).map((w) => w[0]).join("").toLowerCase();
    if (initials.length >= 3 && !table.has(initials)) out.set(initials, out.has(initials) ? null : part);
  }
  for (const b of blocks) if (b.k === "p" && b.x.includes("(")) for (const m of b.x.matchAll(/([A-Z][^()“”";:]{4,70}?) \((?:the )?[“"]([A-Z][A-Z&]{1,7})[”"]\)/g)) {
    const near = partKey(m[1]);
    const hit = [...table].find(([k]) => k.length > 4 && (near === k || near.endsWith(` ${k}`)));
    if (hit && !out.get(m[2].toLowerCase())) out.set(m[2].toLowerCase(), hit[1]);
  }
  return out;
}
// A cause given for a part whose dollars the filing states only in the table beside it.
const SEGMENT_EARNINGS = new RegExp(`^([^,;:$%]{3,50}?) earnings (?:(${UPV})|(${DOWNV})) by \\$([\\d.,]*\\d) (billion|million)`, "i");
const NOT_SEGMENT = /\b(?:adjusted|total|net|consolidated|our|core)\b/i;
// With `earnings`, the same for the segments' shares of net income: the subject then has to be a
// segment's earnings, so that a cost row in the income statement is never taken for one.
function tableParts(blocks, md, chg, fy, yearEnd, least, earnings = false) {
  const table = revenueParts(blocks, chg);
  if (!table.size && !earnings) return [];
  const names = shortNames(blocks, table);
  const parts = {
    get(k) { return table.get(k) || names.get(k); },
    of(x) { return !earnings ? this.get(partKey(x)) : /\b(?:earnings|net income|net loss|results)$/i.test(x.trim()) ? this.get(partKey(x.replace(/\s*(?:segment )?(?:earnings|net income|net loss|results)\s*$/i, ""))) : undefined; },
  };
  const out = new Map();
  let heads = [];
  md.forEach((b, i) => {
    if (b.k === "h") { if (!UNITS.test(b.x)) heads = [...heads, b.x].slice(-3); return; }
    if (b.k !== "p") return;
    const own = cleanHead(b.lead || heads[heads.length - 1] || "");
    const under = parts.get(partKey(own));
    // "2025 Upstream Earnings Driver Analysis": each paragraph is one driver, with its dollars.
    const driver = earnings ? new RegExp(`^${fy} (.{3,40}?) earnings driver analysis$`, "i").exec(own) : null;
    const plain = !own || under || /^(?:(?:net|total|operating|consolidated) )*(?:revenues?|sales)\b(?!.*\bsegment)/i.test(own) || /^(?:reportable |operating |business )?segments?(?: results| reporting| information)?$/i.test(own) || NEUTRAL_HEAD.test(own) || WHOLE_LINE.test(own) || LINES[0].full.test(own.replace(new RegExp(`^${POSS}`, "i"), ""));
    const sents = sentencesOf(b.x.replace(MARK, ""));
    sents.forEach((said, j) => {
      const s = said.replace(/[“”"]/g, "").replace(/^(?:total )?(?:net )?(?:revenues?|sales) (?:for|of|from|in) (?!fiscal|the (?:year|twelve|fiscal|full)|20\d\d)(?:the )?/i, "");
      if (s.length < 45 || s.length > 560 || !WHOLE.test(s) || !yearOk(s, fy) || EMPTY_CAUSE.test(s) || wrongPeriod(s, yearEnd)) return;
      if (staleYears(s, fy)) return;
      const cut = s.search(CAUSE);
      if (cut < 0) return;
      const head = s.slice(0, cut);
      if (FORWARD.test(head) || ONLY_OFFSET.test(head) || OWN_BASIS.test(head) || /\balso\b|\bexcluding\b|\bquarter\b/i.test(head) || /\bthree months ended\b/i.test(s)) return;
      const stop = `(?= (?:was|were|for|in|during|of|by|from|as compared|compared|over|when|${UPV}|${DOWNV})\\b|,)`;
      let m, part, up;
      if ((m = new RegExp(`${LEAD}(?:the |this |an? )?(?:\\$[\\d.,]+(?: million| billion)?,? (?:or )?)?(?:[\\d.]+%,? )?(?:year[- ]over[- ]year |overall |net )*(${UPN}|${DOWNN})s? in ([^,;:$%]{3,70}?)${stop}`, "i").exec(s))) {
        part = parts.of(m[2]); up = new RegExp(UPN, "i").test(m[1]);
      } else if ((m = new RegExp(`${LEAD}([^,;:$%]{3,70}?)(?: (?:was|were|for|in|during|of|as compared|compared)\\b[^;:]{0,130}?)?,? (${UPV}|${DOWNV}|an? (?:[\\d.]+% )?(?:${UPN}|${DOWNN}))\\b`, "i").exec(s)) && m[0].length <= cut + 4) {
        const k = partKey(m[1]);
        part = k ? parts.of(m[1]) : earnings ? undefined : under;
        up = new RegExp(`^(?:${UPV}|an? (?:[\\d.]+% )?(?:${UPN}))$`, "i").test(m[2]);
      } else if ((m = new RegExp(`${LEAD}([^,;:$%]{3,70}?) (${UPN}|${DOWNN})s? (?:was|were) `, "i").exec(s)) || (m = /^(higher|lower) ([^,;:$%]{3,70}?) (?:was|were|reflect)/i.exec(s))) {
        const first = /^(?:higher|lower)$/i.test(m[1]);
        part = parts.of(first ? m[2] : m[1]); up = new RegExp(`^(?:${UPN}|higher)$`, "i").test(first ? m[1] : m[2]);
      } else if (under && !earnings && (m = new RegExp(`^(?:the|this) (${UPN}|${DOWNN})\\b(?! (?:in|at) )`, "i").exec(s))) {
        // "The increase" under a segment's heading is its revenue's only when the sentence before says so.
        const before = j > 0 ? sents[j - 1] : "";
        if (NOT_PART.test(before) || !(/\b(?:revenues?|sales)\b/i.test(before) || (j === 0 && /\b(?:revenues?|sales)\b/i.test(own)))) return;
        part = under; up = new RegExp(UPN, "i").test(m[1]);
      } else if (!earnings && j > 0 && (m = new RegExp(`^(?:the|this) (?:(?:net )?(?:sales|revenues?) )?(${UPN}|${DOWNN}) `, "i").exec(s))) {
        // "North America sales increased 11%. The sales growth primarily reflects…"
        const before = sents[j - 1], named = new RegExp(`${LEAD}([^,;:$%]{3,60}? (?:sales|revenues?)) (?:${UPV}|${DOWNV})\\b`, "i").exec(before);
        const p = named && parts.of(named[1]);
        if (p && tieChange(before, p) === "tie" && !OWN_BASIS.test(before.slice(0, 80))) { part = p; up = new RegExp(UPN, "i").test(m[1]); }
      }
      if (!part && (m = new RegExp(`${LEAD}([^,;:$%]{3,70}?) (?:was|were|totaled) ${TWO_FIGURES}`, "i").exec(s))) {
        const p = parts.of(m[1]);
        if (p && twoFigures(m.slice(-4), p)) { part = p; up = p.delta > 0; }
      }
      let drives = 0, stated;
      if (!part && earnings && (stated = SEGMENT_EARNINGS.exec(s)) && !NOT_SEGMENT.test(stated[1]) && partKey(own) && partKey(stated[1]) === partKey(own)) {
        const delta = money(stated[4], stated[5]) * (stated[2] ? 1 : -1);
        part = { label: stated[1], delta, pct: NaN, cur: NaN }; up = delta > 0; drives = 1;
      }
      if (!part && driver && (m = /^([^–—]{3,40}?) [–—] .*?\b(increased|decreased) earnings by \$([\d.,]*\d) (billion|million)/i.exec(s))) {
        const delta = money(m[3], m[4]) * (/^inc/i.test(m[2]) ? 1 : -1);
        part = { label: `${driver[1]} earnings, ${m[1].toLowerCase()}`, delta, pct: NaN, cur: NaN }; up = delta > 0; drives = 1;
      }
      if (!part || up !== part.delta > 0) return;
      if (Math.abs(part.delta) < least) return;
      const tie = drives ? "tie" : tieChange(s, part);
      // The level it states has to be this row's: a gross and a net line can share a name and a rate.
      const level = /\b(?:was|were|totaled|to) \$\s?([\d,]*\d(?:\.\d+)?)( billion| million| thousand)?/i.exec(head);
      if (level && !drives && !amounts(level[1], level[2]).some((x) => Math.abs(x - part.cur) <= 0.01 * part.cur)) return;
      if (tie === "clash" || (!plain && tie !== "tie")) return;
      const points = /:$/.test(s) ? (j === sents.length - 1 ? pointsAfter(md, i) : []) : null;
      if (points && !points.length) return;
      const score = (tie === "tie" ? 2 : 0) + (under === part ? 1 : 0) + drives;
      if (!out.has(part) || score > out.get(part).score) out.set(part, { score, name: (/^[a-z][A-Z]/.test(part.label) ? part.label   : part.label[0].toUpperCase() + part.label.slice(1)) + (earnings && !/earnings|income/i.test(part.label) ? " earnings" : ""), change: part.delta, quote: said, ...(points ? { points } : {}) });
    });
  });
  return [...out.values()].map(({ score, ...r }) => r);
}
// A sentence about another figure than the row it was set beside: it states other dollars before it comes to
// the cause (Assurant's $157.6 million beside a row that moved $200.7 million), or the row is a profit.
export function notItsOwn(r) {
  if (/^(?:results|earnings|income|profit|loss)\b/i.test(r.name)) return true;
  const cut = r.quote.search(CAUSE), m = (cut > 0 ? r.quote.slice(0, cut) : "").match(/\b(?:increas|decreas|declin|grew|rose|fell)\w*(?: by| of)? (?:approximately )?\$([\d,]+(?:\.\d+)?) (million|billion)/i);
  const v = m ? Number(m[1].replace(/,/g, "")) * (/b/i.test(m[2]) ? 1e9 : 1e6) : null;
  return v != null && Math.abs(v - Math.abs(r.change)) > 0.06 * Math.abs(r.change) + (/\./.test(m[1]) ? 6e4 : 6e5);
}

export function partsMoved(blocks, chg, fy, yearEnd) {
  const md = mdnaBlocks(blocks);
  if (!md || !chg || !Number.isFinite(chg.delta)) return [];
  // A flat year can hide parts that moved a long way in both directions.
  const flat = Math.abs(chg.pct) < 1, least = Math.max(flat ? 0 : 0.2 * Math.abs(chg.delta), (flat ? 0.02 : 0.005) * Math.abs(chg.cur));
  const seen = new Map();
  let head = "";
  for (const b of md) {
    if (b.k === "h") { head = b.x; continue; }
    if (b.k !== "p") continue;
    const headYears = [...head.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1]));
    if (headYears.length && Math.max(...headYears) < fy) continue;
    const sents = sentencesOf(b.x.replace(MARK, ""));
    for (let j = 0; j < sents.length; j++) {
      const s = sents[j];
      let m = PART.exec(s) || PART_ALT.exec(s), v = null;
      if (!m && (m = PART_SPAN.exec(s))) {
        const years = [...m[0].matchAll(/\b(20\d\d)\b/g)].map((x) => Number(x[1])), a = money(m[5], m[6]), z = money(m[7], m[8]);
        v = /from/i.test(m[4]) ? z - a : a - z;
        if ((years.length && Math.max(...years) < Math.max(fy, Number(yearEnd.slice(0, 4)))) || v > 0 !== !!m[2]) continue;
      }
      if (!m) continue;
      const name = partName(m[1]);
      if (!name) continue;
      // "Sales increased $4 million" under "Aerospace" is Aerospace's.
      if (staleYears(s, fy)) continue;
      if (!PART_NAME.test(name) || NOT_PART.test(name) || /\b(?:and|which|that|we|this|these)\b .*\b(?:was|were|had|is)\b/i.test(name)) continue;
      v ??= m[5] ? money(m[4], m[5]) * (m[2] ? 1 : -1) : NaN;
      if (!Number.isFinite(v) || Math.abs(v) < least || Math.abs(v) > 0.8 * Math.abs(chg.cur)) continue;
      const next = sents[j + 1] || "";
      const said = CAUSE.test(s.slice(m[0].length)) ? s : /^(?:the|this|these) (?:[\w-]+ ){0,4}(?:increase|decrease|growth|decline|change|variation|reduction)/i.test(next) && CAUSE.test(next) ? next : null;
      if (!said || !WHOLE.test(said) || /:$/.test(said) || EMPTY_CAUSE.test(said) || said.length > 560) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, { name: name[0].toUpperCase() + name.slice(1).replace(/^\s*[-–]\s*/, ""), change: v, quote: said });
    }
  }
  for (const r of tableParts(blocks, md, chg, fy, yearEnd, least)) if (!seen.has(r.name.toLowerCase())) seen.set(r.name.toLowerCase(), r);
  // A part that repeats another's dollars is the same money told twice.
  const out = [];
  for (const r of [...seen.values()].sort((a, b) => Math.abs(b.change) - Math.abs(a.change))) {
    const w = r.name.toLowerCase().split(/\W+/);
    const twin = out.some((o) => Math.abs(o.change - r.change) <= 0.01 * Math.abs(o.change) || Math.abs(o.change - r.change) <= 0.15 * Math.abs(o.change) && (w.every((x) => o.name.toLowerCase().includes(x)) || o.name.toLowerCase().split(/\W+/).every((x) => w.includes(x))));
    if (out.length < 3 && !twin && !notItsOwn(r) && !out.some((o) => o.quote === r.quote)) out.push(r);
  }
  // Together they must point the way the total went.
  return flat || out.some((r) => r.change > 0 === chg.delta > 0) ? out : [];
}

// Oil majors, utilities and holding companies explain the year by each segment's earnings.
export function earningsMoved(blocks, chg, fy, yearEnd) {
  const md = mdnaBlocks(blocks);
  if (!md || !chg || !Number.isFinite(chg.delta) || Math.abs(chg.pct) < 1) return [];
  const rows = tableParts(blocks, md, chg, fy, yearEnd, 0.2 * Math.abs(chg.delta), true).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 4);
  return rows.some((r) => r.change > 0 === chg.delta > 0) ? rows : [];
}

// ---- customers ----
const localName = (q) => String(q || "").replace(/^.*:/, "").replace(/Member$/, "");
export const tidyName = (n) => n.replace(/^(?:at t|att|at and t)\b/i, "AT&T").replace(/^A7 Eleven/, "7-Eleven").replace(/^(Affiliates)of\b/, "$1 of").replace(/\bMc (?=[A-Z])/g, "Mc").replace(/\b(Of|And|The)\b/g, (w, _, i) => (i ? w.toLowerCase() : w)).replace(/(?<=[a-z]{2})\.(?!com\b|net\b)(?=[A-Za-z])/g, ". ");
const words = (n) => n.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").trim();
// Members that stand for a class of buyers, a group, or everyone: not a customer.
const NOT_ONE = /^non u ?s\b|^(?:managed care|patient|automotive(?: industry)?|semiconductor products|supply and installation)$|^chicago marriott|agreement$|^U\.? ?S\.? ?markets?$|\bcustomers? .*\band\b(?! (?:its|affiliates))|^(?:one|two|three|four|five|six|ten|no|all|each|any)\b(?! (?:customer|client)$)|platforms$|customers$|channel|other|total|top|largest|group|government(?!.*department)|domestic|international|retail|wholesale|commercial|industrial|manufacturing|sector|segment|region|payors?|payers?|medicare|medicaid|insurance|distributors$|members$|public|private|direct|national ?accounts|individual|concentration|major customers|third part|end market|united states$|consumer/i;
const ANON = /^(?:major oil|global oem|carrier (?:one|two)|(?:second|additional|single) |just ?in ?time ?distributor)|^(?:customer|purchaser|entity|client|distributor|company|counterparty|partner|tenant|major customer|significant customer|single customer|one customer|largest customer|wholesaler|collaborator|licensee|reseller)?\s*(?:number |no )?(?:[a-z]|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}|i{1,3}|iv|v)?(?: customer| distributor| client)?$/i;

const pctText = (v) => { const p = Number((v * 100).toFixed(1)); return Number.isInteger(p) ? String(p) : p.toFixed(1); };

const bareName = (n) => ` ${n.toLowerCase().replace(/\b(?:the|inc|incorporated|corp|corporation|company|co|llc|ltd|lp)\b\.?/g, " ").replace(/[^a-z\d&]+/g, " ").trim()} `;
// Classes of buyer go, codes lose their name, and a row that joins two others ("Expedia and Booking") is
// the same revenue told twice.
export function realCustomers(rows) {
  const kept = rows.filter((r) => r.name == null || !NOT_ONE.test(r.name)).map((r) => ({ ...r, name: r.name == null || ANON.test(r.name) ? null : tidyName(r.name) }));
  return kept.filter((r) => r.name == null || kept.filter((o) => o !== r && o.name && bareName(r.name).includes(bareName(o.name))).length < 2);
}

// What the sentence shows the newest figure to be: "group" when it is several buyers together or every
// foreign one, "other" when the sentence speaks of buyers abroad and the figure only appears in it.
export function quoteSays(quote, pct) {
  const m = new RegExp(`(?<![\\d.])${pctText(pct).replace(".", "\\.")}(?:\\.0)?\\s*(?:%|percent)`).exec(quote);
  if (!m) return "other";
  const before = quote.slice(0, m.index), then = quote.slice(m.index + m[0].length);
  if (/\b(?:international|foreign|non-U\.S\.) customers\b/i.test(quote)) return /%/.test(before) ? "other" : "group";
  const several = /\b(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\b (?:\w+ ){0,3}(?:customers|clients|distributors|wholesalers)\b[^%;]*$/i.test(before);
  return several && !/\b(?:each|respectively|individually)\b/i.test(quote) && !/^\s*(?:\([^)]*\)\s*)?(?:,|and|or)\s*(?:and\s+)?(?:approximately\s+)?\d/i.test(then) ? "group" : null;
}

// facts from factsOf; periodEnd is the record's year end. One row per customer the filer tags at a
// share of revenue, with every year the filing gives, newest first. The sentence that states the
// newest figure comes with it, so a customer tagged only as "Customer One" can still be read.
export function customersOf(facts, blocks, periodEnd) {
  const end = Date.parse(periodEnd);
  const by = new Map();
  for (const f of facts) {
    if (!/ConcentrationRiskPercentage/.test(f.tag) || !(f.v > 0 && f.v <= 1) || !f.start) continue;
    const span = (Date.parse(f.end) - Date.parse(f.start)) / 86400000;
    if (span < 340 || span > 380) continue;
    const { ConcentrationRiskByTypeAxis: type = "", ConcentrationRiskByBenchmarkAxis: bench = "", MajorCustomersAxis: who, ...rest } = f.dims;
    if (!/Customer/i.test(type) || !/Revenue|Sales/i.test(bench) || /Segment|Product|Receivable|Purchase|CostOf/i.test(bench)) continue;
    // Any further axis scopes the figure to a segment, a product or a range.
    if (!who || Object.keys(rest).length) continue;
    const name = words(localName(who));
    if (NOT_ONE.test(name)) continue;
    const yearsAgo = Math.round((end - Date.parse(f.end)) / 31557600000);
    if (yearsAgo < 0 || yearsAgo > 2) continue;
    if (!by.has(who)) by.set(who, { member: name, anon: ANON.test(name) || /customer/i.test(name), pct: {} });
    by.get(who).pct[yearsAgo] ??= f.v;
  }
  // Ten percent exactly, beside "no customer accounted for more than 10%", is the threshold and not a customer.
  const denied = blocks.some((b) => b.k === "p" && /\b(?:no|not have (?:a|any)|none of (?:our|the company's)|did not have) (?:one |single |other |individual |external |third-party )*(?:customers?|clients?|bottler|distributor)\b[^.]{0,120}\b(?:10|ten)\s*(?:%|percent)/i.test(b.x));
  const rows = realCustomers([...by.values()].filter((r) => r.pct[0] >= 0.05 && !(denied && r.pct[0] === 0.1)).map((r) => ({ ...r, name: r.anon ? null : r.member })))
    .sort((a, b) => b.pct[0] - a.pct[0]).slice(0, 5);
  if (!rows.length || rows.reduce((t, r) => t + r.pct[0], 0) > 1.0001) return null;
  // The sentence: one that states the newest percentage and speaks of a customer.
  const want = pctText(rows[0].pct[0]);
  const re = new RegExp(`(?<![\\d.])${want.replace(".", "\\.")}(?:\\.0)?\\s*(?:%|percent)`);
  let quote = null, bestScore = 0;
  for (const b of blocks) {
    if (b.k !== "p" || !re.test(b.x)) continue;
    for (const s of sentencesOf(b.x)) {
      if (!re.test(s) || s.length > 520 || !WHOLE.test(s) || !/\b(?:account|represent|constitut|compris|deriv|concentrat|generat|attribut|recogni[sz]ed|contribut)/i.test(s)) continue;
      if (/\b(?:increased|decreased|grew|exceed\w*|more than|greater than|at least) (?:by )?\d|\bno (?:single |other )?customer/i.test(s)) continue;
      const others = rows.slice(1).filter((r) => s.includes(pctText(r.pct[0]))).length;
      const score = (/\b(?:customers?|distributors?|clients?|wholesalers?|partners?)\b/i.test(s) ? 2 : 0) + (/\b(?:revenues?|sales)\b/i.test(s) ? 2 : 0) + (/receivable/i.test(s) ? -2 : 0) + others + (rows[0].name == null ? 0 : s.includes(rows[0].member.split(" ")[0]) ? 2 : 0);
      if (score >= 4 && score > bestScore) { bestScore = score; quote = s; }
    }
  }
  const says = quote && quoteSays(quote, rows[0].pct[0]);
  if (says) quote = null;
  if (says === "group" && rows[0].name == null) rows.shift();
  if (!rows.length) return null;
  return { rows: rows.map((r) => ({ name: r.name, pct: [0, 1, 2].map((y) => r.pct[y] ?? null) })), ...(quote ? { quote } : {}) };
}

// ---- after the year end ----
const EVENT_HEAD = /^(?:\(?(?:note\s*)?\d{0,2}[A-Z]?[.):\s–—-]*)?subsequent events?\b.{0,20}$/i;
const NOTE_HEAD = /^(?:\(?note\s*\d|\(?\d{1,2}[.)]\s+[A-Z]|item\s*\d|report of independent|schedule\s+[iv]+|signatures?$|exhibit)/i;
const EVENT_NOTHING = /\b(?:no (?:material |other |additional |significant )?(?:subsequent )?events?|evaluated (?:all )?(?:subsequent )?events|did not identify|has evaluated|have evaluated|none (?:were|was) (?:noted|identified))\b/i;

// Permissions and hedges: nothing has happened yet, or nothing an owner would weigh.
const NOT_EVENT = /\bgranted\b[^.]{0,80}\b(?:units|awards|options|RSUs)\b|\bat[- ]the[- ]market\b|\brepurchase (?:program|authorization)|\bauthoriz\w+ [^.]{0,60}\brepurchase|\bforward contracts?\b|\bswap\b|\b(?:declared|approved) (?:a|an|the|its) [^.]{0,40}dividend/i;
const FULL_DATE = new RegExp(`\\b(${MONTHS})\\s+(?:(\\d{1,2}),?\\s+)?(20\\d\\d)\\b`);
// The first date the sentence gives falls after the balance sheet.
function isAfter(s, periodEnd) {
  const m = FULL_DATE.exec(s);
  if (!m) return false;
  const t = Date.UTC(Number(m[3]), MONTHS.split("|").indexOf(m[1]), Number(m[2] || 28));
  return t > Date.parse(periodEnd) && t < Date.parse(periodEnd) + 300 * 86400000;
}

// The paragraphs of the subsequent-events note that state an event and an amount worth owning:
// a dollar figure of at least `floor`, or a deal by name. At most two.
// A sentence that points elsewhere, closes something it does not name, or lost its figure.
export const HOLLOW_EVENT = /^see note\b|^(?:this |the )(?:[\w-]+ )?(?:acquisition|transaction|merger|offering|sale) (?:was )?(?:completed|closed) on [^.,]{5,20}(?:, 20\d\d)?\.$|\bshelf registration statement\b|\bevergreen provision\b|\bcap price\b|\bremained (?:available|outstanding)\b|\$ ?(?:million|billion)\b|\bvested RSUs\b/i;
export function afterYearEnd(blocks, floor, periodEnd) {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b.k === "t") continue;
    const inHead = b.k === "h" ? EVENT_HEAD.test(cleanHead(b.x)) || EVENT_HEAD.test(b.x) : b.lead ? EVENT_HEAD.test(b.lead) : EVENT_HEAD.test(b.x);
    if (!inHead) continue;
    const out = [];
    let title = null;
    for (let k = b.lead ? i : i + 1; k < blocks.length && k < i + 30; k++) {
      const c = blocks[k];
      if (c.k === "t") continue;
      if (k > i && NOTE_HEAD.test(c.x) && c.x.length < 160) break;
      if (c.k === "h") { title = c.x.length <= 90 ? c.x : null; continue; }
      const sents = sentencesOf(c.x);
      const first = sents.findIndex((s) => isAfter(s, periodEnd) && WHOLE.test(s) && !EVENT_NOTHING.test(s) && !NOT_EVENT.test(s) && !HOLLOW_EVENT.test(s) && s.length <= 520 && /\b(?:\w{3,}ed|sold|paid|bought|borrowed)\b/.test(s));
      if (first < 0) continue;
      const most = Math.max(0, ...[...c.x.matchAll(/\$\s*([\d,]+(?:\.\d+)?)\s*(billion|million)/gi)].map((m) => money(m[1], m[2])));
      const deal = /\b(?:completed|closed|entered into|consummated)\b[^.]{0,120}\b(?:acqui|merger|sale of|divest|purchase agreement)/i.test(c.x);
      if (!(most >= floor) && !(deal && most >= floor / 4)) continue;
      out.push({ ...(title && !EVENT_HEAD.test(title) ? { title } : {}), quote: sents[first], amount: most });
    }
    if (out.length) return out.sort((a, b2) => b2.amount - a.amount).slice(0, 2);
  }
  return [];
}

// ---- what the company is ----
// The notes to the accounts open by saying what the company does, in one plain sentence written for
// the auditor rather than for investors. That sentence comes first; Item 1's own opening stands in.
const NATURE_HEAD = /\b(?:(?:nature|description|organization|summary) of (?:the )?(?:business|operations|organization|company)|organization(?: and (?:nature|description|business|operations|basis|summary|principal))?|(?:the )?business(?: (?:overview|description|and (?:organization|basis|summary)))?|the company|nature of operations|background|general|overview|company overview|basis of presentation|significant accounting policies)\b/i;
const NOTE_NATURE = /\b(?:nature|description|organization|overview|summary) (?:of|and)\b.{0,30}\b(?:business|operations|organization|company|nature|description)\b|\bbusiness (?:description|overview|activity|and)\b|^(?:\W|\d|note)*(?:organization|business|the company|nature of operations|general)\W*$/i;
const DOES = "designs?|manufactures?|develops?|provides?|operates?|sells?|offers?|produces?|markets?|distributes?|owns?|engages?|engaged|delivers?|supplies|supply|explores?|acquires?|invests?|leases?|builds?|constructs?|serves?|conducts?|generates?|transports?|publishes|franchises?|specializes?|creates?|makes?|refines|mines?|insures?|underwrites?|originates?|connects?|enables?|helps?";
const NOT_WHAT = /\b(?:was (?:formed|founded|organized|established|created|incorporated)|were (?:formed|founded)|financial statements|unless|refer(?:s|red)? to|forward-looking|fiscal year|principles of|U\.?S\.? GAAP|accounting|going concern|net loss|losses|reverse (?:stock )?split|initial public offering|IPO|merger agreement|changed its name|common stock|stock exchange|nasdaq|nyse|employees|chief executive|believes?|mission|vision|committed to|strategy|strive|passion\w*|competit\w*|risks?|website|see note|item \d|annual report)\b/i;
const OBJECT = /\b(?:compan(?:y|ies)|provider|manufacturer|producer|retailer|developer|operator|maker|supplier|distributor|platform|bank|bank holding|REIT|real estate investment trust|insurer|insurance|products?|services?|solutions?|software|stores?|restaurants?|properties|equipment|systems?|devices?|therap\w+|medicines?|drugs?|vehicles?|oil|gas|energy|electric\w*|water|materials?|chemicals?|components?|semiconductors?|loans?|homes?|hotels?|casinos?|aircraft|vessels?|brands?|food|beverages?|apparel|media|network|technolog\w+|centers?|facilities|mining|gold|steel|clinics?|hospitals?|education|trucks?|freight|logistics)\b/i;
// Said of the company, but no description of its trade.
const ASIDE = /\b(?:headquartered|incorporated (?:in|under)|organized (?:in|under)|registered (?:under|as|pursuant)|founded in|sole general partner|emerging growth company|well-positioned|positioned to|largest markets?|internet address|distributors|bottling partners|facilities (?:throughout|located)|worldwide basis|generates? (?:its )?revenue|reportable segments|operating segments|arrangement|criteria|portfolio classes|wholly[- ]owned subsidiary (?:of|bank)|no operating business)\b/i;
// How the company is put together, or who supervises it, with no word of what it does.
const KIND = "(?:corporation|(?:bank |financial |savings and loan |stock )?holding company|(?:limited |general )?partnership|(?:public |parent |public benefit |internally-managed )?company|limited liability company|public benefit corporation|(?:commercial |state |trust )*bank(?: and trust company)?|issuer)";
const FORMAL = new RegExp(`\\b(?:is|are) (?:an?|the) [^,;]{0,70}?\\b${KIND}(?:\\s*$|[.,;]|\\s+(?:formed|organized|incorporated|registered|headquartered|continued|under|and (?:files|a (?:financial|bank) holding|its|has|member|the)|with its|that (?:commenced|has elected|may)|for|of|in|whose|established|based|as defined|supervised|jointly|with a history)\\b)`, "i");
const STRUCTURE = /\b(?:coordinating the business activities|through (?:its|several|our) (?:direct |indirect |and |wholly[- ]?owned |various )*subsidiar(?:y|ies)(?:[.,]|$)|serves? as (?:our|the) (?:general partner|holding company)|owns? (?:100%|its subsidiaries)|elected to be (?:taxed|treated)|exploration stage|regulation S-K|subject to (?:regulation|supervision)|under the (?:jurisdiction|supervision)|member of the federal|reporting issuer|domestic issuer|other subsidiaries|conducts? (?:its|all) [^,.]{0,60}\b(?:operations|business|activities) (?:primarily |principally )?through|invests? its cash|has no (?:employees|operations))\b/i;
const AIM = /\bfocused on (?:expanding|supporting|delivering|building|creating|executing|growing|driving|being)\b|\bsteward\b|\bhas an opportunity\b|\bmay make opportunistic\b/i;
const EMPTY_WORDS = /\bholding company(?:,? whose| with (?:no|subsidiaries)| and (?:its|all))|\bis primarily a holding company\b|\b(?:one|a single|two|three|four|five|its|\d) (?:reportable |operating |business )*segments?\b(?!:)|\bsole (?:managing member|general partner|beneficial owner)\b|\b(?:directly owns|is the parent of)\b|\bdistributions to its stockholders\b|\bpart(?:y|ies) to an?\b|\bcommitment to\b|\baims to\b|\bdestination for all\b|\bto our platform\b|\binterest income\b|\bbrokerage commission income\b|\b(?:headquarters|manufacturing facilities)\b|\bexempted company\b|\bhelp create\b|\bmajor role\b|\bin all 50 states\b|\bfor (?:these|this) markets?\b|\bthis equipment\b|\bas described below\b|\bdigitally native\b|\bis a leader in the nation|\bcompany invests to provide\b/i;
const WORKS = new RegExp(`\\b(?:that|which|and|who|with|,)\\s+(?:\\w+ ){0,3}?(?:${DOES.replace(/\?/g, "?")}|providing|offering|operating|engaged|serving|specializing|owning|manufacturing)\\b`, "i");
const COMPANY_WORD = /^(?:inc|corp|corporation|company|co|ltd|llc|l\.?p|plc|n\.?v|holdings?|group|the|is|and|bancorp\w*|bancshares|bankshares|financial|international|partners|trust|enterprises|industries)\.?$/i;
export function descriptionsOf(blocks, name, ticker = "") {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const token = String(name || "").replace(/^the\s+/i, "").split(/[\s,]+/)[0].replace(/[^\w&'’.-]/g, "");
  if (token.length < 2) return [];
  const call = [esc(token), ...(ticker.length >= 3 ? [`${esc(ticker)}\\b`] : [])].join("|");
  const who = `(?:(?:${call})[^,;(]{0,60}?|the company|our company|we|the firm|the bank|the corporation|the partnership|the trust|the registrant)`;
  const tail = "(?:,? (?:inc|corp|ltd|llc|l\\.p|co|plc|n\\.v|incorporated)\\b\\.?)*(?:,? (?:a|an) [^,]{3,50} (?:corporation|company|trust|partnership),)?,?(?: (?:and|together with|through|with) (?:its|our) [^,.;]{0,80}?)?,?(?: (?:was|were) (?:founded|established|incorporated|formed)[^,.;]{0,60}? and)?";
  const isa = new RegExp(`^${who}${tail} (?:is|are) (?:currently |now |primarily )?(?:an?|the|one of|among|engaged|principally|primarily|focused)\\b`, "i");
  const does = new RegExp(`^${who}${tail} (?:primarily |principally |currently |own and |owns and )?(?:${DOES})\\b`, "i");
  const own = new RegExp(`^(?:${call})`, "i");
  const all = [];
  const weigh = (list, base, few) => {
    let seen = 0, head = "";
    for (const b of list) {
      if (b.k === "t") continue;
      if (b.k === "h") { head = b.x; continue; }
      if (++seen > few) break;
      const x = b.lead && b.x.startsWith(b.lead) ? b.x.slice(b.lead.length).replace(/^[\s.:–—-]+/, "") : b.x;
      sentencesOf(x).slice(0, 6).forEach((s, j) => {
        if (s.length < 45 || s.length > 420 || !/\.["')]*$/.test(s)) return;
        // Matched with its parentheses out: 'Skyworks Solutions, Inc., together with … ("Skyworks"), is a'.
        const bare = s.replace(/\s*\([^()]*\)/g, "").replace(/,,/g, ",").replace(/\s+/g, " ");
        const is = isa.test(bare), acts = does.test(bare);
        if (!(is || acts) || !OBJECT.test(bare)) return;
        if (NOT_WHAT.test(bare.replace(/\b(?:was|were) (?:founded|established|incorporated|formed)[^,.;]{0,60}? and\b/i, ""))) return;
        const score = base + (is ? 3 : 0) + (own.test(bare) ? 1.5 : 0) + (NATURE_HEAD.test(head) ? 1 : 0) - j * 0.7 - (seen - 1) * 0.35
          - (bare.length > 300 ? 1 : 0) - (ASIDE.test(bare) ? 2.5 : 0) - (/\b(?:leading|leader|premier|world-class|innovative|best-in-class|trusted|purpose)\b/i.test(bare) ? 0.5 : 0);
        // "Ameren Illinois supplies…" is said of a subsidiary, not of Ameren.
        const next = own.test(bare) ? (bare.match(new RegExp(`^(?:${esc(token)})((?: [A-Z][\\w&’'-]*)+)`)) || [])[1] : "";
        const stranger = (next || "").trim().split(/\s+/).find((w) => w && !COMPANY_WORD.test(w) && !String(name).toLowerCase().includes(w.toLowerCase().replace(/['’]s$/, "")));
        const less = (FORMAL.test(bare) && !WORKS.test(bare.replace(/^.*?\b(?:is|are)\b/i, "")) ? 8 : 0) + (STRUCTURE.test(bare) ? 8 : 0) + (AIM.test(bare) ? 5 : 0) + (EMPTY_WORDS.test(bare) ? 8 : 0) + (stranger ? 8 : 0);
        all.push({ score: score - less, s });
      });
    }
  };
  // Every note headed "Nature of business", "Description of business", "Organization".
  blocks.forEach((b, i) => {
    if (i < blocks.length * 0.3 || b.k === "t") return;
    const h = b.lead || (b.k === "h" ? b.x : "");
    if (h && h.length < 140 && NOTE_NATURE.test(h)) weigh(blocks.slice(b.lead ? i : i + 1, i + 7), 4, 4);
  });
  const items = itemsOf(blocks), it = items["1"] || items["4"];
  if (it) weigh(blocks.slice(it[0] + 1, Math.min(it[1], it[0] + 50)), 3.5, 18);
  return all.sort((a, b) => b.score - a.score);
}

export function describeCompany(blocks, name, ticker = "") {
  const best = descriptionsOf(blocks, name, ticker)[0];
  if (!best || best.score < 2.5) return null;
  // The defined terms in parentheses are for the lawyers.
  return best.s.replace(/\s*\((?:collectively|together|hereinafter|the |as |or |NYSE|NASDAQ|unaudited|")[^()]*\)/gi, "").replace(/\s+([,.;])/g, "$1").replace(/,,/g, ",").replace(/\.\.$/, ".");
}

// ---- the whole read ----
// The year's change in each line, from the record's own history. Null when the filing's year end is
// not a year the record holds, or the year before is missing.
export function yearChanges(company, reportDate) {
  const H = company?.history || [];
  const at = H.findIndex((h) => h.lines && String(h.fy) === String(company.fy));
  if (at < 1 || !company.periodEnd || Math.abs(Date.parse(company.periodEnd) - Date.parse(reportDate)) > 10 * 86400000) return null;
  const a = H[at].lines, b = H[at - 1].lines;
  if (!b || Number(H[at].fy) - Number(H[at - 1].fy) !== 1) return null;
  const gross = (l) => l.grossProfit ?? (l.revenue != null && l.costOfRevenue != null ? l.revenue - l.costOfRevenue : null);
  const out = {};
  for (const k of WHY_KEYS) {
    const x = k === "grossProfit" ? gross(a) : a[k], y = k === "grossProfit" ? gross(b) : b[k];
    if (x == null || !y) continue;
    out[k] = { pct: (100 * (x - y)) / Math.abs(y), delta: x - y, cur: x };
    if (k === "grossProfit" && a.revenue > 0 && b.revenue > 0) {
      out[k].margins = [y / b.revenue, x / a.revenue].map((v) => Number(v.toFixed(4)));
      out[k].rate = x / a.revenue - y / b.revenue;
    }
  }
  return out;
}

// Whether the document holds a discussion of the year at all. IBM, Wells Fargo and Progressive print
// theirs in the annual report they attach as Exhibit 13.
export const discussesYear = (html) => !!mdnaBlocks(blocksOf(html));

// ---- a foreign company's annual report ----
// A 20-F keeps the year's discussion in Item 5, and tells it in the company's own money, often with a
// dollar conversion in brackets. The rules above expect Item 7 and dollars, so the report is put that
// way for them to read, and each sentence is handed back as it was filed.
const MONEY = {
  USD: "US\\$|U\\.S\\. ?\\$|USD", CNY: "RMB|CNY|CN¥|Rmb", EUR: "€|EUR\\b|euros?(?= ?\\d)", BRL: "R\\$|BRL", JPY: "¥|JPY|yen(?= ?\\d)", GBP: "£|GBP",
  MXN: "Ps\\.|MXN ?\\$?|MX\\$|P\\$", ARS: "Ps\\.|AR\\$|ARS ?\\$?|P\\$", COP: "COP ?\\$?|Ps\\.", CLP: "Ch\\$|CLP ?\\$?", TWD: "NT\\$|NTD?", INR: "₹|Rs\\.?|INR", KRW: "₩|Won(?= ?\\d)|KRW",
  CHF: "CHF", SEK: "SEK", DKK: "DKK", NOK: "NOK", ILS: "NIS|ILS|₪", HKD: "HK\\$|HKD", SGD: "S\\$|SGD|SG\\$", CAD: "C\\$|Cdn\\$|CAD ?\\$?|CA\\$", AUD: "A\\$|AUD|AU\\$", ZAR: "ZAR|R(?=\\d)", TRY: "TL|TRY", MYR: "RM|MYR", IDR: "Rp\\.?|IDR", PHP: "₱|PHP|Php", RUB: "RUB",
};
const ANY = "(?:US|U\\.S\\.|HK|NT|A|C|R|S)?\\$|€|£|¥|RMB|EUR|USD";
export function inDollars(s, currency = "USD") {
  let x = s.replace(/\bper cent\b/gi, "%").replace(/(\d) %/g, "$1%");
  const own = MONEY[currency];
  if (currency !== "USD") x = x.replace(new RegExp(`\\s*\\((?:approximately |equivalent to )?(?:US\\$|U\\.S\\. ?\\$|USD|\\$)[^()]*\\)`, "g"), "");
  if (own) x = x.replace(new RegExp(`(?<![A-Za-z])(?:${own})\\s*(?=\\(?\\d)`, "g"), "$");
  // "7.5 billion euros", "increased by 312 million"
  return x.replace(new RegExp(`(?<![$\\d.,]|(?:${ANY})\\s?)\\b(\\d[\\d,]*(?:\\.\\d+)?) (million|billion)(?: (?:euros?|yen|pesos|reais|pounds|kronor|kroner|dollars|won|rupees|shekels))?\\b(?! (?:shares|ADSs?|tons?|tonnes|barrels|users|customers|units|people|subscribers))`, "g"), "$$$1 $2");
}
const REVIEW = /^(?:\W*(?:item\s*5\W+)?)?(?:operating and financial review|management'?s?\s+discussion\s+and\s+analysis|operating results$|financial review$|review of operations$)/i;
// whole: the document is the discussion and nothing else, as the exhibit to a Canadian 40-F is.
export function foreignBlocks(blocks, currency = "USD", whole = false) {
  const items = itemsOf(blocks), at = ["5", "5a", "5b"].map((k) => items[k]).filter(Boolean);
  let md = whole ? blocks : null;
  if (!md && at.length) {
    const from = Math.min(...at.map((r) => r[0])), to = Math.max(...at.map((r) => r[1]));
    if (at.reduce((a, r) => a + r[1] - r[0], 0) >= 25 && to - from < 3000) md = blocks.slice(from + 1, to);
  }
  if (!md) {
    // No numbered items (a report written for the home market): from the longest stretch under such a title.
    let best = null;
    blocks.forEach((b, i) => {
      if (b.k === "t" || b.x.length > 160 || !REVIEW.test(b.x)) return;
      let j = i + 1;
      while (j < blocks.length && j - i < 1500 && !(blocks[j].k !== "t" && blocks[j].x.length <= 160 && STOP_HEAD.test(blocks[j].x))) j++;
      if (!best || j - i > best[1] - best[0]) best = [i, j];
    });
    if (best && best[1] - best[0] >= 25) md = blocks.slice(best[0] + 1, best[1]);
  }
  const raw = new Map();
  const say = (x) => {
    let before = "";
    return sentencesOf(x).map((s) => {
      let y = inDollars(s, currency);
      // "This is primarily due to…", "This variation reflects…": the change the sentence before stated.
      const moved = new RegExp(`\\b(?:(${UPV}|${UPN})|(${DOWNV}|${DOWNN}))\\b`, "i").exec(before);
      if (moved) y = y.replace(/^(?:this|these)(?: (?:variation|change|movement|evolution|result)s?)?(?= (?:is|was|were|are|reflect\w*|resulted|primarily|mainly)\b)/i, `The ${moved[1] ? "increase" : "decrease"}`);
      before = y;
      if (!raw.has(y)) raw.set(y, s);
      return y;
    }).join(" ");
  };
  const put = (list) => list.map((b) => (b.k === "t" ? b : { ...b, x: b.k === "h" ? b.x : say(b.x) }));
  if (!md) return { blocks: put(blocks), raw };
  const clean = md.filter((b) => b.k === "t" || b.x.length > 200 || !/^\W*item\s*\d/i.test(b.x));
  return { blocks: [{ k: "h", x: "Item 7. Management's Discussion and Analysis" }, ...put(clean), { k: "h", x: "Item 8. Financial Statements" }, ...blocks.filter((b) => b.k === "t" && !md.includes(b))], raw };
}

// Everything above for one 10-K, or null when it yields nothing. `report` is the attached annual
// report, { html, url }, when the form itself only points to it.
// A foreign report has no Item 7 to keep the reader to the group's own discussion, so the sentence is held
// to the record: a level it states is the company's (Toronto-Dominion's Canadian bank earns $17.9B of
// its $26.2B of net interest income), and revenue that fell was not raised by its cause.
export function ofTheWhole(r, change) {
  if (!change) return true;
  const m = r.quote.match(/\b(?:was|were|totall?ed|to|at)\s+\$([\d,]+(?:\.\d+)?)\s*(million|billion)/i);
  const stated = m ? Number(m[1].replace(/,/g, "")) * (/b/i.test(m[2]) ? 1e9 : 1e6) : null;
  if (stated && change.cur > 0 && Math.abs(stated - change.cur) > 0.05 * change.cur) return false;
  return !(r.key === "revenue" && change.delta < 0 && /\b(?:driven by|due to|attributable to|result of)\s+(?:an?\s+)?(?:increase|increased|higher|growth|stronger)\b/i.test(r.quote));
}

// foreign: the form, "20-F" or "40-F", when it is a foreign company's.
export function readAnnual(html, company, reportDate, report = null, foreign = null) {
  const changes = yearChanges(company, reportDate);
  if (!changes) return null;
  const form = blocksOf(html);
  const told = foreign ? foreignBlocks(form, company.currency, foreign === "40-F") : null;
  const blocks = told ? told.blocks : report ? blocksOf(report.html) : form;
  const fy = Number(company.fy);
  // What was put in the 10-K's terms goes back to the words as filed, or is not shown.
  const asFiled = (rows) => (!told ? rows : rows.map((r) => {
    const quote = told.raw.get(r.quote), points = r.points?.map((x) => told.raw.get(x) || (inDollars(x, company.currency) === x ? x : null));
    return quote && !points?.includes(null) ? { ...r, quote, ...(points ? { points } : {}) } : null;
  }).filter(Boolean));
  const why = asFiled(whyMoved(blocks, changes, fy, company.periodEnd, company.name).filter((r) => !told || ofTheWhole(r, changes[r.key])));
  let parts = why.some((r) => r.key === "revenue") ? [] : asFiled(partsMoved(blocks, changes.revenue, fy, company.periodEnd));
  if (!parts.length && !why.some((r) => r.key === "revenue" || r.key === "netIncome")) parts = asFiled(earningsMoved(blocks, changes.netIncome, fy, company.periodEnd));
  const customers = customersOf(factsOf(html, /ConcentrationRiskPercentage/), form, company.periodEnd);
  const assets = company.lines?.totalAssets;
  const events = (b) => (assets > 0 && (!foreign || company.currency === "USD") ? afterYearEnd(b, 0.02 * assets, company.periodEnd).map(({ amount, ...r }) => r) : []);
  let after = events(form);
  if (report && !after.length) after = events(blocks);
  if (!why.length && !parts.length && !customers && !after.length) return null;
  const url = report && (why.length || parts.length) ? { url: report.url } : {};
  return { fy, ...url, ...(why.length ? { why } : {}), ...(parts.length ? { parts } : {}), ...(customers ? { customers } : {}), ...(after.length ? { after } : {}) };
}
