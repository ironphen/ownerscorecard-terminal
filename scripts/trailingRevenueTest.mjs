// The trailing year and the quarters of revenue follow the element that won the year.
import { revenueTrail, quartersMakeYear, recordTrail } from "./trailingRevenue.mjs";
let failed = 0;
const check = (name, ok, got) => { if (!ok) { failed++; console.error("FAIL " + name, JSON.stringify(got)); } else console.log("ok   " + name); };
const u = (start, end, val, form, filed) => ({ start, end, val, form, filed });
const K = "10-K", Q = "10-Q";
const run = (scale, over = {}) => [
  u("2025-01-01", "2025-03-31", 20 * scale, Q, "2025-05-01"), u("2025-04-01", "2025-06-30", 21 * scale, Q, "2025-08-01"),
  u("2025-07-01", "2025-09-30", 19 * scale, Q, "2025-11-01"), u("2025-01-01", "2025-09-30", 60 * scale, Q, "2025-11-01"),
  u("2025-01-01", "2025-12-31", 80 * scale, K, "2026-02-01"),
  u("2026-01-01", "2026-03-31", 22 * scale, Q, "2026-05-01"), u("2025-01-01", "2025-03-31", (over.ago ?? 20) * scale, Q, "2026-05-01"),
];
const facts = (o) => ({ facts: { "us-gaap": Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { units: { USD: v } }])) } });
const year = { val: 80, end: "2025-12-31" };

const both = facts({ Contract: run(0.3), Revenues: run(1) });
const r = revenueTrail(both, year, ["Contract", "Revenues"]);
check("a contract element first in the chain does not speak for a year it does not make", r.ttm.val === 82 && r.ttm.asOf === "2026-03-31", r);
check("the quarters are the same element's, the fourth derived", r.quarters["2025-12-31"] === 20 && r.quarters["2026-03-31"] === 22, r);
check("those quarters make the year", quartersMakeYear(r.quarters, year) === true, r);

const bank = facts({ Fees: run(0.2), Net: run(0.6), Non: run(0.4) });
check("a bank's two halves are summed", Math.round(revenueTrail(bank, year, ["Fees"], [["Net", "Non"]])?.ttm.val) === 82, null);

const sold = revenueTrail(facts({ Revenues: run(1, { ago: 10 }) }), year, ["Revenues"]);
check("months restated since the annual report leave no trailing figure", sold.ttm === null, sold);

const moved = facts({ Old: run(1).slice(0, 5), New: [u("2025-01-01", "2025-03-31", 20, Q, "2026-05-01"), u("2026-01-01", "2026-03-31", 22, Q, "2026-05-01")] });
check("an element that repeats last year's quarter carries the series on", revenueTrail(moved, year, ["Old", "New"]).ttm.val === 82, null);
const other = facts({ Old: run(1).slice(0, 5), New: [u("2025-01-01", "2025-03-31", 7, Q, "2026-05-01"), u("2026-01-01", "2026-03-31", 9, Q, "2026-05-01")] });
check("one that does not is left alone", !("2026-03-31" in revenueTrail(other, year, ["Old", "New"]).quarters), null);

const slip = facts({ Revenues: [...run(1), u("2025-01-01", "2025-12-31", 16, Q, "2026-05-01"), u("2025-10-01", "2025-12-31", 80, K, "2026-02-01")] });
const sl = revenueTrail(slip, year, ["Revenues"]);
check("a year tagged in a quarterly report, or on a quarter's dates, is not read", sl?.ttm.val === 82 && sl.quarters["2025-12-31"] === 20, sl);

const none = { ttm: { val: 25, asOf: "2026-03-31" }, quarters: { "2025-03-31": 6, "2025-06-30": 6, "2025-09-30": 6, "2025-12-31": 6 } };
check("a chain whose quarters fall short of the year is withheld", recordTrail(facts({}), year, [], [], none).ttm === null, null);
const good = { ttm: { val: 82, asOf: "2026-03-31" }, quarters: { "2025-03-31": 20, "2025-06-30": 21, "2025-09-30": 19, "2025-12-31": 20 } };
check("one whose quarters make the year stands", recordTrail(facts({}), year, [], [], good) === good, null);
check("an element that stopped a quarter short is not dated with the rest", recordTrail(facts({ Revenues: run(1) }), year, ["Revenues"], [], { ttm: { val: 9, asOf: "2026-06-30" }, quarters: {} }).ttm === null, null);
if (failed) { console.error(`${failed} failed`); process.exit(1); }
