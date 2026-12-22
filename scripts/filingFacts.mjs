// filingFacts.mjs — the FRESH-FILING MERGE (2026-07-29). The pipeline's source, SEC's companyfacts
// API, can lag a filing's acceptance by a day or more: Rambus filed its June-quarter 10-Q on
// 2026-07-28 and the API was still serving the March quarter as its newest fact a full day later,
// so the morning refresh faithfully re-extracted a stale record. No amount of re-running fixes an
// upstream gap. What EDGAR DOES publish at the moment of acceptance is the filing's own extracted
// XBRL instance (the `*_htm.xml` beside the inline document), and that is the same data
// companyfacts will eventually serve.
//
// THE GATE IS THE FILING'S OWN COMPARATIVES (the corroborated-fill doctrine, third application —
// OGS revenue and Brixmor dividends are the first two). A 10-Q carries prior-period facts that
// already exist in companyfacts: before a single new fact is admitted, every overlapping
// (tag, unit, period) pair must agree — at least ten of them, each to the dollar. A parse error,
// a scale slip or a generator quirk cannot pass that test by accident; a document that proves
// itself on its comparatives is then trusted for the one period companyfacts lacks. Facts are
// only ever APPENDED where companyfacts is silent, never overridden, so the merge no-ops itself
// out of existence as the upstream API catches up.
//
// Scope, deliberately narrow: 10-K/10-Q (and amendments) of the last 400 days; undimensioned
// contexts only (companyfacts' own scope — a context carrying any explicit or typed member is
// skipped); us-gaap and dei numeric facts in USD, shares or pure units. Anything outside that
// shape is refused, never guessed at.
//
// THE SAME MOVE FOR FOREIGN ANNUAL REPORTS (2026-12-18). The ADR pool reads the same API, and there
// the lag is not a day. On 2026-12-18 the feed held no `ifrs-full` fact of any form filed after
// 2026-04-03, across all 371 IFRS registrants in the pool, while every US-GAAP registrant was
// current to the day. The reports were filed and the feed carried their cover (dei) facts, not their
// statements; a few IFRS reports filed in December 2025 were missing too (CGI, Arqit, Organigram).
// 104 ADR records sat at fiscal 2024 although each company had filed fiscal 2025, and every IFRS
// record would freeze the same way as its next report arrived. ANNUAL_REPORTS below is the scope
// for that pool: the newest original 20-F, 40-F or 10-K, read when the feed carries no statement
// fact filed on or after its filing date, in any reporting currency, from the ifrs-full or us-gaap
// taxonomy, and admitted through the same comparatives gate. No age limit: a report the feed has
// missed for eight months is exactly the case. An amendment is never read this way (a 20-F/A is
// often a single exhibit). The quality floor, the quarantine step and the audits then judge the
// record like any other read.

// Pinned fetch, not the global: newer node builds bundle an undici (6.26+) whose socket teardown
// asserts the process to death mid-parse (nodejs/undici#5360). npm undici ≥8.6.0 drains the
// paused parser instead of asserting. See fetchWire.mjs for the full story.
import { fetch } from "undici";

