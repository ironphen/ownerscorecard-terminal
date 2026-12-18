#!/usr/bin/env node
// shareScaleTest.mjs — the share-scale normalizer's case law, frozen (docs/correctness-campaign.md N8).
//
// Every case here is a real filer pattern that was verified against EDGAR during the Wave-2
// adversarial review, and each encodes a decision that MUST NOT drift:
//   - Amerant (single year and a 3-year RUN tagged in thousands, bounded both sides): corrected.
//   - Box (one interior year in thousands): corrected.
//   - BRCC (genuine pre-SPAC 109k count at the record's EDGE): as-filed — correcting as-filed
//     truth is worse than the seam; the audit flags it for the filing re-read.
//   - Fresenius (FIRST year tagged ×1000 HIGH): as-filed — under the old Math.max-anchored rule
//     this year became the reference and the whole correct record was scaled UP toward it,
//     silently corrupting 69 ADR names while erasing the audit signal. Never again.
//   - Banco Bradesco (bogus ×1000-HIGH instant filling the LAST year): as-filed, same lesson.
//   - Freedom Holding (interior runs tagged ×1000 HIGH against a correct majority): corrected DOWN.
//   - No strict majority scale: refuse to guess, everything as-filed.
//   - A 100× discrepancy (not a 1000-step mistag): as-filed — ×1000 steps land nowhere near.
//
// The per-share witness (pass 3) and the two single-count rules were added on 2026-12-18 against
// the as-filed series of the companies named in their cases. A case that names a company carries
// that company's series as the fetcher reads it from companyfacts (annual 10-K facts, the cover
// counts, net income and printed EPS), unrounded; a case with no company in its name is built:
//   - Hub Group (thousands from 2019, a two-for-one split in 2024, no cover count): 2021–2024
//     corrected by the witness after pass 1 scaled 2019–2020 and stopped.
//   - Red River (first year ×1000 HIGH, before its IPO and so before any cover): corrected DOWN.
//   - Twist (first year ×1000 HIGH, second ×1000 LOW, both before its covers begin): both corrected.
//   - Loar (a pre-IPO year of 204 units that pass 1 climbs to 204,000): the witness may NOT move
//     it back, away from the record's scale. A known as-filed loss, frozen so it is a decision.
//   - Bicycle (genuine small counts its own witness confirms) and BRC (a genuine small count in
//     a year with no printed EPS): untouched.
//   - Phreesia, Hayward, Peabody (a witness that disagrees oddly): untouched.
//   - A year ON the record's scale whose witness is a thousandfold off (the witness itself is the
//     mistag: a net income tagged in thousands): untouched. One witness never moves an in-band year.
//   - Tempus AI and Solaris (EVERY year tagged in thousands, no cover count) and Repay (every
//     year from 2020 tagged ×1000 HIGH, and its one correct year dragged up by pass 1): pass 4
//     moves the whole record, and only on unanimity: one year that agrees with its witness as it
//     stands, a cover count that agrees, too few witnessed years or witnesses that disagree with
//     each other each leave the record as filed.
import { normalizeShareScale, majorityShareRef, perShareWitness, settledShareCount, scaleBesideAnnual } from "../src/lib/shareScale.mjs";

let failed = 0;
const t = (name, input, expectChangedKeys, cover) => {
  const out = normalizeShareScale(input, cover);
  const changed = Object.keys(input).filter((k) => out[k] !== input[k]).sort();
  const want = [...expectChangedKeys].sort();
  const ok = JSON.stringify(changed) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`✗ ${name}: changed [${changed}] wanted [${want}]`); }
  else console.log(`ok ${name}`);
};

// ConocoPhillips, verbatim from companyfacts — the case that killed majority voting: TEN
// consecutive years tagged in thousands (the MAJORITY of the record), FY2009 tagged ×1000 HIGH,
// correct units years on both ends. The filer's own cover counts arbitrate every year. Also the
// proof that pass 0 corrects BOTH directions per year.
t("conoco-zoo-with-cover-counts",
  { 2007: 1.646e9, 2008: 1.523e9, 2009: 1.498e12, 2010: 1.491e6, 2011: 1.387e6, 2012: 1.253e6, 2013: 1.24e6, 2014: 1.246e6, 2015: 1.242e6, 2016: 1.245e6, 2017: 1.221e6, 2018: 1.176e6, 2019: 1.124e6, 2020: 1.078e9, 2021: 1.328e9, 2022: 1.278e9, 2023: 1.206e9, 2024: 1.181e9, 2025: 1.253e9 },
  ["2009", "2010", "2011", "2012", "2013", "2014", "2015", "2016", "2017", "2018", "2019"],
  { 2007: 1.62e9, 2008: 1.5e9, 2009: 1.49e9, 2010: 1.43e9, 2011: 1.33e9, 2012: 1.22e9, 2013: 1.22e9, 2014: 1.23e9, 2015: 1.24e9, 2016: 1.24e9, 2017: 1.2e9, 2018: 1.15e9, 2019: 1.1e9, 2020: 1.07e9, 2021: 1.3e9, 2022: 1.26e9, 2023: 1.19e9, 2024: 1.17e9, 2025: 1.24e9 });
