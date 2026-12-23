// Total debt at one balance date, read from the tags the filer used at that date.
//
// No one tag carries a company's borrowings. Filers split them into a long-term and a current line,
// or state one total, or tag each instrument (a credit line, a term loan, convertible notes) and no
// total at all; the same filer changes its mind between years. Until 2026-12-18 the pipeline read
// two chains (long-term, then current) against the largest of nineteen aggregate tags. That
// reading was measured against each filer's own figures on the 10-K facts of 2,807 US filers, and
// it failed in five ways:
//
//   • THE TOTAL READ AS A PART. us-gaap LongTermDebt is the whole of long-term debt, current
//     portion included; LongTermDebtNoncurrent is the part due after a year. The chain took the
//     first of the two it found and added the current line to it, which counts current maturities
//     twice wherever a filer tags the total and a current line but no noncurrent line: 599
//     company-years at 173 filers. Filers use the tag both ways, so its name cannot settle it and
//     the filer's own arithmetic has to. Advanced Energy's FY2025 debt read $1,135M against $568M
//     of notes, all current; Boeing's $62.3B against $54.1B; Verisk's $6.3B, more than its total
//     liabilities, against $4.8B.
//   • THE PART READ AS THE TOTAL. The same chain, where a filer tags both the noncurrent line and
//     the total but no current line, kept the noncurrent line and lost the rest (uniQure: $50M
//     against $72M).
//   • CURRENT MATURITIES UNDER ANOTHER NAME. A filer on the "debt and capital lease obligations"
//     tags lost its current part, which the chain never read (ExxonMobil: $34.2B against $40.5B).
//   • SHORT-TERM BORROWINGS. Commercial paper and bank lines were read only where a filer tags
//     DebtCurrent. Honeywell's record held $29.0B against $34.9B owed.
//   • DEBT TAGGED ONLY IN THE NOTE. Records held no figure, or a sliver, where the filer tags the
//     gross principal of its debt note or a single instrument (Cytokinetics: $288M against $999M).
//
// The reading here keeps the old one as its floor wherever the filer's figures do not speak, and
// moves only on what they support. Nothing is estimated: every figure returned is a value the
// filer tagged, or a sum of lines it tagged. What it still cannot read is said where it happens:
// short-term borrowings beside a larger current portion (Walmart), and instrument families that
// add up to a total nobody tags (Avis Budget's vehicle-program debt).

// ---- the tags ----
export const DEBT_PAIR = {
  noncurrent: "LongTermDebtNoncurrent", // long-term debt due after a year
  total: "LongTermDebt",                // all long-term debt, current portion included (by definition)
  currentPortion: "LongTermDebtCurrent",// the current portion of long-term debt
  current: "DebtCurrent",               // current portion plus short-term borrowings
};
// Borrowings with an original term under a year: commercial paper, bank lines. Debt by
// definition, and counted once: debtAt below settles when a line already read holds them.
export const DEBT_SHORT_TERM = "ShortTermBorrowings";

// The same split under the "debt and capital lease obligations" tags: the part due after a year and
// the part due within it. The chain read the first as a total and never read the second, so a
// filer on these tags lost its current maturities (ExxonMobil $34.2B against $40.5B, Southern
// $65.6B against $71.9B, American Water $12.8B against $14.3B). Where a filer also tags the
// family's own total the two parts sum to it within 1% in 1,113 of 1,239 company-years and stand
// above it in 24, so the sum is read only where that total is not tagged; where it is, it stands.
export const DEBT_LEASE_PAIR = {
  noncurrent: "LongTermDebtAndCapitalLeaseObligations",
  current: "LongTermDebtAndCapitalLeaseObligationsCurrent",
  total: "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
};

// Totals of all or most borrowings. The largest stands (a filer tags different ones in different
// years; the largest keeps the series whole and can only correct an under-read).
export const DEBT_AGGREGATES = [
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
  "ConvertibleDebtNoncurrent",
  "ConvertibleLongTermNotesPayable",
  "ConvertibleNotesPayableNoncurrent",
  "UnsecuredDebt",
  "UnsecuredLongTermDebt",
  "LongTermLineOfCredit",
  "OtherLongTermDebtNoncurrent",
];

// The two aggregates that state the whole of a filer's debt, short-term and long-term together.
export const DEBT_WHOLE = ["DebtAndCapitalLeaseObligations", "DebtLongtermAndShorttermCombinedAmount"];

// Secured and unsecured borrowings are mutually exclusive, so their sum is a total (many REITs tag
// the two and no combined line). The larger tag within each family first.
export const DEBT_SECURED = ["SecuredDebt", "SecuredLongTermDebt"];
export const DEBT_UNSECURED = ["UnsecuredDebt", "UnsecuredLongTermDebt"];

// One instrument, or one class of them, read only where the filer tags nothing above: the sole
// debt figure of a company that borrows on a credit line, a bank loan or one issue of convertible
// notes. Measured as a floor against the filer's own maturity table, each of these stands above
// it in 0-2% of the company-years that carry both. Left out because they stand above it far more
// often: the fair value of the debt, the current-only variants of a line, principal outstanding
// on loans a lender holds, and the liabilities of transfers accounted for as secured borrowings.
// Not read beside a figure from the chain: there the larger of the two is only the larger part
// (Avis Budget's $19.3B of vehicle-program debt against $6.1B of corporate debt, of $25.3B owed;
// Camping World's floor plan against its term loan), and Toll Brothers tags the unused room on
// its revolver under LineOfCredit.
export const DEBT_SINGLES = [
  "LineOfCredit",
  "LongTermLoansPayable",
  "NotesAndLoansPayable",
  "LoansPayable",
  "OtherLongTermDebt",
  "ConvertibleNotesPayable",
  "ConvertibleDebt",
  "LongTermNotesAndLoans",
  "NonRecourseDebt",
  "ShortTermBorrowings",
  "OtherShortTermBorrowings",
  "ShortTermBankLoansAndNotesPayable",
];

