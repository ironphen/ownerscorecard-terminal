// Offline regression for the full model's engine (src/lib/dcfModel.mjs). The checks pin the
// identities the spec rests on, so a later edit cannot quietly break the arithmetic:
//   1. With no fade, no reinvestment and end-of-year discounting it reproduces reverseDcf.pv exactly.
//   2. Growth funded at a return equal to the required return adds no value (value = NOPAT(1) / r).
//   3. The value-driver terminal: RONIC = r makes the terminal NOPAT(n+1) / r whatever g is.
//   4. Mid-year discounting is the end-of-year value times (1 + r)^0.5.
//   5. Unknown debt is an error, never zero; debt comes off equity one for one.
//   6. The expected return and every implied driver round-trip through the price.
import { runCase, runCases, expectedReturn, impliedDriver, checks, chips, presets, pathOf, runBookCase, runBookCases, bookExpectedReturn, bookImpliedRoe, bookChecks, bookPresets, youngPresets, GROWTH_CAP, runPropertyCase, runPropertyCases, propertyImpliedGrowth, propertyChecks, propertyPresets, navPerShare, impliedCapRate, runOff, sumOfParts, impliedWholeMultiple } from "../src/lib/dcfModel.mjs";
import { presetCard } from "../src/lib/presetCards.mjs";
import { pv } from "../src/lib/reverseDcf.mjs";

let pass = 0, fail = 0;
const check = (name, cond) => { console.log((cond ? "ok   " : "FAIL ") + name); cond ? pass++ : fail++; };
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

const NO_REINVEST = { mode: "roiic", value: 1e12 };
const base = (over = {}) => ({
  revenue0: 100, growth: 0.08, margin: 0.2, taxRate: 0.25, explicitYears: 10, fadeYears: 0,
  reinvestment: { mode: "roiic", value: 0.15 }, requiredReturn: 0.09,
  terminal: { growth: 0.025, ronic: 0.09 }, bridge: { debt: 0 }, shares: 10, ...over,
});

// 1. reverseDcf.pv equivalence.
for (const [g, r, N, gT] of [[0.1, 0.09, 10, 0.025], [0.03, 0.08, 5, 0.02], [-0.05, 0.1, 15, 0]]) {
  const c = runCase(base({ revenue0: 100, growth: g, margin: 0.1, taxRate: 0, explicitYears: N, requiredReturn: r,
    reinvestment: NO_REINVEST, terminal: { growth: gT, ronic: null }, shares: 1, midYear: false }));
  // OE(0) = 10 and pv() is a multiple of it; the engine's first year is OE(1) = 10 × (1 + g).
  check(`reproduces reverseDcf.pv (g ${g}, r ${r}, N ${N}, gT ${gT})`, c.ok && near(c.perShare / 10, pv(g, r, N, gT), 1e-6));
}

// 2. Growth at a return equal to r adds nothing.
{
  const r = 0.09;
  const c = runCase(base({ taxRate: 0, margin: 0.1, growth: 0.12, reinvestment: { mode: "roiic", value: r }, terminal: { growth: 0.03, ronic: r }, shares: 1, midYear: false }));
  const nopat1 = 100 * 1.12 * 0.1;
  check("growth funded at r: value = NOPAT(1) / r", c.ok && near(c.perShare, nopat1 / r, 1e-6));
}

// 3. Value-driver terminal.
{
  const c = runCase(base({ terminal: { growth: 0.03, ronic: 0.09 }, midYear: false }));
  const last = c.rows[c.rows.length - 1];
  const nopatNext = last.revenue * 1.03 * last.margin * 0.75;
  check("terminal with RONIC = r is NOPAT(n+1) / r", near(c.tv, nopatNext / 0.09, 1e-9));
  const free = runCase(base({ terminal: { growth: 0.03, ronic: null }, midYear: false }));
  check("terminal with no RONIC carries no reinvestment (worth more)", free.tv > c.tv && near(free.tv, nopatNext / 0.06, 1e-9));
}

// 4. Mid-year.
{
  const e = runCase(base({ midYear: false })), m = runCase(base());
  check("mid-year = end-of-year × (1 + r)^0.5", near(m.ev, e.ev * Math.sqrt(1.09), 1e-9));
}

