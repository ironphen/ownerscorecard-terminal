// Offline test for the EU (ESEF) fetcher's parsing (scripts/fetchEuFundamentals.mjs): fiscal-year
// normalisation, annual-vs-interim filtering, the segment-axis rejection, and the operating-income
// derivation. No network. Run with `npm test`.
import { readFileSync } from "node:fs";
import { parseFacts, fyOf, annualDays, deriveOpInc, CONCEPT_LINE, unstableDerivedShareYears, fetchEntity, buildRecord, settleFetch, departsFrom, fetchAll, getJSON, askOrder, composePool, FETCH_FAILED } from "./fetchEuFundamentals.mjs";
import { quarantine } from "./quarantine.mjs";

let pass = 0, fail = 0;
const check = (name, cond, got) => { const ok = !!cond; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : " -> " + JSON.stringify(got))); ok ? pass++ : fail++; };
// A real-pool canary names one EU company: in quarantine mode (collectQuarantine, before the EU
// refresh's gate steps) its failure holds that company at its published record instead of blocking
// the whole EU refresh. The test step then runs this file strictly. See quarantine.mjs.
const canary = (ticker, name, cond, got) => {
  if (!cond && quarantine({ pool: "EU", ticker, gate: "euTest", reason: `${name} -> ${JSON.stringify(got)}` })) { console.log("held " + name); return; }
  check(name, cond, got);
};

// ---- fyOf: the fiscal year a period closes in, with the Jan-1-is-prior-year-end convention ----
check("duration ending Dec 31 → that year", fyOf("2024-01-01T00:00:00/2024-12-31T00:00:00").fy === 2024);
check("duration ending Jan 1 → the prior year (== prior Dec 31)", fyOf("2024-01-01T00:00:00/2025-01-01T00:00:00").fy === 2024);
check("instant at Jan 1 → the prior year-end", fyOf("2025-01-01T00:00:00").fy === 2024);
check("instant at Dec 31 → that year", fyOf("2024-12-31T00:00:00").fy === 2024);
check("June year-end duration → the calendar year it ends in", fyOf("2024-07-01T00:00:00/2025-06-30T00:00:00").fy === 2025);
check("fyOf flags flow vs instant", fyOf("2024-01-01/2025-01-01").isFlow === true && fyOf("2025-01-01").isFlow === false);

// ---- annualDays: only a full-year duration counts ----
check("a full year is ~365 days (366 in a leap year)", [365, 366].includes(Math.round(annualDays("2024-01-01T00:00:00/2025-01-01T00:00:00"))));
check("a quarter is ~92 days", Math.round(annualDays("2024-10-01T00:00:00/2025-01-01T00:00:00")) === 92);
check("an instant has 0 duration", annualDays("2024-12-31T00:00:00") === 0);

// ---- deriveOpInc: reported wins; else pre-tax + interest ≈ EBIT ----
check("reported operating income is returned untouched", deriveOpInc(500, 1000, 300, 100, 50) === 500);
check("derives EBIT from net income + tax + interest when op is null", deriveOpInc(null, 1000, 300, 100, 50) === 450);
check("no derivation without net income + tax", deriveOpInc(null, 1000, 300, null, 50) === null);
check("negative interest (income) is not added into the EBIT proxy", deriveOpInc(null, 1000, 300, 100, -20) === 400);

// ---- parseFacts: consolidated annual facts only ----
const json = { facts: {
  a: { value: "1000000000", dimensions: { concept: "ifrs-full:Revenue", entity: "e", period: "2024-01-01T00:00:00/2025-01-01T00:00:00", unit: "iso4217:EUR" } },
  b: { value: "5000000000", dimensions: { concept: "ifrs-full:Revenue", entity: "e", period: "2024-01-01T00:00:00/2025-01-01T00:00:00", unit: "iso4217:EUR", "ifrs-full:OperatingSegmentsAxis": "seg1" } }, // segment axis → excluded
  c: { value: "200000000", dimensions: { concept: "ifrs-full:Assets", entity: "e", period: "2025-01-01T00:00:00", unit: "iso4217:EUR" } }, // instant, Jan-1 2025 → FY2024
  d: { value: "50000000", dimensions: { concept: "ifrs-full:Revenue", entity: "e", period: "2024-10-01T00:00:00/2025-01-01T00:00:00", unit: "iso4217:EUR" } }, // quarter → excluded
  e: { value: "<p>note text</p>", dimensions: { concept: "ifrs-full:DescriptionOfAccountingPolicy", entity: "e", period: "2024-01-01T00:00:00/2025-01-01T00:00:00" } }, // text, no unit → excluded
} };
const { byFy, currency } = parseFacts(json, CONCEPT_LINE);
check("annual consolidated revenue is taken (not the segment, not the quarter)", byFy[2024]?.revenue === 1000000000, byFy[2024]);
check("a Jan-1 instant lands on the prior fiscal year", byFy[2024]?.totalAssets === 200000000, byFy[2024]);
check("currency detected from the money units", currency === "EUR", currency);
check("no spurious years from the quarter or the text fact", Object.keys(byFy).join(",") === "2024", Object.keys(byFy));

