#!/usr/bin/env node
// debtTest.mjs — the one reading of total debt (src/lib/debt.mjs), the rule the pages hold it to
// (fundamentals.mjs debtShortOfMaturities) and the debt wall's date.
//
// Every bag below is what a real filer tagged in the 10-K or 10-Q named, in $ millions, as SEC's
// company facts served it on 2026-12-18: one filer per rule, the one the census behind that rule
// turned on. "was" is what the reading before this one returned for the same tags. The few bags
// that are not a filer's are marked (constructed).

import { readFileSync } from "node:fs";
import {
  DEBT_TAGS, DEBT_PAIR, DEBT_LEASE_PAIR, DEBT_GROSS, DEBT_LADDER, DEBT_LADDER_ROLLING, DEBT_SHORT_TERM,
  debtAt, debtByYear, trailingDebt, liabilitiesWall, debtWallIsCurrent, debtWallUnitSlip, debtWallShown,
} from "../src/lib/debt.mjs";
import { debtReliable, debtTrusted, debtCaveat, debtShortOfMaturities, debtStillShort, cashPosition, roic, roicValue, roicOfRecord, leaseAdjustedRecord } from "../src/lib/fundamentals.mjs";
import { entryFacts } from "../src/lib/entryBlock.mjs";
import { capitalHistory } from "../src/lib/capital.mjs";
import { currentPosition } from "../src/lib/currentPosition.mjs";

let fails = 0;
const ok = (cond, name, got) => { if (!cond) { console.error(`  ✗ ${name}${got !== undefined ? `: got ${JSON.stringify(got)}` : ""}`); fails++; } else console.log(`  ✓ ${name}`); };

const M = 1e6;
const KEY = {
  nonc: DEBT_PAIR.noncurrent, total: DEBT_PAIR.total, cur: DEBT_PAIR.currentPortion, curAll: DEBT_PAIR.current, stb: DEBT_SHORT_TERM,
  lNonc: DEBT_LEASE_PAIR.noncurrent, lCur: DEBT_LEASE_PAIR.current, lTotal: DEBT_LEASE_PAIR.total, gross: DEBT_GROSS,
  whole: "DebtAndCapitalLeaseObligations", combined: "DebtLongtermAndShorttermCombinedAmount",
};
// { nonc: 900, ladder: [six steps], OtherTagName: 5 } in $M -> { tagName: dollars }
const bag = (o) => {
  const v = {};
  for (const [k, x] of Object.entries(o)) {
    if (k === "ladder" || k === "rolling") (k === "ladder" ? DEBT_LADDER : DEBT_LADDER_ROLLING).forEach((t, i) => { if (x[i] != null) v[t] = x[i] * M; });
    else v[KEY[k] || k] = x * M;
  }
  return v;
};
const m1 = (x) => (x == null ? null : Math.round(x / 1e5) / 10); // $M, one decimal
const opts = ({ wall = null, ie = null, ...rest } = {}) => ({ liabilities: wall != null ? wall * M : null, interestExpense: ie != null ? ie * M : null, ...rest });
const read = (o, opt) => { const r = debtAt(bag(o), opts(opt)); return { m: m1(r.debt), basis: r.basis, holds: r.holdsCurrent, beside: r.shortBeside, gross: m1(r.gross), table: m1(r.ladder), steps: r.ladderSteps }; };
const is = (r, m, basis) => r.m === m && r.basis === basis;
const year = (o, opt) => ({ v: bag(o), ...opts(opt) });

console.log("LongTermDebt: the total, or the part due after a year");
{
  let r = read({ total: 567.5, cur: 567.5, gross: 575 }, { wall: 1175.2, ie: 16.7 });
  ok(is(r, 567.5, "total") && r.holds === true, "Advanced Energy FY2025: the current portion equals the total to the dollar, one debt (was $1,135M)", r);
  r = read({ total: 32567, cur: 139, lNonc: 32428, lCur: 139, gross: 32845, ladder: [139, 16483, 1409, 2274, 1354, 11186] }, { wall: 62919, ie: 2085 });
  ok(is(r, 32567, "total") && r.holds === true, "Warner Bros. Discovery FY2025: the balance sheet's noncurrent line plus the current portion is the total (was $32,706M)", r);
  r = read({ total: 53848, curAll: 8461, lNonc: 45637, whole: 54098, ladder: [8351, 4403, 2739, 2508, 5274, null] }, { wall: 162778, ie: 2771 });
  ok(is(r, 54098, "aggregate") && r.holds === true, "Boeing FY2025: $45,637M + $8,461M against $53,848M, and its own whole-debt total stands (was $62,309M)", r);
  r = read({ total: 4773.5, curAll: 1508.9, lNonc: 3228.3, lTotal: 4737.2, ladder: [1511.2, 8.3, 4, 600, 0, 2650] }, { wall: 5885.7, ie: 170.9 });
  ok(is(r, 4773.5, "total") && r.holds === true && r.m < 5885.7, "Verisk FY2025: the total, under its total liabilities (was $6,282M, above them)", r);
  r = read({ total: 6295.8, curAll: 1748.6, LongTermNotesPayable: 4547.2, gross: 6567.3, ladder: [1750, 0, 0, 0, 0, 4817.3] }, { wall: 11333.3, ie: 250.3 });
  ok(is(r, 6295.8, "total") && r.holds === true, "Biogen FY2024: a total no larger than the maturity table already holds the table's first year (was $8,044M)", r);
  r = read({ total: 24337, curAll: 2783, lNonc: 21554, whole: 24337, gross: 24467, ladder: [4714, 4199, 2634, 2479, 772, 9669] }, { wall: 33153, ie: 972, financial: true });
  ok(is(r, 24337, "total") && r.holds === true, "Crown Castle FY2025: its table's first year is not its current debt, and the noncurrent line settles it (was $27,120M)", r);
  r = read({ total: 18136, cur: 2938, curAll: 3645, stb: 3645, lNonc: 15000, lCur: 2938, whole: 18600, ladder: [2943, 2984, 2954, 854, 1650, 6751] }, { wall: 60916, ie: 1079 });
  ok(is(r, 18843, "pair") && r.holds === true, "Hewlett Packard Enterprise FY2026: the total plus only the short-term part of the current line (was $21,074M)", r);

  r = read({ total: 24639, cur: 3641, lNonc: 25254, lCur: 3753, combined: 28594, gross: 28594, ladder: [3641, 4455, 7324, 4045, 2487, 6642] }, { wall: 65501, ie: 1716 });
  ok(is(r, 29007, "leasePair") && r.holds === false, "American Airlines FY2025: gross principal and the table tie to the sum, so the tag is the noncurrent part", r);
  r = read({ total: 10588.2, cur: 486.1, stb: 8.8, lNonc: 10588.2, lCur: 494.9, whole: 11083.1, ladder: [450, 593.3, 0, 1654.1, 750, null] }, { wall: 19860.5 });
  ok(is(r, 11083.1, "aggregate") && r.holds === false, "Sysco FY2021: LongTermDebt equals the balance sheet's noncurrent line, so it is that line", r);
  r = read({ total: 6584, curAll: 1569, gross: 8177, ladder: [1576, 1233, 649, 4386, 89, 244] }, { wall: 54941, ie: 338 });
  ok(is(r, 8153, "pair") && r.holds === false, "Tesla FY2025: the sum, which the note's gross principal repeats", r);
  r = read({ total: 1.7, cur: 53.4, lNonc: 1.7, lCur: 53.4, lTotal: 55, ladder: [53.4, 0.7, 0.7, 0.3, 0, 0] }, { wall: 310.2, ie: 7.7 });
  ok(is(r, 55.1, "pair") && r.holds === false, "Oil States FY2025: a current portion larger than the \"total\" cannot be part of it", r);
  r = read({ total: 23585, curAll: 608, lNonc: 23519, whole: 24127, ladder: [500, 1000, 588, 1299, 1526, 18672] }, { wall: 56863, ie: 1017 });
  ok(is(r, 24193, "pair") && r.holds === null, "United Parcel Service FY2025: its noncurrent line and its table point opposite ways, and neither is believed", r);
}