// The debt note's own total, before unamortized discount and issuance costs. It equals the sum of
// the filer's maturity table within 2% in 2,967 of the 14,636 company-years that carry both.
export const DEBT_GROSS = "DebtInstrumentCarryingAmount";

// The maturity table of long-term debt: principal due in each of the next five years and after.
// Filers use the fiscal-year family or the rolling-twelve-month one.
const LADDER_STEPS = ["InNextTwelveMonths", "InYearTwo", "InYearThree", "InYearFour", "InYearFive", "AfterYearFive"];
const LADDER_ROLLING_STEPS = ["InNextRollingTwelveMonths", "InRollingYearTwo", "InRollingYearThree", "InRollingYearFour", "InRollingYearFive", "InRollingAfterYearFive"];
export const DEBT_LADDER = LADDER_STEPS.map((s) => `LongTermDebtMaturitiesRepaymentsOfPrincipal${s}`);
export const DEBT_LADDER_ROLLING = LADDER_ROLLING_STEPS.map((s) => `LongTermDebtMaturitiesRepaymentsOfPrincipal${s}`);

// Every tag the reading looks at, for a caller that collects them from a filer's facts.
export const DEBT_TAGS = [...new Set([
  ...Object.values(DEBT_PAIR), DEBT_SHORT_TERM, ...Object.values(DEBT_LEASE_PAIR), ...DEBT_AGGREGATES,
  ...DEBT_SECURED, ...DEBT_UNSECURED, ...DEBT_SINGLES, DEBT_GROSS, ...DEBT_LADDER, ...DEBT_LADDER_ROLLING,
])];

// ---- the reading ----
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const maxOf = (...vals) => { const xs = vals.filter((x) => x != null); return xs.length ? Math.max(...xs) : null; };

// A witness agrees with a figure when the two are within 2%: gross principal and the maturity
// table are stated before discount and issuance costs, the balance sheet lines after them.
export const DEBT_WITNESS_TOLERANCE = 0.02;
// Two tags are the same balance sheet line when they agree within 1% (or half a million dollars).
const sameLine = (a, b) => Math.abs(a - b) <= Math.max(0.01 * Math.abs(b), 5e5);
// ... and one is the other to the dollar when they differ by no more than rounding.
const toTheDollar = (a, b) => Math.abs(a - b) <= Math.max(5e-4 * Math.abs(b), 5e5);
// A figure the maturity table repeats: within the witness tolerance of the table's sum.
const repeats = (x, table) => x != null && table != null && Math.abs(x - table) <= DEBT_WITNESS_TOLERANCE * table;
// A total from the debt note (LongTermDebt beside a noncurrent line, or the note's gross principal)
// replaces the chain's figure only where the chain reads well short of it, or nothing. Close to
// it the two describe the same borrowings, one before discount and issuance costs and one after,
// and the balance sheet's figure is the one the statements carry: of 1,618 company-years in which
// LongTermDebt stands above a noncurrent line plus its current part, 1,270 are within 5% of it.
//   • Under 80% of the note's total: the chain has missed borrowings (Cytokinetics $288M against
//     $999M of gross principal that its maturity table repeats).
//   • Where the filer tags a noncurrent line and no current line at all, LongTermDebt more than 5%
//     above the chain holds a current part the pair cannot see: Waters' $947M noncurrent against
//     $1,410M in all, Roblox's $993M against $1,174M, each total repeated by the maturity table.
export const DEBT_NOTE_REPAIR = 0.8;
export const DEBT_NOTE_NOISE = 0.05;
// No debt line can exceed the company's total liabilities. The wall keeps out a note tagged in the
// wrong units (Abbott's FY2020 maturity table sums to $777.7B).
export const DEBT_WALL_SLACK = 1.02;
// A lone instrument tag cannot be the whole debt of a company whose interest bill implies more
// than twice as much at a typical rate. Babcock & Wilcox tags $19M of loans payable and pays $38M
// of interest; Global Partners tags the $330M drawn on its credit line and none of its $1.2B of
// notes. Refused, the year reads as it did before: no debt figure, which the page says in those
// words wherever the interest bill is heavy.
export const DEBT_LONE_TAG_RATE = 0.06;
export const DEBT_LONE_TAG_SHORTFALL = 2;

// The maturity table's sum, how many of its six steps are tagged, and its first step (the
// principal due within a year). The family with more steps.
function ladderOf(v) {
  const read = (tags) => {
    const xs = tags.map((t) => num(v[t]));
    const n = xs.filter((x) => x != null).length;
    return n ? { sum: xs.reduce((a, x) => a + (x || 0), 0), steps: n, first: xs[0], rows: xs } : null;
  };
  const a = read(DEBT_LADDER), b = read(DEBT_LADDER_ROLLING);
  if (a && b) return b.steps > a.steps ? b : a;
  return a || b;
}