// A genuine pre-SPAC count whose own year has NO cover fact (the shell hadn't filed): falls to the
// conservative passes, edge stays as-filed even though LATER covers exist.
t("brcc-cover-absent-for-shell-year", { 2019: 1.09e5, 2021: 9.27e7, 2022: 9.5e7, 2023: 9.6e7 }, [], { 2021: 2.1e8, 2022: 2.1e8, 2023: 2.12e8 });
// A cover count that disagrees by a non-thousandfold factor arbitrates nothing (2× trust boundary).
t("cover-disagrees-oddly-refuses", { 2020: 4.2e7, 2021: 4.3e6, 2022: 4.3e7 }, [], { 2021: 4.3e7 });
// Chesapeake/Expand: a 1-for-200 reverse split; later 10-Ks restate the comparative weighted
// averages ÷200, but the covers keyed to those years are PRE-split. The restated values are
// GENUINE, and ×1000-stepping them lands at ~4.3–5.0× of the stale covers — inside the old 5×
// band (which corrupted them into fictional counts), outside the 2× band (they stay as-filed).
t("chesapeake-presplit-covers-refused",
  { 2017: 9.06e8, 2018: 4.546e6, 2019: 8.325e6, 2020: 9.773e6, 2021: 1.05e8 },
  [],
  { 2017: 9.08e8, 2018: 9.137e8, 2019: 1.954e9, 2020: 9.78e6, 2021: 1.17e8 });
// Mizuho: ONE year's cover is itself tagged ×1000 low — the arbiter mistagged. The cover-median
// sanity check skips it, and pass 2 then fixes the value's interior ×1000 V normally.
t("mizuho-mistagged-cover-skipped",
  { 2021: 2.537e9, 2022: 2.537e9, 2023: 2.5366e6, 2024: 2.5371e9, 2025: 2.537e9 },
  ["2023"],
  { 2021: 2.54e9, 2022: 2.54e9, 2023: 2.54e6, 2024: 2.54e9, 2025: 2.54e9 });
// Regency Centers: the series fell through to the LP-units concept (~750k against ~171M real
// shares). ×1000-stepping lands at ~4.4× of the true covers — a wrong CONCEPT, not a scale
// mistag; the 2× band refuses, the values stay as-filed and loudly flagged, never "corrected"
// into plausible-looking fiction.
t("regency-lp-units-not-scaled",
  { 2019: 1.678e8, 2020: 1.695e8, 2021: 7.62e5, 2022: 7.483e5, 2023: 9.531e5 },
  [],
  { 2019: 1.68e8, 2020: 1.69e8, 2021: 1.712e8, 2022: 1.711e8, 2023: 1.846e8 });

