#!/usr/bin/env node
// The home page's headlines: what is read out of a press release (releaseRead.mjs), what is read out
// of an 8-K with no release, and how the day's stories are ranked (src/lib/newsdesk.mjs). Fixtures
// only, so a day's news can never fail the wire run. Every sentence below is one the reader once got
// wrong on a real filing, or the shape of one.
import { readRelease, readItems, isDateline } from "./releaseRead.mjs";
import { parseIndex, archiveDay } from "./fetchHeadlines.mjs";
import { readFact, kindOf, storyOf, edition, layout, sizeWeight, sumWeight, sumOf, moveOf, scaleOf, headlineName, dayRows } from "../src/lib/newsdesk.mjs";

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)); ok ? pass++ : fail++; };
const page = (...ps) => `<html><body>${ps.map((p) => `<p>${p}</p>`).join("")}</body></html>`;
const head = (name, ...ps) => readRelease(page(...ps), name)?.headline ?? null;

// ---- the press release ----
const DL = "NEW YORK, Dec. 17, 2026 (GLOBE NEWSWIRE) -- Acme Corp. (NYSE: ACM) today announced results for its fourth quarter. Sales rose.";
eq("a dateline is known", isDateline(DL), true);
eq("the headline above the dateline", head("Acme Corp", "Exhibit 99.1", "FOR IMMEDIATE RELEASE", "Acme Reports Record Fourth Quarter Results", DL), "Acme Reports Record Fourth Quarter Results");
eq("a headline broken across lines", head("Acme Corp", "Acme Appoints Jane Q. Roe as Chief Financial", "Officer", DL), "Acme Appoints Jane Q. Roe as Chief Financial Officer");
eq("a name set alone joins the line below it", head("Capitol Widget Financial Inc", "Capitol Widget Financial, Inc.", "Announces Special Dividend", DL), "Capitol Widget Financial, Inc. Announces Special Dividend");
eq("a blackout notice is not news", readRelease(page("Notice of blackout period to directors and executive officers of Acme", DL), "Acme Corp")?.skip, "blackout");
eq("nothing to quote gives nothing", readRelease(page("Table of figures"), "Acme Corp"), null);

const items = readItems(page("Item 8.01 Other Events.", "On December 15, 2026, Acme Corp. completed a sale. It was large.", "Item 9.01 Financial Statements and Exhibits.", "SIGNATURE"));
eq("the sentences under an item", items.map((x) => x.code)[0], "8.01");

// ---- the 8-K's own sentence ----
const h = (codes, s, co = "Acme") => readFact(codes, s, co)?.headline ?? null;
eq("a finance chief appointed under two titles", h(["5.02"], "On December 12, 2026, the Company’s Board of Directors appointed Alan Tachikawa as Executive Vice President, Chief Financial Officer of the Company, effective March 1, 2027."), "Acme names Alan Tachikawa CFO");
eq("a resignation", h(["5.02"], "On December 15, 2026, Philippe Krakowsky notified Acme Inc. of his resignation from his roles as the Company’s Co-President and Co-Chief Operating Officer, effective immediately."), "Acme’s co-president, Philippe Krakowsky, resigns");
eq("a division's chairman is not the company's", h(["5.02"], "On December 14, 2026, Acme announced that Tim Schmid will retire from his position as Executive Vice President, Worldwide Chairman, MedTech and member of the Executive Committee."), "Acme’s executive vice president, Tim Schmid, retires");
eq("a subsidiary's officer is left alone", h(["5.02"], "On December 14, 2026, Shawn E. Schukar, Chairman and President, Acme Transmission Company of Illinois, notified the Company that he will retire."), null);
eq("the company is not a person", h(["5.02"], "On December 14, 2026, Core Natural Resources, Inc. announced that its Chief Operating Officer will depart.", "Core Natural Resources"), null);
eq("a surname alone is not enough", h(["5.02"], "On December 14, 2026, Mr. Johnsen notified the Company that he will retire from the Board."), null);
eq("a price notice from the exchange", h(["3.01"], "On December 14, 2026, Acme Inc. received a notice from the Listing Qualifications Department of The Nasdaq Stock Market LLC that it no longer complies with the minimum bid price requirement."), "Acme receives a listing-rule notice");
eq("a delisting the company asked for is not a notice", h(["3.01"], "On December 17, 2026, Acme, Inc. issued a press release announcing its intention to file a Form 25 to delist the Company’s common stock."), null);
eq("an auditor replaced", h(["4.01"], "The Audit Committee dismissed BDO USA as the Company’s auditor. The Committee approved the engagement of KPMG LLP."), "Acme dismisses BDO as its auditor, hires KPMG");
eq("an auditor that leaves by its own choice", h(["4.01"], "Ernst & Young LLP notified the Audit Committee that EY has decided not to stand for reappointment as the Company’s accounting firm."), "Ernst & Young declines to continue as auditor of Acme");
eq("declining to stand is not being dismissed", h(["4.01"], "KPMG LLP declined to stand for re-election as the Company’s auditor."), "KPMG declines to continue as auditor of Acme");
eq("an approval on the way is not a new deal", kindOf("Acme Announces Receipt of Regulatory Approvals to Acquire Other Bank").kind, "dealStep");
eq("a second account of a breach is an update", readFact(["1.05"], "As previously disclosed, Acme identified unauthorized access to its systems.", "Acme").kind, "breachUpdate");