// Does the filer's LongTermDebt already hold the current part of its long-term debt? us-gaap
// defines the tag as the total, current maturities included, and filers use it both ways, so the
// filer's own figures decide, never the tag's name:
//   • a current portion larger than the "total" cannot be part of it;
//   • a current portion equal to it to the dollar is the same debt, all of it due within a year;
//   • the balance sheet's own noncurrent line settles it by arithmetic where one is tagged under
//     the debt-and-lease-obligations family: noncurrent + current = LongTermDebt means the total
//     holds it (Boeing: $45,637M + $8,461M against $53,848M; Warner Bros. Discovery to the
//     dollar), noncurrent = LongTermDebt means the tag is the noncurrent line itself (Sysco);
//   • otherwise a witness decides: the note's gross principal, or a maturity table of at least
//     five steps whose first step covers the current portion. It must agree with one reading
//     within the tolerance and stand at least three times nearer to it than to the other. A
//     witness is stated before discount and issuance costs, so against a current portion smaller
//     than that gap its nearer reading is chance (judged by nearness alone, 11 company-years read
//     one way where the filer's own noncurrent line proves the other);
//   • and the maturity table bounds the question from above: it is the whole principal of
//     long-term debt, its first year included, so a total no larger than the table that the
//     current portion would carry more than 4% past it already holds that portion (Biogen:
//     $6,296M on the lines, a $6,567M table, $1,749M of it current).
// Each returns true (the total holds it), false (it is the noncurrent part) or null.
const decisive = (a, b, scale, part) => Math.abs(a - b) <= Math.min(DEBT_WITNESS_TOLERANCE * scale, part / 4);
function byNoncurrentLine(total, part, noncurrent) {
  if (noncurrent == null || !(part > 0) || !(total > 0)) return null;
  if (decisive(noncurrent + part, total, total, part)) return true;
  if (decisive(noncurrent, total, total, part)) return false;
  return null;
}
function byWitness(total, portion, { gross = null, table = null } = {}) {
  let holds = false, adds = false;
  for (const w of [gross, table]) {
    if (!(w > 0)) continue;
    if (decisive(total, w, w, portion)) holds = true;
    else if (decisive(total + portion, w, w, portion)) adds = true;
  }
  if (!holds && !adds && table > 0 && total <= table * (1 + DEBT_WITNESS_TOLERANCE) && total + portion > table * (1 + 2 * DEBT_WITNESS_TOLERANCE)) holds = true;
  return holds && !adds ? true : adds && !holds ? false : null;
}