// ---- unstableDerivedShareYears: withhold a DERIVED share count that swings against its own series ----
// Telefónica's real pattern: a stable ~5–6.5bn derived across years, then a −€49M loss year whose
// hybrid-adjusted EPS derives 817M — a 7× outlier that must be withheld, not priced on.
const tef = [
  { fy: 2021, shares: 6072000000, derived: true },
  { fy: 2022, shares: 6487000000, derived: true },
  { fy: 2023, shares: 4460000000, derived: true },
  { fy: 2024, shares: 817000000, derived: true },
];
const tefBad = unstableDerivedShareYears(tef);
check("the 817M hybrid-broken derivation is flagged for withholding", tefBad.has(2024), [...tefBad]);
check("the stable ~5–6bn derived years are kept", !tefBad.has(2021) && !tefBad.has(2022) && !tefBad.has(2023), [...tefBad]);

// A filer whose EPS is struck on net income derives a stable count — nothing is withheld.
const stable = [
  { fy: 2022, shares: 505000000, derived: true },
  { fy: 2023, shares: 500000000, derived: true },
  { fy: 2024, shares: 495000000, derived: true },
];
check("a stable derived series withholds nothing", unstableDerivedShareYears(stable).size === 0);

// A directly-tagged count is never second-guessed, even if it is an outlier (a real split/consolidation).
const tagged = [
  { fy: 2022, shares: 6000000000, derived: false },
  { fy: 2023, shares: 6000000000, derived: false },
  { fy: 2024, shares: 800000000, derived: false }, // directly tagged: trusted as filed
];
check("a directly-tagged outlier is trusted, not withheld", unstableDerivedShareYears(tagged).size === 0);

// Too little data to judge stability → withhold nothing (never invent a reason to blank a lone year).
check("a single year cannot be judged unstable", unstableDerivedShareYears([{ fy: 2024, shares: 817000000, derived: true }]).size === 0);

