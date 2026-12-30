// dcfModel.mjs — the full model's engine: a driver-based, three-stage owner-earnings DCF whose every
// forward input is the reader's. Pure arithmetic, no DOM, no company shape, no defaults of its own:
// the company page and the compare view feed it the reader's inputs and print what it returns.
// It extends reverseDcf.mjs (which stays the reverse read) rather than replacing it.
//
// The design is in the spec "In-depth DCF valuation model" (Dec 18 2026). In short:
//   1. Explicit stage: year-by-year revenue growth and operating margin, NOPAT after tax.
//   2. Fade stage: growth, margin and the return on new capital move in straight lines from the
//      last explicit year to their terminal values.
//   3. Terminal: the value-driver formula, TV = NOPAT(n+1) × (1 − g / RONIC) / (r − g), so terminal
//      growth carries its own reinvestment. When RONIC equals r, growth adds nothing.
// Growth is never free: each year's reinvestment is the new revenue divided by sales-to-capital, or
// NOPAT × next year's growth ÷ the return on new capital. Owner earnings = NOPAT − reinvestment.
// One discount rate, the reader's required return, on unlevered owner earnings; the equity bridge
// then takes off debt, lease liabilities, preferred and minority interests and adds cash and
// investments. Mid-year convention by default (flows and the terminal both discounted half a year
// earlier, which keeps the two consistent).
//
// Stock comp is a cost inside the margin (owner ruling, 2026-12-18). A buyback is a use of owner
// earnings the model already counts, so a shrinking share count is never credited a second time;
// `dilution` (>= 0) exists for a reader who adds stock comp back and wants the new shares charged
// instead.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const lerp = (a, b, f) => a + (b - a) * f;

// A per-year path from a scalar, an array (last value carried forward), or a ramp
// { from, to, years } that moves in a straight line and then holds.
export function pathOf(spec, n) {
  const out = new Array(n);
  if (isNum(spec)) out.fill(spec);
  else if (Array.isArray(spec) && spec.length) for (let i = 0; i < n; i++) out[i] = spec[Math.min(i, spec.length - 1)];
  else if (spec && isNum(spec.from) && isNum(spec.to)) {
    const yrs = Math.max(1, Math.round(spec.years ?? n));
    for (let i = 0; i < n; i++) out[i] = i + 1 >= yrs ? spec.to : lerp(spec.from, spec.to, (i + 1) / yrs);
  } else return null;
  return out.every(isNum) ? out : null;
}

// Validate and normalize the reader's inputs. Returns { ok, errors, m } where m is the model with
// every path spelled out year by year. An input the model cannot run without is an error, never a
// silent default: the page withholds the value and names what is missing.
export function normalizeInputs(inp = {}) {
  const errors = [];
  const N = Math.round(inp.explicitYears ?? 10), F = Math.round(inp.fadeYears ?? 0);
  if (!(N >= 1 && N <= 20)) errors.push("explicitYears must be 1 to 20");
  if (!(F >= 0 && F <= 20)) errors.push("fadeYears must be 0 to 20");
  if (!(isNum(inp.revenue0) && inp.revenue0 > 0)) errors.push("revenue0 must be a positive number");
  const r = inp.requiredReturn;
  if (!isNum(r)) errors.push("requiredReturn is required");
  const tax = inp.taxRate;
  if (!(isNum(tax) && tax >= 0 && tax < 1)) errors.push("taxRate must be 0 to <1");
  const gT = inp.terminal?.growth;
  if (!isNum(gT)) errors.push("terminal.growth is required");
  else if (isNum(r) && gT >= r) errors.push("terminal.growth must be below requiredReturn");
  if (isNum(gT) && isNum(inp.terminal?.growthCap) && gT > inp.terminal.growthCap) errors.push("terminal.growth is above its cap (the long bond)");
  const nE = Math.max(1, N);
  const growth = pathOf(inp.growth, nE), margin = pathOf(inp.margin, nE);
  if (!growth) errors.push("growth must be a number, an array or a ramp");
  if (!margin) errors.push("margin must be a number, an array or a ramp");
  const re = inp.reinvestment || {};
  if (!(re.mode === "salesToCapital" || re.mode === "roiic")) errors.push("reinvestment.mode must be salesToCapital or roiic");
  const reinvPath = pathOf(re.value, nE);
  if (!reinvPath || reinvPath.some((v) => !(v > 0))) errors.push("reinvestment.value must be positive");
  const ronic = inp.terminal?.ronic ?? null; // null = no reinvestment needed for terminal growth
  if (ronic != null && !(isNum(ronic) && ronic > 0)) errors.push("terminal.ronic must be positive or null");
  const tMargin = inp.terminal?.margin ?? null;
  if (tMargin != null && !isNum(tMargin)) errors.push("terminal.margin must be a number");
  const dilution = inp.dilution ?? 0;
  if (!(isNum(dilution) && dilution >= 0 && dilution < 0.5)) errors.push("dilution must be 0 to 0.5 (a shrinking count is not credited)");
  const b = inp.bridge || {};
  for (const k of ["debt", "leases", "preferred", "minority", "cash", "investments", "other"]) {
    if (b[k] != null && !isNum(b[k])) errors.push(`bridge.${k} must be a number`);
  }
  if (b.debt == null) errors.push("bridge.debt is required (unknown debt is not zero)");
  // A young or loss-making business may not get there: the reader's chance that it fails, and what a
  // share is worth if it does (0 by default: equity behind the creditors).
  const fc = inp.failure?.chance ?? 0, fv = inp.failure?.valuePerShare ?? 0;
  if (!(isNum(fc) && fc >= 0 && fc < 1)) errors.push("failure.chance must be 0 to <1");
  if (!(isNum(fv) && fv >= 0)) errors.push("failure.valuePerShare must be 0 or more");
  if (!(isNum(inp.shares) && inp.shares > 0)) errors.push("shares must be a positive number");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true, errors,
    m: {
      N, F, revenue0: inp.revenue0, r, tax, gT, growth, margin, reMode: re.mode, reinv: reinvPath,
      ronic, tMargin, dilution, bridge: b, shares: inp.shares, midYear: inp.midYear !== false,
      assetValue: isNum(inp.assetValue) ? inp.assetValue : null,
      failChance: inp.failure?.chance ?? 0, failValue: inp.failure?.valuePerShare ?? 0,
      margin0: isNum(inp.margin0) ? inp.margin0 : margin[0],
    },
  };
}