// One balance date's debt.
//   v               — { tagName: value } for that date (whole dollars); absent or null where untagged.
//   liabilities     — the company's total liabilities at that date (liabilitiesWall below): the wall
//                     the note's gross principal, the maturity table and a lone instrument tag must
//                     stand behind. Without one they are not read: the chain's figure stands alone.
//   interestExpense — the period's interest bill, for the lone-tag test; null skips it.
//   holdsCurrent    — true where the filer's other years show its LongTermDebt holding the current
//                     portion (debtByYear below); heard only where this date's own figures say nothing.
//   financial       — true for a bank, insurer, broker or REIT. Its instrument tags are a sliver of
//                     how it is funded and its interest bill cannot test them, so a lone instrument
//                     tag and the note's gross principal are read only where its maturity table
//                     repeats them.
//   shortTermBeside — true at a trailing date whose year-end reading found short-term borrowings
//                     standing beside the current portion (trailingDebt below).
// Returns
//   debt   — the figure, or null where the filer tags none of this.
//   basis  — which reading it is: "pair" (long-term + current), "total" (LongTermDebt alone),
//            "leasePair" (the debt-and-lease-obligations pair), "leaseTotal" (that family's total
//            plus short-term borrowings), "aggregate", "split" (secured + unsecured),
//            "withShortTerm" (one of those plus short-term borrowings the maturity table counts),
//            "gross" (the note's gross principal) or "single" (a lone instrument tag).
//   gross  — the note's gross principal behind the wall, or null: a witness kept beside the figure.
//   ladder — the maturity table's sum behind the wall, or null: the other witness.
//   ladderSteps — how many of the table's six steps the filer tags.
//   ladderRows — the six steps as tagged, null where untagged; present beside a ladder.
//   holdsCurrent — what this date's own figures say of LongTermDebt and its current portion: true,
//            false, or null where they say nothing (or the question does not arise).
//   shortBeside — true where a witness placed short-term borrowings beside a tagged current portion.
export function debtAt(v, { liabilities = null, interestExpense = null, holdsCurrent = null, financial = false, shortTermBeside = false } = {}) {
  v = v || {};
  const wallAt = num(liabilities);
  const walled = (x) => (x != null && x > 0 && wallAt != null && wallAt > 0 && x <= wallAt * DEBT_WALL_SLACK ? x : null);

  const gross = walled(num(v[DEBT_GROSS]));
  const lad = ladderOf(v);
  const ladder = lad ? walled(lad.sum) : null;
  const ladderSteps = ladder != null ? lad.steps : null;
  const first = ladder != null ? lad.first : null;
  const fullTable = ladder != null && ladderSteps >= 5 ? ladder : null;

  // The current part. LongTermDebtCurrent first, as before; DebtCurrent in its place where the
  // filer's own lines prove it the larger whole: it equals the current portion plus short-term
  // borrowings (Otis: $841M + $215M = $1,056M), or it equals a short-term borrowings line that
  // already holds the current portion (Johnson & Johnson: $8,500M against $8,495M, the current
  // portion $2,000M of it). A DebtCurrent that matches neither stays unread beside a tagged
  // current portion: Chevron's counts short-term debt its long-term line already carries.
  // The current portion is also known where a filer tags it only under the debt-and-lease family
  // and DebtCurrent equals that tag plus short-term borrowings: the balance sheet's three lines,
  // with the last two totalled. Goodyear's FY2024 lines are $6,392M of long-term debt and finance
  // leases, $832M of it due within a year beside that, and $558M of notes payable: DebtCurrent is
  // $1,390M. Read as one current portion, LongTermDebt "held" all $1,390M and the notes payable
  // went with it. 61 company-years at 14 filers; the lines sum to the filer's own whole-debt
  // total wherever that total counts short-term borrowings at all.
  const nonc = num(v[DEBT_PAIR.noncurrent]), total = num(v[DEBT_PAIR.total]);
  const curAll = num(v[DEBT_PAIR.current]), stb = num(v[DEBT_SHORT_TERM]);
  const twin = num(v[DEBT_LEASE_PAIR.noncurrent]), lCurOwn = num(v[DEBT_LEASE_PAIR.current]), lTotal = num(v[DEBT_LEASE_PAIR.total]);
  const ownPortion = num(v[DEBT_PAIR.currentPortion]);
  const leaseSplit = ownPortion == null && lCurOwn != null && lCurOwn > 0 && curAll != null && curAll > lCurOwn && stb != null && stb > 0 && sameLine(curAll, lCurOwn + stb);
  const curPortion = ownPortion ?? (leaseSplit ? lCurOwn : null);
  let cur = curPortion ?? curAll;
  if (curPortion != null && curAll != null && curAll > curPortion && stb != null && stb > 0 && (sameLine(curAll, curPortion + stb) || sameLine(curAll, stb))) cur = curAll;
  // DebtCurrent is current portion and short-term borrowings together: read, it has counted them.
  const shortCounted = cur != null && cur === curAll && (curPortion == null || curAll > curPortion);

  // Short-term borrowings beside the long-term lines. They are debt by definition; the one
  // question is whether a line already read holds them, or they hold a line already read.
  //   • Where the filer tags no current debt line at all (neither LongTermDebtCurrent nor
  //     DebtCurrent), they are its current borrowings and stand beside whatever long-term line it
  //     tags: 1,185 company-years. Where such a filer states a whole-debt total, that total is the
  //     long-term line plus the borrowings in 189 of the company-years that can tell the two apart
  //     and the long-term line alone in 31, where the "total" read is one that leaves commercial
  //     paper out (Honeywell: $29.0B of long-term debt, $5.9B of commercial paper beside it, a
  //     "total" of $28.7B). Not added to a total where they equal a current portion tagged under
  //     another name (the debt-and-lease family's current line, the maturity table's first step)
  //     or the total itself: that is one line under two tags. A current portion tagged at zero
  //     holds nothing, and is read as none (Motorola Solutions: $749M of borrowings beside it).
  //   • Beside a tagged current portion they are ambiguous: of 44 company-years in which a filer's
  //     own whole-debt total can say, the borrowings line holds the current portion in 16 and
  //     stands beside it in 28. Arithmetic settles the smaller ones: borrowings smaller than the
  //     current portion cannot hold it, and a current portion that equals LongTermDebt less the
  //     noncurrent line, or the maturity table's first step, is long-term debt alone and cannot
  //     hold them. Both true, they stand beside (American Electric Power's $1.5B, Chevron's $1.0B).
  //     Larger than the current portion they stay out unless the maturity table counts them
  //     (below): Walmart's $6.6B of short-term borrowings beside a $3.5B current portion is not
  //     read, and that record is $6.6B short.
  let beside = null, shortBeside = false;
  const noCurrentLine = cur == null || (cur === 0 && curAll == null); // a current portion tagged at zero holds nothing
  if (stb != null && stb > 0 && !shortCounted) {
    if (noCurrentLine) beside = stb;
    else if (!sameLine(stb, cur) && (curAll == null || curAll >= 0.99 * (cur + stb))) {
      const portionIsLongTerm = (nonc != null && total != null && decisive(total, nonc + cur, total, stb)) || (first != null && decisive(cur, first, cur, stb));
      if ((stb < cur && portionIsLongTerm) || shortTermBeside) { beside = stb; shortBeside = true; }
    }
  }
  const twice = (x) => x != null && x > 0 && stb != null && sameLine(stb, x);
  const besideTotal = beside != null && !twice(lCurOwn) && !twice(first) ? beside : null;
  if (noCurrentLine && besideTotal != null) shortBeside = true;

  // The pair. Where LongTermDebt is the total and already holds current maturities, only the rest
  // of the current line (the short-term borrowings beside them) is added to it. The current
  // portion of long-term debt is its own tag where the filer uses it; else the maturity table's
  // first step, where the current line is large enough to hold it (Crown Castle's table lists
  // $4.7B in its first year against $2.8B of current debt: not the same thing, and not used).
  // Every test that can speak is heard, and they must not disagree: United Parcel Service's
  // noncurrent line sits within $66M of its LongTermDebt while its maturity table equals that
  // figure to the dollar, and neither is believed over the other.
  let pair = null, pairBasis = "pair", said = null;
  if (nonc != null) pair = nonc + (cur || 0) + (beside || 0);
  else if (total != null && noCurrentLine) {
    if (besideTotal != null && !twice(total)) pair = total + besideTotal;
    else { pair = total; pairBasis = "total"; }
  } else if (total != null) {
    const portion = curPortion ?? (first != null && first > 0 && first <= cur * (1 + DEBT_NOTE_NOISE) ? first : null);
    const table = fullTable != null && first != null && portion != null && first >= 0.9 * portion ? fullTable : null;
    let held = 0;
    if (total > 0) {
      // [what the test sized, its verdict]: the whole current line against the balance sheet's
      // noncurrent line where no current-portion tag exists, then the current portion.
      const votes = [];
      if (curPortion == null) votes.push(["line", byNoncurrentLine(total, cur, twin)]);
      if (portion != null && portion > 0) {
        if (portion > total) votes.push(["portion", false]);
        else if (portion === total) votes.push(["portion", true]);
        else votes.push(["portion", byNoncurrentLine(total, portion, twin)], ["portion", byWitness(total, portion, { gross, table })]);
      }
      const yes = votes.filter((x) => x[1] === true), no = votes.filter((x) => x[1] === false);
      said = yes.length && !no.length ? true : no.length && !yes.length ? false : null;
      if (said === true) held = yes.some((x) => x[0] === "line") ? cur : Math.min(portion, cur);
      // The filer's settled convention, where this date's own figures say nothing: sized by the
      // current portion where one is known, else by what short-term borrowings leave of the
      // current line, else the whole of it.
      if (said == null && holdsCurrent === true) {
        if (portion != null) held = portion > 0 && portion <= total ? Math.min(portion, cur) : 0;
        else held = stb != null && stb > 0 && stb <= cur ? cur - stb : cur;
      }
    }
    pair = total + cur - held;
    if (held > 0 && held >= cur) pairBasis = "total";
    if (besideTotal != null) { pair += besideTotal; pairBasis = "pair"; }
  } else if (cur != null) pair = cur + (beside || 0);

  const sec = maxOf(...DEBT_SECURED.map((t) => num(v[t]))), uns = maxOf(...DEBT_UNSECURED.map((t) => num(v[t])));
  const split = sec != null || uns != null ? (sec || 0) + (uns || 0) : null;
  const agg = maxOf(...DEBT_AGGREGATES.map((t) => num(v[t])));

  // The same split under the debt-and-lease-obligations tags, the lines many balance sheets carry:
  // the part due after a year plus the part due within it, where the family's own total is not
  // tagged; where it is, it is among the aggregates and stands, with the short-term borrowings
  // beside it. Of 1,703 company-years that tag the two parts and no total, the filer's other
  // figures show the sum in 1,142 and are silent in 492. They cannot show the opposite: the
  // family holds finance leases the debt note's principal and maturity table leave out, so a
  // "noncurrent" tag that matches one of those is as often leases filling the gap (United
  // Airlines FY2024: $25.2B + $3.5B, the $28.7B it reports, beside $24.8B of principal). One
  // identity is exact: where the tag equals the plain noncurrent line plus the current part to
  // the dollar, the filer has tagged its total there (Chesapeake Utilities in each of eleven
  // years, United Parcel Service in two), and the current part is not added again.
  // Where the family's current tag is missing, the current debt line above stands in for it, so
  // a balance sheet tagged "long-term debt and lease obligations" plus "current debt" reads as
  // the two lines it is (Thermo Fisher: $35,852M + $3,533M). That stand-in is not made where the
  // filer tags a noncurrent line of the plain family or states a whole-debt total of its own. Of
  // the 108 company-years it reaches, a maturity table or gross principal equals the sum in 16
  // and the noncurrent tag alone in 14, and in those 14 the current line is short-term debt the
  // table never lists (Macy's, First Citizens, Accenture): no witness against it, so none is asked.
  // Where DebtCurrent is the family's current part plus short-term borrowings (above), the three
  // lines are the balance sheet's own and are summed whether or not a family total is tagged: that
  // total is the first two (Owens-Illinois FY2015: $5,345M + $68M = $5,413M tagged, $160M of
  // short-term loans beside it).
  const wholeTagged = DEBT_WHOLE.some((t) => num(v[t]) != null);
  let leasePair = null;
  if (twin != null && (lTotal == null || leaseSplit)) {
    if (lCurOwn != null) leasePair = twin + (nonc != null && toTheDollar(nonc + lCurOwn, twin) ? 0 : lCurOwn) + (leaseSplit ? stb : besideTotal || 0);
    else if (nonc == null && !wholeTagged && ((cur != null && cur > 0) || beside != null)) leasePair = twin + (cur || 0) + (beside || 0);
  }
  const leaseTotal = lTotal != null && besideTotal != null && !twice(lTotal) ? lTotal + besideTotal : null;

  let debt = null, basis = null;
  for (const [x, b] of [[pair, pairBasis], [split, "split"], [agg, "aggregate"], [leasePair, "leasePair"], [leaseTotal, "leaseTotal"]]) {
    if (x != null && (debt == null || x > debt)) { debt = x; basis = b; }
  }

  // Short-term borrowings larger than the current portion, where the filer's own maturity table
  // counts them: the table then equals the figure plus the borrowings, and not the figure alone
  // (CBRE: $5,121M of long-term debt and $2,465M of warehouse lines and commercial paper against a
  // $7,646M table).
  if (debt != null && debt > 0 && stb != null && stb > 0 && beside == null && !shortCounted && fullTable != null && decisive(debt + stb, fullTable, fullTable, stb)) {
    debt += stb; basis = "withShortTerm"; shortBeside = true;
  }

  // The debt note's own totals, where the chain reads nothing or well short of them: LongTermDebt
  // standing beside a noncurrent line, then the note's gross principal. LongTermDebt is not heard
  // where the filer's own figures speak against it: it stands above total liabilities; or a full
  // maturity table repeats the chain and not the total (Simmons First: a $335M table and
  // noncurrent line, $620M under LongTermDebt); or the table that sums to it opens on a first
  // year that is neither the current portion the balance sheet carries nor that portion plus the
  // difference. Willis Towers Watson's table lists interest with principal: $828M in its first
  // year against a $550M current portion, $9.7B in all against $6.3B on the balance sheet. That
  // table is then no witness either, and is not kept. A difference the filer tags as a line of
  // its own (a revolver, short-term borrowings) answers every objection but the wall.
  let ladderKept = ladder;
  if (nonc != null && total != null && total > 0) {
    const short = cur == null ? 1 / (1 + DEBT_NOTE_NOISE) : DEBT_NOTE_REPAIR;
    if (debt == null || debt < short * total) {
      const chain = nonc + (cur || 0), gap = total - chain;
      const about = (a, b) => a != null && Math.abs(a - b) <= Math.max(DEBT_NOTE_NOISE * Math.abs(b), 5e5);
      const named = gap > 0 && [...DEBT_AGGREGATES, ...DEBT_SINGLES].some((t) => { const x = num(v[t]); return x != null && x > 0 && about(x, gap); });
      const beyondWall = wallAt != null && wallAt > 0 && total > wallAt * DEBT_WALL_SLACK;
      const tableIsTotal = repeats(total, ladder);
      const tableIsChain = !tableIsTotal && repeats(chain, fullTable);
      const firstElsewhere = tableIsTotal && cur != null && first != null && !about(first, cur) && !about(first, cur + gap);
      if (!beyondWall && (named || !(tableIsChain || firstElsewhere))) { debt = total; basis = "total"; }
      else if (firstElsewhere && !named) ladderKept = null;
    }
  }
  if (gross != null && (!financial || repeats(gross, ladder)) && (debt == null || debt < DEBT_NOTE_REPAIR * gross)) { debt = gross; basis = "gross"; }

  // A lone instrument tag, where the filer tags nothing else. One the maturity table repeats is the
  // filer's debt whatever else is true of it (Highwoods Properties: $3,554M of notes and loans
  // payable, a $3,570M table); the rest pass the interest test, and are not read at all for a
  // bank, insurer, broker or REIT.
  if (debt == null) {
    const single = maxOf(...DEBT_SINGLES.map((t) => walled(num(v[t]))));
    const ie = num(interestExpense);
    const implied = ie != null && Math.abs(ie) >= 1e6 ? Math.abs(ie) / DEBT_LONE_TAG_RATE : null;
    if (single != null && (repeats(single, fullTable) || (!financial && !(implied != null && implied > DEBT_LONE_TAG_SHORTFALL * single)))) { debt = single; basis = "single"; }
  }

  return { debt, basis, gross, ladder: ladderKept, ladderSteps: ladderKept != null ? ladderSteps : null, ...(ladderKept != null ? { ladderRows: lad.rows } : {}), holdsCurrent: said, shortBeside };
}

