// Everything the scorecard reads on one company, once, laid out by the section of the company page
// that shows it. The page used to print the whole scorecard as one block and then answer the same
// questions again in the sections after it (the share count and the dividend twice, the payout
// twice, a loss-free record twice). Here each check has one home, and a check whose figure another
// block on the page already carries is left to that block (lib/scorecardParts.mjs).
import fundamentals from "../data/fundamentals.json";
import { buildScorecard, roicOfRecord, ownerEarningsMargin, ownerEarningsBasis, operatingMargin, earningsQuality, earningsQualityReconciliation, forensicScreen } from "./fundamentals.mjs";
import { selectPeers, peerMedian } from "./peers.mjs";
import { buildFinancialScorecard, returnOnEquity, returnOnTangibleEquity, efficiencyRatio } from "./financials.mjs";
import { buildReitScorecard, cashPayout, debtToAssets, ebitdaCoverage } from "./reits.mjs";
import { buildInsurerScorecard, combinedRatio } from "./insurers.mjs";
import { buildFeeScorecard } from "./feeFinancials.mjs";
import { buildManagedCareScorecard, medicalLossRatio, mlrTrendTie } from "./managedCare.mjs";
import { buildUtilityScorecard } from "./utilities.mjs";
import { moatReport } from "./durability.mjs";
import { grahamTests } from "./graham.mjs";
import { financialKind, financialSubtype } from "./archetype.mjs";
import { secondaryListingsCached } from "./listings.mjs";
import adrFundamentalsForListings from "../data/fundamentals.adr.json";
import language from "../data/language.json";
import { capitalHistory } from "./capital.mjs";
import { SCORECARD_PART, placeFacts } from "./scorecardParts.mjs";

// The claim-on-a-business detection, same mechanism as the bench's no-preferred ruling: a
// preferred series or baby bond shares its CIK with the common stock. Frozen at module scope so
// the listings memo keys one stable array across all pages. US + ADR pools suffice here — the
// check being suppressed only renders on bank pages, and every bank preferred series lives in
// those two pools.
const SCORECARD_LISTING_POOL = [...(fundamentals.companies || []), ...(adrFundamentalsForListings.companies || [])];
const SCORECARD_POOL_TICKERS = new Set(SCORECARD_LISTING_POOL.map((c) => String(c?.ticker || "").toUpperCase()));

// The pool-level fact for the marks card (solvency-sight Build 4), MEASURED at build time, never
// hardcoded: how many US banks today carry a mark above 30% of the tangible-basis equity shown,
// how many state an uninsured share above 40%, and how many carry both — the configuration that
// failed in 2023. The empty intersection is the ex-ante answer readers cannot get after the fact,
// because failed banks leave the record. Same zero-fill tangible basis as the quick census; the
// per-page card states its own exact basis.
const POOL_MARKS_FACT = (() => {
  let marked = 0, unins = 0, both = 0;
  for (const c of fundamentals.companies || []) {
    const s = Number(c.sic) || 0;
    if (s < 6020 || s > 6199) continue;
    const Lc = c.lines || {};
    const te = Lc.stockholdersEquity != null ? Lc.stockholdersEquity - (Lc.goodwill || 0) - (Lc.intangibleAssets || 0) : null;
    const gap = Lc.htmAmortizedCost > 0 && Lc.htmFairValue != null ? Lc.htmAmortizedCost - Lc.htmFairValue : null;
    const share = gap != null && te > 0 ? gap / te : null;
    const u = language?.companies?.[String(c.ticker).toUpperCase()]?.uninsuredDeposits;
    const pct = u && !u.withheld && u.computedPct != null ? Number(u.computedPct) : null;
    if (share != null && share >= 0.30) marked++;
    if (pct != null && pct >= 40) unins++;
    if (share != null && share >= 0.30 && pct != null && pct >= 40) both++;
  }
  return `Measured across every US bank on the record today: ${marked} carry a mark above 30% of tangible-basis equity, ${unins} state an uninsured share above 40%, and ${both === 0 ? "none carries both" : `${both} carry both`} — the configuration that failed in 2023.`;
})();

