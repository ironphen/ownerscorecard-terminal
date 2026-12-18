// Offline regression for the full model's engine (src/lib/dcfModel.mjs). The checks pin the
// identities the spec rests on, so a later edit cannot quietly break the arithmetic:
//   1. With no fade, no reinvestment and end-of-year discounting it reproduces reverseDcf.pv exactly.
//   2. Growth funded at a return equal to the required return adds no value (value = NOPAT(1) / r).
//   3. The value-driver terminal: RONIC = r makes the terminal NOPAT(n+1) / r whatever g is.
//   4. Mid-year discounting is the end-of-year value times (1 + r)^0.5.
//   5. Unknown debt is an error, never zero; debt comes off equity one for one.
//   6. The expected return and every implied driver round-trip through the price.
import { runCase, runCases, expectedReturn, impliedDriver, checks, chips, presets, pathOf } from "../src/lib/dcfModel.mjs";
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
  const ps = presets({ trend10: 0.07, marginMedian10: 0.2, incrementalReturn: 0.18 }, { inflation: 0.025 }, 0.09);
  check("a preset with its anchors is offered", ps.recordContinues && ps.recordContinues.growth === 0.07);
  check("a preset missing anchors is withheld, not stood in", ps.stress === null && ps.moatHolds === null);
  const loss = presets({ trend10: 0.2, marginMedian10: -0.3, incrementalReturn: 0.1 }, { inflation: 0.025 }, 0.09);
  check("a negative median margin is not carried forward", loss.recordContinues === null);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