// The year-by-year schedule, without discounting: explicit years then fade years.
function schedule(m) {
  const T = m.N + m.F, rows = [];
  const gN = m.growth[m.N - 1], mN = m.margin[m.N - 1], reN = m.reinv[m.N - 1];
  const mT = m.tMargin ?? mN;
  // In ROIIC mode the reinvestment input IS the return on new capital; it fades to the terminal RONIC.
  // In sales-to-capital mode it holds through the fade (the terminal carries RONIC separately).
  const reT = m.reMode === "roiic" && m.ronic != null ? m.ronic : reN;
  for (let t = 1; t <= T; t++) {
    let g, mg, re;
    if (t <= m.N) { g = m.growth[t - 1]; mg = m.margin[t - 1]; re = m.reinv[t - 1]; }
    else { const f = (t - m.N) / (m.F + 1); g = lerp(gN, m.gT, f); mg = lerp(mN, mT, f); re = lerp(reN, reT, f); }
    rows.push({ t, growth: g, margin: mg, reinvInput: re });
  }
  let rev = m.revenue0;
  for (const row of rows) { rev *= 1 + row.growth; row.revenue = rev; row.nopat = rev * row.margin * (1 - m.tax); }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], next = rows[i + 1];
    const gNext = next ? next.growth : m.gT;
    if (m.reMode === "salesToCapital") row.reinvestment = (row.revenue * gNext) / row.reinvInput;
    else row.reinvestment = (row.nopat * gNext) / row.reinvInput;
    row.ownerEarnings = row.nopat - row.reinvestment;
  }
  return rows;
}

// Value one case at one discount rate. Returns null when the inputs do not run.
function valueAt(m, r) {
  if (!(r > m.gT)) return null;
  const rows = schedule(m);
  const T = rows.length, last = rows[T - 1];
  const shift = m.midYear ? 0.5 : 0;
  let pvFlows = 0;
  for (const row of rows) {
    row.discount = Math.pow(1 + r, -(row.t - shift));
    row.dilutionFactor = Math.pow(1 + m.dilution, -row.t);
    row.pv = row.ownerEarnings * row.discount * row.dilutionFactor;
    pvFlows += row.pv;
  }
  const mT = m.tMargin ?? last.margin;
  const nopatNext = last.revenue * (1 + m.gT) * mT * (1 - m.tax);
  const reinvRate = m.ronic == null ? 0 : m.gT / m.ronic;
  const tv = (nopatNext * (1 - reinvRate)) / (r - m.gT);
  const pvTerminal = tv * Math.pow(1 + r, -(T - shift)) * Math.pow(1 + m.dilution, -T);
  const ev = pvFlows + pvTerminal;
  const b = m.bridge, n = (k) => b[k] ?? 0;
  const claims = n("debt") + n("leases") + n("preferred") + n("minority");
  const extras = n("cash") + n("investments") + n("other");
  const equity = ev - claims + extras;
  // Earning power: today's normalized NOPAT held flat forever, no growth, no reinvestment.
  const epvEv = (m.revenue0 * m.margin0 * (1 - m.tax)) / r;
  const epvEquity = epvEv - claims + extras;
  return {
    rows, pvFlows, tv, pvTerminal, ev, equity, claims, extras,
    perShare: (1 - m.failChance) * (equity / m.shares) + m.failChance * m.failValue,
    goingConcernPerShare: equity / m.shares,
    terminalShare: ev > 0 ? pvTerminal / ev : null,
    terminalReinvestmentRate: reinvRate,
    layers: {
      asset: m.assetValue != null ? m.assetValue / m.shares : null,
      earningPower: epvEquity / m.shares,
      growth: (equity - epvEquity) / m.shares,
    },
  };
}

// The full model for one case. { ok:false, errors } when the inputs do not run.
export function runCase(inp) {
  const n = normalizeInputs(inp);
  if (!n.ok) return { ok: false, errors: n.errors };
  const v = valueAt(n.m, n.m.r);
  return v ? { ok: true, ...v } : { ok: false, errors: ["requiredReturn must be above terminal.growth"] };
}

// Bisection on a function that is monotone over [lo, hi]. Returns { x } or a pinned { x, floor|cap }.
function bisect(f, lo, hi, iters = 80) {
  let flo = f(lo), fhi = f(hi);
  if (flo == null || fhi == null) return null;
  if (Math.sign(flo) === Math.sign(fhi)) return Math.abs(flo) < Math.abs(fhi) ? { x: lo, floor: true } : { x: hi, cap: true };
  for (let i = 0; i < iters; i++) {
    const mid = (lo + hi) / 2, fm = f(mid);
    if (fm == null) return null;
    if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
  }
  return { x: (lo + hi) / 2 };
}

// Expected return at the reader's price: the discount rate at which this case is worth the price
// (an IRR). Set beside the bond yield, it is the modern form of Graham's earnings yield test.
export function expectedReturn(inp, price) {
  const n = normalizeInputs(inp);
  if (!n.ok || !(price > 0)) return null;
  const m = n.m;
  const f = (r) => { const v = valueAt(m, r); return v ? v.perShare - price : null; };
  const lo = m.gT + 1e-4, flo = f(lo);
  if (flo == null) return null;
  // Worth less than the price even at the lowest rate the model allows: no return solves it.
  if (flo < 0) return { r: null, none: true };
  const res = bisect(f, lo, 1.0);
  return res ? { r: res.x, floor: !!res.floor, cap: !!res.cap } : null;
}