// The wall for a balance date: total liabilities where the filer tags them, else total assets less
// stockholders' equity (which is every claim that is not the shareholders', so never less than the
// liabilities). Null where neither can be formed.
export function liabilitiesWall({ totalLiabilities = null, totalAssets = null, stockholdersEquity = null } = {}) {
  const tl = num(totalLiabilities);
  if (tl != null && tl > 0) return tl;
  const ta = num(totalAssets), eq = num(stockholdersEquity);
  return ta != null && ta > 0 && eq != null ? ta - eq : null;
}

// ---- a filer's years ----
// Each year is read on its own figures. One thing carries between years: how the filer uses
// LongTermDebt. Of 124 filers whose own figures settle the question in at least one year, 88 are
// settled "the total holds its current part" in every such year, 27 the other way in every one,
// and 9 both ways (Valero, Micron and DuPont change their tagging between years). So a filer
// settled "holds" in two or more years, and never the other way, is read the same in the years
// its figures say nothing: 37 company-years at 15 filers. Corpay's FY2021 and FY2022 maturity
// tables tie to its LongTermDebt alone, and its FY2023 to FY2025 filings tag no table, where the
// sum read $13.3B against $10.0B. The other convention needs no carrying, since it is what an
// unsettled year already reads.
//   years — { [fy]: { v, liabilities, interestExpense } }, financial as for debtAt.
// Returns { byYear: { [fy]: reading }, holdsCurrent } with holdsCurrent true where the filer's
// convention is settled that way.
export const DEBT_CONVENTION_YEARS = 2;
export function debtByYear(years, { financial = false } = {}) {
  const first = {};
  for (const fy of Object.keys(years || {})) first[fy] = debtAt(years[fy]?.v, { ...years[fy], financial });
  const said = Object.values(first).map((r) => r.holdsCurrent).filter((x) => x != null);
  const holdsCurrent = said.filter((x) => x === true).length >= DEBT_CONVENTION_YEARS && said.every((x) => x === true);
  if (!holdsCurrent) return { byYear: first, holdsCurrent: false };
  const byYear = {};
  for (const fy of Object.keys(first)) byYear[fy] = first[fy].holdsCurrent == null ? debtAt(years[fy]?.v, { ...years[fy], financial, holdsCurrent: true }) : first[fy];
  return { byYear, holdsCurrent: true };
}