// 5. Bridge.
{
  const noDebt = runCase(base({ bridge: {} }));
  check("unknown debt is an error, not zero", !noDebt.ok && noDebt.errors.some((e) => /debt/.test(e)));
  const a = runCase(base({ bridge: { debt: 0 } })), b = runCase(base({ bridge: { debt: 50, cash: 20, leases: 10 } }));
  check("debt, leases and cash move equity one for one", near(a.equity - b.equity, 40, 1e-9) && near(a.ev, b.ev, 1e-12));
  check("terminal growth at or above r is refused", !runCase(base({ terminal: { growth: 0.09, ronic: 0.09 } })).ok);
  check("terminal growth above its cap is refused", !runCase(base({ terminal: { growth: 0.05, ronic: 0.09, growthCap: 0.049 } })).ok);
}

// 6. Round trips through the price.
{
  const inp = base();
  const v = runCase(inp).perShare;
  const er = expectedReturn(inp, v);
  check("expected return at the case's own value is the required return", er && near(er.r, 0.09, 1e-6));
  const er2 = expectedReturn(inp, v * 0.8);
  check("a lower price means a higher expected return", er2 && er2.r > 0.09);
  const none = expectedReturn(inp, v * 1000);
  check("a price above the case at any rate has no expected return", none && none.r === null && none.none === true);
  const ig = impliedDriver(inp, v, "growth");
  check("implied growth round-trips", ig && near(ig.value, 0.08, 1e-6));
  const im = impliedDriver(inp, v, "margin");
  check("implied margin round-trips", im && near(im.value, 0.2, 1e-6));
  const ir = impliedDriver(inp, v, "reinvestment");
  check("implied return on new capital round-trips", ir && near(ir.value, 0.15, 1e-5));
  const iy = impliedDriver({ ...inp, explicitYears: 7 }, runCase({ ...inp, explicitYears: 7 }).perShare * 1.0001, "explicitYears");
  check("implied years of growth round-trips to the whole year", iy && iy.value === 8);
  check("a price beyond the band pins the driver", impliedDriver(inp, v * 1000, "growth").cap === true);
}

// Layers, fade, dilution, paths.
{
  const flat = runCase(base({ growth: 0, terminal: { growth: 0, ronic: 0.09 }, midYear: false }));
  check("no growth: the growth layer is zero", near(flat.layers.growth, 0, 1e-9) && near(flat.layers.earningPower, flat.perShare, 1e-9));
  const grow = runCase(base({ reinvestment: { mode: "roiic", value: 0.3 } }));
  check("growth at a return above r has a positive growth layer", grow.layers.growth > 0);
  const faded = runCase(base({ fadeYears: 5 }));
  check("fade years extend the schedule", faded.rows.length === 15 && faded.rows[14].growth > 0.025 && faded.rows[14].growth < 0.08);
  check("fade moves growth in a straight line to terminal", near(faded.rows[10].growth, 0.08 + (0.025 - 0.08) / 6, 1e-12));
  const d0 = runCase(base()), d1 = runCase(base({ dilution: 0.02 }));
  check("dilution lowers per-share value", d1.perShare < d0.perShare);
  check("a shrinking share count is refused", !runCase(base({ dilution: -0.02 })).ok);
  check("ramp path", JSON.stringify(pathOf({ from: 0.1, to: 0.2, years: 2 }, 3).map((x) => +x.toFixed(4))) === "[0.15,0.2,0.2]");
  check("array path carries its last value", JSON.stringify(pathOf([0.1, 0.05], 4)) === "[0.1,0.05,0.05,0.05]");
}

// Three cases and the price.
{
  const out = runCases({ bear: base({ growth: 0 }), base: base(), bull: base({ growth: 0.15 }) }, 20);
  check("range spans the cases", out.range.low === out.cases.bear.perShare && out.range.high === out.cases.bull.perShare);
  check("price placed against the low case", near(out.place.spreadToLow, out.range.low / 20 - 1, 1e-12) && out.place.expectedReturn != null);
}

// Checks state facts, and only with an anchor.
{
  const inp = base({ margin: 0.35, terminal: { growth: 0.045, ronic: null } });
  const res = runCase(inp);
  const ids = checks(inp, res, { maxMargin: 0.3, treasury: 0.049 }).map((c) => c.id);
  check("margin above the record is flagged", ids.includes("margin-above-record"));
  check("terminal near the bond is flagged", ids.includes("terminal-near-bond"));
  check("free terminal growth is flagged", ids.includes("free-terminal-growth"));
  check("no anchor, no check", !checks(inp, res, {}).some((c) => c.id === "margin-above-record"));
}

