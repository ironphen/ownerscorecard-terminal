#!/usr/bin/env node
import { recentQuarters } from "../src/lib/quarters.mjs";
let pass = 0, fail = 0;
const check = (name, cond) => { if (!cond) console.error(`FAIL ${name}`); cond ? pass++ : fail++; };
const q = (end, revenue, operatingIncome = null, netIncome = null) => ({ end, revenue, operatingIncome, netIncome });
const co = (series, periodEnd = "2025-12-31") => ({ periodEnd, quarterly: { series } });
const two = [q("2025-03-31", 100, 10, 5), q("2025-06-30", 100, 20, 8), q("2026-03-31", 110, 22, 9), q("2026-06-30", 90, -9, -4)];
const r = recentQuarters(co(two));
check("each quarter stands against the same quarter a year before", r.length === 2 && Math.abs(r[0].growth - 0.1) < 1e-9 && r[0].marginAgo === 0.1 && r[1].margin === -0.1 && r[1].netIncomeAgo === 8);
check("a missing year-ago quarter leaves the row out", recentQuarters(co(two.slice(1))).length === 0);
check("quarters older than the annual report are not recent", recentQuarters(co(two, "2026-12-31")).length === 0);
check("a 52/53-week calendar still matches", recentQuarters(co([q("2025-03-29", 1), q("2025-06-28", 1), q("2026-04-04", 2), q("2026-07-04", 2)])).length === 2);
check("no growth rate on a year-ago quarter without revenue", recentQuarters(co([q("2025-03-31", 0), q("2025-06-30", 5), q("2026-03-31", 3), q("2026-06-30", 6)]))[0].growth === null);
check("no quarterly record, no table", recentQuarters({ periodEnd: "2025-12-31" }).length === 0);
console.log(`${fail ? "❌" : "✅"} quartersTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
