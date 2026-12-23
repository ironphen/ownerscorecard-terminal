// The front page's news desk. It turns the day's filings into stories and puts them in order. No
// story is written by a model and none carries a judgment. A headline is one of three things:
//   the record's   a comparison of filed figures (lib/recordNews.mjs)
//   the company's  the headline on its own press release, attributed
//   the filing's   a fact read out of an 8-K by a strict pattern, with the sentence it came from
// Order is a stated sum: what kind of event it is, how large the company is, how recent the filing.
import { annualFacts, quarterFacts, recordAgrees, chartFor, movePhrase, moneyWords } from "./recordNews.mjs";
import { topLineRevenue } from "./fundamentals.mjs";
import { secondaryListings, secondaryListingsCached } from "./listings.mjs";

// "Trane Technologies plc" → "Trane Technologies". What a headline calls the company.
export function headlineName(name) {
  let s = String(name || "").replace(/\s*\/[A-Z]{2,3}\/?\s*$/, "").replace(/\s*\(.*?\)\s*/g, " ").replace(/^DBA /, "").replace(/\s+(?:(?:Series|Class) [A-Z]\b|(?:Common|Ordinary|Capital) (?:Stock|Shares?)\b).*$/, "").trim();
  for (let k = 0; k < 3; k++)
    s = s.replace(/[,\s]+(?:incorporated|inc|corporation|corp|company|co|ltd|limited|plc|llc|l\.?p|n\.?v|s\.?a|se|ag|the)\.?$/i, "").replace(/\s+(?:&|and)$/i, "").trim();
  // "The Hershey" reads as "Hershey" once "Company" is gone.
  return s.replace(/^The (?=[A-Z])/, "") || String(name || "");
}
const poss = (n) => (/s$/i.test(n) ? `${n}’` : `${n}’s`);