async function getText(url, headers) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
      // An abandoned body leaves undici's parser paused on a live socket — the exact state whose
      // teardown crashes the process — so every early exit discharges it first.
      if (res.status === 429) { await res.body?.cancel().catch(() => {}); await new Promise((r) => setTimeout(r, 1000 * attempt)); continue; }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${res.status}`); }
      return await res.text();
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

// The latest periodic filing in a submissions payload: form, accession, dates, or null.
export const PERIODIC_FORMS = ["10-K", "10-Q", "10-K/A", "10-Q/A"];
export const ANNUAL_REPORTS = ["20-F", "40-F", "10-K"];
export function latestPeriodicFiling(sub, forms = PERIODIC_FORMS) {
  const r = sub?.filings?.recent;
  if (!r?.form?.length) return null;
  for (let i = 0; i < r.form.length; i++) {
    const form = r.form[i];
    if (!forms.includes(form)) continue;
    return {
      form,
      accn: r.accessionNumber[i],
      filed: r.filingDate[i],
      reportDate: r.reportDate[i] || null,
    };
  }
  return null;
}

// The newest period end companyfacts carries from any 10-K/10-Q, across every us-gaap tag — the
// fact that says how current the API's view of this filer is.
export function maxPeriodicEnd(facts) {
  let max = "";
  const g = facts?.facts?.["us-gaap"] || {};
  for (const tag of Object.keys(g)) {
    for (const arr of Object.values(g[tag]?.units || {})) {
      for (const u of arr || []) {
        if (!u.form || !u.form.startsWith("10-")) continue;
        if (u.end && u.end > max) max = u.end;
      }
    }
  }
  return max || null;
}

// The newest filing date of any statement fact (ifrs-full or us-gaap) companyfacts carries from one
// of `forms`: how far the API's view of a foreign filer reaches. The cover's dei facts do not count,
// since the feed has kept those while dropping the statements. "" when it carries none.
export function lastStatementFiled(facts, forms = ANNUAL_REPORTS) {
  let last = "";
  for (const ns of ["ifrs-full", "us-gaap"]) {
    for (const node of Object.values(facts?.facts?.[ns] || {})) {
      for (const arr of Object.values(node?.units || {})) {
        for (const u of arr || []) if (u.form && forms.some((f) => u.form.startsWith(f)) && (u.filed || "") > last) last = u.filed;
      }
    }
  }
  return last;
}

// Parse the extracted XBRL instance into companyfacts-shaped fact arrays.
// Returns { "us-gaap": { Tag: { units: { USD: [facts] } } }, "dei": {...} } plus the document's
// fiscal focus, or throws on a shape it does not understand. With `foreign`, an ifrs-full namespace
// is read beside us-gaap (either suffices) and a monetary fact may be in any ISO currency, the way
// companyfacts keys a foreign filer's units (EUR, TWD, CAD…).
export function parseInstance(xml, { form, filed, accn, foreign = false }) {
  // Namespace prefixes, from the document's own declarations — never assumed.
  const nsToPrefix = {};
  for (const m of xml.matchAll(/xmlns:([A-Za-z0-9_.-]+)="([^"]+)"/g)) nsToPrefix[m[2]] = m[1];
  const prefixFor = (needle) => {
    for (const [ns, p] of Object.entries(nsToPrefix)) if (ns.includes(needle)) return p;
    return null;
  };
  const gaapP = prefixFor("fasb.org/us-gaap");
  const deiP = prefixFor("xbrl.sec.gov/dei");
  let ifrsP = null;
  if (foreign) for (const [ns, p] of Object.entries(nsToPrefix)) if (/xbrl\.ifrs\.org\/taxonomy\/[^/]+\/ifrs-full\/?$/.test(ns)) ifrsP = p;
  if (!gaapP && !ifrsP) throw new Error(foreign ? "no ifrs-full or us-gaap namespace declared" : "no us-gaap namespace declared");

  // Contexts: id -> {start, end} (durations) or {end} (instants); dimensioned contexts are
  // dropped, mirroring companyfacts' own scope.
  const contexts = {};
  for (const m of xml.matchAll(/<(?:xbrli:)?context id="([^"]+)">([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const [, id, body] = m;
    if (/explicitMember|typedMember/.test(body)) continue;
    const instant = body.match(/<(?:xbrli:)?instant>([0-9-]+)<\/(?:xbrli:)?instant>/);
    if (instant) { contexts[id] = { end: instant[1] }; continue; }
    const start = body.match(/<(?:xbrli:)?startDate>([0-9-]+)<\/(?:xbrli:)?startDate>/);
    const end = body.match(/<(?:xbrli:)?endDate>([0-9-]+)<\/(?:xbrli:)?endDate>/);
    if (start && end) contexts[id] = { start: start[1], end: end[1] };
  }

  // Units: id -> USD | shares | pure. Ratio units (per-share) and everything else are skipped.
  const units = {};
  for (const m of xml.matchAll(/<(?:xbrli:)?unit id="([^"]+)">([\s\S]*?)<\/(?:xbrli:)?unit>/g)) {
    const [, id, body] = m;
    if (/divide/i.test(body)) continue;
    const ccy = body.match(/iso4217:([A-Z]{3})\b/i);
    if (ccy && (foreign || ccy[1].toUpperCase() === "USD")) units[id] = ccy[1].toUpperCase();
    else if (/>\s*(?:xbrli:)?shares\s*</i.test(body)) units[id] = "shares";
    else if (/>\s*(?:xbrli:)?pure\s*</i.test(body)) units[id] = "pure";
  }

  // The document's fiscal focus, for the fy/fp fields the annual pickers read on 10-K facts.
  const fyM = xml.match(new RegExp(`<${deiP}:DocumentFiscalYearFocus[^>]*>\\s*(\\d{4})\\s*<`));
  const fpM = xml.match(new RegExp(`<${deiP}:DocumentFiscalPeriodFocus[^>]*>\\s*(FY|Q1|Q2|Q3|Q4)\\s*<`));
  const docFy = fyM ? Number(fyM[1]) : null;
  const docFp = fpM ? fpM[1] : null;

  // Facts: `<prefix:Tag contextRef=... unitRef=...>value</prefix:Tag>`, numeric, not nil. The
  // `decimals` attribute is the fact's own declared precision (−5 = rounded to the hundred-
  // thousand) and travels with it: the corroboration gate compares at THAT precision, because a
  // filer may re-tag last year's exact 9,904,000 as this document's rounded 9,900,000 — the same
  // figure at its own printed rounding, which is agreement, not disagreement (Rambus's June-2026
  // 10-Q does exactly this to every comparative).
  const out = { "us-gaap": {}, dei: {}, ...(ifrsP ? { "ifrs-full": {} } : {}) };
  let count = 0;
  const pfx = [gaapP, ifrsP, deiP].filter(Boolean).join("|");
  const factRe = new RegExp(`<(${pfx}):([A-Za-z0-9]+)((?:\\s+[^>]*?)?)>([^<]*)<\\/\\1:\\2>`, "g");
  for (const m of xml.matchAll(factRe)) {
    const [, prefix, tag, attrs, raw] = m;
    if (/xsi:nil="true"/.test(attrs)) continue;
    const ctxM = attrs.match(/contextRef="([^"]+)"/);
    const unitM = attrs.match(/unitRef="([^"]+)"/);
    if (!ctxM || !unitM) continue;
    const ctx = contexts[ctxM[1]];
    const unit = units[unitM[1]];
    if (!ctx || !unit) continue;
    const txt = raw.trim();
    if (!/^-?\d+(\.\d+)?$/.test(txt)) continue;
    const decM = attrs.match(/decimals="(-?\d+|INF)"/i);
    const decimals = decM ? (decM[1].toUpperCase() === "INF" ? Infinity : Number(decM[1])) : null;
    const ns = prefix === gaapP ? "us-gaap" : prefix === ifrsP ? "ifrs-full" : "dei";
    const fact = {
      ...(ctx.start ? { start: ctx.start } : {}),
      end: ctx.end,
      val: Number(txt),
      accn,
      fy: docFy,
      fp: docFp,
      form,
      filed,
      ...(decimals != null ? { _dec: decimals } : {}),
    };
    const slot = ((out[ns][tag] ||= { units: {} }).units[unit] ||= []);
    slot.push(fact);
    count++;
  }
  if (!count) throw new Error("no undimensioned numeric facts parsed");
  return { facts: out, count };
}

// The corroboration gate and the append. Mutates `facts` (the companyfacts payload) only where the
// document proves itself; returns a small report either way.
//
// The gate is TAG-LEVEL (refined 2026-07-29, same day, on the first live cohort): filings routinely
// RESTATE a few of their prior-year comparatives — Cadence reclassified other-nonoperating income,
// Carrier revised its acquisition-cost lines — and a document-level refusal over one restated
// minor line was holding back the revenue and cash flow lines that agreed to the dollar. So each
// tag earns admission on its own comparatives: every overlap agreeing (at the filing fact's own
// declared precision) admits that tag's new facts; a single disagreement holds that tag back for
// companyfacts to arbitrate. Two document-level floors stay: at least ten agreeing overlaps
// overall (a document that shares almost nothing with the record proves nothing), and no more
// than a fifth of overlapping tags in disagreement (a filing restating that much of itself is a
// re-baselining nothing should be read out of early).
//
// `admitRestated` (the foreign annual scope): a tag whose comparatives the filing restates is not
// held back but taken as restated, its restated comparatives included. For a US filer a held tag
// waits a day or two for companyfacts to arbitrate; for a foreign report the feed has stopped
// carrying, nothing would ever arbitrate it and the line would stay empty for good (TSM's cash,
// Itaú's other assets). The document-level floors still refuse a filing that restates much of
// itself, and the restated figures enter dated by the filing, so the reader takes them over the
// feed's older ones exactly as it takes a restatement the feed carries.
export function mergeFilingFacts(facts, parsed, { minOverlap = 10, maxDisagreeShare = 0.2, admitRestated = false } = {}) {
  const g = facts?.facts;
  if (!g) return { merged: 0, refused: "no companyfacts payload" };
  const key = (u) => `${u.start || ""}|${u.end}`;
  // The floor counts UNIQUE (tag, unit, period) agreements: Workiva tags the same figure up to
  // four times in same-period contexts (Ford: 204 raw overlaps, 171 unique), and a sparse
  // document must not clear a ten-fact floor on duplicates of three facts.
  const overlapKeys = new Set();
  const overlapTags = new Set();
  const disagreeTags = new Set();
  const examples = [];
  for (const ns of ["us-gaap", "ifrs-full", "dei"]) {
    for (const [tag, node] of Object.entries(parsed.facts[ns] || {})) {
      const have = g[ns]?.[tag]?.units || {};
      for (const [unit, arr] of Object.entries(node.units)) {
        const existing = new Map((have[unit] || []).map((u) => [key(u), u.val]));
        for (const f of arr) {
          if (!existing.has(key(f))) continue;
          overlapKeys.add(`${ns}:${tag}|${unit}|${key(f)}`);
          overlapTags.add(`${ns}:${tag}`);
          const a = existing.get(key(f)), b = f.val;
          // Agreement at the filing fact's own declared precision: decimals="-5" means the filer
          // printed this figure rounded to the hundred-thousand, and the exact value already in
          // companyfacts must round TO it. Never looser than the fact's own declaration.
          const halfStep = f._dec != null && f._dec < 0 ? Math.pow(10, -f._dec) / 2 : 0.5;
          if (Math.abs(b - a) > Math.max(1e-5 * Math.abs(a), halfStep)) {
            disagreeTags.add(`${ns}:${tag}`);
            if (examples.length < 3) examples.push(`${tag} ${key(f)}: companyfacts ${a} vs filing ${b}`);
          }
        }
      }
    }
  }
  const overlaps = overlapKeys.size;
  if (overlaps < minOverlap) return { merged: 0, overlaps, refused: `only ${overlaps} overlapping facts — the document cannot prove itself` };
  if (disagreeTags.size > maxDisagreeShare * overlapTags.size) {
    return { merged: 0, overlaps, refused: `${disagreeTags.size} of ${overlapTags.size} overlapping tags restate their comparatives (${examples.join("; ")}) — a re-baselining, left for companyfacts` };
  }

  let merged = 0;
  for (const ns of ["us-gaap", "ifrs-full", "dei"]) {
    for (const [tag, node] of Object.entries(parsed.facts[ns] || {})) {
      const restated = disagreeTags.has(`${ns}:${tag}`);
      if (restated && !admitRestated) continue; // the restated tags wait for the API
      g[ns] ||= {};
      const target = (g[ns][tag] ||= { units: {} });
      for (const [unit, arr] of Object.entries(node.units)) {
        // The instance tags many figures TWICE — exact on the statement face, rounded in a note
        // (Rambus's tax expense: 11,884,000 beside 11,900,000 at decimals −5). companyfacts keeps
        // the precise one, so the merge does the same: per period, the fact with the finest
        // declared precision wins; an undeclared precision loses to any declared one.
        const best = new Map();
        for (const f of arr) {
          const k = key(f);
          const prev = best.get(k);
          if (!prev || (f._dec ?? -Infinity) > (prev._dec ?? -Infinity)) best.set(k, f);
        }
        const slot = (target.units[unit] ||= []);
        const existing = new Set(slot.map((u) => (restated ? `${key(u)}|${u.val}` : key(u))));
        for (const f of best.values()) {
          if (existing.has(restated ? `${key(f)}|${f.val}` : key(f))) continue;
          const { _dec, ...clean } = f; // keep merged facts companyfacts-shaped
          slot.push(clean);
          existing.add(restated ? `${key(f)}|${f.val}` : key(f));
          merged++;
        }
      }
    }
  }
  const what = admitRestated ? "taken as restated" : "held back";
  return { merged, overlaps, held: disagreeTags.size ? `${disagreeTags.size} restated tag(s) ${what} (${examples[0] || ""})` : null };
}

// The whole move, called per company from the fetch loop: does the latest periodic filing
// postdate everything companyfacts knows? Then fetch its instance, corroborate, append.
// Failures warn and return null — a freshness patch must never break the base extraction.
//
// `foreign: true` is the ADR pool's scope (see the header): the newest original annual report, any
// age, missing when the feed carries no statement fact filed on or after its filing date.
export async function freshFilingMerge(facts, sub, cik, { headers, warn = () => {}, maxAgeDays = 400, foreign = false, get = getText } = {}) {
  if (foreign) return foreignAnnualMerge(facts, sub, cik, { headers, warn, get });
  const read = [];
  for (const filing of missingPeriodicFilings(sub, facts, { maxAgeDays })) {
    try {
      const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accn.replace(/-/g, "")}`;
      const idx = JSON.parse(await get(`${base}/index.json`, headers));
      const inst = (idx?.directory?.item || []).find((it) => /_htm\.xml$/.test(it.name));
      if (!inst) { warn(`fresh filing ${filing.accn}: no extracted XBRL instance in the filing directory`); continue; }
      const parsed = parseInstance(await get(`${base}/${inst.name}`, headers), { form: filing.form, filed: filing.filed, accn: filing.accn });
      // A filing the feed is only late with leaves its restated lines for the feed to settle. One it has
      // skipped is taken as restated: nothing else will bring them.
      const late = Date.now() - Date.parse(filing.filed) <= LATE_DAYS * 86400000;
      const res = mergeFilingFacts(facts, parsed, { admitRestated: !late });
      if (res.refused) { warn(`fresh filing ${filing.accn} refused: ${res.refused}`); continue; }
      if (res.held) warn(`fresh filing ${filing.accn}: ${res.held}`);
      read.push({ ...res, form: filing.form, reportDate: filing.reportDate, accn: filing.accn });
    } catch (err) {
      warn(`fresh-filing merge failed (${err.message}) — extraction continues on companyfacts alone`);
    }
  }
  return read.length ? { ...read.at(-1), merged: read.reduce((a, r) => a + r.merged, 0), filings: read.length } : null;
}

