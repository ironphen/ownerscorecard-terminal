// @ts-check
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import cloudflare from '@astrojs/cloudflare';

// Sitemap lastmod comes from an HONEST stamp only, never the build clock (a new Date() would mark
// every unchanged page fresh on every deploy and teach crawlers to ignore the signal): pages carry
// the fundamentals pipeline's own asOf. The path is anchored to THIS FILE, not the working directory
// (build runners differ), and the gathering is best-effort: a missing stamp means a sitemap entry
// without lastmod, never a dead build.
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
let dataStamp = null;
try {
  const m = readFileSync(here('./src/data/fundamentals.json'), 'utf8').match(/"asOf"\s*:\s*"(\d{4}-\d{2}-\d{2})/);
  dataStamp = m ? m[1] : null;
} catch { /* no stamp, no lastmod */ }

// The dateline stamps (lib/freshness.mjs), read here and injected as build-time constants via
// vite.define below. The dateline renders on the server-rendered account page too, and when
// freshness.mjs imported the data pools to read their stamps, whichever chunk Rollup colocated
// them into could ride the account page's import of BaseLayout straight into the Cloudflare
// worker — the exact ~45MB leak scripts/verifyStatic.mjs exists to catch, and a chunking
// accident that actually fired when the archetypes demolition reshaped the import graph. Each
// pool file carries its own top-level `asOf` within the first bytes, so 2KB of each is plenty;
// best-effort like the sitemap stamps above (a missing stamp reads as absent, never a dead build).
// The masthead's stamp is scoped to the RECORD pools — the financial records that carry the
// site's headline claim. The enrichment layers deliberately run on slower clocks (filing
// language refreshes monthly by design, since narrative only changes with a new annual; market
// rates on their own cadence) and each is dated where it renders, with the full per-dataset
// vintage table on /docs/data. Before 2026-07-21 the floor included language.json, so its
// designed twelve-day lag read as "data as of July 9" on every page while the records were
// current — an honest floor measuring the wrong thing. The floor's stale-shows-as-stale
// property still holds for the records themselves: any record pool's cron dying freezes this
// date at its last success.
const asOfStamps = [
  './src/data/fundamentals.json',
  './src/data/fundamentals.adr.json',
  './src/data/fundamentals.jp.json',
  './src/data/fundamentals.eu.json',
].map((p) => {
  try {
    const m = readFileSync(here(p), 'utf8').slice(0, 2048).match(/"asOf"\s*:\s*"(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  } catch { return null; }
}).filter(Boolean).sort();

// https://astro.build/config
export default defineConfig({
  site: 'https://ownerscorecard.com',
  // Retired routes (/notes, /ledger, /owners, /archetypes, ...) 301 from public/_redirects, NOT
  // from a `redirects` block here: a config redirect becomes a worker route that imports its
  // destination page module, and those destinations import the data pools — ~45MB into the
  // Cloudflare worker, past scripts/verifyStatic.mjs's ceiling.
  // Hover-gated only: the catalog view holds 3,503 company links, so 'viewport' or 'load'
  // strategies would fire thousands of requests per session against the Workers free tier.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  // The adapter enables on-demand rendering for the (future) gated routes ONLY. `output` stays at
  // its default: every page prerenders static exactly as before, and a route becomes dynamic solely
  // by declaring `export const prerender = false`. The post-build guard (scripts/verifyStatic.mjs)
  // fails the deploy if the static corpus ever silently shrinks or the worker bundle swallows the
  // big data JSONs — see docs/phase-2-plan.md §1.
  adapter: cloudflare(),
  vite: {
    define: {
      // The oldest stamp (the honest dateline floor) and the newest — the same convention
      // lib/freshness.mjs documents.
      __OSC_DATA_AS_OF__: JSON.stringify(asOfStamps[0] ?? null),
      __OSC_DATA_AS_OF_LATEST__: JSON.stringify(asOfStamps[asOfStamps.length - 1] ?? null),
      // Every dataset's own stamp, for the /docs/data vintage table — injected here because page
      // code cannot touch node:fs once the Cloudflare adapter is in play (the first attempt
      // emitted a ZERO-BYTE /docs/data page on a "No such module node:fs" render error while the
      // build still exited green; verifyStatic now trips on that page going hollow).
      __OSC_VINTAGES__: JSON.stringify(Object.fromEntries([
        'fundamentals.json', 'fundamentals.adr.json', 'fundamentals.jp.json', 'fundamentals.eu.json',
        'language.json', 'segments.json', 'rates.json', 'proxyComp.json',
        'adrRatios.json', 'wire.json', 'upcoming.json',
      ].map((p) => {
        try {
          const m = readFileSync(here(`./src/data/${p}`), 'utf8').slice(0, 2048).match(/"asOf"\s*:\s*"(\d{4}-\d{2}-\d{2})/);
          return [p, m ? m[1] : null];
        } catch { return [p, null]; }
      }))),
    },
  },
  integrations: [react(), sitemap({
    // Account/auth/API surfaces are per-user, never for the index.
    filter: (page) => !/\/(account|auth|api)\//.test(page),
    serialize(item) {
      return dataStamp ? { ...item, lastmod: dataStamp } : item;
    },
  })],
});
