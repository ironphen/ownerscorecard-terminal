// Financials (banks): the lens Buffett actually brings to a bank. A bank is not read
// on revenue, operating margin, ROIC or owner earnings, which do not mean for a
// lender what they mean for an industrial. It is read on the return it earns on
// equity and tangible book, how efficiently it runs, how disciplined the lending is,
// and how cheap and sticky the funding is. Pure arithmetic on the filing data.

import { fmtMoney, latestReported } from "./fundamentals.mjs";

const pc = (v, dp = 0) => (v == null ? "—" : `${(v * 100).toFixed(dp)}%`);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// --- raw metrics, each null when not honestly computable ---
export function returnOnEquity(L) {
  // Require positive equity: a loss over negative book yields a positive ratio that reads
  // as a strength when it is the opposite, so withhold rather than flatter (mirrors the
  // tangible-equity and fee-side guards).
  return L && L.netIncome != null && L.stockholdersEquity > 0 ? L.netIncome / L.stockholdersEquity : null;
}
export function tangibleEquity(L) {
  if (!L || L.stockholdersEquity == null) return null;
  return L.stockholdersEquity - (L.goodwill || 0) - (L.intangibleAssets || 0);
}
export function returnOnTangibleEquity(L) {
  const tce = tangibleEquity(L);
  return L && L.netIncome != null && tce && tce > 0 ? L.netIncome / tce : null;
}

// A COMPANY WITH NO TANGIBLE EQUITY HAS NO RETURN ON IT, whatever it earned before the goodwill
// arrived. The per-year function above already refuses a negative denominator, which is right and was
// not enough: a record median simply skipped those years and reported the ones that survived. Cigna's
// tangible equity went to minus $42B in 2018 with the Express Scripts purchase and has never
// recovered, so its row printed "Return on tangible equity 27.6%" — the median of 2016 and 2017 —
// beside a Tangible equity cell reading minus $31.8B. BlackRock printed 99% on three of four years
// against minus $7.4B, and Arthur J. Gallagher 44% off a single year of ten against minus $10.0B.
//
// The gate is the LATEST year's balance sheet, which is the same-period anchor this codebase reaches
// for every time a shape test has misfired: a stable fact about the business as it stands, rather
// than an inference from the shape of a series. It withholds 41 of 676 cells across the four families
// that carry the column, and every one of them is a company whose tangible book is gone today.
export function roteOverRecord(company, recordMedianFn) {
  const tce = tangibleEquity(company?.lines || {});
  if (tce == null || tce <= 0) return null;
  return recordMedianFn(company, (L) => returnOnTangibleEquity(L));
}
export function returnOnAssets(L) {
  return L && L.netIncome != null && L.totalAssets ? L.netIncome / L.totalAssets : null;
}
export function netInterestMargin(L) {
  return L && L.netInterestIncome != null && L.totalAssets ? L.netInterestIncome / L.totalAssets : null;
}
export function efficiencyRatio(L) {
  if (!L || L.noninterestExpense == null || L.noninterestExpense <= 0) return null;
  // Both revenue components must be present and positive. A partially-tagged income
  // statement — a bank whose net interest income or fee income sits in a company extension
  // the facts API strips — cannot yield a comparable ratio, and a missing component
  // silently changes what the ratio means across the pools.
  if (L.netInterestIncome == null || L.netInterestIncome <= 0 || L.noninterestIncome == null || L.noninterestIncome <= 0) return null;
  const rev = L.netInterestIncome + L.noninterestIncome;
  const r = rev > 0 ? L.noninterestExpense / rev : null;
  // Outside a believable band (~20%–110%) the inputs are mis-tagged, not the bank
  // extraordinary, so show nothing rather than a "Lean" or "Bloated" verdict on garbage.
  return r != null && r >= 0.2 && r <= 1.1 ? r : null;
}
export function depositFunding(L) {
  if (!(L && L.deposits != null && L.totalAssets)) return null;
  const r = L.deposits / L.totalAssets;
  // Below ~10% of assets the standard deposit tag has almost always captured an interbank
  // sub-line, not the customer deposit base — foreign banks tag the real total in a company
  // extension the SEC facts API doesn't expose. Publishing that would paint a deposit-rich bank
  // (a TD, a Royal Bank) as wholesale-funded, so we show nothing rather than a wrong funding mix.
  return r >= 0.1 ? r : null;
}
export function equityToAssets(L) {
  return L && L.stockholdersEquity != null && L.totalAssets ? L.stockholdersEquity / L.totalAssets : null;
}
export function provisionRate(L) {
  return L && L.provisionForCreditLosses != null && L.netInterestIncome ? L.provisionForCreditLosses / L.netInterestIncome : null;
}