console.log("a filer's years: how it uses LongTermDebt carries to the years that say nothing");
{
  const corpay = {
    2021: year({ total: 5977.7, cur: 1517.6, OtherLongTermDebtNoncurrent: 0, NotesAndLoansPayable: 4859.7, LongTermNotesAndLoans: 4460, gross: 5977.7, ladder: [1517.6, 2619.8, 15.7, 15.7, 15.8, 1793.1] }, { wall: 10538.1 }),
    2022: year({ total: 7036.9, cur: 2314.1, OtherLongTermDebtNoncurrent: 3, NotesAndLoansPayable: 5749.9, LongTermNotesAndLoans: 4722.8, gross: 7060.8, ladder: [2319, 131.5, 169, 169, 2494, 1778.4] }, { wall: 11547.8, ie: 164.7 }),
    2023: year({ total: 6722.9, cur: 2126.7, OtherLongTermDebtNoncurrent: 0.7, NotesAndLoansPayable: 5415.9, LongTermNotesAndLoans: 4596.2 }, { wall: 12193.9, ie: 348.6 }),
    2024: year({ total: 7996.1, cur: 2770, OtherLongTermDebtNoncurrent: 0.9, NotesAndLoansPayable: 6673.1, LongTermNotesAndLoans: 5226.1 }, { wall: 14834.7, ie: 383 }),
    2025: year({ total: 10001.7, cur: 3345.5, OtherLongTermDebtNoncurrent: 0.5, NotesAndLoansPayable: 8178.7, LongTermNotesAndLoans: 6656.2 }, { wall: 22524.3, ie: 403.8 }),
  };
  let s = debtByYear(corpay);
  ok(s.holdsCurrent === true && m1(s.byYear[2021].debt) === 5977.7 && m1(s.byYear[2022].debt) === 7036.9, "Corpay FY2021 and FY2022: the maturity table ties to the total alone (were $7,495M and $9,351M)", [m1(s.byYear[2021].debt), m1(s.byYear[2022].debt)]);
  ok(m1(s.byYear[2023].debt) === 6722.9 && m1(s.byYear[2024].debt) === 7996.1 && m1(s.byYear[2025].debt) === 10001.7 && s.byYear[2025].basis === "total", "Corpay FY2023 to FY2025 tag no table and read the same way (FY2025 was $13,347M)", [m1(s.byYear[2023].debt), m1(s.byYear[2025].debt)]);
  ok(m1(debtAt(corpay[2025].v, corpay[2025]).debt) === 13347.2, "the same year alone, its own figures silent, still reads the sum");
  s = debtByYear({ 2021: corpay[2021], 2023: corpay[2023], 2025: corpay[2025] });
  ok(s.holdsCurrent === false && m1(s.byYear[2025].debt) === 13347.2, "one settled year is not a convention (Corpay without its FY2022)", m1(s.byYear[2025].debt));

  const ups = {
    2022: year({ nonc: 17321, total: 19436, cur: 2341, curAll: 2341, lNonc: 17321, lCur: 2341, whole: 19662, ladder: [2259, 1460, 1748, 515, 1000, 12454] }, { wall: 51338, ie: 704 }),
    2023: year({ total: 21998, curAll: 3348, lNonc: 18916, whole: 22264, ladder: [3668, 1775, 500, 1000, 554, 14501] }, { wall: 53551, ie: 785 }),
    2024: year({ total: 21030, curAll: 1838, lNonc: 19446, whole: 21284, ladder: [1732, 500, 1000, 523, 1150, 16125] }, { wall: 53352, ie: 866 }),
    2025: year({ total: 23585, curAll: 608, lNonc: 23519, whole: 24127, ladder: [500, 1000, 588, 1299, 1526, 18672] }, { wall: 56863, ie: 1017 }),
  };
  s = debtByYear(ups);
  ok(s.holdsCurrent === true && m1(s.byYear[2023].debt) === 22264 && m1(s.byYear[2024].debt) === 21284 && m1(s.byYear[2025].debt) === 24127 && s.byYear[2025].basis === "aggregate", "United Parcel Service: settled in FY2023 and FY2024, so FY2025 reads its own whole-debt total (was $24,193M; FY2023 was $25,346M)", [m1(s.byYear[2023].debt), m1(s.byYear[2025].debt)]);

  // FTAI Aviation: the total held its current part in FY2015 and FY2019 and did not in FY2016.
  const ftai = {
    2015: year({ total: 266.2, cur: 24.8, gross: 271.1, ladder: [24.8, 50.4, 103.5, 50.5, 2.4, 37.7] }, { wall: 354.1, ie: 19.3 }),
    2016: year({ total: 259.5, cur: 8.1, gross: 266 }, { wall: 381.6, ie: 19 }),
    2019: year({ total: 1420.9, cur: 182, gross: 1439 }, { wall: 1898.1, ie: 95.6 }),
    2020: year({ total: 1904.8, cur: 25, gross: 1941 }, { wall: 2288.7, ie: 87.4 }),
  };
  s = debtByYear(ftai);
  ok(s.byYear[2015].holdsCurrent === true && s.byYear[2016].holdsCurrent === false && s.byYear[2019].holdsCurrent === true && s.holdsCurrent === false && m1(s.byYear[2020].debt) === 1929.8, "FTAI Aviation: a filer settled both ways carries nothing, and FY2020 reads on its own figures", m1(s.byYear[2020].debt));
  ok(m1(debtAt(ftai[2020].v, { ...ftai[2020], holdsCurrent: true }).debt) === 1904.8, "(carried, that year would have read $1,904.8M)");
  ok(debtByYear({}).holdsCurrent === false && debtByYear(null).holdsCurrent === false && Object.keys(debtByYear(null).byYear).length === 0, "no years, no convention");
}

console.log("the current part");
{
  let r = read({ nonc: 6900, total: 7741, cur: 841, curAll: 1056, stb: 215, lNonc: 7785, OtherShortTermBorrowings: 215, gross: 7779, ladder: [842, 1499, 750, 0, 1500, 3188] }, { wall: 15924, ie: 217 });
  ok(is(r, 7956, "pair"), "Otis FY2025: DebtCurrent is the current portion plus short-term borrowings, $841M + $215M (was $7,785M)", r);
  r = read({ nonc: 39438, total: 41438, cur: 2000, curAll: 8500, stb: 8495, ladder: [2000, 3216, 3128, 2153, 2689, 28252] }, { wall: 117666, ie: 971 });
  ok(is(r, 47938, "pair"), "Johnson & Johnson FY2025: DebtCurrent is a short-term line that already holds the current portion (was $41,438M)", r);
  r = read({ cur: 2345, curAll: 10918, stb: 977, lNonc: 39781, lTotal: 39781, ShortTermBankLoansAndNotesPayable: 96, gross: 30922, ladder: [2345, 5723, 4752, 1567, 5350, 11185] }, { wall: 131836, ie: 1217 });
  ok(is(r, 40758, "leaseTotal") && r.beside === true, "Chevron FY2025: a DebtCurrent that matches neither stays unread, and its $977M of short-term debt stands beside the family total (was $39,781M)", r);
  r = read({ nonc: 8413, cur: 0, stb: 749, OtherShortTermBorrowings: 179, gross: 9163, ladder: [750, 0, 1500, 1200, 1500, null] }, { wall: 16979, ie: 360 });
  ok(is(r, 9162, "pair"), "Motorola Solutions FY2025: a current portion tagged at zero holds nothing (was $8,413M)", r);

  // Goodyear: the current line is the lease family's current part plus notes payable.
  r = read({ total: 6963, curAll: 1390, stb: 558, lNonc: 6392, lCur: 832, whole: 7224, gross: 6994, ladder: [1403, 1913, 1137, 669, 861, null] }, { wall: 16098, ie: 522 });
  ok(is(r, 7782, "leasePair") && r.holds === true, "Goodyear FY2024: the balance sheet's three lines, $6,392M + $832M + $558M (was $8,353M; its whole-debt tag leaves the notes payable out)", r);
  r = read({ total: 5431, curAll: 870, stb: 506, lNonc: 5328, lCur: 364, whole: 5692, gross: 5457, ladder: [1183, 1035, 802, 864, 506, null] }, { wall: 14805, ie: 445 });
  ok(is(r, 6198, "leasePair") && r.holds === true, "Goodyear FY2025: the same three lines (was $6,301M)", r);
  r = read({ curAll: 228, stb: 160, lNonc: 5345, lCur: 68, lTotal: 5413, ladder: [68, 84, 358, 108, 2100, null] }, { wall: 9250, ie: 251 });
  ok(is(r, 5573, "leasePair"), "Owens-Illinois FY2015: the same where the family's own total is tagged, which is the first two (was $5,413M)", r);
  r = read({ total: 3937.4, curAll: 724.8, stb: 99.6, lNonc: 3284.9, lCur: 625.2, whole: 4009.7, OtherLongTermDebtNoncurrent: 31.8, LineOfCredit: 149.6, ladder: [626.4, 445.9, 791.3, 452.1, 339.9, 1281.8] }, { wall: 5775.3 });
  ok(is(r, 4037, "pair") && r.holds === true, "Sealed Air FY2025: the total plus its short-term borrowings, within 1% of its own $4,010M (was $4,662M)", r);
}

