// Stock comp from the notes on two agreeing witnesses (src/lib/stockComp.mjs). Figures are the
// filers' own (latest 10-K facts, 2026-12-19) unless marked (constructed).
import { stockCompWitnessed, stockCompFromNotes, STOCK_COMP_AGREE } from "../src/lib/stockComp.mjs";
let fails = 0;
const ok = (c, msg, got) => { if (c) console.log("  ✓ " + msg); else { fails++; console.error("  ✗ " + msg, got ?? ""); } };
const M = 1e6;

console.log("one period");
ok(stockCompWitnessed(242 * M, 242 * M) === 242 * M, "Caterpillar FY2025: $242M in the notes and in the equity statement");
ok(stockCompWitnessed(137 * M, 143 * M) === null, "AutoZone: $137M against $143M, 4% apart, is not two witnesses agreeing");
ok(stockCompWitnessed(100 * M, 102 * M) === 100 * M && stockCompWitnessed(100 * M, 102.1 * M) === null && STOCK_COMP_AGREE === 0.02, "2% apart agrees, a hair more does not (constructed)");
ok(stockCompWitnessed(3603 * M, null) === null && stockCompWitnessed(null, 5 * M) === null && stockCompWitnessed(34 * M, -34 * M) === null, "one witness alone (Walmart's notes expense) or a negative one (LKQ's equity line) fills nothing");

console.log("a record reading before stock comp moves whole or not at all");
const years = [2021, 2022, 2023, 2024, 2025];
const both = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v * M]));
const full = stockCompFromNotes({ cashFlow: {}, expense: both({ 2021: 40, 2022: 45, 2023: 50, 2024: 52, 2025: 55 }), equity: both({ 2021: 40, 2022: 45, 2023: 50, 2024: 52, 2025: 55 }), years });
ok(full.filled.length === 5 && full.series[2025] === 55 * M && full.refused === null, "every year witnessed: all five filled (constructed)", full);
const part = stockCompFromNotes({ cashFlow: {}, expense: both({ 2024: 52, 2025: 55 }), equity: both({ 2024: 52, 2025: 55 }), years });
ok(part.filled.length === 0 && part.refused === "2021" && part.series[2025] === undefined, "two of five witnessed: nothing filled, the record stays before stock comp, and says which year failed (constructed)", part);
const mixed = stockCompFromNotes({ cashFlow: both({ 2021: 38, 2022: 44 }), expense: both({ 2023: 50, 2024: 52, 2025: 55 }), equity: both({ 2023: 50, 2024: 52, 2025: 55 }), years });
ok(mixed.filled.join() === "2023,2024,2025" && mixed.series[2021] === 38 * M, "the add-back's early years and the witnesses' later ones together cover the record (a filer that stopped tagging the add-back, constructed)", mixed);

console.log("a record already after stock comp takes each year the witnesses fill");
const after = stockCompFromNotes({ cashFlow: both({ 2021: 38, 2023: 50, 2025: 55 }), expense: both({ 2022: 45, 2024: 52 }), equity: both({ 2022: 45, 2024: 60 }), years });
ok(after.filled.join() === "2022" && after.series[2024] === undefined && after.refused === null, "a withheld year is restored where both agree, and left withheld where they do not (constructed)", after);
ok(stockCompFromNotes({ cashFlow: both({ 2025: 55 }), years: [] }).filled.length === 0 && stockCompFromNotes().filled.length === 0, "no years, nothing to do");

if (fails) { console.error(`\n❌ stockCompTest: ${fails} failure(s)`); process.exit(1); }
console.log("\n✅ stockCompTest passed");