// The financials archetype is best judged on these. Returns the same shape the
// industrial scorecard uses, so the page renders it through the same component.
// opts.marksSuppressed: a preferred series, baby bond or warrant shares the registrant's record,
// and the HTM marks check on such a page reads as a solvency verdict on a CLAIM, not a business —
// FGBIP was one of the eleven scariest cells in the survey's census, on a preferred-series page
// the no-bench ruling already covers. The caller (Scorecard.astro) detects secondary listings the
// same way the bench does and suppresses the check; the common-stock page carries it.
// opts.weld: the company's uninsured-deposits language read (language.json, Build 6 of the
// qualitative survey), injected pickNote-style so this lib stays plain-node runnable. opts.poolFact:
// the build-time measured sentence about how many banks in the whole pool carry the dangerous
// pairing (computed in Scorecard.astro, never hardcoded — it drifts with the data).
export function buildFinancialScorecard(company, subtype = "bank", { marksSuppressed = false, weld = null, poolFact = null } = {}) {
  const $ = (v) => fmtMoney(v, company?.currency || "USD");
  const L = company?.lines || {};
  const none = (title, note, concept = null) => ({ title, concept, value: "—", formula: "", tone: "none", label: "Not enough data", note });
  // A mortgage REIT is read on the same lender lens (return on equity, tangible book) but it funds a
  // pool of mortgages with borrowing, not deposits, so the deposit-funding check is replaced with the
  // leverage that actually defines it.
  const isMReit = subtype === "mortgage-reit";

  // Is it a good business: return on equity, on tangible equity, and efficiency.
  const roe = returnOnEquity(L);
  const roeCheck = roe == null ? none("Return on equity", "Net income or equity wasn't found in the filing data.", "return-on-equity") : (() => {
    const tone = roe < 0 ? "bad" : roe < 0.1 ? "warn" : roe < 0.13 ? "ok" : "good";
    const label = roe < 0 ? "Loss on equity" : roe < 0.1 ? "Below the cost of equity" : roe < 0.13 ? "Adequate" : roe < 0.17 ? "Strong" : "Very high (≥17%)";
    return {
      title: "Return on equity",
      concept: "return-on-equity",
      value: pc(roe), formula: `Net income ${$(L.netIncome)} ÷ equity ${$(L.stockholdersEquity)}`,
      tone, label,
      note: "",
    };
  })();
  const rotce = returnOnTangibleEquity(L);
  const rotceCheck = rotce == null ? none("Return on tangible equity", "Equity, goodwill or intangibles missing.", "rotce") : {
    title: "Return on tangible equity",
    concept: "rotce",
    value: pc(rotce), formula: `Net income ÷ (equity − goodwill ${$(L.goodwill || 0)} − intangibles ${$(L.intangibleAssets || 0)})`,
    tone: rotce < 0 ? "bad" : rotce < 0.12 ? "warn" : rotce < 0.15 ? "ok" : "good",
    // Label bands track the tone bands exactly — the [0.12, 0.15) ok-band read "Strong" while its
    // amber tone said otherwise (2026-07-17 correctness sweep #2).
    label: rotce < 0 ? "Loss" : rotce < 0.12 ? "Modest" : rotce < 0.15 ? "Solid" : rotce < 0.18 ? "Strong" : "Very high (≥18%)",
    note: "",
  };
  const eff = efficiencyRatio(L);
  // A 20-F/IFRS filer structures its income statement without the clean US noninterest-income /
  // -expense split, so the same formula picks up partial sub-lines and lands systematically lower.
  // For those we keep the figure but drop the lean/bloated grade, the way depositFunding suppresses
  // a sub-10% deposit ratio, rather than apply US thresholds to a number whose definition differs.
  const effAdr = company?.market === "ADR";
  const effCheck = eff == null ? none("Efficiency ratio", "Noninterest expense or revenue missing.", "efficiency-ratio") : {
    title: "Efficiency ratio",
    concept: "efficiency-ratio",
    value: pc(eff), formula: `Noninterest expense ${$(L.noninterestExpense)} ÷ (net interest income + fees)`,
    tone: effAdr ? "info" : eff > 0.75 ? "bad" : eff > 0.65 ? "warn" : eff > 0.58 ? "ok" : "good",
    label: effAdr ? "Cost-income, not comparable to the US grades" : eff > 0.75 ? "High cost ratio (>75%)" : eff > 0.65 ? "Average" : eff > 0.58 ? "Efficient (<65%)" : "Low cost ratio (<58%)",
    note: effAdr
      ? "A 20-F/IFRS filer structures its income statement differently from a US bank, so this figure is not comparable to the US thresholds and is shown without a grade."
      : "",
  };

  // Is it sound: capital, funding, credit cost.
  const cap = equityToAssets(L);
  const capCheck = cap == null ? none("Capital cushion", "Equity or total assets missing.") : {
    title: "Capital (equity / assets)",
    value: pc(cap, 1), formula: `Equity ${$(L.stockholdersEquity)} ÷ assets ${$(L.totalAssets)}`,
    tone: cap < 0.06 ? "bad" : cap < 0.08 ? "warn" : cap < 0.1 ? "ok" : "good",
    label: cap < 0.06 ? "Thin" : cap < 0.08 ? "Modest" : cap < 0.1 ? "Adequate" : "Well capitalized",
    note: "Equity over total assets, unweighted. The regulatory CET1 ratio is risk-weighted and reported in the filing.",
  };
  // A mortgage REIT funds its pool mostly with short-term repo, which the filings carry in liabilities
  // rather than as tagged debt, so debt/equity reads near zero and badly understates the leverage. The
  // honest read is the whole financed balance sheet against the owners' equity: assets / equity.
  const aoe = L.totalAssets > 0 && L.stockholdersEquity > 0 ? L.totalAssets / L.stockholdersEquity : null;
  const fund = depositFunding(L);
  const fundCheck = isMReit
    ? (aoe == null ? none("Leverage", "Assets or equity missing.", "net-debt") : {
        title: "Leverage (assets / equity)",
        concept: "net-debt",
        value: `${aoe.toFixed(1)}×`, formula: `Assets ${$(L.totalAssets)} ÷ equity ${$(L.stockholdersEquity)}`,
        tone: "info",
        label: "Borrowed against book",
        note: "Total assets over equity. Repo borrowing sits in liabilities rather than as tagged debt, so debt to equity would understate the leverage.",
      })
    : fund == null ? none("Funding", "Deposits or total assets missing.", "net-interest-margin") : {
        title: "Deposit funding",
        concept: "net-interest-margin",
        value: pc(fund), formula: `Deposits ${$(L.deposits)} ÷ assets ${$(L.totalAssets)}`,
        tone: fund < 0.5 ? "warn" : fund < 0.65 ? "ok" : "good",
        label: fund < 0.5 ? "Leans on wholesale funding" : fund < 0.65 ? "Mostly deposit-funded" : "Deposit-funded",
        note: "",
      };
  const prov = provisionRate(L);
  const provCheck = prov == null ? none("Credit cost", "Provision or net interest income missing.") : {
    title: "Credit cost (provision / NII)",
    value: pc(prov), formula: `Provision for credit losses ${$(L.provisionForCreditLosses)} ÷ net interest income ${$(L.netInterestIncome)}`,
    tone: "info",
    label: prov < 0 ? "Net reserve release" : prov < 0.1 ? "Low" : prov < 0.2 ? "Moderate" : "Elevated",
    note: "",
  };

  // The deposit franchise (banks desk Wave A, ratified 2026-07-21): noninterest-bearing deposits
  // as a share of the total — the moat made visible, money the bank pays nothing for and that
  // tends to stay. Beside it, the price actually paid for the interest-bearing rest, on the
  // labeled average-of-two-year-ends convention. A de-novo whose only tag is demand accounts is
  // labeled as such (bankFlags.nibIsDemand), never dressed as the NIB line.
  const nib = L.noninterestBearingDeposits ?? (company?.bankFlags?.nibIsDemand ? L.demandDeposits : null);
  const nibIsDemand = L.noninterestBearingDeposits == null && company?.bankFlags?.nibIsDemand;
  const nibShare = nib != null && L.deposits ? nib / L.deposits : null;
  const H = company?.history || [];
  const prevY = H.length >= 2 ? H[H.length - 2].lines : null;
  const avgOf = (k) => (L[k] != null && prevY?.[k] != null ? (L[k] + prevY[k]) / 2 : L[k] ?? null);
  const ibAvg = avgOf("interestBearingDeposits");
  const depCost = L.interestExpenseDeposits != null && ibAvg ? Math.abs(L.interestExpenseDeposits) / ibAvg : null;
  const franchiseCheck = nibShare == null
    ? none("Deposit franchise", "The deposit mix is not cleanly tagged in the filings' structured data.", "net-interest-margin")
    : {
      title: nibIsDemand ? "Deposit franchise (demand)" : "Deposit franchise",
      concept: "net-interest-margin",
      value: pc(nibShare),
      formula: `${nibIsDemand ? "Demand" : "Noninterest-bearing"} deposits ${$(nib)} ÷ deposits ${$(L.deposits)}${depCost != null ? ` · pays ${pc(depCost, 2)} on the interest-bearing rest (avg of year-ends)` : ""}`,
      tone: nibShare >= 0.28 ? "good" : nibShare >= 0.18 ? "ok" : "warn",
      label: nibShare >= 0.28 ? "A true franchise" : nibShare >= 0.18 ? "Solid core deposits" : "Rate-sensitive funding",
      note: "",
    };

  // Credit discipline through the cycle: net charge-offs against the loan book, the realized
  // truth behind the provisions. Withheld with the reason where the filer's recoveries live
  // only on dimensioned axes (Truist) — a gross figure dressed as net is a wrong number.
  const loansAvg = avgOf("loansHeldForInvestment");
  const ncoRate = L.netChargeOffs != null && loansAvg ? Math.abs(L.netChargeOffs) / loansAvg : null;
  const ncoSeries = H.map((h) => {
    const l = h?.lines || {};
    return l.netChargeOffs != null && l.loansHeldForInvestment ? Math.abs(l.netChargeOffs) / l.loansHeldForInvestment : null;
  }).filter((v) => v != null && Number.isFinite(v));
  const worstNco = ncoSeries.length >= 3 ? Math.max(...ncoSeries) : null;
  // The record fallback for the latest-year-missing case (fires only when ncoRate is null AND the
  // dollars are absent too — the Bank7 shape, 48 of 241 banks when measured).
  const priorNco = ncoRate == null && L.netChargeOffs == null
    ? latestReported(company, (l) =>
        l.netChargeOffs != null && l.loansHeldForInvestment > 0
          ? { nco: Math.abs(l.netChargeOffs), loans: l.loansHeldForInvestment, rate: Math.abs(l.netChargeOffs) / l.loansHeldForInvestment }
          : null)
    : null;
  const allowShare = L.allowanceForCreditLosses != null && L.loansHeldForInvestment ? L.allowanceForCreditLosses / L.loansHeldForInvestment : null;
  const creditCheck = ncoRate == null && L.netChargeOffs != null
    // The dollars are verified but the loan denominator is withheld (Wells Fargo's loan book
    // went dimension-dark after 2022): show the charge-offs as dollars, never a rate on a
    // guessed base.
    ? {
      title: "Net charge-offs",
      concept: "combined-ratio",
      value: $(Math.abs(L.netChargeOffs)),
      formula: `Charge-offs net of recoveries ${$(Math.abs(L.netChargeOffs))} · the loan-base rate is withheld (the loan book is not cleanly tagged in structured data)`,
      tone: "info",
      label: "Dollars only — loan base withheld",
      note: "",
    }
    : ncoRate == null && priorNco
    // THE BANK7 SHAPE, retired (2026-07-28). The latest year's charge-offs are not yet tagged but
    // the record holds them — Bank7 read "Not enough data" while carrying $16.5M (2023) and $1.8M
    // (2024). Charge-offs are a FLOW read, so the most recent reported year, named, is the honest
    // figure; "not derivable" was a false claim about a record that derived it fine last year.
    ? {
      title: "Net charge-offs",
      concept: "combined-ratio",
      value: `${pc(priorNco.value.rate, 2)} · FY${priorNco.fy}`,
      formula: `FY${priorNco.fy}, the most recent year reported: charge-offs ${$(priorNco.value.nco)} ÷ loans ${$(priorNco.value.loans)}${worstNco != null ? ` · worst year on record ${pc(worstNco, 2)}` : ""}`,
      tone: "info",
      label: `Last reported FY${priorNco.fy}`,
      note: "The latest fiscal year's charge-offs are not yet tagged in the structured data, so the most recent tagged year is shown.",
    }
    : ncoRate == null
    ? none("Net charge-offs", "Not derivable from the filings' structured data. Some filers carry recoveries only on segment axes, so a net figure cannot be formed.", "combined-ratio")
    : {
      title: "Net charge-offs",
      concept: "combined-ratio",
      value: pc(ncoRate, 2),
      formula: `Charge-offs net of recoveries ${$(Math.abs(L.netChargeOffs))} ÷ loans ${$(loansAvg)} (avg of year-ends)${worstNco != null ? ` · worst year on record ${pc(worstNco, 2)}` : ""}${allowShare != null ? ` · allowance held at ${pc(allowShare, 2)} of loans` : ""}`,
      tone: ncoRate < 0.003 ? "good" : ncoRate < 0.008 ? "ok" : ncoRate < 0.015 ? "warn" : "bad",
      label: ncoRate < 0.003 ? "Disciplined book" : ncoRate < 0.008 ? "Normal credit cost" : ncoRate < 0.015 ? "Elevated losses" : "Heavy losses",
      note: "",
    };

  // The 2023 lesson, directly tagged: the gap between what held-to-maturity securities cost and
  // what they are worth, against the bank's tangible equity. Silicon Valley Bank died of this
  // number; it is now on every bank page that files it.
  const te = tangibleEquity(L);
  // A ZERO COST BASIS MEANS THERE IS NO HELD-TO-MATURITY BOOK, so there are no marks on it to
  // report. Bank7 tagged an amortized cost of exactly $0 against a fair value of $57.3M — which
  // cannot both be true of the same portfolio; the $57.3M is some other securities disclosure
  // reaching this field. The check then computed $0 − $57.3M, read the negative gap as a surplus,
  // and printed "No loss · Marks are small" in the "Is it sound?" section of a bank's page. That is
  // the worst shape a defect can take here: not a missing number, but a fabricated reassurance about
  // the exact disclosure that killed Silicon Valley Bank.
  //
  // Requiring a positive cost basis is the whole fix. 47 banks carry an HTM fair value with a zero or
  // absent cost; the absent ones were already withheld by the null test, and this closes the zero.
  // A bank that genuinely holds nothing to maturity has nothing to say here, which is what silence is
  // for.
  const htmGap = L.htmAmortizedCost > 0 && L.htmFairValue != null ? L.htmAmortizedCost - L.htmFairValue : null;
  // THE DENOMINATOR LADDER (solvency-sight Build 3, 2026-08-05): the percentage's denominator is
  // stated per bank, never assumed. The survey measured both error directions living in one
  // column: WFC printed against "tangible equity" with its intangibles line untagged (equity less
  // goodwill only), while banks with a preferred stack printed a common-shareholder ratio with
  // preferred never deducted. Missing is not zero — a bank with no intangibleAssets tag may
  // genuinely have none or may not have tagged it, and the data cannot distinguish — so the
  // ladder names exactly what was subtracted and nothing is backfilled:
  //   goodwill + intangibles tagged, preferred tagged  → "tangible common equity"
  //   goodwill + intangibles tagged, no preferred line → "tangible equity (preferred not deducted)"
  //   goodwill only                                    → "equity less goodwill"
  //   neither tagged                                   → "stated equity"
  const pref = L.preferredEquity;
  let denom = null, basisLabel = null;
  if (L.stockholdersEquity != null) {
    if (L.goodwill != null && L.intangibleAssets != null) {
      const tang = L.stockholdersEquity - L.goodwill - L.intangibleAssets;
      if (pref != null) { denom = tang - pref; basisLabel = "tangible common equity"; }
      else { denom = tang; basisLabel = "tangible equity (preferred not deducted)"; }
    } else if (L.goodwill != null) {
      denom = L.stockholdersEquity - L.goodwill;
      basisLabel = "equity less goodwill (intangibles not separately tagged)";
    } else {
      denom = L.stockholdersEquity;
      basisLabel = "stated equity";
    }
  }
  const htmShare = htmGap != null && denom > 0 ? htmGap / denom : null;
  // The record leg: the widest year on record and what has accreted back since — the measured
  // answer to "does it heal?" (it does, slowly; ~26% of BAC's FY2022 gap in three years). Only
  // where history carries the pair for 2+ years and the widest year is not the current one.
  let recordLeg = "";
  {
    const hist = (company?.history || [])
      .filter((h) => h?.lines?.htmAmortizedCost > 0 && h?.lines?.htmFairValue != null)
      .map((h) => ({ fy: h.fy, gap: h.lines.htmAmortizedCost - h.lines.htmFairValue }));
    if (hist.length >= 2 && htmGap != null) {
      const widest = hist.reduce((a, b) => (b.gap > a.gap ? b : a));
      if (widest.gap > htmGap && String(widest.fy) !== String(company?.fy)) {
        recordLeg = ` · widest on record FY${widest.fy}: ${$(widest.gap)} (${pc((widest.gap - htmGap) / widest.gap, 0)} accreted back since)`;
      }
    }
  }
  // Tone and label discipline (the kill lane's conviction): "Severe if realized" was a verdict on
  // a conditional whose realized base rate inside the pool is zero BY CONSTRUCTION — of 48 banks
  // the old tiers painted warn/bad at FY2022, one lost ≥10% of deposits the next year and none
  // failed, because failed banks deregister and leave the pool. The measured figure is the
  // record; the harshest word never prints. Labels stay conditional ("…if realized") and the top
  // band caps at warn.
  // THE FUNDING LEG, ON THE SAME CARD (solvency-sight Build 4): the 2023 failures were this mark
  // MEETING deposit flight, yet the two legs lived in different components with no linkage — the
  // survey found only 3 of the 11 scariest mark cells carried a visible uninsured read, and BAC,
  // the largest mark, none. The leg's state is now explicit in one of four shapes: the filer's
  // checked percentage; the filer's own words (quoted in the owner's read); withheld on a netted
  // basis the record cannot verify — with the noninterest-bearing share, which the record DOES
  // carry, as the honest franchise leg; or no stated figure at all. Prose-welded numbers still
  // never feed arithmetic (the rung-b ruling): every number here is either XBRL or a quotation.
  const weldTies = weld && String(weld.fy) === String(company?.fy) ? weld : null;
  const nibOfDeposits = L.noninterestBearingDeposits != null && L.deposits > 0 ? L.noninterestBearingDeposits / L.deposits : null;
  let fundingLeg = "";
  if (htmGap != null && htmGap > 0) {
    if (weldTies && !weldTies.withheld && weldTies.check === "pct" && weldTies.computedPct != null) {
      fundingLeg = ` The filer states about ${weldTies.computedPct}% of deposits uninsured, checked against the deposits line the record carries.`;
    } else if (weldTies && !weldTies.withheld && weldTies.sentence) {
      fundingLeg = " The filer states its uninsured deposits in its own words, quoted in the owner's read on this page.";
    } else if (weldTies && weldTies.withheld) {
      fundingLeg = ` The filer states uninsured deposits only on a netted basis the record cannot verify, so the figure is withheld${nibOfDeposits != null ? `; noninterest-bearing deposits are ${pc(nibOfDeposits)} of the base` : ""}.`;
    } else if (nibOfDeposits != null) {
      fundingLeg = ` The record carries no stated uninsured figure for this filer; noninterest-bearing deposits are ${pc(nibOfDeposits)} of the base.`;
    }
  }
  const poolLeg = htmShare != null && htmShare > 0.15 && poolFact ? ` ${poolFact}` : "";
  const marksCheck = htmShare == null
    ? null
    : {
      title: "Held-to-maturity marks",
      concept: "net-debt",
      value: htmGap <= 0 ? "No loss — fair value above cost" : pc(htmShare),
      formula: `Pre-tax, as filed for FY${company?.fy ?? "—"}: HTM at cost ${$(L.htmAmortizedCost)} − fair value ${$(L.htmFairValue)} = ${$(htmGap)}${htmGap > 0 ? `, against ${basisLabel} ${$(denom)}` : ""}${recordLeg}`,
      tone: htmShare <= 0.05 ? "good" : htmShare <= 0.15 ? "ok" : "warn",
      label: htmShare <= 0.05 ? "Marks are small" : htmShare <= 0.15 ? "Manageable" : htmShare <= 0.3 ? "A real dent if realized" : "Large if ever realized",
      note: `Stated equity already carries every available-for-sale mark; the held-to-maturity gap sits outside equity. The figure is pre-tax as filed; the after-tax effect depends on a deferred-tax position the record does not carry.${fundingLeg}${poolLeg}`,
    };

  return {
    sections: [
      { heading: "Is it a good business?", checks: [roeCheck, rotceCheck, effCheck] },
      { heading: "Is it sound?", checks: [capCheck, fundCheck, provCheck] },
      ...(isMReit ? [] : [{ heading: "The franchise and the credit cycle", checks: [franchiseCheck, creditCheck, ...(marksCheck && !marksSuppressed ? [marksCheck] : [])] }]),
    ],
  };
}

// The "is it a good business?" read for the brief: return-on-equity durability across
// the record, the bank equivalent of the ROIC read, with the verdict left to the filing.
export function financialQuality(company, subtype = "bank") {
  const H = (company?.history || []).filter((h) => h?.lines?.netIncome != null && h?.lines?.stockholdersEquity);
  const roeSeries = H.map((h) => h.lines.netIncome / h.lines.stockholdersEquity).filter((v) => Number.isFinite(v));
  if (roeSeries.length < 3) return null;
  const med = median(roeSeries);
  const above = roeSeries.filter((v) => v >= 0.12).length;
  const n = roeSeries.length;
  const L = company.lines || {};
  const eff = efficiencyRatio(L);

  const s1 = `Return on equity: median ${pc(med)} across the record, above 12% in ${above} of ${n} years.`;

  let s2 = "";
  // Skip the lean/heavy characterization for 20-F/IFRS filers, whose efficiency ratio is not
  // comparable to the US thresholds (see the scorecard note).
  if (eff != null && company?.market !== "ADR") s2 = ` Efficiency ratio ${pc(eff)} in the latest year.`;

  return { text: s1 + s2 };
}
