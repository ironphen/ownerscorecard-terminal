// localBond.mjs — the risk-free yardstick the full model sets the required return against: the
// record's own currency's 10-year government bond (Ryan's ruling, Dec 18 2026: yen and euro records
// use their local 10-year; the US Treasury is shown beside it; the reverse read keeps the one US
// yardstick). Euro records use the German Bund, the euro area's risk-free benchmark (the OECD's
// euro-area series on FRED lags most of a year). Pound, franc, krona and krone records use their own
// government's 10-year where rates.json carries it. Any other currency falls back to the Treasury,
// labelled so.
const NAMES = { JPY: "10-year JGB", EUR: "10-year Bund", GBP: "10-year gilt", CHF: "10-year Swiss Confederation bond", SEK: "10-year Swedish government bond", DKK: "10-year Danish government bond" };
const SHORT = { JPY: "JGB", EUR: "Bund", GBP: "Gilt", CHF: "Swiss bond", SEK: "Swedish bond", DKK: "Danish bond" };
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null);

export function localBond(ccy, rates = {}) {
  const treasury = rates?.tenYear != null ? rates.tenYear / 100 : null;
  const local = ccy === "JPY" && rates?.jp10y != null ? { y: rates.jp10y, asOf: rates.jp10yAsOf }
    : ccy && ccy !== "USD" && rates?.bonds?.[ccy]?.y != null ? rates.bonds[ccy] : null;
  if (local) {
    return {
      bond: local.y / 100, name: NAMES[ccy] || `${ccy} 10-year`, short: SHORT[ccy] || `${ccy} bond`, asOf: fmtDate(local.asOf), local: true, treasury,
      note: treasury != null ? `The 10-year Treasury yielded ${(treasury * 100).toFixed(2)}% beside it.` : null,
    };
  }
  return {
    bond: treasury, name: "10-year Treasury", short: "Treasury", asOf: fmtDate(rates?.asOf), local: false, treasury,
    note: ccy && ccy !== "USD" ? `No ${ccy} 10-year yield is on file; the Treasury stands in.` : null,
  };
}