// ---- a filing that fails to download never quietly shortens a record ----
// The fetcher used to skip a filing it could not download and build the record from the rest. On
// 2026-12-18 a slow source timed out a handful of downloads, and six companies came back one or two
// fiscal years behind their published records, each reported as fetched. The source here is a fake:
// one annual report a year, each carrying its own year and the year before as comparatives.
{
  const U = { ticker: "TST", name: "Test SE", lei: "TESTLEI0000000000001", sic: "3570", country: "FR" };
  const flow = (concept, fy, v) => ({ value: String(v), dimensions: { concept: `ifrs-full:${concept}`, entity: "e", period: `${fy}-01-01T00:00:00/${fy + 1}-01-01T00:00:00`, unit: "iso4217:EUR" } });
  const instant = (concept, fy, v) => ({ value: String(v), dimensions: { concept: `ifrs-full:${concept}`, entity: "e", period: `${fy + 1}-01-01T00:00:00`, unit: "iso4217:EUR" } });
  // `detail`: capex is tagged for the report's own year only (no comparative column), so that year's
  // capex is something only that one filing carries. `restated`: each report restates the revenue of
  // the year before it (+7 on what that year's own report said). `pounds`: the years that report in
  // GBP; the rest report in EUR.
  const report = (fy, { detail = false, restated = false, pounds = [] } = {}) => {
    const money = (f) => (pounds.includes(fy) ? { ...f, dimensions: { ...f.dimensions, unit: "iso4217:GBP" } } : f);
    return { facts: {
      r1: money(flow("Revenue", fy, 1e9 + fy)), r0: money(flow("Revenue", fy - 1, 1e9 + fy - 1 + (restated ? 7 : 0))),
      n1: money(flow("ProfitLossAttributableToOwnersOfParent", fy, 1e8 + fy)), n0: money(flow("ProfitLossAttributableToOwnersOfParent", fy - 1, 1e8 + fy - 1)),
      a1: money(instant("Assets", fy, 5e9 + fy)), a0: money(instant("Assets", fy - 1, 5e9 + fy - 1)),
      ...(detail ? { c1: money(flow("PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", fy, 5e7 + fy)) } : {}),
    } };
  };
  const pull = (years, { fail = [], gone = [], index = "ok", ...shape } = {}) => fetchEntity(U, { throttleMs: 0, fetchJson: async (url) => {
    if (url.includes("/api/entities/")) return index === "fail" ? FETCH_FAILED : { data: index === "empty" ? [] : years.map((y) => ({ attributes: { json_url: `/f/${y}.json`, period_end: `${y}-12-31` } })) };
    const y = Number(url.match(/\/f\/(\d{4})\.json/)[1]);
    return fail.includes(y) ? FETCH_FAILED : gone.includes(y) ? null : report(y, shape);
  } });
  const YEARS = [2023, 2024, 2025];

  let e = await pull(YEARS);
  const onFile = settleFetch(U, e, undefined).rec;
  check("a complete fetch builds the record: every filing, the newest year at its head", e.incomplete.length === 0 && onFile?.fy === 2025 && onFile.history.map((h) => h.fy).join() === "2022,2023,2024,2025", onFile);

  // The newest filing times out. Built from the rest, the record would go back a year.
  e = await pull(YEARS, { fail: [2025] });
  check("a failed download is reported by the fetch, not skipped", e.incomplete.join() === "its 2025-12-31 filing" && buildRecord(U, e).fy === 2024, e.incomplete);
  let s = settleFetch(U, e, onFile);
  check("…and a record that would go back a year is not used", !s.rec && s.incomplete === true && /could not download its 2025-12-31 filing: its latest year would go back from FY2025 to FY2024/.test(s.why), s);

  // The oldest filing times out: the year only its comparatives carried drops out of the history.
  s = settleFetch(U, await pull(YEARS, { fail: [2023] }), onFile);
  check("a record that would lose a year of history is not used", !s.rec && s.incomplete && /FY2022 would drop out of its history/.test(s.why), s);

  // A middle filing times out. The next report's comparatives still cover its year…
  s = settleFetch(U, await pull(YEARS, { fail: [2024] }), onFile);
  check("a gap the other filings fill exactly as the record on file has it is used", s.rec?.fy === 2025 && /could not download its 2024-12-31 filing; the rest agrees with the record on file/.test(s.note || "") && JSON.stringify(s.rec.history) === JSON.stringify(onFile.history), s);
  // …unless that filing carried something its successor's comparatives do not…
  const detailed = settleFetch(U, await pull(YEARS, { detail: true }), undefined).rec;
  s = settleFetch(U, await pull(YEARS, { fail: [2024], detail: true }), detailed);
  check("a gap that would blank one line of one year is not used", !s.rec && s.incomplete && /FY2024 would lose its capex/.test(s.why), s);
  // …or had restated the year before it: without it that year reverts to what was first reported,
  // with nothing missing to show for it.
  const restatedOnFile = settleFetch(U, await pull(YEARS, { restated: true }), undefined).rec;
  const fy2023 = (r) => r.history.find((h) => h.fy === 2023).lines.revenue;
  e = await pull(YEARS, { fail: [2024], restated: true });
  s = settleFetch(U, e, restatedOnFile);
  check("a gap that would undo a restatement is not used", fy2023(restatedOnFile) === 1e9 + 2023 + 7 && fy2023(buildRecord(U, e)) === 1e9 + 2023 && !s.rec && s.incomplete && /FY2023 revenue would change from 1000002030 to 1000002023/.test(s.why), s);
  // …or tipped the record's currency, which is the one most of its filings report in. Two pound
  // filings then two euro ones: a tie, so the record on file says the older currency, GBP. One of
  // the pound filings fails, the euro ones outnumber what is left, and no figure differs.
  {
    const four = [2022, 2023, 2024, 2025], shape = { pounds: [2022, 2023] };
    const tied = settleFetch(U, await pull(four, shape), undefined).rec;
    const flipped = await pull(four, { ...shape, fail: [2023] });
    const t = settleFetch(U, flipped, tied);
    check("a gap that would flip the record's currency is not used", tied.currency === "GBP" && buildRecord(U, flipped).currency === "EUR" && !t.rec && t.incomplete && /its currency would change from GBP to EUR/.test(t.why), t);
  }

  // A filing that has never been readable left the same hole in the record on file, so nothing is
  // lost by building around it again — one permanently broken file must not freeze its company.
  const around = buildRecord(U, await pull(YEARS, { fail: [2023] }));
  s = settleFetch(U, await pull([...YEARS, 2026], { fail: [2023] }), around);
  check("a filing that was never readable does not hold back a new year", s.rec?.fy === 2026 && !!s.note && !s.incomplete, s);

  // A name with no record on file has nothing to be checked against: it waits for a complete fetch.
  s = settleFetch(U, await pull(YEARS, { fail: [2025] }), undefined);
  check("a new name is not added from an incomplete fetch", !s.rec && s.incomplete && /no record on file/.test(s.why), s);

  // The index itself fails: nothing is known today, and it is counted as an incomplete download.
  e = await pull(YEARS, { index: "fail" });
  s = settleFetch(U, e, onFile);
  check("a failed index download is incomplete too, and the record on file stands", e.incomplete.join() === "its filing index" && !s.rec && s.incomplete && /nothing else resolved/.test(s.why), s);

  // What has not changed: a filing the server says is not there is skipped, an entity with no
  // filings resolves nothing, and a record below the quality floor is withheld.
  e = await pull(YEARS, { gone: [2025] });
  s = settleFetch(U, e, undefined);
  check("a filing the server says is not there is skipped, as before", e.incomplete.length === 0 && s.rec?.fy === 2024 && !s.note, s);
  e = await pull(YEARS, { index: "empty" });
  s = settleFetch(U, e, onFile);
  check("an entity with no filings resolves nothing, as before", e === null && !s.rec && !s.incomplete && s.why === "no ESEF filings/facts resolved", s);
  s = settleFetch(U, { merged: { 2025: { totalAssets: 5e9 } }, units: {}, currency: "EUR", anchorFy: 2025, anchorEnd: "2025-12-31", sourceUrl: null, incomplete: [] }, onFile);
  check("a record below the quality floor is withheld, as before", !s.rec && s.floor === true && !s.incomplete, s);

  // departsFrom on its own: the rebuilt record may add to the record on file and nothing else.
  const row = (fy, lines) => ({ fy, lines: { revenue: 100 + fy, netIncome: 10 + fy, ...lines } });
  const rec = (fys, edit = (r) => r) => ({ fy: fys[fys.length - 1], currency: "EUR", history: fys.map((fy) => edit(row(fy, {}))) });
  const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  check("an identical record departs nowhere", departsFrom(rec([2023, 2024, 2025]), rec([2023, 2024, 2025])) === null);
  check("a new year is an addition, and so is a line the record on file lacks", departsFrom(rec([2023, 2024, 2025, 2026], (r) => ({ ...r, lines: { ...r.lines, capex: 5 } })), rec([2023, 2024, 2025])) === null);
  check("a figure that differs is a departure", /FY2024 revenue would change from 2124 to 2125/.test(departsFrom(rec([2023, 2024, 2025], (r) => (r.fy === 2024 ? { ...r, lines: { ...r.lines, revenue: 2125 } } : r)), rec([2023, 2024, 2025])) || ""));
  check("a line that was blank on file may stay blank", departsFrom(rec([2024, 2025], (r) => ({ ...r, lines: { ...r.lines, capex: null } })), rec([2024, 2025], (r) => ({ ...r, lines: { ...r.lines, capex: null } }))) === null);
  check("a year that rolls off a full window is not a departure", departsFrom(rec(span(2016, 2026)), rec(span(2015, 2025))) === null && rec(span(2016, 2026)).history.length === 11);
  check("…but a year missing from a window that is not full is", /FY2015 would drop out/.test(departsFrom(rec(span(2016, 2025)), rec(span(2015, 2025))) || ""));
  check("a record with no headline year departs at once", /go back from FY2025 to FYnone/.test(departsFrom({ fy: null, history: [] }, rec([2025])) || ""));
  check("the record on file as it is read back (blank lines dropped) compares equal to itself rebuilt", departsFrom(onFile, JSON.parse(JSON.stringify(onFile, (k, v) => (v === null ? undefined : v)))) === null);

  // ---- a retry asks the source only for what failed, and builds the same record ----
  {
    // One filing fails on the first pass and is there on the second. `asked` counts every request.
    const asked = [];
    let down = [2024];
    const source = async (url) => {
      asked.push(url);
      if (url.includes("/api/entities/")) return { data: YEARS.map((y) => ({ attributes: { json_url: `/f/${y}.json`, period_end: `${y}-12-31` } })) };
      const y = Number(url.match(/\/f\/(\d{4})\.json/)[1]);
      return down.includes(y) ? FETCH_FAILED : report(y, { restated: true });
    };
    const seen = new Map();
    const first = await fetchEntity(U, { throttleMs: 0, fetchJson: source, seen });
    const before = asked.length;
    down = [];
    const second = await fetchEntity(U, { throttleMs: 0, fetchJson: source, seen });
    const whole = buildRecord(U, await pull(YEARS, { restated: true }));
    check("the first pass reports the failed download and remembers the rest", first.incomplete.join() === "its 2024-12-31 filing" && before === 4, { incomplete: first.incomplete, asked });
    check("the retry asks only for the filing that failed", asked.length === before + 1 && /\/f\/2024\.json$/.test(asked[before]) && second.incomplete.length === 0, asked.slice(before));
    // The filing that arrives late is still merged in its place: the 2025 report's restatement of
    // 2024 wins over the 2024 report's own figure, exactly as when all three arrive in order.
    check("…and the record it builds is the one a single complete pass builds", JSON.stringify(buildRecord(U, second)) === JSON.stringify(whole) && whole.history.find((h) => h.fy === 2024).lines.revenue === 1e9 + 2024 + 7, buildRecord(U, second).history);
    // A download that fails on every pass is asked for on every pass: a failure is never remembered.
    down = [2023];
    const stuck = new Map();
    asked.length = 0;
    const p1 = await fetchEntity(U, { throttleMs: 0, fetchJson: source, seen: stuck });
    const p2 = await fetchEntity(U, { throttleMs: 0, fetchJson: source, seen: stuck });
    check("a download that fails again is asked for again, and reported again", asked.length === 5 && /\/f\/2023\.json$/.test(asked[4]) && p1.incomplete.join() === "its 2023-12-31 filing" && p2.incomplete.join() === p1.incomplete.join(), asked);
  }

  // ---- a whole run: passes, the clock, and a source that has stopped answering ----
  {
    const LEI = { A: "LEI00000000000000000A", B: "LEI00000000000000000B", C: "LEI00000000000000000C" };
    const rows = Object.entries(LEI).map(([ticker, lei]) => ({ ticker, name: ticker, lei, sic: "3570", country: "FR" }));
    // `fails(ticker, year, nth)`: whether the nth request for that filing fails (year null = the index).
    const world = (fails, cost = 0) => {
      const w = { t: 0, asked: [], log: [], count: (frag) => w.asked.filter((u) => u.includes(frag)).length };
      w.io = {
        throttleMs: 0, now: () => w.t, sleep: async (ms) => { w.t += ms; }, log: (line) => w.log.push(line),
        fetchJson: async (url) => {
          w.asked.push(url); w.t += cost;
          const ticker = Object.keys(LEI).find((k) => url.includes(LEI[k]));
          const year = url.includes("/api/entities/") ? null : Number(url.match(/(\d{4})\.json/)[1]);
          const nth = w.asked.filter((u) => u === url).length;
          if (fails(ticker, year, nth)) return FETCH_FAILED;
          return year == null ? { data: YEARS.map((y) => ({ attributes: { json_url: `/f/${LEI[ticker]}/${y}.json`, period_end: `${y}-12-31` } })) } : report(year);
        },
      };
      return w;
    };
    const none = new Map();

    let w = world((ticker, year, nth) => ticker === "B" && year === 2025 && nth === 1);
    let out = await fetchAll(rows, none, w.io);
    check("a download that fails once is asked for again in the next pass, and the company is read in full", [...out.keys()].join() === "A,B,C" && [...out.values()].every((o) => o.rec?.fy === 2025 && !o.note) && w.count(`${LEI.B}/2025.json`) === 2 && w.asked.length === 13, { asked: w.asked.length, log: w.log });
    check("…after a pause, and the log says which pass it is", w.t === 20_000 && w.log.some((l) => /Pass 2 of 3: asking again for what could not be downloaded \(1 of 3 companies\)/.test(l)), w.log);

    w = world((ticker, year) => ticker === "B" && year === 2025);
    out = await fetchAll(rows, none, w.io);
    check("a download that keeps failing is asked for once a pass and then left", w.count(`${LEI.B}/2025.json`) === 3 && out.get("B").incomplete === true && !out.get("B").rec && out.get("A").rec && out.get("C").rec, [...out]);

    // Each request takes a minute here, and the run's time ends after five of them.
    w = world(() => false, 60_000);
    out = await fetchAll(rows, none, { ...w.io, stopAt: 5 * 60_000 });
    check("when the run's time is spent nothing more is asked, and the rest keep the record on file", out.get("A").rec?.fy === 2025 && !out.get("B").rec && out.get("B").incomplete && /not fetched, the run's time was spent/.test(out.get("C").why) && w.asked.length === 5 && w.count(LEI.C) === 0, { asked: w.asked, out: [...out] });

    const twelve = [...rows, ...rows.map((r) => ({ ...r, ticker: r.ticker + "2" })), ...rows.map((r) => ({ ...r, ticker: r.ticker + "3" })), ...rows.map((r) => ({ ...r, ticker: r.ticker + "4" }))];
    w = world(() => true);
    out = await fetchAll(twelve, none, w.io);
    check("a source that gives up eight downloads in a row is taken to be down, and is left alone", w.asked.length === 8 && [...out.values()].every((o) => o.incomplete && !o.rec) && out.size === 12 && /not fetched, the source had stopped answering/.test(out.get("C4").why) && w.log.some((l) => /8 downloads in a row were given up/.test(l)), { asked: w.asked.length, log: w.log });

    // Seven failures, one answer, seven failures, and so on: bad, but never eight in a row, so
    // the run is not called off (the count starts again at every answer).
    let n = 0;
    w = world(() => ++n % 8 !== 0);
    out = await fetchAll(twelve, none, w.io);
    check("a run of failures that an answer interrupts does not stop the run", w.asked.length > 16 && !w.log.some((l) => /taken to be down/.test(l)) && ![...out.values()].some((o) => /stopped answering/.test(o.why || "")), { asked: w.asked.length, log: w.log });
  }

  // ---- what a run writes: the records it read, and a date that means the pool was refreshed ----
  {
    const rows = ["A", "B", "C", "D", "E", "F"].map((t) => ({ ticker: t, lei: "L" + t }));
    const recOf = (t, fy = 2025, more = {}) => ({ ticker: t, fy, currency: "EUR", history: [], ...more });
    const prior = () => ({ asOf: "2026-10-19", companies: [...rows.map((r) => recOf(r.ticker, 2024)), recOf("LEFT", 2024)] });
    const read = (t) => [t, { rec: recOf(t) }], unread = (t) => [t, { incomplete: true, why: "could not download…" }], empty = (t) => [t, { why: "no ESEF filings/facts resolved" }];
    const compose = (outcome, over = {}) => composePool({ prior: prior(), rows, asked: rows, outcome: new Map(outcome), today: "2026-12-18", ...over });
    const of = (pool, t) => pool.file.companies.find((c) => c.ticker === t);

    let pool = compose(rows.map((r) => read(r.ticker)));
    check("a run that reads everyone writes everyone and dates the pool today", pool.file.asOf === "2026-12-18" && pool.restamped && pool.file.companies.map((c) => `${c.ticker}${c.fy}`).join() === "A2025,B2025,C2025,D2025,E2025,F2025" && pool.unread.length === 0, pool.file);
    check("…and a name that has left the universe is dropped, as before", !of(pool, "LEFT"));

    pool = compose([read("A"), unread("B"), read("C"), unread("D"), read("E"), read("F")]);
    check("a name the source could not be read for keeps its record on file, marked with the day", of(pool, "B").fy === 2024 && of(pool, "B").unreadSince === "2026-12-18" && of(pool, "D").unreadSince === "2026-12-18" && of(pool, "A").fy === 2025 && !("unreadSince" in of(pool, "A")), pool.file.companies);
    check("with a third of the pool unread the run still counts as a refresh", pool.file.asOf === "2026-12-18" && pool.restamped && pool.unread.join() === "B,D");

    pool = compose([read("A"), unread("B"), read("C"), unread("D"), unread("E"), read("F")]);
    check("with more than a third unread, what was read is written but the pool keeps its date", pool.file.asOf === "2026-10-19" && !pool.restamped && of(pool, "A").fy === 2025 && of(pool, "F").fy === 2025 && of(pool, "E").fy === 2024, pool.file);

    pool = compose(rows.map((r) => unread(r.ticker)));
    check("a run that read no one writes nothing", pool.file === null && pool.unread.length === 6);

    // The mark is the day the trouble began, not the latest day it was seen; it goes when the
    // source is read again, whether or not that fetch is used.
    const marked = { asOf: "2026-12-11", companies: rows.map((r) => recOf(r.ticker, 2024, ["B", "C", "D"].includes(r.ticker) ? { unreadSince: "2026-12-04" } : {})) };
    pool = compose([read("A"), unread("B"), read("C"), empty("D"), read("E"), read("F")], { prior: marked });
    check("a record unread again keeps the day it was first unread", of(pool, "B").unreadSince === "2026-12-04");
    check("…and the mark goes when the company is read again", !("unreadSince" in of(pool, "C")) && of(pool, "C").fy === 2025);
    check("…or when the source answered but the fetch was not used (the record is carried, unmarked)", of(pool, "D").fy === 2024 && !("unreadSince" in of(pool, "D")) && pool.carried.join() === "B,D", of(pool, "D"));

    // A run asked for two names only (ONLY_EU): it is not a refresh of the pool, whatever it read.
    pool = compose([read("A"), read("B")], { prior: marked, asked: rows.slice(0, 2) });
    check("a run of a few names leaves the pool's date and every other record alone", pool.file.asOf === "2026-12-11" && !pool.restamped && of(pool, "A").fy === 2025 && of(pool, "C").unreadSince === "2026-12-04" && of(pool, "F").fy === 2024, pool.file);
    pool = compose([unread("A"), unread("B")], { prior: marked, asked: rows.slice(0, 2) });
    check("…and writes nothing when it could read neither", pool.file === null);

    pool = compose([read("A"), read("B"), read("C"), read("D"), read("E"), unread("F")], { prior: null });
    check("a first run, with no file yet, writes what it read and dates it today", pool.file.asOf === "2026-12-18" && pool.file.companies.length === 5 && !of(pool, "F"));

    // The asking order: everyone once, from a starting point that moves a long way from one day to
    // the next and from one weekly run to the next.
    const names = Array.from({ length: 45 }, (_, i) => ({ ticker: `T${String(i).padStart(2, "0")}` }));
    const start = (day) => Number(askOrder(names, day)[0].ticker.slice(1));
    const apart = (a, b) => Math.min((a - b + 45) % 45, (b - a + 45) % 45);
    const day0 = 20805; // 2026-12-18
    const order = askOrder(names, day0);
    check("the asking order holds every company once, in the universe's order from a starting point", order.length === 45 && new Set(order.map((r) => r.ticker)).size === 45 && order.every((r, i) => Number(r.ticker.slice(1)) === (start(day0) + i) % 45), order.map((r) => r.ticker).join(" "));
    check("…the same all day (the workflow may start the fetch more than once)", start(day0) === start(day0) && askOrder([], day0).length === 0);
    const weeks = Array.from({ length: 12 }, (_, w) => start(day0 + 7 * w));
    check("…and a different, distant one each week", weeks.every((s, w) => w === 0 || apart(s, weeks[w - 1]) >= 10) && new Set(weeks).size === 12 && apart(start(day0), start(day0 + 1)) >= 10, weeks);
  }

  // ---- one download: what is tried again, how long for, and what counts as an answer ----
  {
    const answer = (status, body) => ({ status, ok: status >= 200 && status < 300, body: { cancel: async () => {} }, json: async () => { if (body === undefined) throw new SyntaxError("Unexpected token <"); return body; } });
    const dead = () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }); };
    // `script(n, opts)` answers the nth attempt; `took` is how long each attempt lasts on the fake clock.
    const run = async (script, took = () => 0) => {
      const r = { t: 0, calls: [], naps: [] };
      r.got = await getJSON("https://example.invalid/x.json", "raw", { now: () => r.t, sleep: async (ms) => { r.naps.push(ms); r.t += ms; }, fetch: async (url, opts) => { r.calls.push(opts); r.t += took(r.calls.length); return script(r.calls.length); } });
      return r;
    };
    let r = await run(() => answer(200, { ok: 1 }));
    check("a healthy source is asked once", r.got?.ok === 1 && r.calls.length === 1 && r.naps.length === 0 && r.calls[0].headers.Connection === "close", r);
    r = await run(() => answer(404));
    const gone = await run(() => answer(410));
    check("404 and 410 are an answer (the file is not there), not a failure", r.got === null && r.calls.length === 1 && gone.got === null && gone.calls.length === 1, r);
    r = await run((n) => (n < 3 ? answer(503) : answer(200, { ok: 1 })));
    check("a 5xx is tried again", r.got?.ok === 1 && r.calls.length === 3, r);
    r = await run(() => answer(403));
    check("a refusal that never lifts is a failed download, not a missing file", r.got === FETCH_FAILED && r.calls.length === 6, r);
    r = await run(() => answer(200));
    check("an answer that is not JSON is a failed download", r.got === FETCH_FAILED && r.calls.length === 6, r);
    const busy = await run((n) => (n < 2 ? answer(429) : answer(200, { ok: 1 })));
    r = await run((n) => (n < 2 ? answer(500) : answer(200, { ok: 1 })));
    check("a 429 is waited out for longer than an error", busy.got?.ok === 1 && busy.naps[0] === 1000 && r.naps[0] === 400, { busy: busy.naps, error: r.naps });
    // The December 2026 failure: the connection is not taken. The first four attempts give up after
    // four seconds, the last two wait the ten seconds every attempt used to.
    r = await run(dead, (n) => (n <= 4 ? 4500 : 10500));
    const who = r.calls.map((c) => c.dispatcher);
    check("a dead connection gets six attempts, four quick and two patient", r.got === FETCH_FAILED && r.calls.length === 6 && new Set(who.slice(0, 4)).size === 1 && new Set(who.slice(4)).size === 1 && who[0] !== who[4], r.calls.length);
    check("…in about the 45 seconds four attempts used to take", r.t >= 44_000 && r.t <= 48_000, r.t);
    r = await run((n) => (n < 5 ? dead() : answer(200, { ok: 1 })), (n) => (n <= 4 ? 4500 : 10500));
    check("…and one that is taken on a late attempt is a download like any other", r.got?.ok === 1 && r.calls.length === 5, r.calls.length);
    // Slow answers rather than no connection: 20 seconds an attempt, and no attempt begins after 45.
    r = await run(() => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); }, () => 20_000);
    check("no attempt begins once 45 seconds have gone by", r.got === FETCH_FAILED && r.calls.length === 3, r.calls.length);
  }
}

