// presetCards.mjs — the full model's scenario buttons, shared by its general, bank, REIT and young
// forms. Each button says what it will fill in and what that rests on, before it is pressed; one the
// record cannot support stays in view with the reason. It prints assumptions only, never a value: no
// value shows until the reader acts (owner decision, 2026-12-18).
// presetCard() is pure text; paintPresetCards() puts the buttons on the page.

import { GROWTH_CAP } from "./dcfModel.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const P = (v) => `${v < 0 && Math.abs(v) >= 0.0005 ? "−" : ""}${(Math.abs(v) * 100).toFixed(1)}%`;
const flat = (v) => Math.abs(v) < 0.0005;

// "Sales +8.1% a year, easing to 2.5%", "Sales flat", "Sales −1.6% a year"
function growthText(noun, g) {
  const signed = (v) => (v >= 0 ? `+${P(v)}` : P(v));
  if (isNum(g)) return flat(g) ? `${noun} flat` : `${noun} ${signed(g)} a year`;
  if (g && isNum(g.from) && isNum(g.to)) return `${noun} ${signed(g.from)} a year, ${g.from >= g.to ? "easing" : "recovering"} to ${signed(g.to)}`;
  return null;
}
const levelText = (noun, v) => (isNum(v) ? `${noun} ${P(v)}` : v && isNum(v.from) && isNum(v.to) ? `${noun} ${P(v.from)} to ${P(v.to)} in ${v.years} years` : null);

function fills(kind, p) {
  if (kind === "book") return [levelText("return on book", p.roe), growthText("book", p.bookGrowth)];
  if (kind === "property") return [growthText("cash a share", p.growth), `${P(p.recurring)} kept back for the buildings`];
  return [growthText("sales", p.growth), levelText("margin", p.margin)];
}
const sentence = (xs) => { const s = xs.filter(Boolean).join("; "); return s ? s[0].toUpperCase() + s.slice(1) : ""; };

const WHY = {
  earnings: {
    stress: (a) => (isNum(a.marginLatest) && a.marginLatest < a.marginWeakHalf ? "The latest year, weaker than its usual bad years, becomes the norm." : `The weaker half of its ${a.marginYears} years becomes the norm.`),
    noGrowth: (a) => `Its median margin over ${a.marginYears} years on today's sales, held flat.`,
    revertsToMean: (a) => `Margin returns to its own ${a.marginYears}-year median.`,
    recordContinues: (a) => (isNum(a.marginLatest) && a.marginLatest < a.marginMedian5 ? "The latest margin, below its five-year median." : "Its five-year median margin."),
    moatHolds: () => "Record continues, with growth held ten years and its return on capital kept after.",
  },
  book: {
    stress: (a) => (isNum(a.roeLatest) && a.roeLatest < a.roeWeakHalf ? "The latest year, weaker than its usual bad years, becomes the norm." : `The weaker half of its ${a.roeYears} years becomes the norm.`),
    recordContinues: (a) => `Its median return over ${a.roeYears} years.`,
    revertsToMean: () => "Its return settles at the one you require.",
    franchiseHolds: () => "The return of its better years, kept for good.",
    earnsAllowed: () => "Near recent US awards; book grows with the plant.",
  },
  property: {
    recordContinues: () => "Its five-year trend in cash a share.",
    inflationOnly: () => "Rents keep up with prices, no more.",
    bestStretch: () => "Its best five years, again.",
    stress: (a) => (a.cashGrowthWorst < 0 ? "Its worst five years, again." : "No growth, and more spent on upkeep."),
  },
  young: {
    reachesPeers: () => "The median margin of its profitable peers.",
    reachesTopQuartile: () => "The best quarter of its profitable peers.",
    stalls: () => "Growth slows and it only breaks even.",
  },
};

// Why the record does not support a preset, in the terms of the figure it lacks.
function gapText(kind, key, a, r) {
  if (kind === "earnings") {
    if (key === "stress") return "Needs four years of margins on record.";
    if (key !== "recordContinues" && key !== "moatHolds" && a.structuralBreak) return "Sales are below half their peak, so its older years describe another business.";
    const m = key === "noGrowth" || key === "revertsToMean" ? a.marginMedian10 : isNum(a.marginMedian5) && isNum(a.marginLatest) ? Math.min(a.marginMedian5, a.marginLatest) : null;
    if (!isNum(m)) return "Needs three years of margins on record.";
    if (m <= 0) return key === "recordContinues" || key === "moatHolds" ? "It loses money now, or did in most of the last five years." : "Its median year is a loss.";
    if (!isNum(a.trend10) && !isNum(a.trend5)) return "Needs four years of sales on record.";
    if (key === "moatHolds") {
      const ret = [a.leaseAdjustedRoic, a.roicMedian].find((v) => isNum(v) && v > 0);
      return isNum(ret) && isNum(r) && ret <= r ? `Its return on capital, ${P(ret)}, is not above the ${P(r)} required.` : "No return on capital above the required one is on record.";
    }
  }
  if (kind === "book" && key === "franchiseHolds" && isNum(a.roeTopQuartile) && isNum(r) && a.roeTopQuartile <= r) return `Its better years returned ${P(a.roeTopQuartile)}, not above the ${P(r)} required.`;
  if (kind === "young" && key !== "stalls" && !isNum(a.maturePeerMargin)) return "Fewer than three of its peers are profitable.";
  return "The record lacks a figure this needs.";
}

// One button's words. `kind`: earnings | book | property | young. `p` is the preset or null.
export function presetCard(kind, key, label, p, a = {}, r = null) {
  if (!p) return { key, label, fill: null, why: gapText(kind, key, a, r), disabled: true };
  const trends = [a.trend10, a.trend5].filter(isNum);
  const g = p.growth && typeof p.growth === "object" ? p.growth.from : p.growth;
  const capped = kind === "earnings" && g === GROWTH_CAP && Math.min(...trends) > GROWTH_CAP;
  const why = (WHY[kind]?.[key]?.(a) ?? "") + (capped ? ` Growth capped at ${Math.round(GROWTH_CAP * 100)}%; the record's is ${P(Math.min(...trends))}.` : "");
  return { key, label, fill: sentence(fills(kind, p)), why, disabled: false };
}

// The buttons on the page. `active` is the label of the preset the selected case holds unedited.
export function paintPresetCards(host, cards, active, onPick) {
  const focused = host.contains(document.activeElement) ? document.activeElement.dataset.preset : null;
  host.replaceChildren(...cards.map((c) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "preset"; b.dataset.preset = c.key; b.disabled = c.disabled;
    b.setAttribute("aria-pressed", !c.disabled && c.label === active ? "true" : "false");
    for (const [cls, text] of [["pName", c.label], ["pFill", c.fill], ["pWhy", c.why]]) {
      if (!text) continue;
      const s = document.createElement("span"); s.className = cls; s.textContent = text; b.append(s);
    }
    b.addEventListener("click", () => onPick(c.key));
    return b;
  }));
  if (focused) host.querySelector(`[data-preset="${focused}"]`)?.focus();
}