// What the price implies for ONE driver, holding the reader's others. `driver` is one of
// growth | margin | reinvestment | explicitYears. A flat value replaces the driver's whole
// explicit path (explicitYears is solved over whole years). Returns { value } or pinned
// { value, floor|cap } when the price lies outside the search band, or null.
const BANDS = { growth: [-0.3, 0.6], margin: [-0.2, 0.8], reinvestment: [0.05, 20], explicitYears: [1, 20] };
export function impliedDriver(inp, price, driver) {
  if (!(price > 0) || !BANDS[driver]) return null;
  const set = (x) => {
    if (driver === "growth") return { ...inp, growth: x };
    if (driver === "margin") return { ...inp, margin: x };
    if (driver === "reinvestment") return { ...inp, reinvestment: { ...inp.reinvestment, value: x } };
    return { ...inp, explicitYears: Math.round(x) };
  };
  const f = (x) => { const c = runCase(set(x)); return c.ok ? c.perShare - price : null; };
  const [lo, hi] = BANDS[driver];
  if (driver === "explicitYears") {
    // Whole years only: the first year count whose value reaches the price.
    let prev = null;
    for (let y = lo; y <= hi; y++) {
      const v = f(y);
      if (v == null) return null;
      if (prev != null && Math.sign(v) !== Math.sign(prev)) return { value: y };
      prev = v;
    }
    return f(lo) > 0 ? { value: lo, floor: true } : { value: hi, cap: true };
  }
  const res = bisect(f, lo, hi);
  return res ? { value: res.x, floor: !!res.floor, cap: !!res.cap } : null;
}

// Three cases and the reader's price placed on them.
export function runCases(cases, price) {
  const out = {};
  for (const k of ["bear", "base", "bull"]) if (cases?.[k]) out[k] = runCase(cases[k]);
  const ok = Object.values(out).filter((c) => c.ok);
  const range = ok.length ? { low: Math.min(...ok.map((c) => c.perShare)), high: Math.max(...ok.map((c) => c.perShare)) } : null;
  let place = null;
  if (range && price > 0) {
    place = {
      spreadToLow: range.low / price - 1, // + means the lowest case is above the price
      priceGrowthShare: out.base?.ok ? (price - out.base.layers.earningPower) / price : null,
      expectedReturn: cases.base ? expectedReturn(cases.base, price) : null,
    };
  }
  return { cases: out, range, place };
}

// Consistency checks: facts about the reader's assumptions set against the record, never a verdict
// on the stock. `anchors` carries what the record supports (any may be null; a check with no anchor
// is skipped): { maxMargin, peerTopMargin, bestIncrementalReturn, treasury }.
export function checks(inp, res, anchors = {}) {
  const out = [];
  const n = normalizeInputs(inp);
  if (!n.ok || !res?.ok) return out;
  const m = n.m;
  const maxM = Math.max(...m.margin, m.tMargin ?? -Infinity);
  if (isNum(anchors.maxMargin) && maxM > anchors.maxMargin + 1e-9) out.push({ id: "margin-above-record", text: `Margin reaches ${(maxM * 100).toFixed(1)}%, above any year in the record (${(anchors.maxMargin * 100).toFixed(1)}%).` });
  if (isNum(anchors.peerTopMargin) && maxM > anchors.peerTopMargin + 1e-9) out.push({ id: "margin-above-peers", text: `Margin reaches ${(maxM * 100).toFixed(1)}%, above the peer top decile (${(anchors.peerTopMargin * 100).toFixed(1)}%).` });
  if (m.reMode === "roiic" && isNum(anchors.bestIncrementalReturn)) {
    const best = Math.max(...m.reinv);
    if (best > anchors.bestIncrementalReturn + 1e-9) out.push({ id: "roiic-above-record", text: `Return on new capital of ${(best * 100).toFixed(0)}% is above the record's best five-year incremental return (${(anchors.bestIncrementalReturn * 100).toFixed(0)}%).` });
  }
  // Growth that earns less than owners require takes value away, so a faster case can be worth less.
  if (m.reMode === "roiic" && Math.max(...m.growth) > 0 && Math.max(...m.reinv) < m.r - 1e-9) out.push({ id: "growth-below-r", text: `New capital earns ${(Math.max(...m.reinv) * 100).toFixed(1)}%, below the ${(m.r * 100).toFixed(1)}% required return: growth lowers the value.` });
  if (m.ronic == null && m.gT > 0) out.push({ id: "free-terminal-growth", text: `Terminal growth of ${(m.gT * 100).toFixed(1)}% carries no reinvestment.` });
  if (isNum(anchors.treasury) && m.gT > anchors.treasury - 0.005) out.push({ id: "terminal-near-bond", text: `Terminal growth is within half a point of the ${(anchors.treasury * 100).toFixed(2)}% bond yield.` });
  if (res.terminalShare != null && res.terminalShare > 0.75) out.push({ id: "terminal-heavy", text: `${(res.terminalShare * 100).toFixed(0)}% of the value comes from the terminal stage.` });
  const negYears = res.rows.filter((row) => row.ownerEarnings < 0).length;
  if (negYears) out.push({ id: "negative-years", text: `Owner earnings run below zero in ${negYears} of the ${res.rows.length} modelled years: the reinvestment the growth needs exceeds the profit.` });
  if (res.rows.some((row) => row.growth > 0 && row.reinvestment <= 0)) out.push({ id: "growth-without-reinvestment", text: "A year grows with no reinvestment." });
  return out;
}

