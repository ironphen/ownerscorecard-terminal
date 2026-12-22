// The debt note's maturity table, read as a table. node scripts/debtTableTest.mjs
import { debtTable } from "./debtTable.mjs";
import { debtSchedule } from "../src/lib/debt.mjs";

let pass = 0, fail = 0;
const check = (name, cond) => { if (!cond) console.error(`FAIL ${name}`); cond ? pass++ : fail++; };
const E = "2025-12-31", p = (x) => ({ k: "p", x }), t = (...rows) => ({ k: "t", x: "", rows });
const amounts = (r) => r && [...r.schedule.map((s) => s.amount), r.thereafter].join();

// CNH: the group's column, not the industrial or the finance business's.
const cnh = [p("A summary of the minimum annual repayments of debt as of December 31, 2025, and thereafter is as follows (in millions of dollars):"),
  t(["Industrial Activities", "Financial Services", "Consolidated"], ["2026", "$", "7", "$", "10,085", "$", "10,092"], ["2027", "1,368", "4,006", "5,374"], ["2028", "59", "3,745", "3,804"], ["2029", "588", "2,852", "3,440"], ["2030", "1", "1,274", "1,275"], ["2031 and thereafter", "2,119", "731", "2,850"])];
check("the column that comes to the debt", amounts(debtTable(cnh, E, 26762e6)) === "10092,5374,3804,3440,1275,2850");
check("a table that comes to nothing like the debt is not read", debtTable(cnh, E, 60000e6) === null);

const across = [p("Aggregate maturities of debt are as follows (in millions):"), t(["2026", "2027", "2028", "2029", "2030", "Later Years", "Total"], ["$", "99", "$", "562", "$", "130", "$", "41", "$", "1,216", "$", "2,061", "$", "4,109"])];
check("years across the top", amounts(debtTable(across, E, 4204e6)) === "99,562,130,41,1216,2061");

// Healthcare Realty: principal, not principal net of discount, though the net is nearer the balance sheet.
const net = [p("Future maturities of the Company's notes and bonds payable were as follows:"),
  t(["Dollars in thousands", "PRINCIPAL MATURITIES", "NET ACCRETION", "NOTES PAYABLE", "%"], ["2026", "$", "628,904", "$", "(43)", "$", "585,348", "15.0", "%"], ["2027", "700,000", "(37)", "662,200", "16.9", "%"], ["2028", "600,000", "(35)", "564,117", "14.4", "%"], ["2029", "120,000", "(37)", "82,301", "2.1", "%"], ["2030", "949,500", "(26)", "922,967", "23.6", "%"], ["2031 and thereafter", "1,099,785", "(5)", "1,094,490", "28.0", "%"])];
check("principal before what it cost to issue, with figures in brackets", debtTable(net, E, 3911423e3)?.total === 4098.189);

check("a year left out of the list is a year with nothing due", amounts(debtTable([p("Scheduled maturities of our senior notes:"), t(["2027", "$", "500"], ["2030", "700"], ["Thereafter", "800"])], E, 1990e6)) === "0,500,0,0,700,800");
check("deposits are not debt", debtTable([p("The scheduled maturities of time deposits were as follows:"), t(["2026", "$", "2,055"], ["2027", "57"], ["2028", "44"], ["2029", "69"], ["2030", "31"])], E, 2256e6) === null);
check("a first year before the balance sheet's next is not passed over", amounts(debtTable([p("Maturities of long-term debt:"), t(["2026", "$", "76"], ["2027", "513"], ["2028", "10"], ["2029", "12"], ["2030", "1,612"], ["Thereafter", "1,734"])], "2026-01-03", 3957e6)) === "76,513,10,12,1612,1734");

// Mondelez: all of the long-term debt, $2.5B of commercial paper outside it.
const mdlz = [p("Over the next five years, aggregate principal maturities of our long-term debt, including finance leases, are (in millions):"), t(["2026", "2027", "2028", "2029", "2030", "Thereafter", "Total"], ["$1,312", "$1,740", "$2,121", "$2,246", "$1,284", "$9,975", "$18,678"])];
check("a table of all the long-term debt may leave out short-term paper", debtTable(mdlz, E, 21205e6)?.total === 18678);
check("a table of the senior notes alone may not", debtTable([p("Maturities of our outstanding debt under the senior notes:"), mdlz[1]], E, 21205e6) === null);

const eqt = p("As of December 31, 2025, aggregate maturities for EQT's senior notes were approximately $508 million in 2026, $1,281 million in 2027, $545 million in 2028, $1,650 million in 2029, $1,169 million in 2030 and $2,343 million thereafter.");
check("a schedule told in a sentence", amounts(debtTable([eqt], E, 7800e6)) === "508,1281,545,1650,1169,2343");
const mmc = debtTable([p("Scheduled repayments of long-term debt in 2026 and in the 4 succeeding years are $1.3 billion, $1.3 billion, $22 million, $1.5 billion and $2.4 billion, respectively.")], E, 19587e6);
check("the next five years, told in order, are five years and not the whole", mmc?.fiveYearOnly === true && mmc.total === 6522);

// The company's own tagged table.
const read = (rows, debt, gross = null) => debtSchedule({ ladderRows: rows, debt, gross }, E);
check("a full tagged table", read([10, 20, 30, 40, 50, 60], 212)?.total === 210 && read([10, 20, 30, 40, 50, 60], 212).schedule[0].year === 2026);
check("five years tagged and no later ones is the near part", read([10, 20, 30, 40, 50, null], 400)?.fiveYearOnly === true);
check("untagged steps are nothing due only where the rest is the debt", read([null, 100, null, 100, null, null], 201)?.dueNextYear === 0 && read([null, 100, null, 100, null, null], 400) === null);
check("one borrower's table inside the group is not the company's", read([1, 2, 3, 4, 5, 6], 400) === null && read([100, 100, 100, 100, 100, 100], 400) === null);

console.log(`${fail ? "❌" : "✅"} debtTableTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
