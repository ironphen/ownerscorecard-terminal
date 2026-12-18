// Offline test for the quarterly extraction the Current Position rests on. No network: a synthetic
// SEC "companyfacts" object exercises the parts most likely to go wrong — a restated balance-sheet
// value (the latest filing must win), and the duration filter that must keep a true three-month
// quarter while rejecting the cumulative year-to-date and the annual spans a 10-Q/10-K also carry.
// Also covers the scorecard reads (second half): one owner-earnings basis, missing tags read as
// unknowns rather than virtues, and the loss/turn branches. Run with `npm test`.
import { instantMap, quarterFlowMap, quarterSeries, latestObservation, quarterPayables } from "./fetchFundamentals.mjs";
import { splitFactorsByFy, capitalHistory } from "../src/lib/capital.mjs";
import { capitalAllocation, coverage, coverageVerdict, cashPosition, ownerCash, cashConversionCycle, ownerEarningsAbs, ownerEarningsBeforeStockComp, ownerEarningsBasis, ownerEarningsMargin, ownerEarningsBridgeFor, returnedToOwners, stockCompOf, freeCashFlowAbs, leverage, roic, roicValue, roicOfRecord, debtReliable, debtUnrecorded, debtUnknownAtYearEnd, debtTrusted, debtCaveat } from "../src/lib/fundamentals.mjs";
import { grahamTests } from "../src/lib/graham.mjs";
import { valuationModel } from "../src/lib/valuationInputs.mjs";
import { currentPosition } from "../src/lib/currentPosition.mjs";
import { entryFacts } from "../src/lib/entryBlock.mjs";

// SEC shape: facts["us-gaap"][Tag].units.USD = [ {val,end,form,filed[,start]} ]. Instants omit start.
const facts = {
  facts: {
    "us-gaap": {
      AssetsCurrent: { units: { USD: [
        { val: 100, end: "2024-12-31", form: "10-K", filed: "2025-02-01" },
        { val: 110, end: "2025-03-31", form: "10-Q", filed: "2025-05-01" },
        { val: 120, end: "2025-06-30", form: "10-Q", filed: "2025-08-01" },
        { val: 121, end: "2025-06-30", form: "10-Q", filed: "2025-08-15" }, // restatement, filed later → wins
      ] } },
      LiabilitiesCurrent: { units: { USD: [
        { val: 50, end: "2024-12-31", form: "10-K", filed: "2025-02-01" },
        { val: 60, end: "2025-06-30", form: "10-Q", filed: "2025-08-01" },
      ] } },
      CashAndCashEquivalentsAtCarryingValue: { units: { USD: [
        { val: 25, end: "2025-06-30", form: "10-Q", filed: "2025-08-01" },
      ] } },
      Revenues: { units: { USD: [
        { val: 28, start: "2025-01-01", end: "2025-03-31", form: "10-Q", filed: "2025-05-01" }, // Q1, ~90d
        { val: 30, start: "2025-04-01", end: "2025-06-30", form: "10-Q", filed: "2025-08-01" }, // Q2, ~91d
        { val: 58, start: "2025-01-01", end: "2025-06-30", form: "10-Q", filed: "2025-08-01" }, // H1 YTD, ~181d → reject
        { val: 27, start: "2024-04-01", end: "2024-06-30", form: "10-Q", filed: "2024-08-01" }, // year-ago Q2
        { val: 110, start: "2024-01-01", end: "2024-12-31", form: "10-K", filed: "2025-02-01" }, // annual → reject
      ] } },
      NetIncomeLoss: { units: { USD: [
        { val: 5, start: "2025-04-01", end: "2025-06-30", form: "10-Q", filed: "2025-08-01" },
        { val: 4, start: "2024-04-01", end: "2024-06-30", form: "10-Q", filed: "2024-08-01" },
      ] } },
    },
  },
};

let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };

// latestObservation carries the latest end + form, and the later-filed restatement wins the tie.
const lo = latestObservation(facts, ["AssetsCurrent"], "USD", true);
check("latestObservation: latest end, restatement wins, form carried", lo && lo.val === 121 && lo.end === "2025-06-30" && lo.form === "10-Q", lo);

// instantMap keys by end, latest filing winning the restatement.
const im = instantMap(facts, ["AssetsCurrent"]);
check("instantMap: restatement (121) beats first filing (120)", im["2025-06-30"] === 121 && im["2024-12-31"] === 100, im);

// quarterFlowMap keeps only the ~90-day quarters, rejecting the YTD and the annual.
const qf = quarterFlowMap(facts, ["Revenues"]);
check("quarterFlowMap: keeps Q1+Q2+year-ago, drops H1-YTD and annual",
  qf["2025-03-31"] === 28 && qf["2025-06-30"] === 30 && qf["2024-06-30"] === 27 && !("end" in qf) && Object.keys(qf).length === 3, qf);