// Chips and presets: no chip or preset without its anchor; nothing pre-selected.
{
  const ch = chips({ trend10: 0.07, marginLatest: 0.2 }, { bond: 0.049, inflation: 0.025, nominalGdp: 0.04 });
  check("growth chips skip missing anchors", ch.growth.length === 5 && ch.growth[0].label === "Record 10-yr trend");
  check("Graham's 2× the bond chip", near(ch.requiredReturn.find((c) => /Graham/.test(c.label)).value, 0.098, 1e-12));
  const A = { trend10: 0.12, trend5: 0.07, worstWindow5: 0.04, marginLatest: 0.24, marginMedian5: 0.22, marginMedian10: 0.2, marginWeakHalf: 0.16, marginYears: 10, roicMedian: 0.18, peerMarginMedian: 0.05, peerMarginTopQuartile: 0.4 };
  const R = { inflation: 0.025 }, ps = presets(A, R, 0.09);
  check("a preset with its anchors is offered", Object.values(ps).every(Boolean));
  check("record continues: the slower trend, easing to the long run", ps.recordContinues.growth.from === 0.07 && ps.recordContinues.growth.to === 0.025 && ps.recordContinues.growth.years === 10);
  check("the long run follows the reader's own rate", presets(A, { inflation: 0.025, longRun: 0.01 }, 0.09).recordContinues.growth.to === 0.01);
  check("reverts to its OWN median, never a peer's", ps.revertsToMean.margin.from === 0.24 && ps.revertsToMean.margin.to === 0.2);
  check("no preset fills a margin above the record", ps.moatHolds.margin === 0.22);
  check("a latest margin below the five-year median is the one carried", presets({ ...A, marginLatest: 0.1 }, R, 0.09).recordContinues.margin === 0.1);
  check("stress: the weaker half of its years, and no growth", ps.stress.margin === 0.16 && ps.stress.growth === 0);
  check("stress: sales that shrank for five years shrink again", presets({ ...A, worstWindow5: -0.03 }, R, 0.09).stress.growth === -0.03);
  check("stress is never milder than the latest year", presets({ ...A, marginLatest: 0.1 }, R, 0.09).stress.margin === 0.1);
  check("growth is capped at 20%", presets({ ...A, trend10: 0.44, trend5: 0.69 }, R, 0.09).recordContinues.growth.from === GROWTH_CAP);
  check("a shrinking record is not eased back into growth", presets({ ...A, trend5: -0.05 }, R, 0.09).recordContinues.growth === -0.05);
  check("no moat case without a return above the required one", presets({ ...A, roicMedian: 0.08 }, R, 0.09).moatHolds === null);
  const broken = presets({ ...A, structuralBreak: true }, R, 0.09);
  check("a structural break withholds the ten-year averages only", broken.noGrowth === null && broken.revertsToMean === null && broken.recordContinues !== null);
  check("a preset missing anchors is withheld, not stood in", presets({ trend10: 0.07, marginMedian10: 0.2 }, R, 0.09).stress === null);
  const loss = presets({ ...A, marginLatest: -0.2, marginMedian5: -0.3, marginMedian10: -0.3 }, R, 0.09);
  check("a negative margin is not carried forward", !loss.recordContinues && !loss.noGrowth && !loss.revertsToMean && !loss.moatHolds);
  const val = (p) => runCase({ revenue0: 1e10, taxRate: 0.21, requiredReturn: 0.09, explicitYears: 10, shares: 1e9, bridge: { debt: 0 }, ...p, terminal: { growth: 0.025, ...p.terminal } }).perShare;
  const ladder = [ps.stress, ps.noGrowth, ps.revertsToMean, ps.recordContinues, ps.moatHolds].map(val);
  check("the five read from cautious to hopeful", ladder.every((v, i) => i === 0 || v > ladder[i - 1]));
  check("no growth is worth its earning power", near(val(ps.noGrowth), (1e10 * 0.2 * 0.79) / 0.09 / 1e9 * Math.sqrt(1.09), 0.01));
  const card = (k, p, a = A) => presetCard("earnings", k, k, p, a, 0.09);
  check("a button says what it fills in", card("recordContinues", ps.recordContinues).fill === "Sales +7.0% a year, easing to +2.5%; margin 22.0%");
  check("a flat case says flat", /^Sales flat; margin 16\.0%$/.test(card("stress", ps.stress).fill));
  const c0 = card("moatHolds", null, { ...A, roicMedian: 0.08 });
  check("a withheld button says why", c0.disabled && c0.fill === null && /8\.0%/.test(c0.why));
  const f = { ...A, trend10: 0.44, trend5: 0.69 };
  check("a capped growth rate is disclosed", /capped at 20%.*44\.0%/.test(card("recordContinues", presets(f, R, 0.09).recordContinues, f).why));
}

