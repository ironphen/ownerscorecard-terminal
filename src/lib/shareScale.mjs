// Share-count scale normalization, shared by the US and ADR fetchers (docs/correctness-campaign.md
// N8). No top-level I/O — this file exists so a fetcher can import the rule without executing
// another fetcher's startup.
//
// The problem: filers tag share counts in units, thousands, or millions, and switch mid-record —
// McDonald's reports 752 for a year its neighbors call 750 million, Amerant tags three years in
// thousands against whole-share neighbors — and the per-share record across such a seam is off a
// thousandfold.
//
// The rule carries the scars of two failed designs, both caught by gates before shipping:
//   - Anchoring to Math.max unconditionally (the original US rule) scales correct records UP
//     toward a single mistagged-HIGH year: Fresenius tags one year 3.06e11 against a true
//     ~3.06e8, and the max-anchored ADR port would have corrupted 69 records while flattening
//     the very step signal auditContinuity keys on.
//   - Quantizing years into absolute scale classes (round(log10/3)) puts a class boundary at
//     ~31.6M — the middle of the natural share-count range — splitting legitimate neighbors
//     (29.7M | 35.6M) into different classes and refusing 47 records the max rule handled.
//
// So, two passes, each with its trust requirement stated:
//   PASS 1 — up-scale toward the maximum, ONLY for a clean REGIME SWITCH: walking the record in
//   year order, membership in the max's scale band changes EXACTLY ONCE, and the max-side regime
//   holds at least two years. That is the shape of a filer changing its reporting unit mid-record
//   (McDonald's: five years at ~7.5e8, then five at ~7.5e2 — one boundary) and never the shape of
//   scattered mistags (Freedom Holding's highs interleave: high-low-high-low). A lone year a
//   thousandfold above the rest (Fresenius, Bradesco) fails the two-year requirement and is
//   presumed to be the mistag itself — it must never anchor anything.
//   PASS 2 — bounded interior runs, band-based: with a strict majority of years inside a ±31.6×
//   band around the median, an off-band run BOUNDED on both sides by in-band years is a wide V —
//   a mistag, corrected ×1000 toward the median (both directions: Amerant's low years up,
//   Freedom Holding's 33-billion-share years down). A run touching the record's edge stays
//   as-filed: a pre-SPAC shell's genuine 109k count (BRCC) and a first-year mistag (FMS) are
//   indistinguishable by arithmetic, so both stay untouched and flagged, for the filing re-read.
//   PASS 0 — where the filer's own cover page speaks, it rules. Every 10-K cover carries
//   dei:EntityCommonStockSharesOutstanding in raw units; a year whose weighted-average count sits
//   a clean thousandfold off its own year's cover count is a scale mistag by the filing's own
//   testimony, and corrects toward it — per year, both directions, no majorities, no regimes.
//   ConocoPhillips is the proof case: TEN consecutive years tagged in thousands (the majority of
//   its record — majority voting inverts the truth), one year tagged ×1000 HIGH, both eras beside
//   correct units years; the cover counts arbitrate every one. Years without a cover count fall
//   through to passes 1–2 (foreign 20-F filers often carry no dei cover).
//   PASS 3 — the filer's own per-share arithmetic, for the edge runs passes 1–2 must leave alone.
//   Net income divided by the earnings per share the filer printed beside it is the share count
//   the filer itself divided by: a second witness from the same statement, which needs no
//   neighbor and no majority to be believed. It is heard only for a year the first passes left
//   outside the record's own scale, only when it says "a clean thousandfold" (the rescaled count
//   within a quarter of the witness), and only to move that year TOWARD the record's scale.
//   Hub Group is the proof case, and it has no cover count to speak for it: it tags its counts in
//   thousands from 2019 on, and its two-for-one split of 2024 doubled the restated counts, so
//   67,784 × 1000 overshoots the old maximum of 33.9M; pass 1 scaled 2019–2020 and stopped, and
//   2021–2024 sat a thousandfold low beside a net income of $171M and a printed EPS of $2.53.
//   Red River's first year (×1000 high) and Twist's first two (one high, one low) are the same
//   mistag at the record's other edge. A genuine small count agrees with its own witness and is
//   never touched (Bicycle's 333,125 shares against a printed loss of $48.81 a share), and a
//   witness that disagrees oddly settles nothing (Phreesia 2.1×, Hayward 14×, Peabody 17×).
//   What it does NOT do is undo a climb pass 1 already made: Loar's pre-IPO year is 204 units as
//   filed (EPS −$22,620.18) and pass 1 has climbed it to 204,000; the witness would move it back,
//   AWAY from the record's scale, and that door stays shut (Ranpak 2017–18 and GeneDx 2019 are
//   the same) until a year's witness can be heard before pass 1 instead of after it.
//   PASS 4 — a record mistagged in EVERY year. The passes above arbitrate between a record's
//   years; a filer that never tagged one year in units gives them nothing to arbitrate, and
//   without a cover count nothing else speaks. Tempus AI is the proof case: 63,032 / 63,306 /
//   119,849 / 174,264 "shares" for 2022–2025 beside net losses of $214M to $706M and printed
//   losses of $1.41 to $6.23 a share, and no cover count in the data (two share classes). Repay
//   is its mirror image: 85,558,300,000 "shares" beside a net loss of $257M and a printed loss of
//   $3.00 a share, every year from 2020 on, and its one correctly tagged year (2018: 7,166,771)
//   dragged up a thousandfold by pass 1 to join them. The witness is the only testimony there
//   is, so the bar is unanimity: the record sits on one scale, at least two years and at least
//   half of them carry a witness, EVERY witnessed year lands within a quarter of its witness
//   after the same number of thousandfold steps in the same direction, and no cover count agrees
//   with any year as it stands. Then every year takes those steps. A whole-pool census of the
//   as-filed facts (2,859 records, 2026-12-18) finds exactly three such records: Tempus AI and
//   Solaris (up), Repay (down). What unanimity cannot rule out is a filer whose NET INCOME is
//   mistagged a thousandfold in every year beside correct share counts; none exists in that
//   census, and the fetcher logs every record this pass moves.
const BAND = Math.sqrt(1000); // ~31.6×: half a scale step — one band holds one honest scale
// The witness's agreement. Most corrected years land within 1% of it (Hub Group, Red River and
// Twist within 0.1%); a filer with preferred stock sits further off, because the witness divides
// net income, not the income left for common holders, by the printed EPS (Tempus AI's 2023: 24%).
// Across the pool's as-filed facts (2,661 filers, 33,804 company-years that carry a witness,
// 2026-12-18) 96% of share counts sit within this band of their witness. 76 sit a thousandfold
// off it: the 40 that passes 3 and 4 correct; 30 genuine small counts that passes 0 and 1 had
// already scaled up (see pass 3's last paragraph), which stay as they were; and 6 where the
// witness itself is the slip, a printed EPS tagged a thousandfold high (BioCryst 2019, uniQure
// 2017–18), which is why one witness alone never moves a year that sits on its record's scale.
const WITNESS_BAND = 1.25;
// A printed EPS under five cents moves the quotient by a tenth or more through rounding alone.
const WITNESS_MIN_EPS = 0.05;

