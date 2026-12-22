// filingBlocks.mjs — a filing read as a document: paragraphs, headings and tables, in order.
//
// The older text step turns the whole report into one run-on string. Headings, page numbers and
// table cells land inside the sentences around them ("24 hours of an order being placed. 11 Recent
// Acquisitions On June 16, 2025, we acquired 100%"), and every reader built on it then guesses its
// way back out. The filing itself says where a paragraph ends and what is a table. This keeps that.
//
// blocksOf(html) -> [{ k: "p" | "h" | "t", x: text, lead?: run-in heading, rows?: [[cell]] }]
//   p  a paragraph (a bullet set as a two-cell table is a paragraph too, marked b: 1)
//   h  a heading: a short block set wholly in bold, italic, underline or capitals
//   t  a table, as rows of non-empty cells; x is empty
// Page furniture (page numbers, "Table of Contents" links) is dropped, and a paragraph split by a
// page break is joined again.
// factsOf(html) -> every numeric inline-XBRL fact with its period and dimensions, extension tags and
// dimensioned facts included. The SEC's company-facts feed carries neither.

const BLOCK = new Set(["p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr", "td", "th", "hr", "body", "section", "article", "center", "blockquote", "title", "tbody", "thead"]);
const VOID = new Set(["br", "img", "hr", "input", "meta", "link", "col", "wbr"]);
const NAMED = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', mdash: "—", ndash: "–", bull: "•", middot: "·", hellip: "…", reg: "®", trade: "™", copy: "©", sect: "§", times: "×", eacute: "é", shy: "" };
// Windows-1252 numbers used as if they were Unicode, still common in older filing software.
const CP1252 = { 145: "'", 146: "'", 147: '"', 148: '"', 149: "•", 150: "–", 151: "—", 153: "™", 133: "…" };
function codePoint(n) {
  if (CP1252[n]) return CP1252[n];
  try { return String.fromCodePoint(n); } catch { return " "; }
}
export function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n] ?? NAMED[n.toLowerCase()] ?? " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u2002\u2003\u2009\u202f]/g, " ")
    .replace(/[\u200b\u00ad\ufeff]/g, "");
}

const squash = (s) => s.replace(/\s+/g, " ").trim();
const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")) || []).slice(1).find((v) => v != null) || "";

const isStrong = (name, style) => name === "b" || name === "strong" || name === "u" || /font-weight\s*:\s*(bold|[6-9]00)|text-decoration\s*:\s*underline/i.test(style);
const isItalic = (name, style) => name === "i" || name === "em" || /font-style\s*:\s*italic/i.test(style);

const PAGE_FURNITURE = /^(?:table of contents|\(?[ivxl]{1,6}\)?|[-–—\s]*\(?[A-Z]?-?\d{1,3}\)?[-–—\s]*|page \d{1,3}|index)$/i;
const RUNNING_FOOTER = /^.{0,80}\b(?:form 10-[kq]|annual report|quarterly report)\b.{0,40}$/i;
const BULLET = /^[•·●◦▪■○‣–—\-*]$/;