// ---- The book template (banks, insurers).
{
  const bk = (over = {}) => ({ book0: 1000, roe: 0.15, bookGrowth: 0.05, explicitYears: 10, fadeYears: 5, requiredReturn: 0.1, terminal: { growth: 0.03, roe: null }, shares: 10, ...over });
  // 1. Earning exactly the required return on book: worth book, whatever it grows.
  const atR = runBookCase(bk({ roe: 0.1, bookGrowth: 0.08 }));
  check("book: ROE = r is worth book", atR.ok && near(atR.perShare, 100, 1e-9));
  // 2. The excess-return value equals the dividend discount value (clean surplus identity).
  {
    const r = 0.1, c = runBookCase(bk({ terminal: { growth: 0.03, roe: 0.13 } }));
    const last = c.rows[c.rows.length - 1];
    let ddm = c.rows.reduce((s, row) => s + row.toOwners * row.discount, 0);
    const dNext = 0.13 * last.bookEnd - 0.03 * last.bookEnd;
    ddm += (dNext / (r - 0.03)) * last.discount;
    check("book: excess-return value equals the dividend discount value", near(c.equity, ddm, 1e-9));
  }
  // 3. More return, more value; growth adds value only above r.
  check("book: higher ROE is worth more", runBookCase(bk({ roe: 0.18 })).perShare > runBookCase(bk()).perShare);
  check("book: growth adds value above r", runBookCase(bk({ bookGrowth: 0.1 })).perShare > runBookCase(bk({ bookGrowth: 0.0 })).perShare);
  check("book: growth subtracts value below r", runBookCase(bk({ roe: 0.07, bookGrowth: 0.1 })).perShare < runBookCase(bk({ roe: 0.07, bookGrowth: 0 })).perShare);
  // 4. Round trips through the price.
  const inp = bk(), v = runBookCase(inp).perShare;
  check("book: expected return at its own value is r", near(bookExpectedReturn(inp, v).r, 0.1, 1e-6));
  check("book: implied ROE round-trips", near(bookImpliedRoe(inp, v).value, 0.15, 1e-6));
  // 5. Guards and checks.
  check("book: no book, no model", !runBookCase(bk({ book0: -5 })).ok);
  const fast = bk({ roe: 0.06, bookGrowth: 0.12 }), fr = runBookCase(fast);
  check("book: growth beyond earnings is named as owners putting capital in", bookChecks(fast, fr, {}).some((c) => c.id === "needs-capital"));
  const keep = bk({ terminal: { growth: 0.03, roe: 0.2 } });
  check("book: a long-run return above r is named", bookChecks(keep, runBookCase(keep), {}).some((c) => c.id === "terminal-excess"));
  const ps = bookPresets({ roeMedian: 0.14, roeWeakHalf: 0.05, roeTopQuartile: 0.17, bookGrowthTrend: -0.02 }, { inflation: 0.025 }, 0.1);
  check("book: presets offered with their anchors", ps.recordContinues && ps.franchiseHolds && ps.stress && ps.revertsToMean);
  check("book: a shrinking book trend is not projected as shrinkage", ps.recordContinues.bookGrowth === 0);
  check("book: no franchise preset when the top quartile is not above r", bookPresets({ roeTopQuartile: 0.09, bookGrowthTrend: 0.03 }, {}, 0.1).franchiseHolds === null);
  const cs = runBookCases({ bear: bk({ roe: 0.08 }), base: bk(), bull: bk({ roe: 0.2 }) }, 120);
  check("book: three cases and the price", cs.range.low < cs.range.high && near(cs.place.priceToBook, 1.2, 1e-9));
}