console.log("short-term borrowings beside the long-term lines");
{
  let r = read({ total: 29046, stb: 5893, lNonc: 27141, lCur: 1546, combined: 28687, ladder: [1546, 6731, 1588, 2002, 2830, 14349] }, { wall: 59777, ie: 1344 });
  ok(is(r, 34939, "pair") && r.beside === true, "Honeywell FY2025: no current debt line, so its $5.9B of commercial paper stands beside the total (was $29,046M)", r);
  r = read({ nonc: 30696, stb: 5514, LineOfCredit: 771, ladder: [7120, 8920, 7747, 3112, 1261, null] }, { wall: 77267 });
  ok(is(r, 36210, "pair") && r.beside === true, "Caterpillar FY2025 (was $30,696M)", r);
  r = read({ total: 64503, stb: 2499, lNonc: 58941, lCur: 6056, whole: 64997, ladder: [6000, 5130, 4466, 8645, 1000, 39262] }, { wall: 137230, ie: 2893 });
  ok(is(r, 67496, "leasePair") && r.beside === true, "AbbVie FY2025: beside the debt-and-lease pair (was $64,997M)", r);
  r = read({ stb: 218.5, lNonc: 4681.2, lCur: 503.3, whole: 5184.5, ladder: [500, 193.6, 850, 300, 850, 2450] }, { wall: 9104.5, ie: 224.8 });
  ok(is(r, 5403, "leasePair") && r.beside === true, "Hershey FY2025 (was $5,184.5M)", r);
  r = read({ stb: 722, lNonc: 65649, lCur: 6220, ladder: [6211, 3407, 5464, 1993, 4103, null] }, { wall: 116853, ie: 3238 });
  ok(is(r, 72591, "leasePair"), "Southern FY2025 (was $65,649M)", r);
  r = read({ total: 46332, stb: 2457, lNonc: 44075, lCur: 2409, LongTermLineOfCredit: 0, OtherLongTermDebtNoncurrent: 436, gross: 46332, ladder: [2291, 1963, 2477, 698, 2508, 36395] }, { wall: 82440, ie: 2022 });
  ok(is(r, 48941, "leasePair"), "Dominion FY2025: $2,457M of short-term debt is not the $2,409M due within a year (was $46,332M)", r);
  r = read({ total: 15060, stb: 362, lNonc: 14698, lCur: 362, ShortTermBankLoansAndNotesPayable: 362, ladder: [362, 127, 388, 78, 1209, null] }, { wall: 39885, ie: 662 });
  ok(is(r, 15060, "total") && r.beside === false, "Dow FY2022: borrowings that equal the current portion under its other tag are one line, counted once", r);
  r = read({ nonc: 3970.8, total: 4470.6, stb: 499.8, OtherLongTermDebtNoncurrent: 3970.8, gross: 4499.9, ladder: [500, 0, 1249.9, 500, 500, 1750] }, { wall: 7976.9, ie: 202.6 });
  ok(is(r, 4470.6, "pair"), "Marvell FY2026: the noncurrent line plus the borrowings is its LongTermDebt (was $3,970.8M)", r);
  r = read({ nonc: 20566, total: 20566, curAll: 2414, stb: 500, OtherLongTermDebtNoncurrent: 19902 }, { wall: 35381, ie: 903 });
  ok(is(r, 22980, "pair") && r.beside === false, "CenterPoint FY2025: DebtCurrent has counted them already", r);

  r = read({ nonc: 3105.8, total: 3614.9, cur: 509.1, stb: 381.4, OtherLongTermDebt: 104.7, OtherShortTermBorrowings: 29.6, ladder: [null, 759.8, 10.4, 20.7, 511.6, 1843.1] }, { wall: 7432.3, ie: 196.2 });
  ok(is(r, 3996.3, "pair") && r.beside === true, "McCormick FY2025: smaller than a current portion the total proves is long-term debt, so beside it (was $3,614.9M)", r);
  r = read({ nonc: 44128, total: 47322, cur: 3194, stb: 1508, ShortTermBankLoansAndNotesPayable: 608, gross: 47707, ladder: [3194, 2453, 3468, 2887, 1809, 33896] }, { wall: 82204, ie: 2026 });
  ok(is(r, 48830, "pair") && r.beside === true, "American Electric Power FY2025 (was $47,322M)", r);
  r = read({ nonc: 34624, total: 38166, cur: 3542, stb: 6596, UnsecuredDebt: 38802, ladder: [3542, 3237, 3389, 2143, 2600, 23255] }, { wall: 185051, ie: 2318 });
  ok(r.m === 38802 && r.beside === false, "Walmart FY2026: larger than the current portion they stay out, and the record is $6.6B short (known, said in the library)", r);
  r = read({ nonc: 5050, cur: 71, stb: 2465, OtherShortTermBorrowings: 4, gross: 5181, ladder: [2536, 332, 928, 500, 600, 2750] }, { wall: 21251, financial: true });
  ok(is(r, 7586, "withShortTerm") && r.beside === true, "CBRE FY2025: larger than the current portion, and the maturity table counts them (was $5,121M)", r);
  r = read({ nonc: 3498.4, total: 4795.8, cur: 353.8, stb: 943.5, gross: 4820.3, ladder: [1297.3, 415, 425, 955.6, 500, 1227.4] }, { wall: 16372.5, ie: 163.5 });
  ok(is(r, 4795.7, "withShortTerm"), "Genuine Parts FY2025: the same (was $3,852.2M)", r);
}

