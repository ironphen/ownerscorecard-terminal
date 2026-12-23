// Which element holds a company's top line, where the usual order of elements reads a part of it.
//
// No network and no top-level I/O. Both fetchers ask here for the elements to try, so the years, the
// trailing twelve months, the quarters and the wire all read the same line.
//
// Three misreads, all live until 2026-12-23:
//   1. The contract element is not the whole. ASC 606 revenue leaves out rent, interest and hedges,
//      and the chain tries it first, because at a tobacco or fuel company the total holds excise tax.
//      Herc read $862M of $4,376M, Circle $110M of $2,747M, Constellation $19.0B of $23.6B.
//   2. An IFRS filer may tag its total under a narrower name and nothing else: Novartis and Sanofi
//      under goods sold, Telkom and Telefonica Brasil under telecommunication services, B2Gold under
//      gold. The reader found no revenue at all.
//   3. The foreign reader then put net income in the revenue line. That is fixed there.
const DAY = 86400000;
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.abs(b);
const isYear = (u) => { const d = (Date.parse(u.end) - Date.parse(u.start)) / DAY; return d >= 350 && d <= 380; };

// One element's full years from annual reports, the latest filing winning each: { end: value }. `filed`
// collects the date each was filed.
function yearsOf(facts, ns, tag, unit, filed = {}) {
  const out = {};
  for (const u of facts?.facts?.[ns]?.[tag]?.units?.[unit] || []) {
    if (!u.start || !u.end || !/^(10-K|20-F|40-F)/.test(u.form || "") || !isYear(u)) continue;
    if (!(u.end in out) || (u.filed || "") > filed[u.end]) { out[u.end] = u.val; filed[u.end] = u.filed || ""; }
  }
  return out;
}

const CONTRACT = ["RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"];
const BESIDE_CONTRACT = ["OperatingLeaseLeaseIncome", "RevenueNotFromContractWithCustomer", "RevenueNotFromContractWithCustomerOther", "LeaseIncome"];

// Companies whose top line the owner has ruled on by hand: BF-B, Cronos, DigitalBridge, Hasbro, MPLX,
// Republic Services, Solid Power, Vicor. With ConocoPhillips below, the same names as IDENTITY_FROZEN
// in the US fetcher (the test holds the two together), by CIK because the wire has no ticker at hand.
export const RULED = new Map([[14693, "BF-B"], [1656472, "CRON"], [1679688, "DBRG"], [46080, "HAS"], [1552000, "MPLX"], [1060391, "RSG"], [1844862, "SLDP"], [751978, "VICR"]]);
// ConocoPhillips: the total, as its income statement has it (the owner's ruling of 2026-12-23, in
// place of an earlier one that froze the contract figure: $51.8B beside the statement's $58.9B).
export const RULED_TOTAL = new Map([[1163165, "COP"]]);

// The years in which "Revenues" is the line under sales that adds other income to them: its excess
// over the contract element is, to the rounding, equity earnings plus gains on assets plus other
// income. ConocoPhillips tagged that line so until 2019 and its sales since. In such a year the
// contract element is the sales line. { end: contract value }
export function otherIncomeYears(facts, unit = "USD") {
  const y = (tag) => yearsOf(facts, "us-gaap", tag, unit);
  const total = y("Revenues"), contract = { ...y(CONTRACT[1]), ...y(CONTRACT[0]) };
  const equity = y("IncomeLossFromEquityMethodInvestments"), other = y("OtherNonoperatingIncomeExpense");
  const gains = ["GainLossOnSaleOfPropertyPlantEquipment", "GainLossOnDispositionOfAssets1", "GainLossOnDispositionOfAssets"].map(y);
  const out = {};
  for (const e of Object.keys(total)) {
    const gap = total[e] - contract[e];
    if (!(gap > 0) || equity[e] == null || other[e] == null) continue;
    if (gains.some((g) => g[e] != null && near(equity[e] + other[e] + g[e], gap, 0.001))) out[e] = contract[e];
  }
  return out;
}

// Is the contract element a part of the total this company tags as "Revenues"? Two proofs, each from
// the company's own annual figures:
//   - the rest is on file: contract plus rent (or other revenue not from contracts) makes the total;
//   - contract is under half the total in the latest year both are tagged, the two differ in more than
//     one year (IonQ tagged $1,235M once against $11M), and no excise explains it.
// The first must hold in at least half the years where the two differ, so one odd year (Occidental,
// 2022) does not move a whole record. A gap neither proof explains is left alone: it is often a gross
// figure before eliminations, or a derivative gain. So is a year whose contract figure was filed after
// its total: a business was sold and only one of the two restated (Crane NXT, Southwest Gas).
export function contractIsPart(facts, unit = "USD") {
  if (RULED.has(Number(facts?.cik))) return false;
  if (RULED_TOTAL.has(Number(facts?.cik))) return true;
  const y = (tag, filed) => yearsOf(facts, "us-gaap", tag, unit, filed);
  const totalAt = {}, exAt = {}, incAt = {};
  const total = y("Revenues", totalAt), ex = y(CONTRACT[0], exAt), inc = y(CONTRACT[1], incAt);
  const rest = BESIDE_CONTRACT.map((t) => y(t)), excise = y("ExciseAndSalesTaxes");
  const contract = (e) => ex[e] ?? inc[e];
  const both = Object.keys(total).filter((e) => contract(e) > 0 && total[e] > 0 && totalAt[e] >= (e in ex ? exAt : incAt)[e]).sort();
  const income = otherIncomeYears(facts, unit);
  const differ = both.filter((e) => total[e] > contract(e) * 1.01 && !(e in income));
  if (!differ.length) return false;
  const made = differ.filter((e) => rest.some((r) => r[e] > 0 && near(contract(e) + r[e], total[e], 0.005)));
  if (made.length * 2 >= differ.length) return true;
  const last = both.at(-1);
  return differ.length > 1 && contract(last) < total[last] / 2 && !(excise[last] > 0);
}