// THE DERIVED FISCAL Q4 (the Fabrinet gap): a 10-K reports the year, not a fourth quarter, so
// Q4 exists only as the filer's own subtraction — FY minus the nine-month YTD, same tag, same
// fiscal start. A filer that states a true Q4 flow keeps its own figure; a negative derived
// revenue is withheld (nonNegative); a derivation larger than its own year is refused.
{
  const f4 = { facts: { "us-gaap": { Revenues: { units: { USD: [
    { val: 100, start: "2025-07-01", end: "2026-06-30", form: "10-K", filed: "2026-08-15" },  // FY
    { val: 72, start: "2025-07-01", end: "2026-03-31", form: "10-Q", filed: "2026-05-01" },   // 9-mo YTD
    { val: 25, start: "2026-01-01", end: "2026-03-31", form: "10-Q", filed: "2026-05-01" },   // Q3 (true 3-mo)
  ] } } } } };
  const q4 = quarterFlowMap(f4, ["Revenues"]);
  check("quarterFlowMap: fiscal Q4 derived as FY − YTD9 (100 − 72 = 28) at the FY end date",
    q4["2026-06-30"] === 28 && q4["2026-03-31"] === 25, q4);
  // A filed true Q4 wins over the derivation (never overwrite the filer's own figure).
  const f4b = JSON.parse(JSON.stringify(f4));
  f4b.facts["us-gaap"].Revenues.units.USD.push({ val: 27, start: "2026-04-01", end: "2026-06-30", form: "10-K", filed: "2026-08-15" });
  const q4b = quarterFlowMap(f4b, ["Revenues"]);
  check("quarterFlowMap: a filed Q4 flow beats the derivation", q4b["2026-06-30"] === 27, q4b);
  // A negative derived revenue (re-baselined year) is withheld under nonNegative.
  const f4c = JSON.parse(JSON.stringify(f4));
  f4c.facts["us-gaap"].Revenues.units.USD.find((u) => u.val === 72).val = 110;
  const q4c = quarterFlowMap(f4c, ["Revenues"], "USD", false, true);
  check("quarterFlowMap: negative derived Q4 revenue is withheld, never served", !("2026-06-30" in q4c), q4c);
}

// quarterSeries merges instants + quarterly flows on the period end, sorted ascending.
const qs = quarterSeries(facts, ["Revenues"]);
const last = qs[qs.length - 1];
check("quarterSeries: ends sorted ascending", qs.map((q) => q.end).join(",") === [...qs.map((q) => q.end)].sort().join(","), qs.map((q) => q.end));
check("quarterSeries: latest quarter merges liquidity + revenue", last.end === "2025-06-30" && last.currentAssets === 121 && last.currentLiabilities === 60 && last.cash === 25 && last.revenue === 30 && last.netIncome === 5, last);
check("quarterSeries: year-ago Q2 present for momentum", qs.some((q) => q.end === "2024-06-30" && q.revenue === 27), qs);

// ---- the scorecard reads: one basis per figure, missing tags are unknowns ----

// capitalAllocation divides by the same Buffett owner-earnings figure the bridge reads (operating
// cash less MAINTENANCE capex), never free cash flow under an "Owner Earnings" label. A heavy
// growth-capex year (FCF near zero, OE solidly positive) must not read "no surplus", and the payout
// must be stated against OE.
{
  // Growing capex build-out: cfo 100, capex 60, dep 20 → maint 20 (short record reads as growth),
  // OE 80, FCF 40. Returned 60 → payout 75% of OE (the old FCF basis would have said 150%).
  const c1 = { lines: { cashFromOps: 100, capex: -60, depreciation: 20, revenue: 1000, dividendsPaid: -50, buybacks: -10 } };
  check("capitalAllocation: OE is the denominator (75%, not FCF's 150%)",
    ownerEarningsAbs(c1.lines, c1) === 80 && freeCashFlowAbs(c1.lines) === 40 && capitalAllocation(c1).value === "75%",
    capitalAllocation(c1));
  // FCF negative but OE positive: the bridge proves a surplus, so the check must not deny one.
  const c2 = { lines: { cashFromOps: 100, capex: -120, depreciation: 20, revenue: 1000, dividendsPaid: -50, buybacks: null } };
  check("capitalAllocation: FCF<0 with OE>0 is not 'No surplus to allocate'",
    freeCashFlowAbs(c2.lines) < 0 && capitalAllocation(c2).label !== "No surplus to allocate",
    capitalAllocation(c2));
  // Returned more than it generated: payout > 1 says so in the label; the note carries the split.
  const c3 = { lines: { cashFromOps: 100, capex: -20, depreciation: 20, revenue: 1000, dividendsPaid: -70, buybacks: -30 } };
  const a3 = capitalAllocation(c3);
  check("capitalAllocation: payout > 1 reads 'Returned more than it generated'",
    a3.value === "125%" && a3.label === "Returned more than it generated" && /\$70 in dividends and \$30 in buybacks/.test(a3.note),
    a3);
}