// One-tap chips for each input, from the record's anchors and the rates file. A chip is a labelled
// value and its source; tapping one is the reader's act. Anchors that are null produce no chip.
// `a`: { trend10, trend5, bestWindow5, worstWindow5, marginLatest, marginMedian10, marginBest,
//        marginWorst, peerMarginMedian, peerMarginTopQuartile, incrementalReturn, leaseAdjustedRoic,
//        peerSalesToCapital, shareChange5 } ; `rates`: { bond, inflation, nominalGdp }
export function chips(a = {}, rates = {}) {
  const c = (label, value, source) => (isNum(value) ? { label, value, source } : null);
  const keep = (xs) => xs.filter(Boolean);
  const bond = rates.bond, B = rates.bondShort || "Treasury";
  return {
    growth: keep([
      c("Record 10-yr trend", a.trend10, "record"), c("Record 5-yr trend", a.trend5, "record"),
      c("Best 5-yr window", a.bestWindow5, "record"), c("Worst 5-yr window", a.worstWindow5, "record"),
      c("Nominal GDP", rates.nominalGdp, "rates"), c("Inflation", rates.inflation, "rates"),
      c("Flat", 0, "fixed"), c("Shrinking", -0.03, "fixed"),
    ]),
    margin: keep([
      c("Latest", a.marginLatest, "record"), c("10-yr median", a.marginMedian10, "record"),
      c("Best year", a.marginBest, "record"), c("Worst year", a.marginWorst, "record"),
      c("Peer median", a.peerMarginMedian, "peers"), c("Peer top quartile", a.peerMarginTopQuartile, "peers"),
    ]),
    // Reinvestment chips must be positive to run (the engine divides by them); a record whose
    // latest incremental return is negative offers no chip for it rather than one that fails.
    reinvestment: keep([
      c("Record incremental return", a.incrementalReturn, "record"), c("Lease-adjusted ROIC", a.leaseAdjustedRoic, "record"),
      c("Record sales-to-capital", a.salesToCapital, "record"), c("Peer median sales-to-capital", a.peerSalesToCapital, "peers"),
    ].filter((x) => !x || x.value > 0)),
    // `rates.bondShort` names the record's local bond (JGB, Bund, ...); the Treasury otherwise.
    requiredReturn: isNum(bond) ? keep([
      c(`${B} + 3`, bond + 0.03, "rates"), c(`${B} + 4.5`, bond + 0.045, "rates"),
      c("9% rest", 0.09, "fixed"), c(`${B} + 6`, bond + 0.06, "rates"), c("Graham's 2× the bond", bond * 2, "rates"),
    ]) : [c("9% rest", 0.09, "fixed")],
    terminalGrowth: keep([
      c("0%", 0, "fixed"), c("Inflation", isNum(rates.inflation) && isNum(bond) ? Math.min(rates.inflation, bond) : rates.inflation, "rates"),
      c("Half the bond", isNum(bond) ? bond / 2 : null, "rates"), c("The bond (cap)", bond, "rates"),
    ]),
    fade: [{ label: "No moat", value: { fadeYears: 5, ronic: "r" }, source: "fixed" }, { label: "Narrow", value: { fadeYears: 10, ronic: "r" }, source: "fixed" }, { label: "Wide", value: { fadeYears: 10, ronic: "keep" }, source: "fixed" }],
    dilution: keep([c("Stock comp dilution only", a.sbcDilution, "record"), c("None", 0, "fixed")]),
  };
}

// Scenario presets: one tap fills the forward drivers of a case, every figure from the company's OWN
// record (a peer's margin is a chip the reader can pick, never a preset: Apple's nearest filers
// include contract assemblers on 5% margins). Each preset needs its anchors; one whose anchors are
// missing is null, never filled with a stand-in (presetGap in presetCards.mjs says what is missing).
// `r` is the reader's required return; `rates.longRun` their long-run growth (else inflation).
//
// From the most cautious to the most hopeful:
//   stress           the weaker half of its years becomes the norm, sales flat (or its worst five years)
//   noGrowth         the average record on today's sales, no growth: Graham's earning-power value
//   revertsToMean    margin moves to its own ten-year median, growth eases to the long run, in 5 years
//   recordContinues  the five-year median margin, or the latest where lower; growth starts at the record's and eases over 10
//   moatHolds        the same margin, growth held for ten years, its return on capital kept after that
//
// Why growth eases: across the 1,716 US records with ten straight years (Dec 2026), companies that
// grew over 20% a year for five years grew 10% to 12% at the median over the next five, and those at
// 15% to 20% grew 9%. Why the cap: 20% is the last growth rate in Graham's own table (The Intelligent
// Investor, ch. 11), and only about one in four of the 20%-plus growers kept that pace.
export const GROWTH_CAP = 0.2;
export function presets(a = {}, rates = {}, r) {
  const ok = (...xs) => xs.every(isNum);
  const lr = isNum(rates.longRun) ? rates.longRun : rates.inflation;
  // The record's growth: the slower of its ten- and five-year trends, so neither an old boom nor a
  // recent one sets the pace alone.
  const trends = [a.trend10, a.trend5].filter(isNum);
  const g = trends.length ? Math.min(...trends, GROWTH_CAP) : null;
  // What a new dollar earns: the return on capital the record shows, else its sales-to-capital at its
  // own margin after tax.
  const implied = ok(a.salesToCapital, a.marginMedian10) ? a.salesToCapital * a.marginMedian10 * (1 - (a.taxRate ?? 0.21)) : null;
  const ret = [a.leaseAdjustedRoic, a.roicMedian, implied].find((v) => isNum(v) && v > 0) ?? null;
  const own = { mode: "roiic", value: ret }, atR = { mode: "roiic", value: r };
  const ease = (years) => ({ from: g, to: lr, years });
  // A record whose sales fell below half their peak and stayed there: its older years describe
  // another business, so nothing averaged over ten years is offered.
  const avg = a.structuralBreak ? null : a.marginMedian10;
  // The margin it still earns: a five-year median that spans a boom (Nucor's reads 17.7% against 7.5%
  // in its latest year) is not what continues.
  const now = ok(a.marginMedian5, a.marginLatest) ? Math.min(a.marginMedian5, a.marginLatest) : null;
  const out = {};
  // Bad years as the norm: the weaker half's average, or the latest year where that is worse still.
  const weak = isNum(a.marginWeakHalf) ? Math.min(a.marginWeakHalf, a.marginLatest ?? Infinity) : null;
  out.stress = ok(weak, r)
    ? { growth: isNum(a.worstWindow5) ? Math.min(0, a.worstWindow5) : 0, margin: weak, reinvestment: ret != null && ret > r ? own : atR, fadeYears: 5, terminal: { ronic: r } } : null;
  // A margin is carried forward only where it is positive: a loss projected for decades is not a case
  // anyone holds (that business needs the young-company template). Stress may show one: it is the
  // point of the case, and the value reads nil.
  out.noGrowth = ok(avg, r) && avg > 0
    ? { growth: 0, margin: avg, reinvestment: atR, fadeYears: 0, terminal: { ronic: r } } : null;
  out.revertsToMean = ok(g, a.marginLatest, avg, lr, r) && avg > 0 && ret != null
    ? { growth: ease(5), margin: { from: a.marginLatest, to: avg, years: 5 }, reinvestment: own, fadeYears: 5, terminal: { ronic: r } } : null;
  out.recordContinues = ok(g, now, lr, r) && now > 0 && ret != null
    ? { growth: g > lr ? ease(10) : g, margin: now, reinvestment: own, fadeYears: 10, terminal: { ronic: r } } : null;
  // A moat is a return above what owners require: a record without one is not offered this case.
  out.moatHolds = ok(g, now, r) && now > 0 && ret != null && ret > r
    ? { growth: g, margin: now, reinvestment: own, fadeYears: 10, terminal: { ronic: ret } } : null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// BOOK TEMPLATE: banks, insurers and other balance-sheet businesses, valued as tangible book plus
// the present value of the returns earned above the required return on that book (the excess
// return model; Damodaran, Investment Valuation ch. 21). A lender's reinvestment is the equity it
// must retain to grow its balance sheet at a constant capital ratio, so book growth is the growth
// driver and the payout is what is left: cash to owners = net income − the increase in book.
// A bank earning exactly its required return on book is worth its book, whatever it grows.
//
//   value = B0 + Σ (ROE_t − r) × B_(t−1) / (1 + r)^t + [(ROE_T − r) × B_N / (r − g)] / (1 + r)^N
//
// End-of-year discounting: the identity with the dividend discount model is exact (pinned by the
// test), which is the check that the arithmetic is right.
// Inputs: { book0, roe, bookGrowth, explicitYears, fadeYears, requiredReturn,
//           terminal: { growth, roe (null = the required return), growthCap }, shares }
export function normalizeBookInputs(inp = {}) {
  const errors = [];
  const N = Math.round(inp.explicitYears ?? 10), F = Math.round(inp.fadeYears ?? 0);
  if (!(N >= 1 && N <= 20)) errors.push("explicitYears must be 1 to 20");
  if (!(F >= 0 && F <= 20)) errors.push("fadeYears must be 0 to 20");
  if (!(isNum(inp.book0) && inp.book0 > 0)) errors.push("book0 must be positive (tangible book)");
  const r = inp.requiredReturn;
  if (!isNum(r)) errors.push("requiredReturn is required");
  const gT = inp.terminal?.growth;
  if (!isNum(gT)) errors.push("terminal.growth is required");
  else if (isNum(r) && gT >= r) errors.push("terminal.growth must be below requiredReturn");
  if (isNum(gT) && isNum(inp.terminal?.growthCap) && gT > inp.terminal.growthCap) errors.push("terminal.growth is above its cap (the long bond)");
  const roe = pathOf(inp.roe, Math.max(1, N)), bg = pathOf(inp.bookGrowth, Math.max(1, N));
  if (!roe) errors.push("roe must be a number, an array or a ramp");
  if (!bg) errors.push("bookGrowth must be a number, an array or a ramp");
  const roeT = inp.terminal?.roe ?? null;
  if (roeT != null && !isNum(roeT)) errors.push("terminal.roe must be a number or null");
  if (!(isNum(inp.shares) && inp.shares > 0)) errors.push("shares must be a positive number");
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors, m: { N, F, book0: inp.book0, r, gT, roe, bg, roeT: roeT ?? r, roeTGiven: roeT != null, shares: inp.shares } };
}