export function blocksOf(html) {
  const src = String(html || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|ix:header|ix:hidden)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const out = [];
  const stack = []; // open inline and block elements: { name, strong, italic, hidden }
  let strong = 0, italic = 0, hidden = 0;
  let runs = []; // [{ t, s }] of the block being built; s = emphasised
  const tables = []; // open tables: { rows, row, cell }

  const pushText = (x, list, bullet = false) => {
    const letters = x.replace(/[^A-Za-z]/g, "");
    const allStrong = list.every((r) => r.s || !/[A-Za-z0-9]/.test(r.t));
    const caps = letters.length > 3 && letters === letters.toUpperCase();
    if (!bullet && x.length <= 220 && letters.length && (allStrong || caps) && !/[a-z].*[.;,]$/.test(x)) { out.push({ k: "h", x }); return; }
    const b = { k: "p", x };
    if (bullet) b.b = 1;
    // A run-in heading: "Revenue. Revenue increased…" with only the first words emphasised.
    if (!allStrong) {
      let lead = "";
      for (const r of list) { if (r.s || !r.t.trim()) lead += r.t; else break; }
      lead = squash(lead);
      if (lead.length > 2 && lead.length <= 140 && lead.length < x.length - 20 && x.startsWith(lead)) {
        const rest = squash(x.slice(lead.length)).replace(/^[.:—–-]+\s*/, "");
        // Bold words that open their own sentence are emphasis, not a heading.
        if (/^["'(]?[A-Z0-9$]/.test(rest)) { b.lead = lead.replace(/[.:—–\s-]+$/, ""); b.x = rest; }
      }
    }
    out.push(b);
  };
  const flush = () => {
    if (!runs.length) return;
    const list = runs; runs = [];
    const x = squash(list.map((r) => r.t).join(""));
    if (!x) return;
    if (tables.length) { const t = tables[tables.length - 1]; if (t.cell) t.cell.push({ x, list }); return; }
    pushText(x, list);
  };
  const closeRow = (t) => { if (t.row) { if (t.row.length) t.rows.push(t.row); t.row = null; } };
  const closeCell = (t) => {
    if (!t.cell) return;
    const x = squash(t.cell.map((c) => c.x).join(" "));
    if (x) (t.row ||= []).push({ x, parts: t.cell });
    t.cell = null;
  };
  const closeTable = () => {
    const t = tables.pop();
    if (!t) return;
    closeCell(t); closeRow(t);
    if (!t.rows.length) return;
    if (tables.length) { // nested: hand the text to the enclosing cell
      const up = tables[tables.length - 1];
      if (up.cell) for (const r of t.rows) for (const c of r) up.cell.push(...c.parts);
      return;
    }
    // A layout table is prose set in cells: bullets, or a single column of paragraphs.
    const long = t.rows.some((r) => r.some((c) => c.x.length > 90));
    const label = (x) => BULLET.test(x) || /^\(?[\da-z]{1,3}[.)]$/i.test(x) || /^item\s*\d/i.test(x);
    const layout = t.rows.every((r) => r.length === 1 || (r.length === 2 && label(r[0].x)));
    if (layout && (long || t.rows.length <= 2 || t.rows.every((r) => r.length === 2 && BULLET.test(r[0].x)))) {
      for (const r of t.rows) {
        if (r.length === 2 && !BULLET.test(r[0].x)) { pushText(`${r[0].x} ${r[1].x}`, [...r[0].parts, ...r[1].parts].flatMap((p) => p.list)); continue; }
        for (const p of r[r.length - 1].parts) pushText(p.x, p.list, r.length === 2);
      }
      return;
    }
    out.push({ k: "t", x: "", rows: t.rows.map((r) => r.map((c) => c.x)) });
  };

  const re = /<(\/?)([a-zA-Z][\w:.-]*)([^>]*)>|([^<]+)|</g;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m[4] != null) {
      if (hidden) continue;
      const t = decodeEntities(m[4]);
      if (t) runs.push({ t, s: strong > 0 || italic > 0 });
      continue;
    }
    if (!m[2]) continue;
    const name = m[2].toLowerCase(), closing = m[1] === "/", selfClosing = /\/\s*$/.test(m[3]);
    if (name === "br") { runs.push({ t: " ", s: strong > 0 }); continue; }
    if (BLOCK.has(name) && !hidden) {
      flush();
      const t = tables[tables.length - 1];
      if (name === "table") { if (closing) closeTable(); else tables.push({ rows: [], row: null, cell: null }); }
      else if (t && name === "tr") { closeCell(t); closeRow(t); if (!closing) t.row = []; }
      else if (t && (name === "td" || name === "th")) { closeCell(t); if (!closing) t.cell = []; }
    }
    if (VOID.has(name) || selfClosing) continue;
    if (closing) {
      // Pop to the matching open tag; unmatched closers are ignored.
      let i = stack.length - 1;
      while (i >= 0 && stack[i].name !== name) i--;
      if (i < 0) continue;
      while (stack.length > i) { const s = stack.pop(); strong -= s.strong; italic -= s.italic; hidden -= s.hidden; }
    } else {
      const style = m[3].includes("style") ? attr(m[3], "style") : "";
      const s = { name, strong: +(isStrong(name, style) || /^h[1-6]$/.test(name)), italic: +isItalic(name, style), hidden: +/display\s*:\s*none/i.test(style) };
      strong += s.strong; italic += s.italic; hidden += s.hidden;
      stack.push(s);
    }
  }
  flush();
  while (tables.length) closeTable();
  return tidy(out);
}