console.log("the debt-and-lease-obligations pair");
{
  let r = read({ cur: 6200, curAll: 9296, lNonc: 34241, lCur: 6234, ShortTermBankLoansAndNotesPayable: 3, ladder: [null, 2500, 1700, 1700, 5300, null] }, { wall: 182354, ie: 603 });
  ok(is(r, 40475, "leasePair"), "ExxonMobil FY2025: the part due after a year plus the part due within it (was $34,241M)", r);
  r = read({ total: 39172, curAll: 3533, lNonc: 35852, gross: 39459, ladder: [3528, 3254, 3057, 3150, 3105, 23366] }, { wall: 56936, ie: 1419 });
  ok(is(r, 39385, "leasePair") && r.holds === true, "Thermo Fisher FY2025: the current debt line stands in for the family's missing current tag (was $42,705M)", r);
  r = read({ curAll: 113.1, lNonc: 9998.7, OtherLongTermDebt: 54.4, ladder: [null, 1100, 1300, 1200, 1500, 4900] }, { wall: 42030.5, ie: 303.4 });
  ok(is(r, 10111.8, "leasePair"), "Accenture FY2026: the same, with no witness asked (was $9,998.7M)", r);
  r = read({ curAll: 6, lNonc: 2773, ladder: [6, 0, 61, 176, 411, 2131] }, { wall: 11850, ie: 158 });
  ok(is(r, 2779, "leasePair"), "Macy's FY2025 (was $2,773M)", r);
  r = read({ total: 2027.7, cur: 50.6, lNonc: 2011.7, lCur: 70.6, lTotal: 2031.7, gross: 2027.7, ladder: [17.5, 314.6, 17.5, 17.5, 17.5, 1643] }, { wall: 8111.8, ie: 71 });
  ok(is(r, 2031.7, "aggregate") && r.holds === true, "Burlington FY2026: where the family's own total is tagged, it stands (was $2,078.3M)", r);
  r = read({ nonc: 1327.1, total: 1500, cur: 134.6, stb: 158, lNonc: 1461.7, lCur: 134.6, rolling: [134.6, 131.7, 196.7, 157, 212, 633.3] }, { wall: 2396.3, ie: 72.5 });
  ok(is(r, 1461.7, "pair"), "Chesapeake Utilities FY2025: a \"noncurrent\" tag that equals noncurrent plus current to the dollar is the total, and the current part is not added again", r);
  r = read({ nonc: 22031, total: 24472, cur: 2623, curAll: 2623, lNonc: 24654, lCur: 2623, ladder: [2568, 2001, 2360, 1485, 1860, 14198] }, { wall: 61751, ie: 701 });
  ok(is(r, 24654, "pair"), "United Parcel Service FY2020: the same identity", r);
  r = read({ nonc: 21680, cur: 2973, lNonc: 25203, lCur: 3453, gross: 24837 }, { wall: 61408, ie: 1629 });
  ok(is(r, 28656, "leasePair"), "United Airlines FY2024: finance leases fill the gap to gross principal, and a near match is no identity (was $25,203M)", r);
}

console.log("the debt note's totals, where the lines read well short");
{
  let r = read({ nonc: 49.7, total: 71.9, ladder: [4.8, 5.4, 10.2, 26.5, 24.9, null] }, { wall: 626, ie: 62 });
  ok(is(r, 71.9, "total"), "uniQure FY2025: a noncurrent line, no current line, the total above it (was $49.7M)", r);
  r = read({ nonc: 993.1, total: 1174.4, stb: 14.7, ladder: [38.8, 38.8, 38.8, 38.8, 1019.4, null] }, { wall: 9182.1, ie: 41.5 });
  ok(is(r, 1174.4, "total"), "Roblox FY2025: the maturity table repeats the total (was $993.1M)", r);
  r = read({ nonc: 256.2, total: 368, cur: 5.4, LongTermLineOfCredit: 105.5, gross: 262.5, ladder: [5.6, 22.5, 28.1, 311.8, null, null] }, { wall: 583 });
  ok(is(r, 368, "total"), "Helios FY2025: the gap between the lines and the total is its revolver, tagged as a line of its own (was $261.6M)", r);
  r = read({ nonc: 316.4, total: 671.3, cur: 19, gross: 671.3, ladder: [19, 20, 512.2, 120.1, null, null] }, { wall: 1360.9, ie: 90.5 });
  ok(is(r, 671.3, "total"), "Wheels Up FY2025: with a current line tagged, lines under 80% of the total give way to it (was $335.4M)", r);
  r = read({ nonc: 1.7, total: 152.4, cur: 0 }, { wall: 602.6, ie: 26.5 });
  ok(is(r, 152.4, "total"), "Rocket Lab FY2025 (was $1.7M)", r);
  r = read({ nonc: 947.4, total: 1410, whole: 1407.4, gross: 1400, ladder: [460, 0, 50, 300, 200, 400] }, { wall: 2515.3, ie: 69.5 });
  ok(is(r, 1407.4, "aggregate"), "Waters FY2025: its own whole-debt total within 5% of LongTermDebt stands", r);
  r = read({ nonc: 5756, total: 9685, cur: 550, ladder: [828, 1004, 831, 930, 190, 5902] }, { wall: 21478, ie: 260 });
  ok(is(r, 6306, "pair") && r.table === null && r.steps === null, "Willis Towers Watson FY2025: a table that opens on $828M against a $550M current portion lists interest, so its $9.7B is not heard, nor kept", r);
  r = read({ nonc: 335, total: 620, ladder: [1.6, 1.6, 2.3, 9.7, 0, 319.8] }, { wall: 21121.6, financial: true });
  ok(is(r, 335, "pair") && r.table === 335, "Simmons First FY2025: a full table that repeats the lines and not the total", r);

  r = read({ nonc: 246.4, cur: 41.2, gross: 999, ladder: [38, 158.6, 13.1, 13.1, 13.1, 763.1] }, { wall: 2084.2, ie: 45.6 });
  ok(is(r, 999, "gross") && r.table === 999, "Cytokinetics FY2025: the lines under 80% of the note's gross principal (was $287.6M)", r);
  r = read({ gross: 5267, ladder: [333, 701, 701, 1, 1002, 2529] }, { wall: 10995, ie: 461 });
  ok(is(r, 5267, "gross"), "Amrize FY2025: no debt line at all, the note's principal (was none)", r);
  r = read({ nonc: 14665, total: 21373, cur: 6708, gross: 21615, ladder: [6708, 4298, 2393, 1769, 2109, 4338] }, { wall: 45967, ie: 1148 });
  ok(is(r, 21373, "pair") && r.gross === 21615 && r.table === 21615, "CoreWeave FY2025: lines within 80% of gross principal stand, and both witnesses are kept beside them", r);
  r = read({ SeniorNotes: 784.9, gross: 14024.8, ladder: [1862.2, 4291.3, 1585.7, 2349.2, 3235.8, 700.6] }, { wall: 16498.6, financial: true });
  ok(is(r, 14024.8, "gross"), "Blackstone Mortgage Trust FY2025: a REIT's gross principal is read where its maturity table repeats it (was $784.9M)", r);
  r = read({ nonc: 19768, curAll: 962, gross: 36356 }, { wall: 738914, financial: true });
  ok(is(r, 20730, "pair") && r.gross === 36356, "Prudential, 2026-09-30: an insurer's gross principal with no table behind it is not (it would read $36.4B)", r);
  ok(is(read({ nonc: 19768, curAll: 962, gross: 36356 }, { wall: 738914 }), 36356, "gross"), "(the same bag read as an operating company's is)");
}

console.log("a lone instrument tag, read only where nothing else is tagged");
{
  let r = read({ LongTermNotesAndLoans: 393.1 }, { wall: 686.2, ie: 12.2 });
  ok(is(r, 393.1, "single"), "Immunocore FY2025: one issue of notes, an interest bill in proportion (was none)", r);
  ok(read({ LongTermNotesAndLoans: 393.1 }, { wall: 686.2, ie: 12.2, financial: true }).m === null, "(not read for a bank, insurer, broker or REIT)");
  r = read({ LongTermLoansPayable: 18.9 }, { wall: 794.5, ie: 37.5 });
  ok(r.m === null && r.basis === null, "Babcock & Wilcox FY2025: $19M tagged against $38M of interest is not the company's debt, and stays unread", r);
  r = read({ NotesAndLoansPayable: 3554.2, ladder: [6.7, 458.7, 723.9, 717, 404.7, 1259.1] }, { wall: 3838.2, ie: 152.4, financial: true });
  ok(is(r, 3554.2, "single"), "Highwoods Properties FY2025: a REIT's lone tag the maturity table repeats (was none)", r);
  r = read({ NotesAndLoansPayable: 1693, ladder: [0.8, 301, 0.8, 660.4, 350, 390] }, { wall: 2779.4 });
  ok(is(r, 1693, "single"), "KB Home FY2025 (was none)", r);
  r = read({ stb: 200 }, { wall: 1387.8, ie: 6.8 });
  ok(is(r, 200, "single"), "Teradyne FY2025: short-term borrowings alone (was none)", r);
  r = read({ stb: 148.1, gross: 25 }, { wall: 14098.9, financial: true });
  ok(r.m === null, "NBT Bancorp FY2025: a bank's borrowings and an untabled note are not its debt figure", r);
  r = read({ nonc: 6049, curAll: 24, whole: 6073, SecuredLongTermDebt: 6049, LineOfCredit: 19259, OtherLongTermDebt: 45 }, { wall: 34386, ie: 422 });
  ok(is(r, 6073, "pair"), "Avis Budget FY2025: never beside a figure from the lines, where it is only the larger part ($19.3B of vehicle debt is not read; known)", r);
  r = read({ SecuredDebt: 249.1, SeniorNotes: 1741.5, LineOfCredit: 2326.2, LoansPayable: 896.4, ladder: [257.9, 507.9, 411.2, 13.4, 1061, null] }, { wall: 6233.8 });
  ok(is(r, 1741.5, "aggregate") && r.table === 2251.4, "Toll Brothers FY2025: its LineOfCredit tag is the unused room on the revolver, and is not read", r);
  r = read({ ladder: [5, 405, 400, 301, 651, null] }, { wall: 10254 });
  ok(r.m === null && r.table === 1762 && r.steps === 5, "Textron FY2025: a maturity table with no debt line gives no figure, only the witness", r);
}