// OWNER EARNINGS ARE AFTER STOCK COMP (owner ruling, 2026-12-18): operating cash − maintenance capex
// − stock comp, on one basis per record. The record's latest fiscal year decides the basis; a year
// that cannot be read on it is withheld rather than printed on the other one.
{
  const yr = (fy, sbc, extra = {}) => ({ fy, lines: { revenue: 1000, netIncome: 60, cashFromOps: 100, capex: -20, depreciation: 20, ...(sbc === undefined ? {} : { stockBasedComp: sbc }), ...extra } });
  // After stock comp: the latest year carries the line.
  const after = { ticker: "AFT", fy: 2025, currency: "USD", history: [yr(2021), yr(2022, 8), yr(2023, 9), yr(2024, -3), yr(2025, 10)] };
  after.lines = after.history[4].lines;
  check("owner earnings: operating cash − maintenance capex − stock comp (100 − 20 − 10)",
    ownerEarningsAbs(after.lines, after) === 70 && ownerEarningsBeforeStockComp(after.lines, after) === 80 && ownerEarningsBasis(after).after === true,
    ownerEarningsAbs(after.lines, after));
  check("owner earnings: a year with no stock comp line is withheld on a record read after stock comp",
    ownerEarningsAbs(after.history[0].lines, after) === null);
  check("owner earnings: a negative add-back is a reversal and deducts nothing",
    stockCompOf(after.history[3].lines) === 0 && ownerEarningsAbs(after.history[3].lines, after) === 80);
  check("owner earnings margin follows the same figure (7.0%)", Math.abs(ownerEarningsMargin(after.lines, after) - 0.07) < 1e-12);
  check("free cash flow stays the conventional figure (operating cash − all capex)", freeCashFlowAbs(after.lines) === 80);

  // Before stock comp: the latest year carries no line, so no year deducts one, even a year that has it.
  const before = { ticker: "BEF", fy: 2025, currency: "USD", history: [yr(2022, 8), yr(2023, 9), yr(2024, 9), yr(2025)] };
  before.lines = before.history[3].lines;
  const bb = ownerEarningsBasis(before);
  check("basis: a record whose latest year lacks the line reads before stock comp, and names the year",
    bb.after === false && bb.gap === "no stock comp line on record for FY2025" && bb.short === "before stock comp", bb);
  check("basis: one record, one basis: an earlier year that carries the line is not deducted either",
    ownerEarningsAbs(before.history[0].lines, before) === 80 && ownerEarningsAbs(before.lines, before) === 80);
  // The trailing twelve months never decides the basis.
  const ttmOnly = { ...before, ttm: { lines: { ...before.lines, stockBasedComp: 50 } } };
  check("basis: a trailing figure does not turn a before-stock-comp record into an after one",
    ownerEarningsBasis(ttmOnly).after === false && ownerEarningsAbs(ttmOnly.ttm.lines, ttmOnly) === 80);

  // The scorecard tile prints its own arithmetic, and says which basis it is on.
  const tA = ownerCash(after), tB = ownerCash(before);
  check("tile: the after-stock-comp formula names all three terms",
    /operating cash \$100 − maintenance capex \$20 − stock comp \$10/.test(tA.formula) && !/before stock comp/.test(tA.formula), tA.formula);
  check("tile: the before-stock-comp formula says so, with the year",
    /operating cash \$100 − maintenance capex \$20(?! − stock comp)/.test(tB.formula) && /before stock comp, no stock comp line on record for FY2025/.test(tB.formula), tB.formula);

  // The bridge: the add-back row goes in, the same figure comes back out, and the walk closes.
  const bA = ownerEarningsBridgeFor(after.lines, 2025, after);
  check("bridge: stock comp added back above is deducted below (10 in, 10 out)",
    bA.stockBasedComp === 10 && bA.stockCompExpensed === 10 && bA.ownerEarnings === 70 && bA.afterAllCapex === 70 && bA.freeCashFlow === 80 && bA.stockCompGap === false, bA);
  const bGap = ownerEarningsBridgeFor(after.history[0].lines, 2021, after);
  check("bridge: a gap year prints no owner earnings and is marked",
    bGap.ownerEarnings === null && bGap.afterAllCapex === null && bGap.stockCompGap === true && bGap.cashFromOps === 100, bGap);
  const bB = ownerEarningsBridgeFor(before.history[0].lines, 2022, before);
  check("bridge: a before-stock-comp record shows the add-back and deducts nothing",
    bB.stockBasedComp === 8 && bB.stockCompExpensed === null && bB.ownerEarnings === 80 && bB.stockCompGap === false, bB);

  // RETURNED TO OWNERS counts the buybacks beyond the year's stock comp: owner earnings has already
  // charged that stock comp, and the same dollars are not charged twice.
  const pay = (div, bbk, sbc) => { const c = { fy: 2025, currency: "USD", lines: { revenue: 1000, cashFromOps: 100, capex: -20, depreciation: 20, dividendsPaid: div, buybacks: bbk, ...(sbc == null ? {} : { stockBasedComp: sbc }) } }; return c; };
  const p1 = pay(-14, -40, 10);
  const r1 = returnedToOwners(p1.lines, p1), a1 = capitalAllocation(p1);
  check("payout: dividends + buybacks beyond stock comp, over owner earnings after stock comp ((14 + 30) ÷ 70 = 63%)",
    r1.returned === 44 && r1.buybacksNet === 30 && a1.value === "63%" && /buybacks beyond stock comp \$30/.test(a1.formula) && /\$10 of the buybacks offset the year's stock comp/.test(a1.note), a1);
  const p2 = pay(-14, -6, 10);
  const a2 = capitalAllocation(p2);
  check("payout: buybacks smaller than the stock comp count as nothing returned (14 ÷ 70 = 20%)",
    a2.value === "20%" && /did not exceed the \$10 of stock comp/.test(a2.note), a2);
  const p3 = pay(-14, -40, null);
  const a3 = capitalAllocation(p3);
  check("payout: a before-stock-comp record charges nothing, so nothing is offset ((14 + 40) ÷ 80 = 68%)",
    a3.value === "68%" && /^Dividends \+ buybacks \$54/.test(a3.formula) && !/stock comp/.test(a3.note), a3);

  // The record's proportion sums payout and owner earnings over the SAME years.
  const capA = capitalHistory({ ...after, history: after.history.map((h) => ({ ...h, lines: { ...h.lines, dividendsPaid: -10, buybacks: -20, sharesDiluted: 100 } })), lines: { ...after.lines, dividendsPaid: -10, buybacks: -20, sharesDiluted: 100 } });
  // Years 2022-2025 carry owner earnings: OE 72 + 71 + 80 + 70 = 293. Returned: 10 + (20−8) + 10 + (20−9) + 10 + 20 + 10 + (20−10) = 93.
  check("capital history: payout and owner earnings are summed over the same years, and the window is named",
    capA && capA.oeSpan === "2022–2025" && capA.oeTotal === 293 && Math.abs(capA.returnedOfOE - 93 / 293) < 1e-12 && capA.bbOnOE === 80 && capA.bbBeyond === 53 && capA.returned === 150,
    capA && { oeSpan: capA.oeSpan, oeTotal: capA.oeTotal, r: capA.returnedOfOE, bbOnOE: capA.bbOnOE, bbBeyond: capA.bbBeyond, returned: capA.returned });
  // Retained earnings stand against the growth in owner earnings, so they cover the same four years:
  // net income 4 × 60 less dividends and buybacks 4 × 30 = 120, not the five-year 300 − 150.
  check("capital history: retained earnings are summed over the years that carry owner earnings",
    capA && capA.retainedEarnings === 120, capA && capA.retainedEarnings);
  // Two years with a figure: "first three years against last three" would be the same two years,
  // so no growth is read across them and no return on retained earnings is printed.
  const shortHist = [yr(2021), yr(2022), yr(2023), yr(2024, 8), yr(2025, 10)].map((h) => ({ ...h, lines: { ...h.lines, dividendsPaid: -10, buybacks: -20, sharesDiluted: 100 } }));
  const capS = capitalHistory({ ticker: "SHT", fy: 2025, currency: "USD", history: shortHist, lines: shortHist[4].lines });
  check("capital history: fewer than four owner-earnings years read no growth and no return on retained",
    capS && capS.oeYears === 2 && capS.oeSpan === "2024–2025" && capS.incrementalOE === null && capS.returnOnRetained === null,
    capS && { oeYears: capS.oeYears, oeSpan: capS.oeSpan, inc: capS.incrementalOE, ror: capS.returnOnRetained });

  // The valuation model: every base after stock comp, with the add-back amount and the delivered
  // rate on the added-back footing beside it.
  const grow = (n, sbcOn) => { const H = []; for (let i = 0; i < n; i++) { const k = Math.pow(1.1, i); H.push({ fy: 2016 + i, lines: { revenue: 1000 * k, netIncome: 60 * k, cashFromOps: 100 * k, capex: -20 * k, depreciation: 20 * k, sharesDiluted: 100, ...(sbcOn ? { stockBasedComp: 10 * k } : {}) } }); } return { ticker: "VAL", fy: 2016 + n - 1, currency: "USD", history: H, lines: H[n - 1].lines }; };
  const vA = valuationModel(grow(10, true)), vB = valuationModel(grow(10, false));
  const last = Math.pow(1.1, 9);
  check("valuation model: the base is after stock comp and carries the amount a switch may add back",
    Math.abs(vA.oe - 70 * last) < 1e-6 && Math.abs(vA.sbc - 10 * last) < 1e-6 && vA.sbcAfter === true && vA.sbcGap === null && Math.abs(vA.oeMaint - 70 * last) < 1e-6, { oe: vA.oe, sbc: vA.sbc });
  // (Every year here grows 10% on both footings, so the two rates agree with each other; the
  // estimator's own figure for that is below 10% because it annualizes two-year-averaged endpoints
  // over the full window, which this test does not pin.)
  check("valuation model: the delivered rate exists on both footings where there is stock comp to add back",
    vA.gDeliv > 0 && vA.gDelivGross > 0 && Math.abs(vA.gDeliv - vA.gDelivGross) < 1e-9, { g: vA.gDeliv, gg: vA.gDelivGross });
  check("valuation model: a before-stock-comp record offers nothing to add back and says why",
    Math.abs(vB.oe - 80 * last) < 1e-6 && vB.sbc === 0 && vB.sbcAfter === false && vB.sbcGap === "no stock comp line on record for FY2025" && vB.gDelivGross === null, { oe: vB.oe, sbc: vB.sbc, gap: vB.sbcGap });
}

// coverage: a missing (or negative) interest tag beside material net debt is UNKNOWN, never the
// good-tone "no meaningful interest burden" — that verdict sits directly above the net-debt check.
{
  const heavy = { lines: { operatingIncome: 700, totalDebt: 9800, cashAndEquivalents: 200 } }; // no interest tag
  const v1 = coverageVerdict(coverage(heavy));
  check("coverage: untagged interest + heavy net debt → tone none, 'not tagged'",
    v1.tone === "none" && /not tagged/i.test(v1.label) && /net-debt/i.test(v1.note), v1);
  const negTag = { lines: { operatingIncome: 700, interestExpense: -50, totalDebt: 9800, cashAndEquivalents: 200 } };
  const v2 = coverageVerdict(coverage(negTag));
  check("coverage: negative interest tag + heavy net debt → tone none, not the good verdict", v2.tone === "none", v2);
  const netCash = { lines: { operatingIncome: 700, totalDebt: 300, cashAndEquivalents: 1000 } };
  check("coverage: untagged interest but net cash keeps the no-burden read",
    coverageVerdict(coverage(netCash)).tone === "good", coverageVerdict(coverage(netCash)));
  const trivial = { lines: { operatingIncome: 700, totalDebt: 100, cashAndEquivalents: 0 } };
  check("coverage: untagged interest with immaterial net debt keeps the no-burden read",
    coverageVerdict(coverage(trivial)).tone === "good", coverageVerdict(coverage(trivial)));
}

// cashPosition: net debt against an operating LOSS is the harshest read, not a milder one than a
// profitable heavy borrower gets.
{
  const loss = { lines: { cashAndEquivalents: 100, totalDebt: 1100, operatingIncome: -50 } };
  const r = cashPosition(loss);
  check("cashPosition: net debt + operating loss → tone bad, loss named",
    r.tone === "bad" && /operating loss/i.test(r.label) && /no operating profit/i.test(r.note), r);
  const noOi = { lines: { cashAndEquivalents: 100, totalDebt: 1100 } };
  check("cashPosition: net debt with NO operating-income line stays the plain warn read",
    cashPosition(noOi).tone === "warn" && cashPosition(noOi).label === "Net debt", cashPosition(noOi));
}

// An interest bill with no debt figure behind it (debtUnrecorded). The $100M rule heard nothing below
// its line, so Babcock & Wilcox read "Net cash, debt-free" on $38M of interest. The bill at 6% against
// a quarter of total assets decides; a US filer outside finance only.
{
  const M = 1e6;
  const base = { cashAndEquivalents: 90 * M, totalAssets: 660 * M, currentAssets: 400 * M, currentLiabilities: 300 * M, operatingIncome: 20 * M, stockholdersEquity: 300 * M, netIncome: 5 * M, incomeTaxExpense: 1 * M, revenue: 700 * M, cashFromOps: 30 * M, capex: -10 * M };
  const co = (lines, extra = {}) => ({ ticker: "T", name: "T", fy: 2025, periodEnd: "2025-12-31", sic: 3443, lines, history: [{ fy: 2025, lines }], ...extra });
  const bw = co({ ...base, interestExpense: 38 * M });
  check("debtUnrecorded: $38M of interest on $660M of assets with no debt figure", debtUnrecorded(bw.lines, bw) === true && debtReliable(bw.lines, bw) === false && debtReliable(bw.lines) === true, debtCaveat(bw));
  const cp = cashPosition(bw);
  check("cashPosition withholds it in the record's own figures",
    cp.value === "—" && cp.tone === "none" && cp.label === "Debt unknown, not none"
      && cp.note === "FY2025 interest expense was $38M and the record holds no debt figure for the year, so net cash or net debt is withheld.", cp);
  check("leverage and ROIC withhold with it", leverage(bw).label === "Debt unknown, not none" && roic(bw).label === "Debt unknown, not none" && /invested capital and the return on it are withheld\.$/.test(roic(bw).note), [leverage(bw), roic(bw)]);
  check("the company-level gate turns it away, and with it every year's return on cross-company surfaces",
    debtTrusted(bw) === false && roicOfRecord(bw.lines, bw) === null && roicValue(bw.lines) != null, [debtTrusted(bw), roicOfRecord(bw.lines, bw), roicValue(bw.lines)]);
  const g = grahamTests(bw).tests.find((t) => t.name === "Conservative debt");
  check("Graham's debt test is not run on an absent figure, and says why",
    g && g.status === "na" && g.note === "FY2025 interest expense was $38M and the record holds no debt figure for the year, so this test is not run.", g);
  check("the valuation card carries no net debt for it", valuationModel(bw).netDebt === null, valuationModel(bw).netDebt);
  check("the entry block does not call it net cash", entryFacts(bw).posture === "net position not read (interest paid, no debt figure on record)", entryFacts(bw).posture);

  // The same bill against a large balance sheet is a lease or commitment fee, not a loan.
  const vx = co({ ...base, totalAssets: 20000 * M, interestExpense: 13 * M });
  const cv = cashPosition(vx);
  check("a small bill against a large balance sheet stays a figure, labelled for what the record says",
    debtUnrecorded(vx.lines, vx) === false && debtTrusted(vx) === true && cv.value === "+$90M" && cv.label === "Net cash, no debt on record" && cv.formula === "Cash $90M, no debt on record", cv);
  check("and its return is read as before", roicOfRecord(vx.lines, vx) === roicValue(vx.lines) && roicValue(vx.lines) != null, roicValue(vx.lines));
  check("just under the quarter: not withheld", debtUnrecorded({ ...base, interestExpense: 9.89 * M }, bw) === false && debtUnrecorded({ ...base, interestExpense: 9.9 * M }, bw) === true);
  check("under $1M of interest says nothing", debtUnrecorded({ ...base, totalAssets: 10 * M, interestExpense: 0.99 * M }, bw) === false);
  check("no total assets on record: nothing to set the bill against", debtUnrecorded({ ...base, totalAssets: null, interestExpense: 38 * M }, bw) === false);

  // What the filer states stands.
  const zero = co({ ...base, interestExpense: 38 * M, totalDebt: 0 });
  check("a debt line filed at zero is the filer's statement: 'debt-free' is kept for it alone",
    debtUnrecorded(zero.lines, zero) === false && cashPosition(zero).label === "Net cash, debt-free" && cashPosition(zero).formula === "Cash $90M − debt $0", cashPosition(zero));
  const some = co({ ...base, interestExpense: 38 * M, totalDebt: 30 * M });
  check("a debt figure on record is left to the $100M rule", debtUnrecorded(some.lines, some) === false && debtTrusted(some) === true && cashPosition(some).value === "+$60M", cashPosition(some));

  // Outside the US pool and inside finance the bill is not evidence of borrowings.
  const adr = co({ ...base, interestExpense: 38 * M }, { market: "ADR", accountingStandard: "IFRS" });
  const bank = co({ ...base, interestExpense: 38 * M }, { sic: 6022 });
  check("an IFRS filer's bill includes lease interest: not heard", debtUnrecorded(adr.lines, adr) === false && cashPosition(adr).label === "Net cash, no debt on record", cashPosition(adr));
  check("a bank's bill is paid to depositors: not heard", debtUnrecorded(bank.lines, bank) === false);
  check("without the company the rule is the $100M rule alone", debtReliable(bw.lines) === true && debtReliable({ ...base, interestExpense: 200 * M }) === false);

  // The trailing twelve months are heard the same way.
  const ttm = co({ ...base, totalDebt: 0 }, { ttm: { asOf: "2026-09-30", lines: { ...base, interestExpense: 40 * M } } });
  check("a trailing bill with no trailing debt figure withholds the record's debt rows", debtTrusted(ttm) === false && valuationModel(ttm).netDebt === null, [debtTrusted(ttm), valuationModel(ttm).netDebt]);

  // A repaid loan stops costing interest. Where the trailing twelve months run past the year end,
  // the year's debt stays unknown only if they still show borrowings.
  const later = (lines) => co({ ...base, interestExpense: 38 * M }, { ttm: { asOf: "2026-09-30", lines } });
  const repaid = later({ ...base, interestExpense: 0 });
  check("the bill has stopped and no debt is on the later balance sheet: read as the record has it",
    debtUnknownAtYearEnd(repaid) === false && debtTrusted(repaid) === true && cashPosition(repaid).label === "Net cash, no debt on record" && debtCaveat(repaid) === null, cashPosition(repaid));
  check("a debt figure on the later balance sheet keeps the year unknown", debtUnknownAtYearEnd(later({ ...base, interestExpense: 20 * M, totalDebt: 151 * M })) === true);
  check("so does a trailing bill that still implies borrowings with no figure behind it", debtUnknownAtYearEnd(later({ ...base, interestExpense: 36 * M })) === true && cashPosition(later({ ...base, interestExpense: 36 * M })).label === "Debt unknown, not none");
  check("a later debt line filed at zero releases it", debtUnknownAtYearEnd(later({ ...base, interestExpense: 5 * M, totalDebt: 0 })) === false);
  const sameDate = co({ ...base, interestExpense: 38 * M }, { ttm: { asOf: "2025-12-31", lines: { ...base, interestExpense: 0 } } });
  check("trailing figures on the year-end date are not later evidence", debtUnknownAtYearEnd(sameDate) === true);
  check("only the latest year's lines are judged with later evidence: the same figures as trailing lines stand on their own",
    debtReliable(repaid.lines, repaid) === true && debtReliable({ ...repaid.lines }, repaid) === false);

  // The $100M rule keeps its own wording, and where both speak the record's figures win.
  const ford = co({ ...base, totalAssets: 280000 * M, interestExpense: 1200 * M, totalDebt: 400 * M });
  check("over $100M against a debt figure it dwarfs: the under-captured wording stands",
    debtCaveat(ford)?.unrecorded === false && cashPosition(ford).label === "Debt under-captured — leverage unknown, not low" && entryFacts(ford).posture === "net position not read (debt under-captured)", cashPosition(ford));
  const aes = co({ ...base, totalAssets: 50000 * M, interestExpense: 1400 * M });
  check("over $100M with no debt figure at all: said in the record's figures",
    cashPosition(aes).label === "Debt unknown, not none" && /^FY2025 interest expense was \$1\.4B and the record holds no debt figure/.test(cashPosition(aes).note), cashPosition(aes));
  check("the cross-company gate is the US pool's: another pool keeps its per-year reading",
    roicOfRecord(base, { market: "JP", lines: { ...base, interestExpense: 200 * M }, history: [] }) === roicValue(base));

  // The current position must not read a small bill as debt-free where the guard says unknown.
  const quarterly = { asOf: "2026-03-31", balance: { cash: 5 * M, currentAssets: 30 * M, currentLiabilities: 20 * M } };
  const small = co({ ...base, totalAssets: 60 * M, interestExpense: 1.4 * M }, { quarterly });
  const quiet = co({ ...base, totalAssets: 6000 * M, interestExpense: 1.4 * M }, { quarterly });
  check("current position: debt stays unknown under a $1.4M bill on $60M of assets, and reads as none on $6B",
    currentPosition(small)?.totalDebt === null && currentPosition(quiet)?.totalDebt === 0, [currentPosition(small)?.totalDebt, currentPosition(quiet)?.totalDebt]);
}

// ownerCash: the "recently turned positive, after an earlier loss stretch" narrative requires an
// actual loss in the record; steadily-positive-but-thin reads plain.
{
  const yr = (fy, cfo) => ({ fy, lines: { revenue: 100, cashFromOps: cfo, capex: -1, depreciation: 1 } });
  const thinYears = [2019, 2020, 2021, 2022, 2023, 2024, 2025].map((fy) => yr(fy, 4)); // OE +3 every year
  const thin = { lines: thinYears[thinYears.length - 1].lines, history: thinYears };
  const t = ownerCash(thin);
  check("ownerCash: always-positive thin record carries no turn narrative",
    !/turned positive/i.test(t.label) && !/loss stretch/i.test(t.formula), t);
  const turnYears = [yr(2019, -5), yr(2020, -5), yr(2021, -5), yr(2022, -5), yr(2023, 4), yr(2024, 4), yr(2025, 4)];
  const turner = { lines: turnYears[turnYears.length - 1].lines, history: turnYears };
  const u = ownerCash(turner);
  check("ownerCash: a real loss stretch then 3 positive years still reads the turn",
    /turned positive/i.test(u.label), u);
}

// cashConversionCycle: an untagged inventory line on a goods business (a SIC maker/retailer, or a
// no-SIC filer whose cost of goods dominates revenue) is missing data — withhold, never print the
// fictional negative cycle. A services filer with no inventory line keeps its cycle.
{
  const base = { revenue: 1000, costOfRevenue: 700, receivables: 30, accountsPayable: 90 };
  check("ccc: retailer (SIC 5311) with untagged inventory → null",
    cashConversionCycle({ sic: "5311", lines: { ...base } }) === null, cashConversionCycle({ sic: "5311", lines: { ...base } }));
  const tagged = cashConversionCycle({ sic: "5311", lines: { ...base, inventory: 200 } });
  check("ccc: same retailer with inventory tagged computes (and is positive here)",
    tagged != null && parseInt(tagged.value) > 0, tagged);
  const svc = cashConversionCycle({ sic: "7372", lines: { revenue: 1000, costOfRevenue: 300, receivables: 80, accountsPayable: 40 } });
  check("ccc: services filer without inventory keeps its cycle", svc != null && /inventory leg is ~0/.test(svc.note), svc);
  check("ccc: no-SIC filer with cost of goods dominating revenue → null",
    cashConversionCycle({ lines: { ...base, costOfRevenue: 750 } }) === null, cashConversionCycle({ lines: { ...base, costOfRevenue: 750 } }));
  const jpSvc = cashConversionCycle({ lines: { revenue: 1000, costOfRevenue: 300, receivables: 80, accountsPayable: 40 } });
  check("ccc: no-SIC filer with a modest cost line keeps its cycle", jpSvc != null, jpSvc);
}

// ---- capital.mjs: the split-corroboration rule ----
// A true split restates the count and nothing else, so per-share revenue/dividends/assets drop by
// the split ratio at the boundary; a merger or an offering issues real shares, so per-share values
// stay continuous as filed. Only the corroborated case is rescaled, and by the snapped clean ratio.

// A 4-for-1 restatement with a ~5% buyback alongside (raw jump ×3.80): the factor must be exactly
// 4 — the raw ratio would scale the real buyback away (the Apple-FY2018 failure mode).
const split4 = splitFactorsByFy([
  { fy: 2016, shares: 100, revenue: 400, dividendsPaid: 10, totalAssets: 600 },
  { fy: 2017, shares: 96, revenue: 430, dividendsPaid: 11, totalAssets: 640 },
  { fy: 2018, shares: 365, revenue: 470, dividendsPaid: 12, totalAssets: 690 },
  { fy: 2019, shares: 350, revenue: 500, dividendsPaid: 13, totalAssets: 720 },
]);
check("split: corroborated 4-for-1 applies the snapped 4, never the raw 3.80",
  split4.get(2016) === 4 && split4.get(2017) === 4 && split4.get(2018) === 1, [...split4]);

// A stock merger: the count jumps 1.5x but revenue, dividends and assets scale with it — per-share
// values are continuous as filed, so nothing is rescaled (the Realty-Income/VEREIT failure mode).
const merger = splitFactorsByFy([
  { fy: 2016, shares: 100, revenue: 500, dividendsPaid: 60, totalAssets: 1000 },
  { fy: 2017, shares: 104, revenue: 525, dividendsPaid: 63, totalAssets: 1050 },
  { fy: 2018, shares: 156, revenue: 800, dividendsPaid: 95, totalAssets: 1500 },
  { fy: 2019, shares: 160, revenue: 830, dividendsPaid: 100, totalAssets: 1550 },
]);
check("split: a stock merger's 1.5x jump stays as filed", [...merger.values()].every((f) => f === 1), [...merger]);

// An IPO's conversion: per-share values read continuous at 2x (the converted shares were
// economically there all along), but the jump lands loosely above the clean ratio (×2.3) — a real
// split year moves the count only a few percent on its own, so the record stays as filed.
const ipo = splitFactorsByFy([
  { fy: 2019, shares: 95, revenue: 480, totalAssets: 900 },
  { fy: 2020, shares: 100, revenue: 500, totalAssets: 1000 },
  { fy: 2021, shares: 230, revenue: 620, totalAssets: 1150 },
  { fy: 2022, shares: 240, revenue: 700, totalAssets: 1300 },
]);
check("split: an IPO's loose 2.3x jump is not rewritten as a 2-for-1", [...ipo.values()].every((f) => f === 1), [...ipo]);

// ---- capital.mjs: the dividend-cut proxy ----
const capCo = (rows) => capitalHistory({ history: rows.map(([fy, sh, rev, div]) => ({ fy, lines: { sharesDiluted: sh, revenue: rev, dividendsPaid: div, totalAssets: rev * 2, cashFromOps: rev * 0.3, capex: rev * 0.05, netIncome: rev * 0.15 } })) });

// A one-year sub-10% wobble that recovers is the proxy (payment timing, preferred run-off), not a
// cut (the Danaher failure mode); a deep drop where the total paid really fell is a cut.
const wobble = capCo([[2020, 100, 900, 40], [2021, 100, 950, 37.6], [2022, 100, 1000, 44], [2023, 100, 1050, 48]]);
check("everCut: a recovering sub-10% wobble is not a cut", wobble && wobble.everCut === false, wobble && wobble.everCut);
const realCut = capCo([[2020, 100, 900, 40], [2021, 100, 950, 44], [2022, 100, 700, 30], [2023, 100, 750, 31]]);
check("everCut: a deep drop with the total paid falling is a cut", realCut && realCut.everCut === true, realCut && realCut.everCut);
// A mid-year issuance swells the denominator while the total paid still rose (the Takeda-Shire
// failure mode): the per-share proxy dips deep for one year, but nothing was cut.
const issuanceDip = capCo([[2020, 100, 900, 40], [2021, 100, 950, 40.4], [2022, 123, 1150, 40.8], [2023, 124, 1200, 50]]);
check("everCut: a denominator-only dip (total paid rose) is not a cut", issuanceDip && issuanceDip.everCut === false, issuanceDip && issuanceDip.everCut);

// ---- capital.mjs: funding deltas ----
// The drawdown an owner watches spans cash + short-term investments, and the long-term portfolio
// is surfaced separately (Apple funded returns by selling it down, not by borrowing).
const funding = capitalHistory({ history: [
  { fy: 2020, lines: { sharesDiluted: 100, revenue: 900, cashFromOps: 300, capex: 50, netIncome: 150, cashAndEquivalents: 20, shortTermInvestments: 47, longTermMarketable: 170, totalDebt: 79 } },
  { fy: 2021, lines: { sharesDiluted: 100, revenue: 950, cashFromOps: 310, capex: 50, netIncome: 155, cashAndEquivalents: 25, shortTermInvestments: 40, longTermMarketable: 150, totalDebt: 80 } },
  { fy: 2022, lines: { sharesDiluted: 100, revenue: 1000, cashFromOps: 320, capex: 50, netIncome: 160, cashAndEquivalents: 30, shortTermInvestments: 35, longTermMarketable: 120, totalDebt: 81 } },
  { fy: 2023, lines: { sharesDiluted: 100, revenue: 1050, cashFromOps: 330, capex: 50, netIncome: 165, cashAndEquivalents: 46, shortTermInvestments: 23, longTermMarketable: 78, totalDebt: 83 } },
] });
check("funding: cash delta spans cash + short-term investments; long-term portfolio surfaced",
  funding && funding.cashChange === 2 && funding.ltInvestChange === -92 && funding.debtChange === 4,
  funding && { cashChange: funding.cashChange, ltInvestChange: funding.ltInvestChange, debtChange: funding.debtChange });

// quarterPayables keeps the pure trade-payables concept and the combined payables-and-accrued
// concept apart (Coca-Cola, 2026-12-18: a 10-Q tagging only the combined concept shipped $15.6B as
// "accounts payable" beside a $6.0B record line).
const inst = (val, end, form = "10-Q") => ({ val, end, form, filed: end });
const apFacts = (tags) => ({ facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([t, rows]) => [t, { units: { USD: rows } }])) } });
const combOnly = quarterPayables(apFacts({
  AccountsPayableCurrent: [inst(5600, "2025-12-31", "10-K")],
  AccountsPayableAndAccruedLiabilitiesCurrent: [inst(21000, "2025-12-31", "10-K"), inst(15600, "2026-09-30")],
}), "2026-09-30", "2025-12-31");
check("quarterPayables: a combined-only quarter is carried as combined, never as accounts payable",
  combOnly.accountsPayable === null && combOnly.accountsPayableAndAccrued === 15600, combOnly);
const pureQ = quarterPayables(apFacts({
  AccountsPayableCurrent: [inst(6100, "2026-09-30")],
  AccountsPayableAndAccruedLiabilitiesCurrent: [inst(15600, "2026-09-30")],
}), "2026-09-30", "2025-12-31");
check("quarterPayables: the pure concept stands when the quarter tags it", pureQ.accountsPayable === 6100 && pureQ.accountsPayableAndAccrued === null, pureQ);
const noneQ = quarterPayables(apFacts({}), "2026-09-30", "2025-12-31");
check("quarterPayables: nothing tagged, nothing invented", noneQ.accountsPayable === null && noneQ.accountsPayableAndAccrued === null, noneQ);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