// The CI identity-baseline gate blocked the first full-pool refetch with 47 NEW breaks — records
// the ORIGINAL max-anchored rule normalized correctly that the class-quantized redesign refused
// (a class boundary at ~31.6M splits legitimate neighbors like 29.7M | 35.6M). These freeze that
// lesson: a CORROBORATED maximum (a second year within ~31.6× of it, max within a step of the
// median) is a trustworthy anchor; an uncorroborated one never is.
t("mcdonalds-switched-to-millions", { 2016: 8.2e8, 2017: 8.1e8, 2018: 7.9e8, 2019: 7.7e8, 2020: 7.5e8, 2021: 7.52e2, 2022: 7.4e2, 2023: 7.3e2, 2024: 7.2e2, 2025: 7.2e2 }, ["2021", "2022", "2023", "2024", "2025"]);
t("conoco-interior-thousands-near-boundary", { 2018: 1.16e9, 2019: 1.12e6, 2020: 1.08e9, 2021: 1.3e9 }, ["2019"]);
t("aiot-v-straddling-31.6M", { 2019: 2.9e7, 2020: 2.97e7, 2021: 3.46e4, 2022: 3.56e7, 2023: 3.6e7 }, ["2021"]);
t("amerant-single-thousands-year", { 2016: 4.2e7, 2017: 4.25e7, 2018: 4.25e7, 2019: 4.29e4, 2020: 4.17e7, 2021: 4.1e7 }, ["2019"]);
t("amerant-bounded-run", { 2016: 4.2e7, 2017: 4.25e4, 2018: 4.25e4, 2019: 4.29e4, 2020: 4.17e7, 2021: 4.1e7, 2022: 4.1e7 }, ["2017", "2018", "2019"]);
t("box-interior-year", { 2018: 1.4e8, 2019: 1.45e8, 2020: 1.48e8, 2021: 1.56e5, 2022: 1.56e8, 2023: 1.5e8 }, ["2021"]);
t("brcc-genuine-edge-low", { 2019: 1.09e5, 2021: 9.27e7, 2022: 9.5e7, 2023: 9.6e7 }, []);
t("brcc-genuine-edge-run", { 2019: 1.09e5, 2020: 1.2e5, 2021: 9.27e7, 2022: 9.5e7, 2023: 9.6e7, 2024: 9.7e7 }, []);
t("fresenius-first-year-high", { 2016: 3.06e11, 2017: 3.07e8, 2018: 3.07e8, 2019: 2.91e8, 2020: 2.93e8, 2025: 2.9e8 }, []);
t("bradesco-last-year-high", { 2015: 3.3e9, 2016: 3.4e9, 2020: 4.5e9, 2024: 5.3e9, 2025: 1.06e13 }, []);
t("freedom-interior-high-runs", { 2017: 3.3e7, 2018: 3.34e10, 2019: 5.82e10, 2020: 5.83e10, 2021: 5.9e7, 2022: 5.9e7, 2023: 5.9e7, 2024: 5.94e10, 2025: 6e7 }, ["2018", "2019", "2020", "2024"]);
t("ordinary-growth-untouched", { 2016: 5.5e9, 2017: 5.25e9, 2018: 2.0e10, 2019: 1.86e10, 2020: 1.75e10 }, []);
t("no-majority-refuses", { 2016: 1e5, 2017: 1e8, 2018: 1e11 }, []);
t("hundredfold-not-a-mistag", { 2016: 4.2e7, 2017: 4.2e5, 2018: 4.3e7, 2019: 4.2e7 }, []);

// majorityShareRef: the reference must be the majority-class median, never the maximum — a single
// mistagged-HIGH year must not become the scale the current count is corrected toward.
const ref = majorityShareRef({ 2016: 3.06e11, 2017: 3.07e8, 2018: 3.07e8, 2019: 2.91e8, 2020: 2.93e8 });
if (!(ref != null && ref > 2.9e8 && ref < 3.1e8)) { failed++; console.error(`✗ majorityShareRef: got ${ref}, wanted the ~3e8 median, not the 3.06e11 outlier`); }
else console.log("ok majority-ref-ignores-high-outlier");
if (majorityShareRef({ 2016: 1e5, 2017: 1e8, 2018: 1e11 }) !== null) { failed++; console.error("✗ majorityShareRef: no strict majority must return null"); }
else console.log("ok majority-ref-refuses-without-majority");

// ---- pass 3: the per-share witness ----
// tw: the same check as t with a witness, plus the exact values where a case names them.
const tw = (name, input, expectChangedKeys, { cover = {}, ni = {}, eps = {}, exact = {} } = {}) => {
  const out = normalizeShareScale(input, cover, perShareWitness(ni, eps));
  const changed = Object.keys(input).filter((k) => out[k] !== input[k]).sort();
  const want = [...expectChangedKeys].map(String).sort();
  const wrong = Object.entries(exact).filter(([k, v]) => out[k] !== v).map(([k, v]) => `${k}: ${out[k]} wanted ${v}`);
  if (JSON.stringify(changed) !== JSON.stringify(want) || wrong.length) { failed++; console.error(`✗ ${name}: changed [${changed}] wanted [${want}]${wrong.length ? " | " + wrong.join("; ") : ""}`); }
  else console.log(`ok ${name}`);
};
const eq = (name, got, want) => {
  if (got !== want) { failed++; console.error(`✗ ${name}: got ${got}, wanted ${want}`); }
  else console.log(`ok ${name}`);
};