// ---- the trailing balance date ----
// A 10-Q tags the balance sheet's own lines and few of the debt note's. So at a quarter's date:
//   • where the quarter tags none of it, the year's reading stands in whole (Caterpillar tags its
//     debt in the 10-K alone);
//   • the long-term lines (noncurrent, total, and the two of the debt-and-lease-obligations
//     family) are one group and the current lines another: a group the quarter tags any of is read
//     from the quarter alone, a group it tags none of from the fiscal year end behind it. A stale
//     LongTermDebt beside the quarter's own noncurrent line would be last year's debt counted
//     against this quarter's (Boeing: $45.9B on the quarter's own two lines, $54.1B with the year
//     end's total left in);
//   • short-term borrowings alone speak for the current group only where they were its whole
//     line at the year end (Johnson & Johnson's 10-Q tags its "loans and notes payable" that way,
//     and nothing else current). Elsewhere the year end's current portion still stands behind
//     them: CenterPoint's quarter tags borrowings of zero and no current portion at all;
//   • every other total falls back tag by tag to the year end, as each trailing balance line does,
//     except the two whole-debt totals where the quarter tags both groups itself, and the year
//     end's LongTermDebt beside a noncurrent line, which follows only where the year was read as
//     that total (Western Digital and Puma Biotechnology paid debt down inside the year);
//   • the note's witnesses (gross principal, the maturity table) are heard only at the quarter's
//     own date: a year-end principal set against a quarter's balance sheet would "repair" a
//     pay-down back to the old figure;
//   • what the year's own figures settled carries: a LongTermDebt that holds its current part, and
//     short-term borrowings that stand beside the current portion (CBRE, Hershey);
//   • where the year's figure is the note's gross principal and the quarter's lines read below
//     it, the year's figure stands in: those lines are the same short reading the year's witness
//     corrected (Cytokinetics: $999M of principal at the year end, $419M on the lines a quarter
//     tags). A quarter that reads above it stands on its own lines.
//   atDate    — { tagName: value } tagged at the trailing date itself.
//   atYearEnd — the same at the fiscal year end behind it.
//   year      — that year's reading (debtAt's result), or null.
// Returns a reading shaped like debtAt's, with standIn: true where the year's reading stands in.
const WITNESS_TAGS = new Set([DEBT_GROSS, ...DEBT_LADDER, ...DEBT_LADDER_ROLLING]);
const LONG_LINES = [DEBT_PAIR.noncurrent, DEBT_PAIR.total, DEBT_LEASE_PAIR.noncurrent, DEBT_LEASE_PAIR.total];
const PORTION_LINES = [DEBT_PAIR.currentPortion, DEBT_PAIR.current, DEBT_LEASE_PAIR.current];
const CURRENT_LINES = [...PORTION_LINES, DEBT_SHORT_TERM];
export function trailingDebt({ atDate = {}, atYearEnd = {}, year = null, liabilities = null, interestExpense = null, holdsCurrent = null, financial = false } = {}) {
  const at = (t) => num(atDate?.[t]), behind = (t) => num(atYearEnd?.[t]);
  const standIn = year ? { ...year, standIn: true } : { debt: null, basis: null, gross: null, ladder: null, ladderSteps: null, holdsCurrent: null, shortBeside: false, standIn: true };
  if (!DEBT_TAGS.some((t) => at(t) != null)) return standIn;
  const ownLong = LONG_LINES.some((t) => at(t) != null);
  const stbBehind = behind(DEBT_SHORT_TERM);
  const shortIsTheLine = !PORTION_LINES.some((t) => behind(t) != null) || (stbBehind != null && PORTION_LINES.some((t) => behind(t) != null && sameLine(behind(t), stbBehind)));
  const ownCurrent = PORTION_LINES.some((t) => at(t) != null) || (at(DEBT_SHORT_TERM) != null && shortIsTheLine);
  const v = {};
  for (const t of DEBT_TAGS) {
    let x = at(t);
    if (x == null && !WITNESS_TAGS.has(t)) {
      const superseded = LONG_LINES.includes(t) ? ownLong : CURRENT_LINES.includes(t) ? ownCurrent : DEBT_WHOLE.includes(t) ? ownLong && ownCurrent : false;
      if (!superseded) x = behind(t);
    }
    if (x != null) v[t] = x;
  }
  // The year end's LongTermDebt beside a noncurrent line is the note's total, not a balance sheet
  // line. It follows a later date only where the year's own reading was that total: the lines
  // read short of it then and still do. Where the year's lines stood on their own, a quarter that
  // reads below the old total has paid debt down (Western Digital: $1,052M at the year end, all
  // current; $789M on the 10-Q's current line a quarter later, which the old total would have
  // "repaired" back to $1,052M).
  if (at(DEBT_PAIR.total) == null && v[DEBT_PAIR.noncurrent] != null && year?.basis !== "total") delete v[DEBT_PAIR.total];
  const q = debtAt(v, { liabilities, interestExpense, financial, holdsCurrent: holdsCurrent === true || year?.holdsCurrent === true ? true : null, shortTermBeside: year?.shortBeside === true });
  if (q.debt == null) {
    // The year's lone instrument tag, filed at zero at this date, is a line repaid: no figure, and
    // not last year's (Teradyne: $200M of short-term borrowings at the year end, zero a quarter on).
    // Only that tag's own zero says so: M/I Homes' unused credit line is filed at zero in every
    // period beside the $52M note its 10-Q does not tag, and the year's figure stands in there.
    const zeroed = year?.basis === "single" && DEBT_SINGLES.some((t) => at(t) === 0 && behind(t) > 0) && !DEBT_SINGLES.some((t) => num(v[t]) > 0);
    return zeroed ? { ...q, standIn: false } : standIn;
  }
  if (year?.debt != null && year.basis === "gross" && q.basis !== "gross" && q.debt < year.debt) return standIn;
  return { ...q, standIn: false };
}

