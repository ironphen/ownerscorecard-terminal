// What the OSC 500's page and its per-quarter files both need: company names as a reader knows them, and
// a link where the site has a page for the company.
import index from "../data/osc500.json";
import fundamentals from "../data/fundamentals.json";
import adr from "../data/fundamentals.adr.json";

// A company's notes and second share classes have records of their own: its main one is the page to open.
const byCik = new Map(), byTicker = new Map();
for (const c of [...(fundamentals.companies || []), ...(adr.companies || [])]) {
  const cik = Number(c.cik), held = byCik.get(cik);
  if (!held || (c.ticker === c.primaryTicker && held.ticker !== held.primaryTicker)) byCik.set(cik, c);
  if (!byTicker.has(c.ticker)) byTicker.set(c.ticker, c);
}
const plain = (n) => n.replace(/\s+(Class [A-C]\s+)?(Common Stock|Common Shares|Ordinary Shares|Common Units?)\b.*$/i, "").replace(/^(.*?)\s*\(The\)$/i, "The $1").replace(/\s*\(D\/B\/A\).*$/i, "").replace(/\.$/, "");

// The SEC keeps many names in capitals, with the state after a slash.
const KEEP = /^(AT&T|IBM|CVS|HP|PG&E|NRG|AES|CMS|CSX|DTE|EMC|EOG|TJX|UGI|USG|ITT|KBR|PPL|PPG|PNC|CNA|CNO|CHS|CDW|CBRE|LKQ|SPX|NCR|NVR|NII|RR|SLB|TD|US|USA|UTI|BJS|AGCO|MGM|MDU|AECOM|WESCO|CIT|XL|XTO|AMR|BMC|CA|CF|CH2M|HCA|HD|HSN|PHH|PBF|PVH|QVC|SAIC|SCANA|TECO|TRW|UAL|WEC|WPX|YRC|ZF|II|III|LP|L\.P\.|LLC|L\.L\.C\.|PLC|N\.V\.|S\.A\.|NV|SA|AG)$/;
function tidy(name) {
  let n = name.replace(/\s*[/\\][A-Z]{2,4}[/\\]?\s*$/i, "").replace(/\s*\/(NEW|DE|MO|OH)\/?.*$/i, "").trim();
  if (/[a-z]{3}/.test(n)) return n;
  return n.split(/\s+/).map((w) => (KEEP.test(w.replace(/,$/, "")) ? w : w.toLowerCase().replace(/(^|[-&.'’(])([a-z])/g, (m, a, b) => (a === "'" || a === "’" ? m : a + b.toUpperCase())))).join(" ");
}

export const COMPANIES = index.companies.map(([cik, name, ticker, sector]) => {
  const listed = ticker && byTicker.get(ticker), own = byCik.get(cik);
  // The listed ticker first; Exxon Mobil's page is under the filer number it used until 2026.
  const c = listed && (Number(listed.cik) === cik || !own) ? listed : own;
  return { name: plain(c?.name || tidy(name)), ticker: c?.ticker || ticker, href: c ? `/c/${c.ticker}` : null, sector };
});
export default index;
