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

// Rockwell and Lilly: no schedule, but the list of the notes says when each falls due.
const rok = (paper = "—") => [p("Long-term debt consists of (in millions):"), t(["September 30,"], ["2026", "2025"], ["6.70% debentures, payable in January 2028", "$", "250", "$", "250"], ["3.50% notes, payable in March 2029", "425", "425"], ["1.75% notes, payable in August 2031", "450", "450"], ["6.25% debentures, payable in December 2037", "1,475", "1,475"], ["Sensia loans from SLB, payable in October 2026", "—", "42"], ["Commercial paper", paper, "100"], ["Unamortized discount and other", "(29)", "(26)"], ["Total debt", "2,571", "2,616"])];
check("a list of notes, by the twelve months each falls due in", amounts(debtTable(rok(), "2026-09-30", 2571e6)) === "0,250,425,0,450,1475");
check("commercial paper is due within the year", amounts(debtTable(rok("400"), "2026-09-30", 2971e6)) === "400,250,425,0,450,1475");
const ranges = (x) => [p("Debt at December 31 consisted of the following (in millions):"), t(["2025", "2024"], [`Notes due ${x}`, "11,582", "6,166"], ["Notes due 2027", "2,516", "2,516"])];
check("a run of later years is later; a run inside the five is not guessed at", debtTable(ranges("2031 - 2040"), E, 14098e6)?.thereafter === 11582 && debtTable(ranges("2028 - 2030"), E, 14098e6) === null);
check("a loan repaid in instalments has more dates than its last", debtTable([p("Long-term debt (in millions):"), t(["2025", "2024"], ["Term loan due 2029", "1,000", "1,010"], ["Senior notes due 2031", "500", "500"])], E, 1500e6) === null);
check("the unit is the one stated", debtTable([p("The Company's subordinated debt (in millions):"), t(["WAL notes due June 15, 2031", "600", "5"])], E, 5240e6) === null);
check("borrowings with no date are not left out of the count", debtTable([p("Borrowings outstanding (in thousands):"), t(["Facility due May 5, 2026", "1,129,645"], ["Facility, open maturity", "195,796"])], E, 1130000e3) === null);
check("fair values are not what is owed", debtTable([p("The following table shows fair values of our note payable and long-term debt (in millions):"), t(["6.9% senior debentures, due 2028", "445"], ["6.125% senior notes, due 2034", "404"])], E, 861e6) === null);

check("last year's column is not read where this year's does not come to the debt", debtTable([p("Long-term debt (in millions):"), t(["May 31, 2026", "May 25, 2025"], ["Senior notes due fiscal 2027", "1,053", "2,277"], ["Senior notes due fiscal 2032", "12,698", "10,642"])], "2026-05-31", 12900e6) === null);
check("a list short of the debt with nothing due this year has left something out", debtTable([p("Long-term debt (in millions):"), t(["2025", "2024"], ["Notes due 2027", "2,581", "2,581"], ["Notes due 2036", "58,713", "50,000"])], E, 64638e6) === null);

{
  const r = debtTable([p("Maturities of long-term debt are none in 2027, $90.6 million in 2028, $300.0 million in 2031 and $300.0 million in 2033.")], "2026-06-30", 1094e6);
  check("years named past the fifth are kept as what follows", r && r.thereafter === 300 && !r.fiveYearOnly && r.total === 690.6);
}

{
  const r = debtTable([p("Maturities of long-term debt outstanding at December 31, 2025: $700 million in 2027, $300 million in 2028, $100 million in 2029 and $900 million in 2032.")], E, 2000e6);
  check("the schedule starts the year after the balance sheet, though nothing is due in it", r && r.schedule[0].year === 2026 && amounts(r) === "0,700,300,100,0,900");
}

// The company's own tagged table.
const read = (rows, debt, gross = null) => debtSchedule({ ladderRows: rows, debt, gross }, E);
check("a full tagged table", read([10, 20, 30, 40, 50, 60], 212)?.total === 210 && read([10, 20, 30, 40, 50, 60], 212).schedule[0].year === 2026);
check("five years tagged and no later ones is the near part", read([10, 20, 30, 40, 50, null], 400)?.fiveYearOnly === true);
check("untagged steps are nothing due only where the rest is the debt", read([null, 100, null, 100, null, null], 201)?.dueNextYear === 0 && read([null, 100, null, 100, null, null], 400) === null);
check("one borrower's table inside the group is not the company's", read([1, 2, 3, 4, 5, 6], 400) === null && read([100, 100, 100, 100, 100, 100], 400) === null);

console.log(`${fail ? "❌" : "✅"} debtTableTest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