// ---- the maturity table, year by year ----
// The company's own tagged table as the schedule the page draws. Of 1,433 tagged tables on
// 2026-12-22, 925 tag all six steps and 235 all but the last; 791 of those 1,160 sum to within 2%
// of the debt line and 1,000 to within 10%. A table stands where:
//   • all five years are tagged, and it sums to no more than 1.3 times the debt; with the later
//     years tagged too it must also reach half of it. Under that it is one borrower inside the
//     group (Realty Income's mortgages) or a slip of units (GCI Liberty's $0.7M against $983M);
//   • or steps are untagged, and what is tagged comes to the debt within 5%: the rest is nothing due.
// Years are the twelve months after the balance date, named for the year each ends in.
export const DEBT_TABLE_CEILING = 1.3;
export const DEBT_TABLE_FLOOR = 0.5;
export const DEBT_TABLE_TIES = 0.05;
export function debtSchedule(reading, asOf) {
  const rows = reading?.ladderRows, debt = num(reading?.debt);
  if (!rows || !asOf || !(debt > 0)) return null;
  const sum = rows.reduce((a, x) => a + (x || 0), 0);
  if (!(sum > 0) || sum > DEBT_TABLE_CEILING * debt || rows.some((x) => x < 0)) return null;
  const ties = [debt, num(reading.gross)].some((d) => d > 0 && Math.abs(sum - d) <= DEBT_TABLE_TIES * d);
  const five = rows.slice(0, 5).every((x) => x != null);
  if (!ties && (!five || (rows[5] != null && sum < DEBT_TABLE_FLOOR * debt))) return null;
  const end = Number(asOf.slice(0, 4));
  return {
    schedule: rows.slice(0, 5).map((x, i) => ({ year: end + 1 + i, amount: x || 0 })),
    thereafter: rows[5] ?? (ties ? 0 : null), fiveYearOnly: rows[5] == null && !ties,
    total: sum, dueNextYear: rows[0] || 0, asOf,
  };
}

