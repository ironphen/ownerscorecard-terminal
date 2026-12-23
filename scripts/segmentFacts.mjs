// The numeric facts of an XBRL instance with their dimensions, one pass over the file, for the segment
// reader. Only full fiscal years are kept: the filing's own year and the one before it.
import { gzipSync } from "node:zlib";

const local = (qn) => String(qn || "").split(":").pop();

export function annualFacts(xml, contexts) {
  const out = [];
  const re = /<([\w.-]+:[\w.-]+)\b([^>]*\bcontextRef="([^"]+)"[^>]*)>\s*(-?[0-9][0-9.]*)\s*</g;
  let m;
  while ((m = re.exec(xml))) {
    const c = contexts.get(m[3]);
    if (!c || (!c.current && !c.prior) || !/\bunitRef=/.test(m[2])) continue;
    out.push({ tag: m[1], v: parseFloat(m[4]), year: c.current ? "current" : "prior", dims: c.dims });
  }
  return out;
}

// For a trial run: every fact on a segment, region or product axis, with the undimensioned totals and
// the labels they use, as short lines a job log can carry.
export function dumpLines(ticker, facts, labels) {
  const seen = new Set(), rows = [], used = {};
  for (const f of facts) {
    if (f.dims.length > 3 || Math.abs(f.v) < 1000) continue;
    if (f.dims.length && !f.dims.some((d) => /Segment|Geograph|ProductOrService|ProductsAndServices/.test(d.axisLocal))) continue;
    const row = [f.tag, f.v, f.year === "current" ? 0 : 1, f.dims.map((d) => [d.axisLocal, d.member])];
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
    for (const q of [f.tag, ...f.dims.map((d) => d.member)]) { const l = labels[q] || labels[local(q)]; if (l) used[q] = l; }
  }
  const b64 = gzipSync(JSON.stringify({ rows, labels: used }), { level: 9 }).toString("base64");
  const parts = b64.match(/.{1,4000}/g) || [];
  return parts.map((p, i) => `@@SEG|${ticker}|${i}|${parts.length}|${p}`);
}
