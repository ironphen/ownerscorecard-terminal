// Reads an 8-K and the press release attached to it. Two things come out, both the company's own
// words: the release's headline with its opening sentence, and the opening sentence under each 8-K
// item. No sentence is written here; anything the rules cannot place comes back null.

const ENT = {
  times: "×", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", ndash: "–", mdash: "—", minus: "-",
  rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bull: "•", middot: "·", hellip: "…", reg: "®", trade: "™", copy: "©", sect: "§",
  eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", oacute: "ó", iacute: "í", aacute: "á", ntilde: "ñ", ccedil: "ç", cent: "¢", pound: "£", euro: "€", yen: "¥", zwnj: "", shy: "",
};
// Windows-1252 code points that arrive as numeric references.
const CP = { 145: "‘", 146: "’", 147: "“", 148: "”", 149: "•", 150: "–", 151: "—", 153: "™", 133: "…", 160: " " };
export const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => char(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => char(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? ENT[n.toLowerCase()] ?? m);
const char = (c) => { try { return CP[c] ?? String.fromCodePoint(c); } catch { return ""; } };

// Paragraph-level text in reading order. A source line break inside a paragraph is only a space;
// <br> is kept as a break, because a headline is often set on two of them.
export function textBlocks(html) {
  const s = String(html || "")
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<(head|style|script|ix:header)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(sup)\b[^>]*>\s*(?:\(?\d{1,2}\)?|[®™*†‡]|&#(?:174|8482);|&reg;|&trade;)\s*<\/\1>/gi, "")
    .replace(/<(type|sequence|filename|description)>[^\n<]*/gi, "")
    .replace(/\s+/g, " ")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/?(p|div|tr|table|h[1-6]|li|ul|ol|hr|center|body|td|th)\b[^>]*>/gi, "\u0001")
    .replace(/<[^>]+>/g, "");
  return decode(s).split("\u0001")
    .map((b) => b.replace(/[\u200b\u200e\u200f\ufeff\u00ad]/g, "").replace(/[ \t\u00a0\u2000-\u200a\u202f\u3000]+/g, " ").replace(/ *\n */g, "\n").trim())
    .filter(Boolean);
}

const MONTH = "(?:Jan(?:uary|\\.)?|Feb(?:ruary|\\.)?|Mar(?:ch|\\.)?|Apr(?:il|\\.)?|May|June?\\.?|July?\\.?|Aug(?:ust|\\.)?|Sept?(?:ember|\\.)?|Oct(?:ober|\\.)?|Nov(?:ember|\\.)?|Dec(?:ember|\\.)?)";
const DATE = new RegExp(`\\b${MONTH} \\d{1,2}(?:st|nd|rd|th)?,? ?20\\d\\d`, "i");
const DATE_LINE = new RegExp(`^(?:(?:for|date[d:]*|released?:?|issued:?|news:?|monday|tuesday|wednesday|thursday|friday)[ ,:]*)*${MONTH} \\d{1,2},? ?20\\d\\d[ .,|–-]*(?:at )?(?:\\d{1,2}:\\d\\d.*)?$`, "i");
const WIRE = /(PR ?Newswire|GLOBE ?NEWSWIRE|BUSINESS WIRE|ACCESS ?Newswire|Newsfile|EIN Presswire)/i;

// The paragraph that opens "HOUSTON, December 21, 2026 – Archrock, Inc. today announced ...".
export function isDateline(b) {
  const h = b.slice(0, 260);
  if (b.length < 70) return false;
  if (WIRE.test(h) && /[–—-]/.test(h)) return true;
  const m = DATE.exec(h);
  if (m && m.index < 110 && /^\s*(?:\)|,)?\s*(?:\/[^/]+\/|\([^)]*\))?\s*(?:[–—:|-]|\.\.)/.test(h.slice(m.index + m[0].length))) return true;
  return /\b(today|recently) (announced|reported|declared|released|provided|issued|completed)|(announced|reported) (today|that)/i.test(b.slice(0, 500));
}

