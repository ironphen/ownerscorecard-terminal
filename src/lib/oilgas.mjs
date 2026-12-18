// oilgas.mjs — the oil & gas desk's surfaces (docs/oil-gas-desk-survey.md, ratified 2026-07-26).
//
// Three readings, and deliberately no more. A producer sells its own inventory and must buy it
// back, so the questions worth asking an owner are: how many years of production are left, whether
// the company replaced what it sold, and how much of what it calls "proved" is still only a plan.
// Everything else about these businesses the general scorecard already answers.
//
// Every figure here is a RATIO and therefore unitless. That is not an accident of design: reserve
// quantities are filed in units that differ by company — barrels, thousand barrels of oil
// equivalent, million cubic feet equivalent, billion cubic feet equivalent — and the unit does not
// travel into the record. A raw quantity whose unit a reader cannot check is not a fact he can use,
// so the desk publishes the ratios the units cancel out of and leaves the quantities in the filing.
import { fmtMoney } from "./fundamentals.mjs";

const pc = (v, d = 0) => (v == null ? "—" : `${(v * 100).toFixed(d)}%`);

export function hasOilGasRead(company) {
  const L = company?.lines || {};
  return L.reserveLifeYears != null || L.reserveReplacement != null || L.pudShare != null;
}

// How long the company could produce at this rate before it had nothing left to sell. The single
// most useful number a producer has, and the one a reader would act on, which is why the extraction
// withholds it rather than estimating it wherever the filing does not support it.
export function reserveLifeCheck(company) {
  const L = company?.lines || {};
  const y = L.reserveLifeYears;
  if (y == null) return null;
  return {
    title: "How many years of production are left?",
    concept: "reserve-life",
    value: `${y.toFixed(1)} years`,
    formula: "Proved reserves ÷ the year's production, both as the filer reports them",
    tone: y < 6 ? "warn" : y < 10 ? "ok" : y < 20 ? "good" : "info",
    label: y < 6 ? "A short runway" : y < 10 ? "Under a decade" : y < 20 ? "A long runway" : "Very long, and worth asking why",
    note: "Not a forecast: reserves are added every year, and the figure moves with the price deck the SEC mandates for booking them.",
  };
}

// Whether the business replaced what it consumed. Revisions are inside this figure, including
// negative ones, because a company that quietly wrote down last year's estimate has told you
// something about the quality of its bookings and excluding that would report only the good news.
export function replacementCheck(company) {
  const L = company?.lines || {};
  const r = L.reserveReplacement;
  if (r == null) return null;
  return {
    title: "Did it replace what it sold?",
    concept: "reserve-replacement",
    value: pc(r),
    formula: "Discoveries and extensions, plus revisions to earlier estimates, ÷ the year's production",
    tone: r < 0.5 ? "bad" : r < 1 ? "warn" : r < 1.5 ? "good" : "info",
    label: r < 0.5 ? "Produced far more than it found" : r < 1 ? "Shrinking the reserve base" : r < 1.5 ? "Replaced what it produced" : "Added well beyond production",
    note: "Revisions to earlier estimates are included, negative ones too. Reserves bought from another company are not counted.",
  };
}

// How much of "proved" is a plan rather than a well. Undeveloped reserves are booked on an intent
// to drill within five years and require capital the company has not yet spent.
export function pudCheck(company) {
  const L = company?.lines || {};
  const s = L.pudShare;
  if (s == null) return null;
  return {
    title: "How much of it is still only a plan?",
    concept: "proved-undeveloped",
    value: pc(s),
    formula: "Proved undeveloped reserves ÷ total proved reserves",
    tone: s < 0.2 ? "good" : s < 0.35 ? "ok" : s < 0.5 ? "warn" : "bad",
    label: s < 0.2 ? "Almost all of it is producing" : s < 0.35 ? "A normal share awaiting capital" : s < 0.5 ? "A large share awaiting capital" : "Most of it is not yet drilled",
    note: "Undeveloped reserves are booked on management's intent to drill them within five years, and need capital the company has not yet spent.",
  };
}

export function oilGasSection(company) {
  const checks = [reserveLifeCheck(company), replacementCheck(company), pudCheck(company)].filter(Boolean);
  if (!checks.length) return null;
  return { heading: "The reserves, and what it costs to keep them", checks };
}