// ---- Young companies: the chance of failure and the margin ramp.
{
  const y = base({ margin: { from: -0.2, to: 0.15, years: 6 }, reinvestment: { mode: "salesToCapital", value: 1.5 } });
  const gc = runCase(y), half = runCase({ ...y, failure: { chance: 0.5, valuePerShare: 0 } });
  check("young: a 50% chance of failure halves the value", near(half.perShare, gc.perShare / 2, 1e-12) && near(half.goingConcernPerShare, gc.perShare, 1e-12));
  const floor = runCase({ ...y, failure: { chance: 0.25, valuePerShare: 4 } });
  check("young: failure value is weighted in", near(floor.perShare, 0.75 * gc.perShare + 0.25 * 4, 1e-12));
  check("young: certain failure is refused", !runCase({ ...y, failure: { chance: 1 } }).ok);
  check("young: the margin ramps from loss to the mature margin", gc.rows[0].margin < 0 && near(gc.rows[5].margin, 0.15, 1e-12) && gc.rows[0].ownerEarnings < 0);
  const ps = youngPresets({ trend5: 0.8, marginLatest: -0.3, maturePeerMargin: 0.12, maturePeerTop: 0.2, salesToCapital: 2 }, { inflation: 0.025 }, 0.09);
  check("young: mature-peer presets offered, growth capped at 50%", ps.reachesPeers && ps.reachesPeers.growth.from === 0.5 && ps.reachesTopQuartile && ps.reachesPeers.margin.to === 0.12);
  check("young: the stall preset only reaches break-even", ps.stalls && ps.stalls.margin.to === 0);
  check("young: no peer preset without profitable peers", youngPresets({ trend5: 0.3, marginLatest: -0.1, salesToCapital: 2 }, { inflation: 0.025 }, 0.09).reachesPeers === null);
  check("young: no preset sets a chance of failure", !Object.values(ps).some((p) => p && p.failure));
  check("young: no preset without sales-to-capital", youngPresets({ trend5: 0.3, marginLatest: -0.1, maturePeerMargin: 0.1 }, { inflation: 0.025 }, 0.09).reachesPeers === null);
}

// ---- Utilities: the allowed return on a base that grows with the plant.
{
  const ps = bookPresets({ roeMedian: 0.11, roeWorst: 0.06, bookGrowthTrend: 0.05, allowedRoe: 0.0975, plantGrowth5: 0.07 }, { inflation: 0.025 }, 0.09);
  check("utility: allowed-return preset grows book with the plant and keeps the allowed return", ps.earnsAllowed && ps.earnsAllowed.bookGrowth === 0.07 && ps.earnsAllowed.terminal.roe === 0.0975);
  check("utility: no allowed-return preset without the plant record", bookPresets({ roeMedian: 0.11, allowedRoe: 0.0975 }, { inflation: 0.025 }, 0.09).earnsAllowed === null);
  const u = runBookCase({ book0: 1000, shares: 10, roe: 0.0975, bookGrowth: 0.07, explicitYears: 10, fadeYears: 10, requiredReturn: 0.09, terminal: { growth: 0.025, roe: 0.0975 } });
  check("utility: a return above the required one, kept, is worth more than book", u.ok && u.perShare > 100);
}

// ---- Oil and gas: the producing base run off.
{
  const ro = runOff({ cash0: 100, decline: 0.1, requiredReturn: 0.1, years: 100, midYear: false, bridge: { debt: 0 }, shares: 1 });
  // Geometric series: Σ 100(0.9)^t / 1.1^t = 100 × 0.9 / (1.1 − 0.9) less the tail beyond year 100.
  check("run-off: a declining perpetuity (cash(1 − d) / (r + d))", near(ro.pv, (100 * 0.9) / 0.2 * (1 - Math.pow(0.9 / 1.1, 100)), 1e-9));
  check("run-off: the undiscounted cash adds up to cash(1 − d) / d", near(ro.undiscounted, 900 * (1 - Math.pow(0.9, 100)), 1e-9));
  const net = runOff({ cash0: 100, decline: 0.1, requiredReturn: 0.1, years: 100, midYear: false, bridge: { debt: 150, cash: 50 }, shares: 2 });
  check("run-off: net debt comes off, per share", near(net.perShare, (ro.pv - 100) / 2, 1e-9));
  check("run-off: unknown debt is refused", !runOff({ cash0: 100, decline: 0.1, requiredReturn: 0.1, bridge: {}, shares: 1 }).ok);
  check("run-off: a faster decline is worth less", runOff({ cash0: 100, decline: 0.3, requiredReturn: 0.1, bridge: { debt: 0 }, shares: 1 }).pv < ro.pv);
}

