// Offline test for scripts/revenueRead.mjs. Figures are the companies' own, in millions.
import { contractIsPart, narrowRevenue, otherIncomeYears, totalCloses, foreignRevenueTags, RULED, RULED_TOTAL } from "./revenueRead.mjs";
import { IDENTITY_FROZEN } from "./fetchFundamentals.mjs";

let pass = 0, fail = 0;
const check = (name, ok, got) => { console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

// { Tag: { 2024: 10, 2025: [10, "2027-02-01"] } } as company facts, a pair being [value, filed].
const series = (years, form, unit) => ({ units: { [unit]: Object.entries(years).map(([y, v]) => {
  const [val, filed] = Array.isArray(v) ? v : [v, `${+y + 1}-02-01`];
  return { val: val * 1e6, start: `${y}-01-01`, end: `${y}-12-31`, form, filed };
}) } });
const us = (tags, cik = 1) => ({ cik, facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([t, y]) => [t, series(y, "10-K", "USD")])) } });
const abroad = (ifrs, gaap = {}, unit = "USD") => ({ facts: {
  "ifrs-full": Object.fromEntries(Object.entries(ifrs).map(([t, y]) => [t, series(y, "20-F", unit)])),
  "us-gaap": Object.fromEntries(Object.entries(gaap).map(([t, y]) => [t, series(y, "20-F", unit)])),
} });
const C = "RevenueFromContractWithCustomerExcludingAssessedTax", INC = "RevenueFromContractWithCustomerIncludingAssessedTax";

// ---- the contract element as a part
const herc = { [C]: { 2023: 600, 2024: 592, 2025: 862 }, Revenues: { 2023: 3282, 2024: 3568, 2025: 4376 }, OperatingLeaseLeaseIncome: { 2023: 2682, 2024: 2976, 2025: 3514 } };
check("Herc: contract plus rent makes the total", contractIsPart(us(herc)));
check("the same under the element that includes tax", contractIsPart(us({ ...herc, [C]: {}, [INC]: herc[C] })));
check("Circle: contract is under half the total", contractIsPart(us({ [C]: { 2023: 20, 2024: 15, 2025: 110 }, Revenues: { 2023: 1450, 2024: 1676, 2025: 2747 } })));
check("excise in the total is not revenue", !contractIsPart(us({ [C]: { 2024: 40, 2025: 40 }, Revenues: { 2024: 100, 2025: 100 }, ExciseAndSalesTaxes: { 2024: 60, 2025: 60 } })));
check("Chevron: an unexplained gap is left alone", !contractIsPart(us({ [C]: { 2024: 193414, 2025: 184432 }, Revenues: { 2024: 202792, 2025: 189031 } })));
check("Occidental: one proven year in four moves nothing", !contractIsPart(us({ [C]: { 2018: 15560, 2019: 19192, 2020: 17130, 2022: 36234 }, Revenues: { 2018: 17824, 2019: 20911, 2020: 17809, 2022: 36634 }, OperatingLeaseLeaseIncome: { 2022: 400 } })));
check("IonQ: one stray total is not a pattern", !contractIsPart(us({ [C]: { 2021: 2, 2022: 11 }, Revenues: { 2021: 2, 2022: 1235 } })));
check("Crane NXT: a year restated on one element only is no proof", !contractIsPart(us({ [C]: { 2021: [1345, "2024-02-01"], 2022: [1340, "2024-02-01"] }, Revenues: { 2021: [3408, "2023-02-01"], 2022: [3375, "2023-02-01"] } })));
check("the two agree: nothing to choose", !contractIsPart(us({ [C]: { 2025: 100 }, Revenues: { 2025: 100 } })));
check("no facts at all", !contractIsPart({}) && !contractIsPart(null));

// ---- the owner's rulings hold whatever the arithmetic says
const conoco = us({
  [C]: { 2018: 36417, 2019: 32567, 2020: 13662, 2025: 51824 }, Revenues: { 2018: 38727, 2019: 36670, 2020: 18784, 2025: 58944 },
  IncomeLossFromEquityMethodInvestments: { 2018: 1074, 2019: 779, 2020: 432, 2025: 1335 }, OtherNonoperatingIncomeExpense: { 2018: 173, 2019: 1358, 2020: -13, 2025: -20 },
  GainLossOnSaleOfPropertyPlantEquipment: { 2018: 1063, 2019: 1966, 2020: 549, 2025: 731 },
}, 1163165);
check("ConocoPhillips reads the statement's total, as ruled", contractIsPart(conoco));
check("its 2018 and 2019 totals held other income, so sales stand there", JSON.stringify(otherIncomeYears(conoco)) === JSON.stringify({ "2018-12-31": 36417e6, "2019-12-31": 32567e6 }), otherIncomeYears(conoco));
check("MPLX stays as ruled", !contractIsPart(us(herc, 1552000)));
check("the ruled list is the same in both files", [...RULED.values(), ...RULED_TOTAL.values()].sort().join() === [...IDENTITY_FROZEN].sort().join(), [...RULED.values()]);

