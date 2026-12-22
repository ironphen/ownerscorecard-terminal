import wire from "../data/wire.json";
import upcoming from "../data/upcoming.json";
import fundamentals from "../data/fundamentals.json";
import { dayRows, headlineName } from "../lib/newsdesk.mjs";
import { estimateRange } from "../lib/filingRhythm.mjs";

// The wire's headlines and every company's next report date, small enough for the home page to read
// when the reader follows companies (components/FollowedNews.astro). Facts already on /wire and on
// the company pages.
//   stories: [tickers, date, section, headline, form, url], newest day first, biggest first in a day
//   next:    { TICKER: [name, form, "estimate" | "deadline", from, to] }
export async function GET() {
  const files = import.meta.glob("../data/news-days/*.json");
  const stories = [];
  for (const date of [...new Set((wire.items || []).map((i) => i.date))].sort().reverse()) {
    const day = await files[`../data/news-days/${date}.json`]?.();
    const { news } = dayRows(wire.items.filter((i) => i.date === date), fundamentals.companies, (day?.default || day)?.reads);
    for (const s of news) stories.push([[s.ticker, ...s.also], date, s.section, s.bare ? `${s.name}: ${s.headline.toLowerCase()}` : s.headline, s.form, s.url || null]);
  }
  const today = new Date().toISOString().slice(0, 10), next = {};
  for (const c of fundamentals.companies || []) {
    const t = String(c.ticker).toUpperCase(), up = upcoming.companies?.[t], r = up && estimateRange(up, today);
    next[t] = r ? [headlineName(c.name), up.nextForm, r.kind, r.lo, r.hi] : [headlineName(c.name)];
  }
  return new Response(JSON.stringify({ v: 1, asOf: wire.asOf ?? null, stories, next }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
