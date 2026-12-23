#!/usr/bin/env node
// Build-time fundamentals pipeline.
//
// Reads src/data/universe.json (tickers + names), resolves each ticker to a CIK
// via SEC's official ticker map, pulls the latest annual (10-K) figures from the
// EDGAR XBRL "companyfacts" API, and writes src/data/fundamentals.json, the
// static dataset every fundamentals tool reads.
//
//   npm run fetch:fundamentals
//
// Needs outbound access to sec.gov / data.sec.gov. SEC asks for a descriptive
// User-Agent with contact info; override via SEC_USER_AGENT if you like.
// Free, no API key. Runs unattended in CI (see .github/workflows/fundamentals.yml).

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
// Pinned fetch, not the global: newer node builds bundle an undici (6.26+) whose socket teardown
// asserts the process to death mid-parse (nodejs/undici#5360) — the crash class that killed the
// August 10/12 evening wire runs in this script's per-filer leg. npm undici ≥8.6.0 drains the
// paused parser instead of asserting. See fetchWire.mjs for the full story.
import { fetch } from "undici";
import { passesQualityFloor } from "../src/lib/fundamentals.mjs";
import { normalizeShareScale, majorityShareRef, perShareWitness, settledShareCount, scaleBesideAnnual, seamWitnesses, currentStands, besideStanding } from "../src/lib/shareScale.mjs";
import { reconcileLeaseLadder, operatingLeaseLinesByYear } from "../src/lib/leases.mjs";
import { compactJson } from "../src/lib/dataFile.mjs";
import { historyDepth, splitDeepHistory } from "../src/lib/deepHistory.mjs";
import { industryLabelOf, sectorOfIndustry } from "../src/lib/shelves.mjs";
import { buildCikMap, CIK_OVERRIDE, resolveCikLive } from "./cikResolve.mjs";
import { hasInsuranceData, insuranceLines, fillClaimsFromRollforward, INSURANCE_LINE_NAMES } from "./insuranceLines.mjs";
import { hasBankData, banksLines, BANK_LINE_NAMES } from "./banksLines.mjs";
import { hasSoftwareData, softwareLines, SOFTWARE_LINE_NAMES } from "./softwareLines.mjs";
import { hasOilGasData, oilGasLines, OILGAS_LINE_NAMES } from "./oilGasLines.mjs";
import { rateRegulatedConceptCount, utilitiesLines } from "./utilitiesLines.mjs";
import { freshFilingMerge } from "./filingFacts.mjs";
import { equityByYear } from "./equityGate.mjs";
import { recordTrail } from "./trailingRevenue.mjs";
import { contractIsPart, otherIncomeYears } from "./revenueRead.mjs";
// Desk lines are deterministic extractions: the same facts give the same lines every run, so an
// absence is always a deliberate gate, never a transient tag miss — the field carry-over below
// must never resurrect one from a prior file (Wells Fargo's withheld charge-offs came back from
// the dead exactly this way, 2026-07-21).
const DESK_LINES = new Set([...INSURANCE_LINE_NAMES, ...BANK_LINE_NAMES, ...SOFTWARE_LINE_NAMES, ...OILGAS_LINE_NAMES]);
// Tier-2: the named dimensional targets (scripts/fetchDimensional.mjs), read from the filings'
// own inline XBRL where companyfacts is blind — Travelers' development, Cigna's insurance book,
// Centene's premium line, Wells Fargo's modern charge-offs. Merged as the LAST source: it fills
// what Tier-1 and the desks left null and never overrides them (the registry is designed to
// avoid core overlap; income lines that exist undimensioned are excluded from it).
let DIMENSIONAL = {};
try { DIMENSIONAL = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src", "data", "dimensional.json"), "utf8")).companies || {}; } catch {}
// The merge above is a SPREAD, and a spread lands last: for any line the record also builds by
// hand, "fills what Tier-1 left null" is a promise the code cannot keep by ordering alone. Lines
// named here are read from DIMENSIONAL at their own site, under their own never-override guard,
// and skipped by the spread. Capex is the first and the reason the exception exists — it is the
// second term of owner earnings, the record's most consequential subtraction, and the Tier-1
// fetcher already refuses to let its own keyhole and its own corroborated fill move a figure the
// chain read. Tier-2 gets no larger licence than they have.
const DIM_ROUTED_EARLIER = new Set(["capex"]);

const UA =
  process.env.SEC_USER_AGENT ||
  "Owner Scorecard research (ryanreinsant@gmail.com)";
const HEADERS = { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" };
const THROTTLE_MS = 150; // stay well under SEC's ~10 req/s guidance

const dataDir = path.join(process.cwd(), "src", "data");
const universe = JSON.parse(fs.readFileSync(path.join(dataDir, "universe.json"), "utf8"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Operating income, with a fallback for filers that don't tag OperatingIncomeLoss
// (Nike, IBM, the oil majors, much of pharma run gross profit straight to pretax):
// revenue minus total costs and expenses, else pretax (net income + tax) plus interest
// as an EBIT proxy. Returns null only when none of the inputs are present.
function deriveOpInc(opInc, rev, costsExp, ni, tax, interest) {
  if (opInc != null) return opInc;
  if (rev != null && costsExp != null) return rev - costsExp;
  if (ni != null && tax != null) return ni + tax + (interest || 0);
  return null;
}

// Title-case EDGAR's all-caps entityName for use as a display-name fallback when the
// universe doesn't carry a curated name. Keeps short all-caps acronyms (HP, AMD, IBM),
// normalizes the common legal suffixes, and lowercases the little joining words.
const NAME_FIXED = { INC: "Inc", "INC.": "Inc.", CORP: "Corp", "CORP.": "Corp.", CO: "Co", "CO.": "Co.", LTD: "Ltd", "LTD.": "Ltd.", LLC: "LLC", PLC: "PLC", LP: "LP", HLDGS: "Holdings", HLDG: "Holding", GRP: "Group", CL: "Class", NV: "NV", SA: "SA", AG: "AG", "&": "&" };
const NAME_SMALL = new Set(["a", "an", "and", "of", "the", "for"]);
function prettifyName(s) {
  if (!s) return null;
  return s.trim().split(/\s+/).map((w, i) => {
    const u = w.toUpperCase(), lo = w.toLowerCase();
    if (NAME_FIXED[u]) return NAME_FIXED[u];
    if (i > 0 && NAME_SMALL.has(lo)) return lo; // joining words, before the acronym rule
    if (w.length <= 3 && /^[A-Z0-9.&'-]+$/.test(w)) return w; // short all-caps: acronym/ticker
    return lo.charAt(0).toUpperCase() + lo.slice(1);
  }).join(" ") || null;
}

async function getJSON(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      // A 60s per-attempt timeout so a hung server can't freeze a scheduled run indefinitely; an
      // abort throws, which the retry loop treats like any transient failure.
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
      // An abandoned body leaves undici's parser paused on a live socket — the exact state whose
      // teardown crashes the process — so every early exit discharges it first.
      if (res.status === 429) {
        await res.body?.cancel().catch(() => {});
        await sleep(1000 * attempt);
        continue;
      }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${res.status}`); }
      return await res.json();
    } catch (err) {
      if (attempt === 4) throw err;
      await sleep(500 * attempt);
    }
  }
}

// Total debt is read by one library function for every balance date (the years, the trailing
// twelve months, the latest quarter), so the three cannot disagree on a rule.
import { DEBT_TAGS, debtByYear, debtSchedule, trailingDebt, liabilitiesWall } from "../src/lib/debt.mjs";
// Stock comp from the notes where the cash flow statement does not tag it, on two agreeing
// witnesses (src/lib/stockComp.mjs).
import { STOCK_COMP_EXPENSE, STOCK_COMP_EQUITY, stockCompWitnessed, stockCompFromNotes } from "../src/lib/stockComp.mjs";

// Concept tags in priority order. Companies report under different tags, so we
// try each and take the first that yields a usable annual figure.
const CONCEPTS = {
  operatingIncome: ["OperatingIncomeLoss"],
  costsAndExpenses: ["CostsAndExpenses"], // total operating costs incl COGS; revenue − this = operating income
  // InterestExpenseOperating is the FASB successor after InterestExpense's 2023 deprecation
  // (banks desk, 2026-07-21): banks that migrated (PNC, M&T) went dark on the legacy tag and
  // their current lines silently served the FY2023 value as current. Overlap years verified
  // equal to the dollar at every filer tested.
  interestExpense: ["InterestExpense", "InterestExpenseOperating", "InterestExpenseNonoperating", "InterestAndDebtExpense"],
  revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "RevenueFromContractWithCustomerIncludingAssessedTax", "OilAndGasRevenue", "RevenueMineralSales"],
  netIncome: ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"],
  cashFromOps: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
  // The cash-flow depreciation (+amortization) add-back, the maintenance-capex proxy the
  // steady-state owner-earnings lens subtracts from operating cash flow. Most filers report a
  // combined depreciation-and-amortization line (the leading tags). Microsoft and Alphabet
  // report no combined add-back at all, only plain "Depreciation" (of property and equipment:
  // $22.0B and $21.1B in FY2025), so they read null and the steady-state lens could not run on
  // the very names the AI build-out makes it matter for. "Depreciation" is listed last as a
  // fallback: it fills those names without changing any filer that already reports a combined
  // figure, and property-and-equipment depreciation is the right match for capex, which buys
  // exactly that.
  depreciation: ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization", "DepreciationAmortizationAndOther", "DepreciationDepletionAndAmortizationNonproduction", "CostOfGoodsAndServicesSoldDepreciationAndAmortization", "Depreciation"],
  // Amortization of acquired intangibles, as its own line (oe-bridge survey Build 2). ONE tag,
  // deliberately no synonyms: CapitalizedContractCostAmortization is the software desk's
  // contract-cost animal and DeferredPolicyAcquisitionCostAmortizationExpense is insurance DAC —
  // folding either in would rebuild the scope-mixing this survey exists to kill. 1,875 pool
  // filers tag it; a filer without it stores nothing (AVGO's FY2020-22 hole stays ABSENT,
  // never zero — the page states the absence).
  intangibleAmortization: ["AmortizationOfIntangibleAssets"],
  // Capex is the cash spent on the property and equipment the business runs on. The standard tag
  // covers most filers, but whole industries tag it their own way and otherwise read null (owner
  // earnings then can't net out reinvestment): oil & gas as oil-and-gas property, utilities as
  // regulated property, a water utility as water systems, and many filers (ADP, EA) only carry the
  // "Other" PP&E line. Ordered most-complete-first, so a filer reporting the standard total keeps
  // it and the variants fill only the names that miss it; the first tag with data per year wins,
  // never summed, so nothing double-counts.
  capex: [
    "PaymentsToAcquirePropertyPlantAndEquipment",
    "PaymentsToAcquireProductiveAssets",
    "PaymentsToAcquireOilAndGasPropertyAndEquipment",
    "PaymentsToAcquireOilAndGasProperty",
    "PaymentsToExploreAndDevelopOilAndGasProperties",
    "PaymentsToAcquireRegulatedProperty",
    "PaymentsForCapitalImprovements",
    "PaymentsToAcquireWaterAndWasteWaterSystems",
    "PaymentsToAcquireMachineryAndEquipment",
    "PaymentsToAcquireOtherPropertyPlantAndEquipment",
  ],
  // NO FURTHER CAPEX RUNG IS ADMISSIBLE, and the reason is worth keeping (2026-08-01). Five more
  // elements each carry the whole printed capital-expenditure line at some real filer —
  // Essential Utilities tags its $1.43B of plant additions as PaymentsToAcquireBuildings, Middlesex
  // Water and H2O America use the segment-note additions element, Dominion the net productive-assets
  // element, Con Edison PaymentsForConstructionInProcess — and every one of them is a mere COMPONENT
  // at other filers. Measured over the whole EDGAR frame for CY2024: PaymentsToAcquireBuildings
  // agrees with the standard chain at 0 of the 9 filers reporting both (Live Nation's buildings line
  // is $20M against $647M of capex), PaymentsForConstructionInProcess at 1 of 17 (Southwest's $26M
  // against $2,054M), the segment-note element at 37 of 48, PropertyPlantAndEquipmentAdditions at 33
  // of 88. Walking any of them blind buys a handful of true figures with a long tail of false ones.
  // See the capex keyhole below for what was shipped instead, and why even a per-filer
  // overlap-agreement gate was refused.
  longTermDebt: ["LongTermDebtNoncurrent", "LongTermDebt"],
  currentDebt: ["LongTermDebtCurrent", "DebtCurrent"],
  // Aggregate total-debt tags for filers whose borrowings sit outside the standard
  // noncurrent/current pair, e.g. a securitized or secured-note structure like
  // Domino's ~$5B. Used only as a floor via max(), so it can correct under-capture
  // but never reduce a figure the component tags already got right.
  debtTotal: [
    "DebtAndCapitalLeaseObligations",
    "DebtLongtermAndShorttermCombinedAmount",
    "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
    "LongTermDebtAndCapitalLeaseObligations",
    "SecuredLongTermDebt",
    "SecuredDebt",
    "SeniorNotes",
    "SeniorLongTermNotes",
    "SeniorNotesNoncurrent",
    "NotesPayableNoncurrent",
    "LongTermNotesPayable",
    "NotesPayable",
    // Convertible-note structures (Dexcom, ServiceNow, Cadence) that don't tag the
    // standard long-term-debt concept.
    "ConvertibleDebtNoncurrent",
    "ConvertibleLongTermNotesPayable",
    "ConvertibleNotesPayableNoncurrent",
    // REIT and unsecured-borrower presentations that split debt outside the standard pair.
    "UnsecuredDebt",
    "UnsecuredLongTermDebt",
    "LongTermLineOfCredit",
    "OtherLongTermDebtNoncurrent",
  ],
  // The filer's own pretax subtotal (record-table survey Build 5): the tax rate's honest
  // denominator, and the coming income-statement row. Two-element ladder per the desk census.
  pretaxIncome: [
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
  ],
  incomeTaxExpense: ["IncomeTaxExpenseBenefit"],
  costOfRevenue: ["CostOfGoodsAndServicesSold", "CostOfRevenue", "CostOfGoodsSold"],
  // Operating cost drivers below the gross-margin line: the buckets between gross profit and
  // operating income, surfaced so a reader can see where each revenue dollar goes. Overhead (SG&A)
  // and the research a business plows back in; R&D intensity is itself a moat tell, a durable
  // investment for some, a treadmill others must run just to stand still.
  // Overhead, and the reconstruction that makes it honest. Software and much of modern services
  // never file the combined element at all: they file selling-and-marketing and general-and-
  // administrative separately. Reading the second alone and labelling it SG&A drops the entire
  // customer-acquisition outlay — Salesforce printed 7% of revenue where the truth is 42%, Adobe
  // 7% against 34%, Oracle 2% against 15%. The two legs are kept as their own chains so the sum
  // can be rebuilt where both exist; G&A alone still stands where a filer genuinely runs no
  // selling line (a REIT, a closed-end manager), which is the honest reading for those.
  sgaExpense: ["SellingGeneralAndAdministrativeExpense"],
  sellingMarketing: ["SellingAndMarketingExpense"],
  generalAdministrative: ["GeneralAndAdministrativeExpense"],
  // Adobe files no plain R&D element at all; the software-specific successor carries the whole
  // series ($4,294M FY2025), and it is also the live tag behind Take-Two's and ACI Worldwide's
  // decade-stale figures.
  researchDevelopment: [
    "ResearchAndDevelopmentExpense",
    "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
    "ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost",
  ],
  stockBasedComp: ["ShareBasedCompensation"],
  // PaymentsOfOrdinaryDividends appended 2026-07-28 (utilities desk survey): Duke tags all three
  // elements but the first two stopped covering recent years — the Oracle tag-migration shape — so
  // $3.30B of dividends read as absent. A per-year ladder means the append serves only the years the
  // earlier rungs lack; 32 cached filers gain a dividends line, none loses one.
  dividendsPaid: ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends"],
  buybacks: ["PaymentsForRepurchaseOfCommonStock"],
  // Cash actually spent buying other businesses, the direct measure of how acquisitive a company
  // is. Paired with goodwill on the balance sheet and impairments on the income statement, it tells
  // the whole M&A story: what was spent, what still sits on the books, and what was written off.
  acquisitionSpend: ["PaymentsToAcquireBusinessesNetOfCashAcquired", "PaymentsToAcquireBusinessesAndInterestInAffiliates", "PaymentsToAcquireBusinessesGross"],
  // Shares actually repurchased in the year (a count, not cash), so the average price paid
  // can be deduced as buyback cash ÷ shares. Not every filer tags it (some retire shares
  // straight off), so it fills the price read where present and is silent where not.
  repurchasedShares: ["StockRepurchasedDuringPeriodShares", "StockRepurchasedAndRetiredDuringPeriodShares", "TreasuryStockSharesAcquired"],
  stockholdersEquity: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  cashAndEquivalents: [
    "CashAndCashEquivalentsAtCarryingValue",
    "CashCashEquivalentsAndShortTermInvestmentsAtCarryingValue",
    "CashCashEquivalentsAndShortTermInvestments",
    // ASU 2016-18 (effective 2018) folded restricted cash into the cash-flow reconciliation total,
    // and some filers — Berkshire among them — stopped tagging the plain balance-sheet line, so
    // without this their cash reads blank from 2018 on and falls back to a stale pre-2018 value.
    // Restricted cash is included but is immaterial for nearly all filers; the period-merge keeps the
    // plain line above where a filer still reports it.
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
  ],
  // Liquid securities held alongside cash, netted against debt for a truer
  // leverage read (a company like Apple parks most of its war chest here, not in
  // "cash"). Marketable-securities tags only, so strategic/illiquid stakes stay out.
  shortTermInvestments: ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesCurrent", "OtherShortTermInvestments"],
  longTermMarketable: ["MarketableSecuritiesNoncurrent", "AvailableForSaleSecuritiesNoncurrent"],
  // Receivables: the primary tag alone left ~235 large operating businesses (Albertsons, Alaska Air,
  // AMETEK) reading null, which then broke their quick ratio and cash-conversion cycle. Fallbacks are
  // net, current trade-receivable concepts only — never a gross or long-term tag that would distort.
  receivables: ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent", "AccountsReceivableNet"],
  // Inventory: the primary tag missed retailers (AutoZone, Gap, Dollar Tree) and aerospace (Boeing),
  // which tag the SAME total under a presentation-specific concept. Fallbacks each represent the
  // company's whole net inventory, so a fallback only fills a name the primary missed.
  inventory: ["InventoryNet", "RetailRelatedInventory", "InventoryNetOfAllowancesCustomerAdvancesAndProgressBillings", "InventoryFinishedGoodsNetOfReserves"],
  accountsPayable: ["AccountsPayableCurrent", "AccountsPayableTradeCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"],
  currentAssets: ["AssetsCurrent"],
  currentLiabilities: ["LiabilitiesCurrent"],
  totalLiabilities: ["Liabilities"],
  // Deferred revenue / contract liabilities: cash customers paid IN ADVANCE of delivery. A growing
  // balance is float and a pricing-power tell — people pre-pay for a business they trust (subscriptions,
  // memberships, SaaS). The post-2018 tag is ContractWithCustomerLiability; older filers use DeferredRevenue.
  deferredRevenueCurrent: ["ContractWithCustomerLiabilityCurrent", "DeferredRevenueCurrent", "DeferredRevenueAndCreditsCurrent"],
  deferredRevenueNoncurrent: ["ContractWithCustomerLiabilityNoncurrent", "DeferredRevenueNoncurrent", "DeferredRevenueAndCreditsNoncurrent"],
  // Operating-lease liabilities (on the balance sheet since ASC 842, 2019): the real obligation a
  // retailer, airline or restaurant carries that pre-842 sat off-balance-sheet. Buffett mentally adds
  // leases to debt; captured so true leverage (debt + leases) can be shown.
  operatingLeaseCurrent: ["OperatingLeaseLiabilityCurrent"],
  operatingLeaseNoncurrent: ["OperatingLeaseLiabilityNoncurrent"],
  // The lease-maturity ladder (ASC 842): when the lease payments come due, by year. These are cleanly,
  // non-dimensionally tagged in XBRL — one consolidated value per bucket — so the lease wall is recovered
  // from structured data, not footnote text, and self-reconciles (sum of the buckets = the undiscounted
  // total; that less the imputed interest = the discounted liability on the balance sheet). The companion
  // to the debt wall: a retailer's, airline's or restaurant's real-estate leverage, the obligation Buffett
  // adds back to debt to see the true fixed-claim schedule.
  operatingLeaseLiability: ["OperatingLeaseLiability"],
  // The weighted-average discount rate the lease note discloses (an instant, unit "pure"): the rate
  // the liability was discounted at, and so the interest inside a year's rent. Stored per year beside
  // the liability so a return on capital can count the leased capital (lib/leases.mjs).
  operatingLeaseDiscountRate: ["OperatingLeaseWeightedAverageDiscountRatePercent"],
  opLeaseY1: ["LesseeOperatingLeaseLiabilityPaymentsDueNextTwelveMonths"],
  opLeaseY2: ["LesseeOperatingLeaseLiabilityPaymentsDueYearTwo"],
  opLeaseY3: ["LesseeOperatingLeaseLiabilityPaymentsDueYearThree"],
  opLeaseY4: ["LesseeOperatingLeaseLiabilityPaymentsDueYearFour"],
  opLeaseY5: ["LesseeOperatingLeaseLiabilityPaymentsDueYearFive"],
  opLeaseAfter: ["LesseeOperatingLeaseLiabilityPaymentsDueAfterYearFive"],
  opLeaseUndiscounted: ["LesseeOperatingLeaseLiabilityPaymentsDue"],
  opLeaseImputed: ["LesseeOperatingLeaseLiabilityUndiscountedExcessAmount"],
  financeLeaseLiability: ["FinanceLeaseLiability"],
  finLeaseY1: ["FinanceLeaseLiabilityPaymentsDueNextTwelveMonths"],
  finLeaseY2: ["FinanceLeaseLiabilityPaymentsDueYearTwo"],
  finLeaseY3: ["FinanceLeaseLiabilityPaymentsDueYearThree"],
  finLeaseY4: ["FinanceLeaseLiabilityPaymentsDueYearFour"],
  finLeaseY5: ["FinanceLeaseLiabilityPaymentsDueYearFive"],
  finLeaseAfter: ["FinanceLeaseLiabilityPaymentsDueAfterYearFive"],
  finLeaseUndiscounted: ["FinanceLeaseLiabilityPaymentsDue"],
  finLeaseImputed: ["FinanceLeaseLiabilityUndiscountedExcessAmount"],
  // Net property, plant & equipment, and the operating-lease right-of-use asset (the leased plant a
  // retailer, airline, theater or warehouse operator runs on — on the balance sheet since ASC 842).
  // Together these measure how asset-heavy the operation truly is: the signal that separates a
  // capital-intensive operator from an asset-light platform when SIC and margins alone mislead
  // (a data-center operator that owns its servers; a theater chain that leases its screens).
  // The plain net-plant element dies at filers who moved to the combined property-and-finance-
  // lease presentation their own balance sheet now shows: Meta's stops at 2018 and Alphabet's at
  // FY2024, which is why Meta's asset intensity read its 2018 balance of $24.7B against a true
  // $176.4B. The successor carries finance-lease right-of-use assets alongside owned property,
  // which is the line as the filer presents it, so the basis is the filer's own.
  netPPE: [
    "PropertyPlantAndEquipmentNet",
    "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization",
    // Utilities tag their plant under the PublicUtilities family and often nothing else —
    // Southern's net plant is $114.4B under this tag with no plain PP&E-net anywhere (record-
    // table survey Build 3, 2026-07-31). Trailing rung: fills only where the plain tags are dark.
    "PublicUtilitiesPropertyPlantAndEquipmentNet",
  ],
  operatingLeaseAsset: ["OperatingLeaseRightOfUseAsset"],
  sharesDiluted: [
    "WeightedAverageNumberOfDilutedSharesOutstanding",
    "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
    "WeightedAverageNumberOfSharesOutstandingBasic",
    // Partnerships and former partnerships (Blackstone, KKR before its 2018 conversion) report
    // weighted-average units, not shares.
    "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted",
    "WeightedAverageLimitedPartnershipUnitsOutstanding",
  ],
  // Period-end share count, an instant fallback for filers that report no weighted average:
  // asset managers and former partnerships (KKR, Brookfield) tag only shares outstanding, so
  // they read null otherwise. Used only where the weighted-average series is empty for a year,
  // so a clean filer is unaffected. Outstanding only, never "issued" (which includes treasury
  // stock and so overstates the real count).
  sharesOutstanding: ["CommonStockSharesOutstanding"],
  // --- banking & insurance (the financials archetype; null for industrials) ---
  netInterestIncome: ["InterestIncomeExpenseNet"],
  noninterestIncome: ["NoninterestIncome"],
  noninterestExpense: ["NoninterestExpense"],
  // The banks desk's F1 (docs/banks-desk-survey.md, 2026-07-21): the legacy chain died at BAC
  // after FY2019 and C after FY2018, leaving YEARS-STALE values in the current lines (BAC showed
  // FY2019's 3.59B as FY2025). The two recovery tags agree exactly in every overlap year tested
  // and carry the series through FY2025; the never-present ProvisionForCreditLossExpenseReversal
  // is dropped. Post-death years read loans-only scope where the filed total is dead — the
  // narrower filed fact, never a rebuilt total (Wave A adds the scope label and off-BS line).
  provisionForCreditLosses: ["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForLoanAndLeaseLosses", "ProvisionForLoanLossesExpensed", "FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal"],
  totalAssets: ["Assets"],
  // The insurer portfolio total, as-filed (record-table survey Build 7): the single subtotal an
  // insurer's balance sheet leads with. No component construction — 88 of the 105-insurer cohort
  // tag it; the rest (Berkshire, Aflac) file components only and show an honest dash.
  investments: ["Investments"],
  deposits: ["Deposits"],
  goodwill: ["Goodwill"],
  intangibleAssets: ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"],
  // Impairment write-downs (a flow, not a balance): the year a company admits an asset is worth
  // less than its carrying value. A goodwill or acquired-intangible write-off is the cleanest tell
  // that management overpaid for a past acquisition — Buffett's economic-versus-accounting-goodwill
  // point, where the write-down is the admission. Other asset impairments are the broader version.
  // Lumpy and usually zero; captured to show the pattern across the record, not for precision.
  goodwillImpairment: ["GoodwillImpairmentLoss", "GoodwillAndIntangibleAssetImpairment"],
  assetImpairment: ["AssetImpairmentCharges", "ImpairmentOfLongLivedAssetsHeldForUse", "ImpairmentOfIntangibleAssetsExcludingGoodwill", "ImpairmentOfIntangibleAssetsFinitelived", "TangibleAssetImpairmentCharges"],
  // --- REITs (the reit archetype): FFO = net income + real-estate D&A − gains on sale ---
  gainOnSaleRealEstate: ["GainLossOnSaleOfPropertiesNetOfApplicableIncomeTaxes", "GainLossOnDispositionOfRealEstate", "GainsLossesOnSalesOfInvestmentRealEstate", "GainLossOnSaleOfProperties", "GainLossOnDispositionOfAssets1"],
  realEstateGross: ["RealEstateInvestmentPropertyAtCost", "RealEstateGrossAtCarryingValue"],
  // Interest a developer charges into the cost of what it is building rather than against the
  // year's earnings. It is money genuinely paid to lenders, and leaving it out of a coverage ratio
  // flatters exactly the trusts doing the most building — Boston Properties capitalised $51m in
  // FY2025, Simon $31m, AvalonBay $50m.
  interestCapitalized: ["InterestCostsCapitalized", "InterestCostsCapitalizedAdjustment"],
  // --- insurers (financials, the underwriting + float lens) ---
  premiumsEarned: ["PremiumsEarnedNet", "PremiumsEarnedNetPropertyAndCasualty"],
  // The health variants (managed-care desk, ratified 2026-07-21): PolicyholderBenefits...HealthCare
  // makes UNH/CNC/HUM's series direct (overlaps agree to the dollar) instead of leaning on the
  // rollforward fill; the deprecated HealthCareOrganization element carries Molina's 2009-2018,
  // and the rollforward fill bridges its no-overlap butt joint into the modern years (the seam
  // identity is exact both sides, 2012-2025).
  claimsIncurred: ["PolicyholderBenefitsAndClaimsIncurredNet", "PolicyholderBenefitsAndClaimsIncurredHealthCare", "IncurredClaimsPropertyCasualtyAndLiability", "PolicyholderBenefitsAndClaimsIncurredHomeAndAutomobile", "HealthCareOrganizationHealthCareCostsGross"],
  underwritingExpense: ["OtherUnderwritingExpense", "DeferredPolicyAcquisitionCostAmortizationExpense"],
  // The full combined-ratio numerator in one tag (losses + loss-adjustment + all
  // underwriting expenses), which our component pick of a single expense line misses.
  lossesAndExpenses: ["BenefitsLossesAndExpenses", "PolicyholderBenefitsAndClaimsIncurredNetAndOtherUnderwritingExpense"],
  // InvestmentIncomeNet fills years the primary tag lacks (insurance desk F1: Arch Capital tags
  // only the variant, and read as null for all ten displayed years). Per-year fallback: a filer
  // with the primary tag is untouched.
  investmentIncome: ["NetInvestmentIncome", "InvestmentIncomeNet", "InvestmentIncomeInterestAndDividend"],
  // FPB removed from this chain (managed-care desk F8, ratified 2026-07-21): it made Cigna's
  // legacy life book read as medical float. Future policy benefits is its own desk line now;
  // this chain is the claims liability only.
  lossReserves: ["LiabilityForClaimsAndClaimsAdjustmentExpense"],
};

// A REIT's top line is rental income, which many tag under a lease or real-estate concept
// rather than the contract-revenue line a product company uses. With the generic order, a
// REIT that also tags a small fee line first (Extra Space reads $129M against ~$3.3B of
// rent, American Tower $936M against ~$11B) loses its real revenue, so for REITs we look
// at the lease and real-estate tags first. Used only for SIC 6500-6799, so an excise-heavy
// filer's gross "Revenues" tag never displaces a product company's net contract revenue.
const REIT_REVENUE = [
  "RealEstateRevenueNet",
  "OperatingLeaseLeaseIncome",
  "OperatingLeasesIncomeStatementLeaseRevenue",
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
];

// An insurer's top line is premiums plus net investment income plus fees, all booked under the total
// "Revenues" tag; the ASC 606 contract-revenue tag captures only the fee sliver (MetLife $2.4B against
// a ~$72B total). So for insurance carriers we prefer the total and take the largest — the same safe
// pick-max used for REIT rent, since premiums carry no excise and the size comparison holds.
const INSURER_REVENUE = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"];

// A bank's top line is total revenue — net interest income plus noninterest income. Most tag it under
// "Revenues" (JPMorgan, Bank of America, Citigroup), but some re-tagged the same total as
// "RevenuesNetOfInterestExpense" — Wells Fargo did so after 2019, which stranded its whole record at
// the last year it used "Revenues" (the ASC 606 contract tag captures only the noninterest fee sliver,
// so it must never win). First-tag-wins, not pick-max: "Revenues" still wins wherever a bank reports
// it, so the banks already read correctly are unchanged; the net-of-interest total only fills the years
// a filer left "Revenues" blank. The ASC 606 contract tag is deliberately excluded — for a bank it is
// only the noninterest fee sliver, never the top line — so a year with no combined total is filled
// from net-interest-income + noninterest-income components instead (see the reconstruction below).
// Used for depository SICs (6020-6079).
const BANK_REVENUE = ["Revenues", "RevenuesNetOfInterestExpense"];

// An aircraft, equipment or fleet lessor (Air Lease, United Rentals, AerCap) books its top line as the
// combined "Revenues" total — basic rents plus maintenance, interest and asset-sale revenue. The ASC 606
// contract tag captures only the services sliver a lessor also earns (Air Lease $0.33B against a $3.0B
// total, United Rentals $3.7B against $16.1B), so the total must win. Like REIT rent, lease income
// carries no excise, so taking the largest across these tags is safe — it never overstates. SIC 7359
// (equipment rental & leasing).
const LESSOR_REVENUE = ["Revenues", "OperatingLeaseLeaseIncome", "OperatingLeasesIncomeStatementLeaseRevenue", "RevenueNotFromContractWithCustomer", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"];

// A regulated utility's top line commonly lives under the industry tag
// "RegulatedAndUnregulatedOperatingRevenue" — DTE stopped tagging "Revenues" entirely at Q1 2018
// and reports ONLY under it, which stranded DTE's TTM on 2018 quarters for years while the annual
// record limped along on the contract tag other utilities use. "Revenues" stays first (the years
// it exists it is the complete total); the utility tag and the contract tags fill the years a
// filer leaves it blank. Electric/gas/water/sanitary SICs (4900–4991).
const UTILITY_REVENUE = ["Revenues", "RegulatedAndUnregulatedOperatingRevenue", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"];

// Security broker-dealers AND asset managers share SIC 6211 but tag opposite ways: Morgan Stanley
// and Goldman book the total as "RevenuesNetOfInterestExpense" (the ASC 606 contract tag is only
// their fee sliver and must never win), while BlackRock's top line IS contract revenue — nearly
// all fees — and its "Revenues" tag carries a partial figure that stranded at FY2024 ($12.8B
// against a $24.2B contract-tag total). So 6211 reads pick-max across all three: for a
// broker-dealer the net-of-interest total always exceeds its fee sliver, and for an asset manager
// the contract total always exceeds the stray partial — the largest is the real top line in both,
// and fee revenue carries no excise so the size comparison is safe.
const BROKER_REVENUE = ["Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerExcludingAssessedTax"];

// The revenue tags a filer's industry calls for (see the REIT/insurer/bank/utility notes above):
// rent-first for REITs, the combined total for insurers and banks, the contract-revenue
// order for everyone else. Shared with the wire, which reads the same top line per filing.
//
// The utility branch is DATA-DRIVEN, not SIC-driven: the 4900–4991 band also holds waste haulers
// and midstream partnerships whose "Revenues" tag is a gross pre-eliminations figure (Republic
// Services: ~15% above its real top line every year) or an abandoned pre-merger series (Kinetik),
// so re-prioritizing "Revenues" first by SIC alone silently corrupts them. Only a filer that
// actually reports under the utility industry tag gets the utility list; everyone else in the
// band keeps the default contract-first order, exactly as before. Callers without facts on hand
// (none today) get the safe default too.
const TOTAL_FIRST = ["Revenues", ...CONCEPTS.revenue.filter((t) => t !== "Revenues")];
function revenueTagsFor(sic, facts) {
  const sicN = Number(sic) || 0;
  if (sicN >= 6500 && sicN <= 6799) return REIT_REVENUE;
  if (sicN >= 6300 && sicN <= 6399) return INSURER_REVENUE;
  if (sicN >= 6020 && sicN <= 6079) return BANK_REVENUE;
  // Equipment/aircraft/fleet lessors: the combined "Revenues" total, largest-wins, never the contract
  // sliver (see LESSOR_REVENUE).
  if (sicN === 7359) return LESSOR_REVENUE;
  // Broker-dealers and asset managers: pick-max across the totals (see BROKER_REVENUE).
  if (sicN === 6211) return BROKER_REVENUE;
  // A regulated utility's statement total is "Operating Revenue" (us-gaap:Revenues); the ASC 606
  // contract tag many of them also file is a subtotal that excludes alternative-revenue programs.
  // The gate was one tag's presence, which missed CMS Energy — its quarterly revenue served the
  // contract subtotal ($1,842M against the statement's $1,920M, verified on the filing) — so it
  // now also fires on the utilities desk's own membership test, the >=5 rate-regulated-concept
  // count (candidate-scoped by the SIC range here; merchant generators fail the count and keep
  // the general ladder).
  if (sicN >= 4900 && sicN <= 4991 &&
    (facts?.facts?.["us-gaap"]?.RegulatedAndUnregulatedOperatingRevenue || rateRegulatedConceptCount(facts) >= 5)) return UTILITY_REVENUE;
  // The contract element is only a part at some companies in every other industry too: Herc's rent,
  // Circle's interest on its reserves, WEX's card finance fees. Their own figures say so.
  if (contractIsPart(facts)) return TOTAL_FIRST;
  return CONCEPTS.revenue;
}

const days = (a, b) => Math.abs((new Date(b) - new Date(a)) / 86400000);

// ---- value extraction (tag-merged) ----
// EDGAR concepts get renamed and companies switch tags, so one tag can go stale
// mid-decade. Merge across the candidate tags in priority order: a higher-priority
// tag wins a year; lower-priority tags fill the years it lacks (so a stale tag is
// supplemented, not frozen). Within a tag, the latest filing wins, picking up
// restatements and split adjustments. Keyed by PERIOD-end year, not filing fy.

// pickMax=true takes the largest value per year across the tags instead of the first
// present. Used for REIT revenue, where rent may be the whole top line for one trust
// (tagged under a lease concept) and only a slice for another that books the complete
// total under "Revenues"; the largest is the real top line in both. Rent carries no
// excise tax, so the size comparison is safe here in a way it would not be for a
// product company whose gross "Revenues" includes excise.
// A 52/53-week filer whose year ends in the first days of January is reporting the year that
// just closed, not the one that opened a day or two earlier. Leidos's period ended 2026-01-02 is
// its fiscal 2025 by its own accession; the calendar year of the period end labels it 2026, and
// then collides it with the real 2026 so one whole year vanishes from the record — Leidos lost
// FY2020 and Cadence lost FY2021 that way. Late-January enders (Salesforce, Autodesk, and twenty
// more on the software shelf) are NOT affected and must not shift, hence the first-fortnight test.
// EDGAR's own fy field is not a substitute: it is filing-scoped, so every comparative column in a
// 10-K inherits the filing's year, and it is outright wrong for Salesforce.
const fyOfEnd = (end) => {
  const d = new Date(end);
  const y = d.getUTCFullYear();
  return d.getUTCMonth() === 0 && d.getUTCDate() <= 14 ? y - 1 : y;
};

function annualByYear(facts, tags, unit = "USD", pickMax = false, conflictTakesLarger = false) {
  const out = {};
  for (const tag of tags) {
    const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
    if (!units) continue;
    const perTag = {};
    for (const u of units) {
      if (!u.form || !u.form.startsWith("10-K") || !u.start || !u.end) continue;
      const dur = days(u.start, u.end);
      if (dur < 350 || dur > 380) continue;
      const fy = fyOfEnd(u.end);
      if (!perTag[fy] || (u.filed || "") > (perTag[fy].filed || ""))
        // `tag` is provenance (oe-bridge survey Build 2): which concept won the year. Value-
        // neutral — valuesByYear/latestEntry never read it — but every seam gate downstream
        // is undecidable without it (the DHR lesson: a 3x collapse that was a tag switch).
        perTag[fy] = { val: u.val, end: u.end, filed: u.filed || "", accn: u.accn, form: u.form, tag };
    }
    for (const fy in perTag) {
      if (!(fy in out)) { out[fy] = perTag[fy]; continue; }
      if (pickMax && perTag[fy].val > out[fy].val) { out[fy] = perTag[fy]; continue; }
      // A near-synonym further down the chain can carry an order-of-magnitude larger figure for
      // the same year, which means the two elements are not the same scope: the smaller is a
      // component wearing the total's name. Caterpillar tags $49M under cost of goods and services
      // sold beside $44,752M under cost of revenue, and taking the first-listed tag printed a
      // 99.9% gross margin for a manufacturer. Where the gap is that wide the larger is the total;
      // where it is narrow (one element including depreciation and the other not) chain order
      // still decides, because that is a presentation choice and not a scope error.
      if (conflictTakesLarger && perTag[fy].val > out[fy].val * 10) {
        console.warn(`  ! ${tags[0]} ${fy}: a later chain tag reports ${(perTag[fy].val / out[fy].val).toFixed(0)}x more — taking the larger as the total`);
        out[fy] = perTag[fy];
      }
    }
  }
  return out;
}

// Balance-sheet instants, pinned to the fiscal calendar (the banks desk's F2, 2026-07-21): a
// 10-K's XBRL carries interim balances too (quarterly comparatives, transition-date openings),
// and binning instants by end-date YEAR alone lets a dead tag's mid-year balance survive as the
// fiscal year's value (BAC's loan tag died mid-2020 and its 2020-06-30 balance would read as
// FY2020; the LDTI opening-balance trap the insurance verify caught is the same failure). Where
// the company's fiscal calendar is known (fyEnds: fy → the year's period-end date, from the
// revenue record), an instant must sit within 14 days of the year's actual end (52/53-week
// tolerance) or it is not that year's balance. Years outside the known calendar keep the old
// latest-end-then-latest-filed rule, so an instant-only tag never goes dark wholesale.
function instantByYear(facts, tags, unit = "USD", fyEnds = null) {
  const out = {};
  for (const tag of tags) {
    const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
    if (!units) continue;
    const perTag = {};
    for (const u of units) {
      if (!u.form || !u.form.startsWith("10-K") || !u.end || u.start) continue;
      const fy = fyOfEnd(u.end);
      const anchorEnd = fyEnds?.[fy];
      if (anchorEnd && Math.abs(days(anchorEnd, u.end)) > 14) continue;
      const cur = perTag[fy];
      if (!cur || u.end > cur.end || (u.end === cur.end && (u.filed || "") > (cur.filed || "")))
        perTag[fy] = { val: u.val, end: u.end, filed: u.filed || "" };
    }
    for (const fy in perTag) if (!(fy in out)) out[fy] = perTag[fy];
  }
  return out;
}

const valuesByYear = (by) => Object.fromEntries(Object.entries(by).map(([fy, e]) => [fy, e.val]));
const latestEntry = (by) => {
  const fys = Object.keys(by).map(Number);
  if (!fys.length) return null;
  const fy = Math.max(...fys);
  return { ...by[fy], fy };
};

// A few filers tag weighted-average share counts in millions in some years (the value reads
// ~700 instead of ~700,000,000, McDonald's from 2023 on), a units artifact that silently
// corrupts every per-share figure. A real share count varies by well under a power of ten
// across a decade, so a value short of the series' dominant scale by a factor of 1000 or more
// is mis-tagged: climb it back up in 1000x steps until it sits within an order of magnitude of
// the reference. Self-anchored to the largest (correct-scale) value in the series, so a
// dual-class filer whose count is genuinely small (Berkshire's A-share basis) is never scaled,
// having no larger sibling to anchor against.
// Single-value scale fix against an already-trusted reference (the record's normalized scale):
// used for the latest-annual and TTM counts captured separately below. The RECORD normalization
// lives in src/lib/shareScale.mjs (majority-cluster, interior-only, both directions) — shared with
// the ADR fetcher so the two pools can never drift, and deliberately NOT max-anchored: a single
// mistagged-HIGH year must never become the reference the whole record is scaled toward.
function fixShareScale(v, ref) {
  if (v == null || v <= 0 || ref == null || ref <= 0) return v;
  while (v * 1000 <= ref) v *= 1000;
  return v;
}

// Of two share-count observations, the one whose period ends latest (ties go to the first,
// the weighted average, which is the right per-share denominator). Lets a fresh period-end
// count override a weighted average that went stale when a partnership converted: KKR stops
// tagging units in 2017 but keeps reporting shares outstanding, so the stale 2017 figure must
// not win over the current count.
const freshestShare = (a, b) => {
  const xs = [a, b].filter((o) => o && o.val != null);
  if (!xs.length) return null;
  xs.sort((x, y) => (x.end < y.end ? 1 : x.end > y.end ? -1 : 0));
  return xs[0].val;
};

const pickAnnual = (facts, tags, unit = "USD") => latestEntry(annualByYear(facts, tags, unit));
const pickInstant = (facts, tags, unit = "USD", fyEnds = null) => latestEntry(instantByYear(facts, tags, unit, fyEnds));
const collectAnnual = (facts, tags, unit = "USD") => valuesByYear(annualByYear(facts, tags, unit));

// Cost of revenue resolves with the scope-conflict rule above, since this is the chain whose
// near-synonyms most often carry different scopes at the same filer.
const corByYear = (facts) => annualByYear(facts, CONCEPTS.costOfRevenue, "USD", false, true);

// ---- the filer's own income-statement identity ----
// A chain of tag names, however carefully ordered, cannot tell which element a filer means as its
// top line: PennyMac tags $20.1M of contract revenue beside the $2,046.5M its statement calls Total
// net revenues, General Motors tags automotive sales against a total that includes GM Financial, and
// American Express's contract element is $31B short of the revenue its own expenses are measured
// against. Size cannot arbitrate either — preferring the largest element regressed 163 held-out
// years and grossed up 23 assessed-tax filers by their excise.
//
// The filer itself already settled the question, in arithmetic, on the face of its statement. Where
// it publishes revenue, a cost total and the result of subtracting one from the other, only one
// revenue element makes that subtraction come out TO THE DOLLAR, and that element is the top line.
// So: compute what each identity the filer files IMPLIES the revenue must be, and take it only when
// a revenue element the filer actually tagged equals it exactly. Nothing is ever constructed — the
// number shipped is always an element the filer wrote down.
//
// Never the size of a tag and never its name.
const IDENTITY_REV_POOL = [
  "Revenues",
  "RevenuesNetOfInterestExpense",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "RegulatedAndUnregulatedOperatingRevenue",
  "RealEstateRevenueNet",
  "OperatingLeaseLeaseIncome",
  "OperatingLeasesIncomeStatementLeaseRevenue",
  "OilAndGasRevenue",
  "RevenueMineralSales",
  "SalesRevenueNet",
  "SalesRevenueGoodsNet",
  "SalesRevenueServicesNet",
  "HealthCareOrganizationRevenue",
];
// InterestAndDividendIncomeOperating is deliberately absent and must never be added: 164 banks tag
// gross interest income ABOVE their presented top line (Cass files $97.6M of it against a $190.8M
// total revenue), so admitting it would hand a lender its gross yield as its sales.
const IDENTITY_PRETAX = "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest";
// Each rung is the pair whose SUM the top line must equal — the algebra of the subtraction the filer
// prints. "__cor" is the cost-of-revenue chain resolved above.
const IDENTITY_RUNGS = [
  ["__cor", "GrossProfit", "grossProfit"],
  ["CostsAndExpenses", "OperatingIncomeLoss", "costsAndExpenses/operatingIncome"],
  ["OperatingExpenses", "OperatingIncomeLoss", "operatingExpenses/operatingIncome"],
  ["CostsAndExpenses", IDENTITY_PRETAX, "costsAndExpenses/pretax"],
  ["OperatingExpenses", IDENTITY_PRETAX, "operatingExpenses/pretax"],
  ["BenefitsLossesAndExpenses", IDENTITY_PRETAX, "benefitsLossesAndExpenses/pretax"],
  // A lender's or card network's total revenue IS net interest income plus noninterest income —
  // the banks desk's own reconstruction, here required to land on a total the filer tagged.
  ["InterestIncomeExpenseNet", "NoninterestIncome", "netInterest+noninterest"],
];
// Names the owner has already ruled on, which this arbitration must leave exactly as they are.
// DBRG/HAS/VICR/RSG/SLDP/BF-B/CRON were confirmed legitimate by hand; ConocoPhillips and MPLX
// caption their total "Total Revenues and Other Income", and equity earnings are not sales, so
// their larger element is not a top line however cleanly the arithmetic closes on it. Companyfacts
// carries no captions, so this list and its twin by CIK (RULED, scripts/revenueRead.mjs) are the only
// places that ruling can live. ConocoPhillips' sales line itself is settled there (RULED_TOTAL,
// 2026-12-23); this arbitration still must not lift its older years to the line with other income.
const IDENTITY_FROZEN = new Set(["DBRG", "HAS", "VICR", "RSG", "SLDP", "BF-B", "CRON", "COP", "MPLX"]);

function applyIncomeStatementIdentity(facts, revAnnualBy, ticker, W) {
  if (IDENTITY_FROZEN.has(String(ticker).toUpperCase())) return;
  const cache = {};
  const S = (tag) => (cache[tag] ||= tag === "__cor" ? corByYear(facts) : annualByYear(facts, [tag], "USD"));
  const pool = {};
  for (const t of IDENTITY_REV_POOL) { const s = annualByYear(facts, [t], "USD"); if (Object.keys(s).length) pool[t] = s; }
  const excise = annualByYear(facts, ["ExciseAndSalesTaxes"], "USD");
  for (const fy of Object.keys(revAnnualBy)) {
    const incumbent = revAnnualBy[fy]?.val;
    if (incumbent == null) continue;
    const hits = [];
    for (const [a, b, label] of IDENTITY_RUNGS) {
      const av = S(a)[fy]?.val, bv = S(b)[fy]?.val;
      if (av == null || bv == null) continue;
      for (const t of Object.keys(pool)) if (pool[t][fy]?.val === av + bv) hits.push({ value: av + bv, tag: t, label });
    }
    if (!hits.length) continue;
    const distinct = [...new Set(hits.map((h) => h.value))];
    // Two identities in the same filing pointing at different revenues is the filing contradicting
    // itself (Mastercard 2013, United Therapeutics 2009-13). A reader is better served by the
    // figure already shown than by our choosing which of the filer's own totals to believe.
    if (distinct.length > 1) {
      W?.(`${ticker} revenue ${fy}: the filer's own identities disagree (${hits.map((h) => `${h.label}→${h.tag}`).join(", ")}) — left as filed`);
      continue;
    }
    const to = distinct[0], tag = hits[0].tag;
    if (to === incumbent) continue;
    // The same figure at two precisions is not two figures: CarMax tags "Revenues" in whole dollars
    // and its contract element rounded to the hundred thousand. Swapping one for the other churns
    // ten history rows and tells a reader nothing.
    if (Math.abs(to - incumbent) < 1e-5 * Math.abs(incumbent)) continue;
    // EXCISE VETO, upward only. A candidate that exceeds the incumbent by the filer's own filed
    // excise is the gross-of-excise line, not a truer total. One-directional on purpose: Molson
    // Coors' correct move is DOWNWARD past its excise line (it tags gross under the "Excluding"
    // element and net under the "Including" one), and a symmetric veto would block it.
    const ex = excise[fy]?.val;
    if (to > incumbent && ex > 0 && Math.abs(to - incumbent - ex) <= 0.02 * ex) {
      W?.(`${ticker} revenue ${fy}: ${tag} exceeds the incumbent by the filer's own excise (${ex}) — not a truer total, left as filed`);
      continue;
    }
    W?.(`${ticker} revenue ${fy}: ${incumbent} → ${to} — the filer's ${hits[0].label} identity closes on ${tag}`);
    revAnnualBy[fy] = { ...pool[tag][fy] };
  }
}

// A cost of revenue under a hundredth of the year's revenue is not a total, it is a fragment that
// happened to be tagged. Withholding it costs a gross-margin reading; publishing it asserts the
// business has no cost of sales, which for a utility buying fuel is simply false.
const thinCor = (cor, rev) => (cor != null && rev > 0 && cor / rev < 0.01 ? null : cor);

// GATE A (record-table survey Build 10) — the vintage-set balance sheet. Per company-year, the
// identity's members (assets, liabilities, mezzanine, noncontrolling interests, equity incl.
// NCI) are selected as a SET from the newest accession whose OWN figures satisfy
// A = L + mezz + Eincl within 2x the declared rounding (inferred from the members' trailing
// zeros) — never mixed across filings. The survey measured within-vintage articulation at 97.6%
// of 20,481 testable company-years, and 1,195 shipped years were cross-vintage chimeras: a
// partial re-tag's assets beside an older vintage's liabilities (Berkshire's FY2020 off by
// $6.4B, JPMorgan's FY2019 by $902M). A newest accession that carries the full set but fails
// the identity is reported and passed over for the newest accession that ties itself; if none
// ties, the year's liabilities/mezzanine/NCI cells are withheld — never the whole record.
// Flows keep latest-filed-wins law; only balance instants change selection here.
const GATE_A_TAGS = {
  assets: ["Assets"],
  liabilities: ["Liabilities"],
  eIncl: ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest"],
  ePar: ["StockholdersEquity", "PartnersCapital", "LimitedPartnersCapitalAccount"],
  nci: ["MinorityInterest"],
  mezz: [
    "TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests",
    "TemporaryEquityCarryingAmountAttributableToParent",
    "RedeemableNoncontrollingInterestEquityCarryingAmount",
  ],
};
const trailingZeros = (v) => {
  let n = Math.abs(Math.round(v)), z = 0;
  if (n === 0) return 6;
  while (n % 10 === 0 && z < 6) { n /= 10; z++; }
  return z;
};
function vintageBalanceSets(facts, fyEnds, ticker) {
  const daysApart = (a, b) => Math.abs(Math.round((new Date(b) - new Date(a)) / 86400000));
  // per fy: accn -> { tagGroup -> value, filed }
  const perFy = {};
  for (const [group, tags] of Object.entries(GATE_A_TAGS)) {
    for (const tag of tags) {
      const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.USD;
      if (!units) continue;
      for (const u of units) {
        if (!u.form || !u.end || u.start || !u.accn) continue;
        if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
        for (const [fy, end] of Object.entries(fyEnds)) {
          if (daysApart(end, u.end) > 14) continue;
          const acc = ((perFy[fy] ||= {})[u.accn] ||= { filed: u.filed || "", vals: {}, mezzByTag: {} });
          // companyfacts repeats one fact across frames (FY beside Q4), so every group takes the
          // first value per tag — the mezzanine, a SUM across its three concepts, would otherwise
          // double-count a duplicated entry.
          if (group === "mezz") { if (acc.mezzByTag[tag] == null) acc.mezzByTag[tag] = u.val; }
          else if (acc.vals[group] == null) acc.vals[group] = u.val;
          if ((u.filed || "") > acc.filed) acc.filed = u.filed || "";
        }
      }
    }
  }
  const out = {};
  for (const [fy, accs] of Object.entries(perFy)) {
    const ordered = Object.entries(accs).sort((a, b) => (b[1].filed || "").localeCompare(a[1].filed || ""));
    let newestFullFailed = null;
    for (const [accn, { vals, filed, mezzByTag }] of ordered) {
      const a = vals.assets, l = vals.liabilities;
      const eincl = vals.eIncl ?? (vals.ePar != null ? vals.ePar + (vals.nci ?? 0) : null);
      if (a == null || l == null || eincl == null) continue;
      // The Incl tag IS the mezzanine total; the parent and redeemable-NCI tags are its two
      // disjoint components, summed only when the total is absent (never all three — that
      // would double-count the components under their own total).
      const mbt = mezzByTag || {};
      const mezzTotal = mbt["TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests"];
      const mezzParts = ["TemporaryEquityCarryingAmountAttributableToParent", "RedeemableNoncontrollingInterestEquityCarryingAmount"].filter((t) => mbt[t] != null);
      const mezz = mezzTotal ?? (mezzParts.length ? mezzParts.reduce((s, t) => s + mbt[t], 0) : 0);
      vals.mezz = mezzTotal != null || mezzParts.length ? mezz : null;
      const tol = 2 * 10 ** Math.min(trailingZeros(a), trailingZeros(l), trailingZeros(eincl));
      if (Math.abs(a - (l + mezz + eincl)) <= tol) {
        out[fy] = { assets: a, liabilities: l, mezz: vals.mezz ?? null, nci: vals.nci ?? null, accn, filed };
        break;
      }
      if (!newestFullFailed) newestFullFailed = { accn, delta: a - (l + mezz + eincl) };
    }
    if (!out[fy] && newestFullFailed) {
      console.warn(`  ! ${ticker} balance FY${fy}: no accession's own set articulates (newest full set ${newestFullFailed.accn} off by ${(newestFullFailed.delta / 1e6).toFixed(1)}M) — liabilities/mezzanine/NCI withheld for the year`);
      out[fy] = { withheld: true };
    }
  }
  return out;
}
function applyVintageBalanceGate(rec, facts, anchorFy, ticker, fyEnds) {
  const sets = vintageBalanceSets(facts, fyEnds, ticker);
  if (!Object.keys(sets).length) {
    // The tripwire (2026-07-31): a filer that TAGS Liabilities but yields zero articulating
    // sets is never lawful silence — the first pool sweep left MSFT/WFC/XOM in that state (a
    // transient blind spot that healed on solo re-touch, root cause unidentified) and, with
    // every stamp fresh, the weekly cron would never have re-touched them. Warn loudly so a
    // recurrence is visible in the run log instead of shipping as quiet dashes.
    const hasLTag = (facts?.facts?.["us-gaap"]?.Liabilities?.units?.USD || []).some((u) => !u.start && u.accn);
    if (hasLTag) console.warn(`  ! ${ticker} balance: Liabilities is tagged but NO year produced an articulating set — investigate before trusting this record's dashes`);
    return;
  }
  const rows = [
    ...(rec.history || []).filter((h) => h?.lines).map((h) => ({ fy: String(h.fy), L: h.lines })),
    ...(rec.lines && anchorFy != null ? [{ fy: String(anchorFy), L: rec.lines }] : []),
  ];
  for (const { fy, L } of rows) {
    const set = sets[fy];
    if (!set) continue; // no accession carried the full identity: the KO/EPD/HCA no-tag class — cells stay per-tag law (mostly dashes)
    if (set.withheld) { L.totalLiabilities = null; L.temporaryEquity = null; L.minorityInterest = null; continue; }
    if (L.totalAssets != null && Math.abs(L.totalAssets - set.assets) > 2) {
      console.warn(`  ! ${ticker} balance FY${fy}: assets restated to the articulating vintage (${(L.totalAssets / 1e6).toFixed(0)}M -> ${(set.assets / 1e6).toFixed(0)}M, ${set.accn})`);
    }
    L.totalAssets = set.assets;
    L.totalLiabilities = set.liabilities;
    L.temporaryEquity = set.mezz;
    L.minorityInterest = set.nci;
  }
}

// GATE C (record-table survey Build 8) — the cash-flow walk. The record gains the other two
// thirds of the cash-flow statement (investing and financing, as-filed, ungated) plus the
// exchange-rate effect, and a Change-in-cash cell that renders ONLY in a year where the walk
// closes: CFO + CFI + CFF (+ FX when the filer's delta concept includes it) equals the filer's
// own tagged delta to the dollar. Discontinued-operations legs are admitted as closers (a filer
// whose main legs are continuing-only), and sub-material dust (under 0.5% of the biggest leg,
// the filer's own rounding seam) passes. Measured pool-wide by the survey: 95.5% of 24,853
// years tie exactly, +281 via disc-ops, +409 dust. On failure the delta cell alone is withheld
// — Acadia's FY2018 delta tag (−37.10M) contradicts its own legs and balance sheet (−16.78M):
// the TAG is the error, and a wrong tag must not become a rendered figure. A filer tagging only
// the excluding-FX delta gets FX added back only because the walk just corroborated the sum.
// Never checked against balance-sheet cash (a 41.3% restricted-cash wedge lives there).
const CF_TAGS = {
  cfi: ["NetCashProvidedByUsedInInvestingActivities", "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations"],
  cff: ["NetCashProvidedByUsedInFinancingActivities", "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations"],
  fx: [
    "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations",
    "EffectOfExchangeRateOnCashAndCashEquivalents",
    "EffectOfExchangeRateOnCashAndCashEquivalentsContinuingOperations",
  ],
  dIncl: [
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect",
    "CashAndCashEquivalentsPeriodIncreaseDecrease",
    "CashPeriodIncreaseDecrease",
  ],
  dExcl: [
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect",
    "CashAndCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect",
  ],
  disc: [
    "CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations",
    "CashProvidedByUsedInInvestingActivitiesDiscontinuedOperations",
    "CashProvidedByUsedInFinancingActivitiesDiscontinuedOperations",
  ],
};
function cashWalkByYear(facts) {
  const cfoBy = collectAnnual(facts, CONCEPTS.cashFromOps);
  const cfiBy = collectAnnual(facts, CF_TAGS.cfi);
  const cffBy = collectAnnual(facts, CF_TAGS.cff);
  const fxBy = collectAnnual(facts, CF_TAGS.fx);
  const inclBy = collectAnnual(facts, CF_TAGS.dIncl);
  const exclBy = collectAnnual(facts, CF_TAGS.dExcl);
  const T = 2;
  const out = {};
  const fys = new Set([...Object.keys(cfiBy), ...Object.keys(cffBy)]);
  for (const fy of fys) {
    const cfo = cfoBy[fy] ?? null, cfi = cfiBy[fy] ?? null, cff = cffBy[fy] ?? null;
    const fx = fxBy[fy] ?? null;
    const row = { cfi, cff, fx, delta: null };
    out[fy] = row;
    if (cfo == null || cfi == null || cff == null) continue;
    let target = null, sum = null, exclBasis = false;
    if (inclBy[fy] != null) { target = inclBy[fy]; sum = cfo + cfi + cff + (fx ?? 0); }
    else if (exclBy[fy] != null) { target = exclBy[fy]; sum = cfo + cfi + cff; exclBasis = true; }
    if (target == null) continue;
    let diff = sum - target;
    if (Math.abs(diff) > T) {
      const disc = CF_TAGS.disc.reduce((s, t) => s + (collectAnnual(facts, [t])[fy] ?? 0), 0);
      if (Math.abs(diff + disc) <= T || Math.abs(diff - disc) <= T) diff = 0;
    }
    const big = Math.max(Math.abs(cfo), Math.abs(cfi), Math.abs(cff), Math.abs(target));
    if (Math.abs(diff) <= T || Math.abs(diff) <= 0.005 * big) {
      row.delta = exclBasis ? target + (fx ?? 0) : target;
    }
  }
  return out;
}

// GATE D (record-table survey Build 6) — the gross-margin filer-arbiter. The filer's own
// GrossProfit subtotal judges the derived margin year by year. Four rungs, in order:
//   agree (≤2pt of revenue)      → the subtotal is stored beside the cost line; nothing changes.
//   cost line dark, GP filed     → GP lights the margin (the 65 dark-margin filers).
//   disagree, explained          → the half-bucket conviction: our ladder's CostOfGoodsSold plus
//                                  the filer's CostOfServices completes to revenue − GP, so the
//                                  captured cost was the goods half of a split the ladder cannot
//                                  see (AAR's pattern; Baker Hughes FY2017 printed 45.3% against
//                                  a filed 17.7%). The cost line is repaired to the filer's own
//                                  subtraction and the margin heals on every surface.
//   disagree, unexplained        → WITHHOLD the year: both legs null, the margin goes dark.
// A subtotal the filer printed beats a difference we composed; a disagreement nobody can explain
// beats neither, so it ships as silence.
function applyGrossProfitGate(rec, facts, anchorFy, ticker) {
  const gpBy = collectAnnual(facts, ["GrossProfit"]);
  if (!Object.keys(gpBy).length) return;
  const svcBy = collectAnnual(facts, ["CostOfServices"]);
  const rows = [
    ...(rec.history || []).filter((h) => h?.lines).map((h) => ({ fy: String(h.fy), L: h.lines })),
    ...(rec.lines && anchorFy != null ? [{ fy: String(anchorFy), L: rec.lines }] : []),
  ];
  for (const { fy, L } of rows) {
    const gp = gpBy[fy];
    if (gp == null || !L.revenue) continue;
    const rev = L.revenue, cor = L.costOfRevenue;
    if (cor == null) { L.grossProfit = gp; continue; }
    if (Math.abs(rev - cor - gp) <= 0.02 * Math.abs(rev)) { L.grossProfit = gp; continue; }
    // The completion must tie within 1% of revenue — half the 2pt disagreement trigger, so the
    // explanation is always tighter than the crime. Baker Hughes FY2017 carries a 0.56%-of-revenue
    // residue between its two filed halves and revenue − GP (a small other-cost line inside the
    // filer's own subtraction); the halves-sum evidence still convicts the ladder's goods pick.
    const svc = svcBy[fy];
    if (svc != null && Math.abs(cor + svc - (rev - gp)) <= Math.max(0.01 * Math.abs(rev), 2e6)) {
      console.warn(`  ! ${ticker} FY${fy}: gross margin repaired — cost line was the goods half of a split (${(cor / 1e6).toFixed(0)}M + services ${(svc / 1e6).toFixed(0)}M = revenue − filed gross profit)`);
      L.costOfRevenue = rev - gp;
      L.grossProfit = gp;
      continue;
    }
    console.warn(`  ! ${ticker} FY${fy}: gross margin withheld — filed GrossProfit ${(gp / 1e6).toFixed(0)}M disagrees with revenue − cost (${((rev - cor) / 1e6).toFixed(0)}M) beyond 2pt and nothing explains the gap`);
    L.costOfRevenue = null;
    L.grossProfit = null;
  }
}

// Rebuild SG&A year by year from whichever legs the filer actually files. The combined element
// wins where it exists. Where it does not but BOTH legs do, their sum is the concept the row
// claims to show. Where only general-and-administrative exists, it stands alone, which is right
// for a business with no selling line and is also the pre-existing behaviour, so no filer loses a
// value it already had. A selling leg alone is never shown: half a bucket under a whole bucket's
// name is the same error in smaller print.
// Overhead that exceeds a mature company's entire revenue several times over is not overhead, it
// is a decimal point. National HealthCare put scale="6" on an administrative figure already
// written in full dollars and shipped $27.5 TRILLION against $1.5B of revenue — eighteen thousand
// times its own sales, on a nursing-home operator with no G&A line on the face of its statements
// to contradict the tag. The revenue floor is what keeps this from touching honest data: a
// clinical-stage business with almost no sales can and does spend many multiples of revenue on
// overhead, and that is a true fact about it, not an error.
const sgaSane = (series, revenue, label, W) => {
  if (!series) return series;
  const out = { ...series };
  for (const fy of Object.keys(out)) {
    const rev = revenue?.[fy], v = out[fy];
    if (v == null || !(rev > 1e8)) continue;
    if (Math.abs(v) > rev * 10) {
      out[fy] = null;
      W?.(`${label} ${fy}: ${(Math.abs(v) / rev).toFixed(0)}x the year's revenue — not an overhead figure, withheld`);
    }
  }
  return out;
};

const sgaSeries = (combined, sm, ga) => {
  const out = { ...combined };
  for (const fy of new Set([...Object.keys(sm), ...Object.keys(ga)])) {
    if (out[fy] != null) continue;
    if (sm[fy] != null && ga[fy] != null) out[fy] = sm[fy] + ga[fy];
    else if (ga[fy] != null) out[fy] = ga[fy];
  }
  return out;
};
const collectInstant = (facts, tags, unit = "USD", fyEnds = null) => valuesByYear(instantByYear(facts, tags, unit, fyEnds));

// ---- the share count for turning a price into a value (NOT the per-share denominator) ----
// The weighted-average diluted count answers "earnings per share over the period"; converting a
// typed price into a company value needs the INSTANTANEOUS count actually outstanding, and the
// freshest filed source of that is the cover of every 10-K/10-Q: dei:EntityCommonStockShares-
// Outstanding, "as of the latest practicable date". Convertible issuers make the difference
// material — GameStop's Q1-2026 weighted diluted count (592M, if-converted) overstates the real
// 449M outstanding by a third, and 650+ names in this pool diverge by more than 3%.
// Guarded chain, most-checkable first:
//   1. the dei cover count — accepted only when it is not stale (dual-class filers sometimes
//      stop tagging it; HEICO's last dei observation is 2015), i.e. within ~400 days of the
//      freshest weighted-average observation;
//   2. the us-gaap CommonStockSharesOutstanding instant across 10-K AND 10-Q — accepted only
//      within ±25% of the weighted-average count, which rejects the per-class fragments some
//      dual-class filers tag (HEICO reports 55M of one class against 139M total);
//   3. the weighted-average count itself (basic where tagged, else the diluted series) — a
//      period average, not an instant, so the basis is carried for the page to disclose.
// Returns { val, asOf, form, basis } or null; sharesDiluted stays untouched everywhere else
// (record tables, per-share history, dilution trend), where it is the right denominator.
function sharesForValueOf(facts, shareRef, periodEnd = null, freshScale = null, coverScale = null) {
  const avg = latestObservation(facts, ["WeightedAverageNumberOfSharesOutstandingBasic", ...CONCEPTS.sharesDiluted], "shares", false);
  // An average or an instant from the statements can carry the statements' units slip, and is
  // read beside the record's annual count (freshScale, see scaleBesideAnnual). The cover count
  // is raw units by definition and keeps the older rule alone, except beside a current count
  // that stands on its own witness (coverScale), where the older rule is not asked either.
  const pick = (o, basis) => ({ val: basis !== "cover" ? (freshScale ? freshScale(o.val) : fixShareScale(o.val, shareRef)) : (coverScale ? coverScale(o.val) : fixShareScale(o.val, shareRef)), asOf: o.end, form: o.form || null, basis });
  // Absolute recency guard: a share count must belong to roughly the record's period. A
  // dual-class dimensional filer (Visa, Berkshire...) can carry an un-dimensioned dei cover
  // observation stranded a decade back — Visa shipped a 2010 count (469M vs ~1.9B) that the old
  // relative-to-avg guard let through. ~460 days spans a filer whose latest cover trails the
  // fiscal year-end by up to a full year (2026-07-17 correctness sweep #3).
  // Signed: a share count is too stale only when it is OLDER than the financials it prices (a
  // decade-back base against this year's earnings — the Visa error). A cover FRESHER than a lagging
  // XBRL financial set (Greif's pattern: a 2026 cover against 2024 companyfacts) is the current count
  // and must be kept, not withheld. days() is absolute, so measure the signed gap directly.
  const fresh = (end) => !periodEnd || !end || (new Date(periodEnd) - new Date(end)) / 86400000 <= 460;
  let dei = null;
  const units = facts?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares;
  if (units) {
    for (const u of units) {
      if (!u.form || !u.end || u.start) continue;
      if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
      if (!fresh(u.end)) continue;
      if (!dei || new Date(u.end) > new Date(dei.end) || (u.end === dei.end && (u.filed || "") > dei.filed))
        dei = { val: u.val, end: u.end, filed: u.filed || "", form: u.form };
    }
  }
  if (dei && dei.val > 0 && (!avg?.end || Math.abs(days(dei.end, avg.end)) <= 400)) return pick(dei, "cover");
  const inst = latestObservation(facts, CONCEPTS.sharesOutstanding, "shares", true);
  if (inst && inst.val > 0 && fresh(inst.end) && avg?.val > 0 && inst.val >= avg.val * 0.75 && inst.val <= avg.val * 1.25)
    return pick(inst, "instant");
  // The weighted-average fallback is subject to the SAME recency guard. A dual-class filer that
  // stopped tagging the un-dimensioned weighted-average years ago (Formula One's last is 2016,
  // KKR's units end 2018, Haverty's 2012) leaves `avg` frozen a decade back — pricing today's cap
  // on a decade-old share base is the Visa error wearing a different basis. When avg is itself
  // stale, return null so the cover-text fallback reads the filing covers for the real current
  // count, or the page stays honestly blank (2026-07-17 correctness sweep #3).
  if (avg && avg.val > 0 && fresh(avg.end)) {
    const hasBasic = !!facts?.facts?.["us-gaap"]?.WeightedAverageNumberOfSharesOutstandingBasic;
    return pick(avg, hasBasic ? "basic average" : "diluted average");
  }
  return null;
}

// ---- the cover-text fallback (step 4 of the share chain; the STZ/dual-class hole) ----
// Thirteen real companies — Constellation Brands, Brookfield, Planet Fitness, Greif among them —
// carry NO share fact anywhere in companyfacts: every count is tagged under class-member
// dimensions, and the companyfacts API strips dimensioned facts. The one place the count is
// required in plain text is the filing cover ("Indicate the number of shares outstanding of each
// of the issuer's classes of common stock, as of the latest practicable date"). Rule, per the
// campaign's L1 discipline (read the filing when XBRL fails, corroborate before trusting):
//   - fires ONLY when the whole XBRL chain above yielded nothing (never overrides a tagged count);
//   - parses the covers of BOTH the latest 10-K and the latest 10-Q;
//   - accepts only when the two documents corroborate within 20% (real counts drift slowly;
//     a parse gone wrong does not corroborate) — one parse alone is not enough to print;
//   - sums the classes of COMMON stock; preferred never counts; a wrong number is worse than a
//     missing one, so any ambiguity returns null and the page stays honestly blank.
async function getText(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
      if (res.status === 429) { await res.body?.cancel().catch(() => {}); await sleep(1000 * attempt); continue; }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${res.status}`); }
      return await res.text();
    } catch (err) {
      if (attempt === 4) throw err;
      await sleep(500 * attempt);
    }
  }
}

// Parse a filing's cover for the outstanding-common CLASS counts. Pure function; unit-tested against
// the verbatim covers in scripts/coverSharesTest.mjs. Returns the distinct per-class counts (a
// single-class cover states one number; a dual-class cover one per class), or an empty array — never
// a guess. opts.excludeNear: a regex that disqualifies a count whose nearby context matches — the
// ADR 20-F path uses it to reject ADS-denominated numbers stated beside the ordinary-share count
// (folding an ADS count into the sum would double-count the program, 2026-07-18).
export function parseCoverClassCounts(html, opts = {}) {
  // The cover is the first VISIBLE text, but inline-XBRL documents carry an enormous hidden
  // <ix:header> metadata block (contexts, units — tens of thousands of characters) before any
  // rendered content, so it is stripped first; the window is then generous for the true cover.
  const visible = html.replace(/<ix:header[^]*?<\/ix:header>/gi, " ").replace(/<(script|style)[^]*?<\/\1>/gi, " ");
  const text = visible.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&#8217;|&rsquo;/g, "'").replace(/\s+/g, " ").slice(0, 120000);
  const anchor = text.search(/number of shares outstanding (?:of|with respect to) each|shares outstanding of each of the (?:issuer|registrant)|number of shares of (?:the registrant'?s? )?(?:[\w$.\s]{0,40})?common (?:stock|shares)[^.]{0,80}outstanding|number of outstanding shares of|(?:registrant had|there were) (?:issued and outstanding )?[\d,]+ (?:[\w$.,]+ ){0,6}?(?:shares|ordinary)|as of [a-z]+ \d{1,2}, \d{4},? [\d,]+ (?:class [a-z] )?(?:common|ordinary) shares|shares of common stock outstanding|ordinary shares[^.]{0,60}(?:issued and )?outstanding/i);
  if (anchor < 0) return [];
  const region = text.slice(anchor, anchor + 1200);
  // Collect count candidates: large comma-grouped integers (or 7+ digit plain integers) that are
  // not dollars, not percentages, and not dates. Class names nearby are how covers present them.
  const counts = [];
  const numRe = /(?:^|[\s(])(\d{1,3}(?:,\d{3}){1,4}|\d{7,12})(?:\.\d+)?(?=[\s,.)]|$)/g;
  let m;
  while ((m = numRe.exec(region))) {
    const before = region.slice(Math.max(0, m.index - 24), m.index);
    const after = region.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/[$€£]\s*$/.test(before) || /^\s*(%|percent|dollars)/i.test(after)) continue;
    // A four-digit year alone is never a count; the digit floor (≥5 digits grouped or ≥7 plain)
    // already excludes it, but a "2,026"-style artifact is caught by the plausibility band below.
    // Exclude preferred: a count belongs to a preferred class only when ITS OWN adjacent class label
    // says so. The label sits next to the number — covers overwhelmingly write "N shares of [Class]
    // stock" (descriptor FORWARD of the count), with a table/label-first minority ("[Class] Stock, N
    // shares"). So read the forward window first and fall back to the backward window only when the
    // forward one carries no descriptor. The old wide 160-char BACKWARD context bled the PREVIOUS
    // common class's name onto Ares's "Series B mandatory convertible preferred" line and summed its
    // 30,000,000 preferred shares into the common count (360M vs the true 330M, 2026-07-17 sweep #3).
    const fwd = region.slice(m.index + m[0].length, m.index + m[0].length + 90);
    const back = region.slice(Math.max(0, m.index - 90), m.index);
    const label = /common|ordinary|preferred/i.test(fwd) ? fwd : back;
    if (/preferred/i.test(label) && !/common/i.test(label)) continue;
    // A treasury or plan-reserved count is NOT outstanding: ReNew's cover states "244,405,376 Class A
    // outstanding" and, in the next breath, "38,698,288 held as treasury" — summing both overstated
    // the count 10.7% (caught by the 2026-07-18 adversarial verify). Same for Bilibili's "reserved
    // for share-incentive plans" tranche. Judged on the count's OWN label (forward-first, exactly as
    // the preferred test above) — a backward window would bleed the PREVIOUS clause's "treasury" onto
    // the next legitimate class and kill it.
    if (/treasur|reserved for|incentive plan/i.test(label)) continue;
    if (opts.excludeNear && (opts.excludeNear.test(back) || opts.excludeNear.test(fwd))) continue;
    counts.push({ val: Number(m[1].replace(/,/g, "")), idx: m.index });
  }
  let plausible = counts.filter((c) => c.val >= 1e5 && c.val <= 5e10);
  if (!plausible.length) return [];
  // As-of-date scoping: a cover that restates the PRIOR year's counts beside the current ones
  // ("...as of December 31, 2025 ... As of December 31, 2024, there were...") must not have both
  // years summed — Bilibili's did, doubling the count (2026-07-18 verify). Group each candidate by
  // the nearest preceding "as of <date>" and keep only the latest-dated group; candidates before
  // any date stay with the latest group (the anchor sentence's own counts).
  // The anchor often lands just AFTER the sentence's own "as of <date>" ("As of December 31, 2025,
  // there were..." anchors at "there were"), so the scan reaches a short window back before the
  // anchor; that date's index goes negative and precedes every candidate, exactly as it reads.
  const pre = text.slice(Math.max(0, anchor - 80), anchor);
  const dates = [];
  const dateRe = /as of [a-z]+ \d{1,2},? (\d{4})/gi;
  let dm;
  while ((dm = dateRe.exec(pre + region))) dates.push({ idx: dm.index - pre.length, t: Date.parse(dm[0].replace(/^as of /i, "")) || Number(dm[1]) });
  if (dates.length > 1) {
    const groupOf = (c) => { let g = null; for (const d of dates) if (d.idx < c.idx) g = d.t; return g; };
    const groups = plausible.map((c) => ({ ...c, g: groupOf(c) }));
    const dated = groups.filter((c) => c.g != null);
    if (dated.length) {
      const latest = Math.max(...dated.map((c) => c.g));
      plausible = groups.filter((c) => c.g == null || c.g === latest);
    }
  }
  // Distinct values only (a repeated value is the same figure restated, not a second class).
  const distinct = [...new Set(plausible.map((c) => c.val))];
  // Stated-total detection: iQIYI's cover writes "6,754,381,564 ordinary shares outstanding, being
  // the sum of 3,713,284,286 Class A ... and 3,041,097,278 Class B" — summing all three doubled the
  // count (2026-07-18 verify). When one value equals the sum of two or more of the others (to the
  // share), it IS the total: return it alone.
  if (distinct.length >= 3) {
    for (const total of distinct) {
      const rest = distinct.filter((v) => v !== total);
      const sum = rest.reduce((a, b) => a + b, 0);
      if (rest.length >= 2 && Math.abs(sum - total) <= 2) return [total];
    }
  }
  return distinct;
}

// The single-number face of the cover parser: the class counts summed to the total common count,
// or null. This is what the whole recovery chain consumes; the class-level form above exists for
// the dual-class filers whose classes must NOT be naively summed (Berkshire's A and B differ 1,500×
// in economic weight — see DUAL_CLASS_EQUIV below).
export function parseCoverShares(html, opts = {}) {
  const distinct = parseCoverClassCounts(html, opts);
  if (!distinct.length) return null;
  return distinct.reduce((a, b) => a + b, 0);
}

// ---- dual-class equivalence (the Berkshire hole; 2026-07-18) ----
// For almost every multi-class filer the classes carry EQUAL economic weight per share, so the cover
// classes sum to the true count. Berkshire is the exception that breaks the sum: 1 Class A carries
// the economics of 1,500 Class B, so "A + B" (≈1.4bn) is the right count for NEITHER listing. Each
// ticker instead needs the count expressed in ITS OWN class's units:
//   BRK-A → A-equivalents = A + B/1500   (≈1.44M; Berkshire itself states this in its common-stock note)
//   BRK-B → B-equivalents = A×1500 + B   (≈2.16bn — what a typed B price must multiply)
// Both records had priced on a 2015 weighted-average A-equivalent (1,643,118): a decade stale for
// BRK-A and the wrong CLASS BASIS for BRK-B (a B price × an A count values Berkshire at ~1/1300th).
// The counts come from the filing covers (both classes are stated there), corroborated across the
// latest 10-K and 10-Q per class; the conversion ratio is curated, from the filing's own note —
// never inferred.
const DUAL_CLASS_EQUIV = {
  "BRK-A": { conv: 1500, express: "A" },
  "BRK-B": { conv: 1500, express: "B" },
};
async function dualClassCoverShares(cik, spec) {
  try {
    const padded = String(cik).padStart(10, "0");
    const sub = await getJSON(`https://data.sec.gov/submissions/CIK${padded}.json`);
    const r = sub?.filings?.recent;
    if (!r) return null;
    const pick = (form) => {
      for (let i = 0; i < r.form.length; i++) {
        if (r.form[i] === form) return { acc: r.accessionNumber[i].replace(/-/g, ""), doc: r.primaryDocument[i], filed: r.filingDate[i], form };
      }
      return null;
    };
    const tenK = pick("10-K"), tenQ = pick("10-Q");
    if (!tenK || !tenQ) return null; // corroboration needs both
    const reads = [];
    for (const f of [tenK, tenQ]) {
      await sleep(THROTTLE_MS);
      const html = await getText(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.acc}/${f.doc}`);
      const counts = parseCoverClassCounts(html);
      if (counts.length !== 2) continue; // exactly two common classes, or this cover doesn't decide
      const small = Math.min(...counts), large = Math.max(...counts);
      if (large < small * 100) continue; // a 1,500:1 economic split shows as a lopsided count; near-equal counts mean a different (or misparsed) structure
      reads.push({ small, large, form: f.form, filed: f.filed });
    }
    if (reads.length < 2) return null;
    const [a, b] = reads;
    const drift = (x, y) => (x > y ? x / y : y / x);
    if (drift(a.small, b.small) > 1.2 || drift(a.large, b.large) > 1.2) return null; // the two covers disagree; refuse
    const fresher = new Date(a.filed) >= new Date(b.filed) ? a : b;
    const val = spec.express === "A"
      ? Math.round(fresher.small + fresher.large / spec.conv)
      : Math.round(fresher.small * spec.conv + fresher.large);
    return { val, asOf: fresher.filed, form: fresher.form, basis: `cover-text ${spec.express}-equivalent` };
  } catch {
    return null; // a fetch failure is a missing count, never an error that breaks the run
  }
}

async function coverShareCount(cik) {
  try {
    const padded = String(cik).padStart(10, "0");
    const sub = await getJSON(`https://data.sec.gov/submissions/CIK${padded}.json`);
    const r = sub?.filings?.recent;
    if (!r) return null;
    const pick = (form) => {
      for (let i = 0; i < r.form.length; i++) {
        if (r.form[i] === form) return { acc: r.accessionNumber[i].replace(/-/g, ""), doc: r.primaryDocument[i], filed: r.filingDate[i], form };
      }
      return null;
    };
    const tenK = pick("10-K"), tenQ = pick("10-Q");
    if (!tenK || !tenQ) return null; // corroboration needs both
    const reads = [];
    for (const f of [tenK, tenQ]) {
      await sleep(THROTTLE_MS);
      const html = await getText(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.acc}/${f.doc}`);
      const val = parseCoverShares(html);
      if (val != null) reads.push({ val, form: f.form, filed: f.filed });
    }
    if (reads.length < 2) return null;
    const [a, b] = reads;
    const ratio = a.val > b.val ? a.val / b.val : b.val / a.val;
    if (ratio > 1.2) return null; // the two covers disagree; refuse
    const fresher = new Date(a.filed) >= new Date(b.filed) ? a : b;
    return { val: fresher.val, asOf: fresher.filed, form: fresher.form, basis: "cover-text" };
  } catch {
    return null; // a fetch failure is a missing count, never an error that breaks the run
  }
}

// ---- trailing twelve months ----
// All duration observations (10-K and 10-Q) for a concept.
function durations(facts, tags, unit = "USD") {
  const all = [];
  for (const tag of tags) {
    const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
    if (!units) continue;
    for (const u of units) {
      if (!u.form || !u.start || !u.end) continue;
      if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
      all.push({ val: u.val, start: u.start, end: u.end, dur: days(u.start, u.end), filed: u.filed || "" });
    }
  }
  return all;
}

// TTM(flow) = prior full year + current year-to-date − prior-year same-period YTD,
// using the cumulative durations 10-Qs report. If the freshest data is already a
// full year (a 10-K with no newer quarter), TTM equals that year. null if unclean.
// pickMax mirrors the annual merge for the cohorts whose largest total is the real top line
// (REIT/insurer/lessor/broker): on a same-end, same-duration tie across tags, the larger value
// wins — otherwise a stray partial "Revenues" sharing the FY end date (BlackRock's pattern)
// could win the TTM on array order while the annual record, pick-max-correct, disagrees.
// guardStable: for a LUMPY cash line (dividends, buybacks) whose payment date can straddle a
// fiscal-quarter cutoff differently across the two comparison years, the priorFY+cur−priorYTD
// stitch can double-count a quarter (priorYTD lands anomalously small — e.g. KO's ~April-1
// dividend fell after the FY25 Q1 cutoff but before the FY26 Q1 cutoff, inflating TTM by ~25%).
// When set, a stitch running materially above the filed annual (a real dividend rises gradually;
// a spurious extra quarter is +25-33%) falls back to the filed annual — a slightly stale FILED
// figure beats an overstated stitch (a wrong number is worse than a missing one). MUST NOT be
// set for revenue/earnings, where a >20% year-over-year change is legitimate growth.
function ttmFlow(facts, tags, unit = "USD", pickMax = false, guardStable = false) {
  const all = durations(facts, tags, unit);
  if (!all.length) return null;
  const byVal = (a, b) => (pickMax ? b.val - a.val : 0);
  const maxEnd = all.reduce((m, e) => (new Date(e.end) > new Date(m) ? e.end : m), all[0].end);
  const cur = all.filter((e) => e.end === maxEnd).sort((a, b) => b.dur - a.dur || byVal(a, b) || b.filed.localeCompare(a.filed))[0];
  if (!cur) return null;
  if (cur.dur >= 350 && cur.dur <= 380) return { val: cur.val, asOf: cur.end, isFY: true };
  const prevEnd = new Date(cur.end);
  prevEnd.setUTCFullYear(prevEnd.getUTCFullYear() - 1);
  const prevEndStr = prevEnd.toISOString().slice(0, 10);
  const priorYTD = all
    .filter((e) => Math.abs(days(e.end, prevEndStr)) <= 20 && Math.abs(e.dur - cur.dur) <= 25)
    .sort((a, b) => byVal(a, b) || b.filed.localeCompare(a.filed))[0];
  const priorFY = all
    .filter((e) => e.dur >= 350 && e.dur <= 380 && Math.abs(days(e.end, cur.start)) <= 45)
    .sort((a, b) => byVal(a, b) || b.filed.localeCompare(a.filed))[0];
  if (priorYTD && priorFY) {
    const stitched = priorFY.val + cur.val - priorYTD.val;
    if (guardStable && priorFY.val != null && Math.abs(stitched) > Math.abs(priorFY.val) * 1.2 + 1) {
      return { val: priorFY.val, asOf: priorFY.end, isFY: true };
    }
    return { val: stitched, asOf: cur.end, isFY: false };
  }
  const fy = all.filter((e) => e.dur >= 350 && e.dur <= 380).sort((a, b) => new Date(b.end) - new Date(a.end) || byVal(a, b))[0];
  return fy ? { val: fy.val, asOf: fy.end, isFY: true } : null;
}

// Latest period value across 10-K and 10-Q, for the freshest share count (flow)
// and balance-sheet items (instant). Carries the source form so the caller can say
// whether "current" is a fresh quarter (10-Q) or the fiscal year-end (10-K).
function latestObservation(facts, tags, unit = "USD", instant = false) {
  let best = null;
  for (const tag of tags) {
    const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
    if (!units) continue;
    for (const u of units) {
      if (!u.form || !u.end || (instant ? !!u.start : !u.start)) continue;
      if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
      if (!best || new Date(u.end) > new Date(best.end) || (u.end === best.end && (u.filed || "") > best.filed))
        best = { val: u.val, end: u.end, filed: u.filed || "", form: u.form };
    }
  }
  return best;
}

// THE INSTANT TIE GATE (2026-08-06, the Kroger lesson): latestObservation takes the newest fact
// end across a tag ladder, which is only "current" while the filer still tags the concept.
// Kroger last tagged InventoryNet in fiscal 2010 — the ladder's newest fact was a fifteen-year-old
// $5,256M, and the TTM and quarterly nodes stamped it into a 2026-05-23 balance sheet, overstating
// the rendered quick ratio by ~29%. A balance-sheet instant either sits on the node's own balance
// date or it belongs to a different balance sheet. This picker accepts a fact only at anchorEnd
// (newest filing wins among duplicates; ladder order breaks a same-filing tie).
//
// BOUNDED, not absolute (measured on a 287-name sample before shipping): many filers tag a line
// ONLY in the 10-K — operating-lease splits, goodwill, AbbVie's whole long-term-debt ladder — so
// a strict single-date gate would null them and MANUFACTURE wrongness downstream (a nulled
// totalDebt beside fresh cash reads as net cash on the valuation surface; nulled leases understate
// debtPlusLeases). The caller therefore passes the annual record's balance date as fallbackEnd:
// the node's own date wins, the FY balance date — the vintage the annual lines already present
// honestly — is accepted behind it, and anything older than BOTH is withheld as the relic it is.
// Per-line vintage labeling is the schema work already noted at the TTM stitch guard.
function tiedInstant(facts, tags, unit, anchorEnd, fallbackEnd = null) {
  for (const end of fallbackEnd && fallbackEnd !== anchorEnd ? [anchorEnd, fallbackEnd] : [anchorEnd]) {
    if (!end) continue;
    let best = null;
    for (const tag of tags) {
      const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
      if (!units) continue;
      for (const u of units) {
        if (!u.form || !!u.start || u.end !== end) continue;
        if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
        if (!best || (u.filed || "") > best.filed) best = { val: u.val, end: u.end, filed: u.filed || "", form: u.form };
      }
    }
    if (best) return best;
  }
  return null;
}

// THE TTM PAYABLES PAIR-GUARD (UX survey item 5, the reg-pair pattern): many filers tag the pure
// trade-payables concept on the annual balance sheet but only the COMBINED payables-and-accrued
// concept in their 10-Qs. The old ladder walked both, so the trailing cell silently switched
// basis mid-record — Coca-Cola's working capital swung from $1.8B to −$7.1B on the tag change,
// not the business. The guard: the pure concept stands when the latest quarter carries it; a
// combined-only quarter is decomposed through the filer's own latest year where BOTH concepts
// were tagged (the FY relationship); with no such year, the cell is withheld — a dash beats a
// figure whose basis jumped. Both picks sit on the TTM node's own balance date, or the FY balance
// date behind it (bounded tie gate above): a pure-concept fact from an OLDER balance sheet must
// not outrank the combined fact the current quarter actually filed, and a relic combined fact
// must not anchor the decomposition at all. The pure pick keeps priority only at the same-or-
// fresher date than the combined one — the original pair-guard rule, now date-honest.
function ttmPayables(facts, anchorEnd, fallbackEnd = null) {
  const pure = tiedInstant(facts, ["AccountsPayableCurrent", "AccountsPayableTradeCurrent"], "USD", anchorEnd, fallbackEnd);
  const comb = tiedInstant(facts, ["AccountsPayableAndAccruedLiabilitiesCurrent"], "USD", anchorEnd, fallbackEnd);
  if (pure && (!comb || pure.end >= comb.end)) return pure.val;
  if (!comb) return null;
  const pureM = instantMap(facts, ["AccountsPayableCurrent", "AccountsPayableTradeCurrent"]);
  const combM = instantMap(facts, ["AccountsPayableAndAccruedLiabilitiesCurrent"]);
  const both = Object.keys(pureM).filter((end) => combM[end] > 0).sort();
  if (!both.length) return null;
  const end = both[both.length - 1];
  return comb.val * (pureM[end] / combM[end]);
}

// The quarterly balance's payables, by the same pair rule as ttmPayables but without the
// decomposition: the Current Position shows a balance as filed, so a combined-only quarter is
// shown as the combined line under its own name rather than scaled into a pure estimate.
export function quarterPayables(facts, anchorEnd, fallbackEnd = null) {
  const pure = tiedInstant(facts, ["AccountsPayableCurrent", "AccountsPayableTradeCurrent"], "USD", anchorEnd, fallbackEnd);
  const comb = tiedInstant(facts, ["AccountsPayableAndAccruedLiabilitiesCurrent"], "USD", anchorEnd, fallbackEnd);
  if (pure && (!comb || pure.end >= comb.end)) return { accountsPayable: pure.val, accountsPayableAndAccrued: null };
  return { accountsPayable: null, accountsPayableAndAccrued: comb ? comb.val : null };
}

// ---- quarterly series (for the Current Position trend + recent-quarter momentum) ----
// A balance-sheet line over the recent quarter-ends: every instant observation (10-K + 10-Q),
// keyed by period end, latest filing winning a restatement. Map of end-date -> value.
function instantMap(facts, tags, unit = "USD") {
  const out = {}, filed = {};
  for (const tag of tags) {
    const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
    if (!units) continue;
    for (const u of units) {
      if (!u.form || !u.end || u.start) continue;
      if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
      const f = u.filed || "";
      // STRICTLY later filed wins (a real restatement); on a tie the FIRST ladder rung stands.
      // This was `>=` until 2026-07-29, which let a later rung overwrite the primary concept
      // whenever both were tagged in the same filing — see quarterFlowMap below for the damage.
      if (!(u.end in out) || f > (filed[u.end] || "")) { out[u.end] = u.val; filed[u.end] = f; }
    }
  }
  return out;
}
// An income line as a true three-month quarterly flow: 10-Qs report both a 3-month and a cumulative
// year-to-date duration, so we keep only the ~90-day observations. (Cash flow is YTD-only and so is
// not read this way — burn comes from the TTM figure instead.) Map of end-date -> quarterly value.
//
// Rebuilt 2026-07-29 in annualByYear's shape, because its old flat walk let ANY later-or-equal
// filed date overwrite the incumbent — so the LAST ladder rung won whenever one filing tagged two
// concepts for the same quarter, and a later filing's comparative under a minor rung beat the
// primary concept's original fact. The damage was measured before the rebuild: 12,214 quarterly
// cells across 500 of 597 cached filers, 4,513 of them by more than ten percent. AvalonBay's
// quarterly "revenue" was its ~$1.8M management-fee sliver beside $325M of net income; Hertz's was
// a $36M footnote line against a $1,873M statement total; Dominion's was a contract figure LARGER
// than its own total revenue; Encompass and Simon printed net income a fifth high (the ProfitLoss
// rung, noncontrolling interests included, beating the attributable line EPS is computed from);
// Abbott's read a hundred-million-rounded highlights tag. Every repair in a three-agent hostile
// verification matched the filer's own rendered statement to the dollar.
//
// The shape now matches the annual doctrine exactly: within a tag the latest filing wins the
// quarter (restatements land), across tags the CHAIN ORDER decides — a lower rung fills only the
// quarters the rungs above it lack. pickMax mirrors annualByYear's REIT/insurer/lessor/broker
// exception: whichever tag carries the LARGER value for the quarter is the real top line (Simon
// books the complete total under "Revenues" while a pure-rent trust's whole top line is the lease
// concept; first-rung-wins would serve the component).
function quarterFlowMap(facts, tags, unit = "USD", pickMax = false, nonNegative = false) {
  const out = {};
  for (const tag of tags) {
    const units = facts?.facts?.["us-gaap"]?.[tag]?.units?.[unit];
    if (!units) continue;
    const perTag = {}, fyFlows = {}, ytdFlows = [];
    for (const u of units) {
      if (!u.form || !u.start || !u.end) continue;
      if (!(u.form.startsWith("10-K") || u.form.startsWith("10-Q"))) continue;
      const dur = days(u.start, u.end);
      const f = u.filed || "";
      if (dur >= 80 && dur <= 100) { // a single quarter, not a YTD or annual span
        if (!perTag[u.end] || f > perTag[u.end].filed) perTag[u.end] = { val: u.val, filed: f };
      } else if (dur >= 350 && dur <= 380) { // the fiscal year, keyed by start|end, latest filing wins
        const k = u.start + "|" + u.end;
        if (!fyFlows[k] || f > fyFlows[k].filed) fyFlows[k] = { start: u.start, end: u.end, val: u.val, filed: f };
      } else if (dur >= 250 && dur <= 290) { // the nine-month YTD (52/53-week tolerant)
        ytdFlows.push({ start: u.start, end: u.end, val: u.val, filed: f });
      }
    }
    // THE FISCAL FOURTH QUARTER, derived (the Fabrinet gap, 2026-08-19): no filer files a Q4
    // 10-Q — the 10-K reports the year, and the fourth quarter exists only as the filer's own
    // subtraction, FY minus the nine-month YTD, exactly the arithmetic its own Q4 press release
    // performs and the same class the TTM stitch already runs (prior FY + YTD − prior YTD).
    // Gates: SAME tag, SAME fiscal start date, latest filing wins on each leg, the remainder's
    // own span must be a quarter (80-100 days), a filer that states a true Q4 flow keeps its own
    // figure untouched, and the derived value may never exceed the year it came from (the COHR
    // scale-error class); for revenue (nonNegative) a negative derivation is withheld — a
    // re-baselined year must not dump its whole restatement into one quarter.
    for (const k in fyFlows) {
      const fy = fyFlows[k];
      if (perTag[fy.end]) continue;
      const ytd = ytdFlows
        .filter((y) => y.start === fy.start && days(y.end, fy.end) >= 80 && days(y.end, fy.end) <= 100)
        .sort((a, b) => (a.filed < b.filed ? 1 : -1))[0];
      if (!ytd) continue;
      const q4 = fy.val - ytd.val;
      if (Math.abs(q4) > Math.abs(fy.val)) continue;
      if (nonNegative && q4 < 0) continue;
      perTag[fy.end] = { val: q4, filed: fy.filed > ytd.filed ? fy.filed : ytd.filed };
    }
    for (const end in perTag) {
      if (!(end in out)) { out[end] = perTag[end].val; continue; }
      if (pickMax && perTag[end].val > out[end]) out[end] = perTag[end].val;
    }
  }
  return out;
}
// The last n quarters: liquidity (current assets/liabilities, cash) as instants, and revenue/earnings
// as three-month flows, merged on the period end. Drives the trend and the recent-quarter momentum;
// every figure raw, so the ratios are derived in page code and never need re-fetching.
// revenue: the quarters already read (recordTrail), else the chain's own.
function quarterSeries(facts, revTags, n = 8, pickMaxRev = false, revenue = null) {
  const ca = instantMap(facts, CONCEPTS.currentAssets);
  const cl = instantMap(facts, CONCEPTS.currentLiabilities);
  const cash = instantMap(facts, CONCEPTS.cashAndEquivalents);
  // pickMaxRev = the same cohorts whose ANNUAL revenue reads pick-max (REIT/insurer/lessor/
  // broker): whichever tag carries the larger quarter is the real top line.
  const rev = revenue || quarterFlowMap(facts, revTags, "USD", pickMaxRev, true); // revenue: a negative derived Q4 is withheld
  const ni = quarterFlowMap(facts, CONCEPTS.netIncome);
  const oi = quarterFlowMap(facts, CONCEPTS.operatingIncome);
  const ends = [...new Set([...Object.keys(ca), ...Object.keys(rev)])].sort();
  return ends
    .map((end) => ({
      end,
      currentAssets: ca[end] ?? null, currentLiabilities: cl[end] ?? null, cash: cash[end] ?? null,
      revenue: rev[end] ?? null, netIncome: ni[end] ?? null, operatingIncome: oi[end] ?? null,
    }))
    .filter((q) => q.currentAssets != null || q.revenue != null)
    .slice(-n);
}

async function main() {
  process.stdout.write("Resolving tickers → CIK from SEC… ");
  const map = await getJSON("https://www.sec.gov/files/company_tickers.json");
  // The main file is incomplete; the exchange file fills a few of its gaps, and the live lookup
  // below catches the rest. buildCikMap merges the two static files (main wins on overlap).
  let exchMap = null;
  try { exchMap = await getJSON("https://www.sec.gov/files/company_tickers_exchange.json"); } catch { /* the main file alone still works */ }
  const cikByTicker = buildCikMap(map, exchMap);
  console.log("done.");

  const companies = [];
  // Companies fetched but withheld for failing the data-quality floor (a blank headline or a
  // husk with no earnings). Tracked so the merge below drops them rather than carrying stale
  // data, and so the run can report how many the expansion shed.
  const withheld = new Set();
  // ONLY_FUND limits the per-company fetch to a few tickers for a fast, cheap debug run
  // (the full universe is several hundred names). Safe on a real refresh too: the merge
  // below carries every other company over from the last good file, so the catalog is
  // never truncated, only the named tickers are re-fetched. Blank = the whole universe.
  // The last good file, read once: it is both the carry-over source further down and the only
  // place a company's SIC is known before it is fetched, which is what makes cohort selection
  // possible without a network round trip.
  let priorByTicker = {};
  try {
    const priorCos = JSON.parse(fs.readFileSync(path.join(dataDir, "fundamentals.json"), "utf8")).companies || [];
    priorByTicker = Object.fromEntries(priorCos.map((c) => [String(c.ticker).toUpperCase(), c]));
  } catch {}

  // ---- cohort selection -------------------------------------------------------------------
  // The desks work one shelf at a time, so the fetch should too: a chain repair aimed at the
  // software shelf ought to be provable against software in minutes rather than against the whole
  // pool in an hour. Membership resolves from the PRIOR file's SIC through the same taxonomy the
  // shelves themselves use, so no company has to be fetched to learn whether it belongs.
  //
  //   ONLY_FUND=MSFT,ORCL                 explicit tickers
  //   FUND_INDUSTRY="Software"            one shelf, by its label
  //   FUND_SECTOR="Information Technology"  every shelf in a sector
  //   FUND_STALEST=400                    the 400 records refreshed longest ago
  //
  // That last one is the safety valve, and it is the whole reason sharding does not industrialize
  // the very bug it exists to avoid. Partial runs are what let Oracle carry a 2011 cost of revenue
  // into a 2026 record: every partial run preserves thousands of untouched records, and nothing on
  // the record said how old its extraction was. Sweeping by age means no company sits un-refreshed
  // merely because nobody thought to name it, and the fetchedAt stamp below makes the age a fact
  // rather than an assumption.
  const onlyFund = (process.env.ONLY_FUND || "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean);
  const wantIndustry = (process.env.FUND_INDUSTRY || "").trim().toLowerCase();
  const wantSector = (process.env.FUND_SECTOR || "").trim().toLowerCase();
  const wantStalest = Number(process.env.FUND_STALEST || 0) || 0;
  let cohort = null; // null = the whole universe
  if (wantIndustry || wantSector || wantStalest) {
    let rows = Object.values(priorByTicker);
    if (wantIndustry || wantSector) {
      rows = rows.filter((c) => {
        const label = industryLabelOf(c);
        if (wantIndustry && String(label || "").toLowerCase() === wantIndustry) return true;
        if (wantSector && String(sectorOfIndustry(label) || "").toLowerCase() === wantSector) return true;
        return false;
      });
    }
    if (wantStalest) {
      // Oldest extraction first; a record that has never carried a stamp is the oldest of all.
      rows = rows.sort((a, b) => String(a.fetchedAt || "").localeCompare(String(b.fetchedAt || ""))).slice(0, wantStalest);
    }
    cohort = new Set(rows.map((c) => String(c.ticker).toUpperCase()));
    const what = [wantIndustry && `industry "${process.env.FUND_INDUSTRY}"`, wantSector && `sector "${process.env.FUND_SECTOR}"`, wantStalest && `${wantStalest} stalest`].filter(Boolean).join(" + ");
    console.log(`Cohort: ${what} → ${cohort.size} companies (of ${Object.keys(priorByTicker).length} on file).`);
    if (!cohort.size) {
      console.warn("  ! that cohort resolved to nobody — check the label against src/data/shelves.json; refusing to run a no-op that would rewrite the file.");
      return;
    }
  }
  for (const { ticker, name } of universe.tickers) {
    if (onlyFund.length && !onlyFund.includes(ticker.toUpperCase())) continue;
    if (cohort && !cohort.has(ticker.toUpperCase())) continue;
    // CIK_OVERRIDE wins over the SEC map: it exists precisely to correct tickers the map points at
    // the wrong entity (XOM → an empty reorg shell), so it must take precedence, not fill a gap.
    let cik = CIK_OVERRIDE[ticker.toUpperCase()] || cikByTicker[ticker.toUpperCase()];
    // Names SEC's static files omit (active large-caps like Marsh McLennan, Coterra, Hologic) get one
    // live EDGAR lookup before we give up — otherwise they silently drop out of the catalog.
    if (!cik) { await sleep(THROTTLE_MS); cik = await resolveCikLive(ticker); }
    if (!cik) {
      console.warn(`  ! ${ticker}: no CIK (SEC map + EDGAR lookup), skipping`);
      continue;
    }
    await sleep(THROTTLE_MS);
    let facts;
    try {
      facts = await getJSON(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`);
    } catch (err) {
      console.warn(`  ! ${ticker}: companyfacts failed (${err.message}), skipping`);
      continue;
    }

    // Industry code (drives the archetype classifier). Non-fatal if it fails.
    let sic = null, sicDescription = null, primaryTicker = null, sub = null;
    try {
      await sleep(THROTTLE_MS);
      sub = await getJSON(`https://data.sec.gov/submissions/CIK${cik}.json`);
      sic = sub?.sic || null;
      sicDescription = sub?.sicDescription || null;
      // The issuer's own registered-securities order, the filed fact the listings tie-break asked
      // for: EDGAR lists the registrant's tickers with the common stock first (DTE before its four
      // baby bonds, SO before its notes, DUK before DUKB — verified across the multi-listing
      // utility CIKs). Without it, equal-length tickers tie-broke alphabetically and DTE's shelf
      // row was its 2080 baby bond DTB. Stored on every row of the CIK so listings.mjs can prefer
      // the fact and keep the shape heuristic only as the fallback for un-refreshed records.
      primaryTicker = Array.isArray(sub?.tickers) && sub.tickers.length ? String(sub.tickers[0]).toUpperCase() : null;
    } catch {
      /* leave null */
    }

    // THE FRESH-FILING MERGE (2026-07-29, scripts/filingFacts.mjs): when the latest 10-K/10-Q on
    // the filer's own submissions record postdates everything companyfacts carries — Rambus's
    // June-quarter 10-Q sat accepted for over a day while the API still served March — the
    // filing's extracted XBRL instance fills the gap, gated on its own comparatives agreeing
    // with the ingested record to the dollar (ten overlapping facts minimum, any disagreement
    // refuses the whole document). Append-only, so the merge retires itself as the API catches
    // up; a failure warns and the extraction continues on companyfacts alone.
    if (sub) {
      await sleep(THROTTLE_MS);
      const fresh = await freshFilingMerge(facts, sub, cik, { headers: HEADERS, warn: (m) => console.warn(`  ! ${ticker}: ${m}`) });
      if (fresh) console.log(`  ${ticker}: ${fresh.form} for ${fresh.reportDate} merged from the filing itself (${fresh.merged} facts, ${fresh.overlaps} comparatives agreed) — companyfacts had not ingested it yet`);
    }

    // Display name: a curated universe name wins; otherwise fall back to EDGAR's own
    // entity name, title-cased. Lets the catalog grow by listing tickers alone.
    const displayName = (name && name.trim().toUpperCase() !== ticker.toUpperCase())
      ? name
      : (prettifyName(facts?.entityName) || name);

    // A REIT's top line is rental income; we take the largest of the lease, real-estate
    // and total-revenue tags (see REIT_REVENUE), which captures both the trust whose rent
    // is the whole top line and the one that books a combined total under "Revenues".
    const sicN = Number(sic) || 0;
    const isReitCo = sicN >= 6500 && sicN <= 6799;
    const isInsurerCo = sicN >= 6300 && sicN <= 6399;
    const isBankCo = sicN >= 6020 && sicN <= 6079;
    // A lessor takes the largest revenue tag (its combined total, never the contract sliver), the same
    // safe pick-max as REIT rent.
    const isLessorCo = sicN === 7359;
    // Broker-dealers/asset managers (6211) take the largest across the totals: the net-of-interest
    // total beats a broker's fee sliver, the contract total beats an asset manager's stray partial
    // "Revenues" (see BROKER_REVENUE).
    const isBrokerCo = sicN === 6211;
    const revTags = revenueTagsFor(sic, facts);
    const revAnnualBy = annualByYear(facts, revTags, "USD", isReitCo || isInsurerCo || isLessorCo || isBrokerCo);
    // A year whose tagged total adds other income to the sales keeps the sales (ConocoPhillips to 2019).
    if (revTags === TOTAL_FIRST) for (const [end, val] of Object.entries(otherIncomeYears(facts))) {
      const at = revAnnualBy[fyOfEnd(end)];
      if (at?.end === end) at.val = val;
    }
    // Most banks book no combined total-revenue tag at all — their top line is two components, net
    // interest income plus noninterest income. For any year the total tags miss, reconstruct the total
    // from those components (both required, so a half-tagged year never understates). This is what lets
    // the majority of banks — which report only components — anchor to the current year and read their
    // real total revenue instead of stranding at an old filing or showing a fee sliver.
    if (isBankCo) {
      const niiBy = annualByYear(facts, CONCEPTS.netInterestIncome, "USD");
      const noniBy = annualByYear(facts, CONCEPTS.noninterestIncome, "USD");
      for (const fy of new Set([...Object.keys(niiBy), ...Object.keys(noniBy)])) {
        const nii = niiBy[fy], noni = noniBy[fy];
        if (!(nii && noni && nii.val != null && noni.val != null)) continue;
        // Fill a year with no total tag; also override a total that reads below net interest income
        // alone — which a real total (NII + noninterest) can never be — since some banks tag "Revenues"
        // with only a sub-total or fee sliver (Zions reads ~$0.66B against a true ~$3.4B). The
        // replacement equals the reported total wherever that total is already right, so a correctly
        // tagged bank (JPMorgan, Wells Fargo) is never disturbed.
        const existing = revAnnualBy[fy];
        if (!existing || existing.val < nii.val)
          revAnnualBy[fy] = { val: nii.val + noni.val, end: nii.end || noni.end, filed: (nii.filed || "") > (noni.filed || "") ? nii.filed : noni.filed, form: nii.form || noni.form };
      }
    } else if (!isReitCo && !isInsurerCo && !isLessorCo) {
      // A non-financial whose chosen revenue falls below its own cost of goods has tagged only its
      // ASC 606 contract revenue — a partial that excludes, for a trader, the bulk of the top line
      // (Archer-Daniels reads $25B of contract revenue against an $85B total; Bunge $17B against $53B).
      // A real top line is never below its own cost, so where the gross "Revenues" tag is both larger
      // and clears the cost, prefer it. Excise filers (tobacco) are untouched — their net contract
      // revenue already clears cost, so the trigger never fires and their gross "Revenues" never wins.
      const totalRevBy = annualByYear(facts, ["Revenues"], "USD");
      const cogsBy = corByYear(facts);
      for (const fy of Object.keys(revAnnualBy)) {
        const rev = revAnnualBy[fy]?.val, cogs = cogsBy[fy]?.val, tot = totalRevBy[fy]?.val;
        if (rev != null && cogs != null && tot != null && rev < cogs && tot > rev && tot >= cogs)
          revAnnualBy[fy] = totalRevBy[fy];
      }
    }
    // Last word on the top line: the filer's own income-statement arithmetic (see
    // applyIncomeStatementIdentity). Runs after the chains and the below-cost repair, so it
    // arbitrates whatever they produced, and never for a depository — the banks desk reconstructs
    // those from net interest income and noninterest income and is already correct.
    if (!isBankCo) applyIncomeStatementIdentity(facts, revAnnualBy, ticker, (m) => console.warn(`  ! ${m}`));
    // THE CORROBORATED FILL (utilities desk, 2026-07-28). ONE Gas Holdings' revenue chain went dark
    // after FY2022 — since then its only top line is RegulatedOperatingRevenue, absent from every
    // chain — and the record kept serving the FY2022 fact as current ($2,578,005,000 printed on the
    // FY2025 page verbatim). The identity ladder cannot rescue it: OGS tags no undimensioned
    // CostsAndExpenses or OperatingExpenses, so no rung closes.
    //
    // The gate here is the filer's own testimony instead: an alternative element may fill years the
    // chain lacks ONLY where every year both elements carry a value they agree TO THE DOLLAR (within
    // the same rounding window the ladder uses). OGS's one overlap year, FY2022, has
    // RegulatedOperatingRevenue equal to Revenues exactly — the filer itself states the two are one
    // figure. The six of eight current taggers for whom this element is a PARTIAL top line disagree
    // in their overlap years and are refused by the same test, which is what makes the fill safe:
    // the tag list is named, never a sweep, and a filer with no overlap year proves nothing and
    // fills nothing.
    if (!isBankCo) {
      // A deepened record (src/lib/deepHistory.mjs) reaches years before ASC 606, when the top line
      // was tagged SalesRevenueNet, an element the chain does not carry. It fills those years under
      // the same to-the-dollar overlap test (Take-Two: FY2017 and FY2018 agree exactly), and only
      // for a deepened record, so no ten-year record reads a different top line.
      const altTags = historyDepth(ticker) > 10 ? ["RegulatedOperatingRevenue", "SalesRevenueNet"] : ["RegulatedOperatingRevenue"];
      for (const altTag of altTags) {
        const alt = annualByYear(facts, [altTag], "USD");
        const overlap = Object.keys(alt).filter((fy) => revAnnualBy[fy]?.val != null);
        if (!overlap.length) continue;
        const agrees = overlap.every((fy) => Math.abs(alt[fy].val - revAnnualBy[fy].val) <= 1e-5 * Math.abs(revAnnualBy[fy].val));
        if (!agrees) continue;
        for (const fy of Object.keys(alt)) {
          if (revAnnualBy[fy]?.val != null) continue;
          console.warn(`  ! ${ticker} revenue ${fy}: filled from ${altTag} (${alt[fy].val}) — equal to the chain in every overlap year`);
          revAnnualBy[fy] = { ...alt[fy] };
        }
      }
    }
    // THE REVENUE KEYHOLE (named targets, 2026-07-30): two filers' latest-year top line is
    // unreachable by every chain, fill and identity rung, yet sits verified in their own filings.
    // L3Harris tags FY2025's $21,865M on a QUARTER-length context (2025-10-04→2026-01-02, fp:FY,
    // twice) — EDGAR's own renderer leaves the annual column blank — while the printed
    // consolidated statement, the MD&A table and the segment note all carry 21,865 and close
    // arithmetically (15,487+6,378; the four segments net of intersegment). NRP's FY2025 10-K
    // files NO undimensioned revenue tag at all; its printed "Total revenues and other income"
    // is $207,282 thousand, which its filed CostsAndExpenses + OperatingIncomeLoss equal TO THE
    // DOLLAR, corroborated by the segment note (204,222+3,060) and the MD&A change table.
    // Each entry fills ONLY a year the record lacks, and ONLY while the payload still testifies
    // (the mis-contexted fact with this exact value, or the identity pair still summing to it) —
    // a corrected refiling or companyfacts ingestion retires the entry with no human in the loop.
    // Both were the honest casualties of the staleness guard: their old pages had served the
    // PRIOR year's revenue as current, which was worse.
    const REVENUE_KEYHOLE = {
      LHX: { fy: 2025, end: "2026-01-02", filed: "2026-02-12", val: 21865000000, test: () => Object.values(facts?.facts?.["us-gaap"] || {}).some((n) => (n.units?.USD || []).some((u) => u.end === "2026-01-02" && u.val === 21865000000 && u.form === "10-K")) },
      NRP: { fy: 2025, end: "2025-12-31", filed: "2026-02-27", val: 207282000, test: () => {
        const ce = annualByYear(facts, ["CostsAndExpenses"])["2025"]?.val, oiK = annualByYear(facts, ["OperatingIncomeLoss"])["2025"]?.val;
        return ce != null && oiK != null && ce + oiK === 207282000;
      } },
    };
    {
      const kh = REVENUE_KEYHOLE[ticker.toUpperCase()];
      if (kh && revAnnualBy[kh.fy]?.val == null && kh.test()) {
        revAnnualBy[kh.fy] = { val: kh.val, end: kh.end, filed: kh.filed, form: "10-K" };
        console.warn(`  ! ${ticker} revenue ${kh.fy}: filled from the named keyhole (${kh.val}) — verified against the filing's own printed statement; retires itself when the payload heals`);
      }
    }
    const latestRev = latestEntry(revAnnualBy);
    let revLatest = latestRev?.val ?? null;
    // The fiscal calendar (banks desk F2): each year's true period-end date from the revenue
    // record — the pin every balance-sheet instant below is checked against, so a dead tag's
    // mid-year or transition-date balance can never masquerade as a fiscal year's value.
    const fyEnds = Object.fromEntries(Object.entries(revAnnualBy).map(([fy, e]) => [fy, e.end]).filter(([, end]) => end));

    const oi = pickAnnual(facts, CONCEPTS.operatingIncome);
    // Anchor the fiscal year, period and filing link on whichever of operating income or revenue is
    // MORE RECENT. Operating income marks the period well for most filers, but an insurer like
    // Berkshire tags OperatingIncomeLoss only in an old year (its latest is FY2012), which would
    // otherwise anchor the whole record — fy, TTM, the filing link — to that stale year.
    const anchor = (oi && latestRev)
      ? (new Date(oi.end) >= new Date(latestRev.end) ? oi : latestRev)
      : (oi || latestRev); // for fy / period / filing link
    // A REVENUE FACT MAY ONLY SPEAK FOR THE YEAR IT BELONGS TO. When the anchor (the record's own
    // latest year) is newer than the newest revenue fact, the top line for that year is MISSING, not
    // whatever the old fact says — OGS's FY2025 page printed its FY2022 revenue verbatim for three
    // years because this line did not exist. The corroborated fill above rescues the year where the
    // filer's own overlap testimony allows it; where it does not, the year shows a dash. Keyed to the
    // anchor's fiscal year, never to max(end) over facts: forward-dated schedule facts (PPL's lease
    // maturities carry end=2026-12-31 in a 2021 filing) make max(end) itself a wrong-number machine.
    if (latestRev && anchor && latestRev.fy !== anchor.fy) {
      console.warn(`  ! ${ticker} revenue: newest fact is fy${latestRev.fy} but the record's latest year is fy${anchor.fy} — withheld rather than served as current`);
      revLatest = null;
    }
    const maxOf = (...vals) => { const xs = vals.filter((v) => v != null); return xs.length ? Math.max(...xs) : null; };
    // Total debt: long-term + current from the component tags, taken against the max of
    // every aggregate total-debt tag. We take the MAX across the tags (not a priority
    // merge) because a filer can tag its debt under different concepts in different
    // years; the max keeps the year-to-year series consistent and complete, and can
    // only correct an under-capture, never reduce a figure the components already got.
    const ltd = pickInstant(facts, CONCEPTS.longTermDebt, "USD", fyEnds);
    const cur = pickInstant(facts, CONCEPTS.currentDebt, "USD", fyEnds);
    const componentDebt = ltd || cur ? (ltd?.val || 0) + (cur?.val || 0) : null;
    const aggInstantVals = CONCEPTS.debtTotal.map((t) => pickInstant(facts, [t], "USD", fyEnds)?.val ?? null);
    // Secured + unsecured: many REITs split borrowings into these two buckets and tag no
    // combined total. They are mutually exclusive, so their sum is a valid total estimate
    // (max within each family first, in case a filer tags both a total and a long-term
    // variant). Offered to the overall max alongside the component pair and the aggregates,
    // so it lifts a split-tagged filer without ever inflating one already captured whole.
    const SECURED = ["SecuredDebt", "SecuredLongTermDebt"], UNSECURED = ["UnsecuredDebt", "UnsecuredLongTermDebt"];
    const famInstant = (tags) => maxOf(...tags.map((t) => pickInstant(facts, [t], "USD", fyEnds)?.val ?? null));
    const splitInstant = (() => { const s = famInstant(SECURED), u = famInstant(UNSECURED); return s != null || u != null ? (s || 0) + (u || 0) : null; })();
    // Each tag's newest value, whatever its year: read only by a record with no anchor year at
    // all. Every dated figure (the years, the trailing date, the quarter) comes from the one
    // reader in src/lib/debt.mjs, set up below beside the balance sheet series it needs.
    const totalDebt = maxOf(componentDebt, splitInstant, ...aggInstantVals);

    // Diagnostic: DEBT_DEBUG=DPZ dumps every debt-like us-gaap tag and its latest annual
    // value, so a debt-capture problem can be diagnosed from the actual filings.
    if (process.env.DEBT_DEBUG && process.env.DEBT_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      const ug = facts?.facts?.["us-gaap"] || {};
      const TOTAL = /^(Debt|LongTermDebt|SecuredLongTermDebt|SecuredDebt|SeniorNotes|NotesPayable)/;
      console.log(`\n=== DEBT_DEBUG ${ticker}: componentDebt=${componentDebt}, totalDebt=${totalDebt} ===`);
      for (const concept of Object.keys(ug)) {
        if (!/debt|notespay|borrow|capitallease|senior/i.test(concept)) continue;
        const usd = ug[concept]?.units?.USD;
        if (!usd) continue;
        const byYear = {};
        for (const o of usd) { if (o.form !== "10-K" || o.fp !== "FY" || o.fy == null) continue; if (!byYear[o.fy] || o.end > byYear[o.fy].end) byYear[o.fy] = o; }
        const years = Object.keys(byYear).sort();
        if (!years.length) continue;
        if (TOTAL.test(concept)) console.log(`  [series] ${concept}: ${years.map((y) => `${y}=${(byYear[y].val / 1e6).toFixed(0)}M`).join(" ")}`);
        else console.log(`  ${concept.padEnd(56)} ${(byYear[years[years.length - 1]].val / 1e6).toFixed(0).padStart(9)}M  (FY${years[years.length - 1]})`);
      }
      console.log("=== end DEBT_DEBUG ===\n");
    }

    // Diagnostic: CASH_DEBUG=BRK-A dumps every cash/investment-like us-gaap tag and its 10-K annual
    // instant series, flagging years with multiple distinct values (segment-dimensioned facts) and
    // whether a frame (the consolidated default member) is present — so a segmented balance sheet
    // like Berkshire's, where cash and Treasury bills are split across reporting segments, can be
    // diagnosed against what companyfacts actually exposes.
    if (process.env.CASH_DEBUG && process.env.CASH_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      console.log(`\n=== CASH_DEBUG ${ticker} (cash/investment tags; $B; {a,b}=multiple vals that year; *=has frame) ===`);
      // Scan every namespace, not just us-gaap: Berkshire tags its ~$290B Treasury-bill pile under a
      // company-extension element the standard taxonomy doesn't carry, so it never shows in us-gaap.
      const allNs = facts?.facts || {};
      for (const ns of Object.keys(allNs)) {
        for (const concept of Object.keys(allNs[ns] || {})) {
          if (!/cash|shortterminvest|treasur|marketable|investment|usgovernment|heldtomaturit|availableforsale|equitysecurit|debtsecurit/i.test(concept)) continue;
          const usd = allNs[ns][concept]?.units?.USD;
          if (!usd) continue;
          const byYear = {};
          for (const o of usd) { if (o.form !== "10-K" || o.fy == null || o.start) continue; (byYear[o.fy] ||= []).push(o); }
          const yrs = Object.keys(byYear).sort();
          if (!yrs.length) continue;
          const cell = (os) => { const v = [...new Set(os.map((o) => o.val))]; const f = os.some((o) => o.frame) ? "*" : ""; return (v.length > 1 ? `{${v.map((x) => (x / 1e9).toFixed(1)).join(",")}}` : (v[0] / 1e9).toFixed(1)) + f; };
          console.log(`  ${((ns === "us-gaap" ? "" : ns + ":") + concept).padEnd(64)} ${yrs.map((y) => `${String(y).slice(2)}:${cell(byYear[y])}`).join(" ")}`);
        }
      }
      console.log("=== end CASH_DEBUG ===\n");
    }

    // The stale-current tripwire (banks desk F1's generic form, 2026-07-21): a chain tag whose
    // latest fiscal year sits behind the record's anchor year must never populate the current
    // lines — that is how BAC's FY2019 provision and PNC's FY2023 interest expense shipped as
    // "current" for years. A line the filer stopped reporting reads honestly null instead.
    const pick = (tags) => {
      const e = pickAnnual(facts, tags);
      if (!e) return null;
      if (anchor?.fy != null && e.fy != null && e.fy < anchor.fy) return null;
      return e.val ?? null;
    };
    const inst = (tags) => {
      const e = pickInstant(facts, tags, "USD", fyEnds);
      if (!e) return null;
      if (anchor?.fy != null && e.fy != null && e.fy < anchor.fy) return null;
      return e.val ?? null;
    };

    // Diagnostic: REVENUE_DEBUG=APA dumps every revenue-like us-gaap tag and its latest
    // annual value, to find the concept a filer that reads no top line actually uses
    // (Apache, some healthcare and warehouse REITs whose rent sits under an odd tag).
    if (process.env.REVENUE_DEBUG && process.env.REVENUE_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      const ug = facts?.facts?.["us-gaap"] || {};
      console.log(`\n=== REVENUE_DEBUG ${ticker}: revenue=${pick(revTags)} (sic ${sic}) ===`);
      for (const concept of Object.keys(ug)) {
        if (!/revenue|sales|leaseincome|operatingleaselease|residentfee|interestandfee/i.test(concept)) continue;
        const usd = ug[concept]?.units?.USD;
        if (!usd) continue;
        const byYear = {};
        for (const o of usd) { if (o.form !== "10-K" || o.fp !== "FY" || o.fy == null) continue; if (!byYear[o.fy] || o.end > byYear[o.fy].end) byYear[o.fy] = o; }
        const years = Object.keys(byYear).sort();
        if (!years.length) continue;
        const last = byYear[years[years.length - 1]];
        console.log(`  ${concept.padEnd(58)} ${(last.val / 1e6).toFixed(0).padStart(10)}M  (FY${years[years.length - 1]})`);
      }
      console.log("=== end REVENUE_DEBUG ===\n");
    }

    // Diagnostic: DEP_DEBUG=MSFT dumps every depreciation/amortization us-gaap tag and its
    // latest annual value, to find the cash-flow add-back concept a filer actually uses.
    // Microsoft and Alphabet tag it outside the standard three, so they read null and the
    // maintenance-capex (steady-state owner earnings) lens cannot run on the very names the
    // AI build-out makes it matter for; this names the real tag so it can be mapped.
    if (process.env.DEP_DEBUG && process.env.DEP_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      const ug = facts?.facts?.["us-gaap"] || {};
      console.log(`\n=== DEP_DEBUG ${ticker}: depreciation=${pick(CONCEPTS.depreciation)} ===`);
      for (const concept of Object.keys(ug)) {
        if (!/depreciat|amorti|accretion/i.test(concept)) continue;
        const usd = ug[concept]?.units?.USD;
        if (!usd) continue;
        const byYear = {};
        for (const o of usd) { if (o.form !== "10-K" || o.fp !== "FY" || o.fy == null) continue; if (!byYear[o.fy] || o.end > byYear[o.fy].end) byYear[o.fy] = o; }
        const years = Object.keys(byYear).sort();
        if (!years.length) continue;
        const last = byYear[years[years.length - 1]];
        console.log(`  ${concept.padEnd(58)} ${(last.val / 1e6).toFixed(0).padStart(10)}M  (FY${years[years.length - 1]})`);
      }
      console.log("=== end DEP_DEBUG ===\n");
    }

    // Diagnostic: CFO_DEBUG=APD dumps every operating-cash-flow us-gaap tag and its latest annual
    // value, to find the line a filer with discontinued operations actually uses (Air Products,
    // Ashland, GE HealthCare tag ...ContinuingOperations, so the plain tag reads null — or a partial
    // quarterly value sneaks into the TTM). Names the real tag so the concept map can be widened.
    if (process.env.CFO_DEBUG && process.env.CFO_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      const ug = facts?.facts?.["us-gaap"] || {};
      console.log(`\n=== CFO_DEBUG ${ticker}: cashFromOps=${pick(CONCEPTS.cashFromOps)} ===`);
      for (const concept of Object.keys(ug)) {
        if (!/cashprovided|cashused|operatingactiv|netcashflow/i.test(concept)) continue;
        const usd = ug[concept]?.units?.USD;
        if (!usd) continue;
        const byYear = {};
        for (const o of usd) { if (o.form !== "10-K" || o.fp !== "FY" || o.fy == null) continue; if (!byYear[o.fy] || o.end > byYear[o.fy].end) byYear[o.fy] = o; }
        const years = Object.keys(byYear).sort();
        if (!years.length) continue;
        const last = byYear[years[years.length - 1]];
        console.log(`  ${concept.padEnd(66)} ${(last.val / 1e6).toFixed(0).padStart(10)}M  (FY${years[years.length - 1]})`);
      }
      console.log("=== end CFO_DEBUG ===\n");
    }

    // Diagnostic: CAPEX_DEBUG=EOG dumps every investing-outflow us-gaap tag and its latest annual
    // value, to find the capex concept a filer actually uses (oil & gas, utilities and others tag it
    // outside the standard PaymentsToAcquirePropertyPlantAndEquipment, so owner earnings reads null).
    if (process.env.CAPEX_DEBUG && process.env.CAPEX_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      console.log(`\n=== CAPEX_DEBUG ${ticker}: capex=${pick(CONCEPTS.capex)} ===`);
      // Scan every namespace, not just us-gaap: a regulated utility or pipeline often tags its plant
      // additions under a company-extension concept the standard taxonomy doesn't carry.
      const allNs = facts?.facts || {};
      for (const ns of Object.keys(allNs)) {
        for (const concept of Object.keys(allNs[ns] || {})) {
          if (!/payment|capital|additionsto|purchaseof|acqui|propert|plant|equipment|construction|expenditure/i.test(concept)) continue;
          if (/proceeds|receivable|liabilit|payable|fairvalue|future|maturit|leasepayments|repurchase|dividend|stockcomp|sharebased/i.test(concept)) continue;
          const usd = allNs[ns][concept]?.units?.USD;
          if (!usd) continue;
          const byYear = {};
          for (const o of usd) { if (o.form !== "10-K" || o.fp !== "FY" || o.fy == null) continue; if (!byYear[o.fy] || o.end > byYear[o.fy].end) byYear[o.fy] = o; }
          const years = Object.keys(byYear).sort();
          if (!years.length) continue;
          const last = byYear[years[years.length - 1]];
          if (Math.abs(last.val) < 1e6) continue;
          console.log(`  ${((ns === "us-gaap" ? "" : ns + ":") + concept).padEnd(68)} ${(last.val / 1e6).toFixed(0).padStart(10)}M  (FY${years[years.length - 1]})`);
        }
      }
      console.log("=== end CAPEX_DEBUG ===\n");
    }

    // Diagnostic: SHARES_DEBUG=MCD dumps every share-count us-gaap tag and its annual values,
    // to find the concept a filer that reads null uses (asset managers, partnerships) and to
    // spot a units artifact (a filer tagging weighted-average shares in millions, so the value
    // reads ~700 instead of ~700,000,000).
    if (process.env.SHARES_DEBUG && process.env.SHARES_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      const ug = facts?.facts?.["us-gaap"] || {};
      console.log(`\n=== SHARES_DEBUG ${ticker}: sharesDiluted=${pickAnnual(facts, CONCEPTS.sharesDiluted, "shares")?.val ?? null} ===`);
      for (const concept of Object.keys(ug)) {
        if (!/shares?outstanding|weightedaverage|commonstock|commonunit|partnership|limitedpartner|sharesissued/i.test(concept)) continue;
        const sh = ug[concept]?.units?.shares;
        if (!sh) continue;
        const byYear = {};
        for (const o of sh) { if (o.form !== "10-K" || o.fp !== "FY" || o.fy == null) continue; if (!byYear[o.fy] || o.end > byYear[o.fy].end) byYear[o.fy] = o; }
        const years = Object.keys(byYear).sort();
        if (!years.length) continue;
        console.log(`  ${concept.padEnd(56)} ${years.map((y) => `${y}=${byYear[y].val}`).join(" ")}`);
      }
      console.log("=== end SHARES_DEBUG ===\n");
    }
    const accnNoDash = anchor?.accn ? anchor.accn.replace(/-/g, "") : null;
    const sourceUrl = accnNoDash
      ? `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accnNoDash}/${anchor.accn}-index.htm`
      : `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-K&count=10`;

    // THE CORROBORATED FILL, second application (REIT dividends, 2026-07-28; the first is the
    // OGS revenue fill above, and the gate is identical — the filer's own testimony). Brixmor
    // pays its whole distribution but the dividendsPaid chain covers only FY2013-14: since then
    // its only payment line is PaymentsOfCapitalDistribution, the REIT return-of-capital element.
    // That element is NOT a dividends synonym — measured across every cached filer, Hertz and
    // Funko tag zeros under it in years they paid nothing of the kind, United's 2008 special
    // rides it, Beazer's is negative, and Public Storage's carries common PLUS preferred beside
    // a common-only chain (filling it would silently switch the record's composition mid-stream;
    // it disagrees in all seven overlap years and is refused). Only a filer whose overlap years
    // agree has testified the two elements are one figure — and "agree" includes the filer's own
    // printed rounding: Brixmor tags 19.2M in the chain beside 19,209,000 in the element, the
    // same figure disclosed at tenth-of-a-million precision, so a base that is round at $100k
    // accepts an alternative within half that step. The rule admits exactly Brixmor across the
    // whole cache (eleven dark years fill); Beazer's negatives, Clear Secure's both-directions
    // splits and Public Storage's preferred layer all fail it, which is what makes it safe.
    // No overlap proves nothing and fills nothing.
    const dividendsBy = annualByYear(facts, CONCEPTS.dividendsPaid);
    for (const altTag of ["PaymentsOfCapitalDistribution"]) {
      const alt = annualByYear(facts, [altTag]);
      const overlap = Object.keys(alt).filter((fy) => dividendsBy[fy]?.val != null);
      if (!overlap.length) continue;
      const agrees = overlap.every((fy) => {
        const a = dividendsBy[fy].val, b = alt[fy].val;
        if (Math.abs(b - a) <= 1e-5 * Math.abs(a)) return true;
        return a % 1e5 === 0 && Math.abs(b - a) <= 5e4;
      });
      if (!agrees) continue;
      for (const fy of Object.keys(alt)) {
        if (dividendsBy[fy]?.val != null) continue;
        console.warn(`  ! ${ticker} dividendsPaid ${fy}: filled from ${altTag} (${alt[fy].val}) — equal to the chain in every overlap year`);
        dividendsBy[fy] = { ...alt[fy] };
      }
    }
    // A PURE partnership never enters the rung above: its dividend chain is empty in EVERY year,
    // so there is no chain overlap to testify against, and the record printed one of the market's
    // steadiest payers as a non-payer (EPD pays ~$4.7B a year). The witness for this case is the
    // filer's own equity-statement rollforward, PartnersCapitalAccountDistributions — a different
    // statement carrying the same concept. A paid-basis distribution element earns testimony when
    // it ties that rollforward at 0.1% (or $100k) in at least 3 overlap years and at least 80% of
    // them; testimony fills the tag's agreeing and witness-absent years, and a disagreeing year
    // never fills. Measured on the four all-null partnership records: EPD ties 15/15 and fills;
    // CQP ties 9/11 (the two misses are its pre-modern 2009-10 structure, which stay withheld);
    // NGL ties 5/8 (a preferred-class wedge) and USAC 0 exact (a DRIP wedge) — both refuse whole,
    // and the Graham dividend criterion now withholds rather than calling their silence "none paid".
    if (!Object.keys(dividendsBy).length) {
      const witBy = annualByYear(facts, ["PartnersCapitalAccountDistributions"]);
      for (const altTag of [
        "DistributionMadeToLimitedPartnerCashDistributionsPaid",
        "DistributionMadeToMemberOrLimitedPartnerCashDistributionsPaid",
        "DistributionMadeToLimitedLiabilityCompanyLLCMemberCashDistributionsPaid",
        "PaymentsOfCapitalDistribution",
      ]) {
        const alt = annualByYear(facts, [altTag]);
        const overlap = Object.keys(alt).filter((fy) => witBy[fy]?.val != null);
        const agrees = overlap.filter((fy) => Math.abs(alt[fy].val - witBy[fy].val) <= Math.max(1e-3 * Math.abs(witBy[fy].val), 1e5));
        if (agrees.length < 3 || agrees.length < 0.8 * overlap.length) continue;
        const agreeSet = new Set(agrees);
        for (const fy of Object.keys(alt)) {
          if (dividendsBy[fy]?.val != null) continue;
          if (witBy[fy]?.val != null && !agreeSet.has(fy)) continue;
          console.warn(`  ! ${ticker} dividendsPaid ${fy}: distributions filled from ${altTag} (${alt[fy].val}) — ties the partners'-capital rollforward in ${agrees.length}/${overlap.length} overlap years`);
          dividendsBy[fy] = { ...alt[fy] };
        }
      }
    }
    // ---- CAPEX: the named keyhole (the utilities capex gap, 2026-08-01) ----
    // Capex is the second term of owner earnings, so a wrong figure is worse here than anywhere
    // else on the record and worse than no figure at all. Sixteen rate-regulated rows carried NO
    // capex at their anchor year because the standard chain went dark: some filers moved the line
    // to an element the chain does not walk, others tag it only under a dimension or an extension
    // namespace that the companyfacts API drops wholesale. What follows recovers only what the
    // filer's own payload can prove, and every value admitted was first read off the printed
    // cash-flow statement in the filing itself. The four filers the payload cannot reach at all —
    // CMS, DTE, NEE and NJR — stay honestly dark; their figures live only on dimensioned or
    // extension-namespace facts and belong to scripts/fetchDimensional.mjs, not here.
    // THE PER-FILER CAPEX CONCEPT. A named filer whose ladder provably walks to the wrong line,
    // where no reordering can fix it generally. American Electric Power tags no
    // PaymentsToAcquirePropertyPlantAndEquipment at all, so the chain falls through to
    // PaymentsToAcquireProductiveAssets — which for this filer is "Acquisitions of Generation
    // Facilities", a lumpy purchase of other people's plants (absent, absent, 155, 399, 3,453)
    // — while its own capital programme, "Construction Expenditures", runs steadily beneath
    // PaymentsForConstructionInProcess (5,660 / 6,672 / 7,378 / 7,631 / 8,453). Shipped, that put
    // $155M of capital spending against a $7.4B programme in 2023 and showed a utility in the
    // middle of a build-out generating +$3.5B of owner earnings, when the truth is negative.
    //
    // The concept cannot be promoted globally, or even across the utilities: Con Edison and
    // Southwest Gas both tag it as a PART of their spend, so promoting it regresses them (ED 2016:
    // 5,235 → 2,835). Hence a named filer, not a rung.
    //
    // Corroborated in AEP's own FY2025 investing section: construction 8,453 + generation-facility
    // purchases 3,453 = 11,906 against a net investing outflow of 11,939 — two separate real
    // lines, and only the first is the company building its own plant. The second stays visible on
    // the Investing cash flow row rather than being folded into capital spending.
    const CAPEX_CONCEPT = {
      AEP: ["PaymentsForConstructionInProcess"],
      // Roper retagged its one capex line — "Capital expenditures" — from ProductiveAssets to
      // OtherProductiveAssets at FY2019: the two overlap in 2017-18 with IDENTICAL dollars
      // ($48.8M/$49.1M), a rename and not parts, so the pair merges into one continuous series
      // (per-year priority above; the earlier tag owns the overlap). Without the second tag the
      // OwnerEarnings bridge sat EIGHT YEARS stale, featuring FY2016-18 as current (next-frontier
      // census, 2026-08-06). Global promotion refused, per the Con Edison lesson above: a filer
      // tagging BOTH PP&E capex and OtherProductiveAssets means parts, and only a named filer
      // whose overlap is proven identical earns the merged ladder.
      ROP: ["PaymentsToAcquireProductiveAssets", "PaymentsToAcquireOtherProductiveAssets"],
    };
    const capexBy = annualByYear(facts, CAPEX_CONCEPT[ticker.toUpperCase()] || CONCEPTS.capex);

    // BUILDS 1 + 3 of docs/oe-bridge-survey.md — the depreciation series, from partitioned tag
    // FAMILIES with the filer's own identity as the only bridge between them.
    //
    // The old 7-rung ladder merged per-year first-tag-wins across scopes: when Danaher's bundled
    // DDA died with the FY2023 10-K (2,166M), rung-7 Depreciation (721M) filled FY2024+ and a 3x
    // collapse rendered as real — flipping the maintenance split and INVERTING the rendered
    // owner-earnings direction, while dep + amort = DDA tied to the dollar in all nine overlap
    // years. The families never mix per-year again:
    //   BUNDLED   = the whole D&A add-back (DDA and its synonyms)
    //   COMPONENT = property depreciation alone (plus the COGS-scoped D&A sliver, a bundled NAME
    //               wearing component scope — reassigned out of the bundled family deliberately)
    // Where both families exist, the filer's own identity (bundled = Depreciation + amortization,
    // 1% / $2M tolerance, >= 2 testable years, zero failures) decides:
    //   RECONCILED   -> the bundled basis runs continuously: bundled years as filed, and where
    //                   the bundle died, the SUM of the two as-filed parts (an addition, never a
    //                   cross-precision subtraction) — DHR FY2024 becomes 721 + 1,631 = 2,352,
    //                   restoring continuity and the true OE direction. Parts kept in depParts.
    //   UNRECONCILED -> the family owning the latest year IS the series; the other family's
    //                   years are WITHHELD (depWithheld, and the year's lines carry the flag so
    //                   the maintenance backfill downstream never guesses a gated year).
    // BUILD 1 rides on the bundled family first: a bundle at exactly 1000x its own parts
    // (Coherent FY2023: 681,687M vs 267.6M + 414.1M = 681.7M) is convicted by the filer's own
    // arithmetic and serves the parts sum. No unit guessing, no magnitude heuristics.
    const DEP_BUNDLED = ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization", "DepreciationAmortizationAndOther", "DepreciationDepletionAndAmortizationNonproduction"];
    const DEP_COMPONENT = ["Depreciation", "CostOfGoodsAndServicesSoldDepreciationAndAmortization"];
    const bundledBy = annualByYear(facts, DEP_BUNDLED);
    const compFamBy = annualByYear(facts, DEP_COMPONENT);
    const pureDepBy = annualByYear(facts, ["Depreciation"]);
    const amortBy = annualByYear(facts, CONCEPTS.intangibleAmortization);
    for (const fy in bundledBy) {
      const d = pureDepBy[fy]?.val, a = amortBy[fy]?.val;
      if (d == null || a == null) continue;
      const parts = d + a;
      if (parts <= 0) continue;
      if (bundledBy[fy].val > parts * 900 && Math.abs(bundledBy[fy].val / 1000 - parts) <= Math.max(parts * 0.01, 2e6)) {
        console.warn(`  ! ${ticker}: D&A FY${fy} filed at 1000x — ${bundledBy[fy].val} vs its own parts ${d}+${a}=${parts}; serving the parts sum (scale arbitration, oe-bridge build 1)`);
        bundledBy[fy] = { ...bundledBy[fy], val: parts };
      }
    }
    const depTol = (x) => Math.max(Math.abs(x) * 0.01, 2e6);
    let depBy = {}, depWithheld = [], depParts = {}, depOwner;
    {
      const bYears = Object.keys(bundledBy), cYears = Object.keys(compFamBy);
      if (!bYears.length || !cYears.length) {
        depBy = bYears.length ? bundledBy : compFamBy;
        depOwner = bYears.length ? "bundled" : "component";
      } else {
        const tested = bYears.filter((fy) => pureDepBy[fy]?.val != null && amortBy[fy]?.val != null);
        const failures = tested.filter((fy) => Math.abs(bundledBy[fy].val - (pureDepBy[fy].val + amortBy[fy].val)) > depTol(bundledBy[fy].val));
        if (tested.length >= 2 && failures.length === 0) {
          depOwner = "reconciled";
          for (const fy of bYears) depBy[fy] = bundledBy[fy];
          for (const fy in pureDepBy) {
            if (depBy[fy] || amortBy[fy]?.val == null) continue;
            depBy[fy] = { ...pureDepBy[fy], val: pureDepBy[fy].val + amortBy[fy].val, tag: "Depreciation+AmortizationOfIntangibleAssets" };
          }
          for (const fy in pureDepBy) if (amortBy[fy]?.val != null) depParts[fy] = [pureDepBy[fy].val, amortBy[fy].val];
        } else {
          // UNRECONCILED. Three shapes, measured on the sample before this shipped:
          //  - bundled owns the latest year (ELV, MRSH): the whole line stands as filed and the
          //    other family's uncovered years are withheld.
          //  - the bundle is a DEAD RELIC (AMD: bundled ended FY2019, record runs to FY2025 —
          //    four-plus years past the comparative re-presentation window): the component
          //    dialect IS the filer's living presentation (the MSFT shape), and it owns the
          //    series; relic bundled years beyond its coverage are withheld.
          //  - a LIVE SEAM that fails the identity (Fiserv: ~$200M of software amortization
          //    lives inside its bundle every year, so dep + amort would UNDER-STATE the line;
          //    Regal Rexnord: the bundle's last original vintage against re-presented parts):
          //    the bundled years stand as filed and the post-seam years are WITHHELD — never
          //    served on the smaller component basis (a silent re-basing the owner's ruling
          //    forbids) and never reconstructed by a sum the filer's own identity refutes.
          const latest = (by) => Math.max(...Object.keys(by).map(Number));
          const latestB = latest(bundledBy), latestC = latest(compFamBy);
          const reason = failures.length ? `${failures.length} identity failure(s)` : "fewer than 2 testable years";
          const liveSeam = latestB < latestC && latestC - latestB < 4;
          const bundledServes = latestB >= latestC || liveSeam;
          depOwner = bundledServes ? "bundled" : "component";
          depBy = { ...(bundledServes ? bundledBy : compFamBy) };
          depWithheld = Object.keys(bundledServes ? compFamBy : bundledBy).filter((fy) => !depBy[fy]).map(Number).sort((a, b) => a - b);
          if (depWithheld.length) console.warn(`  ! ${ticker}: depreciation families do not reconcile (${reason}) — ${liveSeam ? `live seam: bundled years stand as filed, ${depWithheld.length} post-seam year(s) withheld rather than re-based` : `the ${depOwner} family owns the record, ${depWithheld.length} cross-family year(s) withheld`} (seam gate, oe-bridge build 3)`);
        }
      }
    }
    const depWithheldSet = new Set(depWithheld.map(String));

    // BUILD 5 (docs/oe-bridge-survey.md): the acquisitions panel needs the FULL concept
    // history — the ten-year window undersells a serial acquirer's record by half (Danaher:
    // ~$46B windowed against ~$79B since the concept's first tagged year). Summed SIGNED,
    // never by magnitude: ADI's 2021 Maxim line is NEGATIVE (an all-stock deal where cash
    // acquired exceeded cash paid) and taking its absolute value would inflate the record.
    // The amortization aggregate travels with its coverage — first year, tagged count, and
    // holes — so the sentence downstream states its window or its gaps, never implying more.
    const acqAllBy = annualByYear(facts, CONCEPTS.acquisitionSpend);
    const acqFys = Object.keys(acqAllBy).map(Number).sort((a, b) => a - b);
    const amortFys = Object.keys(amortBy).map(Number).sort((a, b) => a - b);
    const acqFlows = acqFys.length ? {
      cumAcq: acqFys.reduce((s, fy) => s + acqAllBy[fy].val, 0),
      fromFy: acqFys[0],
      years: acqFys.length,
      ...(amortFys.length ? {
        cumAmort: amortFys.reduce((s, fy) => s + amortBy[fy].val, 0),
        amortFromFy: amortFys[0],
        amortYears: amortFys.length,
        amortGaps: amortFys[amortFys.length - 1] - amortFys[0] + 1 - amortFys.length,
      } : {}),
    } : null;
    // A PART OF THE LINE, WEARING THE WHOLE LINE'S TAG. New Jersey Resources prints its capital
    // spending as separate rows — "Utility plant", "Solar equipment", "Storage and transportation
    // and other" — and in its older filings tagged ONLY the utility-plant row with the standard
    // element. companyfacts therefore serves a number that looks like total capex and is one leg
    // of it: FY2016-2019 read 176.1 / 144.1 / 206.9 / 300.0 against printed totals of 325.1 /
    // 293.5 / 330.3 / 457.9, understated by 34-51%. Because this filer fails the revenueGrowing
    // test, maintenance capex is the whole figure, so the error passed straight into owner
    // earnings — FY2017 showed +$103.9M where the printed total gives −$45.5M, a sign flip.
    //
    // The dimensional fill (Tier-2) now reads the complete set of rows from FY2022 forward. That
    // is what makes these four years intolerable rather than merely old: a correct total-basis
    // series welded onto a partial-basis one in a single durability strip shows capex leaping
    // $300M to $559M when the real step was $486M to $559M. The years are withheld rather than
    // corrected because the printed totals above have been read by one reviewer and not yet
    // verified against the filings here; a dash states what is true today, and the correction can
    // ship the moment the older filings are read directly.
    //
    // The four years inside the rendered record are CORRECTED rather than withheld, each read off
    // the filing's own statement of cash flows here and reconstructed to the filer's printed
    // investing total: FY2019 ties to the dollar (−300,031 −157,828 −23,100 −40,195 −4,102 +2,428
    // +205,745 +34,484 = −282,599 printed) and FY2018 to the printed "$373.1 million". Capital
    // spending is the filer's three expenditure rows — utility plant, solar and wind equipment,
    // and midstream and other. Cost of removal is excluded (retiring plant is charged against
    // accumulated depreciation, and the Tier-2 fill for 2022-2025 excludes it identically), as are
    // equity-investee investments and the FY2017 contract acquisition.
    //
    // The midstream row is why these are corrected here and were not taken on trust: a first
    // reading of these filings omitted it and produced 325.1 / 293.5 / 330.3 / 457.9, four numbers
    // that are wrong in the same direction as the ones they would have replaced.
    //
    // Each year self-retires: the correction applies only while the standard tag still carries the
    // utility-plant row alone. A re-tagged filing fails the test and the chain's own value stands.
    const NJR_CAPEX = {
      2016: { total: 327026000, partial: 176067000 },
      2017: { total: 295940000, partial: 144106000 },
      2018: { total: 336945000, partial: 206880000 },
      2019: { total: 480959000, partial: 300031000 },
    };
    if (ticker.toUpperCase() === "NJR") {
      for (const fy of Object.keys(capexBy)) {
        if (Number(fy) > 2019 || capexBy[fy]?.val == null) continue;
        const fix = NJR_CAPEX[fy];
        if (fix && capexBy[fy].val === fix.partial) {
          console.warn(`  ! NJR capex ${fy}: corrected to the filer's whole capital-spending line (${(fix.partial / 1e6).toFixed(1)}M utility plant alone → ${(fix.total / 1e6).toFixed(1)}M incl. solar/wind and midstream), verified against the printed statement of cash flows`);
          capexBy[fy] = { ...capexBy[fy], val: fix.total };
        } else if (!fix) {
          console.warn(`  ! NJR capex ${fy}: withheld — the standard tag carries only the utility-plant row and this year's printed total is unmapped (${(capexBy[fy].val / 1e6).toFixed(1)}M)`);
          delete capexBy[fy];
        }
      }
    }
    // A PER-FILER OVERLAP GATE WAS TRIED FIRST AND REFUTED, which is why what follows is a keyhole
    // and not a general fill. The OGS revenue gate's shape — an alternative element may fill the
    // years the chain lacks wherever the two agree TO THE FILED DOLLAR in every year both report —
    // was run over the pool: 31 filers gained 208 filer-years and no existing value moved. But Con
    // Edison passes that gate and fails the truth. Its segment-note additions element equals the
    // standard chain exactly in 2021 and 2022 ($3,964M and $4,465M), then parts company with it:
    // the element is ACCRUAL additions, and Con Edison's own printed cash capex for 2023-2025 is
    // $4,494M, $4,771M and $4,764M against the element's $4,509M, $4,728M and $4,996M. Two years of
    // exact coincidence during a tag handoff is not proof that two elements are one line, and there
    // is no structural mark separating that case from Essential Utilities', where the same two-year
    // overlap does mean a rename. A gate a printed statement refutes is not a gate.
    //
    // THE CAPEX KEYHOLE (named targets, 2026-08-01). Five filers whose printed capital expenditure
    // sits in companyfacts under an element no chain may walk, each read off the filing's own
    // statement of cash flows and filled for ONE year, and only while the payload still testifies —
    // a refiling or a change of element retires the entry with no human in the loop.
    //
    //   ED    Con Edison prints "Utility capital expenditures (4,764)" and, on the next line,
    //         "Non-utility capital expenditures 0": the Clean Energy Businesses were sold in 2023,
    //         so for FY2025 alone the utility line IS the total. The utility leg is the us-gaap
    //         element below; the non-utility leg is an ed: extension the API never carries, which
    //         is why only the year that leg reads exactly zero can be filled.
    //   D     Dominion's face lines, "Plant construction and other property additions (including
    //         nuclear fuel) (12,641)" and "Acquisition of solar development projects (12)", sum to
    //         $12,653M — precisely the undimensioned total its own segment note prints as "Capital
    //         expenditures" (10,548 + 1,174 + 831 + 101 − 1). The face lines are d: extensions; the
    //         segment total is the us-gaap element below, and the two agree to the dollar.
    //   HTO   H2O America (SJW Group) prints "Additions to utility plant: Company-funded (489,607)"
    //   SJW   and "Contributions in aid of construction (30,146)", both hto: extensions, summing to
    //         $519,753 thousand — the exact undimensioned segment-note figure below. Its capex has
    //         never once been carried by the standard chain. One CIK, two ticker rows, one entry
    //         each.
    //   MSEX  Middlesex Water prints "Utility Plant Expenditures, Including AFUDC-Debt of $641 in
    //         2025 (96,354)" as a msex: extension; the segment-note element below carries the same
    //         $96,354 thousand. The $4,607 thousand of water systems bought that year is an
    //         acquisition and is correctly outside it.
    //   WTRG  Essential Utilities prints "Property, plant and equipment additions, including the
    //         debt component of allowance for funds used during construction (1,429,980)" and tags
    //         that whole line PaymentsToAcquireBuildings, as it has since 2017. Utility-system
    //         acquisitions ($57,004 thousand) sit on their own line and stay out.
    const CAPEX_KEYHOLE = {
      ED: { fy: 2025, end: "2025-12-31", filed: "2026-02-19", val: 4764000000,
        test: () => annualByYear(facts, ["PaymentsForConstructionInProcess"])["2025"]?.val === 4764000000 },
      D: { fy: 2025, end: "2025-12-31", filed: "2026-02-23", val: 12653000000,
        test: () => annualByYear(facts, ["PaymentsForProceedsFromProductiveAssets"])["2025"]?.val === 12653000000 },
      HTO: { fy: 2025, end: "2025-12-31", filed: "2026-02-26", val: 519753000,
        test: () => annualByYear(facts, ["SegmentExpenditureAdditionToLongLivedAssets"])["2025"]?.val === 519753000 },
      SJW: { fy: 2025, end: "2025-12-31", filed: "2026-02-26", val: 519753000,
        test: () => annualByYear(facts, ["SegmentExpenditureAdditionToLongLivedAssets"])["2025"]?.val === 519753000 },
      MSEX: { fy: 2025, end: "2025-12-31", filed: "2026-02-19", val: 96354000,
        test: () => annualByYear(facts, ["SegmentExpenditureAdditionToLongLivedAssets"])["2025"]?.val === 96354000 },
      WTRG: { fy: 2025, end: "2025-12-31", filed: "2026-02-26", val: 1429980000,
        test: () => annualByYear(facts, ["PaymentsToAcquireBuildings"])["2025"]?.val === 1429980000 },
    };
    {
      const kh = CAPEX_KEYHOLE[ticker.toUpperCase()];
      if (kh && capexBy[kh.fy]?.val == null && kh.test()) {
        capexBy[kh.fy] = { val: kh.val, end: kh.end, filed: kh.filed, form: "10-K" };
        console.warn(`  ! ${ticker} capex ${kh.fy}: filled from the named keyhole (${kh.val}) — verified against the filing's own printed statement of cash flows; retires itself when the payload heals`);
      }
    }
    // ---- CAPEX: the Tier-2 dimensional read (CMS, DTE, NEE, NJR; 2026-08-03) ----
    // Four rate-regulated filers print a capital-expenditure line the companyfacts API cannot serve
    // at all — two tag the standard element only under a property-type dimension, which the API
    // strips, and two carry their face lines on extension elements, which the API drops. Those
    // figures come from the filings' own inline XBRL (scripts/fetchDimensional.mjs), behind that
    // file's member census and capex double identity.
    //
    // Merged HERE and not through the generic dimensional spread further down, and the distinction
    // is the whole point: the spread lands last and would overwrite a figure the chain already
    // read. Capex must never be moved that way. This fills a year the chain left null and nothing
    // else, which is the same promise the keyhole above makes and the same promise the current
    // figures make at the bottom of this file.
    {
      const dimCapex = DIMENSIONAL[ticker.toUpperCase()]?.capex;
      if (dimCapex) {
        for (const [fy, val] of Object.entries(dimCapex)) {
          if (val == null || capexBy[fy]?.val != null) continue;
          // No end or filed date is invented: the Tier-2 file keeps a fiscal year, not a period
          // end, and only the value is read from this map. New Jersey Resources closes in
          // September, so a fabricated December 31 would be a false fact for the sake of shape.
          capexBy[fy] = { val, end: null, filed: null, form: "10-K" };
          console.warn(`  ! ${ticker} capex ${fy}: filled from the filing's own inline XBRL (${val}) — the API serves no capex for this filer; components tie the printed statement of cash flows`);
        }
      }
    }
    // Up to ~10 years of history for the durability strips.
    const ha = {
      revenue: valuesByYear(revAnnualBy),
      operatingIncome: collectAnnual(facts, CONCEPTS.operatingIncome),
      costsAndExpenses: collectAnnual(facts, CONCEPTS.costsAndExpenses),
      interestExpense: collectAnnual(facts, CONCEPTS.interestExpense),
      incomeTaxExpense: collectAnnual(facts, CONCEPTS.incomeTaxExpense),
      pretaxIncome: collectAnnual(facts, CONCEPTS.pretaxIncome),
      netIncome: collectAnnual(facts, CONCEPTS.netIncome),
      cashFromOps: collectAnnual(facts, CONCEPTS.cashFromOps),
      cashWalk: cashWalkByYear(facts),
      capex: valuesByYear(capexBy),
      costOfRevenue: valuesByYear(corByYear(facts)),
      depreciation: valuesByYear(depBy),
      intangibleAmortization: collectAnnual(facts, CONCEPTS.intangibleAmortization),
      dividendsPaid: valuesByYear(dividendsBy),
      buybacks: collectAnnual(facts, CONCEPTS.buybacks),
      repurchasedShares: collectAnnual(facts, CONCEPTS.repurchasedShares, "shares"),
      sharesDiluted: collectAnnual(facts, CONCEPTS.sharesDiluted, "shares"),
      netInterestIncome: collectAnnual(facts, CONCEPTS.netInterestIncome),
      noninterestIncome: collectAnnual(facts, CONCEPTS.noninterestIncome),
      noninterestExpense: collectAnnual(facts, CONCEPTS.noninterestExpense),
      provisionForCreditLosses: collectAnnual(facts, CONCEPTS.provisionForCreditLosses),
      gainOnSaleRealEstate: collectAnnual(facts, CONCEPTS.gainOnSaleRealEstate),
      interestCapitalized: collectAnnual(facts, CONCEPTS.interestCapitalized),
      premiumsEarned: collectAnnual(facts, CONCEPTS.premiumsEarned),
      claimsIncurred: collectAnnual(facts, CONCEPTS.claimsIncurred),
      underwritingExpense: collectAnnual(facts, CONCEPTS.underwritingExpense),
      lossesAndExpenses: collectAnnual(facts, CONCEPTS.lossesAndExpenses),
      investmentIncome: collectAnnual(facts, CONCEPTS.investmentIncome),
      stockBasedComp: collectAnnual(facts, CONCEPTS.stockBasedComp),
      sgaExpense: sgaSane(
        sgaSeries(
          collectAnnual(facts, CONCEPTS.sgaExpense),
          collectAnnual(facts, CONCEPTS.sellingMarketing),
          collectAnnual(facts, CONCEPTS.generalAdministrative),
        ),
        valuesByYear(revAnnualBy),
        ticker + ' sgaExpense',
        (m) => console.warn('  ! ' + m),
      ),
      researchDevelopment: collectAnnual(facts, CONCEPTS.researchDevelopment),
      acquisitionSpend: collectAnnual(facts, CONCEPTS.acquisitionSpend),
      goodwillImpairment: collectAnnual(facts, CONCEPTS.goodwillImpairment),
      assetImpairment: collectAnnual(facts, CONCEPTS.assetImpairment),
    };
    // Stock comp for the years the cash flow statement leaves untagged, where the notes expense and
    // the equity statement's recognition line agree (src/lib/stockComp.mjs). The years are the ones
    // the record will show owner earnings for: its history rows (below) with operating cash.
    const sbcNotes = stockCompFromNotes({
      cashFlow: ha.stockBasedComp,
      expense: collectAnnual(facts, [STOCK_COMP_EXPENSE]),
      equity: collectAnnual(facts, [STOCK_COMP_EQUITY]),
      years: Object.keys(ha.revenue).map(Number).sort((a, b) => a - b).slice(-historyDepth(ticker)).filter((fy) => ha.cashFromOps[fy] != null),
    });
    if (sbcNotes.filled.length) {
      ha.stockBasedComp = sbcNotes.series;
      console.warn(`  ! ${ticker} stock comp: filled from the notes expense and the equity statement, agreeing within 2%, for ${sbcNotes.filled.map((y) => `FY${y}`).join(", ")}`);
    } else if (sbcNotes.refused) {
      console.warn(`  ! ${ticker} stock comp: no add-back in its latest year, and the two notes witnesses do not both stand for FY${sbcNotes.refused}; the record stays before stock comp`);
    }
    // Fill any year with no weighted-average share count using the period-end count (asset
    // managers and former partnerships like KKR report only shares outstanding), then correct
    // any year a filer tagged its counts in millions rather than units, so per-share figures
    // stay honest across the whole record (see normalizeShareScale). shareRef is the record's
    // correct scale, applied to the latest-annual and TTM counts captured separately below.
    const sharesInstant = collectInstant(facts, CONCEPTS.sharesOutstanding, "shares", fyEnds);
    for (const fy in sharesInstant) if (ha.sharesDiluted[fy] == null) ha.sharesDiluted[fy] = sharesInstant[fy];
    // The cover-page count (dei namespace, always raw units) arbitrates scale per year — the
    // filing's own testimony, needing no majority vote (ConocoPhillips tagged TEN consecutive
    // years in thousands; the cover counts corrected every one). Instants, keyed by period year.
    const coverByYear = {};
    for (const o of facts?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares || []) {
      if (!o.end || o.val == null || o.val <= 0) continue;
      const fy = new Date(o.end).getUTCFullYear();
      if (!coverByYear[fy] || (o.filed || "") > coverByYear[fy].filed) coverByYear[fy] = { val: o.val, filed: o.filed || "" };
    }
    // A units gate was tried here across every dollar series and DELIBERATELY REMOVED, because
    // testing showed it destroyed more truth than it saved. A value orders of magnitude from its
    // own series median is often perfectly real: Arrowhead, a clinical-stage business, genuinely
    // paid $2,400 of tax in its loss years and $21.4M once it earned, and genuinely spent $9,674
    // of capital in 2011 against $176M in 2023. Any line that can legitimately approach zero — tax,
    // capex, impairments, interest — spans orders of magnitude honestly, and a median test cannot
    // tell that from a decimal-point error. The gate that does work is anchored to the same year's
    // revenue instead, and is applied where a ratio is genuinely impossible (see sgaSane below).
    for (const fy in coverByYear) coverByYear[fy] = coverByYear[fy].val;
    // The as-filed series, kept so the current count below can tell whether it is the very fact
    // the normalizer is about to settle. And the second witness, for the filers no cover count
    // speaks for (Hub Group carries none since 2010): the earnings per share each year's 10-K
    // printed, which with that year's net income gives the count the filer itself divided by
    // (src/lib/shareScale.mjs, passes 3 and 4; pass 4 is the record mistagged in every year,
    // Tempus AI's and Repay's, where that witness is the only testimony there is).
    const sharesAsFiled = { ...ha.sharesDiluted };
    const epsAsFiled = collectAnnual(facts, ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"], "USD/shares");
    const shareWitness = perShareWitness(ha.netIncome, epsAsFiled);
    ha.sharesDiluted = normalizeShareScale(ha.sharesDiluted, coverByYear, shareWitness);
    // The witness moves a count on the filer's arithmetic alone, and pass 4 moves a whole record
    // that way, so every year it moves is named in the log: that should never happen unseen. The
    // same for a year it keeps as filed against the neighbour and cover passes (a count that
    // stands: Loar's 204 units before its IPO, which those passes alone would make 204,000).
    {
      const unwitnessed = normalizeShareScale(sharesAsFiled, coverByYear);
      const differs = Object.keys(sharesAsFiled).filter((y) => ha.sharesDiluted[y] !== unwitnessed[y]);
      const moved = differs.filter((y) => ha.sharesDiluted[y] !== sharesAsFiled[y]);
      const stood = differs.filter((y) => ha.sharesDiluted[y] === sharesAsFiled[y]);
      if (moved.length) console.warn(`  ! ${ticker} shares: rescaled on the filer's own net income ÷ EPS — ${moved.map((y) => `FY${y} ${unwitnessed[y]} → ${ha.sharesDiluted[y]}`).join(", ")}`);
      if (stood.length) console.warn(`  ! ${ticker} shares: left as filed on the filer's own net income ÷ EPS — ${stood.map((y) => `FY${y} ${sharesAsFiled[y]} (not ${unwitnessed[y]})`).join(", ")}`);
    }
    // Repurchased shares are a fraction of outstanding — the cover count does not arbitrate them.
    ha.repurchasedShares = normalizeShareScale(ha.repurchasedShares);
    // The majority-scale reference, never the max: a single mistagged-HIGH history year must not
    // become the scale the current count gets "corrected" toward (src/lib/shareScale.mjs).
    const shareMajority = majorityShareRef(ha.sharesDiluted);
    const shareRef = shareMajority ?? Math.max(0, ...Object.values(ha.sharesDiluted).filter((v) => v != null));
    // ONE figure for the current year. The count below is the same fact as the record's row for
    // its latest share year, read a second time; where the normalizer rescaled the row and the
    // single-value fix could not follow (it only climbs while the result stays under the record's
    // median, and a count that has grown sits above it), the current count takes the row's settled
    // figure. Loar's FY2025 read 95,893 here beside 95,893,000 in its own row, and fourteen more
    // records with it (2026-12-18).
    const sharesNowAsFiled = freshestShare(pickAnnual(facts, CONCEPTS.sharesDiluted, "shares"), pickInstant(facts, CONCEPTS.sharesOutstanding, "shares", fyEnds));
    // Where that row stands on its own witness, the current count stands with it and the
    // single-value fix is not asked: it climbs toward the record's median, and a count restated
    // after a reverse split of several thousand to one sits a thousandfold under a median made of
    // older years (currentStands; no record in the pool meets it as of 2026-12-18).
    const sharesNowStands = currentStands(sharesNowAsFiled, sharesAsFiled, shareWitness);
    const sharesNowClimbed = sharesNowStands ? sharesNowAsFiled : fixShareScale(sharesNowAsFiled, shareRef);
    const sharesNow = sharesNowClimbed === sharesNowAsFiled ? settledShareCount(sharesNowAsFiled, sharesAsFiled, ha.sharesDiluted) : sharesNowClimbed;
    // A fresh single count (the trailing average, the average or instant a price is multiplied by)
    // read beside that annual count: see scaleBesideAnnual. It climbs to the annual count, or
    // comes down in step with it where the annual fact itself was filed too high (Repay). Never
    // applied to a cover count, which is raw units by definition. And beside a current count that
    // stands, a fresh count on the same scale is left as filed too.
    const freshShareScale = (v) => (sharesNowStands && besideStanding(v, sharesNow) ? v : scaleBesideAnnual(fixShareScale(v, shareRef), sharesNow, shareMajority, sharesNowAsFiled));
    const coverShareScale = (v) => (sharesNowStands && besideStanding(v, sharesNow) ? v : fixShareScale(v, shareRef));
    // GATE B (record-table accounting survey, 2026-07-31, scripts/equityGate.mjs): the equity
    // line ships only corroborated by the filer's own arithmetic. Twelve issuer-years of bogus
    // equity were live when it was built — National Fuel Gas printed −$625.7M against a true
    // $2,079.9B-book and a 34.2% ROIC against a real 14.4% — and 816 more years carried a later
    // filing's poisoned comparative over the year's own self-agreeing statement (Kemper's
    // FY2021). Chain, vintage, component-match and the assets−liabilities witness arbitrate;
    // an uncorroborated year is withheld, and its ROE, ROIC and book value withhold with it.
    const eqGate = equityByYear(facts, fyEnds);
    for (const w of eqGate.warns) console.warn(`  ! ${ticker} ${w}`);
    const hi = {
      equity: eqGate.series,
      cash: collectInstant(facts, CONCEPTS.cashAndEquivalents, "USD", fyEnds),
      stInv: collectInstant(facts, CONCEPTS.shortTermInvestments, "USD", fyEnds),
      ltMkt: collectInstant(facts, CONCEPTS.longTermMarketable, "USD", fyEnds),
      ltd: collectInstant(facts, CONCEPTS.longTermDebt, "USD", fyEnds),
      cur: collectInstant(facts, CONCEPTS.currentDebt, "USD", fyEnds),
      ca: collectInstant(facts, CONCEPTS.currentAssets, "USD", fyEnds),
      cl: collectInstant(facts, CONCEPTS.currentLiabilities, "USD", fyEnds),
      receivables: collectInstant(facts, CONCEPTS.receivables, "USD", fyEnds),
      inventory: collectInstant(facts, CONCEPTS.inventory, "USD", fyEnds),
      accountsPayable: collectInstant(facts, CONCEPTS.accountsPayable, "USD", fyEnds),
      assets: collectInstant(facts, CONCEPTS.totalAssets, "USD", fyEnds),
      investments: collectInstant(facts, CONCEPTS.investments, "USD", fyEnds),
      deposits: collectInstant(facts, CONCEPTS.deposits, "USD", fyEnds),
      goodwill: collectInstant(facts, CONCEPTS.goodwill, "USD", fyEnds),
      intangibles: collectInstant(facts, CONCEPTS.intangibleAssets, "USD", fyEnds),
      realEstateGross: collectInstant(facts, CONCEPTS.realEstateGross, "USD", fyEnds),
      lossReserves: collectInstant(facts, CONCEPTS.lossReserves, "USD", fyEnds),
      netPPE: collectInstant(facts, CONCEPTS.netPPE, "USD", fyEnds),
      operatingLeaseAsset: collectInstant(facts, CONCEPTS.operatingLeaseAsset, "USD", fyEnds),
    };
    // The operating lease liability and its disclosed discount rate, year by year (lib/leases.mjs):
    // the liability from whichever two of the note's total, the balance sheet's two parts and the
    // maturity table's arithmetic agree, behind the scale wall; the rate only where a liability
    // stands. The anchor year's current lines read from this same series, never a fresh pick, so
    // the record and its latest year cannot disagree.
    const leaseLines = operatingLeaseLinesByYear({
      total: collectInstant(facts, CONCEPTS.operatingLeaseLiability, "USD", fyEnds),
      current: collectInstant(facts, CONCEPTS.operatingLeaseCurrent, "USD", fyEnds),
      noncurrent: collectInstant(facts, CONCEPTS.operatingLeaseNoncurrent, "USD", fyEnds),
      undiscounted: collectInstant(facts, CONCEPTS.opLeaseUndiscounted, "USD", fyEnds),
      imputed: collectInstant(facts, CONCEPTS.opLeaseImputed, "USD", fyEnds),
      rate: collectInstant(facts, CONCEPTS.operatingLeaseDiscountRate, "pure", fyEnds),
      totalAssets: hi.assets,
      rouAsset: hi.operatingLeaseAsset,
    });
    // ONE YEAR'S TOTAL DEBT, EVERY TAG READ AT THAT YEAR: the component pair against the split
    // and aggregate totals. The record's rows and its current lines both read this, so they cannot
    // disagree. Until 2026-12-18 the current figure was the max over each tag's NEWEST value,
    // whatever year that value belonged to — the stale-current class the tripwire above exists to
    // kill, on the one composite line it never reached. Williams-Sonoma's FY2026 debt read $300M
    // from a term loan repaid in 2021, Brinker's $1,292M from a tag last used in 2017 against a
    // true $448M, Abercrombie's $299M from 2015 against none, GE's $136B from the GE Capital era
    // against $22B: 687 of 2,821 records carried a current debt figure that was not the latest
    // year's. Measured against the debt maturity table in each filer's own 10-K, the year's own
    // figure is the closer one at 50 of the 64 filers that have both; the old one at 7, all filers
    // whose long-term debt left the tag chain (Deere), which their record rows already under-read.
    //
    // THE READING ITSELF (2026-12-18, src/lib/debt.mjs). The pair-against-aggregates composition
    // that stood here is the floor of the library's reading, which moves only on what a filer's
    // own figures support: LongTermDebt read as the total it is where the filer's balance sheet
    // lines, maturity table or gross principal say so (the pair counted current maturities twice
    // at Advanced Energy, Boeing and Verisk), the current maturities of the
    // debt-and-lease-obligations pair (ExxonMobil, Southern), DebtCurrent where the filer's own
    // lines prove it the whole of current debt (Johnson & Johnson), short-term borrowings where no
    // line already read can hold them (Honeywell's commercial paper), the debt note's totals where
    // the chain reads under 80% of them (Cytokinetics), and a lone instrument tag where nothing
    // else is tagged. The measured census is in that file. The maturity table's sum is stored
    // beside the figure as a witness the pages test it against (fundamentals.mjs
    // debtShortOfMaturities).
    // A bank, insurer, broker or REIT (SIC 6000-6799) has a lone instrument tag or the note's
    // gross principal read only where its maturity table repeats the figure.
    const financialDebt = sicN >= 6000 && sicN <= 6799;
    const debtTagSeries = Object.fromEntries(DEBT_TAGS.map((t) => [t, collectInstant(facts, [t], "USD", fyEnds)]));
    const liabSeries = collectInstant(facts, CONCEPTS.totalLiabilities, "USD", fyEnds);
    const debtYears = {};
    for (const fy of new Set(Object.values(debtTagSeries).flatMap((s) => Object.keys(s)))) {
      const v = {};
      for (const t of DEBT_TAGS) if (debtTagSeries[t][fy] != null) v[t] = debtTagSeries[t][fy];
      debtYears[fy] = {
        v,
        liabilities: liabilitiesWall({ totalLiabilities: liabSeries[fy] ?? null, totalAssets: hi.assets[fy] ?? null, stockholdersEquity: hi.equity[fy] ?? null }),
        interestExpense: ha.interestExpense[fy] ?? null,
      };
    }
    const debtRead = debtByYear(debtYears, { financial: financialDebt });
    const debtOfYear = (fy) => debtRead.byYear[fy]?.debt ?? null;
    const debtMaturitiesOfYear = (fy) => debtRead.byYear[fy]?.ladder ?? null;
    // The same reading at a later balance date (the trailing twelve months, the latest quarter):
    // the date's own tags, a balance sheet line the quarter leaves untagged read at the year end
    // behind it, and the year's reading standing in where the quarter cannot repeat it (lib/debt.mjs
    // trailingDebt). On the year-end date itself it is the year's own figure, to the dollar.
    const debtBagAt = (end) => {
      const o = {};
      if (end) for (const t of DEBT_TAGS) { const e = tiedInstant(facts, [t], "USD", end); if (e) o[t] = e.val; }
      return o;
    };
    const debtAtYearEnd = anchor?.end ? debtBagAt(anchor.end) : {};
    const wallAt = (end) => {
      const at = (tags) => tiedInstant(facts, tags, "USD", end, anchor?.end ?? null)?.val ?? null;
      return liabilitiesWall({ totalLiabilities: at(CONCEPTS.totalLiabilities), totalAssets: at(CONCEPTS.totalAssets), stockholdersEquity: at(CONCEPTS.stockholdersEquity) });
    };
    const debtAtDate = (end, interestExpense) => {
      const year = anchor?.fy != null ? debtRead.byYear[anchor.fy] ?? null : null;
      if (!end) return null;
      if (anchor?.end && end === anchor.end) return year?.debt ?? null;
      return trailingDebt({ atDate: debtBagAt(end), atYearEnd: debtAtYearEnd, year, liabilities: wallAt(end), interestExpense, holdsCurrent: debtRead.holdsCurrent, financial: financialDebt }).debt;
    };
    // The insurance desk's Wave A lines (scripts/insuranceLines.mjs): float components, the
    // discipline lines, and the reserve-development honesty meter, each behind its own gate.
    // Only filers carrying premiums data are touched; everyone else pays nothing here. F2: missing
    // claimsIncurred years fill from the reserve rollforward only where the two series proved
    // identical in overlap (Markel's dark FY2024-25).
    const isInsuranceFiler = hasInsuranceData(facts);
    const ins = isInsuranceFiler ? insuranceLines(facts, fyEnds) : null;
    let claimsFillUsed = false;
    if (ins) {
      const { filled, usedRollforward } = fillClaimsFromRollforward(ha.claimsIncurred, facts);
      if (usedRollforward) { ha.claimsIncurred = filled; claimsFillUsed = true; console.log(`  ${ticker}: claimsIncurred filled from reserve rollforward (overlap-verified)`); }
      for (const w of ins.flags?.warns || []) console.warn(`  ! ${ticker} insurance: ${w}`);
    }
    // The banks desk's Wave A lines (scripts/banksLines.mjs): the deposit franchise, the credit
    // cycle, the securities marks, the spread legs — deposit-funded lenders only. A filer
    // carrying BOTH premiums and a lending book routes by dominance (Citi files vestigial
    // PremiumsEarnedNet from its insurance-ops era; its $50B+ of net interest income says what
    // it is), so a money-center bank is never misfiled as an insurer by a legacy tag.
    const latestOfMap = (m) => { const fys = Object.keys(m || {}).map(Number); return fys.length ? m[Math.max(...fys)] : null; };
    const bankDominant = !isInsuranceFiler ||
      Math.abs(latestOfMap(ha.netInterestIncome) ?? 0) > Math.abs(latestOfMap(ha.premiumsEarned) ?? 0);
    const bank = bankDominant && hasBankData(facts, fyEnds) ? banksLines(facts, fyEnds) : null;
    if (bank) for (const w of bank.flags?.warns || []) console.warn(`  ! ${ticker} bank: ${w}`);
    const dims = DIMENSIONAL[String(ticker).toUpperCase()] || null;
    // The software desk (scripts/softwareLines.mjs): the contracted backlog and what lands within
    // a year, the deferred revenue behind it, the commissions paid to win it, and the filed inputs
    // to the dilution ledger. Runs for any filer carrying the concepts — the shelf decides what is
    // SURFACED, but a subscription book is a subscription book wherever it is shelved.
    const soft = !ins && !bank && hasSoftwareData(facts, fyEnds) ? softwareLines(facts, fyEnds, dims) : null;
    // The oil & gas desk: reserves, what they cost to replace, and which of the two legal accounting
    // methods the filer uses. Runs for any filer carrying the ASC 932 schedule, whatever shelf it
    // sits on — an integrated major has reserves exactly as a pure producer does.
    const og = !ins && !bank && hasOilGasData(facts) ? oilGasLines(facts, fyEnds) : null;
    if (og) for (const w of og.flags?.warns || []) console.warn(`  ! ${ticker} oil&gas: ${w}`);
    if (soft) for (const w of soft.flags?.warns || []) console.warn(`  ! ${ticker} software: ${w}`);
    // The utilities desk (scripts/utilitiesLines.mjs): the regulated balance sheet and the
    // reinvestment engine, gated on the filer's own testimony — a utility candidate (SIC
    // 4900-4991 or a taxonomy Utilities override) carrying >=5 distinct rate-regulated
    // concepts. Candidate-scoped, never universe-wide: EQT would pass on its pre-spin
    // pipeline legacy tags, and a merchant generator like Vistra fails at the count itself.
    const sicNum = Number(sic) || 0;
    const utilityCandidate = (sicNum >= 4900 && sicNum <= 4991)
      || sectorOfIndustry(industryLabelOf({ ticker, sic })) === "Utilities";
    const rateRegulated = utilityCandidate && rateRegulatedConceptCount(facts) >= 5;
    const ute = rateRegulated ? utilitiesLines(facts, fyEnds) : null;
    if (ute) for (const w of ute.flags?.warns || []) console.warn(`  ! ${ticker} utilities: ${w}`);
    const insYear = (fy) => {
      const o = {};
      for (const src of [ins, bank, soft, og, ute]) {
        if (!src) continue;
        for (const [line, series] of Object.entries(src.flows)) if (series[fy] != null) o[line] = series[fy];
        for (const [line, series] of Object.entries(src.instants)) if (series[fy] != null) o[line] = series[fy];
      }
      if (dims) for (const [line, series] of Object.entries(dims)) if (!DIM_ROUTED_EARLIER.has(line) && series[fy] != null && o[line] == null) o[line] = series[fy];
      return o;
    };
    const insLatest = () => {
      const o = {};
      // The stale-current tripwire governs the desk lines too: a series whose latest year sits
      // behind the record's anchor (Wells Fargo's charge-offs end in 2021) never populates the
      // current figures — the scorecard then shows the honest withheld-with-reason line instead
      // of a four-year-old number dressed as this year's.
      const latestOf = (series) => {
        const fys = Object.keys(series).map(Number).filter((fy) => series[fy] != null);
        if (!fys.length) return null;
        const maxFy = Math.max(...fys);
        if (anchor?.fy != null && maxFy < anchor.fy) return null;
        return series[maxFy];
      };
      for (const src of [ins, bank, soft, og, ute]) {
        if (!src) continue;
        for (const [line, series] of Object.entries(src.flows)) { const v = latestOf(series); if (v != null) o[line] = v; }
        for (const [line, series] of Object.entries(src.instants)) { const v = latestOf(series); if (v != null) o[line] = v; }
      }
      if (dims) for (const [line, series] of Object.entries(dims)) { if (DIM_ROUTED_EARLIER.has(line) || o[line] != null) continue; const v = latestOf(series); if (v != null) o[line] = v; }
      // The F2 fill extends the current-lines claims figure too (the spread lands after the core
      // pick, so an overlap-verified rollforward value replaces a dark or stale one).
      if (ins && claimsFillUsed) { const v = latestOf(ha.claimsIncurred); if (v != null) o.claimsIncurred = v; }
      return o;
    };
    const history = Object.keys(ha.revenue)
      .map(Number)
      .sort((a, b) => a - b)
      .slice(-historyDepth(ticker))
      .map((fy) => ({
        fy,
        lines: {
          revenue: ha.revenue[fy] ?? null,
          operatingIncome: deriveOpInc(ha.operatingIncome[fy] ?? null, ha.revenue[fy] ?? null, ha.costsAndExpenses[fy] ?? null, ha.netIncome[fy] ?? null, ha.incomeTaxExpense[fy] ?? null, ha.interestExpense[fy] ?? null),
          interestExpense: ha.interestExpense[fy] ?? null,
          incomeTaxExpense: ha.incomeTaxExpense[fy] ?? null,
          pretaxIncome: ha.pretaxIncome[fy] ?? null,
          netIncome: ha.netIncome[fy] ?? null,
          stockBasedComp: ha.stockBasedComp[fy] ?? null,
          sgaExpense: ha.sgaExpense[fy] ?? null,
          researchDevelopment: ha.researchDevelopment[fy] ?? null,
          acquisitionSpend: ha.acquisitionSpend[fy] ?? null,
          goodwillImpairment: ha.goodwillImpairment[fy] ?? null,
          assetImpairment: ha.assetImpairment[fy] ?? null,
          totalDebt: debtOfYear(fy),
          debtMaturities: debtMaturitiesOfYear(fy),
          stockholdersEquity: hi.equity[fy] ?? null,
          minorityInterest: eqGate.minorityInterest[fy] ?? null,
          temporaryEquity: eqGate.temporaryEquity[fy] ?? null,
          equityInclNci: eqGate.inclNci[fy] ?? null,
          cashAndEquivalents: hi.cash[fy] ?? null,
          shortTermInvestments: hi.stInv[fy] ?? null,
          longTermMarketable: hi.ltMkt[fy] ?? null,
          receivables: hi.receivables[fy] ?? null,
          inventory: hi.inventory[fy] ?? null,
          netPPE: hi.netPPE[fy] ?? null,
          operatingLeaseAsset: hi.operatingLeaseAsset[fy] ?? null,
          operatingLeaseLiability: leaseLines.liability[fy] ?? null,
          operatingLeaseDiscountRate: leaseLines.rate[fy] ?? null,
          accountsPayable: hi.accountsPayable[fy] ?? null,
          currentAssets: hi.ca[fy] ?? null,
          currentLiabilities: hi.cl[fy] ?? null,
          cashFromOps: ha.cashFromOps[fy] ?? null,
          cfInvesting: ha.cashWalk[fy]?.cfi ?? null,
          cfFinancing: ha.cashWalk[fy]?.cff ?? null,
          fxEffect: ha.cashWalk[fy]?.fx ?? null,
          deltaCash: ha.cashWalk[fy]?.delta ?? null,
          capex: ha.capex[fy] ?? null,
          costOfRevenue: ha.costOfRevenue[fy] ?? null,
          depreciation: ha.depreciation[fy] ?? null,
          // A seam-gated year is a deliberate withhold, not a tag gap: the flag stops the
          // maintenance backfill downstream from guessing what the gate refused to serve.
          ...(depWithheldSet.has(String(fy)) ? { depWithheld: true } : {}),
          intangibleAmortization: ha.intangibleAmortization[fy] ?? null,
          dividendsPaid: ha.dividendsPaid[fy] ?? null,
          buybacks: ha.buybacks[fy] ?? null,
          repurchasedShares: ha.repurchasedShares[fy] ?? null,
          sharesDiluted: ha.sharesDiluted[fy] ?? null,
          netInterestIncome: ha.netInterestIncome[fy] ?? null,
          noninterestIncome: ha.noninterestIncome[fy] ?? null,
          noninterestExpense: ha.noninterestExpense[fy] ?? null,
          provisionForCreditLosses: ha.provisionForCreditLosses[fy] ?? null,
          totalAssets: hi.assets[fy] ?? null,
          investmentsTotal: hi.investments[fy] ?? null,
          deposits: hi.deposits[fy] ?? null,
          goodwill: hi.goodwill[fy] ?? null,
          intangibleAssets: hi.intangibles[fy] ?? null,
          gainOnSaleRealEstate: ha.gainOnSaleRealEstate[fy] ?? null,
          interestCapitalized: ha.interestCapitalized[fy] ?? null,
          realEstateGross: hi.realEstateGross[fy] ?? null,
          premiumsEarned: ha.premiumsEarned[fy] ?? null,
          claimsIncurred: ha.claimsIncurred[fy] ?? null,
          underwritingExpense: ha.underwritingExpense[fy] ?? null,
          lossesAndExpenses: ha.lossesAndExpenses[fy] ?? null,
          investmentIncome: ha.investmentIncome[fy] ?? null,
          lossReserves: hi.lossReserves[fy] ?? null,
          ...insYear(fy),
        },
      }));

    // Trailing twelve months, the freshest 12-month picture; folds in any
    // quarter filed since the last 10-K. Flows are TTM-summed; balance sheet and
    // share count are taken at the latest quarter.
    // ttmFlow's last resort is the newest full year a tag carries, however old. A line whose tag was
    // abandoned before the record's own year is not trailing anything and reads null, the rule capex
    // already had below.
    const tf = (tags, unit = "USD") => {
      const e = ttmFlow(facts, tags, unit);
      if (!e || (anchor?.end && new Date(e.asOf).getTime() < new Date(anchor.end).getTime() - 14 * 86400000)) return null;
      return e.val;
    };
    const largestRev = isReitCo || isInsurerCo || isLessorCo || isBrokerCo;
    // The trailing year and the quarters read the element that won the annual figure, not the chain
    // (scripts/trailingRevenue.mjs). The chain alone gave Archer-Daniels a trailing revenue of $25B
    // beside an $80B year.
    const trail = recordTrail(facts, revLatest != null ? { val: revLatest, end: latestRev.end } : null, [...revTags, ...IDENTITY_REV_POOL, "RegulatedOperatingRevenue"],
      isBankCo ? CONCEPTS.netInterestIncome.flatMap((a) => CONCEPTS.noninterestIncome.map((b) => [a, b])) : [],
      { ttm: ttmFlow(facts, revTags, "USD", largestRev), quarters: quarterFlowMap(facts, revTags, "USD", largestRev, true) });
    let ttmRev = trail.ttm;
    // A TTM older than the annual record it sits beside is a frozen carry-over — the stitch found
    // its freshest four quarters on a tag the filer abandoned (DTE stranded at Q1 2018, BPOP at
    // 2012) — and showing it as "current" is a wrong number, which is worse than a missing one.
    // Drop the whole block. The real rationale, stated honestly: the OTHER tf() lines stitch their
    // own tags and are often still fresh, but ONE shared asOf stamps the whole block — there is no
    // way to carry fresh netIncome beside a stale revenue without mislabeling one of them, and a
    // mixed-vintage block under a single date is exactly the stale-derived dishonesty this
    // campaign exists to kill. With ttm null the page reads the fiscal-year lines, which are
    // honest and dated. Per-line vintage is future schema work (docs/correctness-campaign.md).
    // Fourteen-day tolerance for 52/53-week calendars, mirroring auditContinuity C3.
    if (ttmRev?.asOf && anchor?.end && new Date(ttmRev.asOf).getTime() < new Date(anchor.end).getTime() - 14 * 86400000) {
      console.warn(`  ! ${ticker}: TTM stitch ends ${ttmRev.asOf}, older than the FY end ${anchor.end} — a stranded tag; dropping the TTM block (the FY lines stand)`);
      ttmRev = null;
    }
    // Balance-sheet instants inside the TTM node tie to the node's own date (tiedInstant above):
    // a fact from any other balance sheet is withheld, and the warn names each stale value the
    // old picker would have shipped — after the first full heal the log doubles as the
    // tag-migration tripwire (a filer abandoning a concept surfaces here, not on the page).
    const tiedTtm = (line, tags, unit = "USD") => {
      if (!ttmRev) return null;
      const tied = tiedInstant(facts, tags, unit, ttmRev.asOf, anchor?.end ?? null);
      if (!tied) {
        const untied = latestObservation(facts, tags, unit, true);
        if (untied) console.warn(`  ! ${ticker}: TTM ${line} withheld — newest fact ends ${untied.end}, older than both the ${ttmRev.asOf} balance date and the FY end (stale-instant tie gate)`);
      }
      return tied?.val ?? null;
    };
    const ttmCurDebt = tiedTtm("currentDebt", CONCEPTS.currentDebt);
    const ttm = ttmRev
      ? {
          asOf: ttmRev.asOf,
          isFY: ttmRev.isFY,
          lines: {
            revenue: ttmRev.val,
            operatingIncome: deriveOpInc(tf(CONCEPTS.operatingIncome), ttmRev?.val ?? null, tf(CONCEPTS.costsAndExpenses), tf(CONCEPTS.netIncome), tf(CONCEPTS.incomeTaxExpense), tf(CONCEPTS.interestExpense)),
            interestExpense: tf(CONCEPTS.interestExpense),
            netIncome: tf(CONCEPTS.netIncome),
            incomeTaxExpense: tf(CONCEPTS.incomeTaxExpense),
            cashFromOps: tf(CONCEPTS.cashFromOps),
            // THE TTM CAPEX VINTAGE GUARD (2026-08-01). ttmFlow's last resort is the newest full
            // year the chain carries, with no test that the year is anywhere near the trailing
            // window — so a filer whose capex tag went dark years ago had an ancient figure printed
            // under the block's single trailing date. New Jersey Resources' fiscal-2019 capex of
            // $300.0M was serving as trailing-twelve-months against a true fiscal-2025 figure of
            // $660.0M, Essential Utilities' 2018 $495.7M against $1,430.0M, Con Edison's 2022
            // $4,465M, CMS's 2022 $2,374M. That is the stranded-tag class the revenue stitch
            // already refuses at the block level, and it is worse on capex, which owner earnings
            // and free cash flow subtract. A stitch older than the fiscal year the record is
            // anchored to is not trailing anything: the record's own anchor-year capex stands in
            // its place, and where there is none the cell goes honestly dark.
            capex: (() => {
              const e = ttmFlow(facts, CAPEX_CONCEPT[ticker.toUpperCase()] || CONCEPTS.capex);
              const anchorYearCapex = anchor?.fy != null ? (ha.capex[anchor.fy] ?? null) : null;
              if (!e) return anchorYearCapex;
              if (anchor?.end && new Date(e.asOf).getTime() < new Date(anchor.end).getTime() - 14 * 86400000) return anchorYearCapex;
              return e.val;
            })(),
            costOfRevenue: tf(CONCEPTS.costOfRevenue),
            // The seam gate, identically, in the trailing reader (Build 3): the TTM stitches only
            // the family that owns the annual record, so lines and ttm can never disagree across
            // a seam. A dead bundled tag's stale stitch is rejected against the block's own date;
            // a reconciled record whose bundle died stitches the SUM of the two parts, and only
            // when both resolve on the same period end.
            depreciation: (() => {
              const fresh = (e) => (e && (!ttmRev?.asOf || new Date(e.asOf).getTime() >= new Date(ttmRev.asOf).getTime() - 14 * 86400000)) ? e : null;
              if (depOwner === "component") return fresh(ttmFlow(facts, DEP_COMPONENT))?.val ?? null;
              const b = fresh(ttmFlow(facts, DEP_BUNDLED));
              if (b) return b.val;
              if (depOwner === "reconciled") {
                const d = fresh(ttmFlow(facts, ["Depreciation"])), a = fresh(ttmFlow(facts, CONCEPTS.intangibleAmortization));
                if (d && a && d.asOf === a.asOf) return d.val + a.val;
              }
              return null;
            })(),
            intangibleAmortization: tf(CONCEPTS.intangibleAmortization),
            // The add-back where tagged. A record whose latest year the notes fill supplied tags no
            // yearly add-back, and a trailing add-back stitched for it is a fragment: Cognex's read
            // $1.4M beside $48.5M for the year, Vicor's $1.8M beside $16.8M, Fate's $2.4M beside
            // $24.9M (2026-12-19). For those the trailing figure is the same two witnesses over the
            // same window, or on the fiscal year itself the year's figure, or none.
            stockBasedComp: !(anchor?.fy != null && sbcNotes.filled.includes(String(anchor.fy))) ? tf(CONCEPTS.stockBasedComp) : (() => {
              if (ttmRev.isFY && anchor?.fy != null) return ha.stockBasedComp[anchor.fy] ?? null;
              const e = ttmFlow(facts, [STOCK_COMP_EXPENSE]), q = ttmFlow(facts, [STOCK_COMP_EQUITY]);
              return e && q && e.asOf === ttmRev.asOf && q.asOf === ttmRev.asOf ? stockCompWitnessed(e.val, q.val) : null;
            })(),
            // Dividends ride the same trailing basis as netIncome, so any surface splitting
            // profit into paid-out and retained never mixes a TTM numerator with an FY
            // dividend (the mixed-vintage class the comment above warns about). Also what
            // lets stewardship's retainedToEquity resolve on TTM-based records.
            dividendsPaid: ttmFlow(facts, CONCEPTS.dividendsPaid, "USD", false, true)?.val ?? null, // guardStable: dividend payment-date straddle can double-count a quarter
            sgaExpense: (() => {
              const c = tf(CONCEPTS.sgaExpense);
              if (c != null) return c;
              const s = tf(CONCEPTS.sellingMarketing), g = tf(CONCEPTS.generalAdministrative);
              return s != null && g != null ? s + g : g;
            })(),
            researchDevelopment: tf(CONCEPTS.researchDevelopment),
            acquisitionSpend: tf(CONCEPTS.acquisitionSpend),
            goodwillImpairment: tf(CONCEPTS.goodwillImpairment),
            assetImpairment: tf(CONCEPTS.assetImpairment),
            stockholdersEquity: tiedTtm("stockholdersEquity", CONCEPTS.stockholdersEquity),
            cashAndEquivalents: tiedTtm("cashAndEquivalents", CONCEPTS.cashAndEquivalents),
            shortTermInvestments: tiedTtm("shortTermInvestments", CONCEPTS.shortTermInvestments),
            longTermMarketable: tiedTtm("longTermMarketable", CONCEPTS.longTermMarketable),
            receivables: tiedTtm("receivables", CONCEPTS.receivables),
            inventory: tiedTtm("inventory", CONCEPTS.inventory),
            accountsPayable: ttmPayables(facts, ttmRev.asOf, anchor?.end ?? null),
            currentAssets: tiedTtm("currentAssets", CONCEPTS.currentAssets),
            currentLiabilities: tiedTtm("currentLiabilities", CONCEPTS.currentLiabilities),
            currentDebt: ttmCurDebt ?? null,
            totalDebt: debtAtDate(ttmRev.asOf, tf(CONCEPTS.interestExpense)),
            sharesDiluted: freshShareScale(freshestShare(latestObservation(facts, CONCEPTS.sharesDiluted, "shares", false), pickInstant(facts, CONCEPTS.sharesOutstanding, "shares", fyEnds))),
            netInterestIncome: tf(CONCEPTS.netInterestIncome),
            noninterestIncome: tf(CONCEPTS.noninterestIncome),
            noninterestExpense: tf(CONCEPTS.noninterestExpense),
            provisionForCreditLosses: tf(CONCEPTS.provisionForCreditLosses),
            totalAssets: tiedTtm("totalAssets", CONCEPTS.totalAssets),
            investmentsTotal: tiedTtm("investmentsTotal", CONCEPTS.investments),
            deposits: tiedTtm("deposits", CONCEPTS.deposits),
            goodwill: tiedTtm("goodwill", CONCEPTS.goodwill),
            intangibleAssets: tiedTtm("intangibleAssets", CONCEPTS.intangibleAssets),
            gainOnSaleRealEstate: tf(CONCEPTS.gainOnSaleRealEstate),
            realEstateGross: tiedTtm("realEstateGross", CONCEPTS.realEstateGross),
            premiumsEarned: tf(CONCEPTS.premiumsEarned),
            claimsIncurred: tf(CONCEPTS.claimsIncurred),
            underwritingExpense: tf(CONCEPTS.underwritingExpense),
            lossesAndExpenses: tf(CONCEPTS.lossesAndExpenses),
            investmentIncome: tf(CONCEPTS.investmentIncome),
            lossReserves: tiedTtm("lossReserves", CONCEPTS.lossReserves),
          },
        }
      : null;

    // ---- the freshest balance sheet, captured raw (the Current Position section, and future reads) ----
    // The whole latest-quarter balance sheet plus the Buffett-relevant extras (deferred revenue as
    // float, leases as true debt, total liabilities for net-net), the recent-quarter series for the
    // liquidity trend and earnings momentum, and provenance so we always know how fresh "current" is.
    // Stored raw; every ratio (current, quick, cash, NCAV, runway, momentum) is derived in page code.
    // The node anchors on the NEWER of the two anchor concepts — a filer that dropped classified
    // presentation years ago (utilities moving to unclassified balance sheets) must not anchor
    // "current" on its last classified date while totalAssets runs fresh. A node older than the
    // annual record is a stranded anchor: dropped whole, like the TTM stitch above. Every line
    // then ties to the anchor date (tiedInstant) — the mixed-vintage balance sheet under a single
    // asOf is the same dishonesty the TTM tie gate kills, one node over.
    const lqCand = [latestObservation(facts, CONCEPTS.currentAssets, "USD", true), latestObservation(facts, CONCEPTS.totalAssets, "USD", true)].filter(Boolean);
    let lq = lqCand.sort((a, b) => new Date(b.end) - new Date(a.end))[0] || null;
    if (lq && anchor?.end && new Date(lq.end).getTime() < new Date(anchor.end).getTime() - 14 * 86400000) {
      console.warn(`  ! ${ticker}: freshest balance sheet ends ${lq.end}, older than the FY end ${anchor.end} — a stranded anchor; dropping the quarterly node (the FY lines stand)`);
      lq = null;
    }
    const instq = (line, tags) => {
      const tied = tiedInstant(facts, tags, "USD", lq.end, anchor?.end ?? null);
      if (!tied) {
        const untied = latestObservation(facts, tags, "USD", true);
        if (untied) console.warn(`  ! ${ticker}: quarterly ${line} withheld — newest fact ends ${untied.end}, older than both the ${lq.end} balance date and the FY end (stale-instant tie gate)`);
      }
      return tied?.val ?? null;
    };
    const quarterly = lq
      ? {
          asOf: lq.end,
          form: lq.form && lq.form.startsWith("10-K") ? "10-K" : "10-Q",
          balance: {
            cash: instq("cash", CONCEPTS.cashAndEquivalents),
            shortTermInvestments: instq("shortTermInvestments", CONCEPTS.shortTermInvestments),
            receivables: instq("receivables", CONCEPTS.receivables),
            inventory: instq("inventory", CONCEPTS.inventory),
            currentAssets: instq("currentAssets", CONCEPTS.currentAssets),
            // The pure trade-payables concept and the combined payables-and-accrued concept are kept
            // apart: the ladder used to walk both, so Coca-Cola's quarter showed $15.6B of "accounts
            // payable" (payables AND accrued expenses) beside a $6.0B record line (2026-12-18). The
            // pure line stands when it sits on the same-or-fresher date; else the combined one is
            // carried under its own key and labelled as such on the page.
            ...quarterPayables(facts, lq.end, anchor?.end ?? null),
            currentDebt: instq("currentDebt", CONCEPTS.currentDebt),
            deferredRevenueCurrent: instq("deferredRevenueCurrent", CONCEPTS.deferredRevenueCurrent),
            operatingLeaseCurrent: instq("operatingLeaseCurrent", CONCEPTS.operatingLeaseCurrent),
            currentLiabilities: instq("currentLiabilities", CONCEPTS.currentLiabilities),
            longTermDebt: instq("longTermDebt", CONCEPTS.longTermDebt),
            // The quarter's whole debt by the record's one reader, so Current Position totals what
            // the record totals (it used to add the two chain lines above on its own).
            totalDebt: debtAtDate(lq.end, ttm?.lines?.interestExpense ?? (anchor?.fy != null ? ha.interestExpense[anchor.fy] ?? null : null)),
            deferredRevenueNoncurrent: instq("deferredRevenueNoncurrent", CONCEPTS.deferredRevenueNoncurrent),
            operatingLeaseNoncurrent: instq("operatingLeaseNoncurrent", CONCEPTS.operatingLeaseNoncurrent),
            totalLiabilities: instq("totalLiabilities", CONCEPTS.totalLiabilities),
            totalAssets: instq("totalAssets", CONCEPTS.totalAssets),
            investmentsTotal: instq("investmentsTotal", CONCEPTS.investments),
            stockholdersEquity: instq("stockholdersEquity", CONCEPTS.stockholdersEquity),
            goodwill: instq("goodwill", CONCEPTS.goodwill),
            intangibleAssets: instq("intangibleAssets", CONCEPTS.intangibleAssets),
            sharesOutstanding: freshShareScale(pickInstant(facts, CONCEPTS.sharesOutstanding, "shares", fyEnds)?.val ?? null),
          },
          series: quarterSeries(facts, revTags, 8, largestRev, trail.quarters),
        }
      : null;

    // Diagnostic: DEBT_DEBUG also prints what the reader in src/lib/debt.mjs made of the tags
    // dumped above: each year's figure and which reading it is, the filer's LongTermDebt
    // convention, and the trailing and latest-quarter figures.
    if (process.env.DEBT_DEBUG && process.env.DEBT_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      const mm = (x) => (x == null ? "none" : `${(x / 1e6).toFixed(0)}M`);
      console.log(`=== DEBT_READ ${ticker}: LongTermDebt holds its current part by convention: ${debtRead.holdsCurrent} ===`);
      for (const fy of Object.keys(debtRead.byYear).sort()) {
        const r = debtRead.byYear[fy];
        console.log(`  FY${fy} debt=${mm(r.debt)} [${r.basis}] gross=${mm(r.gross)} table=${mm(r.ladder)}(${r.ladderSteps ?? 0}) holds=${r.holdsCurrent} shortBeside=${r.shortBeside} wall=${mm(debtYears[fy]?.liabilities)}`);
      }
      console.log(`  trailing ${ttm?.asOf ?? "none"} debt=${mm(ttm?.lines?.totalDebt)}  quarter ${quarterly?.asOf ?? "none"} debt=${mm(quarterly?.balance?.totalDebt)}`);
      console.log("=== end DEBT_READ ===\n");
    }

    const rec = {
      ticker: ticker.toUpperCase(),
      name: displayName,
      cik,
      sic,
      sicDescription,
      // The utilities desk's membership gate, decided at extraction from the filer's own tags
      // (>=5 distinct rate-regulated concepts on a utility candidate). Present only when true;
      // every utilities surface — lens, scorecard, columns — routes on this, never on SIC alone,
      // so a merchant generator on a utility SIC never wears a regulated costume.
      ...(rateRegulated ? { rateRegulated: true } : {}),
      ...(ute?.flags?.utilityPlantBasis ? { utilityPlantBasis: ute.flags.utilityPlantBasis } : {}),
      ...(primaryTicker ? { primaryTicker } : {}),
      // Gate B's basis marker: when the anchor year's stored equity is the including-NCI figure
      // (the parent tag was the corroborated-away mistag), downstream surfaces must not add a
      // noncontrolling-interests row on top of it — that would double-count.
      ...(anchor?.fy != null && eqGate.basis[anchor.fy] === "inclNci" ? { equityBasis: "inclNci" } : {}),
      // A partnership's book is partners' capital; the record's equity row must say so.
      ...(anchor?.fy != null && eqGate.partnersYears?.has(String(anchor.fy)) ? { equityLabel: "Partners' capital" } : {}),
      // Per-year depreciation provenance (oe-bridge survey Build 2): which concept won each
      // year of the D&A series. Uniform records compress to {all: tag}; mixed records carry
      // the per-year map — the raw material for the seam gate and the two-row bridge, and the
      // reader's proof of which basis a year is on. Value-neutral: nothing reads it yet.
      ...((() => {
        const tags = {}, uniq = new Set();
        for (const fy in depBy) if (depBy[fy].tag) { tags[fy] = depBy[fy].tag; uniq.add(depBy[fy].tag); }
        if (!uniq.size) return {};
        return { depTags: uniq.size === 1 ? { all: [...uniq][0] } : tags };
      })()),
      // The seam gate's record (Build 3): which years were withheld as unreconcilable
      // cross-family values, and — on reconciled records — the two as-filed parts per year
      // (depParts[fy] = [Depreciation, AmortizationOfIntangibleAssets]), the raw material the
      // two-row bridge splits on, only ever in years the filer's own identity ties.
      ...(depWithheld.length ? { depWithheld } : {}),
      ...(Object.keys(depParts).length ? { depParts } : {}),
      ...(acqFlows ? { acqFlows } : {}),
      // When this record was last EXTRACTED, which is not the same as the file's asOf: a partial
      // run rewrites the whole file while touching only its cohort, and without a per-record stamp
      // a decade-old extraction is indistinguishable from this morning's. The stamp is what turns
      // "probably fresh" into a fact, and it is what the stalest-first sweep sorts on.
      fetchedAt: new Date().toISOString().slice(0, 10),
      fy: anchor?.fy ?? null,
      periodEnd: anchor?.end ?? null,
      form: anchor?.form ?? "10-K",
      sourceUrl,
      // The dated instantaneous share count the valuation multiplies a price by; the record
      // tables keep the weighted-average diluted series. See sharesForValueOf above. The chain
      // returns null in two cases — no share fact at all (the dual-class dimension-stripped hole:
      // STZ, BAM, PLNT...) and a share fact that is real but decade-stale (Formula One, KKR,
      // Haverty's, whose recency guard now rejects the frozen weighted-average). In BOTH the
      // cover-text fallback reads the filing covers, corroborated across the 10-K and 10-Q, for
      // the real current count, or stays honestly null. Bounded: only ~30 filers reach this branch
      // (a fresh tagged count short-circuits it), so the extra cover fetches are trivial.
      // A ticker in DUAL_CLASS_EQUIV bypasses BOTH paths: its classes differ in per-share economics,
      // so neither the tagged average nor the summed cover is its count — see the table above.
      sharesForValue: DUAL_CLASS_EQUIV[ticker]
        ? await dualClassCoverShares(cik, DUAL_CLASS_EQUIV[ticker])
        : (sharesForValueOf(facts, shareRef, anchor?.end ?? null, freshShareScale, coverShareScale) ?? await coverShareCount(cik)),
      // Which weighted-average concept the share series ACTUALLY runs on: a filer whose diluted
      // tagging lapsed years back while the basic series continues (Exxon's diluted stops in 2013;
      // basic runs to the present) fills its recent record from the BASIC average, and the
      // per-share labels downstream must not call that "diluted" (2026-07-18; numerically nil for
      // XOM but a wrong word is still wrong). The test is recency, not existence — a diluted
      // relic a decade behind the living basic series doesn't earn the label.
      ...((() => {
        const lastEnd = (tag) => {
          const us = facts?.facts?.["us-gaap"]?.[tag]?.units?.shares;
          let max = null;
          if (us) for (const u of us) if (u.end && (!max || u.end > max)) max = u.end;
          return max;
        };
        const dil = [lastEnd("WeightedAverageNumberOfDilutedSharesOutstanding"), lastEnd("WeightedAverageNumberOfShareOutstandingBasicAndDiluted"), lastEnd("WeightedAverageLimitedPartnershipUnitsOutstandingDiluted")].filter(Boolean).sort().pop() || null;
        const bas = lastEnd("WeightedAverageNumberOfSharesOutstandingBasic");
        return bas && (dil == null || days(dil, bas) > 730 && bas > dil) ? { sharesBasis: "basic" } : {};
      })()),
      lines: {
        // The stale-current tripwire, applied to the operating line itself. `oi` is the newest year
        // the OperatingIncomeLoss chain carries, and for a filer that stopped tagging it that is an
        // old year: TJX's fiscal 2019 operating income ($4,763M) was served as fiscal 2026's
        // against $7,378M, KLA's $772M against $5,890M, Devon's 2016 loss against a 2025 profit —
        // 127 records in all (2026-12-18). A figure from behind the anchor year is dropped, and the
        // derivation below then reads the year's own costs, or its pretax profit plus interest,
        // exactly as the record's row for the same year does.
        operatingIncome: deriveOpInc(oi && anchor?.fy != null && oi.fy != null && oi.fy < anchor.fy ? null : (oi?.val ?? null), revLatest, pick(CONCEPTS.costsAndExpenses), pick(CONCEPTS.netIncome), pick(CONCEPTS.incomeTaxExpense), pick(CONCEPTS.interestExpense)),
        interestExpense: pick(CONCEPTS.interestExpense),
        revenue: revLatest,
        netIncome: pick(CONCEPTS.netIncome),
        // The record's own series at the anchor year, never the newest value of each tag (see
        // debtOfYear above).
        totalDebt: anchor?.fy != null ? debtOfYear(anchor.fy) : totalDebt,
        debtMaturities: anchor?.fy != null ? debtMaturitiesOfYear(anchor.fy) : null,
        cashFromOps: pick(CONCEPTS.cashFromOps),
        cfInvesting: anchor?.fy != null ? (ha.cashWalk[anchor.fy]?.cfi ?? null) : null,
        cfFinancing: anchor?.fy != null ? (ha.cashWalk[anchor.fy]?.cff ?? null) : null,
        fxEffect: anchor?.fy != null ? (ha.cashWalk[anchor.fy]?.fx ?? null) : null,
        deltaCash: anchor?.fy != null ? (ha.cashWalk[anchor.fy]?.delta ?? null) : null,
        // Reads the arbitrated series (scale arbitration above), with pick()'s own
        // anchor-year staleness guard replicated — the two must never disagree.
        depreciation: (() => {
          const e = latestEntry(depBy);
          if (!e) return null;
          if (anchor?.fy != null && e.fy != null && e.fy < anchor.fy) return null;
          return e.val ?? null;
        })(),
        intangibleAmortization: pick(CONCEPTS.intangibleAmortization),
        // The chain's own current figure stands wherever it exists; only where it is absent or
        // stranded does the record's filled series (the corroborated fill and the keyhole above)
        // supply the anchor year. Written this way round so no filer whose chain already reads a
        // capex can have that figure moved by either mechanism.
        capex: pick(CAPEX_CONCEPT[ticker.toUpperCase()] || CONCEPTS.capex) ?? (anchor?.fy != null ? (ha.capex[anchor.fy] ?? null) : null),
        incomeTaxExpense: pick(CONCEPTS.incomeTaxExpense),
        pretaxIncome: anchor?.fy != null ? (ha.pretaxIncome?.[anchor.fy] ?? null) : null,
        costOfRevenue: (() => {
          const e = latestEntry(corByYear(facts));
          if (!e) return null;
          if (anchor?.fy != null && e.fy != null && e.fy < anchor.fy) return null;
          return e.val ?? null;
        })(),
        // The add-back where the filer tags it; else the year the notes fill above supplied.
        stockBasedComp: pick(CONCEPTS.stockBasedComp) ?? (anchor?.fy != null && sbcNotes.filled.includes(String(anchor.fy)) ? (ha.stockBasedComp[anchor.fy] ?? null) : null),
        // Both legs must come from the same fiscal year before they are added; a current-year
        // selling line summed onto a prior-year administrative one would be a new wrong number.
        // Read from the record's own cleaned series at the anchor year, so the current figure
        // inherits the scale gate and the same-year leg rule rather than re-deriving them.
        sgaExpense: anchor?.fy != null ? (ha.sgaExpense?.[anchor.fy] ?? null) : null,
        researchDevelopment: pick(CONCEPTS.researchDevelopment),
        acquisitionSpend: pick(CONCEPTS.acquisitionSpend),
        goodwillImpairment: pick(CONCEPTS.goodwillImpairment),
        assetImpairment: pick(CONCEPTS.assetImpairment),
        // Read from the record's own filled series at the anchor year (the corroborated fill
        // above), not a fresh pick — measured across the cache the two never disagree except
        // where the fill recovered years the chain lacks, which is the point.
        dividendsPaid: anchor?.fy != null ? (ha.dividendsPaid?.[anchor.fy] ?? null) : null,
        buybacks: pick(CONCEPTS.buybacks),
        repurchasedShares: fixShareScale(pickAnnual(facts, CONCEPTS.repurchasedShares, "shares")?.val ?? null, shareRef),
        // The Gate B series at the anchor year, never a fresh pick — the corroborated figure
        // and the current figure must be one figure (a withheld year stays withheld here too).
        stockholdersEquity: anchor?.fy != null ? (eqGate.series[anchor.fy] ?? null) : null,
        minorityInterest: anchor?.fy != null ? (eqGate.minorityInterest[anchor.fy] ?? null) : null,
        temporaryEquity: anchor?.fy != null ? (eqGate.temporaryEquity[anchor.fy] ?? null) : null,
        equityInclNci: anchor?.fy != null ? (eqGate.inclNci[anchor.fy] ?? null) : null,
        cashAndEquivalents: inst(CONCEPTS.cashAndEquivalents),
        shortTermInvestments: inst(CONCEPTS.shortTermInvestments),
        longTermMarketable: inst(CONCEPTS.longTermMarketable),
        receivables: inst(CONCEPTS.receivables),
        inventory: inst(CONCEPTS.inventory),
        netPPE: inst(CONCEPTS.netPPE),
        operatingLeaseAsset: inst(CONCEPTS.operatingLeaseAsset),
        operatingLeaseLiability: anchor?.fy != null ? (leaseLines.liability[anchor.fy] ?? null) : null,
        operatingLeaseDiscountRate: anchor?.fy != null ? (leaseLines.rate[anchor.fy] ?? null) : null,
        accountsPayable: inst(CONCEPTS.accountsPayable),
        currentAssets: inst(CONCEPTS.currentAssets),
        currentLiabilities: inst(CONCEPTS.currentLiabilities),
        sharesDiluted: sharesNow,
        netInterestIncome: pick(CONCEPTS.netInterestIncome),
        noninterestIncome: pick(CONCEPTS.noninterestIncome),
        noninterestExpense: pick(CONCEPTS.noninterestExpense),
        provisionForCreditLosses: pick(CONCEPTS.provisionForCreditLosses),
        totalAssets: inst(CONCEPTS.totalAssets),
        investmentsTotal: inst(CONCEPTS.investments),
        deposits: inst(CONCEPTS.deposits),
        goodwill: inst(CONCEPTS.goodwill),
        intangibleAssets: inst(CONCEPTS.intangibleAssets),
        gainOnSaleRealEstate: pick(CONCEPTS.gainOnSaleRealEstate),
        interestCapitalized: pick(CONCEPTS.interestCapitalized),
        realEstateGross: inst(CONCEPTS.realEstateGross),
        premiumsEarned: pick(CONCEPTS.premiumsEarned),
        claimsIncurred: pick(CONCEPTS.claimsIncurred),
        underwritingExpense: pick(CONCEPTS.underwritingExpense),
        lossesAndExpenses: pick(CONCEPTS.lossesAndExpenses),
        investmentIncome: pick(CONCEPTS.investmentIncome),
        lossReserves: inst(CONCEPTS.lossReserves),
        ...insLatest(),
      },
      // The desks' per-filer flags (DAC-includes-VOBA impurity, demand-vs-NIB labeling, gate
      // warnings) travel with the record so the display layer can label what extraction decided.
      ...(ins && (ins.flags.dacIncludesVoba || ins.flags.receivableIncludesOther || ins.flags.expenseRatioWhole || ins.flags.warns?.length) ? { insuranceFlags: ins.flags } : {}),
      ...(bank && Object.keys(bank.flags).length ? { bankFlags: bank.flags } : {}),
      // The company's own tagged table of when its debt falls due, where it stands beside the debt line.
      debtSchedule: anchor?.fy != null ? debtSchedule(debtRead.byYear[anchor.fy], anchor.end) : null,
      // The lease-maturity ladder (operating + finance), from the clean ASC 842 XBRL buckets. Each ladder
      // is reconciled (buckets sum to the undiscounted total; total less imputed interest = the discounted
      // liability) and stored only if it ties out — a self-validating wall, the companion to the debt one.
      leases: (() => {
        const op = reconcileLeaseLadder({
          y1: inst(CONCEPTS.opLeaseY1), y2: inst(CONCEPTS.opLeaseY2), y3: inst(CONCEPTS.opLeaseY3),
          y4: inst(CONCEPTS.opLeaseY4), y5: inst(CONCEPTS.opLeaseY5), after: inst(CONCEPTS.opLeaseAfter),
          undiscounted: inst(CONCEPTS.opLeaseUndiscounted), imputed: inst(CONCEPTS.opLeaseImputed),
          liability: inst(CONCEPTS.operatingLeaseLiability),
        });
        const fin = reconcileLeaseLadder({
          y1: inst(CONCEPTS.finLeaseY1), y2: inst(CONCEPTS.finLeaseY2), y3: inst(CONCEPTS.finLeaseY3),
          y4: inst(CONCEPTS.finLeaseY4), y5: inst(CONCEPTS.finLeaseY5), after: inst(CONCEPTS.finLeaseAfter),
          undiscounted: inst(CONCEPTS.finLeaseUndiscounted), imputed: inst(CONCEPTS.finLeaseImputed),
          liability: inst(CONCEPTS.financeLeaseLiability),
        });
        // liabilityByYear: this record's annual lines carry the operating lease liability for every
        // year it could be established, so a year without one was withheld above and the ladder
        // must not stand in for it (lib/fundamentals.mjs operatingLeaseTerms). The data file strips
        // nulls, so the withhold cannot say so itself.
        return op || fin ? { asOf: anchor?.end ?? null, operating: op, finance: fin, liabilityByYear: true } : null;
      })(),
      history,
      ttm,
      quarterly,
    };
    // Where two adjacent years of the record's share count step by 250× or more, the record
    // carries the witness of both: net income ÷ printed EPS, the count the filer divided by. A
    // count that stands on its witness is now left as filed, so a company's real seam (GeneDx:
    // 5,131 shares before its merger with a shell, 108 million after) reaches the record as filed,
    // and the continuity audit, which fails a record on such a step and has no EPS of its own,
    // reads the step against this (src/lib/shareScale.mjs seamWitnesses, seamBorneOut). Nearly
    // every record carries none.
    const shareSeam = seamWitnesses(rec.history, shareWitness);
    if (shareSeam) rec.shareWitness = shareSeam;
    // SHARES_DEBUG, second half: what the record settled on, to read beside the as-filed tags the
    // first half dumps above (a scale correction is only ever visible as the difference).
    if (process.env.SHARES_DEBUG && process.env.SHARES_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
      console.log(`=== SHARES_SETTLED ${ticker}: as filed ${JSON.stringify(sharesAsFiled)} | rows ${JSON.stringify(ha.sharesDiluted)} | current ${rec.lines.sharesDiluted} | ttm ${rec.ttm?.lines?.sharesDiluted ?? null} | for value ${JSON.stringify(rec.sharesForValue)} ===`);
    }
    // The quality floor: a company that can't render a non-broken page is withheld rather than
    // shipped, the condition for pushing coverage toward the whole universe without losing trust.
    // A record more than ~24 months stale is withheld for the same reason: a current annual filer's
    // latest period-end is always within ~15 months, so beyond two years the company is behind on its
    // filings and the record would present old — often internally inconsistent — figures as the
    // present. The number is sacred; a stale one mislabels today, so it is better shown as nothing.
    const tooStale = rec.periodEnd ? (Date.now() - new Date(rec.periodEnd).getTime()) > 24 * 30.44 * 86400000 : false;
    if (passesQualityFloor(rec) && !tooStale) {
      // A cost of revenue under a hundredth of the year's revenue is not a total. CenterPoint, a
      // utility that buys fuel, tags $4M against $9,337M and would print a 100% gross margin;
      // Murphy Oil tags nothing at all against $2,690M. Where no larger element exists to promote,
      // the honest reading is silence: the gross-margin row shows a dash rather than a figure that
      // says this business has no cost of sales. Applied to the record's own years, so a genuinely
      // costless year is judged against that year's revenue and not against the latest.
      if (rec.lines) rec.lines.costOfRevenue = thinCor(rec.lines.costOfRevenue, rec.lines.revenue);
      for (const h of rec.history || []) if (h.lines) h.lines.costOfRevenue = thinCor(h.lines.costOfRevenue, h.lines.revenue);
      // rec.ttm keeps its figures at rec.ttm.LINES, not on rec.ttm itself. This line read undefined,
      // computed nothing, and assigned the result to a property no consumer has ever looked at, so
      // the trailing-twelve-months block was the one place the floor never reached — and it is the
      // block the compare card and the Almanac census read. Oracle shipped a 96.9% gross margin on a
      // cost element it stopped filing in 2011. (The same floor now also sits inside
      // lib/fundamentals.grossMargin, so a fragment cannot reach a margin by any route.)
      if (rec.ttm?.lines) rec.ttm.lines.costOfRevenue = thinCor(rec.ttm.lines.costOfRevenue, rec.ttm.lines.revenue);
      // After the fragment floor, so a year whose cost line was just nulled as a fragment falls
      // to the gate's GP-lights rung instead of printing a near-100% margin.
      applyGrossProfitGate(rec, facts, anchor?.fy ?? null, ticker);
      // GATE A last: the vintage-set selection for balance instants (assets restated to the
      // articulating accession; liabilities/mezzanine/NCI stored only as a self-tying set).
      applyVintageBalanceGate(rec, facts, anchor?.fy ?? null, ticker, fyEnds);
      // A deep record is read and gated as one series, then split: `history` keeps the ten-year
      // window every median, sum and audit is defined on, and the older rows ride beside it in
      // `historyEarly`, which only the record table reads (src/lib/deepHistory.mjs).
      splitDeepHistory(rec);
      if (process.env.HISTORY_DEBUG && process.env.HISTORY_DEBUG.toUpperCase().split(",").map((s) => s.trim()).includes(ticker.toUpperCase())) {
        console.log(`  [history] ${ticker} early:`, JSON.stringify(rec.historyEarly || []));
        console.log(`  [history] ${ticker} window:`, JSON.stringify(rec.history || []));
      }
      companies.push(rec);
      console.log(`  ✓ ${ticker} (CIK ${cik}, FY${anchor?.fy ?? "?"})`);
    } else {
      withheld.add(ticker.toUpperCase());
      console.log(`  ⊘ ${ticker}: withheld (${tooStale ? `stale — latest filing FY${anchor?.fy ?? "?"}` : "below the data-quality floor — no usable top line or no earnings"})`);
    }
  }

  if (!companies.length) {
    console.error("\n❌ No companies resolved, aborting so the sample file is preserved.\n");
    process.exit(1);
  }

  // Preserve a company's prior data when it failed to fetch this run. A momentary SEC
  // error (a 429 under load, a timeout) must not drop a company that was fine last week,
  // and as the universe grows those blips become routine. We key on the current universe,
  // so a ticker genuinely removed from the list is dropped, while a transient failure is
  // carried over from the last good file.
  const prior = priorByTicker;
  const fresh = Object.fromEntries(companies.map((c) => [String(c.ticker).toUpperCase(), c]));
  // Field-level carry-over: a company can clear the quality floor (revenue + an earnings figure) yet
  // still have a SECONDARY field come back null on a transient XBRL tag miss — capex, depreciation,
  // debt, a share count — and the whole-record replace below would overwrite last week's good value
  // with a hole. So when this run re-fetched the SAME fiscal year, keep the prior run's value for any
  // field that came back null. Guarded on the fiscal year matching, so one year's figure is never
  // carried into another; a genuinely new annual (fresh.fy ≠ prior.fy) is taken exactly as fetched.
  let fieldsCarried = 0;
  const carryFields = (f, p) => {
    if (!p?.lines || !f?.lines || f.fy == null || f.fy !== p.fy) return f;
    // A prior value is carriable only when the fresh record's own anchor-year history carries the
    // line — proof the figure genuinely exists this year and the current-lines null was a blip.
    // Without this, the carry resurrects values the stale-current tripwire deliberately nulled
    // (Centene's dead premium line came back for three refetches running, 2026-07-21), and the
    // resurrection chains back to the pre-tripwire file forever.
    const anchorRow = (f.history || []).find((h) => h.fy === f.fy)?.lines;
    for (const k of Object.keys(p.lines)) {
      if (DESK_LINES.has(k)) continue; // deliberate desk withholds stay withheld
      if (f.lines[k] == null && p.lines[k] != null && anchorRow?.[k] != null) { f.lines[k] = p.lines[k]; fieldsCarried++; }
    }
    return f;
  };
  const merged = [];
  let carried = 0;
  for (const u of universe.tickers) {
    const T = u.ticker.toUpperCase();
    if (fresh[T]) merged.push(carryFields(fresh[T], prior[T]));
    else if (withheld.has(T)) continue; // fetched but failed the quality floor → no page, no stale carry-over
    else if (prior[T]) { merged.push(prior[T]); carried++; }
  }
  if (fieldsCarried) console.log(`   ${fieldsCarried} null field(s) carried over from the last good file (same fiscal year, transient tag misses)`);

  const out = {
    asOf: new Date().toISOString().slice(0, 10),
    source: "SEC EDGAR XBRL (companyfacts)",
    sample: false,
    note: "Latest annual (10-K) figures pulled from EDGAR. Values are raw USD.",
    companies: merged,
  };
  // Atomic write: serialize to a temp file then rename over the target, so an OOM or SIGKILL mid-write
  // can't leave a truncated JSON the next run would fail to parse. Rename is atomic on one volume. The
  // file is written compact (null-stripped, minified) to stay well under GitHub's push size limit as the
  // universe grows — lossless to every reader (see lib/dataFile.mjs).
  const dest = path.join(dataDir, "fundamentals.json");
  const tmp = dest + ".tmp";
  fs.writeFileSync(tmp, compactJson(out));
  fs.renameSync(tmp, dest);
  console.log(`\n✅ Wrote ${merged.length} companies (${companies.length} passed, ${withheld.size} withheld below the quality floor, ${carried} carried over from the last good file)`);

  // What this run did NOT refresh. A partial run rewrites the whole file, so silence here would
  // read as coverage; the pipeline should say plainly how much of what it just published is old
  // and how old the oldest of it is. Anything past a quarter is called out by name-count, because
  // a company that has not been re-extracted in three months has had a 10-K land in the meantime.
  const today = new Date().toISOString().slice(0, 10);
  const ages = merged.map((c) => c.fetchedAt || null);
  const unstamped = ages.filter((d) => !d).length;
  const stale = ages.filter((d) => d && days(d, today) > 92).length;
  const oldest = ages.filter(Boolean).sort()[0] || null;
  if (unstamped || stale) {
    console.log(`   Freshness: ${merged.length - unstamped - stale} extracted within the quarter, ${stale} older than 92 days, ${unstamped} never stamped${oldest ? ` (oldest stamp ${oldest})` : ""}.`);
    console.log(`   Sweep them with FUND_STALEST=<n>, or a shelf at a time with FUND_INDUSTRY / FUND_SECTOR.`);
  }
  if (withheld.size) console.log(`   withheld: ${[...withheld].sort().join(", ")}`);
}

// Exported for the offline extraction test and the wire's performance line; only hit EDGAR when run directly.
export { instantMap, quarterFlowMap, quarterSeries, latestObservation, annualByYear, deriveOpInc, revenueTagsFor, CONCEPTS, fyOfEnd, sgaSeries, thinCor, corByYear, applyIncomeStatementIdentity, IDENTITY_FROZEN };

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  // Last-resort armor for the socket-teardown assert: it surfaces on the TLS socket, not the fetch
  // promise, so no try/catch above can see it. With fetch pinned to undici ≥8.6.0 it should never
  // fire; if dependency drift reintroduces it, swallowing exactly that assertion costs one 60s
  // request timeout instead of the whole run (this leg is where both August wire crashes died).
  process.on("uncaughtException", (e) => {
    if (e && e.code === "ERR_ASSERTION" && /undici|this\.paused/.test(`${e.stack || e.message || ""}`)) {
      console.warn("  · recovered from an undici socket teardown (the paused-parser assert)");
      return;
    }
    throw e;
  });
  // A swallowed teardown can orphan its in-flight request; if that promise never settles, the
  // event loop can drain mid-run (AbortSignal.timeout's timer is unref'd) and node would exit 0
  // with the refresh unwritten — a green run carrying stale data. Convict any code-0 exit that
  // main() never reached.
  let finished = false;
  process.on("exit", (code) => {
    if (!finished && code === 0) {
      console.error("❌ the event loop drained before the refresh finished (orphaned socket after a swallowed teardown)");
      process.exitCode = 1;
    }
  });
  main().then(() => { finished = true; }).catch((err) => {
    finished = true;
    console.error(`\n❌ ${err.message}\n`);
    process.exit(1);
  });
}