// ---- what kind of story ----
eq("an amended and restated agreement is no red flag", kindOf("Acme enters into Amended and Restated Credit Agreement").section !== "flags", true);
eq("notes bought back are not a share repurchase", kindOf("Acme completed repurchases of $258 million principal amount\nof senior unsecured notes").kind !== "buyback", true);
eq("a listing given up by choice is no red flag", kindOf("International Paper Announces the Completion of Delisting from the London Stock Exchange").section, "business");
eq("a listing under threat is", kindOf("Acme Receives Nasdaq Delisting Determination Letter").section, "flags");
eq("so is one an exchange ends", kindOf("Nasdaq to Delist Acme Common Stock").section, "flags");
eq("a suspended dividend leads over the outlook beside it", kindOf("Acme Suspends Quarterly Dividend to Reinforce Liquidity, Reaffirms Outlook").kind, "dividendChange");
eq("a regional president is named as one", h(["8.01"], "On December 21, 2026, Acme, Inc. announced that it has appointed Casey Wells as President, North America effective January 1, 2027."), "Acme names Casey Wells president, North America");
eq("shares bought back are", kindOf("Acme Announces $200 Million Share Repurchase Program").kind, "buyback");
eq("a name without its legal tail", [headlineName("The Hershey Company"), headlineName("ACME CORP")].map((x) => /^The |corp$/i.test(x)), [false, false]);

// ---- one filing, one story; one company, one story ----
const co = (ticker, cik, name) => ({ ticker, cik, name, lines: {} });
const it = (ticker, accn, date = "2026-12-18") => ({ ticker, accn, date, form: "8-K", url: "https://www.sec.gov/x", label: "Other event", name: ticker });
const rel = (headline) => ({ items: [], release: { headline, lead: null, figure: null } });
const cos = [co("AAA", "1", "Aaa Inc"), co("BBB", "2", "Bbb Inc")];
const reads = { a1: rel("Aaa to Acquire Ccc for $2 Billion"), a2: rel("Aaa Declares Quarterly Dividend"), b1: rel("Aaa to Acquire Ccc for $2 Billion"), b2: rel("Bbb Reports Third Quarter Results") };
const ed = edition([it("AAA", "a1"), it("AAA", "a2"), it("BBB", "b1"), it("BBB", "b2")], cos, reads);
eq("one story a company, and a joint release once", ed.stories.map((s) => s.headline).sort(), ["Aaa to Acquire Ccc for $2 Billion", "Bbb Reports Third Quarter Results"]);
const old = edition([it("AAA", "a1", "2026-12-15"), it("BBB", "b2", "2026-12-18")], cos, reads);
eq("a story loses rank with age", old.stories.find((s) => s.ticker === "AAA").rank < ed.stories.find((s) => s.ticker === "AAA").rank, true);
eq("the lead is the first story", layout(ed.stories).lead.headline, ed.stories[0].headline);
eq("no filings, no news", layout(edition([], cos, {}).stories), { lead: null, top: [], sections: [] });
eq("an 8-K not read yet does not break the page", typeof storyOf(it("AAA", "zz"), cos[0], undefined).headline, "string");