console.log("the wall of total liabilities");
{
  let r = read({ nonc: 18527, total: 18534, cur: 7, stb: 213, ladder: [7000, 753000, 2400, 1300, 1500, 12500] }, { wall: 39764, ie: 546 });
  ok(is(r, 18534, "pair") && r.table === null, "Abbott FY2020: a maturity table that sums to $777.7B is tagged in the wrong units, and is not heard", r);
  r = read({ gross: 5267, ladder: [333, 701, 701, 1, 1002, 2529] });
  ok(r.m === null && r.gross === null && r.table === null, "Amrize's bag with no balance sheet beside it (constructed): nothing from the note is read without a wall", r);
  ok(read({ LongTermNotesAndLoans: 393.1 }).m === null, "nor a lone tag (constructed)");
  ok(liabilitiesWall({ totalLiabilities: 900 }) === 900 && liabilitiesWall({ totalAssets: 1000, stockholdersEquity: 300 }) === 700 && liabilitiesWall({ totalAssets: 1000, stockholdersEquity: -200 }) === 1200, "the wall: total liabilities, else total assets less equity");
  ok(liabilitiesWall({ totalAssets: 1000 }) === null && liabilitiesWall({}) === null && liabilitiesWall() === null, "and none where neither can be formed");
  r = debtAt({});
  ok(r.debt === null && r.basis === null && r.holdsCurrent === null && debtAt(null).debt === null && debtAt(undefined, {}).debt === null, "nothing tagged, or no bag: no figure");
  ok(read({ nonc: 0 }).m === 0, "a debt line filed at zero is a figure, zero (constructed)");
  ok(DEBT_TAGS.length === new Set(DEBT_TAGS).size && [...Object.values(KEY), ...DEBT_LADDER, ...DEBT_LADDER_ROLLING].every((t) => DEBT_TAGS.includes(t)), "every tag the reading looks at is listed once for the caller");
}