// THE FILINGS THE FEED SKIPPED (2026-12-22). Late is not the only way a US filing is missing. Since the
// spring of 2026 the feed has carried no statement fact from most 10-Qs a utility files together with its
// subsidiaries, nor from any of Citigroup's: Duke, Southern and NextEra stood at March 2026 and Citigroup
// at December 2025, with two and three later 10-Qs on file. So every 10-K and 10-Q of the last year whose
// accession the feed does not carry is read, oldest first, each through the same gate. An amendment is
// read only where it is news (its period is past everything the feed has); most are a single part.
const LATE_DAYS = 45;
export function missingPeriodicFilings(sub, facts, { maxAgeDays = 400, max = 4, now = Date.now() } = {}) {
  const r = sub?.filings?.recent;
  if (!r?.form?.length) return [];
  const has = new Set(), covered = maxPeriodicEnd(facts);
  for (const node of Object.values(facts?.facts?.["us-gaap"] || {})) for (const arr of Object.values(node?.units || {})) for (const u of arr || []) has.add(u.accn);
  const out = [], ends = new Set();
  for (let i = 0; i < r.form.length && out.length < max; i++) {
    const form = r.form[i], accn = r.accessionNumber?.[i], end = r.reportDate?.[i];
    if (!PERIODIC_FORMS.includes(form) || !accn || !end || has.has(accn)) continue;
    if ((now - Date.parse(r.filingDate[i])) / 86400000 > maxAgeDays) break;
    if (/\/A$/.test(form) && ((covered && covered >= end) || ends.has(end))) continue;
    ends.add(end);
    out.push({ form, accn, filed: r.filingDate[i], reportDate: end });
  }
  return out.reverse();
}