function bookValueAt(m, r) {
  if (!(r > m.gT)) return null;
  const T = m.N + m.F, rows = [];
  const roeN = m.roe[m.N - 1], gN = m.bg[m.N - 1];
  // Unless the reader holds a long-run return of their own, it fades to the rate being discounted at.
  const roeT = m.roeTGiven ? m.roeT : r;
  let B = m.book0, pvRi = 0;
  for (let t = 1; t <= T; t++) {
    let roe, g;
    if (t <= m.N) { roe = m.roe[t - 1]; g = m.bg[t - 1]; }
    else { const f = (t - m.N) / (m.F + 1); roe = lerp(roeN, roeT, f); g = lerp(gN, m.gT, f); }
    const ni = roe * B, B1 = B * (1 + g), payout = ni - (B1 - B), ri = (roe - r) * B, df = Math.pow(1 + r, -t);
    rows.push({ t, roe, growth: g, bookStart: B, netIncome: ni, bookEnd: B1, toOwners: payout, payoutRatio: ni > 0 ? payout / ni : null, excess: ri, discount: df, pv: ri * df });
    pvRi += ri * df;
    B = B1;
  }
  const tvRi = ((roeT - r) * B) / (r - m.gT);
  const pvTerminal = tvRi * Math.pow(1 + r, -T);
  const equity = m.book0 + pvRi + pvTerminal;
  return {
    rows, pvExcess: pvRi, tv: tvRi, pvTerminal, equity, perShare: equity / m.shares,
    terminalShare: equity > 0 ? pvTerminal / equity : null,
    layers: { asset: m.book0 / m.shares, earningPower: m.book0 / m.shares, growth: (pvRi + pvTerminal) / m.shares },
  };
}

export function runBookCase(inp) {
  const n = normalizeBookInputs(inp);
  if (!n.ok) return { ok: false, errors: n.errors };
  const v = bookValueAt(n.m, n.m.r);
  return v ? { ok: true, ...v } : { ok: false, errors: ["requiredReturn must be above terminal.growth"] };
}

// Expected return at the reader's price, and the return on book the price implies.
export function bookExpectedReturn(inp, price) {
  const n = normalizeBookInputs(inp);
  if (!n.ok || !(price > 0)) return null;
  const m = n.m;
  const f = (r) => { const v = bookValueAt(m, r); return v ? v.perShare - price : null; };
  const lo = m.gT + 1e-4, flo = f(lo);
  if (flo == null) return null;
  if (flo < 0) return { r: null, none: true };
  const res = bisect(f, lo, 1.0);
  return res ? { r: res.x, floor: !!res.floor, cap: !!res.cap } : null;
}
export function bookImpliedRoe(inp, price) {
  if (!(price > 0)) return null;
  const f = (x) => { const c = runBookCase({ ...inp, roe: x }); return c.ok ? c.perShare - price : null; };
  const res = bisect(f, -0.2, 0.6);
  return res ? { value: res.x, floor: !!res.floor, cap: !!res.cap } : null;
}

export function runBookCases(cases, price) {
  const out = {};
  for (const k of ["bear", "base", "bull"]) if (cases?.[k]) out[k] = runBookCase(cases[k]);
  const ok = Object.values(out).filter((c) => c.ok);
  const range = ok.length ? { low: Math.min(...ok.map((c) => c.perShare)), high: Math.max(...ok.map((c) => c.perShare)) } : null;
  let place = null;
  if (range && price > 0) {
    place = {
      spreadToLow: range.low / price - 1,
      priceToBook: out.base?.ok ? price / out.base.layers.asset : null,
      expectedReturn: cases.base ? bookExpectedReturn(cases.base, price) : null,
    };
  }
  return { cases: out, range, place };
}

