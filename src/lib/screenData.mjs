// The screener's rows for the pages that show them, computed once a build from the records themselves, so
// a figure here is the figure on the company's page. src/data/screen.json holds each company's figures as
// they stood at the last wire run, and what the last month's reports changed.
import fundamentals from "../data/fundamentals.json" with { type: "json" };
import adr from "../data/fundamentals.adr.json" with { type: "json" };
import jp from "../data/fundamentals.jp.json" with { type: "json" };
import eu from "../data/fundamentals.eu.json" with { type: "json" };
import language from "../data/language.json" with { type: "json" };
import adrRatios from "../data/adrRatios.json" with { type: "json" };
import rates from "../data/rates.json" with { type: "json" };
import wire from "../data/wire.json" with { type: "json" };
import quarterReads from "../data/quarterReads.json" with { type: "json" };
import held from "../data/screen.json" with { type: "json" };
import { screenRows, advance, filingDays } from "./screen.mjs";
import { PRESETS, METRICS, run, changed } from "./screenRules.mjs";

const today = new Date().toISOString().slice(0, 10);
const reads = Object.entries(quarterReads.companies || {}).filter(([, q]) => q.filed).map(([ticker, q]) => ({ ticker, form: "10-Q", date: q.filed }));
const filedOn = filingDays([...(wire.items || []), ...reads]);

const built = screenRows(
  { US: fundamentals.companies, ADR: adr.companies, JP: jp.companies, EU: eu.companies },
  { language: language.companies, adrRatios, rates, today },
);
export const next = advance(held, built.rows, { filedOn, today });
export const ROWS = built.rows.map((r) => ({ ...r, moves: next.moves[r.id] || null }));
export const STALE = built.stale;
export const DAYS = 31;
export const SINCE = new Date(Date.parse(today) - DAYS * 86400000).toISOString().slice(0, 10);

// Each ready-made screen: how many pass, and what the last month's reports changed.
export const BOARD = PRESETS.map((p) => {
  const moved = ROWS.map((r) => ({ r, c: changed(r, p, SINCE) })).filter((x) => x.c).sort((a, b) => (a.c.filed < b.c.filed ? 1 : a.c.filed > b.c.filed ? -1 : (b.r.v.rev ?? 0) - (a.r.v.rev ?? 0)));
  return { screen: p, count: run(ROWS, p).length, in: moved.filter((x) => x.c.way === "in"), out: moved.filter((x) => x.c.way === "out") };
});

// The file the page's own script reads: names once, figures in the order of `keys`.
export function screenJson() {
  const sectors = [...new Set(ROWS.map((r) => r.sector).filter(Boolean))].sort(), industries = [...new Set(ROWS.map((r) => r.industry))].sort();
  return {
    asOf: today, keys: METRICS.map((m) => m.key), sectors, industries,
    rows: ROWS.map((r) => [r.ticker, r.name, r.pool, sectors.indexOf(r.sector), industries.indexOf(r.industry), r.flags, r.period, r.moves, ...METRICS.map((m) => r.v[m.key])]),
  };
}