// ---- real-pool canaries for the two extraction fixes (offline: reads the committed pool) ----
const euPool = (() => { try { return JSON.parse(readFileSync("src/data/fundamentals.eu.json", "utf8")).companies || []; } catch { return []; } })();
const findEu = (t) => euPool.find((c) => c.ticker === t);
const tefRec = findEu("TEF");
// Telefónica's count is DERIVED (net income ÷ basic EPS), and its EPS deducts hybrid-bond coupons
// first, so the derivation reads low by the coupons' share of the result: catastrophically in the
// FY2024 near-zero-profit year (817M), mildly in a large-loss year (FY2025's €-4bn-class loss derives
// ~5.33bn against a real ~5.6bn). The canary was first written as "no share count at all", which was
// true only while FY2024 headed the record; it went red on the FY2025 refresh and froze the whole EU
// pool for weeks. What it guards is the 7× break, so it now pins the band around the real count:
// withheld passes, the 817M-class derivation fails.
if (tefRec) canary("TEF", "TEF prices on no share count or one near the real ~5.6bn (never the 817M hybrid-broken derivation)",
  tefRec.lines?.sharesDiluted == null || (tefRec.lines.sharesDiluted > 5.0e9 && tefRec.lines.sharesDiluted < 6.3e9), tefRec.lines?.sharesDiluted);
const mcRec = findEu("MC");
// LVMH tags operating profit only under the …AfterShareOfProfitLoss… concept (€18,907M); before the
// concept was listed the derivation returned a wrong €17,707M that matched no line in the filing.
// €18,907M is the FY2024 figure, so it is read from the FY2024 row wherever that row sits. As first
// written the pin read the record's current line: true only while FY2024 heads the record, and red
// from the day the FY2025 report replaces it (the same trap as Telefónica's above).
const mcFy24 = mcRec ? (mcRec.fy === 2024 ? mcRec.lines : (mcRec.history || []).find((h) => h.fy === 2024)?.lines) : null;
if (mcFy24) canary("MC", "LVMH FY2024 operating income is the filed €18,907M, not the mis-derived €17,707M", Math.abs((mcFy24.operatingIncome ?? 0) - 18907000000) < 5e6, mcFy24.operatingIncome);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
