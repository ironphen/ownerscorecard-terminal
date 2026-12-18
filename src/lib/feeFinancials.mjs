// Fee-earning financials: asset managers, exchanges and insurance brokers. None of
// these is a lender, so the bank lens (net interest margin, deposit funding, credit
// losses) tells you nothing about them. They are toll booths: capital-light businesses
// that earn a fee on someone else's money or someone else's risk, so they are read on
// the margin they keep, the return on the little capital they tie up, and above all the
// durability of the fee stream. Pure arithmetic on the filing data; the verdict is the
// reader's.

import { fmtMoney, operatingMargin, revenueIsScale } from "./fundamentals.mjs";
import { returnOnEquity } from "./financials.mjs";

const pc = (v, dp = 0) => (v == null ? "—" : `${v < 0 ? "−" : ""}${(Math.abs(v) * 100).toFixed(dp)}%`);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function netMargin(L) {
  // Per-revenue, so it carries the same materiality gate as the other margins: where revenue is under
  // a tenth of what the business spent, a rate per dollar of revenue describes a denominator rather
  // than a company (fundamentals.revenueIsScale; the threshold was measured, not chosen).
  if (!revenueIsScale(L)) return null;
  return L && L.netIncome != null && L.revenue ? L.netIncome / L.revenue : null;
}
// ROE is meaningful here, but buybacks can shrink equity to nothing (or below), which
// makes the ratio explode or flip sign and stop meaning anything; guard for that.
export function feeReturnOnEquity(L) {
  return L && L.stockholdersEquity != null && L.stockholdersEquity > 0 && L.netIncome != null
    ? L.netIncome / L.stockholdersEquity : null;
}

export function buildFeeScorecard(company, subtype = "fee") {
  const $ = (v) => fmtMoney(v, company?.currency || "USD");
  const L = company?.lines || {};
  const none = (title, note, concept = null) => ({ title, concept, value: "—", formula: "", tone: "none", label: "Not enough data", note });

  const om = operatingMargin(L);
  const omCheck = om == null ? none("Operating margin", "Operating income or revenue wasn't found in the filing data.", "operating-margin") : {
    title: "Operating margin",
    concept: "operating-margin",
    value: pc(om, 1), formula: `Operating income ${$(L.operatingIncome)} ÷ revenue ${$(L.revenue)}`,
    tone: om < 0.08 ? "bad" : om < 0.18 ? "warn" : om < 0.3 ? "ok" : "good",
    label: om < 0.08 ? "Thin for a fee business" : om < 0.18 ? "Modest fee margin" : om < 0.3 ? "Solid fee margin" : "Wide fee margin (≥30%)",
    note: "",
  };

  const nm = netMargin(L);
  const nmCheck = nm == null ? none("Net margin", "Net income or revenue missing.") : {
    title: "Net margin",
    value: pc(nm, 1), formula: `Net income ${$(L.netIncome)} ÷ revenue ${$(L.revenue)}`,
    tone: nm < 0.05 ? "warn" : nm < 0.15 ? "ok" : "good",
    label: nm < 0.05 ? "Slim" : nm < 0.15 ? "Solid" : "Wide",
    note: "",
  };

  const roe = feeReturnOnEquity(L);
  const roeCheck = roe == null ? none("Return on equity", "Equity is zero or negative, so the ratio is not computed.", "return-on-equity") : {
    title: "Return on equity",
    concept: "return-on-equity",
    value: pc(roe), formula: `Net income ${$(L.netIncome)} ÷ equity ${$(L.stockholdersEquity)}`,
    tone: roe < 0.1 ? "warn" : roe < 0.15 ? "ok" : "good",
    label: roe < 0.1 ? "Below the cost of equity" : roe < 0.15 ? "Solid" : roe < 0.25 ? "Strong" : "Very high (≥25%)",
    note: "",
  };

  return {
    sections: [
      { heading: "Is it a good business?", checks: [omCheck, nmCheck, roeCheck] },
    ],
  };
}

// The "is it a good business?" read for the brief: the durability of the fee margin and
// the high return on a small capital base, with the franchise question left to the filing.
export function feeQuality(company, subtype = "fee") {
  const H = (company?.history || []).filter((h) => h?.lines?.revenue != null);
  const omSeries = H.map((h) => operatingMargin(h.lines)).filter((v) => v != null);
  if (omSeries.length < 3) return null;
  const med = median(omSeries);
  const n = omSeries.length;
  const above = omSeries.filter((v) => v >= 0.25).length;
  const roeSeries = H.map((h) => feeReturnOnEquity(h.lines)).filter((v) => v != null);
  const roeMed = median(roeSeries);

  const s1 = `Operating margin: median ${pc(med)} across the record, above 25% in ${above} of ${n} years.`;
  const s2 = roeMed != null ? `Return on equity: median ${pc(roeMed)}.` : "";

  return { text: [s1, s2].filter(Boolean).join(" ") };
}