// ---- how much a story matters ----
const big = (ticker, cik, revenue) => ({ ticker, cik, name: `${ticker} Inc`, lines: { revenue } });
const sizes = [big("GIA", "11", 200e9), big("MID", "12", 5e9), big("SML", "13", 2e8)];
const order = (reads) => edition(Object.keys(reads).map((t) => it(t, reads[t].id)), sizes, Object.fromEntries(Object.values(reads).map((r) => [r.id, r]))).stories.map((s) => s.ticker);
const says = (id, headline, lead = null, figure = null) => ({ id, items: [], release: { headline, lead, figure } });
eq("the same news ranks by the size of the company", order({ SML: says("s1", "SML Names Jane Roe Chief Executive Officer"), GIA: says("s2", "GIA Appoints John Doe Chief Executive Officer"), MID: says("s3", "MID Appoints Ann Poe Chief Executive Officer") }), ["GIA", "MID", "SML"]);
eq("a small matter at a giant does not pass a large one at a mid-sized company", order({ GIA: says("s1", "GIA Elects Jane Roe to Board of Directors"), MID: says("s2", "MID to Acquire Other Co", "MID agreed to acquire Other Co for $3 billion in cash.") }), ["MID", "GIA"]);
eq("a larger sum weighs more", sumWeight(5e9, 10e9) > sumWeight(5e8, 10e9), true);
eq("and the same sum more at a smaller company", sumWeight(5e8, 1e9) > sumWeight(5e8, 100e9), true);
eq("an unknown revenue counts as small", sizeWeight(null) < 0, true);
eq("the price of a deal, from the sentence that states it", sumOf("deal", "Acme to Acquire Other Co", ["Acme agreed to acquire Other Co for $6.75 billion, or $6.23 billion net of tax benefits."]), 6.75e9);
eq("a loan is not the price", sumOf("dealClosed", "Acme Completes Acquisition", ["The Credit Agreement provides for a $1.3 billion revolving credit facility.", "Acme borrowed $615 million under its term loan."]), null);
eq("nor is a price per share", sumOf("deal", "Acme to Buy Other Co for $27.50 Per Share", ["Acme will pay $27.50 per share in cash, an equity value of approximately $1.5 billion."]), 1.5e9);
eq("the value of the whole is not the price of a part", sumOf("deal", "Buyer Acquires 65% Interest in $3.4 Billion Hydroelectric Portfolio", []), null);
eq("how far results moved, as stated", moveOf("Net sales were down 4 percent to $4.7 billion, including a 2-point headwind."), 4);
eq("or as two figures", Math.round(moveOf("Net revenues of $633.1 million compared to $702.7 million in the first quarter")), 10);
eq("a volume is not a sales figure", moveOf("Total revenue of $455.1 million, with avocado volume growth of 50% compared to last year"), null);
eq("the sum beside the company", scaleOf({ sum: 6.75e9, revenue: 21.3e9 }), "$6.8 billion, 32% of a year’s revenue");
eq("an impairment names its size", h(["2.06"], "Acme expects to recognize a non-cash impairment charge of approximately $305 million in its fourth quarter."), "Acme takes a $305 million impairment");
const breaches = layout(["GIA", "MID", "SML"].map((ticker, i) => ({ ticker, kind: "breach", section: "flags", headline: ticker, rank: 9 - i })));
eq("several breaches are one story with the others named", [breaches.lead.ticker, breaches.top.length, breaches.lead.alike], ["GIA", 0, ["MID", "SML"]]);

const week = [...Array(9)].map((_, i) => ({ ticker: `O${i}`, kind: "deal", section: ["deals", "results", "people"][i % 3], headline: `Old ${i}`, age: 2 }));
const now = [...Array(4)].map((_, i) => ({ ticker: `N${i}`, kind: "contract", section: "business", headline: `New ${i}`, age: 0 }));
const mixed = layout([...week, ...now]);
eq("the newest day keeps three of the top places, and the lead stands", [mixed.lead.ticker, mixed.top.map((s) => s.ticker)], ["O0", ["O1", "O2", "O3", "N0", "N1", "N2"]]);

// ---- the filing index, and what is kept of an old day ----
eq("the index names each document's type", parseIndex('<table><tr><td>1</td><td>8-K</td><td><a href="/ix?doc=/Archives/a.htm">a.htm</a></td><td>8-K</td><td>1</td></tr></table>'), [{ type: "8-K", href: "/Archives/a.htm" }]);

// ---- one day of the wire, every filing kept ----
const day = [it("AAA", "a1"), it("AAP", "a1"), it("AAA", "a3"), it("BBB", "b2"), { ...it("BBB", "b9"), form: "DEF 14A", label: "Proxy statement" }];
const pool = [...cos, { ticker: "AAP", cik: "1", name: "Aaa Inc Preferred", lines: {}, primaryTicker: "AAA" }];
const rows = dayRows(day, pool, reads);
eq("news and routine filings part", [rows.news.map((s) => s.ticker), rows.routine.map((s) => s.headline)], [["AAA", "BBB"], ["Other event", "Proxy statement"]]);
eq("a filing under two share classes is one row, found by either ticker", [rows.news[0].ticker, rows.news[0].also], ["AAA", ["AAP"]]);
eq("a day that was never read still lists its filings", dayRows(day, pool, null).routine.length, 4);
const kept = archiveDay({ date: "2026-12-18", reads: { ...reads, a3: { items: [], release: null } } }, day, pool);
eq("an old day keeps the lines that ran, and nothing behind them", kept.reads.a1.story.headline, "Aaa to Acquire Ccc for $2 Billion");
eq("a filing with no line is not kept", kept.reads.a3, undefined);
eq("and its page reads as it did", dayRows(day, pool, kept.reads).news.map((s) => [s.ticker, s.section, s.headline]), rows.news.map((s) => [s.ticker, s.section, s.headline]));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
