// bellwethers.mjs — the mega-caps auditIntegrity requires in every refresh.
//
// Bellwethers that must always be present with a plausible, recent top line. Deliberately a spread
// across sectors and pools — and INCLUDING the names that broke in 2026-07 (XOM, MS, GS, MUFG, SMFG,
// MFG) so the exact regressions can never recur unseen. A name here going missing or hollow FAILS.
// Its own module so the audit's tests can build a pool that satisfies it.
export const ANCHORS = {
  US: ["AAPL", "MSFT", "GOOGL", "AMZN", "XOM", "CVX", "JPM", "BAC", "GS", "MS", "JNJ", "MRK", "PG", "KO", "WMT", "COST", "HD", "CAT", "BA", "MMC", "FI", "V", "MA"],
  ADR: ["TSM", "ASML", "NVO", "SAP", "AZN", "SHEL", "TM", "SONY", "HSBC", "MUFG", "SMFG", "MFG", "TTE", "UL"],
  JP: ["7203", "6758", "6861", "8035", "7974", "9432", "6098", "6501"], // non-financials only (banks are held back)
  EU: ["MC", "OR", "RMS", "DGE", "CPR"],
};