const HUBG = {
  shares: { 2008: 37484000, 2009: 37525000, 2010: 37385000, 2011: 37063000, 2012: 37185000, 2013: 36982000, 2014: 36732000, 2015: 35968000, 2016: 33949000, 2017: 33350000, 2018: 33560000, 2019: 33480, 2020: 33543, 2021: 67784, 2022: 67118, 2023: 63954, 2024: 61104 },
  eps: { 2008: 1.58, 2009: 0.91, 2010: 1.16, 2011: 1.57, 2012: 1.83, 2013: 1.87, 2014: 1.4, 2015: 1.97, 2016: 2.2, 2017: 4.05, 2018: 6.01, 2019: 3.2, 2020: 2.19, 2021: 2.53, 2022: 5.32, 2023: 2.62, 2024: 1.7 },
  ni: { 2008: 59245000, 2009: 34265000, 2010: 43458000, 2011: 58178000, 2012: 67953000, 2013: 69110000, 2014: 51558000, 2015: 70949000, 2016: 74805000, 2017: 135153000, 2018: 201740000, 2019: 107171000, 2020: 73559000, 2021: 171474000, 2022: 356948000, 2023: 167528000, 2024: 103993000 },
  cover: { 2010: 37315154 },
};
// Without the witness this is the record as it was published: pass 1 scales 2019–2020 and the
// split-doubled years stay a thousandfold low. The case that shows what the witness is for.
t("hub-group-without-the-witness-stops-at-2020", HUBG.shares, ["2019", "2020"], HUBG.cover);
tw("hub-group-thousands-across-a-two-for-one-split", HUBG.shares, [2019, 2020, 2021, 2022, 2023, 2024],
  { cover: HUBG.cover, ni: HUBG.ni, eps: HUBG.eps, exact: { 2019: 33480000, 2020: 33543000, 2021: 67784000, 2022: 67118000, 2023: 63954000, 2024: 61104000, 2018: 33560000 } });
tw("red-river-first-year-high",
  { 2018: 6756102000, 2019: 7115514000, 2020: 7345045, 2021: 7299720, 2022: 7197453, 2023: 7181728, 2024: 6918060, 2025: 6705177 }, [2018, 2019],
  { cover: { 2019: 7306221, 2020: 7325333, 2021: 7276400, 2022: 7183915, 2023: 7131766, 2024: 6826120, 2025: 6756609, 2026: 6584106 },
    ni: { 2018: 23056000, 2019: 24824000, 2020: 28145000, 2021: 32952000, 2022: 36916000, 2023: 34879000, 2024: 34235000, 2025: 42764000 },
    eps: { 2018: 3.41, 2019: 3.49, 2020: 3.83, 2021: 4.51, 2022: 5.13, 2023: 4.86, 2024: 4.95, 2025: 6.38 },
    exact: { 2018: 6756102, 2019: 7115514 } });
const TWST = {
  shares: { 2017: 2422243000, 2018: 2793, 2019: 27462000, 2020: 39190000, 2021: 48251000, 2022: 53885000, 2023: 56885000, 2024: 58016000, 2025: 59808000, 2026: 62615000 },
  cover: { 2019: 33118096, 2020: 45152511, 2021: 49632483, 2022: 56568420, 2023: 57673781, 2024: 59356440, 2025: 61148026, 2026: 68178692 },
  ni: { 2017: -59310000, 2018: -71236000, 2019: -107669000, 2020: -139931000, 2021: -152098000, 2022: -217863000, 2023: -204618000, 2024: -208726000, 2025: -77670000, 2026: -130202000 },
  eps: { 2017: -24.49, 2018: -25.51, 2019: -3.92, 2020: -3.57, 2021: -3.15, 2022: -4.04, 2023: -3.6, 2024: -3.6, 2025: -1.3, 2026: -2.08 },
};
t("twist-without-the-witness-keeps-both-edge-years", TWST.shares, [], TWST.cover);
tw("twist-one-high-one-low-before-its-covers", TWST.shares, [2017, 2018], { cover: TWST.cover, ni: TWST.ni, eps: TWST.eps, exact: { 2017: 2422243, 2018: 2793000 } });
// Loar: 204 units before the IPO, as filed, with a printed loss of $22,620.18 a unit. The cover
// counts settle 2024 and 2025; pass 1 then climbs 204 to 204,000, and the witness must not move
// it again: back to 204 would be away from the record's scale.
tw("loar-pre-ipo-units-witness-does-not-undo-pass-1", { 2023: 204, 2024: 91684, 2025: 95893 }, [2023, 2024, 2025],
  { cover: { 2024: 89703571, 2025: 93622471, 2026: 93690471 }, ni: { 2023: -4615000, 2024: 22231000, 2025: 72146000 }, eps: { 2023: -22620.18, 2024: 0.24, 2025: 0.75 },
    exact: { 2023: 204000, 2024: 91684000, 2025: 95893000 } });