// The original annual reports (20-F, 40-F, 10-K) filed after the last one the feed carries a
// statement fact from, OLDEST first, at most `max`. Oldest first because each report proves itself
// on its comparatives: a filer the feed has missed twice (CGI: fiscal 2025 and 2026) has nothing to
// compare its 2026 report against until its 2025 report is in.
export function missingAnnualReports(sub, facts, max = 3) {
  const r = sub?.filings?.recent;
  if (!r?.form?.length) return [];
  const since = lastStatementFiled(facts);
  const out = [];
  for (let i = 0; i < r.form.length; i++) {
    if (!ANNUAL_REPORTS.includes(r.form[i]) || !r.accessionNumber?.[i]) continue;
    if (!since || (r.filingDate?.[i] || "") <= since) break; // the feed has this one and everything before it
    out.push({ form: r.form[i], accn: r.accessionNumber[i], filed: r.filingDate[i], reportDate: r.reportDate?.[i] || null });
  }
  return out.slice(0, max).reverse();
}

// The instance to read in a filing directory. A 20-F has one `_htm.xml`; a 40-F can carry the cover
// and the financial statements as separate inline documents, so every candidate (at most three) is
// parsed and the one with the most facts is the filing's statements.
async function bestInstance(base, filing, { headers, get }) {
  const idx = JSON.parse(await get(`${base}/index.json`, headers));
  const names = (idx?.directory?.item || []).map((it) => it.name).filter((n) => /_htm\.xml$/i.test(n)).slice(0, 3);
  let best = null;
  for (const name of names) {
    let parsed;
    try { parsed = parseInstance(await get(`${base}/${name}`, headers), { form: filing.form, filed: filing.filed, accn: filing.accn, foreign: true }); }
    catch { continue; }
    if (!best || parsed.count > best.count) best = parsed;
  }
  return best;
}

async function foreignAnnualMerge(facts, sub, cik, { headers, warn, get }) {
  const reports = missingAnnualReports(sub, facts);
  if (!reports.length) return null;
  const read = [];
  for (const filing of reports) {
    try {
      const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accn.replace(/-/g, "")}`;
      const parsed = await bestInstance(base, filing, { headers, get });
      if (!parsed) { warn(`${filing.form} filed ${filing.filed} (${filing.accn}): no readable XBRL instance in the filing`); break; }
      const res = mergeFilingFacts(facts, parsed, { admitRestated: true });
      if (res.refused) { warn(`${filing.form} filed ${filing.filed} (${filing.accn}) not read: ${res.refused}`); break; }
      if (res.held) warn(`${filing.form} filed ${filing.filed} (${filing.accn}): ${res.held}`);
      read.push({ ...res, form: filing.form, filed: filing.filed, reportDate: filing.reportDate, accn: filing.accn });
    } catch (err) {
      warn(`${filing.form} filed ${filing.filed} (${filing.accn}) could not be read (${err.message}); the record stays on the feed alone`);
      break; // a later report cannot prove itself without this one
    }
  }
  return read.length ? read : null;
}