// Facts about a book case's assumptions. `anchors`: { roeBest, treasury }.
export function bookChecks(inp, res, anchors = {}) {
  const out = [];
  const n = normalizeBookInputs(inp);
  if (!n.ok || !res?.ok) return out;
  const m = n.m;
  const maxRoe = Math.max(...m.roe);
  if (isNum(anchors.roeBest) && maxRoe > anchors.roeBest + 1e-9) out.push({ id: "roe-above-record", text: `Return on tangible book reaches ${(maxRoe * 100).toFixed(1)}%, above any year in the record (${(anchors.roeBest * 100).toFixed(1)}%).` });
  const short = res.rows.filter((row) => row.toOwners < 0).length;
  if (short) out.push({ id: "needs-capital", text: `In ${short} of ${res.rows.length} years book grows faster than earnings can fund: the model has owners putting capital in.` });
  if (m.roeTGiven && m.roeT > m.r) out.push({ id: "terminal-excess", text: `The long run keeps a ${((m.roeT - m.r) * 100).toFixed(1)}-point return above the required return forever.` });
  if (isNum(anchors.treasury) && m.gT > anchors.treasury - 0.005) out.push({ id: "terminal-near-bond", text: `Long-run growth is within half a point of the ${(anchors.treasury * 100).toFixed(2)}% bond yield.` });
  if (res.terminalShare != null && res.terminalShare > 0.5) out.push({ id: "terminal-heavy", text: `${(res.terminalShare * 100).toFixed(0)}% of the value is excess return earned after year ${res.rows.length}.` });
  return out;
}

// Presets for the book template. `a`: { roeMedian, roeWeakHalf, roeTopQuartile, bookGrowthTrend, payoutMedian }.
export function bookPresets(a = {}, rates = {}, r) {
  const ok = (...xs) => xs.every(isNum);
  const out = {};
  // Growth of book: the slower of the ten- and five-year trends, capped as in presets().
  const bg = isNum(a.bookGrowthTrend) ? Math.max(0, Math.min(a.bookGrowthTrend, a.bookGrowth5 ?? Infinity, GROWTH_CAP)) : null;
  out.recordContinues = ok(a.roeMedian, bg, r)
    ? { roe: a.roeMedian, bookGrowth: bg, fadeYears: 10, terminal: { roe: null } } : null;
  out.revertsToMean = ok(a.roeMedian, r, rates.inflation)
    ? { roe: { from: a.roeMedian, to: r, years: 5 }, bookGrowth: rates.inflation, fadeYears: 5, terminal: { roe: null } } : null;
  out.franchiseHolds = ok(a.roeTopQuartile, bg, r) && a.roeTopQuartile > r
    ? { roe: a.roeTopQuartile, bookGrowth: bg, fadeYears: 10, terminal: { roe: a.roeTopQuartile } } : null;
  // One credit-crisis year held for decades is not a case; the weaker half of its years as the norm is.
  out.stress = ok(a.roeWeakHalf, r)
    ? { roe: Math.min(a.roeWeakHalf, a.roeLatest ?? Infinity), bookGrowth: 0, fadeYears: 5, terminal: { roe: null } } : null;
  // A regulated utility: earns the return its regulator allows (`a.allowedRoe`, the reader's chip)
  // on a base that grows with its plant. Book growth faster than retained earnings is equity the
  // owners put in, which the engine already shows. The allowed return is kept in the long run: a
  // regulated monopoly's return does not compete away, it is reset by the regulator.
  out.earnsAllowed = ok(a.allowedRoe, a.plantGrowth5, r)
    ? { roe: a.allowedRoe, bookGrowth: Math.max(0, a.plantGrowth5), fadeYears: 10, terminal: { roe: a.allowedRoe } } : null;
  return out;
}