// Drop page furniture and rejoin the paragraphs it split.
export const rejoin = (blocks) => tidy(blocks);
function tidy(blocks) {
  const count = new Map();
  for (const b of blocks) if (b.k !== "t" && b.x.length <= 120) count.set(b.x, (count.get(b.x) || 0) + 1);
  const furniture = (x) => PAGE_FURNITURE.test(x) || (RUNNING_FOOTER.test(x) && !/[.]$/.test(x) && (count.get(x) || 0) > 3) || (count.get(x) || 0) > 14;
  const out = [];
  let broke = false; // page furniture sat between this block and the last
  for (const b of blocks) {
    if (b.k === "t" ? b.rows.every((r) => r.every((c) => PAGE_FURNITURE.test(c) || RUNNING_FOOTER.test(c))) : furniture(b.x)) { broke = true; continue; }
    const last = out[out.length - 1];
    const goesOn = b.k === "p" && !b.b && !b.lead && last?.k === "p" && !/[.!?:;]["')]*$/.test(last.x);
    // Some filings set every printed line as its own paragraph.
    const wrapped = goesOn && last.x.length >= 60 && (/^[a-z(]/.test(b.x) || /(?:,|\b(?:of|the|and|or|to|in|by|for|with|a|an|from|our|due|driven|primarily|was|were|is|are|that|as))$/i.test(last.x));
    if ((broke && goesOn) || wrapped) last.x = `${last.x} ${b.x}`;
    else out.push(b);
    broke = false;
  }
  return out;
}

// ---- inline XBRL ----
const local = (qname) => String(qname || "").replace(/^.*:/, "");

export function contextsOf(html) {
  const out = new Map();
  const re = /<(?:xbrli:)?context\b([^>]*)>([\s\S]*?)<\/(?:xbrli:)?context>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const body = m[2];
    const one = (n) => (body.match(new RegExp(`<(?:xbrli:)?${n}>\\s*([^<\\s]+)\\s*<`)) || [])[1] || null;
    const c = { start: one("startDate"), end: one("endDate") || one("instant"), dims: {} };
    for (const d of body.matchAll(/<(?:xbrldi:)?explicitMember\b([^>]*)>\s*([^<\s]+)\s*</g)) c.dims[local(attr(d[1], "dimension"))] = d[2];
    for (const d of body.matchAll(/<(?:xbrldi:)?typedMember\b([^>]*)>([\s\S]*?)<\/(?:xbrldi:)?typedMember>/g)) c.dims[local(attr(d[1], "dimension"))] = `typed:${squash(d[2].replace(/<[^>]+>/g, " "))}`;
    out.set(attr(m[1], "id"), c);
  }
  return out;
}

const WORDS = { no: 0, none: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export function factsOf(html, want = null) {
  const ctx = contextsOf(html);
  const out = [], seen = new Set();
  const re = /<ix:nonFraction\b([^>]*[^/])>([\s\S]*?)<\/ix:nonFraction>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const name = attr(m[1], "name"), ref = attr(m[1], "contextRef");
    if (want && !want.test(name)) continue;
    const c = ctx.get(ref);
    if (!c || /xsi:nil\s*=\s*["']true/i.test(m[1])) continue;
    const raw = squash(decodeEntities(m[2].replace(/<[^>]+>/g, ""))).toLowerCase();
    const format = attr(m[1], "format");
    let v = /zerodash|fixed-zero/i.test(format) ? 0 : raw in WORDS ? WORDS[raw] : Number(/comma-decimal/i.test(format) ? raw.replace(/[.\s]/g, "").replace(",", ".") : raw.replace(/[,\s]/g, ""));
    if (!raw || !Number.isFinite(v)) continue;
    v = Number((v * 10 ** Number(attr(m[1], "scale") || 0)).toPrecision(12));
    if (attr(m[1], "sign") === "-") v = -v;
    const key = `${name}|${ref}|${v}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ tag: name, v, start: c.start, end: c.end, dims: c.dims });
  }
  return out;
}