// Genuine small counts at the record's edge: the witness agrees with the as-filed count, so there
// is nothing to correct (Bicycle: 16,259,000 ÷ 48.81 = 333,108 beside 333,125 as filed).
tw("bicycle-genuine-early-counts-confirmed-by-their-witness",
  { 2017: 333125, 2018: 438862, 2019: 11045370, 2020: 19145938, 2021: 25061734, 2022: 29660659, 2023: 35592362, 2024: 58207593, 2025: 69279838 }, [],
  { cover: { 2019: 17902869, 2020: 21304801, 2021: 29399709, 2022: 29689471, 2023: 30043486 },
    ni: { 2017: -16259000, 2018: -21846000, 2019: -30608000, 2020: -51010000, 2021: -66819000, 2022: -112717000, 2023: -180664000, 2024: -169031000, 2025: -218960000 },
    eps: { 2017: -48.81, 2018: -49.78, 2019: -2.77, 2020: -2.66, 2021: -2.67, 2022: -3.8, 2023: -5.08, 2024: -2.9, 2025: -3.16 } });
// BRC's shell year (108,572 shares, a period-end count: no weighted average and no EPS that year).
tw("brcc-genuine-edge-low-no-eps-that-year", { 2019: 108572, 2021: 92659000, 2022: 51246632, 2023: 60932225, 2024: 71107562, 2025: 95207206 }, [],
  { ni: { 2019: -772000, 2020: 4321000, 2021: -13845000, 2022: -82906000, 2023: -16745000, 2024: -2952000, 2025: -11914000 }, eps: { 2022: -1.62, 2023: -0.27, 2024: -0.04, 2025: -0.13 } });
// A witness that disagrees by something other than a thousandfold settles nothing: Phreesia's
// first year (2.1× its witness: no thousandfold step comes closer), Hayward's pre-IPO class (the
// rescaled count would sit 14× over), Peabody's 2.1 million (17× over its witness and its cover).
tw("phreesia-witness-off-by-two-refuses", { 2018: 1538600, 2019: 1844929, 2020: 20301189, 2021: 39519640, 2022: 49888436, 2023: 52440067, 2024: 54561449, 2025: 57589687, 2026: 61494878 }, [],
  { cover: { 2019: 35885084, 2020: 44162852, 2021: 51239860, 2022: 52747255, 2023: 55634942, 2024: 58124082, 2025: 60287003, 2026: 62471852 },
    ni: { 2018: -18192000, 2019: -15062000, 2020: -20293000, 2021: -27292000, 2022: -118161000, 2023: -176146000, 2024: -136885000, 2025: -58527000, 2026: 2306000 },
    eps: { 2018: -24.81, 2019: -24.53, 2020: -4.5, 2021: -0.69, 2022: -2.37, 2023: -3.36, 2024: -2.51, 2025: -1.02, 2026: 0.04 } });
tw("hayward-witness-lands-fourteen-times-over-refuses", { 2019: 2436135, 2020: 2468895, 2021: 200574232, 2022: 229726497, 2023: 220688616, 2024: 221370188, 2025: 222225777 }, [],
  { cover: { 2021: 232077812, 2022: 211276558, 2023: 213699058, 2024: 215424560, 2025: 216863239, 2026: 208390131 },
    ni: { 2019: 8523000, 2020: 43302000, 2021: 203725000, 2022: 179347000, 2023: 80687000, 2024: 118655000, 2025: 151570000 },
    eps: { 2019: 0.05, 2020: 0.25, 2021: 0.49, 2022: 0.78, 2023: 0.37, 2024: 0.54, 2025: 0.68 } });
tw("peabody-witness-and-cover-both-seventeen-times-off-refuse",
  { 2008: 270700000, 2009: 267500000, 2010: 269900000, 2011: 270300000, 2012: 268000000, 2013: 17800000, 2014: 17900000, 2015: 18100000, 2016: 18300000, 2018: 2100000, 2019: 103700000, 2020: 97700000, 2021: 112000000, 2022: 157200000, 2023: 154300000, 2024: 141900000, 2025: 121800000 }, [],
  { cover: { 2009: 267835698, 2010: 269637635, 2011: 270874294, 2012: 268385935, 2013: 269831173, 2014: 271445649, 2015: 18500000, 2016: 18500000, 2017: 104500000, 2018: 114500000, 2019: 96800000, 2020: 97800000, 2021: 127400000, 2022: 143900000, 2023: 131100000, 2024: 121500000, 2025: 121600000, 2026: 121900000 },
    ni: { 2008: 952900000, 2009: 448200000, 2010: 774000000, 2011: 957700000, 2012: -585700000, 2013: -524900000, 2014: -733200000, 2015: -1965300000, 2016: -729300000, 2018: 544400000, 2019: -211300000, 2020: -1873800000, 2021: 371400000, 2022: 1319100000, 2023: 815600000, 2024: 403500000, 2025: -42500000 },
    eps: { 2008: 3.5, 2009: 1.66, 2010: 2.84, 2011: 3.52, 2012: -2.19, 2013: -29.53, 2014: -41.08, 2015: -108.29, 2016: -39.87, 2018: 4.43, 2019: -2.04, 2020: -19.14, 2021: 3.22, 2022: 8.31, 2023: 5, 2024: 2.7, 2025: -0.43 } });