// ---- Sum of the parts.
{
  const inp = { parts: [{ label: "A", oi: 100, multiple: 20 }, { label: "B", oi: 50, multiple: 10 }], corporate: { oi: -30, multiple: 15 }, bridge: { debt: 400, cash: 100 }, shares: 10 };
  const s = sumOfParts(inp);
  check("sotp: Σ oi × multiple − debt + cash, per share", s.ok && near(s.perShare, (2000 + 500 - 450 - 400 + 100) / 10, 1e-12));
  check("sotp: blended multiple is EV over total operating income", near(s.blendedMultiple, 2050 / 120, 1e-12));
  check("sotp: implied whole multiple at the sum is the blended multiple", near(impliedWholeMultiple(inp, s.perShare), s.blendedMultiple, 1e-12));
  check("sotp: unknown debt is refused", !sumOfParts({ ...inp, bridge: {} }).ok);
  check("sotp: one part is not a sum", !sumOfParts({ ...inp, parts: [inp.parts[0]] }).ok);
}

// ---- REITs: distributable cash and asset value.
{
  const p = { cash0: 1000, growth: 0.05, explicitYears: 10, fadeYears: 5, investReturn: 0.09, requiredReturn: 0.09, terminal: { growth: 0.02 }, shares: 100, midYear: false };
  const flat = runPropertyCase({ ...p, growth: 0, fadeYears: 0, terminal: { growth: 0 } });
  check("reit: flat cash is a perpetuity (cash / r per share)", near(flat.perShare, 1000 / 0.09 / 100, 1e-9));
  const atR = runPropertyCase(p);
  check("reit: growth bought at the required return adds only the first year's (value = cash(1) / r)", near(atR.perShare, (1000 * 1.05) / 0.09 / 100, 1e-9));
  const below = runPropertyCase({ ...p, investReturn: 0.06 }), above = runPropertyCase({ ...p, investReturn: 0.12 });
  check("reit: buildings below the required return lower the value, above raise it", below.perShare < atR.perShare && above.perShare > atR.perShare);
  check("reit: no distributable cash is refused", !runPropertyCase({ ...p, cash0: 0 }).ok);
  const px = above.perShare * 1.1, ig = propertyImpliedGrowth({ ...p, investReturn: 0.12 }, px);
  check("reit: implied growth round-trips the price", ig && !ig.cap && near(runPropertyCase({ ...p, investReturn: 0.12, growth: ig.value }).perShare, px, 1e-6));
  const out = runPropertyCases({ base: p }, 100);
  check("reit: price over distributable cash per share", near(out.place.priceToCash, 100 / 10, 1e-12));
  const b = { noi: 700, capRate: 0.07, debt: 4000, preferred: 500, minority: 100, cash: 200, shares: 100 };
  const nav = navPerShare(b);
  check("reit: asset value = NOI / cap − claims + cash", near(nav.perShare, (10000 - 4000 - 500 - 100 + 200) / 100, 1e-12));
  check("reit: the implied cap rate at the asset value is the cap rate", near(impliedCapRate(b, nav.perShare), 0.07, 1e-12));
  check("reit: unknown debt is refused", !navPerShare({ ...b, debt: null }).ok);
  check("reit: check fires when buildings return less than required", propertyChecks({ ...p, investReturn: 0.06 }, below, {}).some((c) => c.id === "growth-below-r"));
  const ps = propertyPresets({ cashGrowth5: 0.04, cashGrowthBest: 0.08, cashGrowthWorst: -0.02, yieldOnCost: 0.1 }, { inflation: 0.025 }, 0.09);
  check("reit: presets carry no dilution and the stress case does not grow", ps.recordContinues && !("dilution" in ps.recordContinues) && ps.stress.growth === -0.02 && ps.bestStretch.investReturn === 0.1);
  check("reit: no record preset without a return on the buildings", propertyPresets({ cashGrowth5: 0.04 }, { inflation: 0.025 }, 0.09).recordContinues === null);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