// ---- foreign filers
const GENERAL = ["Revenue", C, "RevenuesNetOfInterestExpense", "Revenues"];
const novartis = { RevenueFromSaleOfGoods: { 2024: 50317, 2025: 54532 }, OtherRevenue: { 2024: 1405, 2025: 2142 }, RevenueFromRoyalties: { 2024: 37, 2025: 379 }, CostOfSales: { 2024: 12827, 2025: 13000 }, ProfitLoss: { 2024: 11939, 2025: 13984 } };
check("Novartis: goods sold is the top line", narrowRevenue(abroad(novartis), GENERAL, "USD").join() === "RevenueFromSaleOfGoods");
const telkom = { RevenueFromRenderingOfTelecommunicationServices: { 2023: 149216, 2024: 149967 }, RevenueFromSaleOfGoods: { 2023: 8874, 2024: 8222 }, ProfitLoss: { 2023: 32208, 2024: 30743 } };
check("Telkom: the larger narrow element, never the smaller", narrowRevenue(abroad(telkom), GENERAL, "USD").join() === "RevenueFromRenderingOfTelecommunicationServices");
check("a narrow element below cost of sales is a part", !narrowRevenue(abroad({ ...novartis, RevenueFromSaleOfGoods: { 2024: 900, 2025: 950 } }), GENERAL, "USD").length);
check("one that covers a few of the years is a part", !narrowRevenue(abroad({ RevenueFromSaleOfGoods: { 2025: 900 }, ProfitLoss: { 2021: 1, 2022: 1, 2023: 1, 2024: 1, 2025: 1 } }), GENERAL, "USD").length);
check("royalties and other revenue never stand in", !narrowRevenue(abroad({ OtherRevenue: { 2025: 9 }, RevenueFromRoyalties: { 2025: 9 }, ProfitLoss: { 2025: 1 } }), GENERAL, "USD").length);
check("InflaRx: a negative total income is not revenue", !narrowRevenue(abroad({ RevenueAndOperatingIncome: { 2024: -53, 2025: -48 }, ProfitLoss: { 2024: -46, 2025: -45 } }), GENERAL, "USD").length);
check("Kinross: fills old years where the shared one agrees", narrowRevenue(abroad({ Revenue: { 2017: 3303, 2018: 3212.6 }, RevenueFromSaleOfGoods: { 2016: 3472, 2017: 3303 } }), GENERAL, "USD").join() === "RevenueFromSaleOfGoods");
check("fills nothing where the shared years differ", !narrowRevenue(abroad({ Revenue: { 2017: 3303 }, RevenueFromSaleOfGoods: { 2016: 3472, 2017: 3000 } }), GENERAL, "USD").length);
check("fills nothing with no shared year", !narrowRevenue(abroad({ Revenue: { 2017: 3303 }, RevenueFromSaleOfGoods: { 2016: 3472 } }), GENERAL, "USD").length);

const orix = abroad({}, { [C]: { 2026: 1504029 }, Revenues: { 2026: 3330831 }, CostsAndExpenses: { 2026: 2874583 }, OperatingIncomeLoss: { 2026: 456248 } }, "JPY");
check("ORIX: its own arithmetic names the total", totalCloses(orix, "JPY") && foreignRevenueTags(orix, GENERAL, "JPY").indexOf("Revenues") < foreignRevenueTags(orix, GENERAL, "JPY").indexOf(C));
const nomura = abroad({}, { [C]: { 2025: 1068662, 2026: 1204172 }, Revenues: { 2025: 4736743, 2026: 4758486 }, RevenuesNetOfInterestExpense: { 2025: 1892485, 2026: 2167713 } }, "JPY");
check("Nomura: a broker's total is net of its interest", foreignRevenueTags(nomura, GENERAL, "JPY")[0] === "RevenuesNetOfInterestExpense");
check("a plain filer keeps the usual order", foreignRevenueTags(abroad({ Revenue: { 2025: 28000 } }), GENERAL, "USD").join() === GENERAL.join());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