const JUNK = [
  /^\(?(exhibit|ex)[\s.-]*99/i, /^(ex|exhibit) ?-? ?\d/i, /^\d{1,3}$/, /\.(htm|html|txt|pdf)$/i, /^(for )?immediate release/i, /^for (more|further|additional) information/i,
  /^(news|press|media|company|corporate|earnings|financial)? ?(release|news|announcement|statement)s?\b[: ]*$/i, /^(news|press) release\b.{0,40}$/i,
  /^(media|investor|investors|press|analyst|company|corporate|public|ir|pr)?[ ,&/]*(investor|media|press|public|shareholder|analyst)?s?[ &]*(relations|contacts?|inquiries)\b/i,
  /^contacts?\b/i, /\bcontacts?:$/i, /@|\bhttps?:|\bwww\.|\.com$|bit\.ly/i, /^\+?[\d(][\d\s().-]{8,}$/, /\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}/, /^(nasdaq|nyse|otc|tsx|symbol|ticker|stock symbol|traded)\b.{0,40}$/i,
  /^(filed by|commission file|source|page|logo|graphic|image|follow|read:|subject:|re:|from:|to:|date:|draft|confidential|embargo)/i, /^\d+ [A-Z][\w .]+(street|st\.|avenue|ave|road|drive|blvd|boulevard|parkway|lane|way|suite)\b/i,
  /^[A-Z][A-Za-z .]+,? [A-Z]{2} \d{5}/, /^(table of contents|contents|summary|highlights?|overview)$/i, /^company release\b/i, /^business ?wire$/i,
];
const isJunk = (b) => DATE_LINE.test(b) || JUNK.some((r) => r.test(b));

// The verbs a release headline turns on. A line without one is a company name, a slogan or an address.
const VERB = new RegExp("\\b(" + [
  "announc\\w+", "report\\w*", "appoint\\w*", "names", "named", "to (?:acquire|be acquired|merge|sell|present|host|join|combine|redeem|participate|release|expand|invest|launch|purchase|retire|become|divest|hold|move|build|explore|commence|separate|spin|webcast|succeed|transition|exit|close|offer|lead|delist|transfer|raise|webcast|discuss|issue|change|supply|develop|repurchase|deliver|bring|add|provide|return|reduce|double|pay|ring|report|list|replace|accelerate|advance|unite|voluntarily)",
  "acquir\\w+", "clos(?:e|ing)", "begin\\w*", "execut(?:es|ed)", "submit\\w*", "discloses?", "responds?", "seeks?", "offers?", "complet\\w+", "declar\\w+", "pric(?:es|ing)", "increas\\w+", "decreas\\w+", "rais(?:es|ed)", "lowers?", "cuts?", "reduc\\w+", "receiv\\w+", "secur(?:es|ed)", "signs?", "signed", "enter(?:s|ed)", "clos(?:es|ed)", "launch\\w*", "expand\\w*", "provid\\w+", "updat\\w+", "issu(?:es|ed)", "schedul\\w+", "sets?", "deliver\\w*", "posts?", "achiev\\w+", "initiat\\w+", "implement\\w*", "authoriz\\w+", "approv\\w+", "reaffirm\\w*", "confirm\\w*", "elect\\w*", "promot\\w+", "welcom\\w+", "strengthen\\w*", "extend\\w*", "amends?", "sells?", "sold", "divest\\w*", "purchas\\w+", "refinanc\\w+", "award\\w*", "wins?", "won", "publish\\w*", "outlin\\w+", "highlight\\w*", "unveil\\w*", "introduc\\w+", "present\\w*", "resum\\w+", "suspend\\w*", "terminat\\w+", "withdraw\\w*", "files?", "filed", "commenc\\w+", "agree(?:s|d)", "respond\\w*", "comment\\w*", "adopt\\w*", "regain\\w*", "reveal\\w*", "retir\\w+", "step\\w* down", "passing", "transition\\w*", "successful\\w*", "expects?", "rebrand\\w*", "becomes?", "(?:re)?joins?", "rejoin", "nominat\\w+", "adds?", "evolv\\w+", "positions", "confirm\\w*", "hires?", "taps", "unites?", "wins", "grants?", "granted", "obtain\\w*", "exceed\\w*", "grows?", "grew", "surpass\\w*", "results", "sees", "reach\\w*", "establish\\w*", "plans?", "form(?:s|ed)", "invests?", "doubles", "discontinu\\w+", "separat\\w+", "spin-?off", "exercis\\w+", "redeem\\w*", "upsiz\\w+", "accelerat\\w+", "advanc\\w+", "demonstrat\\w+", "meets?", "met", "selected", "selects", "partner\\w*", "collaborat\\w+", "transform\\w*", "streamlin\\w+", "realign\\w*", "restructur\\w+", "prepay\\w*", "repay\\w*", "repurchas\\w+", "invit\\w+", "issues", "shares?", "earnings", "dividend", "outlook",
].join("|") + ")\\b", "i");

const SMALL = new Set("a an and as at but by for from in into nor of on or per the to vs via with".split(" "));
const LEGAL = /[,\s]*\b(incorporated|inc|corporation|corp|company|co|ltd|limited|plc|llc|lp|l\.p|n\.v|s\.a|holdings?|group|the)\b\.?/gi;
export const bareName = (s) => String(s || "").replace(/\(.*?\)/g, "").replace(LEGAL, "").replace(/[^a-z0-9]+/gi, "").toLowerCase();

// A headline set in capitals, put back in the case the release itself uses for each word.
export function uncap(line, body) {
  const letters = line.replace(/[^A-Za-z]/g, "");
  if (letters.length < 8 || (line.match(/[A-Z]/g) || []).length / letters.length < 0.75) return line;
  const seen = new Map();
  for (const w of body.match(/[A-Za-z][A-Za-z'’&.]*[A-Za-z]|[A-Za-z]/g) || []) {
    const k = w.toLowerCase(), m = seen.get(k) || {};
    m[w] = (m[w] || 0) + 1; seen.set(k, m);
  }
  return line.replace(/[A-Za-z][A-Za-z'’&.]*[A-Za-z]|[A-Za-z]/g, (w, i) => {
    const k = w.toLowerCase();
    if (k === "a" && /(?:series|class|loan) $/i.test(line.slice(0, i))) return "A";
    if (i > 0 && SMALL.has(k)) return k;
    const forms = Object.entries(seen.get(k) || {}).sort((a, b) => b[1] - a[1]);
    // An acronym is always in capitals; a name keeps its capital; any other word takes one.
    const best = forms[0]?.[0];
    if (best && best !== k && !(best === w && w.length > 5 && forms.length > 1)) return best === w && w.length > 5 ? cap(k) : best;
    return cap(k);
  });
}
// A dateline that ran into the headline: "... to its Board of Directors SAN JOSE, Calif."
const STATE = "Ala|Ariz|Ark|Calif|Colo|Conn|Del|Fla|Ga|Ill|Ind|Kan|Ky|La|Mass|Md|Mich|Minn|Miss|Mo|Mont|Neb|Nev|N\\.H|N\\.J|N\\.M|N\\.Y|N\\.C|N\\.D|Ohio|Okla|Ore|Pa|R\\.I|S\\.C|S\\.D|Tenn|Texas|Tex|Utah|Vt|Va|Wash|W\\.Va|Wis|Wyo|[A-Z]{2}|Alabama|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maryland|Massachusetts|Michigan|Minnesota|Missouri|Nebraska|Nevada|New Jersey|New York|North Carolina|Oklahoma|Oregon|Pennsylvania|Tennessee|Virginia|Washington|Wisconsin";
const offCity = (s) => {
  const m = new RegExp(`\\s((?:[A-Z][A-Z.]+)(?: [A-Z]{2,}){0,2}|(?!Officer|President|Director|Chair)[A-Z][a-z]+(?: [A-Z][a-z]+)?), (?:${STATE})\\.?,?$`).exec(s);
  return m && !/\b(?:in|at|of|near|to|and|for|from)$/i.test(s.slice(0, m.index)) ? s.slice(0, m.index) : s;
};
const cap = (s) => s[0].toUpperCase() + s.slice(1);

const tidy = (s) => s.replace(/([A-Z]{4,})TM\b/g, "$1").replace(/\s+/g, " ").replace(/\s+([,.;:!?%])/g, "$1").replace(/[®™©*†‡]/g, " ").replace(/ {2,}/g, " ").replace(/ ’/g, "’").replace(/\(\d\)$/, "").replace(/[\s:;,–—-]+$/, "").replace(/\.$/, "").trim()
  // An office cut short by the page's own line break.
  .replace(/\b(Chief (?:Executive|Financial|Operating|Marketing|Legal|Accounting|Technology|Commercial|Risk|People|Medical|Scientific))$/, "$1 Officer");
// A line that cannot be the end of a headline: it stops on a joining word, or the next starts on one.
const HANGS = /(?:\b(?:and|or|of|the|a|an|to|for|with|in|on|at|by|from|its|as|new|chief|vice|senior|executive|chief \w+|into|through|declares?|first|second|third|fourth|quarterly|over|that|per|under|between|including|announces?|provides?|expanded|increased|its|their|reports?|million share)|\$[\d.]+|[,&–—-])$/i;
const ENDS_ON_LETTER = /\b(?:Loan|Class|Series|Phase|Vitamin|Tranche) A$/;
const CARRIES = /^(?:and|or|of|to|for|with|in|on|at|by|from|as|into|through|over|its|officer|directors?|million|billion|results|per|under|during|&)\b/i;

export function readRelease(html, name, ticker = "") {
  const blocks = textBlocks(html).slice(0, 80);
  if (!blocks.length) return null;
  const body = blocks.join(" ");
  if (/blackout period/i.test(body.slice(0, 900))) return { skip: "blackout" };
  if (/ability to trade securities|401\(k\) plan and your/i.test(body.slice(0, 900))) return { skip: "plan notice" };
  if (/Appendix 3|(?:given|lodged) (?:to|with) (?:the )?ASX/i.test(body.slice(0, 900))) return { skip: "exchange form" };
  let end = blocks.findIndex((b) => isDateline(b));
  if (end < 0) end = Math.min(blocks.length, 14);
  const co = bareName(name);
  const lines = [];
  blocks.slice(0, Math.min(end, 40)).forEach((b, bi) => {
    // A pair of <br> lines inside one block belong together unless one of them is boilerplate.
    for (const l of b.split("\n")) { const t = l.trim(); if (t && !isJunk(t)) lines.push({ t, bi }); }
  });
  const dated = end < blocks.length && isDateline(blocks[end]);
  const first = String(name || "").split(/[\s,]+/)[0].toLowerCase();
  let headline = null;
  // A release converted from an image or a slide arrives as one long run: the headline is what stands
  // between the company's name and the dateline.
  if (blocks[0].length > 400 && first.length > 2) {
    const run = blocks[0].replace(/\s+/g, " "), d = DATE.exec(run.slice(60));
    const at = run.toLowerCase().indexOf(first);
    if (d && at >= 0 && at < 60 + d.index && !/presentation|slide/i.test(run.slice(0, 200))) {
      const t = run.slice(at, 60 + d.index).trim().replace(/\s*[–(—-]+\s*$/, "").replace(/,$/, "").replace(/\s+(?!Officer|President|Director|Chair)[A-Z][a-z]+(?: [A-Z][a-z]+)?, [A-Z][A-Za-z.]+,?$/, "");
      if (t.length > 25 && t.length < 125 && VERB.test(t) && !HANGS.test(t)) headline = tidy(uncap(offCity(t), run.slice(60 + d.index)));
    }
  }
  for (let i = 0; i < lines.length && !headline; i++) {
    const at = lines[i];
    if (at.t.length > 260 || /^[•·●▪◦-]/.test(at.t)) continue;
    let s = at.t, j = i;
    const bare = bareName(s);
    const nameOnly = bare.length > 2 && bare.length <= co.length + 14 && (co.startsWith(bare) || bare.startsWith(co)) && !VERB.test(s);
    const caps = (x) => { const l = x.replace(/[^A-Za-z]/g, ""); return l.length > 3 && l === l.toUpperCase(); };
    // Lines of one headline: a name standing alone, a line that hangs, a next line that carries on.
    while (lines[j + 1] && s.length < 230 && lines[j + 1].t.length < 200 && !/^[•·●▪◦-]/.test(lines[j + 1].t) &&
      ((j === i && nameOnly && caps(s) === caps(lines[j + 1].t) && !lines[j + 1].t.toLowerCase().startsWith(first)) || (HANGS.test(s) && !ENDS_ON_LETTER.test(s)) || (CARRIES.test(lines[j + 1].t) && (/^[a-z]/.test(lines[j + 1].t) || caps(s) || /^(?:officer|directors?|million|billion|results|per share)\b/i.test(lines[j + 1].t))))) s += " " + lines[++j].t;
    if (s.length < 18 || s.length > 260 || !VERB.test(s) || s.split(" ").length < 4) continue;
    if (/^(contact|conference call|this|we |our |dear|on [A-Z][a-z]+ \d)/i.test(s)) continue;
    if (HANGS.test(s) && !ENDS_ON_LETTER.test(s)) continue;
    // A document with no dateline may be a slide deck, a form or a contract: its line has to name the company.
    if (!dated && (s.length > 170 || !(s.toLowerCase().includes(first) || (ticker.length > 1 && new RegExp(`\\b${ticker.replace(/[^A-Z0-9]/g, "")}\\b`).test(s))))) continue;
    s = s.split(/ [§•▪●] /)[0].replace(/^(?:pg\.?|page) ?\d+ of \d+ /i, "");
    if ((nameOnly && j === i) || /presentation|exhibit 99|prepared for|^\S+ × /i.test(s)) continue;
    s = offCity(s);
    headline = tidy(uncap(s, blocks.slice(end).join(" ").slice(0, 30000)));
  }
  const lead = dated ? leadSentence(blocks.slice(end, end + 3).join(" ").replace(/\n/g, " ")) : null;
  return headline || lead ? { headline, lead, figure: dated ? resultLine(blocks.slice(end, end + 30)) : null } : null;
}

const ABBR = /(?:\b(?:[Ii]nc|INC|[Cc]orp|CORP|Co|[Ll]td|LTD|PTE|Pte|L\.P|No|Nos|Mr|Mrs|Ms|Dr|Jr|Sr|St|vs|U\.S|U\.K|N\.A|N\.V|S\.A|S\.p\.A|a\.m|p\.m|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec|approx|Rule|Sec|Art|Ph\.D|M\.D|D\.C|LLC|Va|Pa|Calif|Mass|Tex|Fla|Ill|Conn|Minn|Mich|Wis|Wash|Tenn|Ariz|Colo|Ga|Bros|plc|[A-Z]))\.$/;
export function sentences(text) {
  const out = [];
  let start = 0;
  const re = /[.!?][”"')\]]*\s+(?=[“"'A-Z0-9•]|\([a-z]\))/g;
  let m;
  while ((m = re.exec(text))) {
    const s = text.slice(start, m.index + 1);
    if (ABBR.test(s) || /\b(?:the “?Company)$/.test(s)) continue;
    out.push(text.slice(start, m.index + m[0].length).trim());
    start = m.index + m[0].length;
  }
  if (text.slice(start).trim()) out.push(text.slice(start).trim());
  return out;
}

// Parentheses that only define a term or give a ticker are dropped from the quoted sentence.
const strip = (s) => s
  .replace(/\s*\((?=[^)]*(?:“|”|"|NYSE|Nasdaq|NASDAQ|OTC|TSX|LSE|Euronext|ASX|NYSE American|Cboe))[^()]*(?:\([^()]*\)[^()]*)*\)/gi, "")
  .replace(/[®™]/g, "").replace(/\s+([,.;:])/g, "$1").replace(/ and (?=(?:today )?(?:reported|announced|today)\b)/, " ").replace(/,{2,}/g, ",").replace(/\b(Inc|Corp|Co|Ltd)\.\.$/, "$1.")
  .replace(/(\d|\bguidance)\(\d\)/g, "$1").replace(/\b([Ii]nc|[Cc]orp|[Ll]td|PLC|plc|Corporation|Limited|Company|N\.A)(\.?), (today|announced|reported|declared|has)\b/g, "$1$2 $3").replace(/\s{2,}/g, " ").trim();
export const MAX_LEAD = 420;

function leadSentence(p) {
  let s = p.replace(/\s+/g, " ").trim();
  // Take the dateline off the front: the city, the date, the wire service.
  const m = /^.{0,170}?(?:\b20\d\d\b\)?|NEWSWIRE|Newswire|BUSINESS WIRE)[^A-Za-z“"]{0,6}(?:(?:\(|\/)?[A-Za-z ]*(?:Newswire|NEWSWIRE|BUSINESS WIRE)[A-Za-z ,]*(?:\)|\/)?)?\s*(?:[)/.]*\s*(?:[–—:|]|-{1,2}|\.\.\.)+\s*)+/.exec(s);
  if (m && m[0].length < 230) s = s.slice(m[0].length);
  // "Waterloo, Ontario - ", "WALLA WALLA, Wash., ": what is left of a dateline the pattern above missed.
  for (let k = 0; k < 3; k++) {
    const city = /^((?:[A-Z][\w.'’]*|and|of|the|&|[,/()]|\s|20\d\d|\d{1,2})+?)\s*(?:[–—─―-]{1,2}|\/)\s+(?=[“A-Z(i])/.exec(s.slice(0, 140));
    if (!city) break;
    s = s.slice(city[0].length);
  }
  s = s.replace(/^(?:[A-Z]{3,}[A-Z ]*, [A-Z][a-z]+\.,?\s+)/, "");
  const first = strip(sentences(s)[0] || "");
  if (first.length < 40 || (DATE.test(first) && first.length < 80) || first.length > MAX_LEAD || !/[.!?]”?$/.test(first) || !/^[“"A-Za-z0-9]/.test(first) || /^(?:today|has|have|and|announced|reported|that)\b/.test(first)) return null;
  return first;
}

// The 8-K's own text: each item code with the first sentences under it.
export function readItems(html) {
  const blocks = textBlocks(html);
  const text = [];
  // An item number often sits in a table cell or line of its own, apart from its title.
  for (const b of blocks) for (const l of b.split("\n")) if (l.trim()) text.push(l.trim());
  const out = [];
  let cur = null;
  for (let i = 0; i < text.length; i++) {
    const m = /^item\s*(\d\.\d\d)\b\.?:?\s*(.*)$/i.exec(text[i]);
    if (m) { cur = { code: m[1], body: [] }; out.push(cur); continue; }
    if (/^signatures?\.?$/i.test(text[i])) cur = null;
    if (cur && cur.body.join(" ").length < 6000) cur.body.push(text[i]);
  }
  return out.filter((x) => x.code !== "9.01").map((x) => {
    // The body starts at the first full sentence; what stands before it is the item's title. A
    // paragraph broken across source lines is joined back together first.
    let start = x.body.findIndex((l) => l.length > 70 && !/^(Departure|Election|Appointment|Compensatory|Entry into|Termination of|Creation of|Results of|Regulation FD|Submission|Amendments? to|Material Modif|Unregistered|Completion of|Changes? in|Costs Assoc|Notice of|Non-Reliance|Triggering|Financial Statements|Other Events|\([a-z]\)\s*$)/i.test(l));
    if (start < 0) start = x.body.findIndex((l) => /^(On|In|Effective|As)\b/.test(l));
    if (start < 0) return null;
    while (start > 0 && /^(On|In|Effective|As|The|At)\b/.test(x.body[start - 1]) && x.body[start - 1].length < 70) start--;
    const all = sentences(x.body.slice(start).join(" ").replace(/\s+/g, " "));
    // Cross-references and closing formulas say nothing on their own.
    const said = all.map(strip).filter((s) => s.length > 30 && s.length < 900 &&
      !/^(?:\([a-z]\) )?(?:The (?:information|disclosure|foregoing|terms of|text of|full text|description)|This (?:Current )?Report|Pursuant to the requirements|A copy of|Item \d)|incorporated (?:herein )?by reference|qualified in its entirety/i.test(s));
    // News of the day comes before a recital of what was disclosed earlier.
    const old = (s) => /^As (?:previously|first|initially)|^In connection with (?:the |its )?previously/i.test(s);
    const dated = said.filter((s) => !old(s) && /^(?:\([a-z]\) )?(?:On|Effective|Beginning|Concurrently) /.test(s));
    const lead = dated.length ? dated : said.length && !old(said[0]) ? [said[0]] : said.filter(old);
    const keep = [...new Set([...lead, ...said])].slice(0, 4);
    return keep.length ? { code: x.code, text: keep } : null;
  }).filter(Boolean);
}

// The first line of a results release that gives the top or bottom line with its change or amount.
const LINE = /^.{0,60}?\b(revenues?|(?:net |total |comparable )?sales|net (?:income|loss|earnings)|earnings per|operating (?:income|profit)|EPS)\b/i;
const MOVED = /\b(increas\w+|decreas\w+|up|down|grew|rose|fell|declin\w+|of|was|were|totaled|compared)\b/i;
function resultLine(blocks) {
  for (const b of blocks) {
    for (const raw of sentences(b.replace(/\n/g, " "))) {
      const s = strip(raw.replace(/^[•·●▪◦§\s–-]+/, ""));
      if (s.length < 30 || s.length > 240 || !LINE.test(s) || !MOVED.test(s) || !/\$\s?\d/.test(s)) continue;
      if (/forward-looking|guidance|expect|outlook|non-GAAP|webcast|definition|reconcil/i.test(s)) continue;
      if (!/^[A-Z“]/.test(s)) continue;
      return s.replace(/[;,]$/, "").replace(/ and$/, "");
    }
  }
  return null;
}
