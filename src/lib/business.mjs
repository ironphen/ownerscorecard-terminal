// Which of a filing's own sentences may stand as the description of the company, and what its flags
// and customer sentences can be trusted to say. Shared by the page hero, the Manual and the pipeline.

// A weak lede: the extracted Item 1 sentence is about the company's contracts or
// structure, not what it does, so the hero should fall back to the computed phrase.
const WEAK_LEDE = /\b(entered into|agreements?|arrangements?)\b[^.]{0,50}\b(contractor|third part|provider|supplier|vendor|counterpart)/i;
// A sentence that the ranking surfaced but that does not actually say what the business
// is: a strategy or aspiration, a governance note, a production or sales-channel detail,
// or one named segment standing in for the whole. When the hero is one of these, the
// computed industry phrase is the better opener, so we treat the verbatim as weak.
const NOT_A_DESCRIPTION = new RegExp(
  "^(" +
    "we are (leveraging|committed to|pursuing|executing|positioned|transforming|dedicated to|focused on (being|delivering|creating))|" +
    "we (strive|seek|aim|intend|plan|continue to|are confident)|" +
    "we (will|shall|must) (strive|seek|aim|intend|plan|continue|evaluate|remain)|" +
    "our (public benefit |corporate )?(purpose|mission|vision|strateg|goals?|values|history|story|charter|culture)|" +
    "we (centrally )?produce our|" +
    "we (currently )?(market|sell)\\b[^.]{0,70}\\b(directly through|in (more than|over|excess of)|across (the )?(globe|world|\\d))|" +
    "we operate (our|the) business through|" +
    "[A-Z][a-z]+ includes our\\b" +
  ")",
  "i"
);
// One segment's description standing in for the whole company: the sentence's SUBJECT is a named
// segment ("AZZ Precoat Metals segment provides...", "The Electrical segment manufactures..."), so
// it describes a part, never the business. The verb must sit right against the segment subject
// (only a short alias or quote between: 'segment ("AIS") represents'), so a whole-company sentence
// that merely mentions a segment ("...operates in one business segment, the manufacture and sale
// of pumps") is untouched; a "we"-led sentence is the company speaking, so it is exempt too.
// Measured against every stored lede and brief: 37 flagged, each one a single-segment or
// segment-boilerplate sentence, no whole-company description among them.
const SEGMENT_SUBJECT = /^(?!we\b|We\b)[^.]{0,60}[Ss]egment\b\s*(?:\([^)]{0,30}\))?\s*["'”’]?\s*(?:also\s+|primarily\s+|mainly\s+|currently\s+|generally\s+)?(?:[A-Z]{2,6}\s+)?(?:provides?|represents?|includes?|consists?|comprises?|offers?|is|are|produces?|manufactures?|sells?|serves?|delivers?|designs?|engages?|engaged)\b/;
// Boilerplate or non-company sentences that occasionally lead the extraction: the
// auditor's own statement (the PCAOB independence language from the audit report), a
// named property standing in for the business, or a forward-looking / mission line. When
// the hero is one of these, the computed industry phrase is the better opener.
const LEAKED = /public accounting firm|registered with the pcaob|\bstudio lot\b|we expect to (continue|make|invest|incur|spend)\b|deliver value and|operates under a consistent business/i;
// A leaked all-caps heading or banner the extraction mistook for a sentence: a long run of
// uppercase before any lowercase (Kroger's "OUR VALUE CREATION MODEL…", a stray "MANAGEMENT'S
// DISCUSSION AND ANALYSIS…", an "MD&A ABOUT…" prefix). Not a description, so the hero falls back to
// the segment mix or the computed phrase. Measured against every stored lede: matches only genuine
// headings, no real description.
const ALLCAPS_HEADING = /^[A-Z0-9][A-Z0-9 ,&'’.\/-]{17,}/;
// The GLUED HEADING, title-cased rather than all-caps, so the guard above cannot see it: the
// extractor joins the registrant's name to the section heading that follows it and then to the
// first sentence underneath, and the result opens a company page describing the wrong thing
// entirely. Texas Pacific Land shipped "Texas Pacific Land market Conditions Average West Texas
// Intermediate oil prices for the year ended December 31, 2025 were down approximately 15%..." —
// a page about a land-and-royalty business opening on the price of oil.
//
// The tell is a closed vocabulary, not a shape: these are the standard 10-K section headings, and
// a sentence that genuinely describes what a company does never contains one. Kept deliberately
// small and literal for that reason — "Results of Operations" cannot appear in a description of a
// business, while a shape rule (lowercase word followed by two capitalised words) would convict
// "…serves the Gulf Coast Region and…" and every other legitimate proper noun.
const GLUED_HEADING = /\b(market conditions|results of operations|recent developments|executive overview|business overview|critical accounting|liquidity and capital|quantitative and qualitative|management['’]s discussion|forward[- ]looking statements|table of contents)\b/i;
// A competition list ("Our competitors include banks, thrifts…") or an operating-process sentence
// ("We normally purchase our feedstocks weeks before…") that the extraction took for a description.
// Render-time twin of the fetch scorer's BIZ_NOTDESC, so a name already carrying one of these in
// the data falls back to the segment mix or the phrase now, without waiting on a re-fetch.
const NOT_DESC = /\bcompetitors?\s+(include|are|consist|compete|comprise)|^(we|our)\s+(normally|typically|generally|usually|principally|routinely)\s+(purchase|buy|sell|acquire|obtain|source|procure|market|distribute|manufacture|produce)\b/i;
// A sentence describing one of the company's products, not the company: "Apple Vision Pro is the
// Company's spatial computer based on its visionOS operating system." The "<thing> is the Company's
// <thing>" form means the subject is a product or subsidiary the company owns, never the company
// itself — so fall back to the segment mix. (A real company description says "<Company> is a …",
// never "is the Company's …".)
const PRODUCT_REF = /\bis\s+the\s+(compan|registrant|firm|group|corporation|business|parent)\w*['’]s\b/i;
// The company's product catalog, not the company: "The Company's line of smartwatches ... includes
// Apple Watch Series 11, Apple Watch SE 3 and Apple Watch Ultra 3." A sentence whose subject is the
// company's LINE of products and whose verb enumerates them is a spec list; the segment mix or the
// computed phrase says what the business is. "Line(s) of business" is the whole company, so exempt.
// Measured against every stored lede and brief: flags only Apple's two watch/headphone spec lines.
const PRODUCT_LINE = /^the (?:compan|registrant|firm|group)\w*['’]s\s+(?:line|lineup)s?\s+of\s+(?!business)[^.]{0,60}?\bincludes?\b/i;

// ---- truncation artifacts: broken text, dropped rather than rendered ----
// The sentence splitter occasionally breaks on a dotted abbreviation ("J.P.", "U.S.", "W.R."),
// leaving fragments in the stored data. Fixed at render time (the stored data refreshes later):
// a sentence that starts mid-word or on stray junk (an orphaned "(the "Company") is..." whose
// subject the splitter severed), ends dangling on a conjunction/article or on a preposition still
// pointing at its abbreviation ("under review by U.S."), or opens on the orphaned tail of a split
// name ("[Under the J.P.] Morgan and Chase brands, the Firm serves..."). Each pattern measured
// against every stored lede and brief (2,896 + 5,442): ~82 flagged, all genuinely broken text.
const TRUNC_START = /^[^A-Z0-9"“‘À-Þ]/;
// a bare conjunction or article can never end a sentence (a stranded preposition can: "we live in.")
const TRUNC_END = /\s(?:and|or|but|nor|the|an|a|of|versus|vs)$/i;
// a preposition/conjunction left pointing at a dotted abbreviation that needed its noun:
// "review by U.S. [Congress]", "provider of U.S. [LNG]" — but "in both the U.S. and U.K." is whole.
const TRUNC_ABBR = /\s(?:and|or|but|of|by|for|with|to|in|on|at|as|from|into|under|through|between|per)\s+(?:[A-Z]\.)+$/;
const WHOLE_ABBR = /\b(?:the|both)\s+(?:[A-Z]\.)+(?:,?\s+(?:and|or)\s+(?:[A-Z]\.)+)+$/;
// The orphaned-intro signature: a short verbless noun-phrase intro no legitimate opener explains
// (not a preposition, participle, determiner or pronoun), ending in a bare plural common noun,
// followed by a complete determiner-led clause — "Morgan and Chase brands, the Firm serves..."
// A real subject ("Chevron Corporation, together with..."), a possessive ("Kodak's products,"),
// a scene-setter ("Under the...", "Driven by...", "To that end,") and a serial-verb list
// ("Hormel develops, processes, and distributes...") all fall through one of the exemptions.
const INTRO_VERB = /\b(?:is|are|was|were|has|have|had|will|would|can|could|may|might|must|shall|should|do|does|did|provides|offers|serves|operates|sells|makes|owns|develops|designs|manufactures|produces|delivers|includes|consists|comprises|focuses|specializes|markets|represents|maintains|employs|engages|generates|earns|holds|runs|leases|invests|acquires|builds|creates|supports|enables|helps|works|uses|derives|reports|expects|believes|intends|continues|remains|became|become|becomes|grew|sold|held|ran|combines|connects|drives|leads|brings|turns|gives|takes|keeps|means|shows|allows|delivered|launched|announced|introduced|completed|acquired|expanded)\b/i;
const INTRO_OPENER = /^(?:In|On|At|As|By|For|To|From|With|Under|Over|Through|Throughout|Across|Beyond|Between|Alongside|Together|Since|During|After|Before|Following|Prior|Beginning|Headquartered|Based|Founded|Formed|Established|Incorporated|Organized|Originally|Today|Currently|Additionally|Historically|Collectively|Traditionally|Also|However|Moreover|Further|Now|Like|Unlike|Via|Per|Amid|Among|Within|Without|Once|While|Although|Though|Whether|Because|If|When|Where|Beside|Besides|Against|Around|Above|Below|Near|Outside|Inside|Despite|Notwithstanding|Thus|Therefore|Then|Here|There|Overall|Meanwhile|Upon|Put|Every|And|But|So|Yet|More|Most|Ancillary|Subsequent|Pursuant|Consistent|Similar)$/;
const INTRO_SUBJECT = /^(?:The|A|An|Our|We|Its|It|This|These|Those|They|My|His|Her|Their|Your|Each|Some|Many|All|Both|No|One|Two|Three|Several)$/i;
function orphanIntro(s) {
  const m = String(s).match(/^([^,.;:]{2,60}),\s+([^,.]{2,90}?)(?:[,.]|$)/);
  if (!m) return false;
  const intro = m[1].trim(), next = m[2].trim();
  const words = intro.split(/\s+/);
  if (words.length < 2 || words.length > 6) return false;
  const firstWord = words[0], lastWord = words[words.length - 1];
  if (!/^[A-Z]/.test(firstWord) || INTRO_OPENER.test(firstWord)) return false;
  if (INTRO_SUBJECT.test(firstWord)) return false;         // a real subject, not an orphaned tail
  if (/(?:ing|ed)$/i.test(firstWord)) return false;        // participial opener ("Underpinned by...,")
  if (/['’]/.test(intro)) return false;                    // a possessive names its owner: a real subject
  if (INTRO_VERB.test(intro)) return false;                // the intro carries its own verb
  if (!/^[a-z]+[^siu]s$/.test(lastWord)) return false;     // must end in a bare plural common noun
  if (!/^(?:the|our|we|it|its|this|these|those|they|he|she|a|an)\b/i.test(next)) return false;
  if (!INTRO_VERB.test(next)) return false;                // ...followed by a complete clause
  return true;
}
// True when the sentence is a splitter artifact rather than prose. Exported so the brief's
// follow-on sentences run the same guard the hero's lede does (via weakLede below).
export function truncationArtifact(s) {
  if (!s || typeof s !== "string") return true;
  const t = s.trim();
  if (!t) return true;
  if (TRUNC_START.test(t)) return true;
  if (TRUNC_END.test(t.replace(/[.…]+\s*$/, ""))) return true;
  if (TRUNC_ABBR.test(t) && !WHOLE_ABBR.test(t)) return true;
  return orphanIntro(t);
}
// Benefit-speak about a program or initiative, not a description of the business: "Our exclusive
// brands/private label merchandise program provides benefits for Dillard's and our customers."
// A sentence whose subject is a program/initiative/platform and whose verb hands out benefits,
// advantages or value describes nothing the company does; the computed phrase is the better
// opener. Measured against every stored lede before shipping: matches only marketing lines.
const BENEFIT_SPEAK = /\b(programs?|initiatives?|approach|model|platform)\b[^.]{0,60}\b(provides?|delivers?|offers?)\s+(significant\s+)?(benefits?|advantages?|value)\b|\bprovides? benefits? (for|to)\b/i;
// What the company WANTS to be, not what it IS. A page that opens on "Our objective is to be the
// preferred and one of the most recognized brands in our core market" has told the reader nothing
// and vouched for a claim the filing cannot support. The same applies to a strategy ("We have
// evolved our strategy to focus more closely around the consumer"), a capability boast ("We are
// able to significantly reduce the time from concept to orbit") and a promise about what a product
// might one day do ("...have the potential to reshape the standard of care"). Present, never
// pronounce: the computed industry phrase is the honest opener.
const ASPIRATION = /^(?:our (?:objective|mission|vision|goal|aim|purpose|core operating principle|guiding principle)s?\b|we (?:aspire|strive|seek|aim|endeavou?r|prioriti[sz]e)\b)/i;
const STRATEGY_NOT_BUSINESS = /^we (?:have evolved|strategically focus|are focused on (?:executing|delivering) our strateg)/i;
const CAPABILITY_BOAST = /^we are able to\b/i;
const POTENTIAL_CLAIM = /\b(?:have|has) the potential to reshape\b|\bseeks to establish industry-leading\b/i;
// A single dated event or transaction is news, not a description of the business: "In October 2001,
// Arch Capital launched an underwriting initiative", "We launched our Durable Medical Equipment
// business in September 2018 by acquiring two businesses", "Tango is the sponsor of the trial and
// Erasca is supplying ERAS-0015 at no cost."
const EVENT_OR_TRIAL = /^we launched\b|\bis the sponsor of the (?:trial|study)\b/i;
// The MARKET, not the filer: "OLED displays are capturing a growing share of the display market"
// describes an industry trend and leaves the reader no wiser about Universal Display.
const MARKET_NOT_COMPANY = /\b(?:are|is) capturing a growing share of\b/i;
// A heading the flattener glued onto the sentence that follows it, detected structurally rather
// than by keyword: a Title-Case run handing off to a fresh capitalised subject ("Commercial Banking
// Products and Services We strive to meet…", "Medical Devices for Neurosurgical Application The
// first foundational component…"). GLUED_HEADING above only knows the named 10-K headings.
// The possessive matters: a heading built on the company's own name carries one, and without it
// in the character class the run breaks at the apostrophe and the gate misses ("Edwards
// Lifesciences' Product and Technology Offerings The following discussion summarizes…").
const GLUED_HEADING_RUN = /^(?:[A-Z][a-z]+(?:['’]s?)?|for|of|and|the|&)(?:\s+(?:[A-Z][a-z]+(?:['’]s?)?|for|of|and|the|&)){2,7}\s+(?=(?:The|We|Our)\s+[a-z])/;
// A sentence never opens on a capitalised preposition. When one does, the real opening was clipped
// and what survives is the tail of a heading ("Of Bancorp Overview Cathay General Bancorp is…",
// "In General NVE Corporation…").
const OPENS_ON_PREPOSITION = /^(?:Of|In|To|For|With|From|By|At|On)\s+[A-Z]/;
// Two independent clauses spliced by a comma, the second a statement of belief rather than fact.
const RUN_ON_BELIEF = /,\s+we continue to believe\b/i;
// The audit ledger: the judgment layer's verdicts, applied render-side. weakLede above knows
// SHAPES; the ledger knows NAMES — a full-pool audit (every flag adversarially verified) found
// a quarter of rendering ledes unfit in ways no pattern generalizes: a segment described as the
// company, a predecessor's business under a post-merger ticker (REalloys rendering
// BlackBoxStocks' options scanner), an accounting-policy sentence wearing the hero slot.
//
// WITHHOLD-UNTIL-VERIFIED (owner-ratified 2026-08-04): a lede renders ONLY when its exact
// (ticker, text) pair carries verdict "approved" in the ledger. Text a re-extraction changes
// matches nothing and is withheld — the page opens on the computed phrase — until the next
// audit passes it. The incremental audit that motivated the ruling found 16 of 26 changed
// ledes defective; a correct generic phrase beats an unexamined sentence. Data-injected like
// pickNote (the caller passes ledeAudit.json in) so this lib stays runnable under plain node.
// Raw data is never touched: language.json keeps every extracted lede regardless of verdict.
export function approvedLede(auditLedger, ticker, s) {
  if (!auditLedger || !s) return false;
  const e = auditLedger.companies?.[String(ticker || "").toUpperCase()];
  return !!(e && e.verdict === "approved" && e.lede === s);
}
export function weakLede(s) {
  if (!s || typeof s !== "string") return true;
  return /^we have entered\b/i.test(s) || WEAK_LEDE.test(s) || ALLCAPS_HEADING.test(s) || GLUED_HEADING.test(s) || NOT_DESC.test(s) || PRODUCT_REF.test(s) ||
    /\bvarious (facilities|services|agreements|arrangements)\b/i.test(s) || NOT_A_DESCRIPTION.test(s) || LEAKED.test(s) || BENEFIT_SPEAK.test(s) ||
    SEGMENT_SUBJECT.test(s) || PRODUCT_LINE.test(s) || truncationArtifact(s) ||
    ASPIRATION.test(s) || STRATEGY_NOT_BUSINESS.test(s) || CAPABILITY_BOAST.test(s) || POTENTIAL_CLAIM.test(s) ||
    EVENT_OR_TRIAL.test(s) || MARKET_NOT_COMPANY.test(s) || GLUED_HEADING_RUN.test(s) ||
    OPENS_ON_PREPOSITION.test(s) || RUN_ON_BELIEF.test(s);
}

// A reviewed, model-drafted note (src/data/notes.json, governed by
// docs/qualitative-doctrine.md) overrides the computed template for the two
// descriptive reads — "what it is" and "what moves the needle" — for the names a
// human has actually written up. A pure selector: the caller passes the notes data
// in, so this lib stays runnable under plain node (which needs an import attribute
// to load JSON) while the .astro components feed it the Vite-imported object. Only
// a note explicitly marked reviewed renders; anything else falls back to the
// template, so nothing un-reviewed reaches a page. The number is never in here —
// notes carry prose only; every figure stays arithmetic in the sections below.
export function pickNote(notesData, ticker) {
  const companies = notesData?.companies || {};
  let n = companies[String(ticker || "").toUpperCase()];
  // A share-class sibling (BRK-A beside BRK-B, GOOG beside GOOGL) carries only { alias } and points
  // at the canonical note on the company's main ticker — same business, so the prose lives once.
  if (n && n.alias) n = companies[String(n.alias).toUpperCase()];
  return n && n.reviewed === true && (n.whatItIs || n.needle) ? n : null;
}

// A flag whose quote is plainly a financial-statement or table fragment the extractor mis-tagged
// as a risk — a geography/segment table header, a cash-flow line, a results sentence — rather than
// a real risk the filing raises. Munger's "no flim-flam": "what the filing emphasizes" must show the
// company's own words on what could go wrong, not a mis-read table caption. Render-side only; the raw
// flag stays in the data.
const MISTAGGED_FLAG = new RegExp([
  // statement / table headers and cash-flow lines
  "\\bthe following table\\b", "\\btable (below|presents)\\b",
  "\\b(financing|investing|operating) activities\\s*\\$", "\\bcash (used in|provided by) (operating|investing|financing) activities\\b",
  // MD&A variance and results sentences (a movement, not a risk)
  "\\bcost of (sales|revenue|goods)\\b[^.]{0,30}\\b(increased|decreased|was|associated)\\b",
  "\\boperating margins?\\b[^.]{0,45}\\b(reflect|was|were|impacted|positively|negatively|for \\d{4})\\b",
  "\\b(revenues?|net (sales|income|cash)|operating (income|cash|expenses?)|gross (profit|margin))\\b[^.]{0,30}\\b(increased|decreased|by geography|by segment|by region)\\b",
  "\\b\\d+(\\.\\d+)?\\s*%\\s+(growth|increase|decrease) in\\b",
  // accounting-policy definitions
  "\\b(includes all|classif\\w+ all)\\b[^.]{0,40}\\b(highly liquid|debt instruments|marketable|cash equivalents)\\b",
  // exhibit / contract / indenture indices
  "\\bas trustee,?\\s+relating to\\b", "\\bmaterial contracts\\b", "\\b\\d+(\\.\\d+)?\\s*% (senior|subordinated)\\b",
  // currency-sensitivity tables
  "\\bchange in (usd|eur|jpy|fx|exchange|[a-z]{3}) rate\\b[^.]{0,30}\\beffect on\\b", "\\bschedule of foreign currency\\b",
  // affirmations of NO dependence — the opposite of a risk
  "\\bdoes not consider any of its businesses\\b", "\\bnot materially (dependent|reliant)\\b", "\\bneither our business as a whole\\b",
  // cross-references to another item, not a risk in themselves
  "\\bin item \\d+[a-z]? of this (annual report|report|form)\\b",
  // geography / segment revenue tables
  "^\\s*revenues? by (geography|segment|region|product)\\b",
].join("|"), "i");
export function cleanOwnerFlags(flags) {
  return (Array.isArray(flags) ? flags : []).filter((f) => f && typeof f.quote === "string" && f.quote.length >= 30 && !MISTAGGED_FLAG.test(f.quote));
}

// Customer concentration, read off the filing's own sentence so the weld can turn "who the revenue
// leans on" into dollars: what share of the top line — and so how many dollars — ride on the biggest
// buyer(s). The extractor's Customer-concentration flag carries the share-of-revenue percentage in its
// quote; this parses it conservatively, the integrity bar being precision over coverage. It must see a
// real concentration phrase ("largest customer", "top N customers"), bind the percentage to revenue or
// sales (never accounts receivable, backlog, new-insurance-written, a deposit or a loan book), and
// reject the three things that wear concentration's clothes: a GEOGRAPHIC split ("revenue from
// customers outside the U.S."), a customer-TYPE breakdown ("commercial and residential customers"),
// and a DENIAL ("we did not have any customer over 10%"). A compound sentence that names both a single
// largest customer and a separate top-N is ambiguous about which figure is which, so it is declined
// rather than guessed. Returns { pct, multi } — the share of revenue and whether it leans on more than
// one buyer — or null when no figure can be read with confidence and the number must stand alone.
const CC_SINGLE = /\b(?:(?:our|its|the)\s+)?(?:single\s+)?(?:largest|biggest|principal|most\s+significant|number\s+one|#?\s?1)\s+(?:end[\s-]?)?customer\b/i;
const CC_ONE = /\b(?:one|a\s+single)\s+(?:end[\s-]?)?customer\b/i;
const CC_MULTI = /\b(?:top\s+(?:\w+|\d+)|(?:two|three|four|five|six|seven|eight|nine|ten|\d+|several|few)\s+(?:of\s+(?:these\s+|our\s+)?)?(?:end[\s-]?)?customers|(?:\w+|\d+)\s+largest\s+(?:end[\s-]?)?customers)\b/i;
const CC_DENIAL = /\b(?:no|did\s+not\s+have|does\s+not\s+have|have\s+not\s+had|without|not)\s+(?:any\s+|a\s+|one\s+|had\s+any\s+)?(?:single\s+|individual\s+)?customers?\b/i;
const CC_GEO_TYPE = /\bcustomers?\s+(?:located\s+|based\s+)?(?:in|outside|within)\b|\boutside\s+(?:of\s+)?(?:the\s+)?(?:u\.?s\.?|united states)\b|\bby\s+(?:geograph|region|customer\s+type)\b|\b(?:commercial|residential|industrial)\s+and\s+(?:commercial|residential|industrial)\s+customers\b|\bcustomer\s+type\b/i;
const CC_NON_REVENUE = /\b(accounts?\s+receivable|receivables?|backlog|deferred|bookings?|niw|new\s+insurance\s+written|in\s?force|autopay|automatic|deposits?|loans?|aum|assets\s+under|capacity|proppant)\b/i;
const CC_REV = "(?:net\\s+sales|net\\s+revenues?|total\\s+(?:net\\s+)?revenues?|consolidated\\s+(?:net\\s+)?(?:revenues?|sales)|company\\s+revenues?|revenues?|sales)";
const CC_SEP = "\\s*(?:,\\s*and\\s+|,\\s*&\\s*|,\\s*|\\s+and\\s+|\\s*&\\s*)";
function ccRevenueBoundPcts(quote) {
  const out = [];
  let m;
  const fwd = new RegExp(`(\\d{1,3}(?:\\.\\d+)?)\\s*(?:%|percent)\\s*(?:to|of)\\s+([^.%]{0,28}?)\\b${CC_REV}\\b`, "gi");
  while ((m = fwd.exec(quote))) { if (!CC_NON_REVENUE.test(m[2] || "")) out.push({ pct: parseFloat(m[1]), idx: m.index }); }
  const lst = new RegExp(`((?:\\d{1,3}(?:\\.\\d+)?\\s*%${CC_SEP})+\\d{1,3}(?:\\.\\d+)?\\s*%)\\s*(?:to|of)\\s+([^.%]{0,28}?)\\b${CC_REV}\\b`, "gi");
  while ((m = lst.exec(quote))) {
    if (CC_NON_REVENUE.test(m[2] || "")) continue;
    for (const x of m[1].matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)) out.push({ pct: parseFloat(x[1]), idx: m.index });
  }
  const bwd = new RegExp(`\\b${CC_REV}\\b([^.%]{0,34}?)\\b(?:was|were|represent\\w*|account\\w*|comprised|attributable|attributed|derived)\\b([^.%]{0,18}?)(\\d{1,3}(?:\\.\\d+)?)\\s*(?:%|percent)`, "gi");
  while ((m = bwd.exec(quote))) { if (!CC_NON_REVENUE.test((m[1] || "") + (m[2] || ""))) out.push({ pct: parseFloat(m[3]), idx: m.index }); }
  return out.filter((o) => o.pct >= 5 && o.pct <= 99).sort((a, b) => a.idx - b.idx);
}
// A percentage scoped to a SUBSET of the company ("the three largest customers of this
// business … 20 percent of its total operating revenues" — Williams, about its gas-storage
// operation) must never be welded onto CONSOLIDATED revenue: the multiplication shipped
// ~$2.4B against a figure that belongs to one business line (audit fix #1, 2026-07-31). The
// quote itself may still render; only the dollar weld dies.
const CC_SUBSET_SCOPE = /\bcustomers?\s+of\s+(?:this|that|such|each)\s+(?:business|segment|division|unit)\b|\bof\s+(?:this|that|such)\s+(?:business|segment|division|unit)(?:'s)?\b/i;
export function customerConcentration(quote) {
  if (!quote || typeof quote !== "string") return null;
  if (CC_GEO_TYPE.test(quote) || CC_DENIAL.test(quote) || CC_SUBSET_SCOPE.test(quote)) return null;
  const single = CC_SINGLE.test(quote) || CC_ONE.test(quote);
  const multi = CC_MULTI.test(quote);
  if (!single && !multi) return null;
  if (single && multi) return null; // a compound statement — ambiguous which figure belongs to which
  const bound = ccRevenueBoundPcts(quote);
  if (!bound.length) return null;
  // A multi-year series ("77%, 93%, 97% in fiscal 2025, 2024, 2023") leads with the latest period;
  // distinct customers in one year ("23%, 19%, 12%, respectively") lead with the largest.
  const years = new Set([...quote.matchAll(/\b(?:19|20)\d{2}\b/g)].map((x) => x[0]));
  const pcts = bound.map((b) => b.pct);
  const pct = (years.size >= 2 ? pcts[0] : Math.max(...pcts)) / 100;
  return { pct, multi };
}
