// Which section of the company page each scorecard block belongs to. Kept apart from
// scorecardRead.mjs so a plain test can hold every heading the desks write to this table: a new
// block with no home would otherwise land in "Returns" unannounced.
export const SCORECARD_PART = {
  "Is it a good business?": "returns",
  "The allowed return, earned and credited": "returns",
  "The promise and the pay packet": "returns",
  "The reserves, and what it costs to keep them": "returns",
  "Will it survive?": "strength",
  "Is it sound?": "strength",
  "The franchise and the credit cycle": "strength",
  "The float and book value": "strength",
  "The float": "strength",
  "The cost and the reserves": "strength",
  "The reserves": "strength",
  "The claims and the reserves": "strength",
  "The invested base and the regulatory ledger": "strength",
  "How is the cash used?": "capital",
};

// The durability facts, each sent to the one section that asks its question. The share count and
// the dividend are the capital section's own rows, so they are dropped where it renders; a profit in
// every year is Graham's earnings-stability test, so it is dropped where that test has an answer.
export function placeFacts(facts, { capital = false, graham = null } = {}) {
  const out = { returns: [], capital: [], management: [] };
  const stability = (graham?.tests || []).some((t) => t.name === "Earnings stability" && t.status !== "na");
  for (const f of facts || []) {
    if (f.label === "Share count" || f.label === "Dividend record") { if (!capital) out.capital.push(f); }
    else if (f.label === "How management talks about it") out.management.push(f);
    else if (f.label === "Profitable years" && stability) continue;
    else out.returns.push(f);
  }
  return out;
}