// The narrower IFRS names a filer has been seen to put its whole top line under. Interest, dividends,
// grants, royalties and "other revenue" are never here.
const NARROW = [
  "RevenueAndOperatingIncome",
  "RevenueFromSaleOfGoods",
  "RevenueFromRenderingOfServices",
  "RevenueFromRenderingOfTelecommunicationServices",
  "RevenueFromRenderingOfCargoAndMailTransportServices",
  "RevenueFromSaleOfGold",
];
const COSTS = ["CostOfSales"];
const EARNINGS = ["ProfitLossFromOperatingActivities", "ProfitLoss", "ProfitLossAttributableToOwnersOfParent"];

// The narrower elements that may speak for a foreign filer, given the general ones it is read by.
//   - Where a general element holds some years, a narrower one may fill the rest only if the two are
//     the same figure in every year both hold (Kinross, Eldorado, Cementos Pacasmayo, Torm).
//   - Where none does, the largest narrower one is the top line, if it covers at least half the years
//     the company reported a profit or loss for and is above its cost of sales and its earnings. A
//     part of the business would not be.
export function narrowRevenue(facts, general, unit) {
  const y = (tag) => yearsOf(facts, "ifrs-full", tag, unit);
  const whole = Object.assign({}, ...[...general].reverse().flatMap((t) => [yearsOf(facts, "us-gaap", t, unit), y(t)]));
  const found = NARROW.map((tag) => ({ tag, years: y(tag) })).filter((n) => Object.keys(n.years).length);
  if (Object.keys(whole).length) {
    return found.filter(({ years }) => {
      const shared = Object.keys(years).filter((e) => e in whole);
      return shared.length > 0 && shared.every((e) => near(years[e], whole[e], 1e-5));
    }).map((n) => n.tag);
  }
  const profit = Object.assign({}, ...EARNINGS.map((t) => y(t))), floors = [...COSTS, ...EARNINGS].map((t) => y(t));
  const fits = found.filter(({ years }) => {
    const ends = Object.keys(years);
    return ends.filter((e) => e in profit).length * 2 >= Object.keys(profit).length
      && ends.every((e) => years[e] >= 0) && floors.every((f) => { const e = ends.filter((x) => x in f).sort().at(-1); return !e || years[e] > f[e]; });
  });
  const latest = ({ years }) => years[Object.keys(years).sort().at(-1)];
  return fits.sort((a, b) => latest(b) - latest(a)).slice(0, 1).map((n) => n.tag);
}

// A US-GAAP filer abroad whose own arithmetic names "Revenues" as the total: revenues less costs and
// expenses is its operating income in the latest year (ORIX: 3,330,831 - 2,874,583 = 456,248).
export function totalCloses(facts, unit) {
  const [t, c, o] = ["Revenues", "CostsAndExpenses", "OperatingIncomeLoss"].map((k) => yearsOf(facts, "us-gaap", k, unit));
  const e = Object.keys(t).sort().at(-1);
  if (!e || CONTRACT.some((k) => yearsOf(facts, "us-gaap", k, unit)[e] > t[e])) return false;
  return c[e] > 0 && o[e] != null && near(c[e] + o[e], t[e], 1e-5);
}

// The elements to try for a foreign filer, in order.
export function foreignRevenueTags(facts, general, unit) {
  const total = totalCloses(facts, unit) || contractIsPart(facts, unit);
  // A broker's total is stated before its interest cost (Nomura): the net total goes first.
  const totals = ["RevenuesNetOfInterestExpense", "Revenues"];
  const first = total ? [...totals, ...general.filter((t) => !totals.includes(t))] : general;
  return [...first, ...narrowRevenue(facts, first, unit)];
}

// The lines of a record that are a year's flow, as against a balance on a date.
export const FLOWS = new Set(["revenue", "operatingIncome", "interestExpense", "netIncome", "incomeTaxExpense", "cashFromOps", "capex", "costOfRevenue", "depreciation", "dividendsPaid", "buybacks", "netInterestIncome", "noninterestIncome", "noninterestExpense", "provisionForCreditLosses", "premiumsEarned", "claimsIncurred", "investmentIncome"]);
