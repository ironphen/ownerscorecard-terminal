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
const ITEM = /^(?:part\s+[iv]+\W+)?item\s*(\d{1,2}[abc]?)\s*(?:[.:|–—-]|\b)/i;
// The blocks of each numbered item. A table of contents names every item too, so the longest span wins.
export function itemsOf(blocks) {
  const marks = [];
  blocks.forEach((b, i) => {
    if (b.k === "t") return;
    const head = b.lead && ITEM.test(b.lead) ? b.lead : b.x;
    const m = head.length <= 260 ? ITEM.exec(head) : null;
    // "Item 7 of this report describes…" is a sentence about an item, not its heading.
    if (m && !/\b(?:of this|above|below|see|refer|included|herein)\b/i.test(head)) marks.push({ item: m[1].toLowerCase(), i });
  });
  const out = {};
  marks.forEach((m, n) => {
    const to = marks[n + 1]?.i ?? blocks.length;
    if (!out[m.item] || to - m.i > out[m.item][1] - out[m.item][0]) out[m.item] = [m.i, to];
  });
  return out;
}
function mdnaBlocks(blocks) {
  const it = itemsOf(blocks)["7"];
  if (it && it[1] - it[0] >= 12) return blocks.slice(it[0], it[1]);
  // No numbered heading in the body: the longest run from the bare title to the auditor's report.
  let best = null;
  blocks.forEach((b, i) => {
    if (b.k === "t" || b.x.length > 160 || !/^management'?s?\s+discussion\s+and\s+analysis/i.test(b.x)) return;
    let j = i + 1;
    while (j < blocks.length && !(blocks[j].k !== "t" && blocks[j].x.length <= 160 && /^(?:report of independent registered|item\s*(?:7a|8)\b|quantitative and qualitative disclosures|consolidated (?:balance sheets?|statements? of (?:income|operations|earnings)))/i.test(blocks[j].x))) j++;
    if (!best || j - i > best[1] - best[0]) best = [i, j];
  });
  return best && best[1] - best[0] >= 12 ? blocks.slice(best[0], best[1]) : null;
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
  line("operatingIncome", "Operating income", "operating income|income from operations|operating profit|operating earnings|operating income \\(loss\\)|operating loss|loss from operations|earnings from operations"),
  line("cashFromOps", "Cash from operations", "(?:net )?cash (?:flows? )?(?:provided by|from|generated by|generated from|provided from|used in|provided by \\(used in\\))(?: \\(used in\\))? ?(?:our )?operating activities|operating cash flows?|operating activities|cash flows? from operations"),
];
export const WHY_KEYS = LINES.map((l) => l.key);

const UPN = "increase|growth|improvement|rise";
const DOWNN = "decrease|decline|reduction|drop";
const UPV = "increased|grew|rose|improved|expanded|were higher|was higher|were up|was up";
const DOWNV = "decreased|declined|fell|dropped|were lower|was lower|were down|was down|contracted";
const CAUSE = /(?<!(?:income|loss|earnings|EPS\)?) )\b(?:driven (?:primarily |largely |mainly |principally )?by|due (?:primarily |mainly |largely |principally )?to|attribut(?:able|ed) (?:primarily |mainly |largely |principally )?to|result(?:ed|ing|s)? (?:primarily |mainly |largely |principally )?(?:from|of)|as a result of|because of|reflect(?:s|ed|ing)?|led by|caused by|related to|the result of|owing to|on account of)\b/i;
const FORWARD = /\b(?:we expect|is expected to|are expected to|we anticipate|may|might|could|if we|outlook|we believe that .{0,40}will)\b/i;
// A figure on a basis of the company's own making is not the filed line.
const OWN_BASIS = /\b(?:adjusted|non-gaap|pro forma|constant[- ]currency|organic(?:ally)?|same[- ]store|comparable)\b/i;
const POSS = "(?:our |the company's |total |consolidated |overall |company |reported |the |worldwide )*";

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

function yearOk(s, fy) {
  const years = [...s.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1]));
  // Retailers call the year that ends in January 2026 "fiscal 2025".
  return !years.length || Math.max(...years) >= fy - 1;
}