console.log("the trailing balance date");
{
  const at = (o) => bag(o);
  // yearEnd is the 10-K's bag, which the year is read from; tied is the same date as every later
  // filing restates it, which is what stands behind a quarter (the 10-K's bag where not given).
  const trail = ({ date, yearEnd, tied = yearEnd, yearOpt, wall, ie = null, ...rest }) => {
    const y = debtAt(bag(yearEnd), opts(yearOpt));
    const r = trailingDebt({ atDate: at(date), atYearEnd: bag(tied), year: y, liabilities: wall * M, interestExpense: ie != null ? ie * M : null, financial: yearOpt.financial === true, ...rest });
    return { m: m1(r.debt), basis: r.basis, standIn: r.standIn, yearM: m1(y.debt) };
  };
  let r = trail({ date: {}, yearEnd: { nonc: 30696, stb: 5514, LineOfCredit: 771, ladder: [7120, 8920, 7747, 3112, 1261, null] }, yearOpt: { wall: 77267 }, wall: 85361 });
  ok(r.m === 36210 && r.standIn === true, "Caterpillar, 2026-09-30: its 10-Q tags none of it, and the year's reading stands in whole (was $30,696M)", r);
  r = trail({ date: { total: 45606, curAll: 4569, lNonc: 41351 }, yearEnd: { total: 53848, curAll: 8461, lNonc: 45637, whole: 54098, ladder: [8351, 4403, 2739, 2508, 5274, null] }, yearOpt: { wall: 162778, ie: 2771 }, wall: 164177, ie: 2448 });
  ok(r.m === 45920 && r.standIn === false, "Boeing, 2026-09-30: the quarter's own lines, not the year end's whole-debt total beside them (was $54,098M)", r);
  r = trail({ date: { nonc: 35799, stb: 8852 }, yearEnd: { nonc: 39438, total: 41438, cur: 2000, curAll: 8500, stb: 8495, ladder: [2000, 3216, 3128, 2153, 2689, 28252] }, yearOpt: { wall: 117666, ie: 971 }, wall: 115896, ie: 984 });
  ok(r.m === 44651 && r.basis === "pair", "Johnson & Johnson, 2026-09-27: the borrowings line was the whole current line at the year end, so it speaks for it now (was $37,799M)", r);
  r = trail({ date: { nonc: 22476, stb: 0, OtherLongTermDebtNoncurrent: 20679 }, yearEnd: { nonc: 20566, total: 20566, curAll: 2414, stb: 500, OtherLongTermDebtNoncurrent: 19902 }, yearOpt: { wall: 35381, ie: 903 }, wall: 36388, ie: 944 });
  ok(r.m === 24890, "CenterPoint, 2026-03-31: borrowings tagged at zero do not erase the year end's current portion", r);
  r = trail({ date: { nonc: 5710, cur: 69, stb: 2135, OtherShortTermBorrowings: 4, gross: 5847 }, yearEnd: { nonc: 5050, cur: 71, stb: 2465, OtherShortTermBorrowings: 4, gross: 5181, ladder: [2536, 332, 928, 500, 600, 2750] }, yearOpt: { wall: 21251, financial: true }, wall: 21852, ie: 101.1 });
  ok(r.m === 7914 && r.yearM === 7586, "CBRE, 2026-09-30: what the year's table settled about its short-term borrowings carries to the quarter (was $5,779M)", r);
  r = trail({ date: { nonc: 4492.6, total: 4690.5, cur: 197.8, stb: 436, lNonc: 4492.6 }, yearEnd: { stb: 218.5, lNonc: 4681.2, lCur: 503.3, whole: 5184.5, ladder: [500, 193.6, 850, 300, 850, 2450] }, tied: { nonc: 4681.2, total: 5184.5, cur: 503.3, stb: 218.5, lNonc: 4681.2, lCur: 503.3, whole: 5184.5, ladder: [500, 193.6, 850, 300, 850, 2450] }, yearOpt: { wall: 9104.5, ie: 224.8 }, wall: 9017.1, ie: 221.4 });
  ok(r.m === 5126.4, "Hershey, 2026-09-27: the same, and the year end's whole-debt total is not left beside the quarter's own lines (was $5,184.5M)", r);
  r = trail({ date: { nonc: 244.3, cur: 174.4 }, yearEnd: { nonc: 246.4, cur: 41.2, gross: 999, ladder: [38, 158.6, 13.1, 13.1, 13.1, 763.1] }, yearOpt: { wall: 2084.2, ie: 45.6 }, wall: 2146, ie: 45.6 });
  ok(r.m === 999 && r.standIn === true, "Cytokinetics, 2026-09-30: the year on gross principal, the quarter's lines below it, so the year's figure stands in (was $418.7M)", r);
  r = trail({ date: { gross: 47505, ladder: [10974, 5479, 4727, 4247, null, null] }, yearEnd: { nonc: 14665, total: 21373, cur: 6708, gross: 21615, ladder: [6708, 4298, 2393, 1769, 2109, 4338] }, yearOpt: { wall: 45967, ie: 1148 }, wall: 87456 });
  ok(r.m === 47505 && r.basis === "gross" && r.standIn === false, "CoreWeave, 2026-09-30: the quarter's own gross principal against the year end's lines (was $21,373M)", r);
  r = trail({ date: { nonc: 19768, curAll: 962, gross: 36356 }, yearEnd: { nonc: 18856, curAll: 1443, ladder: [null, 63, 667, 95, 750, 17281] }, tied: { nonc: 18856, curAll: 1443, gross: 34600, ladder: [null, 63, 667, 95, 750, 17281] }, yearOpt: { wall: 738159, financial: true }, wall: 738914, ie: 2030 });
  ok(r.m === 20730, "Prudential, 2026-09-30: stays on its lines", r);
  r = trail({ date: { stb: 0 }, yearEnd: { stb: 200 }, yearOpt: { wall: 1387.8, ie: 6.8 }, wall: 1712.2, ie: 10.9 });
  ok(r.m === null && r.standIn === false && r.yearM === 200, "Teradyne, 2026-09-27: the year's lone tag filed at zero is a line repaid, no figure and not last year's $200M", r);
  r = trail({ date: { LineOfCredit: 0 }, yearEnd: { LineOfCredit: 0, OtherLongTermDebt: 52.1, ladder: [276.9, 0, 400, 0, 300, 0] }, yearOpt: { wall: 1610.9 }, wall: 1607.6, ie: -20 });
  ok(r.m === 52.1 && r.standIn === true, "M/I Homes, 2026-09-30: an unused credit line at zero is not the note repaid, and the year's figure stands in", r);
  r = trail({ date: { NotesAndLoansPayable: 2109.1, ladder: [301.1, 0.8, 660.4, 350, null, null] }, yearEnd: { NotesAndLoansPayable: 1693, ladder: [0.8, 301, 0.8, 660.4, 350, 390] }, yearOpt: { wall: 2779.4 }, wall: 3167.6, ie: 0 });
  ok(r.m === 2109.1 && r.basis === "single" && r.standIn === false, "KB Home, 2026-08-31: the quarter's own lone tag (was none)", r);
  r = trail({ date: { total: 6765, curAll: 1339, stb: 349, lNonc: 6030, lCur: 990, whole: 7020, NotesPayable: 5423, gross: 6799 }, yearEnd: { total: 5431, curAll: 870, stb: 506, lNonc: 5328, lCur: 364, whole: 5692, NotesPayable: 4391, gross: 5457, ladder: [1183, 1035, 802, 864, 506, null] }, yearOpt: { wall: 14805, ie: 445 }, wall: 15706, ie: 415 });
  ok(r.m === 7369 && r.basis === "leasePair", "Goodyear, 2026-09-30: the quarter's three lines (was $8,104M)", r);
  r = trail({ date: { total: 14169, stb: 2424, lNonc: 10386, lCur: 3783 }, yearEnd: { total: 29046, stb: 5893, lNonc: 27141, lCur: 1546, combined: 28687, ladder: [1546, 6731, 1588, 2002, 2830, 14349] }, tied: { total: 28678, stb: 5893, lNonc: 27137, lCur: 1541, combined: 28687, ladder: [1546, 6731, 1588, 2002, 2830, 14349] }, yearOpt: { wall: 59777, ie: 1344 }, wall: 30681, ie: 1208 });
  ok(r.m === 16593, "Honeywell, 2026-09-30: the quarter's total and its commercial paper, after the spin-off (was $28,687M, the year end's combined total)", r);

  r = trail({ date: { cur: 789, gross: 791 }, yearEnd: { nonc: 0, total: 1052, cur: 1052, gross: 1060 }, yearOpt: { wall: 4997, ie: 165 }, wall: 4891, ie: 117 });
  ok(r.m === 789 && r.standIn === false && r.yearM === 1052, "Western Digital, 2026-10-02: the 10-Q's current line, and not last year's LongTermDebt beside it (a pay-down is not a shortfall)", r);
  r = trail({ date: { cur: 0 }, yearEnd: { nonc: 0, total: 22.7, cur: 22.5, gross: 102, ladder: [22.7, null, null, null, null, null] }, yearOpt: { wall: 86, ie: 6.6 }, wall: 56.2, ie: 2 });
  ok(r.m === 0 && r.yearM === 22.5, "Puma Biotechnology, 2026-09-30: a loan repaid reads zero", r);
  r = trail({ date: { cur: 3 }, yearEnd: { nonc: 49.7, total: 71.9, ladder: [4.8, 5.4, 10.2, 26.5, 24.9, null] }, yearOpt: { wall: 626, ie: 62 }, wall: 646, ie: 62 });
  ok(r.m === 71.9 && r.yearM === 71.9 && r.basis === "total", "uniQure's year, read as its LongTermDebt, behind a quarter that tags only a current line (constructed): the total still follows", r);

  // Equinix: the year on gross principal, the quarter tags LongTermDebt; its years settle the convention.
  const eqixYear = debtAt(bag({ cur: 1299, LongTermLoansPayable: 686, gross: 19062, ladder: [1317, 1764, 1433, 2211, 2739, 9598] }), opts({ wall: 25963, ie: 527, financial: true }));
  const eqix = trailingDebt({
    atDate: bag({ total: 22839, SeniorLongTermNotes: 20963, LongTermLoansPayable: 13, NotesAndLoansPayable: 19, LongTermNotesAndLoans: 13, ladder: [1072, 1414, 3025, 3199, null, null] }),
    atYearEnd: bag({ cur: 1299, SeniorLongTermNotes: 16910, LongTermLoansPayable: 686, NotesAndLoansPayable: 703, LongTermNotesAndLoans: 686, gross: 19062, ladder: [1317, 1764, 1433, 2211, 2739, 9598] }),
    year: eqixYear, liabilities: 29892 * M, interestExpense: 604 * M, financial: true, holdsCurrent: true,
  });
  ok(m1(eqixYear.debt) === 19062 && m1(eqix.debt) === 22839 && eqix.basis === "total" && eqix.standIn === false, "Equinix, 2026-09-30: a quarter that reads above the year's gross principal stands on its own total, by the filer's convention (was $24,138M)", [m1(eqix.debt), eqix.basis]);
  const none = trailingDebt();
  ok(none.debt === null && none.standIn === true && trailingDebt({ atDate: bag({ LongTermNotesAndLoans: 393.1 }), liabilities: 686.2 * M, financial: true }).debt === null, "no year behind it and nothing readable: no figure");
}