function read(company, peersProp) {
  // Graham's defensive tests live inside the scorecard, so "is it safe" reads in one place
  // instead of split across a separate section. Run for the US pool and the ADRs, but not the
  // Japanese pool or the financials (the tests are industrial-shaped — a current-ratio and
  // working-capital frame the banks/insurers/REITs don't fit). The one dollar-denominated test,
  // the $2B size floor, shows the figure but withholds a verdict for a non-dollar filer rather
  // than fake an exchange rate (see graham.mjs); the rest are ratios that read in any currency.
  // Each financial kind is read on different statements, so each gets its own scorecard
  // and skips the ROIC-based durability block, which applies to none of them: a lender on
  // return on equity and credit cost, an insurer on the combined ratio and float, a REIT
  // on the cash its properties produce, an asset manager or exchange on fee margins, a health plan on its medical loss
  // ratio.
  const fk = financialKind(company);
  const isFin = !!fk;
  // A rate-regulated utility (the pipeline's own gate, never SIC alone) is read on the regulated
  // questions — the earned return against the allowed one, the growing invested base, the AFUDC
  // credit, the regulatory ledger — instead of the industrial quality checks a commission-capped
  // return would flunk by design. Graham's tests still run below: his 1972 utility substitution
  // lives inside grahamTests itself.
  // Two signals, because the CIK-grouping helper has a documented known limitation: where an
  // issuer's common stock is not in the pool at all, its preferred series looks like the primary
  // listing (FGBIP — First Guaranty's common FGBI is absent — was exactly the survey's example
  // cell). The row's own primaryTicker field carries the SEC registered-securities order; when it
  // names a DIFFERENT ticker that the pool does not hold, this row is a claim on an absent
  // business. A dual-class common (BRK-B) is untouched: its sibling is in the pool.
  const _tk = String(company?.ticker || "").toUpperCase();
  const _primary = String(company?.primaryTicker || "").toUpperCase();
  const _poolTickers = secondaryListingsCached(SCORECARD_LISTING_POOL); // memoized set of secondaries
  const isSecondaryListing = _poolTickers.has(_tk) ||
    (!!_primary && _primary !== _tk && !SCORECARD_POOL_TICKERS.has(_primary));
  const { sections } =
    fk === "reit" ? buildReitScorecard(company)
    : fk === "insurer" ? buildInsurerScorecard(company, financialSubtype(company))
    : fk === "managedCare" ? buildManagedCareScorecard(company)
    : fk === "fee" ? buildFeeScorecard(company, financialSubtype(company))
    : fk === "bank" ? buildFinancialScorecard(company, financialSubtype(company), {
        marksSuppressed: isSecondaryListing,
        weld: language?.companies?.[String(company?.ticker || "").toUpperCase()]?.uninsuredDeposits ?? null,
        poolFact: POOL_MARKS_FACT,
      })
    : company.rateRegulated ? buildUtilityScorecard(company)
    : buildScorecard(company);
  // The filing's own pricing words, threaded into the moat report so the margin/pricing-power line
  // reads the number and the company's language together. Withheld for financials (where "pricing
  // power" and "input costs" are the wrong lens) — and moatReport runs for non-financials only anyway.
  const pricingLang = isFin ? null : (language?.companies?.[company.ticker]?.buffettRead?.pricing || null);
  // The candor register (owner vs promoter vocabulary), threaded into the moat report's closing read so
  // "how management talks" is reconciled with whether the business is actually compounding.
  const candorLang = isFin ? null : (language?.companies?.[company.ticker]?.mdna?.candor || null);
  const report = isFin ? null : moatReport(company, { pricing: pricingLang, candor: candorLang });
  // The cockroach: the single most disconfirming fact a filing can carry — a declared material weakness
  // in internal controls, or a restatement of past figures. Elevated to a prominent banner at the top of
  // the Scorecard (Graham's honesty test comes before any ratio) rather than buried in the earnings-
  // quality note. Verbatim, with a pointer to verify; present, never pronounce.
  const cockroach = language?.companies?.[company.ticker]?.buffettRead?.integrity || null;
  // The reserve-development sentence (qualitative survey Build 4): management's own narration of
  // prior-year development, welded at extraction time to the same filed number the insurer /
  // managed-care "Reserve development" check shows. Rendered only while the filed number still
  // equals the one the sentence was welded to — if the quant desk heals or restates the line, the
  // quote retires rather than sit beside a number it no longer ties. A conflict record (the
  // narrative and the filed number disagree on direction) renders as a stated withhold that
  // quotes neither as the fact.
  const devRead = (fk === "insurer" || fk === "managedCare") ? (language?.companies?.[company.ticker]?.reserveDevelopment || null) : null;
  const devTie = devRead && String(devRead.fy) === String(company.fy) && company?.lines?.reserveDevelopmentPriorYear === devRead.stored
    ? devRead : null;
  // The software NRR + customer-ladder read (qualitative survey Build 7): the filer's own
  // retention and customer-count sentences, every rendered figure a verbatim substring of the
  // quoted sentence — asserted at extraction time and RE-CHECKED here, so a record that drifts
  // from its quote retires rather than render. fy-gated like the Build 4 weld: a stale record
  // never sits beside a newer scorecard year. Rendered beside the RPO band check because
  // retention answers the same question, read through the customers' own behavior.
  const swReadRaw = !isFin ? (language?.companies?.[company.ticker]?.softwareRead || null) : null;
  const swRead = (() => {
    if (!swReadRaw || String(swReadRaw.fy) !== String(company.fy)) return null;
    const nrr = (swReadRaw.nrr || []).filter((r) => r.sentence && r.figure && r.sentence.includes(r.figure));
    const ladder = (swReadRaw.ladder || []).filter((r) => r.sentence && r.count && r.sentence.includes(r.count) && (!r.threshold || r.sentence.includes(r.threshold)));
    const withheld = swReadRaw.withheld || [];
    const tripwire = (swReadRaw.tripwire || []).filter((t) => t.current && t.prior);
    if (!nrr.length && !ladder.length && !withheld.length && !tripwire.length) return null;
    return { nrr, ladder, withheld, tripwire };
  })();
  // The reserve-block provenance line (qualitative survey Build 8, O&G): who stands behind the
  // proved-reserve figures the section below reads — the Item 1202 attribution in the filer's
  // own words. Verb fidelity is absolute: the verb shown is the filer's own token from the
  // quoted sentence ("reviewed" is never rendered as "audited"), and any coverage share is the
  // sentence's own percent with its verbatim object phrase. All three are welded at extraction
  // and RE-CHECKED here as substrings of the stored sentence; the fiscal year must tie the
  // scorecard's, so a stale attribution never sits under a fresher record. Internal-only filers
  // (Exxon's class) render their own internal-process sentence; a dictionary miss renders nothing.
  const OG_HEADING = "The reserves, and what it costs to keep them";
  const ogProv = (() => {
    const a = language?.companies?.[company.ticker]?.reserveAttribution || null;
    if (!a || String(a.fy) !== String(company.fy)) return null;
    if (a.internal) return a.sentence ? { internal: true, sentence: a.sentence } : null;
    const firms = (a.firms || []).filter((f) =>
      f.sentence && f.verb && f.sentence.includes(f.verb) &&
      (!f.coverage || f.sentence.includes(`${f.coverage.pct} ${f.coverage.object}`)));
    return firms.length ? { firms } : null;
  })();
  // The REIT re-leasing spreads + occupancy read (qualitative survey Build 9): the landlord's
  // own pricing sentence — rent spreads, rent change, rent recapture — and the dated occupancy
  // sentence(s), every rendered figure a verbatim substring of its quoted sentence, asserted at
  // extraction time and RE-CHECKED here so a record that drifts from its quote retires rather
  // than render. The one computed value, the recapture tie, re-checks both of its dollar
  // halves as the sentence's own characters. fy-gated like every weld: a stale read never sits
  // beside a newer scorecard year. The spread block is the sector's pricing surface (the
  // generic pricing facet is withheld for SIC 6798 by the financials gate), rendered on the
  // yield-on-cost check; occupancy renders beside the cash-payout check it physically drives.
  const reitReadRaw = fk === "reit" ? (language?.companies?.[company.ticker]?.reitLeasing || null) : null;
  const reitRead = (() => {
    if (!reitReadRaw || String(reitReadRaw.fy) !== String(company.fy)) return null;
    const sub = (r) => r.sentence && (r.figures || []).every((f) => r.sentence.includes(f));
    const spreads = (reitReadRaw.spreads || []).filter((r) => sub(r) && (!r.tie || (r.sentence.includes(r.tie.a) && r.sentence.includes(r.tie.b))));
    const occupancy = (reitReadRaw.occupancy || []).filter(sub);
    const spreadsWithheld = reitReadRaw.spreadsWithheld || [];
    const occupancyWithheld = reitReadRaw.occupancyWithheld || [];
    if (!spreads.length && !occupancy.length && !spreadsWithheld.length && !occupancyWithheld.length) return null;
    return { spreads, occupancy, spreadsWithheld, occupancyWithheld, asOf: reitReadRaw.asOf || null };
  })();
  // The managed-care MLR cost-trend read (qualitative survey Build 11): the filer's own
  // cost-trend sentence, tiered at extraction against the desk's computed medical loss ratio
  // and RE-VERIFIED here by mlrTrendTie — the fiscal year must tie, the recomputed ratio must
  // still equal the one the sentence was tiered against, every stated figure must still be the
  // sentence's own characters, and a level badge must still match at the sentence's declared
  // precision; a record that drifts retires rather than render. This is the sector's pricing
  // surface (the generic pricing facet is withheld for SIC 6324 by the financials wall — the
  // managed-care desk's stand-in, the Build 9 REIT precedent), rendered on the medical-loss-
  // ratio check the tier was computed against.
  const mcMlr = fk === "managedCare"
    ? mlrTrendTie(company, language?.companies?.[company.ticker]?.mlrTrend || null)
    : null;
  const graham = company.market !== "JP" && !isFin ? grahamTests(company) : null;

  // Peer context on the two quality reads that are otherwise judged against an absolute band: a number
  // means something only beside its peers — 18% ROIC is wonderful for a grocer and ordinary for software.
  // The same economic-engine peers the table below uses, each read through its own cycle, so the median is
  // the line this company's figure is set against. Factual context, never a verdict; shown only when the
  // industry has enough peers carrying the metric (peerMedian withholds otherwise). Every archetype is read
  // on its own measures — the operator on ROIC and owner earnings, a bank on ROE/ROTCE/efficiency, a REIT on
  // payout, leverage and coverage against its property subsector.
  const peerCtx = (() => {
    const peers = peersProp || selectPeers(company, fundamentals.companies || []).peers;
    const ctx = {};
    // Add peer context to a check by its title: the median of the metric across the same-engine peers,
    // each read through its own cycle. Withheld (no line) when too few peers carry it. Most metrics are
    // percentages; an optional formatter handles the few that aren't (interest coverage, a multiple).
    const pctFmt = (m) => `${(m * 100).toFixed(0)}%`;
    const add = (title, fn, fmt = pctFmt) => { const m = peerMedian(peers, fn); if (m != null) ctx[title] = `Industry peers: median ${fmt(m)}`; };
    if (!isFin) {
      add("Return on invested capital", (L, c) => roicOfRecord(L, c));
      // One footing per median: the margin is set against the peers read the same way this company
      // is (after stock comp, or before it where the record carries no stock comp line), never a
      // blend of the two. Too few peers on that footing and the line is withheld, like any other.
      const oeFoot = ownerEarningsBasis(company).after;
      const oeM = peerMedian(peers.filter((p) => ownerEarningsBasis(p).after === oeFoot), (L, c) => ownerEarningsMargin(L, c));
      if (oeM != null) ctx["Owner-earnings margin"] = `Industry peers${oeFoot ? "" : ", before stock comp"}: median ${pctFmt(oeM)}`;
    } else if (fk === "reit") {
      // A REIT's peers are now its property subsector (net-lease beside net-lease), so the payout,
      // leverage and coverage read against a like property model — not a grab-bag of "real estate".
      // FFO-per-share stays off the peer line (it's a per-share figure, not a comparable ratio).
      add("Dividend / operating cash", (L) => cashPayout(L));
      add("Debt / assets", (L) => debtToAssets(L));
      add("Interest coverage (EBITDA)", (L) => ebitdaCoverage(L), (m) => `${m.toFixed(1)}×`);
    } else if (fk === "bank") {
      add("Return on equity", (L) => returnOnEquity(L));
      add("Return on tangible equity", (L) => returnOnTangibleEquity(L));
      add("Efficiency ratio", (L) => efficiencyRatio(L));
    } else if (fk === "insurer") {
      add("Return on equity", (L) => returnOnEquity(L));
      add("Combined ratio", (L) => combinedRatio(L));
    } else if (fk === "managedCare") {
      add("Return on equity", (L) => returnOnEquity(L));
      add("Operating margin", (L) => operatingMargin(L));
      add("Medical loss ratio", (L) => medicalLossRatio(L));
    } else if (fk === "fee") {
      add("Operating margin", (L) => operatingMargin(L));
      add("Return on equity", (L) => returnOnEquity(L));
    }
    return ctx;
  })();

  // The earnings-reliability tie: the filing's own language about whether the numbers can be trusted,
  // brought to the judgment it bears on. Integrity admissions — a material weakness in financial
  // controls, a restatement of past figures — are Graham's honesty test, the question that comes
  // before any ratio. For an operator we also read heavy "look past GAAP" steering against whether
  // cash actually backs the GAAP profit; for a financial, read on a balance sheet rather than a
  // cash-conversion ratio, only the integrity admission speaks. Present, never pronounce.
  const eqTie = (() => {
    const lc = language?.companies?.[company.ticker] || null;
    const integ = lc?.buffettRead?.integrity || null;
    if (isFin) {
      // A bank, insurer or REIT is read on the soundness of its balance sheet, so a deficient control
      // system or a restatement undercuts the whole read. The non-GAAP/cash-conversion lens is the
      // wrong one here (a financial's "adjusted" is a different animal; pricing/cost language is
      // withheld for them too), so we pass no adjusted density and let only the integrity branch speak.
      if (!integ) return null;
      return earningsQualityReconciliation("none", { adjusted: null, materialWeakness: !!integ.materialWeakness, restatement: !!integ.restatement });
    }
    const adjusted = lc?.mdna?.candor?.adjusted ?? null;
    if (!integ && adjusted == null) return null;
    const q = earningsQuality(company);
    return earningsQualityReconciliation(q?.tone || "none", {
      adjusted,
      materialWeakness: !!integ?.materialWeakness,
      restatement: !!integ?.restatement,
    }, forensicScreen(company));
  })();

  // Where the tie attaches: the cash-backing check for an operator, and — for a financial, which has
  // no such check — the first, most prominent check of its scorecard (ROE, the combined ratio, FFO),
  // because the soundness of the numbers is the question that comes before the ratio. Matched by object
  // identity, so the anchor is unambiguous whatever its title.
  const eqAnchor = isFin
    ? (sections[0]?.checks?.[0] || null)
    : sections.flatMap((s) => s.checks).find((c) => c.title === "Are earnings backed by cash?") || null;

  // Where the software read attaches: the RPO band check (the desk's "how much of next year is
  // already sold"), falling back to the first check of the software section when a filer tags
  // no RPO band — the survey placed the lane beside the RPO bands, and this is that slot.
  const swAnchor = swRead
    ? (sections.flatMap((s) => s.checks).find((c) => c.concept === "remaining-performance-obligations")
      || sections.find((s) => s.heading === "The promise and the pay packet")?.checks?.[0]
      || null)
    : null;

  // Enrich each check with the context it earns: the peer median where the metric is peer-comparable,
  // and — on the anchor check — the filing's own language about the reliability of the numbers.
  const enrich = (sec) => ({
    ...sec,
    // The provenance line rides the O&G reserves block itself — the figures it stands behind.
    ...(ogProv && sec.heading === OG_HEADING ? { ogProv } : {}),
    checks: sec.checks.map((c) => {
      let cc = peerCtx[c.title] ? { ...c, peer: peerCtx[c.title] } : c;
      if (eqTie && c === eqAnchor) cc = { ...cc, lang: eqTie.text, langTone: eqTie.tone };
      if (devTie && c.title === "Reserve development" && c.value !== "—") cc = { ...cc, dev: devTie };
      if (swRead && c === swAnchor) cc = { ...cc, sw: swRead };
      // The REIT read's two slots, matched by concept (titles vary with the data-missing
      // fallbacks): spreads on the yield-on-cost check — the pricing stand-in — and
      // occupancy beside the cash-payout check.
      if (reitRead && (reitRead.spreads.length || reitRead.spreadsWithheld.length) && c.concept === "roic") cc = { ...cc, reitSp: reitRead };
      if (reitRead && (reitRead.occupancy.length || reitRead.occupancyWithheld.length) && c.concept === "free-cash-flow") cc = { ...cc, reitOcc: reitRead };
      // The managed-care pricing slot: the MLR check itself (matched by title — the desk's
      // sibling checks share the medical-loss-ratio concept id).
      if (mcMlr && c.title === "Medical loss ratio") cc = { ...cc, mcMlr };
      return cc;
    }),
  });

  const all = sections.map(enrich);
  // A check with no figure and nothing to say about why is an empty tile.
  const says = (c) => !(c.value === "—" && c.label === "Not enough data" && !c.note && !c.formula && !c.lang && !c.sw && !c.dev && !c.reitSp && !c.reitOcc && !c.mcMlr);
  const cap = isFin ? null : capitalHistory(company);
  const partOf = (part) => all.filter((s) => (SCORECARD_PART[s.heading] || "returns") === part)
    // "Where do the earnings go?" is the payout of one year; the capital section states the payout
    // of the whole record, so the check stands only where that section has nothing to show.
    .map((s) => ({ ...s, checks: s.checks.filter((c) => says(c) && !(cap?.returned > 0 && c.title === "Where do the earnings go?")) }))
    .filter((s) => s.checks.length);
  const facts = placeFacts(report?.facts || [], { capital: !!cap, graham });
  return {
    returns: { sections: partOf("returns"), facts: facts.returns, years: report?.years || null },
    strength: { sections: partOf("strength"), graham },
    capital: { sections: partOf("capital"), facts: facts.capital },
    management: { sections: [], facts: facts.management },
    integrity: cockroach && (cockroach.materialWeakness || cockroach.restatement) ? cockroach : null,
    // The reserves section already names who stands behind the estimates.
    reservesAttributed: all.some((s) => s.ogProv),
  };
}

const memo = new WeakMap();
// One read per company however many sections ask; the peers are the page's own set.
export function scorecardRead(company, peers) {
  if (!memo.has(company)) memo.set(company, read(company, peers));
  return memo.get(company);
}