// What may follow the line's name when it is the whole subject: its verb, a comma, the period. Anything
// else ("revenues under collaborative agreements", "sales of ASCENIV") names a part of the line.
const AFTER_LINE = new RegExp(`^(?:\\s*\\([^)]{1,40}\\))?(?:\\s*[,.]|\\s+(?:was|were|is|are|of (?:approximately )?(?:\\$|\\d)|by|as compared|compared|when compared|relative|versus|year[- ]over[- ]year|during|over|on (?:a|an) (?:absolute|consolidated|reported)|driven|due|primarily|resulted|reflect|(?:in|for|from) (?:the )?(?:fiscal|year|twelve|full|current|prior|20\\d\\d|52|53|${MONTHS})))`, "i");
const NEUTRAL_HEAD = /^(?:(?:consolidated |our |selected |discussion of |review of |summary of |analysis of |comparison of |condensed )*(?:results? of (?:our )?(?:consolidated )?operations|operating results|results|financial (?:results|performance|review|highlights|overview|summary)|overview|executive (?:overview|summary)|general|highlights|liquidity(?: and capital resources)?|cash flows?(?: (?:analysis|summary|discussion))?|sources and uses of (?:cash|funds)|operating expenses|costs and expenses|expenses|operating costs and expenses|statements? of (?:operations|income|cash flows)|net sales and gross profit|performance summary|consolidated)\b.*|.*\b(?:compared (?:to|with)|versus|vs\.?|years? ended|fiscal years?)\b.*|(?:fiscal )?20\d\d.*|item\s*7.*|management'?s? discussion.*)$/i;
const WHOLE = /[.!?:]["')]*$/;
// A cause that names nothing, or sends the reader elsewhere.
const EMPTY_CAUSE = /\bvarious factors\b|\bnone of which\b|\baforementioned\b|\b(?:items?|factors|changes[^.]{0,30}|reasons?) (?:noted|described|discussed|mentioned|listed|above)\b|\b(?:described|discussed|noted) (?:above|below|elsewhere)\b/i;
const cleanHead = (x) => x.replace(/^[•(]?\s*(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)]\s+/i, "").replace(/\s*\(\d+\)$/, "").replace(/[.:]$/, "").trim();

// Two rates stated for the margin ("47.2% compared to 49.2%") must include the record's own.
export const rateTies = (head, chg) => {
  const rates = [...head.matchAll(/(\d{1,2}(?:\.\d+)?)\s*(?:%|percent\b)/g)].map((m) => Number(m[1]));
  return rates.length < 2 || !chg.margins || rates.some((r) => Math.abs(r - 100 * chg.margins[1]) <= 0.6);
};

const prevUp = (s, l) => new RegExp(`^(?:[^.]{0,60}, )?${POSS}(?:${l.name})(?= |,)`, "i").test(s) && AFTER_LINE.test(s.replace(new RegExp(`^(?:[^.]{0,60}, )?${POSS}(?:${l.name})(?= |,)`, "i"), "").replace(/^ (?:increased|decreased|grew|declined|rose|fell)\b/, " was"));

// changes: { [line key]: { pct, delta, cur } } from the record. -> [{ key, label, pct, quote, points?, check }]
export function whyMoved(blocks, changes, fy, yearEnd) {
  const md = mdnaBlocks(blocks);
  if (!md) return [];
  const best = {};
  let heads = []; // the last headings seen, newest last
  const headLine = (h) => LINES.find((l) => l.full.test(cleanHead(h).replace(new RegExp(`^${POSS}`, "i"), "")));
  for (let i = 0; i < md.length; i++) {
    const b = md[i];
    if (b.k === "t") continue;
    if (b.k === "h") { heads = [...heads, b.x].slice(-4); continue; }
    const own = b.lead || heads[heads.length - 1] || "";
    const subject = headLine(own);
    // A paragraph under a heading that is neither a line of the statement nor a general title belongs
    // to something narrower: a segment, a product, a region.
    // The newest heading above the line headings decides (Results > Segment X > Net sales).
    const above = (b.lead ? heads : heads.slice(0, -1)).filter((h) => !headLine(h));
    const parent = above.length ? cleanHead(above[above.length - 1]) : "";
    const scoped = !!(own && !subject && !NEUTRAL_HEAD.test(cleanHead(own))) || !!(subject && parent && !NEUTRAL_HEAD.test(parent));
    const sents = sentencesOf(b.x.replace(/^[•–—-]\s*/, "").replace(/^[A-Z][\w ,&]{2,50}[–—]{2}\s*/, ""));
    for (let j = 0; j < sents.length; j++) {
      const s = sents[j];
      if (s.length < 45 || s.length > 620 || !WHOLE.test(s) || !yearOk(s, fy) || EMPTY_CAUSE.test(s) || wrongPeriod(s, yearEnd)) continue;
      // "…, which includes $3.1 billion of Foot Locker sales" gives a cause only beside a tied figure.
      const loose = !CAUSE.test(s);
      const cut = loose ? s.search(/,? (?:which )?includ(?:es|ed|ing)\b|,? on (?:strong|higher|lower)\b/i) : s.search(CAUSE);
      if (cut < 0) continue;
      const head = s.slice(0, cut);
      if (FORWARD.test(head) || (ONLY_OFFSET.test(head) && !loose) || /\balso\b/i.test(head)) continue;
      for (const l of LINES) {
        const chg = changes[l.key];
        if (!chg || !Number.isFinite(chg.pct)) continue;
        if (l.key !== "revenue" && l.key !== "grossProfit" && Math.abs(chg.pct) < 1) continue; // nothing moved
        const NAME = `(?:${l.name})`;
        const lead = `^(?:(?:in|during|for) (?:the )?(?:fiscal |year |years |full |twelve |months |ended |(?:${MONTHS}) ?|\\d{1,2}, ?|20\\d\\d|52|53|-|weeks? )*,? ?)?`;
        let up = null, anchored = false, m;
        if ((m = new RegExp(`${lead}(?:the |this |an? )?(?:[\\d.]+% |\\$[\\d.,]+ (?:million|billion) )?(?:year[- ]over[- ]year |period[- ]over[- ]period |overall |net |slight |modest )*(${UPN}|${DOWNN}) (?:of [^,]{1,60} )?in ${POSS}${NAME}\\b(.{0,40})`, "i").exec(s))) {
          if (!AFTER_LINE.test(m[2])) continue;
          up = new RegExp(UPN, "i").test(m[1]); anchored = true;
        } else if ((m = new RegExp(`${lead}${POSS}${NAME}\\b(.{0,140}?)\\b(${UPV}|${DOWNV}|an? (?:[\\d.]+% )?(?:${UPN}|${DOWNN}))\\b`, "i").exec(s)) && m.index + m[0].length <= cut + 4) {
          // The words between the line and its verb must not name another subject.
          if (m[1].trim() && !AFTER_LINE.test(l.key === "grossProfit" ? m[1].replace(/^ percentage/i, "") + " was" : m[1])) continue;
          if (/^\s*(?:from (?!continuing)|for (?!the (?:year|fiscal|twelve)|fiscal|20\d\d|the (?:52|53))|in (?:the |our )?(?!fiscal|20\d\d|year)[A-Za-z]|to (?:the|our|external)\b|of (?!\$|approximately)[a-z]|per\b|related|attributable|generated|and\b|as a percent|margin|growth|segment|backlog|mix)/i.test(m[1]) || /\b(?:segment|division|region|as a percentage)\b/i.test(m[1])) continue;
          up = new RegExp(`^(?:${UPV}|an? (?:[\\d.]+% )?(?:${UPN}))$`, "i").test(m[2]); anchored = true;
        } else if (subject?.key === l.key && (m = new RegExp(`^(?:the|this|these) (?:[\\w-]+ )?(${UPN}|${DOWNN})s?\\b(?! (?:in|at) )`, "i").exec(s))) {
          // "The increase was primarily due to…" under the line's own heading.
          up = new RegExp(UPN, "i").test(m[1]);
        }
        if (up == null) continue;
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
        const whole = anchored && /\b(?:total|consolidated) (?:net )?(?:revenues?|sales|operating)\b/i.test(head) && !/segment|division|group/i.test(`${own} ${parent}`);
        if (scoped && !proven && !whole) continue;
        // Without a tied figure the subject has to be the line's own section, or stand under a general title.
        if (!proven && !(subject?.key === l.key) && !anchored) continue;
        // "…due to the following:" keeps its list.
        let points;
        if (/:$/.test(s) && j === sents.length - 1) {
          points = [];
          for (let k = i + 1; k < md.length && points.length < 5 && (md[k].b || /^[•·●▪■○◦–-]/.test(md[k].x)); k++) points.push(md[k].x.replace(/^[•·●▪■○◦–-]\s*/, "").replace(/[;,.]?(?: and)?$/, ""));
          // A list of highlights runs on to other lines; those are not causes of this one.
          points = points.filter((p) => !/^(?:total )?(?:noninterest |operating )?expenses\b|^(?:pre-?tax|net income (?:was|increased|decreased)|diluted|return on)/i.test(p));
          if (!points.length) continue;
        }
        const score = (proven ? 4 : 0) + (subject?.key === l.key ? 3 : 0) + (scoped && !whole ? -3 : 0) + (/primarily|driven|mainly|principally|largely/i.test(s) ? 1 : 0) + (s.length > 420 ? -1 : 0) + (points ? 1 : 0);
        if (!best[l.key] || score > best[l.key].score) {
          best[l.key] = { score, key: l.key, label: l.label, pct: Number(chg.pct.toFixed(1)), ...(l.key === "grossProfit" && chg.rate != null && /gross margins?\b|gross profit margin|percentage of|basis points/i.test(head) ? { margin: chg.margins } : {}), quote: s, ...(points ? { points } : {}), check: proven ? "figure" : "direction" };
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
const PART_NAME = /\b(?:revenues?|sales|fees|premiums|royalt(?:y|ies)|income from|subscriptions?|services|segment)$|\b(?:revenues?|net sales|sales)\b/i;
const NOT_PART = /\b(?:cost|costs|expenses?|profit|margin|income|ebitda|noi|loss|receivables?|deferred|inventor|backlog|bookings|proceeds|marketing|taxe?s?|cash|adjusted|organic|same|comparable|gain|commissions? expense|unbilled|allowance|quarter)\b/i;
const WHOLE_LINE = new RegExp(`^(?:${POSS})(?:${LINES[0].name})$`, "i");
// The name a part goes by, without the words that belong to its sentence, or null when it names the
// whole ("revenue for 2025"), a measure of the company's own, or nothing ("segment sales").
export function partName(raw) {
  const n = raw.replace(/(^|\s)\([^)]*\)/g, "").replace(/^(?:fiscal )?20\d\d /i, "").replace(/ also$/i, "").replace(/ (?:generated )?(?:for|in) (?:fiscal (?:year )?)?20\d\d(?: and 20\d\d)?$/i, "").replace(/\s+(?:for|in|during|from)$/i, "").trim();
  if (WHOLE_LINE.test(n) || /^(?:segment|gross|combined|as-reported|consolidated (?:contract|premiums?)) ?(?:contract |premiums? )?(?:net )?(?:sales|revenues?)$|\b(?:non-gaap|decline|driven|which)\b|[()]/i.test(n)) return null;
  return n;
}
export function partsMoved(blocks, chg, fy) {
  const md = mdnaBlocks(blocks);
  if (!md || !chg || !Number.isFinite(chg.delta) || Math.abs(chg.pct) < 1) return [];
  const seen = new Map();
  let head = "";
  for (const b of md) {
    if (b.k === "h") { head = b.x; continue; }
    if (b.k !== "p") continue;
    const headYears = [...head.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1]));
    if (headYears.length && Math.max(...headYears) < fy) continue;
    const sents = sentencesOf(b.x.replace(/^[•–—-]\s*/, ""));
    for (let j = 0; j < sents.length; j++) {
      const s = sents[j];
      const m = PART.exec(s) || PART_ALT.exec(s);
      if (!m) continue;
      const name = partName(m[1]);
      if (!name) continue;
      // "Sales increased $4 million" under "Aerospace" is Aerospace's.
      const ys = [...s.matchAll(/\b(20\d\d)\b/g)].map((x) => Number(x[1]));
      if (ys.length && Math.max(...ys) < fy) continue;
      if (!PART_NAME.test(name) || NOT_PART.test(name) || /\b(?:and|which|that|we|this|these)\b .*\b(?:was|were|had|is)\b/i.test(name)) continue;
      const v = money(m[4], m[5] || "") * (m[2] ? 1 : -1);
      if (!m[5] || Math.abs(v) < 0.2 * Math.abs(chg.delta) || Math.abs(v) < 0.005 * Math.abs(chg.cur) || Math.abs(v) > 0.8 * Math.abs(chg.cur)) continue;
      const next = sents[j + 1] || "";
      const said = CAUSE.test(s.slice(m[0].length)) ? s : /^(?:the|this|these) (?:[\w-]+ ){0,4}(?:increase|decrease|growth|decline|change)/i.test(next) && CAUSE.test(next) ? next : null;
      if (!said || !WHOLE.test(said) || /:$/.test(said) || EMPTY_CAUSE.test(said) || said.length > 560) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, { name: name[0].toUpperCase() + name.slice(1), change: v, quote: said });
    }
  }
  // A part that repeats another's dollars is the same money told twice.
  const out = [];
  for (const r of [...seen.values()].sort((a, b) => Math.abs(b.change) - Math.abs(a.change))) {
    const w = r.name.toLowerCase().split(/\W+/);
    const twin = out.some((o) => Math.abs(o.change - r.change) <= 0.15 * Math.abs(o.change) && (w.every((x) => o.name.toLowerCase().includes(x)) || o.name.toLowerCase().split(/\W+/).every((x) => w.includes(x))));
    if (out.length < 3 && !twin) out.push(r);
  }
  // Together they must point the way the total went.
  return out.some((r) => r.change > 0 === chg.delta > 0) ? out : [];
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
export function describeCompany(blocks, name, ticker = "") {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const token = String(name || "").replace(/^the\s+/i, "").split(/[\s,]+/)[0].replace(/[^\w&'’.-]/g, "");
  if (token.length < 2) return null;
  const call = [esc(token), ...(ticker.length >= 3 ? [`${esc(ticker)}\\b`] : [])].join("|");
  const who = `(?:(?:${call})[^,;(]{0,60}?|the company|our company|we|the firm|the bank|the corporation|the partnership|the trust|the registrant)`;
  const tail = "(?:,? (?:inc|corp|ltd|llc|l\\.p|co|plc|n\\.v|incorporated)\\b\\.?)*(?:,? (?:a|an) [^,]{3,50} (?:corporation|company|trust|partnership),)?,?(?: (?:and|together with|through|with) (?:its|our) [^,.;]{0,80}?)?,?(?: (?:was|were) (?:founded|established|incorporated|formed)[^,.;]{0,60}? and)?";
  const isa = new RegExp(`^${who}${tail} (?:is|are) (?:currently |now |primarily )?(?:an?|the|one of|among|engaged|principally|primarily|focused)\\b`, "i");
  const does = new RegExp(`^${who}${tail} (?:primarily |principally |currently |own and |owns and )?(?:${DOES})\\b`, "i");
  const own = new RegExp(`^(?:${call})`, "i");
  let best = null;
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
        if (!best || score > best.score) best = { score, s };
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

// Everything above for one 10-K, or null when it yields nothing.
export function readAnnual(html, company, reportDate) {
  const changes = yearChanges(company, reportDate);
  if (!changes) return null;
  const blocks = blocksOf(html);
  const fy = Number(company.fy);
  const why = whyMoved(blocks, changes, fy, company.periodEnd);
  const parts = why.some((r) => r.key === "revenue") ? [] : partsMoved(blocks, changes.revenue, fy);
  const customers = customersOf(factsOf(html, /ConcentrationRiskPercentage/), blocks, company.periodEnd);
  const assets = company.lines?.totalAssets;
  const after = assets > 0 ? afterYearEnd(blocks, 0.02 * assets, company.periodEnd).map(({ amount, ...r }) => r) : [];
  if (!why.length && !parts.length && !customers && !after.length) return null;
  return { fy, ...(why.length ? { why } : {}), ...(parts.length ? { parts } : {}), ...(customers ? { customers } : {}), ...(after.length ? { after } : {}) };
}