console.log("the pages' rule: the debt line against the filing's own maturity table");
{
  const co = (fy, periodEnd, sic, lines) => ({ ticker: "T", sic, fy, periodEnd, currency: "USD", lines: Object.fromEntries(Object.entries(lines).map(([k, x]) => [k, x == null ? null : x * M])), get history() { return [{ fy, lines: this.lines }]; } });
  const deere = co(2026, "2026-11-01", "3523", { revenue: 47704, operatingIncome: 6397, netIncome: 4860, incomeTaxExpense: 1584, stockholdersEquity: 28248, cashAndEquivalents: 7211, totalAssets: 105568, totalDebt: 15102, debtMaturities: 39359, interestExpense: 2849 });
  ok(debtShortOfMaturities(deere.lines) === true, "Deere FY2026: $15.1B on the lines, $39.4B in the first five years of its table");
  const cv = debtCaveat(deere);
  ok(debtReliable(deere.lines, deere) === false && debtTrusted(deere) === false && roicOfRecord(deere.lines, deere) === null && roic(deere).value === "—" && roic(deere).label === "Debt line short of maturities" && leaseAdjustedRecord(deere) === null, "the record's debt line is then not trusted on any surface");
  ok(cv?.unrecorded === true && cv.label === "Debt line short of maturities" && cv.fact === "the FY2026 debt note lists $39.4B of principal coming due and the record's debt line reads $15.1B", "and is said in the record's own figures", cv);
  const cp = cashPosition(deere);
  ok(cp.value === "—" && cp.label === "Debt line short of maturities" && cp.note === "The FY2026 debt note lists $39.4B of principal coming due and the record's debt line reads $15.1B, so net cash or net debt is withheld.", "the net cash tile withholds, and says why", cp);
  ok(entryFacts(deere).posture === "net position not read (debt line short of the filing's maturity table)", "and so does the entry block", entryFacts(deere).posture);

  // The trailing twelve months carry no table: the latest year's stands for them. Deere's trailing
  // lines are its fiscal year's (the same balance date), so they fail with it.
  const deereT = { ...deere, lines: deere.lines, ttm: { asOf: "2026-11-01", isFY: true, lines: Object.fromEntries(Object.entries(deere.lines).filter(([k]) => k !== "debtMaturities")) } };
  ok(debtReliable(deereT.ttm.lines, deereT) === false && debtReliable({ ...deereT.ttm.lines }) === true, "the trailing lines behind a year that fell short of its table are not trusted either");
  ok(debtReliable({ ...deereT.ttm.lines, totalDebt: 39000 * M }, deereT) === true && debtReliable(Object.assign(deereT.ttm.lines, { totalDebt: 39000 * M }), deereT) === true, "unless the trailing line has since risen to that table (constructed)");
  deereT.ttm.lines.totalDebt = deere.lines.totalDebt;
  // Deere's debt line for FY2023 to FY2026; the cash flow lines around it are constructed.
  const deereYears = [[2023, 8589, 1298, 17939], [2024, 9231, 1640, 13533], [2025, 7459, 1360, 13796], [2026, 7459, 1360, 15102]];
  const deereH = { ...deereT, history: deereYears.map(([fy, cashFromOps, capex, totalDebt]) => ({ fy, lines: { cashFromOps: cashFromOps * M, capex: capex * M, totalDebt: totalDebt * M, cashAndEquivalents: 7000 * M } })) };
  const capD = capitalHistory(deereH);
  ok(capD != null && capD.debtChange === null && capD.debtStart === null && capD.debtEnd === null, "and the capital history tells no change in a debt line it cannot trust (the cash flow lines constructed)", capD && [capD.debtChange, capD.debtStart]);
  const paid = co(2025, "2025-12-31", "3559", { revenue: 5000, operatingIncome: 600, netIncome: 400, incomeTaxExpense: 100, stockholdersEquity: 3000, cashAndEquivalents: 300, totalAssets: 6000, totalDebt: 1000, debtMaturities: 1000, interestExpense: 50 });
  const paidT = { ...paid, lines: paid.lines, ttm: { asOf: "2026-09-30", lines: { ...paid.lines, totalDebt: 500 * M, debtMaturities: undefined } } };
  ok(debtReliable(paidT.ttm.lines, paidT) === true && debtTrusted(paidT) === true, "a loan half repaid since a year end that matched its table is not short of anything (constructed)");

  // The surfaces that print a later debt figure on its own withhold it on the table alone. Dillard's
  // year to 2026-01-31: $225.7M on the lines, $321.8M in its table; its quarter to 2026-10-31 reads
  // $145.7M, and the current position printed "Debt incl. operating leases $179M".
  const dds = co(2026, "2026-01-31", "5311", { totalAssets: 3505.023, totalDebt: 225.674, debtMaturities: 321.8, interestExpense: 40.982 });
  ok(debtStillShort(dds, 145.742 * M) === true && debtStillShort(dds, 321.8 * M) === false && debtStillShort(paid, 500 * M) === false, "Dillard's quarter is still short of its year's table; a figure risen to it (constructed), or any figure behind a year that matched its table, is not");
  // The $100M interest rule rejects GE Aerospace's and Vistance Networks' trailing lines ($12.5B of
  // trailing interest beside $19.3B of debt; $686.9M beside debt repaid to nil), and their changes in
  // debt still stand: neither year is short of a table. Debt lines and trailing interest are the
  // records' (GE's first and last years, Vistance's all ten); the cash flow lines are constructed.
  const histOf = (debts) => debts.map(([fy, totalDebt]) => ({ fy, lines: { cashFromOps: 5000 * M, capex: 1000 * M, totalDebt: totalDebt * M, cashAndEquivalents: 3000 * M } }));
  const ge = { ticker: "T", sic: "3600", fy: 2025, periodEnd: "2025-12-31", currency: "USD", history: histOf([[2016, 136210], [2017, 134591], [2023, 20862], [2024, 19273], [2025, 20494]]), ttm: { asOf: "2026-09-30", lines: { totalDebt: 19326 * M, interestExpense: 12508 * M, cashAndEquivalents: 3000 * M } } };
  ge.lines = ge.history.at(-1).lines;
  const capG = capitalHistory(ge);
  ok(debtTrusted(ge) === false && capG?.debtChange === (19326 - 136210) * M && capG.debtEnd === 19326 * M, "GE Aerospace: debt fell $116.9B over the record, told although the trailing interest bill fails the $100M rule", capG && [capG.debtChange, capG.debtEnd]);
  const visn = { ticker: "T", sic: "3663", fy: 2025, periodEnd: "2025-12-31", currency: "USD", history: histOf([[2016, 4549.51], [2019, 9832.4], [2024, 9238.4], [2025, 7260.2]]), ttm: { asOf: "2026-09-30", lines: { totalDebt: 0, interestExpense: 686.9 * M, cashAndEquivalents: 683.1 * M } } };
  visn.lines = visn.history.at(-1).lines;
  const capV = capitalHistory(visn);
  ok(debtTrusted(visn) === false && capV?.debtEnd === 0 && Math.round(capV.debtChange / M) === -4550, "Vistance Networks: debt repaid to nil, told the same way", capV && [capV.debtChange, capV.debtEnd]);

  const textron = co(2025, "2026-01-03", "3720", { revenue: 14799, operatingIncome: 1135, netIncome: 921, incomeTaxExpense: 214, cashAndEquivalents: 2025, totalAssets: 18129, totalDebt: null, debtMaturities: 1762 });
  const cvT = debtCaveat(textron);
  ok(cvT?.label === "Debt unknown, not none" && cvT.fact === "the FY2025 debt note lists $1.8B of principal coming due and the record holds no debt figure for the year" && cashPosition(textron).label === "Debt unknown, not none", "Textron FY2025: a table beside no debt figure is debt unknown, not none", cvT);
  ok(entryFacts(textron).posture === "net position not read (debt maturities filed, no debt figure on record)", "its entry block", entryFacts(textron).posture);

  const mho = co(2025, "2025-12-31", "1531", { revenue: 4417.8, operatingIncome: 506.6, netIncome: 402.9, incomeTaxExpense: 123.6, stockholdersEquity: 3166.2, cashAndEquivalents: 689.2, totalAssets: 4777.1, totalDebt: 52.1, debtMaturities: 976.9 });
  ok(debtShortOfMaturities(mho.lines) === true && debtCaveat(mho)?.label === "Debt line short of maturities", "M/I Homes FY2025: one $52M note beside $977M of maturities");
  const toll = co(2025, "2025-10-31", "1531", { revenue: 10966.7, operatingIncome: 1720.6, netIncome: 1346.5, incomeTaxExpense: 444.9, stockholdersEquity: 8270.7, cashAndEquivalents: 1259, totalAssets: 14519.9, totalDebt: 1741.5, debtMaturities: 2251.4 });
  ok(debtShortOfMaturities(toll.lines) === true, "Toll Brothers FY2025: senior notes alone on the lines, $2.25B in the table");

  // The latest year only. Werner Enterprises' FY2018 and FY2019 lines sit $75M under those years'
  // tables; its FY2025 line equals its table.
  const wernerYear = (fy, o) => ({ fy, lines: Object.fromEntries(Object.entries(o).map(([k, x]) => [k, x * M])) });
  const werner = { ticker: "T", sic: "4213", fy: 2025, periodEnd: "2025-12-31", currency: "USD", history: [
    wernerYear(2018, { revenue: 2457.9, operatingIncome: 224.2, netIncome: 168.1, incomeTaxExpense: 55.7, stockholdersEquity: 1264.8, cashAndEquivalents: 33.9, totalAssets: 2083.5, totalDebt: 50, debtMaturities: 125, interestExpense: 2.7 }),
    wernerYear(2019, { revenue: 2463.7, operatingIncome: 225.5, netIncome: 166.9, incomeTaxExpense: 55, stockholdersEquity: 1111, cashAndEquivalents: 26.4, totalAssets: 2143.9, totalDebt: 225, debtMaturities: 300, interestExpense: 6.9 }),
    wernerYear(2025, { revenue: 2974.4, operatingIncome: 11.7, netIncome: -14.4, incomeTaxExpense: 2.2, stockholdersEquity: 1362.9, cashAndEquivalents: 59.9, totalAssets: 2888.7, totalDebt: 752, debtMaturities: 752, interestExpense: 39.1 }),
  ] };
  werner.lines = werner.history[2].lines;
  ok(debtShortOfMaturities(werner.history[0].lines) === true && debtShortOfMaturities(werner.history[1].lines) === true && debtTrusted(werner) === true && debtCaveat(werner) === null, "Werner: two earlier years short of their tables do not unseat the record");
  const w18 = roicValue(werner.history[0].lines), w19 = roicOfRecord(werner.history[1].lines, werner);
  ok(Math.round(w18 * 100) === 13 && Math.round(w19 * 100) === 13 && debtReliable(werner.history[0].lines, werner) === true, "and those years keep their 13% returns, on the line they have", [w18, w19]);

  const graco = co(2025, "2025-12-26", "3561", { revenue: 2236.6, operatingIncome: 624.8, netIncome: 521.8, incomeTaxExpense: 119.4, stockholdersEquity: 2653.9, cashAndEquivalents: 624.1, totalAssets: 3274.3, totalDebt: 1.6, debtMaturities: 24.7, interestExpense: 2.9 });
  ok(debtShortOfMaturities(graco.lines) === false && debtCaveat(graco) === null && debtTrusted(graco) === true && cashPosition(graco).value !== "—", "Graco FY2025: $25M of maturities against a $2M line and $3.3B of assets leaves its net cash in no doubt");
  const hp = co(2026, "2026-10-31", "3570", { revenue: 77895, operatingIncome: 2219, netIncome: 57, incomeTaxExpense: 300, stockholdersEquity: 24800, cashAndEquivalents: 5773, totalAssets: 85716, totalDebt: 18843, debtMaturities: 18136, interestExpense: 1079 });
  ok(debtShortOfMaturities(hp.lines) === false && debtCaveat(hp) === null, "a debt line the table agrees with reads as it did (Hewlett Packard Enterprise's debt figures)");
  ok(debtShortOfMaturities({ totalDebt: 1000 * M, debtMaturities: 1250 * M }) === false && debtShortOfMaturities({ totalDebt: 1000 * M, debtMaturities: 1251 * M }) === true, "the line is a quarter above, exactly (constructed)");
  ok(debtShortOfMaturities({ totalDebt: null, debtMaturities: 0.9 * M }) === false && debtShortOfMaturities({ totalDebt: 500 * M }) === false && debtShortOfMaturities({ totalDebt: 500 * M, debtMaturities: null }) === false && debtShortOfMaturities(null) === false, "under $1M of maturities, or no table, says nothing (constructed)");
  ok(debtShortOfMaturities({ totalDebt: 0, debtMaturities: 300 * M }) === true && debtShortOfMaturities({ totalDebt: 0, debtMaturities: 300 * M, totalAssets: 40000 * M }) === false, "a table beside a debt line of zero, unless the principal is under 1% of total assets (constructed)");

  const bw = co(2025, "2025-12-31", "3443", { revenue: 5000, operatingIncome: 600, netIncome: 400, incomeTaxExpense: 100, cashAndEquivalents: 300, totalAssets: 660, totalDebt: null, interestExpense: 37.5 });
  ok(debtCaveat(bw)?.label === "Debt unknown, not none" && debtCaveat(bw).posture === "interest paid, no debt figure on record" && entryFacts(bw).posture === "net position not read (interest paid, no debt figure on record)", "the interest rule keeps its own wording (Babcock & Wilcox's $37.5M bill; the other lines constructed)", debtCaveat(bw));
}