// ---- the debt wall's date ----
// The maturity schedule read from the 10-K's debt note (scripts/debtMaturity.mjs) is reconciled to
// one balance sheet: the one in the filing it was read from. The record beside it moves to a new
// fiscal year as soon as the new 10-K's figures are in SEC's data, which can be weeks before the
// filing's text is read again. Until then the schedule is last year's: its first year is over, and
// set against this year's cash, earnings and debt it describes neither. Western Digital's FY2025
// schedule ($4.2B due over five years) stood beside FY2026's $1.05B of debt and held the whole
// record back as a misparse. 39 of 454 schedules were a year behind their record on 2026-12-18;
// 413 match their record's year end, one is a year ahead of it and one carries no date.
// True when the schedule belongs to the record's own balance date (within a 53-week year's drift).
export function debtWallIsCurrent(wall, company) {
  if (!wall?.asOf || !company?.periodEnd) return true; // undated: nothing to compare, as before
  const gap = Math.abs(new Date(`${company.periodEnd}T00:00:00Z`) - new Date(`${wall.asOf}T00:00:00Z`)) / 86400000;
  return gap <= 14;
}

// A schedule read from the filing's text in the wrong unit: the table says "in thousands" and the
// figures were taken as millions, or the reverse. Plexus's FY2026 schedule read $159.0B and $50.0B
// against $209M of debt on its balance sheet, a thousandfold exactly, and the audit held the whole
// record back as "the wrong table". Within a factor of two of a thousandfold either way is a unit
// slip, not a different table: the 450 current schedules beside a debt line on 2026-12-18 run from
// 1/228 of it (American Healthcare REIT, a partial table) to 2.2 times it, none near a thousandfold.
export function debtWallUnitSlip(wall, company) {
  const debt = company?.lines?.totalDebt, total = wall?.total;
  if (!(debt > 0) || !(total > 0)) return false;
  const r = total / debt;
  return (r >= 500 && r <= 2000) || (r >= 1 / 2000 && r <= 1 / 500);
}

// The schedule the page renders: the record's own year's, in the record's unit.
export function debtWallShown(wall, company) {
  return !!wall && debtWallIsCurrent(wall, company) && !debtWallUnitSlip(wall, company);
}
