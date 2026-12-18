// "What moves the needle": the data-grounded answer, computed from the company's OWN financial
// fingerprint rather than an archetype template keyed to its SEC sector code. Two businesses that share
// a code can be economic opposites — a 14%-gross-margin server assembler and a 39%-gross-margin device
// franchise both sit in SIC 3571 — so a lever keyed to the code alone hands one of them the wrong lens
// (a thin-margin price-taker reading "pricing power, the surest mark of a moat"). This instead reads the
// margins, their swing through the cycle, and where the dollar actually goes, and names the variable
// that moves THIS company's owner economics, in its own figures. The same shape, two different companies,
// two different needles — without re-litigating the SIC→sector map every other read depends on.
//
// Facts only (owner ruling, 2026-12-18: trim the page's prose to the company's own figures). Each
// sentence states what the record measures: the margins through the cycle, the range they have moved
// in, and the one working-capital or reinvestment line that is material. The reading of those facts
// (which lever, how durable) is left off the page; the classification behind each sentence is returned
// as `shape` so the tests, and any later surface, can read it without parsing prose. Returns null when
// the record is too thin to read a shape, where the caller falls back to the archetype lever.
import { grossMargin, operatingMargin, throughCycle } from "./fundamentals.mjs";
import { classify, financialKind } from "./archetype.mjs";