console.log("Current Position totals the quarter's debt as the record does");
{
  // Advanced Energy's notes, tagged under both chain lines (the other lines constructed).
  const lines = { revenue: 1000 * M, costOfRevenue: 400 * M, totalDebt: 567.5 * M, interestExpense: 16.7 * M };
  const balance = { currentAssets: 900 * M, currentLiabilities: 800 * M, cash: 300 * M, currentDebt: 567.5 * M, longTermDebt: 567.5 * M, totalLiabilities: 1175.2 * M };
  const co = (b) => ({ ticker: "T", sic: "3559", fy: 2025, periodEnd: "2025-12-31", lines, ttm: { asOf: "2026-09-30", lines: { ...lines } }, quarterly: { asOf: "2026-09-30", balance: b } });
  ok(currentPosition(co({ ...balance, totalDebt: 567.5 * M })).totalDebt === 567.5 * M, "the quarter's own total where the record carries one (the two chain lines sum to twice it)", currentPosition(co({ ...balance, totalDebt: 567.5 * M })).totalDebt);
  ok(currentPosition(co(balance)).totalDebt === 1135 * M, "a record from before the key existed sums the two lines, as it did");
  ok(currentPosition(co({ ...balance, totalDebt: null })).totalDebt === 567.5 * M, "a quarter whose total is unread falls to the trailing line on the same date");
}

console.log("the debt wall's date");
{
  // Western Digital: the schedule read from the FY2025 10-K beside the FY2026 record.
  const wall = { asOf: "2025-06-27", total: 4249 * M, schedule: [{ year: 2026, amount: 2226 * M }, { year: 2027, amount: 1523 * M }, { year: 2028, amount: 0 }, { year: 2029, amount: 500 * M }, { year: 2030, amount: 0 }] };
  ok(debtWallIsCurrent(wall, { periodEnd: "2026-07-03" }) === false, "Western Digital: last year's schedule beside this year's record is not current");
  ok(debtWallIsCurrent(wall, { periodEnd: "2025-06-27" }) === true && debtWallIsCurrent(wall, { periodEnd: "2025-07-04" }) === true, "the record's own year end, within a 53-week year's drift");
  ok(debtWallIsCurrent({ asOf: "2025-12-31" }, { periodEnd: "2024-12-31" }) === false, "nor a schedule a year ahead of its record");
  ok(debtWallIsCurrent({ total: 1 }, { periodEnd: "2026-07-03" }) === true && debtWallIsCurrent(wall, {}) === true && debtWallIsCurrent(null, null) === true, "an undated side leaves it as it was");
  // Plexus FY2026: the schedule's thousands read as millions, $209.0B beside $209M of debt.
  const plxs = { periodEnd: "2026-10-03", lines: { totalDebt: 209 * M } };
  const slip = { asOf: "2026-10-03", total: 209000 * M, schedule: [{ year: 2027, amount: 159000 * M }, { year: 2028, amount: 50000 * M }] };
  ok(debtWallUnitSlip(slip, plxs) === true && debtWallShown(slip, plxs) === false, "Plexus: a schedule a thousandfold off its record's debt is a unit slip, and is withheld");
  ok(debtWallUnitSlip({ ...slip, total: 209 * M }, plxs) === false && debtWallShown({ ...slip, total: 209 * M }, plxs) === true && debtWallUnitSlip({ total: 4 * M }, { lines: { totalDebt: 967 * M } }) === false, "the same schedule in its unit stands, and so does a partial table 1/228 of its line (American Healthcare REIT)");
  ok(debtWallUnitSlip({ ...slip, total: 0.209 * M }, plxs) === true && debtWallUnitSlip(slip, { lines: {} }) === false, "a thousandfold below is a slip too (constructed); with no debt line nothing is said");
  const page = readFileSync(new URL("../src/lib/fixedClaims.mjs", import.meta.url), "utf8");
  ok(page.includes("debtWallShown(own, company) ? own : debtWallShown(wall, company) ? wall : null;"), "the page withholds a schedule that is not current");
  const audit = readFileSync(new URL("./auditBelievability.mjs", import.meta.url), "utf8");
  ok(audit.includes("debtWallShown(dm, c)"), "and the audit tests only the schedule the page renders");
}

if (fails) { console.error(`\n❌ debtTest: ${fails} failure(s)`); process.exit(1); }
console.log("\n✅ debtTest passed");