// Presets for a business without positive owner earnings yet (the young-company template). The
// margin ramps from today's to a mature margin the reader can see in the peers; reinvestment is read
// as revenue per dollar of new capital (a return on capital means nothing while operating profit is
// negative). No preset sets a chance of failure: that input is the reader's alone.
// `a` as dcfAnchors; `a.marginLatest` may be negative.
export function youngPresets(a = {}, rates = {}, r) {
  const ok = (...xs) => xs.every(isNum);
  const s2c = isNum(a.salesToCapital) && a.salesToCapital > 0 ? a.salesToCapital : null;
  const g0 = isNum(a.trend5) ? Math.min(a.trend5, 0.5) : null;
  const ramp = (to, yrs) => ({ from: a.marginLatest, to, years: yrs });
  const out = {};
  out.reachesPeers = ok(g0, a.marginLatest, a.maturePeerMargin, rates.inflation) && s2c
    ? { growth: { from: g0, to: rates.inflation, years: 10 }, margin: ramp(a.maturePeerMargin, 7), reinvestment: { mode: "salesToCapital", value: s2c }, fadeYears: 5, terminal: { ronic: r } } : null;
  out.reachesTopQuartile = ok(g0, a.marginLatest, a.maturePeerTop, rates.inflation) && s2c
    ? { growth: { from: g0, to: rates.inflation, years: 10 }, margin: ramp(a.maturePeerTop, 7), reinvestment: { mode: "salesToCapital", value: s2c }, fadeYears: 5, terminal: { ronic: r } } : null;
  // Stalls: growth slows to inflation and the business only reaches break-even over ten years.
  out.stalls = ok(a.marginLatest, rates.inflation) && s2c
    ? { growth: rates.inflation, margin: ramp(0, 10), reinvestment: { mode: "salesToCapital", value: s2c }, fadeYears: 5, terminal: { ronic: r } } : null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// PROPERTY TEMPLATE: equity REITs. Two lenses, both on the reader's figures.
//
// 1. Distributable cash. A trust's owners are paid from operating cash (after interest) less the
//    capital that keeps the buildings let ("recurring capex"; no filer tags it, so the reader sets
//    it as a share of operating cash). Growth is paid for by cash kept back, invested at the
//    reader's return on new buildings: cash to owners = distributable cash × (1 − g / that return),
//    the same value-driver rule as the general engine. It is an equity flow, so it is discounted
//    at the equity's required return with nothing in the bridge. New shares issued to fund growth
//    enter as dilution. Run through the general engine (runCase) with margin 1 and no tax, so every
//    identity the general engine passes holds here too.
// 2. Asset value. Net operating income ÷ the reader's cap rate, less debt, preferred and minority
//    interests, plus cash, per share; and the cap rate the reader's price implies.
//
// Inputs: { cash0 (distributable cash, total), growth, explicitYears, fadeYears, investReturn,
//   requiredReturn, terminal: { growth, investReturn|null, growthCap? }, dilution?, shares, midYear? }
export function propertyToGeneral(inp = {}) {
  const yr = inp.investReturn;
  return {
    revenue0: inp.cash0, growth: inp.growth, margin: 1, taxRate: 0,
    explicitYears: inp.explicitYears, fadeYears: inp.fadeYears,
    reinvestment: { mode: "roiic", value: yr },
    requiredReturn: inp.requiredReturn,
    terminal: { growth: inp.terminal?.growth, ronic: inp.terminal?.investReturn ?? inp.requiredReturn, growthCap: inp.terminal?.growthCap },
    dilution: inp.dilution ?? 0, shares: inp.shares, midYear: inp.midYear,
    bridge: { debt: 0 },
  };
}
export function runPropertyCase(inp) {
  if (!(isNum(inp?.cash0) && inp.cash0 > 0)) return { ok: false, errors: ["distributable cash must be positive"] };
  return runCase(propertyToGeneral(inp));
}
export function runPropertyCases(cases, price) {
  const mapped = {};
  for (const k of ["bear", "base", "bull"]) {
    if (!cases?.[k]) continue;
    mapped[k] = isNum(cases[k].cash0) && cases[k].cash0 > 0 ? propertyToGeneral(cases[k]) : { revenue0: null };
  }
  const out = runCases(mapped, price);
  if (out.place && out.cases.base?.ok) out.place.priceToCash = price / (cases.base.cash0 / cases.base.shares);
  return out;
}
export function propertyImpliedGrowth(inp, price) {
  return impliedDriver(propertyToGeneral(inp), price, "growth");
}

// Asset value per share at the reader's cap rate. { ok, perShare, grossValue } or { ok:false }.
// `b`: { noi, capRate, debt, preferred, minority, cash, shares }. Unknown debt is an error.
export function navPerShare(b = {}) {
  const errors = [];
  if (!(isNum(b.noi) && b.noi > 0)) errors.push("net operating income must be positive");
  if (!(isNum(b.capRate) && b.capRate > 0.005 && b.capRate < 0.3)) errors.push("cap rate must be 0.5% to 30%");
  if (!isNum(b.debt)) errors.push("debt is required (unknown debt is not zero)");
  if (!(isNum(b.shares) && b.shares > 0)) errors.push("shares must be positive");
  if (errors.length) return { ok: false, errors };
  const gross = b.noi / b.capRate;
  const equity = gross - b.debt - (b.preferred || 0) - (b.minority || 0) + (b.cash || 0);
  return { ok: true, grossValue: gross, equity, perShare: equity / b.shares };
}
// The cap rate at which the reader's price is the asset value: NOI ÷ (market value of the shares +
// debt + preferred + minority − cash). Null where that enterprise value is not positive.
export function impliedCapRate(b = {}, price) {
  if (!(price > 0) || !(isNum(b.noi) && b.noi > 0) || !isNum(b.debt) || !(b.shares > 0)) return null;
  const ev = price * b.shares + b.debt + (b.preferred || 0) + (b.minority || 0) - (b.cash || 0);
  return ev > 0 ? b.noi / ev : null;
}

// Facts about a property case. `anchors`: { cashGrowthBest, yieldOnCost, treasury }. Growth is per
// share; yieldOnCost is operating cash on the owners' money in the buildings at cost.
export function propertyChecks(inp, res, anchors = {}) {
  const out = [];
  if (!res?.ok) return out;
  const n = normalizeInputs(propertyToGeneral(inp));
  if (!n.ok) return out;
  const m = n.m, gMax = Math.max(...m.growth);
  if (isNum(anchors.cashGrowthBest) && gMax > anchors.cashGrowthBest + 1e-9) out.push({ id: "growth-above-record", text: `Growth reaches ${(gMax * 100).toFixed(1)}% a year, above the record's best five-year stretch (${(anchors.cashGrowthBest * 100).toFixed(1)}%).` });
  const yMax = Math.max(...m.reinv);
  if (isNum(anchors.yieldOnCost) && yMax > anchors.yieldOnCost * 1.5) out.push({ id: "invest-above-record", text: `New buildings return ${(yMax * 100).toFixed(1)}% to owners, against ${(anchors.yieldOnCost * 100).toFixed(1)}% on the owners' money in the buildings on record (median, at cost).` });
  if (yMax < m.r - 1e-9 && gMax > 0) out.push({ id: "growth-below-r", text: `New buildings return ${(yMax * 100).toFixed(1)}%, below the ${(m.r * 100).toFixed(1)}% required return: growth bought with them lowers the value.` });
  if (isNum(anchors.treasury) && m.gT > anchors.treasury - 0.005) out.push({ id: "terminal-near-bond", text: `Long-run growth is within half a point of the ${(anchors.treasury * 100).toFixed(2)}% bond yield.` });
  if (res.terminalShare != null && res.terminalShare > 0.75) out.push({ id: "terminal-heavy", text: `${(res.terminalShare * 100).toFixed(0)}% of the value comes after year ${res.rows.length}.` });
  return out;
}

// Presets for a property case. `a`: { cashGrowth5, cashGrowthBest, cashGrowthWorst, yieldOnCost },
// growth per share (so no preset adds dilution: issuance is already inside the per-share record).
// `recurring` is the share of operating cash each preset keeps back for the buildings; the reader
// can change it like any other input.
export function propertyPresets(a = {}, rates = {}, r) {
  const ok = (...xs) => xs.every(isNum);
  const yoc = isNum(a.yieldOnCost) && a.yieldOnCost > 0 ? a.yieldOnCost : null;
  const out = {};
  out.recordContinues = ok(a.cashGrowth5, r) && yoc
    ? { recurring: 0.15, growth: a.cashGrowth5, investReturn: yoc, fadeYears: 10, terminal: { investReturn: null } } : null;
  out.inflationOnly = ok(rates.inflation, r)
    ? { recurring: 0.15, growth: rates.inflation, investReturn: r, fadeYears: 5, terminal: { investReturn: null } } : null;
  out.bestStretch = ok(a.cashGrowthBest, r) && yoc
    ? { recurring: 0.1, growth: a.cashGrowthBest, investReturn: Math.max(yoc, r), fadeYears: 10, terminal: { investReturn: null } } : null;
  out.stress = ok(a.cashGrowthWorst, r)
    ? { recurring: 0.25, growth: Math.min(0, a.cashGrowthWorst), investReturn: r, fadeYears: 5, terminal: { investReturn: null } } : null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// RUN-OFF: what an oil and gas producer's reserves are worth if it stopped drilling today. The
// producing base declines each year by the reader's rate, the cash it throws off declines with it,
// nothing is reinvested, and the stream is discounted at the required return until it is spent
// (or `years`, 50 by default). Less net debt, per share. It is a floor under the going-concern case
// (the asset layer), not a forecast: no producer stops drilling while drilling pays.
// Inputs: { cash0 (yearly cash from the producing base, total), decline (0 < d < 1), requiredReturn,
//   years?, midYear?, bridge: { debt (required), cash?, preferred?, minority? }, shares }
export function runOff(inp = {}) {
  const errors = [];
  const { cash0, decline: d, requiredReturn: r } = inp;
  const N = Math.round(inp.years ?? 50);
  if (!(isNum(cash0) && cash0 > 0)) errors.push("cash from the producing base must be positive");
  if (!(isNum(d) && d > 0 && d < 1)) errors.push("decline must be between 0% and 100%");
  if (!(isNum(r) && r > 0)) errors.push("requiredReturn must be positive");
  if (!(N >= 1 && N <= 100)) errors.push("years must be 1 to 100");
  const b = inp.bridge || {};
  if (!isNum(b.debt)) errors.push("bridge.debt is required (unknown debt is not zero)");
  if (!(isNum(inp.shares) && inp.shares > 0)) errors.push("shares must be a positive number");
  if (errors.length) return { ok: false, errors };
  const shift = inp.midYear === false ? 0 : 0.5;
  let pv = 0, total = 0, half = null, cum = 0;
  for (let t = 1; t <= N; t++) { const c = cash0 * Math.pow(1 - d, t); total += c; pv += c * Math.pow(1 + r, -(t - shift)); }
  for (let t = 1; t <= N; t++) { cum += cash0 * Math.pow(1 - d, t); if (half == null && cum >= total / 2) half = t; }
  const equity = pv - b.debt - (b.preferred || 0) - (b.minority || 0) + (b.cash || 0);
  return { ok: true, pv, undiscounted: total, halfSpentYear: half, equity, perShare: equity / inp.shares };
}

// ---------------------------------------------------------------------------------------------
// SUM OF THE PARTS: each reportable segment's operating income at the reader's multiple, the
// costs no segment carries (corporate, the reconciling line) at a multiple of their own, less the
// claims on the whole, per share. Pre-tax operating income, so the multiples are enterprise value
// to operating income; a segment that loses money is valued at its loss times the multiple (a
// reader who would close it types 0). Inputs: { parts: [{ label, oi, multiple }], corporate:
// { oi, multiple }, bridge: { debt (required), leases?, preferred?, minority?, cash?, investments? },
// shares }.
export function sumOfParts(inp = {}) {
  const errors = [];
  const parts = Array.isArray(inp.parts) ? inp.parts : [];
  if (parts.length < 2) errors.push("at least two parts are needed");
  for (const p of parts) if (!isNum(p.oi) || !(isNum(p.multiple) && p.multiple >= 0 && p.multiple <= 100)) errors.push(`${p.label || "a part"}: operating income and a multiple of 0 to 100 are needed`);
  const corp = inp.corporate || { oi: 0, multiple: 0 };
  if (!isNum(corp.oi) || !(isNum(corp.multiple) && corp.multiple >= 0 && corp.multiple <= 100)) errors.push("corporate: a multiple of 0 to 100 is needed");
  const b = inp.bridge || {};
  if (!isNum(b.debt)) errors.push("bridge.debt is required (unknown debt is not zero)");
  if (!(isNum(inp.shares) && inp.shares > 0)) errors.push("shares must be a positive number");
  if (errors.length) return { ok: false, errors };
  const rows = parts.map((p) => ({ label: p.label, oi: p.oi, multiple: p.multiple, value: p.oi * p.multiple }));
  const corpValue = corp.oi * corp.multiple;
  const ev = rows.reduce((s, r) => s + r.value, 0) + corpValue;
  const n = (k) => (isNum(b[k]) ? b[k] : 0);
  const claims = n("debt") + n("leases") + n("preferred") + n("minority");
  const extras = n("cash") + n("investments");
  const equity = ev - claims + extras;
  const oiTotal = rows.reduce((s, r) => s + r.oi, 0) + corp.oi;
  for (const r of rows) r.share = ev > 0 ? r.value / ev : null;
  return { ok: true, rows, corporate: { oi: corp.oi, multiple: corp.multiple, value: corpValue }, ev, claims, extras, equity, perShare: equity / inp.shares, blendedMultiple: oiTotal > 0 ? ev / oiTotal : null };
}
// The multiple of the whole company's operating income that the reader's price pays:
// (price × shares + claims − cash and investments) ÷ total operating income. Null when not positive.
export function impliedWholeMultiple(inp = {}, price) {
  const b = inp.bridge || {};
  if (!(price > 0) || !isNum(b.debt) || !(inp.shares > 0)) return null;
  const n = (k) => (isNum(b[k]) ? b[k] : 0);
  const oiTotal = (inp.parts || []).reduce((s, p) => s + (isNum(p.oi) ? p.oi : 0), 0) + (isNum(inp.corporate?.oi) ? inp.corporate.oi : 0);
  const ev = price * inp.shares + n("debt") + n("leases") + n("preferred") + n("minority") - n("cash") - n("investments");
  return oiTotal > 0 && ev > 0 ? ev / oiTotal : null;
}
