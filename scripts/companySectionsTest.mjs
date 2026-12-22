// The company page's eight sections: every scorecard block has a home, no figure is sent to two, and
// the debt and lease schedules share an axis only where their years are the same years.
import assert from "node:assert/strict";
import fs from "node:fs";
import { SCORECARD_PART, placeFacts } from "../src/lib/scorecardParts.mjs";
import { COMPANY_SECTIONS } from "../src/lib/companySections.mjs";
import { fixedClaims } from "../src/lib/fixedClaims.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };

ok("every heading the desks write has a section", () => {
  for (const f of fs.readdirSync(new URL("../src/lib/", import.meta.url)).filter((x) => x.endsWith(".mjs")))
    for (const m of read(`src/lib/${f}`).matchAll(/\{\s*heading: "([^"]+)"/g)) assert.ok(SCORECARD_PART[m[1]], `${f}: "${m[1]}" has no section`);
});
ok("the page renders the listed sections, in the listed order", () => {
  const ids = [...read("src/components/CompanySections.astro").matchAll(/<Act id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, COMPANY_SECTIONS.map(([id]) => id));
  assert.equal(ids.length, 8);
});
ok("every anchor linked to exists on the page", () => {
  const page = read("src/components/CompanySections.astro") + read("src/pages/c/[ticker].astro");
  const links = [...read("src/components/SiteSearch.astro").matchAll(/"((?:sec|act)-[a-z]+)"/g), ...read("src/components/PriceBar.astro").matchAll(/#((?:sec|act)-[a-z]+)/g)];
  assert.ok(links.length > 10);
  for (const m of links) assert.ok(page.includes(`id="${m[1]}"`), `#${m[1]} is linked and not on the page`);
});

const facts = ["Profitable years", "Operating margin", "Share count", "Dividend record", "How management talks about it"].map((label) => ({ label }));
const labels = (xs) => xs.map((f) => f.label);
ok("a fact another block states is dropped, and kept where that block is absent", () => {
  const graham = { tests: [{ name: "Earnings stability", status: "pass" }] };
  const a = placeFacts(facts, { capital: true, graham });
  assert.deepEqual([labels(a.returns), labels(a.capital), labels(a.management)], [["Operating margin"], [], ["How management talks about it"]]);
  const b = placeFacts(facts, { capital: false, graham: null });
  assert.deepEqual([labels(b.returns), labels(b.capital)], [["Profitable years", "Operating margin"], ["Share count", "Dividend record"]]);
});

const M = 1e6;
const co = (over = {}) => ({
  periodEnd: "2026-01-31", lines: { totalDebt: 2000 * M, totalAssets: 20000 * M, operatingLeaseAsset: 900 * M },
  leases: { asOf: "2026-01-31", operating: { schedule: [200, 190, 180, 170, 160].map((x) => x * M), after: 300 * M, undiscounted: 1200 * M, imputed: 200 * M, liability: 1000 * M } },
  ...over,
});
const wall = (over = {}) => ({ asOf: "2026-01-31", schedule: [2027, 2028, 2029, 2030, 2031].map((year) => ({ year, amount: 100 * M })), thereafter: 1500 * M, total: 2000 * M, ...over });
ok("two notes of one date share an axis, named as the debt note names it", () => {
  const c = fixedClaims(co(), wall());
  assert.equal(c.ladders.length, 1);
  const [l] = c.ladders;
  assert.deepEqual(l.years[0], { year: 2027, debt: 100 * M, op: 200 * M, fin: 0, total: 300 * M });
  assert.equal(l.later.total, 1800 * M);
  assert.deepEqual(l.kinds, ["debt", "op"]);
  const drawn = l.years.reduce((a, y) => a + y.total, 0) + l.later.total;
  assert.equal(drawn, c.debt.total + c.leases.totalPayments);
});
ok("schedules of different length keep their own axes", () => {
  const w = wall({ schedule: [2026, 2027, 2028, 2029, 2030, 2031].map((year) => ({ year, amount: 100 * M })) });
  assert.equal(fixedClaims(co(), w).ladders.length, 2);
});
ok("a sliver of leases, a stale wall, and nothing at all", () => {
  assert.equal(fixedClaims(co({ lines: { totalDebt: 90000 * M, totalAssets: 200000 * M, operatingLeaseAsset: 900 * M } }), wall()).leases, null);
  assert.equal(fixedClaims(co(), wall({ asOf: "2025-01-31" })).debt, null);
  assert.equal(fixedClaims({ lines: {} }, null), null);
});
console.log(`companySectionsTest: ${n} checks passed`);