// The witness can itself be the mistag: a net income tagged in thousands makes it read a
// thousandfold low. An in-band year is never moved by it...
tw("witness-mistagged-beside-a-correct-count-in-band", { 2019: 4.2e7, 2020: 4.25e7, 2021: 4.25e7, 2022: 4.29e7, 2023: 4.17e7 }, [],
  { ni: { 2021: 85000 }, eps: { 2021: 2.0 } });
// ...and an off-band year is never moved AWAY from the record's scale by it.
tw("witness-would-move-a-genuine-edge-year-away-refuses", { 2019: 1.09e5, 2020: 9.0e7, 2021: 9.27e7, 2022: 9.5e7, 2023: 9.6e7 }, [],
  { ni: { 2019: -1090 }, eps: { 2019: -10 } });
// No strict majority on one scale: the witness is not asked (Shoulder Innovations' two years).
tw("no-majority-the-witness-is-not-asked", { 2024: 64530, 2025: 8673148 }, [], { ni: { 2024: -15620000000 }, eps: { 2024: -242.04 } });

// ---- pass 4: the record mistagged in every year ----
const TEM = {
  shares: { 2022: 63032, 2023: 63306, 2024: 119849, 2025: 174264 },
  ni: { 2022: -289811000, 2023: -214118000, 2024: -705809000, 2025: -245028000 },
  eps: { 2022: -5.3, 2023: -4.2, 2024: -6.23, 2025: -1.41 },
};
t("tempus-without-the-witness-stays-in-thousands", TEM.shares, []);
tw("tempus-every-year-in-thousands-no-cover", TEM.shares, [2022, 2023, 2024, 2025],
  { ni: TEM.ni, eps: TEM.eps, exact: { 2022: 63032000, 2023: 63306000, 2024: 119849000, 2025: 174264000 } });
tw("solaris-two-years-both-in-thousands", { 2017: 12117, 2018: 25829 }, [2017, 2018],
  { ni: { 2017: -4174000, 2018: 42431000 }, eps: { 2017: -0.34, 2018: 1.59 }, exact: { 2017: 12117000, 2018: 25829000 } });
// Unanimity. One year whose count agrees with its witness as it stands (here 2025's net income
// is made to fit 174,264 shares) and the record is not "mistagged throughout": nothing moves.
tw("one-year-agreeing-as-it-stands-refuses-the-whole-record", TEM.shares, [], { ni: { ...TEM.ni, 2025: -245712 }, eps: TEM.eps });
// A cover count is raw units by definition: one that agrees with a year as it stands outranks
// every witness.
tw("a-cover-that-agrees-as-it-stands-refuses-the-whole-record", TEM.shares, [], { cover: { 2025: 180049 }, ni: TEM.ni, eps: TEM.eps });
// One witnessed year is one opinion, and two of six is a minority.
tw("one-witnessed-year-is-not-a-record", TEM.shares, [], { ni: { 2025: -245028000 }, eps: { 2025: -1.41 } });
tw("fewer-than-half-the-years-witnessed-refuses", { 2020: 61000, 2021: 62000, 2022: 63032, 2023: 63306, 2024: 119849, 2025: 174264 }, [],
  { ni: { 2024: -705809000, 2025: -245028000 }, eps: { 2024: -6.23, 2025: -1.41 } });
// Witnesses that disagree with each other (one says thousands, one says millions) settle nothing.
tw("witnesses-that-disagree-on-the-step-refuse", TEM.shares, [], { ni: { ...TEM.ni, 2025: -245028000000 }, eps: TEM.eps });
// Tagged in millions throughout: two steps, every year.
tw("every-year-in-millions-climbs-twice", { 2023: 752, 2024: 748, 2025: 741 }, [2023, 2024, 2025],
  { ni: { 2023: 8469000000, 2024: 8223000000, 2025: 8560000000 }, eps: { 2023: 11.56, 2024: 11.39, 2025: 11.95 }, exact: { 2023: 752000000, 2024: 748000000, 2025: 741000000 } });