// ---- what kind of event ------------------------------------------------------------------------
// [kind, section, weight, test]. First match wins, so the rarer and graver tests stand first. A
// weight is how unusual the event is in a company's life, not whether it is good or bad.
export const SECTION_NAME = { results: "Results", deals: "Deals", people: "People", capital: "Capital", flags: "Red flags", business: "Business" };
// Whose words a headline is in.
export const SOURCE_NAME = { record: "from the filed figures", company: "company’s headline", filing: "from the filing" };
export const SECTIONS = [
  ["results", "Results"], ["deals", "Deals"], ["people", "People"], ["capital", "Capital"], ["flags", "Red flags"], ["business", "Business"],
];
const KINDS = [
  ["schedule", null, 0, /\b(?:to (?:report|release|announce|host|present|participate|webcast|hold|attend|discuss)\b.*\b(?:results|earnings|call|conference|webcast|investor|day|forum|summit)|schedules?\b.*\b(?:call|results|release|webcast|conference|earnings)|(?:sets?|announces?) (?:date|timing|dates)\b|conference call|earnings (?:release date|call)|(?:investor|analyst) day|to present at|investor presentation|corporate presentation|financial supplement|recast |mailed proxy)/i],
  ["nonReliance", "flags", 72, /can(?:no|['’])t be relied (?:up)?on|should no longer be relied|non-?reliance on|\bto restate\b|\brestatement of (?:its |previously|prior|certain|financial)/i],
  ["bankruptcy", "flags", 66, /chapter 11|bankruptcy|going concern|restructuring support agreement|receivership/i],
  // A listing under threat is a red flag; one a company gives up by choice is not.
  ["delisting", "flags", 38, /\b(?:nasdaq|nyse|exchange)\b.{0,30}\b(?:to|will) delist|\bbe delisted|(?:notice|notif|deficien|non-?complian|determination|hearing)\w*\b.*\bdelist|\bdelist\w*\b.*\b(?:notice|notif|deficien|non-?complian|determination|hearing)/i],
  ["ownDelisting", "business", 14, /\bdelist/i],
  ["breach", "flags", 50, /\bcyber(?:attack|security (?:incident|event|breach)| ?-?attack| ?-?incident)|ransomware|unauthorized (?:activity|access|third|party|actor)|security (?:event|incident|breach)|data breach/i],
  ["split", "capital", 28, /\b(?:reverse )?(?:stock|share) split/i],
  ["spinoff", "deals", 36, /spin-?off|separation (?:of|into)|to separate (?:into|its)/i],
  ["director", "people", 8, /\b(?:to|joins?|joining|on) (?:its |the |our )?(?:[A-Z][\w&’'.-]+ ){0,3}boards?\b|\bboard\b.*\bappointment of\b|\bboard (?:member|leadership|chair\w*|appointments?|nominees?)|(?:elects?|appoints?|new|independent|as an?) (?:independent )?directors?\b/i],
  ["meeting", null, 0, /\b(?:annual|special) (?:general )?meeting\b/i],
  ["fda", "business", 46, /\bFDA\b.*\b(?:approv|clear|reject|complete response|grants?|accept)|\b(?:approv|clear)\w*\b.*\bFDA\b|complete response letter/i],
  ["acquired", "deals", 56, /\bto be acquired|agree(?:s|d)? to be (?:acquired|taken)|take-?private|go-?private/i],
  ["debtDeal", "capital", 40, /agreement to reduce debt|\b(?:reduc\w+|cut\w*) (?:its |total )?(?:funded )?debt by|debt restructuring|exchange agreement with (?:its )?creditors/i],
  ["dealStep", "deals", 20, /\b(?:regulatory|shareholder|stockholder|required) approvals?\b(?!.*\b(?:complet|clos(?:e|es|ed)\b))|\banticipated (?:merger )?closing\b/i],
  ["dealClosed", "deals", 26, /\b(?:complet\w+|clos(?:e|es|ed|ing)|finaliz\w+)\b(?!.*\b(?:offering|notes|facility|placement|financing|lease)\b).*\b(?:acqui\w+|merger|sale|divestiture|transaction|purchase|combination)\b/i],
  ["deal", "deals", 46, /\bto (?:acquire|merge|combine|buy|sell|divest)\b|\b(?:agreement|offer|agree\w*) (?:to (?:acquire|sell|merge|purchase|buy|divest)|for (?:the )?(?:sale|acquisition))|merger agreement|agreement and plan of merger|\bacquires?\b|\bsells?\b|\bsale of\b|joint venture/i],
  ["layoffs", "flags", 42, /\blayoffs?|workforce reduction|reduc\w+ (?:in |of )?(?:its |the )?(?:workforce|headcount)|restructuring plan|additional restructuring|implements .*restructuring|plant closure|to close (?:its )?.*\b(?:plant|facility|stores)/i],
  ["death", "people", 52, /\bpassing of\b|passed away|\bdeath of\b/i],
  ["blackout", null, 0, /blackout period/i],
  ["ceo", "people", 46, /\b(?:chief executive|CEO)\b.*\b(?:appoint|succe|transition|retire|step|resign|depart|named?|names|elect|promot|interim)|\b(?:appoint\w*|names?d?|elects?|promotes?|transition\w*|retire\w*|departure|succession|selects?)\b.*\b(?:chief executive|CEO)\b|\b(?:leadership|CEO) (?:transition|succession|change)/i],
  ["cfo", "people", 36, /\bchief \w+ and financial officer\b|\b(?:chief financial|CFO)\b.*\b(?:appoint|succe|transition|retire|step|resign|depart|named?|names|elect|promot|interim)|\b(?:appoint\w*|names?d?|elects?|promotes?|transition\w*|retire\w*|departure)\b.*\b(?:chief financial|CFO)\b/i],
  ["trial", "business", 32, /\bphase (?:[123]|I{1,3})[ab]?\b.*\b(?:study|trial|data|results|patients|clinical)|topline|clinical (?:trial|results|data|update|study)|\bpivotal\b|preclinical|breakthrough (?:therapy|designation)|orphan drug/i],
  ["dividendChange", "capital", 36, /\b(?:suspend|cut|eliminat|reduc|omit)\w*\b.{0,40}\bdividend/i],
  ["prelim", "results", 38, /preliminary .*(?:results|revenue|sales)|\bguidance\b|\boutlook\b|raises (?:full|fiscal)|lowers|anticipated (?:full|fiscal|fourth|third|second|first)/i],
  ["results", "results", 28, /\b(?:reports?|announces?|posts?|delivers?|reported|achieves?)\b.*\b(?:quarter\w*|full[- ]year|fiscal|annual|year[- ]end|half)\b.*\b(?:results|earnings|sales|revenues?|net income|growth)|\b(?:quarter\w*|fiscal|full[- ]year)\b.*\bresults\b|\bresults\b.*\b(?:quarter|fiscal|year)\b|net (?:sales|income) (?:results|increase)|\bearnings\b/i],
  ["prefDividend", null, 0, /preferred (?:stock|shares?)\b.*\b(?:dividend|distribution)|(?:dividend|distribution)s?\b.*\b(?:preferred|series [a-z]\b)/i],
  ["dividendChange", "capital", 28, /\b(?:increas|rais|hik|boost|cut|reduc|suspend|eliminat|special|initiat|first|reinstat)\w*\b.*\bdividend|\bdividend\b.*\b(?:increase|by \d|suspension|cut)/i],
  ["buyback", "capital", 25, /(?:repurchase|buy-?back)(?![^]*\b(?:notes|debentures)\b)/i],
  ["dividend", "capital", 5, /\b(?:dividend|distribution)s?\b/i],
  ["offering", "capital", 18, /\b(?:offering|private placement|senior notes|convertible (?:senior )?notes|registered direct|tender offer|offers? to purchase|redemption|redeem|ATM)\b/i],
  ["credit", "capital", 14, /\b(?:credit (?:agreement|facility)|term loan|revolving|refinanc\w+|loan agreement|indenture|receivables purchase)\b/i],
  ["contract", "business", 24, /\b(?:contract|award\w*|partnership|collaborat\w+|order|supply agreement|power purchase|licens\w+|lease)\b/i],
  ["monthly", "results", 14, /\b(?:monthly|january|february|march|april|may|june|july|august|september|october|november|december)\b.*\b(?:operating data|metrics|update|traffic|sales|volume|assets under|AUM)|assets under management|catastrophe losses/i],
  ["bylaws", null, 1, /by-?laws|articles of incorporation|certificate of (?:incorporation|amendment|designation)|articles supplementary|reincorporat/i],
  ["pay", null, 1, /incentive plan|compensation (?:plan|committee)|equity award|employment agreement|severance|bonus|retention|base salary|letter agreement|deferred compensation|inducement/i],
  ["executive", "people", 24, /\b(?:chief \w+(?: \w+)? officer|president|general counsel|chair(?:man|woman|person)?|treasurer|controller|COO)\b/i],
  ["director", "people", 8, /\b(?:board of directors|to (?:its |the )?board|director)\b/i],
];
export function kindOf(text) {
  for (const [kind, section, weight, test] of KINDS) if (test.test(text)) return { kind, section, weight };
  return { kind: "other", section: "business", weight: 12 };
}

// ---- facts read out of an 8-K with no press release --------------------------------------------
const ROLE = "(?:(?:Interim|Co-|Acting|Deputy|Senior|Executive|Group|Global|Principal|Vice)[ -]?)*(?:Chief [A-Z][\\w&-]+(?:,? (?:and|&) [A-Z][\\w&-]+| [A-Z][\\w&-]+)? (?:Officer|Counsel)|(?:Co-)?President|Chair(?:man|woman|person)?(?: of the Board)?|General Counsel|Vice Chair(?:man)?)";
const NAME = "(?:(?:Mr|Ms|Mrs|Dr)\\. )?[A-Z][\\w’'.-]+(?: (?:[A-Z][\\w’'-]*\\.?|“[^”]+”|de|la|van|von|der|di)){1,4}(?:,? (?:Jr|Sr|III|II|IV)\\.?)?";
const AUDITORS = "Deloitte|Ernst & Young|EY|KPMG|Pricewaterhouse ?Coopers|PwC|BDO|Grant Thornton|RSM|Crowe|Baker Tilly|Marcum|CBIZ|Moss Adams|Plante|FORVIS|Forvis Mazars|Cherry Bekaert|Eide Bailly|WithumSmith|Withum|MaloneBailey|M&K|Yount|Wolf & Company|Elliott Davis|Weaver|Whitley Penn|UHY|Haskell";
const roleWords = (r) => r.replace(/\s+/g, " ").replace(/^Principal /, "").replace(/ of the Board$/, "")
  .replace(/Chief Executive Officer/, "CEO").replace(/Chief Financial Officer/, "CFO").replace(/Chief Operating Officer/, "COO")
  .replace(/\b[A-Z][a-z]+\b/g, (w) => w.toLowerCase()).replace(/\bCo-/g, "co-");
const cleanName = (n) => n.replace(/^(?:Mr|Ms|Mrs|Dr)\. /, "").replace(/ “[^”]+”/, "").replace(/,$/, "").trim();
// The most senior office in a run of titles: "Executive Vice President, Chief Financial Officer".
const bestRole = (t) => { const all = [...t.matchAll(new RegExp(`\\b(${ROLE})`, "g"))].filter((m) => !/(?:Worldwide|Division|Regional|Segment|Committee) $/.test(t.slice(0, m.index))); return all.find((m) => /Chief (?:Executive|Financial)/.test(m[1])) || all.find((m) => /Chief|^(?:Co-)?President|^Chair/.test(m[1])) || all[0] || null; };
// A title held at a subsidiary ("Chairman and President, Ameren Transmission Company of Illinois") is
// not the company's own.
function atSubsidiary(after, co) {
  const m = /^(?:,? (?:and |& )?(?:Executive |Senior |Vice )*(?:President|Secretary|Treasurer|Chief \w+ Officer))*(?:,| of| at| for) (?:the |our |its )?([A-Z][\w&’'.-]*(?: [A-Z][\w&’'.-]*)*)/.exec(after);
  if (!m) return false;
  const e = m[1];
  if (/^(?:Company|Board|Registrant|Corporation|Bank and)\b/.test(e)) return false;
  if (e.startsWith(co)) return /^ (?!Inc|Corp|Co\b|Company|Ltd|Limited|PLC|plc|Holdings?|Group|LLC|L\.P|LP|N\.V|S\.A|International|Technologies|The\b)[A-Z]/.test(e.slice(co.length));
  return /\b(?:LLC|Inc|Corp\w*|Company|Bank|Ltd|N\.A)\b/.test(e) || /subsidiary/.test(after.slice(0, 120));
}
// "President, North America" is not president of the company, so the headline says which.
const region = (after) => { const m = /^(?:,| of| for) (?:the )?(North America|South America|Latin America|(?:the )?Americas|Europe|EMEA|Asia(?:[- ]Pacific)?|APAC|International|China|Japan|India|Canada|United States|U\.S\.)/.exec(after); return m ? `, ${m[1]}` : ""; };
const twoWords = (n) => cleanName(n).split(" ").length >= 2;
const NOT_NAME = /\b(?:Board|Company|Committee|Inc|Corp|Directors|Agreement|Plan|Stock|Common|Bank|Bancorp|Holdings|Group|LLC|Item|Section|Form|December|January|February|March|April|May|June|July|August|September|October|November|Merger|Credit)\b/;

export function readFact(codes, sentence, co) {
  if (!sentence) return null;
  const s = sentence.replace(/\s+/g, " ");
  const has = (c) => codes.includes(c);
  if (has("4.02")) return { kind: "nonReliance", section: "flags", weight: 72, headline: `${co} says past financial statements can’t be relied on` };
  if (has("4.01")) {
    const out = new RegExp(`(?:dismiss\\w*|resign\\w*|declin\\w+ to stand)[^.]{0,120}?\\b(${AUDITORS})\\b|\\b(${AUDITORS})\\b[^.]{0,80}(?:dismiss|resign|declin)`).exec(s);
    const inn = new RegExp(`(?:appoint|engag|select|approv\\w+ the (?:appointment|engagement|selection))\\w*[^.]{0,140}?\\b(${AUDITORS})\\b`).exec(s);
    const drop = new RegExp(`\\b(${AUDITORS})\\b[^.]{0,60}not be (?:retained|reappointed|re-?engaged)`).exec(s);
    // The auditor's own decision to leave is not the company dismissing it.
    const quit = new RegExp(`\\b(${AUDITORS})\\b[^.]{0,80}(?:declin\\w+|decid\\w+ not|elect\\w+ not|will not|does not intend) to stand|\\b(${AUDITORS})\\b[^.]{0,80}will not stand`).exec(s);
    if (quit) return { kind: "auditor", section: "flags", weight: 46, headline: `${quit[1] || quit[2]} declines to continue as auditor of ${co}` };
    if (drop) return { kind: "auditor", section: "flags", weight: 42, headline: `${co} will not retain ${drop[1]} as its auditor` };
    const a = out && (out[1] || out[2]), b = inn && inn[1] !== a ? inn[1] : null;
    const verb = out && /resign/.test(out[0]) && !/dismiss/.test(out[0]) ? "resigns as auditor of" : null;
    return { kind: "auditor", section: "flags", weight: 42, headline: a && verb ? `${a} ${verb} ${co}` : a ? `${co} dismisses ${a} as its auditor${b ? `, hires ${b}` : ""}` : b ? `${co} hires ${b} as its auditor` : `${co} changes its auditor` };
  }
  if (has("1.05") || (/unauthorized (?:activity|access)|cyber ?-?(?:attack|security (?:incident|event))|security (?:event|incident)|ransomware|suspicious activity/i.test(s) && (has("8.01") || has("7.01"))))
    return /^As (?:previously|first)/i.test(s) ? { kind: "breachUpdate", section: "flags", weight: 32, headline: `${co} updates its account of a security incident` } : { kind: "breach", section: "flags", weight: 50, headline: `${co} discloses a ${/cyber ?-?attack|ransomware/i.test(s) ? "cyberattack" : "security incident"}` };
  if (has("1.03")) return { kind: "bankruptcy", section: "flags", weight: 66, headline: `${co} files for bankruptcy protection` };
  if (has("2.04")) return { kind: "default", section: "flags", weight: 62, headline: `${co} reports an event that accelerates debt` };
  const sum = has("2.06") ? sumOf("impairment", "", [s]) : null;
  if (has("2.06")) return { kind: "impairment", section: "flags", weight: 42, headline: `${co} ${sum ? `takes a ${moneyWords(sum)} impairment` : "takes a material impairment"}` };
  if (has("3.01") && /\b(?:received|notified|receipt of)\b/i.test(s) && /not in compliance|deficien|delist|fail|below|Listing Rule|Listing Qualifications|requirement|minimum/i.test(s) && !/merger|voluntar|transfer|form 25|intent(?:ion)? to/i.test(s)) return { kind: "delisting", section: "flags", weight: 42, headline: `${co} receives a listing-rule notice` };
  if (/\b(?:authoriz|approv|increas)\w+\b[^.]*\b(?:repurchase|buy-?back)/i.test(s) && !/previously announced (?:share|stock) repurchase program (?:has|was)|warrants|10b5-1/i.test(s)) {
    const m = /\$\s?(\d[\d,.]*) (million|billion)/.exec(s);
    const more = /additional|increase to|increase in|increased/i.test(s);
    if (m) return { kind: "buyback", section: "capital", weight: 25, headline: `${co} ${more ? "adds" : "authorizes"} $${m[1].replace(/\.0$/, "")} ${m[2]} ${more ? "to its share repurchase program" : "of share repurchases"}` };
    const n = /up to (?:an aggregate of )?([\d,]{7,}) shares|approximately (\d+(?:\.\d+)?)% of/.exec(s);
    if (n) return { kind: "buyback", section: "capital", weight: 22, headline: `${co} authorizes a repurchase of up to ${n[1] ? `${n[1]} shares` : `${n[2]}% of its shares`}` };
  }
  if (has("5.02") || /\bappointed\b.*\bas (?:the |its )?/.test(s)) {
    const leave = /\b(?:resign\w*|step(?:s|ping|ped)? down|retire\w*|retirement|depart\w*|separat\w+ from|cease\w* to serve|terminat\w+)\b/i.exec(s);
    // The board appointed one person to one senior office. A list of several is left alone.
    const ap = new RegExp(`\\b(?:appointed|promoted|named|elected)\\s+(?:Mr\\. |Ms\\. |Dr\\. )?(${NAME})(?:, (?:age )?\\d\\d)?,?(?:(?! who | currently| previously| served | serves )[^.]){0,60}?\\s(?:as|to serve as|to the (?:position|office|role) of|to be)\\s(?:the |its |our )?(?:Company[’']s )?(?:next |new )?(${ROLE})`).exec(s);
    const apAt = ap ? ap.index + ap[0].length - ap[2].length : 0;
    if (ap && twoWords(ap[1]) && !NOT_NAME.test(ap[1]) && !atSubsidiary(s.slice(ap.index + ap[0].length), co) && !/\band [A-Z]\w+ [A-Z][\w.]+ (?:as|to serve)/.test(s.slice(ap.index + ap[0].length, ap.index + ap[0].length + 160))) { const role = bestRole(s.slice(apAt).split(/ of the Company| effective| to succeed|\. /)[0])?.[1] || ap[2]; const where = region(s.slice(ap.index + ap[0].length)); return person(where ? "" : role, `${co} names ${cleanName(ap[1])} ${roleWords(role)}${where}`); }
    if (leave) {
      const verb = /retire/i.test(leave[0]) ? "retires" : /resign/i.test(leave[0]) ? "resigns" : /step/i.test(leave[0]) ? "steps down" : "departs";
      const who = new RegExp(`(?:^|, |\\bthat |\\bof |\\bwith )(${NAME})(?:,| (?:notified|informed|submitted|delivered|indicated|provided|gave|tendered|will|has|retired|resigned|stepped|transitioned))`).exec(s);
      const r = bestRole(s);
      if (who && (!twoWords(who[1]) || who[1].includes(co.split(" ")[0]))) return null;
      if (r && atSubsidiary(s.slice(r.index + r[0].length), co)) return null;
      if (who && !NOT_NAME.test(who[1]) && r && !/independent director/i.test(s)) { const where = region(s.slice(r.index + r[0].length)); return person(where ? "" : r[1], where ? `${co}: ${cleanName(who[1])}, ${roleWords(r[1])}${where}, ${verb}` : `${poss(co)} ${roleWords(r[1])}, ${cleanName(who[1])}, ${verb}`); }
      if (who && !NOT_NAME.test(who[1]) && /\bfrom (?:the |our |its )?(?:Company['’]s )?Board\b|resignation from the Board|as (?:a |an )?(?:member|(?:independent )?director)\b|retirement from the board|re-election/i.test(s) && !/\bas (?:the |its )?(?:Chief|Corporate|Executive|Senior|General)\b/.test(s)) return { kind: "director", section: "people", weight: 9, headline: `${cleanName(who[1])} ${verb === "retires" ? "retires from" : verb === "steps down" ? "steps down from" : "leaves"} the ${co} board` };
    }
  }
  return null;
}
function person(role, headline) {
  if (/principal accounting|controller/i.test(role)) return { kind: "executive", section: "people", weight: 16, headline };
  const top = /chief executive/i.test(role) ? ["ceo", 46] : /chief financial/i.test(role) ? ["cfo", 36] : /^(?:Co-)?President|^Chair|chief operating/i.test(role) ? ["executive", 30] : ["executive", 20];
  return { kind: top[0], section: "people", weight: top[1], headline };
}

// ---- how much a story matters: what happened, to how large a company, and how large it was --------
// A company's size is its yearly revenue, ten times the revenue counting 18 points.
export function sizeWeight(rev) {
  if (!(rev > 0)) return -14;
  return Math.max(-18, Math.min(42, 18 * Math.log10(rev / 1e9)));
}
// A large company lifts large news in full and small news a little: a new director at Walmart is
// still a new director.
const sized = (kindWeight, rev) => { const z = sizeWeight(rev); return z > 0 ? z * Math.min(1, kindWeight / 30) : z; };

const UNIT = { million: 1e6, billion: 1e9, trillion: 1e12 };
const SUM = /\$\s?(\d[\d,]*(?:\.\d+)?)(?:[ -]?(million|billion|trillion)\b)?/gi;
const sums = (s) => [...String(s || "").matchAll(SUM)].map((m) => ({ v: Number(m[1].replace(/,/g, "")) * (m[2] ? UNIT[m[2].toLowerCase()] : 1), at: m.index, end: m.index + m[0].length })).filter((x) => x.v >= 1e6);

// The one sum a story is about, by its kind: the price of a deal, the size of a buyback, a charge.
// It is read only beside the words that say what it is; a loan taken to pay for a deal is not its price.
const PRICE = /(?:\bfor|consideration|purchase price|valued at|value of|proceeds)\b[^$.;]{0,70}$/i;
const SUM_BEFORE = { deal: PRICE, acquired: PRICE, dealClosed: PRICE, buyback: /(?:repurchase|purchase|buy-?back|increase)\b[^$.;]{0,110}$|\b(?:new|additional|up to)(?: an additional)? $/i, impairment: /(?:impairment|charge)\b[^$.;]{0,60}$/i, debtDeal: /(?:reduc|cut)\w*\b[^$.;]{0,60}$/i };
const LOAN = /credit (?:facility|agreement)|term loan|revolv|borrow|senior notes|principal amount|per share[^$]{0,20}$/i;
export function sumOf(kind, headline, texts) {
  const before = SUM_BEFORE[kind];
  if (!before) return null;
  const head = sums(headline)[0];
  // A share of something worth $3 billion did not cost $3 billion.
  const partOf = head && /\b(?:interest|stake|share) in (?:an? |the |its )?$/i.test(String(headline).slice(0, head.at));
  if (head && !partOf && !/^ ?per share/i.test(String(headline).slice(head.end))) return head.v;
  for (const t of texts) for (const x of sums(t)) {
    const lead = t.slice(Math.max(0, x.at - 170), x.at).split(/(?<=[a-z)]\.) (?=[A-Z])/).pop();
    if (before.test(lead) && !LOAN.test(lead.slice(-90)) && !/^ ?(?:per share|principal)/i.test(t.slice(x.end))) return x.v;
  }
  return null;
}
// How far the results moved, from the release's own line: "decreased 4%", "$14 million, compared to $490 million".
export function moveOf(line) {
  const p = /\b(?:increas\w*|decreas\w*|up|down|rose|fell|grew|declin\w*|dropped|jumped)\b(?: of| by)?(?: approximately)? (\d{1,3}(?:\.\d+)?) ?(?:%|percent)/i.exec(line || "");
  if (p) return Number(p[1]);
  const q = /(\d{1,3}(?:\.\d+)?) ?(?:%|percent) (?:increase|decrease|decline)\b/i.exec(line || "");
  if (q) return Number(q[1]);
  const c = /^[^$]*(\$[^$]*)(\$[^$]*)?/.exec(line || ""), v = sums(line);
  if (c && v.length === 2 && /compared (?:to|with)|versus|\bfrom\b/i.test(line.slice(v[0].end, v[1].at)) && !/prior quarter|previous quarter|sequential/i.test(line)) return Math.abs(v[0].v / v[1].v - 1) * 100;
  return null;
}
// The sum counts twice: in dollars, and against the company that is paying or being paid.
export function sumWeight(v, rev) {
  if (!(v > 0)) return 0;
  return Math.max(0, Math.min(18, 7 * Math.log10(v / 1e8))) + (rev > 0 ? Math.min(12, 25 * (v / rev)) : 0);
}

// ---- one filing, one story ----------------------------------------------------------------------
// `read` is what scripts/fetchHeadlines.mjs kept of the filing's documents, or undefined.
export function storyOf(item, company, read) {
  const co = headlineName(company?.name || item.name);
  const rev = company ? topLineRevenue(company.lines || {}, company) : null;
  const base = { ticker: String(item.ticker).toUpperCase(), name: co, date: item.date, form: item.form, url: item.url, accn: item.accn, label: item.label };
  const make = (o) => ({ ...base, revenue: rev, sum: null, deck: null, chart: null, ...o, weight: o.weight + (o.weight > 0 ? sized(o.weight, rev) + sumWeight(o.sum, rev) + (o.extra || 0) : 0) });

  if (item.form === "10-K" || item.form === "10-Q") {
    const p = item.performance;
    if (!p) return make({ kind: "filed", section: "results", weight: 1, source: "filing", headline: `${co} files its ${item.form === "10-K" ? "annual" : "quarterly"} report` });
    const facts = p.basis === "fy" ? (company && recordAgrees(company, p) ? annualFacts(company, p) : []) : quarterFacts(company, p);
    const span = p.basis === "fy" ? "annual" : p.basis === "ytd" ? "year-to-date" : "quarterly";
    const top = facts[0];
    // Two facts on different lines make the story: the first is the headline, the second its deck.
    const second = facts.find((f) => f !== top && f.metric !== top.metric);
    const plain = plainMove(p, span);
    if (top) return make({ kind: top.key, section: "results", weight: top.weight, source: "record", headline: `${co} ${top.text}`, deck: [top.tail, second?.tail].filter(Boolean).join(" "), chart: company ? chartFor(company, p, top.metric) : null });
    if (plain) return make({ kind: "plain", section: "results", weight: 9, source: "record", headline: `${co} ${plain.text}`, deck: plain.tail, chart: company ? chartFor(company, p, plain.metric) : null });
    return make({ kind: "filed", section: "results", weight: 1, source: "filing", headline: `${co} files its ${item.form === "10-K" ? "annual" : "quarterly"} report` });
  }
  if (item.form === "10-K/A") return make({ kind: "amended", section: "flags", weight: 10, source: "filing", headline: `${co} amends its annual report` });
  if (item.form !== "8-K") return make({ kind: "proxy", section: null, weight: 0, source: "filing", headline: `${co} files its proxy statement` });

  // An archived day keeps the line that ran, not the sentences behind it.
  if (read?.story) return { ...base, revenue: rev, sum: null, deck: null, chart: null, weight: 1, ...read.story };

  const items = read?.items || [], codes = items.map((x) => x.code);
  const said = items.map((x) => x.text?.[0]).filter(Boolean);
  const rel = read?.release;
  const texts = [rel?.lead, ...items.flatMap((x) => x.text || [])].filter(Boolean);
  const labelGrave = item.grave ? readFact(/auditor/.test(item.label) ? ["4.01"] : /relied/.test(item.label) ? ["4.02"] : /default/.test(item.label) ? ["2.04"] : /impairment/.test(item.label) ? ["2.06"] : codes, (items.find((x) => /^(?:4\.0|2\.0[46]|3\.01)/.test(x.code))?.text || ["notice"]).join(" "), co) : null;
  // A grave item leads whatever else the filing carries.
  if (labelGrave) return make({ ...labelGrave, sum: sumOf(labelGrave.kind, labelGrave.headline, texts), source: "filing", deck: (labelGrave.kind === "impairment" && items.find((x) => x.code === "2.06")?.text.find((t) => sumOf("impairment", "", [t]))) || items.find((x) => /^(?:4\.0|2\.0[46]|3\.01)/.test(x.code))?.text?.[0] || said[0] || null });

  if (rel?.headline) {
    const k = kindOf(rel.headline);
    const k2 = k.kind === "other" ? kindOf(rel.lead || "") : k;
    // A lead can place a story in its section, but not lift a headline that does not say it.
    const kk = k.kind === "other" ? { ...k2, weight: Math.min(k2.weight, 20) } : k;
    // "Leadership changes" is the chief executive's news only where the filing names one.
    if (kk.kind === "ceo" && !/chief executive|\bCEO\b/i.test(rel.headline) && texts.length && !texts.some((t) => /chief executive|\bCEO\b/i.test(t))) Object.assign(kk, { kind: "executive", weight: 20 });
    const extra = kk.section === "results" ? Math.min(16, (moveOf(rel.figure) || 0) / 3) : 0;
    const figure = kk.section === "results" ? rel.figure : null;
    const same = kk.kind === "results" ? figure : figure || rel.lead;
    // "Reports Fourth Quarter Results", set under a letterhead that carried the name.
    const head = /^(?:Reports?|Announces?|Declares?|Appoints?|Names|Completes?|Provides?) /.test(rel.headline) ? `${co} ${rel.headline}` : rel.headline;
    return make({ ...kk, extra, sum: sumOf(kk.kind, rel.headline, texts), source: "company", headline: head, deck: same || null, figure });
  }
  // One sentence at a time, so the line under the headline is the sentence the headline came from.
  for (const x of items) for (const t of x.code === "4.01" ? [x.text.join(" ")] : x.text) {
    const f = readFact([x.code], t, co);
    if (f && !/^breach/.test(f.kind) && (/^(?:\([a-z]\) )?As (?:previously|first)/i.test(t) || opensLongAgo(t, item.date))) continue;
    if (f) return make({ ...f, sum: sumOf(f.kind, f.headline, texts), source: "filing", deck: t });
  }
  // No headline of any kind: the filing's own sentence runs as a brief.
  const line = rel?.lead || said[0];
  const k = line && briefKind(briefOf(line), co);
  if (k) {
    return make({ ...k, weight: Math.min(k.weight, 22), sum: sumOf(k.kind, "", [line]), brief: true, source: rel?.lead ? "company" : "filing", headline: briefOf(line) });
  }
  return make({ kind: "label", section: null, weight: 1, source: "filing", headline: `${co}: ${item.label}` });
}

// Which bare sentences are news on their own. A long legal sentence mentions many things it is not
// about, so a brief is kept only for a few plain events, in a sentence that names the company and
// leans on no term defined elsewhere. A red flag is never read out of one.
const BRIEFS = new Set(["deal", "dealClosed", "spinoff", "split", "buyback", "dividendChange", "offering", "fda"]);
function briefKind(line, co) {
  if (line.length > 260 || /^(?:As |The Company|Our |We |This |These |In connection|Pursuant)|\bas defined\b|incentive|compensation|award (?:agreement|plan)|bonus|severance|retention|employment agreement|by-?laws|articles|certificate of|issued a press release|presented information|presentation|401\(k\)|\bBorrowers?\b|\b(?:Acquired Company|Merger Sub|Parent)\b|annual meeting|trading plan/i.test(line)) return null;
  if (!line.toLowerCase().includes(co.split(" ")[0].toLowerCase())) return null;
  const k = kindOf(line);
  return BRIEFS.has(k.kind) ? k : null;
}

// "On February 3, 2026, our Board authorized ..." in a December filing recites, it does not announce.
function opensLongAgo(t, filed) {
  const m = /\b([A-Z][a-z]+ \d{1,2}, 20\d\d)\b/.exec(t.slice(0, 60));
  const d = m && Date.parse(`${m[1]} UTC`);
  return Number.isFinite(d) && d !== null && Date.parse(filed + "T00:00:00Z") - d > 30 * 86400000;
}

// The filing's own sentence, less the date it opens with.
const briefOf = (s) => { const t = s.replace(/^(?:\([a-z]\) )?(?:On|Effective) (?:[A-Z][a-z]+day, )?[A-Z][a-z]+ \d{1,2}, 20\d\d,? /, ""); return t[0].toUpperCase() + t.slice(1); };

function plainMove(p, span) {
  const { rev, oi } = p;
  if (rev) {
    const m = movePhrase(rev);
    return { metric: "revenue", text: m === "level" ? `${span} revenue holds at ${moneyWords(rev.cur)}` : `${span} revenue ${m}${m.startsWith("up from") ? "" : ` to ${moneyWords(rev.cur)}`}`.replace(/ up ([\d.]+%)/, " rises $1").replace(/ down ([\d.]+%)/, " falls $1"),
      tail: oi ? `Operating income was ${moneyWords(oi.cur)}, against ${moneyWords(oi.prior)} a year earlier.` : `Revenue was ${moneyWords(rev.prior)} a year earlier.` };
  }
  if (oi && oi.cur > 0) return { metric: "operatingIncome", text: `${span} operating income ${movePhrase(oi).replace(/^up /, "rises ").replace(/^down /, "falls ")} to ${moneyWords(oi.cur)}`.replace("level to", "holds at").replace("rises from", "climbs from"), tail: `Operating income was ${moneyWords(oi.prior)} a year earlier.` };
  return null;
}

// ---- the edition --------------------------------------------------------------------------------
const PER_DAY = 11; // what a story loses for each filing day it is old
const plainHead = (s) => s.headline.toLowerCase().replace(/[^a-z0-9]/g, "");
export function edition(items, companies, reads, { days = 4 } = {}) {
  const byTicker = new Map((companies || []).map((c) => [String(c.ticker).toUpperCase(), c]));
  const secondary = secondaryListings(companies);
  const dates = [...new Set((items || []).map((i) => i.date))].sort().reverse().slice(0, days);
  const age = new Map(dates.map((d, i) => [d, i]));
  const seenAccn = new Set(), out = [];
  const pool = (items || []).filter((i) => age.has(i.date) && byTicker.has(String(i.ticker).toUpperCase()))
    // One filing listed under a common share and its preferreds is one story, told under the common.
    .sort((a, b) => (secondary.has(String(a.ticker).toUpperCase()) ? 1 : 0) - (secondary.has(String(b.ticker).toUpperCase()) ? 1 : 0));
  for (const it of pool) {
    const c = byTicker.get(String(it.ticker).toUpperCase());
    const key = `${c.cik || it.ticker}|${it.accn}`;
    if (seenAccn.has(key)) continue;
    seenAccn.add(key);
    const s = storyOf(it, c, reads?.[it.accn]);
    if (!s || !(s.weight > -90) || s.kind === "proxy" || s.kind === "label" || !s.section) continue;
    out.push({ ...s, cik: c.cik, age: age.get(it.date), rank: s.weight - PER_DAY * age.get(it.date) });
  }
  // The two sides of one deal: a price that only one of them states is the other's too, and the
  // larger company tells it.
  const joint = new Map();
  for (const s of out) if (s.section === "deals") joint.set(plainHead(s), [...(joint.get(plainHead(s)) || []), s]);
  for (const pair of joint.values()) if (pair.length > 1) {
    const sum = Math.max(...pair.map((s) => s.sum || 0)), rank = Math.max(...pair.map((s) => s.rank));
    pair.sort((a, b) => (b.revenue || 0) - (a.revenue || 0));
    pair[0].rank = rank + 0.01;
    if (sum) pair[0].sum = sum;
  }
  out.sort((a, b) => b.rank - a.rank || a.ticker.localeCompare(b.ticker));
  // One story a company, its strongest. Two companies that filed the same joint release get one.
  const seen = new Set(), heads = new Set();
  const stories = out.filter((s) => {
    const h = plainHead(s);
    // The two sides of a merger often file one release under two lengths of the same headline.
    if (seen.has(s.cik || s.ticker) || [...heads].some((x) => x === h || (Math.min(x.length, h.length) > 40 && (x.startsWith(h) || h.startsWith(x))))) return false;
    seen.add(s.cik || s.ticker); heads.add(h);
    return true;
  });
  return { date: dates[0] || null, dates, stories };
}

// One day of the wire, every filing kept: what is news, the most consequential first, and the routine
// (proxies, notices, filings that say nothing in a sentence). A filing listed under several share
// classes is one row, under the common stock.
export function dayRows(items, companies, reads) {
  const byTicker = tickerMap(companies);
  const secondary = secondaryListingsCached(companies || []);
  const rows = new Map();
  const rank = (i) => (secondary.has(String(i.ticker).toUpperCase()) ? 1 : 0);
  for (const it of [...(items || [])].sort((a, b) => rank(a) - rank(b))) {
    const c = byTicker.get(String(it.ticker).toUpperCase());
    const key = `${c?.cik || it.ticker}|${it.accn || it.url || it.label}`;
    if (rows.has(key)) { rows.get(key).also.push(String(it.ticker).toUpperCase()); continue; }
    const s = storyOf(it, c, reads?.[it.accn]);
    const bare = s.kind === "label" || s.kind === "proxy" || s.kind === "filed";
    rows.set(key, { ...s, headline: bare ? it.label : s.headline, bare, item: it, also: [] });
  }
  const all = [...rows.values()].sort((a, b) => b.weight - a.weight || a.ticker.localeCompare(b.ticker));
  return { news: all.filter((s) => s.section), routine: all.filter((s) => !s.section).sort((a, b) => a.ticker.localeCompare(b.ticker)) };
}
const maps = new WeakMap();
function tickerMap(companies) {
  if (!companies) return new Map();
  if (!maps.has(companies)) maps.set(companies, new Map(companies.map((c) => [String(c.ticker).toUpperCase(), c])));
  return maps.get(companies);
}

// "$6.8 billion, 32% of a year's revenue": the sum a story is about, set against the company.
export function scaleOf(s) {
  if (!(s?.sum > 0)) return null;
  const share = s.revenue > 0 ? (s.sum / s.revenue) * 100 : null;
  return moneyWords(s.sum) + (share >= 1 && share <= 1000 ? `, ${Math.round(share)}% of a year’s revenue` : "");
}

// Lead, second stories, then a column for each section. No section may fill the top of the page, and
// when several companies disclose a breach in the same days it is one story, with the others named.
// The newest day keeps a few of the top places, so that the page moves on a day of smaller news.
export function layout(stories, { tops = 6, perSection = 5, today = 3 } = {}) {
  const real = stories.filter((s) => !s.brief);
  const top = [], count = {};
  for (const s of real) {
    if (top.length >= tops + 1) break;
    if ((count[s.section] || 0) >= 3 || (s.kind === "breach" && top.some((x) => x.kind === "breach"))) continue;
    count[s.section] = (count[s.section] || 0) + 1;
    top.push(s);
  }
  const isNew = (s) => s.age === 0;
  const fresh = real.filter((s) => isNew(s) && !top.includes(s) && s.kind !== "filed" && !(s.kind === "breach" && top.some((x) => x.kind === "breach")));
  for (let have = top.filter(isNew).length; have < today && fresh.length; have++) {
    // The weakest older story gives up its place; the lead never does.
    const out = top.findLastIndex((s, i) => i > 0 && !isNew(s));
    if (out < 1) break;
    top.splice(out, 1);
    top.push(fresh.shift());
  }
  for (const s of top) if (s.kind === "breach") s.alike = real.filter((x) => x.kind === "breach" && x !== s).map((x) => x.ticker);
  const used = new Set(top);
  const sections = SECTIONS.map(([key, title]) => ({ key, title, stories: stories.filter((s) => s.section === key && !used.has(s) && s.kind !== "filed").slice(0, perSection) })).filter((x) => x.stories.length);
  return { lead: top[0] || null, top: top.slice(1), sections };
}

// ---- the standing record: lines that hold on any day -----------------------------------------------
// Facts of the same kind as the news, from annual reports already on file, for the days when nothing
// is filed. The slate turns over with the date it is given.
const STANDING = { recordRevenue: 1, marginHigh: 1, sharesDown: 1, firstDecline: 1, firstLoss: 1, marginLow: 1, backToProfit: 1 };
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export function standingRecord(companies, date, n = 21) {
  const secondary = secondaryListings(companies);
  const byKey = new Map();
  for (const c of companies || []) {
    if (secondary.has(String(c.ticker).toUpperCase()) || c.quarantine || !c.periodEnd) continue;
    if (Date.parse(date + "T00:00:00Z") - Date.parse(c.periodEnd + "T00:00:00Z") > 460 * 86400000) continue;
    if (!(topLineRevenue(c.lines || {}, c) >= 2e9)) continue;
    for (const f of annualFacts(c, null)) {
      if (!STANDING[f.key] || (f.key === "recordRevenue" && f.weight < 16) || (f.key === "backToProfit" && f.weight < 45) || (f.key === "sharesDown" && !/eighth|ninth/.test(f.text))) continue;
      const chart = chartFor(c, { basis: "fy", period: c.periodEnd }, f.metric);
      if (!chart) continue;
      if (!byKey.has(f.key)) byKey.set(f.key, []);
      byKey.get(f.key).push({ ticker: String(c.ticker).toUpperCase(), name: headlineName(c.name), fy: c.fy, headline: `${headlineName(c.name)} ${f.text}`, deck: f.tail, chart, o: hash(`${date}|${c.ticker}`) });
    }
  }
  for (const v of byKey.values()) v.sort((a, b) => a.o - b.o);
  const out = [], seen = new Set();
  for (let i = 0; out.length < n && i < 60; i++) for (const v of byKey.values()) {
    const s = v[i];
    if (s && !seen.has(s.ticker) && out.length < n) { seen.add(s.ticker); out.push(s); }
  }
  return out;
}