const medianOf = (vals) => {
  const s = [...vals].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export function normalizeShareScale(byYear, coverByYear = {}, witnessByYear = {}) {
  const years = Object.keys(byYear).filter((y) => byYear[y] != null && byYear[y] > 0);
  if (years.length < 2) return byYear;
  const out = { ...byYear };

  // PASS 0 — the filer's own cover count (see above). Two trust rules, both learned from real
  // corruption the adjudication caught:
  //   - The cover must agree with its SIBLING covers: a cover sitting ≥100× off the median of the
  //     record's other covers is itself presumed mistagged and arbitrates nothing (Mizuho tags one
  //     year's cover ×1000 low — the arbiter needed arbitrating).
  //   - Agreement means ~1×, not "within 5×": a genuine thousands mistag corrects to 1.0–1.3× of
  //     its own cover (diluted vs outstanding), while every observed FALSE correction landed at
  //     4.2–4.9× — reverse-split restatements measured against pre-split covers (Chesapeake's
  //     1-for-200, Wearable Devices' 240:1) and a wrong-concept series (Regency's LP units). The
  //     band is 2×; anything outside stays as-filed for the audits and the filing re-read.
  const coverVals = Object.values(coverByYear).filter((v) => v != null && v > 0);
  const coverMed = coverVals.length ? medianOf(coverVals) : null;
  for (const y of years) {
    const d = coverByYear[y];
    if (d == null || d <= 0) continue;
    if (coverMed != null && coverVals.length >= 3 && (d >= coverMed * 100 || d <= coverMed / 100)) continue;
    const distD = (x) => Math.abs(Math.log10(x / d));
    let s = out[y];
    while (distD(s * 1000) < distD(s)) s *= 1000;
    while (distD(s / 1000) < distD(s)) s /= 1000;
    if (s !== out[y] && s >= d / 2 && s <= d * 2) out[y] = s;
  }

  const vals = years.map((y) => out[y]);
  const med = medianOf(vals);
  const maxV = Math.max(...vals);

  // PASS 1 — the regime-switch up-scale (the McDonald's rule).
  const orderedYears = years.map(Number).sort((a, b) => a - b);
  const inMaxBand = (v) => v >= maxV / BAND;
  let transitions = 0;
  for (let i = 1; i < orderedYears.length; i++) {
    if (inMaxBand(out[orderedYears[i]]) !== inMaxBand(out[orderedYears[i - 1]])) transitions++;
  }
  const maxSide = vals.filter(inMaxBand).length;
  if (transitions === 1 && maxSide >= 2 && maxV <= med * 1000 * BAND) {
    for (const y of years) {
      let v = out[y];
      while (v * 1000 <= maxV) v *= 1000;
      out[y] = v;
    }
  }

  // PASS 2 — bounded interior runs against the median band (the Amerant/Freedom rule).
  const vals2 = years.map((y) => out[y]);
  const med2 = medianOf(vals2);
  const inBand = (v) => v >= med2 / BAND && v <= med2 * BAND;
  if (vals2.filter(inBand).length * 2 > years.length) {
    const ordered = years.map(Number).sort((a, b) => a - b);
    const dist = (x) => Math.abs(Math.log10(x / med2));
    let i = 0;
    while (i < ordered.length) {
      if (inBand(out[ordered[i]])) { i++; continue; }
      let j = i;
      while (j < ordered.length && !inBand(out[ordered[j]])) j++;
      // run = ordered[i .. j-1]; correct only if bounded by in-band years on BOTH sides.
      if (i > 0 && j < ordered.length) {
        for (let k = i; k < j; k++) {
          let s = out[ordered[k]];
          while (dist(s * 1000) < dist(s)) s *= 1000;
          while (dist(s / 1000) < dist(s)) s /= 1000;
          if (s !== out[ordered[k]] && s >= med2 / 5 && s <= med2 * 5) out[ordered[k]] = s;
        }
      }
      i = j;
    }
  }

  // PASS 3 — the per-share witness, for what the first passes left outside the record's scale.
  // The same trust requirement as pass 2 (a strict majority of years agree on the scale), and three
  // of its own: the year is off that scale, the witness says a clean thousandfold, and the
  // correction brings the year closer to the record's scale than it was.
  const vals3 = years.map((y) => out[y]);
  const med3 = medianOf(vals3);
  const inBand3 = (v) => v >= med3 / BAND && v <= med3 * BAND;
  if (vals3.filter(inBand3).length * 2 > years.length) {
    const offScale = (x) => Math.abs(Math.log10(x / med3));
    for (const y of years) {
      const w = witnessByYear[y];
      if (!Number.isFinite(w) || w <= 0 || inBand3(out[y])) continue;
      const distW = (x) => Math.abs(Math.log10(x / w));
      let s = out[y];
      while (distW(s * 1000) < distW(s)) s *= 1000;
      while (distW(s / 1000) < distW(s)) s /= 1000;
      if (s !== out[y] && s >= w / WITNESS_BAND && s <= w * WITNESS_BAND && offScale(s) < offScale(out[y])) out[y] = s;
    }
  }

  // PASS 4 — the record mistagged in every year (see above). Unanimity, or nothing.
  const vals4 = years.map((y) => out[y]);
  const med4 = medianOf(vals4);
  if (vals4.every((v) => v >= med4 / BAND && v <= med4 * BAND)) {
    const witnessed = years.filter((y) => Number.isFinite(witnessByYear[y]) && witnessByYear[y] > 0);
    const coverAgrees = years.some((y) => coverByYear[y] > 0 && out[y] >= coverByYear[y] / 2 && out[y] <= coverByYear[y] * 2);
    if (witnessed.length >= 2 && witnessed.length * 2 >= years.length && !coverAgrees) {
      // How many thousandfold steps (up positive, down negative) bring this year within a quarter
      // of its witness: 0 when it agrees as it stands, null when no number of steps does.
      const steps = (y) => {
        const w = witnessByYear[y];
        const distW = (x) => Math.abs(Math.log10(x / w));
        let s = out[y], k = 0;
        while (distW(s * 1000) < distW(s)) { s *= 1000; k++; }
        while (distW(s / 1000) < distW(s)) { s /= 1000; k--; }
        return s >= w / WITNESS_BAND && s <= w * WITNESS_BAND ? k : null;
      };
      const k = steps(witnessed[0]);
      if (k && witnessed.every((y) => steps(y) === k)) {
        for (const y of years) out[y] = k > 0 ? out[y] * 1000 ** k : out[y] / 1000 ** -k;
      }
    }
  }
  return out;
}

// The witness passes 3 and 4 hear: net income ÷ the EPS the filer printed for the same year. No
// witness where the quotient cannot be trusted to a quarter: a printed EPS under five cents, or
// the two carrying opposite signs (preferred dividends that turn a profit into a loss per share).
export function perShareWitness(netIncomeByYear = {}, epsByYear = {}) {
  const out = {};
  for (const y of Object.keys(epsByYear)) {
    const ni = netIncomeByYear[y];
    const eps = epsByYear[y];
    if (!Number.isFinite(ni) || !Number.isFinite(eps) || Math.abs(eps) < WITNESS_MIN_EPS) continue;
    const w = ni / eps;
    if (Number.isFinite(w) && w > 0) out[y] = w;
  }
  return out;
}

// The current count and the record's row for the same year are ONE fact read twice. Where the
// passes above rescaled that fact in the record, the current count takes the settled figure.
// Loar tags FY2025 as 95,893 (thousands); its cover count settles the row at 95,893,000, and the
// fetcher's single-value fix could not follow, because that fix only climbs while the result
// stays under the record's median, and a share count that has grown sits above it. Fifteen
// records printed this year's count a thousandfold under their own row that way (2026-12-18).
// Only the record's latest share year, and only when the value is that year's as-filed fact.
export function settledShareCount(v, rawByYear = {}, settledByYear = {}) {
  if (!(v > 0)) return v;
  const ys = Object.keys(rawByYear).filter((y) => rawByYear[y] != null && rawByYear[y] > 0);
  if (!ys.length) return v;
  const last = ys.reduce((a, b) => (Number(b) > Number(a) ? b : a));
  const settled = settledByYear[last];
  return rawByYear[last] === v && settled > 0 && settled !== v ? settled : v;
}

// A fresh single count (the trailing period's weighted average, the average or instant a price
// is multiplied by) read beside the record's latest annual count. The fetcher's older rule climbs
// in thousands only while the result stays under the record's median, so a filer whose count has
// grown is never corrected: Lesaka's latest quarter is tagged 80,878 beside an annual 79,677,000
// and a median of 56.0M, and stayed 80,878. Here the count climbs while it stays within 2× of the
// annual count and is accepted only if it lands within 2× of it: "agreement means ~1×", the cover
// pass's own band, so a real 1-for-50 reverse split is left as filed. Up only, with one
// exception: a fresh count a thousandfold ABOVE the annual one may as well be the annual record
// tagged low throughout as the quarter tagged high, and nothing here can tell which (Taboola's
// quarters, tagged ×1000 high, stay as filed). The exception is the filer whose annual fact was
// ITSELF filed too high and settled down by the passes above (annualAsFiled above annual): a
// fresh count that sits the same multiple above the settled figure carries the same slip and
// comes down in step with it (Repay's trailing average, 83,105,427,000 beside an annual count
// filed as 85,558,300,000 and settled at 85,558,300). And only beside an annual count that
// itself sits on the record's scale, with a majority behind that scale: a last year tagged
// ×1000 high must not pull a correct quarter up after it.
export function scaleBesideAnnual(v, annual, ref, annualAsFiled = annual) {
  if (!(v > 0) || !(annual > 0) || !(ref > 0)) return v;
  if (annual < ref / BAND || annual > ref * BAND) return v;
  if (annualAsFiled > annual) {
    const s = v / (annualAsFiled / annual);
    return s >= annual / 2 && s <= annual * 2 ? s : v;
  }
  let s = v;
  while (s * 1000 <= annual * 2) s *= 1000;
  return s !== v && s >= annual / 2 ? s : v;
}

// The record's trustworthy scale reference for a SINGLE fresh observation (the latest-annual or
// TTM count): the median when a majority of years sit within one band of it, else null. Never the
// maximum — a single mistagged-HIGH year must not become the scale the current count is corrected
// toward.
export function majorityShareRef(byYear) {
  const vals = Object.values(byYear).filter((v) => v != null && v > 0);
  if (vals.length < 3) return null;
  const med = medianOf(vals);
  const inBand = vals.filter((v) => v >= med / BAND && v <= med * BAND).length;
  return inBand * 2 > vals.length ? med : null;
}