// Repay: six years tagged ×1000 high, every one a thousandfold above its witness; 2018 is right
// as filed (7,166,771; a profit against a per-share loss, so no witness) and pass 1 climbs it to
// join the rest. Without the witness that is the record as it was published. With it, every
// year comes down, and 2018 is back where the filer put it.
const RPAY = {
  shares: { 2018: 7166771, 2020: 52180911000, 2021: 83318189000, 2022: 110671731000, 2023: 90048638000, 2024: 89915137000, 2025: 85558300000 },
  ni: { 2017: 9448244, 2018: 10537443, 2020: -105597000, 2021: -50084000, 2022: 12836000, 2023: -110490000, 2024: -10156000, 2025: -256724000 },
  eps: { 2018: -0.14, 2020: -2.02, 2021: -0.6, 2022: 0.12, 2023: -1.23, 2024: -0.11, 2025: -3 },
};
t("repay-without-the-witness-drags-its-one-correct-year-up", RPAY.shares, ["2018"]);
tw("repay-every-year-a-thousandfold-high-comes-down", RPAY.shares, [2020, 2021, 2022, 2023, 2024, 2025],
  { ni: RPAY.ni, eps: RPAY.eps, exact: { 2018: 7166771, 2020: 52180911, 2021: 83318189, 2022: 110671731, 2023: 90048638, 2024: 89915137, 2025: 85558300 } });
// The same in the other direction is not a licence to pick: two years that say "down" beside
// one that says "up" settle nothing.
tw("witnesses-that-disagree-on-the-direction-refuse", { 2023: 90048638000, 2024: 89915137000, 2025: 85558300000 }, [],
  { ni: { 2023: -110490000, 2024: -10156000, 2025: -256724000000000 }, eps: { 2023: -1.23, 2024: -0.11, 2025: -3 } });
// And the ordinary record, whose witnesses agree: nothing to do (Bicycle from its IPO on).
tw("ordinary-record-with-agreeing-witnesses-untouched", { 2019: 11045370, 2020: 19145938, 2021: 25061734, 2022: 29660659, 2023: 35592362 }, [],
  { ni: { 2019: -30608000, 2020: -51010000, 2021: -66819000, 2022: -112717000, 2023: -180664000 }, eps: { 2019: -2.77, 2020: -2.66, 2021: -2.67, 2022: -3.8, 2023: -5.08 } });

// The witness's own floor: a printed EPS under five cents, and a profit against a per-share loss.
eq("witness-refuses-an-eps-under-five-cents", JSON.stringify(perShareWitness({ 2020: 3390000, 2021: 43300000 }, { 2020: 0.04, 2021: 0.25 })), JSON.stringify({ 2021: 173200000 }));
eq("witness-refuses-opposite-signs", JSON.stringify(perShareWitness({ 2019: 3390000, 2024: 28000000 }, { 2019: -0.07, 2024: -0.11 })), "{}");
eq("witness-needs-both-figures", JSON.stringify(perShareWitness({ 2020: 5 }, { 2021: 1, 2022: null })), "{}");

// ---- the current count is the record's own figure ----
// Loar again: the row is settled at 95,893,000 and the current count is the same as-filed fact.
eq("current-takes-the-settled-row-when-it-is-the-same-fact", settledShareCount(95893, { 2023: 204, 2024: 91684, 2025: 95893 }, { 2023: 204000, 2024: 91684000, 2025: 95893000 }), 95893000);
// Both directions: Red River's style of year, tagged ×1000 high and settled down.
eq("current-follows-a-row-settled-downward", settledShareCount(6756102000, { 2018: 6756102000 }, { 2018: 6756102 }), 6756102);
// A fresher period-end count that is not the row's fact (KKR's pattern) is left alone...
eq("current-from-another-fact-is-left-alone", settledShareCount(93622471, { 2024: 91684, 2025: 95893 }, { 2024: 91684000, 2025: 95893000 }), 93622471);
// ...and so is a current count equal to an OLDER year's fact (only the latest share year speaks).
eq("current-equal-to-an-older-year-is-left-alone", settledShareCount(91684, { 2024: 91684, 2025: 95893 }, { 2024: 91684000, 2025: 95893 }), 91684);
eq("current-with-an-unchanged-row-is-left-alone", settledShareCount(61104000, { 2023: 63954000, 2024: 61104000 }, { 2023: 63954000, 2024: 61104000 }), 61104000);
eq("current-null-stays-null", settledShareCount(null, { 2024: 5 }, { 2024: 5000 }), null);