// A margin as a percent: one decimal where the level is thin (precision is the whole point on a 3.8%
// margin), no decimals where it is fat (a clean "28%"). Negatives carry a real minus sign.
const pm = (v) => (v == null ? null : `${v < 0 ? "−" : ""}${(Math.abs(v) * 100).toFixed(Math.abs(v) < 0.095 ? 1 : 0)}%`);
const median = (xs) => {
  const s = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

// The dominant working-capital or reinvestment sink: the second-order lever, after the margin itself.
// One sentence, the single most material of inventory, capital spending, a negative cash cycle, or
// stock-based pay — through the cycle so a lumpy year doesn't decide it. Returns { key, text, weight } or null.
function dominantSink(company, L, H) {
  // Every sink is read THROUGH THE CYCLE — the median across the record — so a single lumpy year (a glut
  // of inventory, a one-off project, a year-end swing in payables) cannot decide it. That is the GBM
  // discipline: a structural feature of the business shows up year in and year out, not in one snapshot.
  const medOf = (fn) => median(H.map((h) => fn(h.lines)));
  const invToRev = medOf((l) => (l.inventory != null && l.revenue ? l.inventory / l.revenue : null));
  const capexToRev = medOf((l) => (l.capex != null && l.revenue ? Math.abs(l.capex) / l.revenue : null));
  const sbcToRev = medOf((l) => (l.stockBasedComp != null && l.revenue ? l.stockBasedComp / l.revenue : null));
  // Capex against depreciation, the median of the yearly ratios — whether it reinvests above what it
  // consumes (growth or replacement) or harvests below it — not one year's lumpy capital plan.
  const capexVsDep = medOf((l) => (l.capex != null && l.depreciation > 0 ? Math.abs(l.capex) / l.depreciation : null));
  // The cash-conversion cycle, also through the cycle: a negative cycle is Buffett's float only when it is
  // STRUCTURAL — paid before it pays, year in and year out (Apple, every year of the record) — not a
  // one-year timing quirk in the payables balance. Compute each year's cycle and take the median.
  const cccDaysFor = (l) => {
    const { revenue: rev, costOfRevenue: cogs, receivables: recv, accountsPayable: ap, inventory: inv } = l;
    if (rev == null || cogs == null || recv == null || ap == null || cogs <= 0 || rev <= 0) return null;
    return (recv / rev) * 365 + (inv != null && inv > 0 ? (inv / cogs) * 365 : 0) - (ap / cogs) * 365;
  };
  const cccMed = median(H.map((h) => cccDaysFor(h.lines)));
  // Materially negative, not marginal (−1 day claims no float); the −365 floor drops a mis-scaled payables
  // or COGS line (a stored −1,838 days), a data artifact rather than a real funding position.
  const negWC = cccMed != null && cccMed <= -5 && cccMed >= -365;

  const cands = [];
  // The negative cash cycle is described mechanically — what it IS — and weighed for its distinctiveness:
  // no "structural edge", no "advantage", no verdict.
  if (negWC) cands.push({ key: "negativeCashCycle", weight: 0.5, text: `The cash cycle has run negative through the cycle (a median of −${Math.round(-cccMed)} days): the operation is paid before it pays.` });
  if (invToRev != null && invToRev >= 0.12) cands.push({ key: "inventory", weight: invToRev, text: `Inventory runs near ${pm(invToRev)} of sales.` });
  if (capexToRev != null && capexToRev >= 0.08) {
    const dep = capexVsDep == null ? "" : capexVsDep < 0.85 ? ", below depreciation" : capexVsDep > 1.3 ? ", well above depreciation" : "";
    cands.push({ key: "capex", weight: capexToRev + 0.05, text: `Capital spending runs about ${pm(capexToRev)} of sales${dep}.` });
  }
  if (sbcToRev != null && sbcToRev >= 0.05) cands.push({ key: "stockPay", weight: sbcToRev, text: `Stock-based pay runs about ${pm(sbcToRev)} of sales.` });

  if (!cands.length) return null;
  return cands.sort((a, b) => b.weight - a.weight)[0];
}

// The needle: 1–3 sentences, computed from the record. Returns { text, shape } or null, where shape
// names the classification behind each sentence: { margin, swing, sink, commodityCycle }.
export function needleReport(company) {
  // Banks, insurers, REITs, asset managers and the rest read on their own statements (book value, the
  // combined ratio, FFO, the fee rate), not on a gross-margin shape, so the gross-margin fingerprint
  // here would teach the wrong lens. The caller keeps the statement-specific lever for them.
  if (financialKind(company)) return null;
  const L = company?.lines || {};
  if (!(L.revenue > 0)) return null;
  const H = (company?.history || []).filter((h) => h?.lines?.revenue != null);

  const omTC = throughCycle(company, operatingMargin);
  if (!omTC) return null; // under three years of operating margin: too thin to normalize a shape
  const gmTC = throughCycle(company, grossMargin);
  const gmMed = gmTC?.median ?? null;
  const omMed = omTC.median, omLo = omTC.lo, omHi = omTC.hi;
  const cls = classify(company);
  const cyclical = (cls.overlays || []).some((o) => o.key === "cyclical");
  // Whether the GROSS margin itself swings widely (≥ 15 points) — the signature of a commodity/demand
  // cycle, where the price moves through the cost of goods. A steady gross margin under a wide operating
  // swing is charges or operating spend below the line, not a cycle.
  const grossSwings = gmTC && gmTC.lo != null && gmTC.hi != null && gmTC.hi - gmTC.lo >= 0.15;
  // A genuine commodity / demand cycle, distinct from a one-off charge the margin-shape overlay mislabels
  // "cyclical". Two ways to know it is real: the gross margin itself swings (memory, copper — the price
  // moves through COGS), OR the business is capital-intensive (an oil major, a metals miner, a chemicals
  // maker), whose earnings swing on a commodity price it takes — even when its integrated gross margin is
  // comparatively steady (Chevron, gross 38–48%, but the −8% trough is the oil collapse, not opex). A
  // staples or pharma name (Kraft Heinz, Merck) is neither: its "cyclical" flag is a writedown or an R&D
  // charge below a steady gross line, so it stays out of the commodity frame and reads below the line.
  const commodityCycle = cyclical && (grossSwings || cls.sector?.key === "capital");

  const sentences = [];
  const shape = { margin: null, swing: null, sink: null, commodityCycle };

  // 1 — the margin structure: where each sales dollar stands.
  if (omMed <= 0) {
    // A negative through-cycle median is three different shapes, told apart by the two figures the
    // sentence carries beside the median (the best year, and the gross margin):
    //  • lossWithProfitHigh: a clearly positive best year (≥ 10%) over a negative median — a mature
    //    industrial absorbing one-off charges (GE), or a grower just turning the corner (Palantir).
    //  • lossHighGross: never cleared 10% but carries a high gross margin (Snowflake) — the loss sits
    //    below the gross line.
    //  • lossLowGross: little or no gross profit yet (an EV maker selling below cost).
    const everProfitable = omHi != null && omHi >= 0.1;
    const onGM = gmMed != null ? ` on a ${pm(gmMed)} gross margin` : "";
    shape.margin = everProfitable ? "lossWithProfitHigh" : gmMed != null && gmMed >= 0.4 ? "lossHighGross" : "lossLowGross";
    sentences.push(`Operating margin has run negative through the cycle (median ${pm(omMed)}${omHi != null ? `; best year ${pm(omHi)}` : ""})${onGM}.`);
  } else if (gmMed != null) {
    const band = gmMed < 0.25 ? "thin" : gmMed < 0.5 ? "mid" : "fat";
    // Cost-plus / fixed-price program signature: almost nothing sits between the gross and operating lines
    // (a defense prime). Stated as the arithmetic fact it is, with no claim on the quality of those returns.
    const costPlus = band === "thin" && omMed > 0.05 && gmMed > 0 && omMed / gmMed > 0.8;
    shape.margin = costPlus ? "costPlus" : band;
    sentences.push(`Gross margin has run about ${pm(gmMed)} and operating margin about ${pm(omMed)} through the cycle${costPlus ? ", with little between the gross and operating lines" : ""}.`);
  } else {
    // No clean cost-of-revenue line (a fee, service or holding business): read on the operating margin alone.
    shape.margin = "operatingOnly";
    sentences.push(`Operating margin has run about ${pm(omMed)} through the cycle.`);
  }

  // 2 — the swing: operating leverage and the cycle, read off the through-cycle range, not two endpoints.
  // The mechanism of the swing must match the business, not a template: a genuine demand/commodity cycle
  // reads cyclical; a wide swing on a STEADY gross margin (a software firm, or an industrial taking a
  // one-off charge) sits below the gross line, in operating spend or charges, NOT in the cost of the
  // product; only a swing on a truly thin GROSS spread is the price-taker's cost-line story. "Wide" is a
  // swing relative to where the margin runs, or the cyclical flag — never a large absolute move on a fat,
  // secularly-rising margin, which would mislabel a steady compounder (Visa, 52→66%) as cyclical.
  if (omMed > 0 && omLo != null && omHi != null) {
    const swing = omHi - omLo;
    const relSwing = Math.abs(omMed) > 0.005 ? swing / Math.abs(omMed) : null;
    const wide = cyclical || (relSwing != null && relSwing >= 1.0);
    const steady = !wide && (swing <= 0.04 || (relSwing != null && relSwing <= 0.4));
    const narrow = swing <= 0.04; // a true narrow band, not merely steady relative to a fat level
    // A commodity or demand cycle moves the price through the gross line, so the GROSS margin itself
    // swings widely (memory, copper, oil, chips). A one-off charge — an impairment, a litigation reserve,
    // an outbreak — leaves the gross margin steady and hits BELOW it, even when the margin-shape overlay
    // flagged the name "cyclical" off two charge years (Kraft Heinz's writedown, Merck's R&D charge,
    // Chipotle's outbreak). So the commodity-cycle reading, with its "balance sheet at the trough", is
    // reserved for a gross line that actually swings; a steady gross with a wide operating swing reads as
    // charges and operating spend below the line. The omHi < gmMed guard catches the case where the gross
    // margin itself expanded (Nvidia, operating high ≈ gross median), where "below a steady gross line"
    // would be false — that routes to the neutral wide read instead.
    if (commodityCycle) {
      shape.swing = "commodity";
      sentences.push(`The margin is cyclical: it has ranged from ${pm(omLo)} to ${pm(omHi)} over the years.`);
    } else if (wide && gmMed != null && gmMed >= 0.25 && omHi < gmMed && !grossSwings) {
      // a steady fat-ish gross line under a wide operating swing → the swing is below the line (Salesforce's
      // S&M, 3M's litigation charge). The !grossSwings guard keeps this off a name whose gross ALSO swung
      // (Pfizer, 51→80% on COVID mix), where "a steadier gross margin" would overstate the case.
      shape.swing = "belowGross";
      sentences.push(`The operating margin has ranged from ${pm(omLo)} to ${pm(omHi)} over the years on a steadier ${pm(gmMed)} gross margin.`);
    } else if (wide) {
      shape.swing = gmMed != null && gmMed < 0.25 ? "wideThin" : "wide";
      sentences.push(`The operating margin has ranged from ${pm(omLo)} to ${pm(omHi)} over the years.`);
    } else if (steady && narrow) {
      shape.swing = "narrow";
      sentences.push(`The operating margin has held in a narrow ${pm(omLo)}–${pm(omHi)} band over the years.`);
    } else if (steady) {
      shape.swing = "steady";
      sentences.push(`The operating margin has stayed between ${pm(omLo)} and ${pm(omHi)} over the years.`);
    }
  }

  // 3 — the dominant working-capital or reinvestment sink, when one is material.
  const sink = dominantSink(company, L, H);
  if (sink && sentences.length < 3) { shape.sink = sink.key; sentences.push(sink.text); }

  return { text: sentences.join(" "), shape };
}
