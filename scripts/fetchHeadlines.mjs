#!/usr/bin/env node
// Reads the documents behind the wire's 8-Ks.
//   node scripts/fetchHeadlines.mjs --sample=240 [--offset=0]   print raw documents to the job log
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fetch } from "undici";

const UA = process.env.SEC_USER_AGENT;
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split("=")[1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dataDir = path.join(process.cwd(), "src", "data");

async function getText(url) {
  for (let a = 1; a <= 3; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        if (res.status === 404) return null;
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.text();
    } catch (e) { if (a === 3) return null; await sleep(1000 * a); }
  }
}

// The filing index lists every document with its type: the 8-K itself and its exhibits.
export function parseIndex(html) {
  const docs = [];
  for (const tr of String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 4) continue;
    const href = /href="([^"]+)"/i.exec(tds[2])?.[1];
    const type = tds[3].replace(/<[^>]+>|&nbsp;/g, " ").trim().toUpperCase();
    if (!href || !type) continue;
    docs.push({ type, href: href.replace(/^\/ix\?doc=/, "") });
  }
  return docs;
}

async function documentsFor(it) {
  const dir = it.url.slice(0, it.url.lastIndexOf("/"));
  const idx = await getText(`${dir}/${it.accn}-index.htm`);
  await sleep(150);
  const docs = parseIndex(idx).filter((d) => /\.(htm|html|txt)$/i.test(d.href));
  const primary = docs.find((d) => d.type === it.form) || { type: it.form, href: new URL(it.url).pathname };
  const press = docs.filter((d) => /^EX-99/.test(d.type)).slice(0, 2);
  const out = [];
  for (const d of [primary, ...press]) {
    const html = await getText(`https://www.sec.gov${d.href}`);
    await sleep(150);
    if (html) out.push({ ...d, html });
  }
  return out;
}

async function sample(n, offset) {
  const wire = JSON.parse(fs.readFileSync(path.join(dataDir, "wire.json"), "utf8"));
  const pool = wire.items.filter((x) => x.form === "8-K" && x.url);
  const step = Math.max(1, Math.floor(pool.length / n));
  for (let i = offset; i < pool.length; i += step) {
    const it = pool[i];
    for (const d of await documentsFor(it)) {
      const slim = d.html.replace(/<ix:header[\s\S]*?<\/ix:header>/gi, "").replace(/ (?:id|contextref|name)="[^"]*"/gi, "").replace(/data:image[^"')]+/g, "").slice(0, 90_000);
      const b = zlib.gzipSync(slim, { level: 9 }).toString("base64");
      console.log(`@@D|${it.ticker}|${it.accn}|${d.type}|${b.length}`);
      for (let k = 0; k < b.length; k += 4000) console.log(`@@B|${b.slice(k, k + 4000)}`);
    }
  }
}

if (!UA) { console.error("SEC_USER_AGENT is not set"); process.exit(1); }
if (arg("sample")) await sample(Number(arg("sample")), Number(arg("offset", 0)));
