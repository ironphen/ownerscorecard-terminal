#!/usr/bin/env node
// screenTest.mjs: the screener's rules (src/lib/screenRules.mjs), its figures and its record of what each
// report changed (src/lib/screen.mjs). The figures are tested on made-up records; the live pool is only
// asked for what must hold on any day.
import { METRICS, PRESETS, metricOf, passes, changed, run, order, show, toQuery, fromQuery, parse, same } from "../src/lib/screenRules.mjs";
import { measures, advance, filingDays, topLineShort, screenFile } from "../src/lib/screen.mjs";
import { ROWS, BOARD, next } from "../src/lib/screenData.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, detail = "") => { console.log((cond ? "ok   " : "FAIL ") + name + (cond || !detail ? "" : ` — ${detail}`)); cond ? pass++ : fail++; };
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} is not ${JSON.stringify(b)}`);

// ---- matching ----
const v = (o) => ({ ...Object.fromEntries(METRICS.map((m) => [m.key, null])), ...o });
const row = (o, moves = null, more = {}) => ({ id: "X", ticker: "X", name: "X", pool: "US", sector: "Tech", industry: "Software", flags: 0, period: "2026-09-30", v: v(o), moves, ...more });
ok("a figure on the bound passes", passes(v({ roic: 0.15 }), [["roic", 0.15, null]]));
ok("a figure nobody has does not pass, even an open test", !passes(v({}), [["roic", null, null]]));
const S = { f: [["roic", 0.15, null], ["g1", 0.1, null]] };
const entered = row({ roic: 0.2, g1: 0.12 }, [["2026-12-10", { g1: 0.05 }]]);
eq("a report that lifts a figure over its bound lets the company in", changed(entered, S, "2026-12-01"), { way: "in", filed: "2026-12-10", by: [["g1", 0.05, 0.12]] });
eq("a report before the days asked about is not new", changed(entered, S, "2026-12-11"), null);
eq("a figure read for the first time is not a change in the business", changed(row({ roic: 0.2, g1: 0.12 }, [["2026-12-10", { g1: null }]]), S, "2026-12-01"), null);
eq("a figure that falls through its bound puts the company out", changed(row({ roic: 0.1, g1: 0.12 }, [["2026-12-10", { roic: 0.2 }]]), S, "2026-12-01")?.way, "out");
eq("a company outside the business asked for is not new to it", changed(entered, { ...S, sector: "Energy" }, "2026-12-01"), null);
eq("two reports: the figures before the first are the ones compared", changed(row({ roic: 0.2, g1: 0.12 }, [["2026-12-02", { g1: 0.05 }], ["2026-12-10", { g1: 0.11 }]]), S, "2026-12-01")?.by, [["g1", 0.05, 0.12]]);
eq("companies without the figure sort last either way", [1, -1].map((d) => order([row({ roic: null }), row({ roic: 1 }), row({ roic: 2 })], "roic", d).map((r) => r.v.roic)), [[1, 2, null], [2, 1, null]]);

// ---- a screen as a link and as words ----
for (const p of PRESETS) ok(`${p.name} survives its link`, same(fromQuery(toQuery(p)), p) && fromQuery(toQuery(p)).sort === p.sort && fromQuery(toQuery(p)).dir === p.dir, toQuery(p));
eq("a link's unknown words are ignored", fromQuery("nope=1..2&roic=15..&roic=99..").f, [["roic", 0.15, null]]);
const names = { sectors: ["Energy", "Information Technology"], industries: ["Software", "Banks", "Oil & Gas Producers"] };
const f = (t) => parse(t, names);
eq("words: figures, a business and no debt", f("roic over 15%, revenue growth > 10, software, no debt"), { f: [["roic", 0.15, null], ["g1", 0.1, null], ["netCash", 0, null]], left: [], industry: "Software" });
eq("words: a range", f("operating margin 10-20%").f, [["om", 0.1, 0.2]]);
eq("words: money, with a comma inside it", f("revenue over $1,500 million, net income above 2b").f, [["rev", 1.5e9, null], ["ni", 2e9, null]]);
eq("words: a negative bound", f("shares <= -2").f, [["shares", null, -0.02]]);
eq("words: two bounds on one figure are one test", f("roic over 10, roic under 30").f, [["roic", 0.1, 0.3]]);
eq("words: what is not understood is handed back", f("roic over 15, moon phase").left, ["moon phase"]);

// ---- figures as words ----
eq("a figure as words", [show("roic", 0.1534), show("dom", 0.012), show("dom", -0.012), show("rev", 999.96e6), show("rev", 1.234e12), show("cover", 100), show("roic", null)], ["15.3%", "+1.2 pts", "−1.2 pts", "$1.0B", "$1.2T", "100×+", "—"]);

// ---- the figures of one company ----
const Q = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
const year = (fy, k, more = {}) => ({ fy, lines: { revenue: 1e9 * k, operatingIncome: 2e8 * k, netIncome: 1.5e8 * k, incomeTaxExpense: 4e7 * k, cashFromOps: 2.2e8 * k, capex: 5e7 * k, depreciation: 5e7 * k, stockBasedComp: 1e7 * k, dividendsPaid: 3e7, buybacks: 0, totalAssets: 2e9, stockholdersEquity: 1e9, cashAndEquivalents: 3e8, totalDebt: 1e8, interestExpense: 5e6, sharesDiluted: 1e8, currentAssets: 8e8, currentLiabilities: 4e8, ...more } });
const history = [2020, 2021, 2022, 2023, 2024, 2025].map((fy, i) => year(fy, 1.1 ** i));
const make = (o = {}) => ({ ticker: "TST", name: "Test", sic: "3570", fy: 2025, periodEnd: "2025-12-31", lines: history.at(-1).lines, history,
  quarterly: { series: Q.map((end, i) => ({ end, revenue: 4e8 * (i < 4 ? 1 : i < 7 ? 1.1 : 1.2), operatingIncome: 8e7 * (i < 7 ? 1 : 1.5), netIncome: i === 3 ? -1e7 : 6e7 })) }, ...o });
const usd = { factor: 1, asFiled: false }, M = measures(make(), { terms: usd });
const near = (a, b) => a != null && Math.abs(a - b) < 1e-3;
ok("the quarter against the same quarter a year before", near(M.gq, 0.2) && near(M.accel, 0.1), `${M.gq} ${M.accel}`);
ok("the year is the last four quarters against the four before", near(M.g1, 0.125), String(M.g1));
ok("five fiscal years at an annual rate", near(M.g5, 0.1), String(M.g5));
ok("a loss a year ago and a profit now", M.nmqAgo < 0 && M.nmq > 0, `${M.nmqAgo} ${M.nmq}`);
eq("runs of years", [M.streak, M.profitYears, M.divYears], [5, 6, 6]);
ok("net cash as a share of assets, and no years of debt", near(M.netCash, 0.1) && M.debtYears === 0, `${M.netCash} ${M.debtYears}`);
ok("money without a known rate is withheld", measures(make(), { terms: { factor: null, asFiled: true } }).rev === null);
const slip = { ...history.at(-1).lines, revenue: 1.5e8, netIncome: 1.5e8 };
ok("revenue filed as net income is no top line", topLineShort(slip, null) && !topLineShort(slip, "bank"));
const S2 = measures(make({ lines: slip, ttm: null }), { terms: usd });
ok("and nothing rests on it, while the balance sheet stands", S2.rev === null && S2.om === null && S2.g1 === null && S2.netCash != null);

// ---- what a report changed ----
const at = (period, o, years = 10) => ({ ...row(o), period, years });
const base = advance(null, [at("2026-06-30", { roic: 0.1, divYears: 9, profitYears: 4 }, 9)], { today: "2026-11-01" });
eq("a first look is not news", base.moves, {});
const on = { filedOn: () => "2026-12-09", today: "2026-12-10" };
const moved = advance(base, [at("2026-09-30", { roic: 0.2, divYears: 10, profitYears: 5 })], on);
eq("a new period keeps the figures it replaced, and a run as long as the record is no change", moved.moves, { X: [["2026-12-09", { roic: 0.1, profitYears: 4 }]] });
eq("a corrected figure without a new period is not news", advance(base, [at("2026-06-30", { roic: 0.2 })], on).moves, {});
eq("a US report with no known filing day is not news", advance(base, [at("2026-09-30", { roic: 0.2 })], { today: "2026-12-10" }).moves, {});
eq("a change leaves after a month", advance(moved, [at("2026-09-30", { roic: 0.2 })], { today: "2027-01-12" }).moves, {});
eq("run twice, it changes nothing", advance(moved, [at("2026-09-30", { roic: 0.2, divYears: 10, profitYears: 5 })], on), moved);
const back = JSON.parse(screenFile(moved));
eq("the written file reads back", [back.keys, back.rows, back.moves], [moved.keys, moved.rows, moved.moves]);
const days = filingDays([{ ticker: "A", form: "10-Q", date: "2026-11-05" }, { ticker: "A", form: "10-Q", date: "2026-08-05" }, { ticker: "A", form: "8-K", date: "2026-10-05" }]);
eq("a report's day is the first periodic one after its period", [days("A", "US", "2026-09-30"), days("A", "US", "2026-06-30"), days("B", "US", "2026-09-30")], ["2026-11-05", "2026-08-05", null]);

// ---- the live pool ----
ok("the pool is whole", ROWS.length > 3000, String(ROWS.length));
ok("no company is in it twice", new Set(ROWS.map((r) => r.id)).size === ROWS.length);
ok("every figure is a number or nothing", ROWS.every((r) => METRICS.every((m) => r.v[m.key] === null || Number.isFinite(r.v[m.key]))));
for (const m of METRICS) { const n = ROWS.filter((r) => r.v[m.key] != null).length; ok(`${m.label} is on enough companies to test`, n >= 300, String(n)); }
for (const b of BOARD) ok(`${b.screen.name} finds some companies and not most`, b.count >= 5 && b.count < ROWS.length / 5, String(b.count));
ok("what is new to a screen passes it, and what dropped out does not", BOARD.every((b) => { const is = new Set(run(ROWS, b.screen)); return b.in.every((x) => is.has(x.r)) && b.out.every((x) => !is.has(x.r)); }));
ok("every test in a ready-made screen is a figure there is", PRESETS.every((p) => metricOf.has(p.sort) && p.f.every((x) => metricOf.has(x[0]))));
ok("every change is dated, in order", Object.values(next.moves).every((l) => l.every((x, i) => /^\d{4}-\d\d-\d\d$/.test(x[0]) && (!i || l[i - 1][0] <= x[0]))));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