// ---- a fresh count beside the annual one ----
// Lesaka: the quarter tagged 80,878 beside an annual 79,677,000; the record's median is 55,981,000,
// so the older rule (climb while the result stays under the median) never reached it.
eq("lesaka-trailing-count-a-thousandfold-under-a-grown-annual", scaleBesideAnnual(80878, 79677000, 55981000), 80878000);
// Hub Group's trailing average beside its annual count once the witness has settled it.
eq("hub-group-trailing-count-beside-its-settled-annual", scaleBesideAnnual(60321, 61104000, 37063000), 60321000);
eq("fresh-count-in-millions-climbs-twice", scaleBesideAnnual(752, 750000000, 770000000), 752000000);
// A real 1-for-50 reverse split after the year end: ×1000 lands 20× over, so it stays as filed.
eq("fresh-count-after-a-reverse-split-is-left-alone", scaleBesideAnnual(1220000, 61104000, 37063000), 1220000);
eq("fresh-count-on-scale-is-left-alone", scaleBesideAnnual(92659000, 80308000, 40000000), 92659000);
// Up only: Taboola's trailing average is tagged ×1000 HIGH (290,216,810,000 beside an annual
// 295,670,620 that was filed as it stands), and that stays as filed (see the module).
eq("taboola-trailing-count-a-thousandfold-over-is-left-alone", scaleBesideAnnual(290216810000, 295670620, 254284781, 295670620), 290216810000);
// Down only in step with an annual fact that was itself settled down, and only when that lands
// beside it: a fresh count already on scale stays, and so does one the same step does not fit.
eq("fresh-count-on-scale-beside-a-settled-down-annual-is-left-alone", scaleBesideAnnual(83105427, 85558300, 85558300, 85558300000), 83105427);
eq("fresh-count-the-step-does-not-fit-is-left-alone", scaleBesideAnnual(3000000000, 85558300, 85558300, 85558300000), 3000000000);
// The annual count must itself sit on the record's scale: a last year tagged ×1000 high (the
// shape of bradesco-last-year-high above) must not pull a correct quarter up after it. And
// without a majority there is no scale to sit on.
eq("fresh-count-beside-an-off-scale-annual-is-left-alone", scaleBesideAnnual(5300000000, 1.06e13, 4500000000), 5300000000);
eq("fresh-count-without-a-majority-is-left-alone", scaleBesideAnnual(80878, 79677000, null), 80878);
eq("fresh-count-null-stays-null", scaleBesideAnnual(null, 79677000, 55981000), null);

// ---- the rules composed as the fetcher composes them ----
// Tempus AI: the rows settle by pass 4, the current count (the FY2025 fact, 174,264 as filed)
// follows its row, and the trailing average (180,049 as filed) is read beside that.
{
  const rows = normalizeShareScale(TEM.shares, {}, perShareWitness(TEM.ni, TEM.eps));
  const current = settledShareCount(174264, TEM.shares, rows);
  eq("tempus-current-count-follows-its-settled-row", current, 174264000);
  eq("tempus-trailing-count-beside-the-settled-annual", scaleBesideAnnual(180049, current, majorityShareRef(rows)), 180049000);
}
// Repay: the rows come down by pass 4, the current count (85,558,300,000 as filed) follows its
// row, and the trailing average, filed the same multiple too high, comes down in step with it.
{
  const rows = normalizeShareScale(RPAY.shares, {}, perShareWitness(RPAY.ni, RPAY.eps));
  const current = settledShareCount(85558300000, RPAY.shares, rows);
  eq("repay-current-count-follows-its-settled-row", current, 85558300);
  eq("repay-trailing-count-comes-down-in-step-with-its-annual-fact", scaleBesideAnnual(83105427000, current, majorityShareRef(rows), 85558300000), 83105427);
}
// Hub Group: rows by passes 1 and 3, the current count is the FY2024 fact, the trailing average
// and the basic average a price is multiplied by are read beside it.
{
  const rows = normalizeShareScale(HUBG.shares, HUBG.cover, perShareWitness(HUBG.ni, HUBG.eps));
  const current = settledShareCount(61104, HUBG.shares, rows);
  eq("hub-group-current-count-follows-its-settled-row", current, 61104000);
  eq("hub-group-median-after-the-rows-settle", majorityShareRef(rows), 37063000);
  eq("hub-group-for-value-count-beside-the-settled-annual", scaleBesideAnnual(60066, current, majorityShareRef(rows)), 60066000);
}

if (failed) { console.error(`\n❌ shareScaleTest: ${failed} failure(s).`); process.exit(1); }
console.log(`\n✅ shareScaleTest passed.`);
