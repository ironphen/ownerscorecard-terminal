#!/usr/bin/env node
// buildScreen.mjs: moves src/data/screen.json on to today's records. A company whose latest period is newer
// than the one on file has reported: the figures the report replaced are kept beside the day it was filed,
// for a month, which is what lets the screener say which companies are new to any screen. Reads only files
// in the repository; run by the wire after the day's filers are refreshed.
import fs from "node:fs";
import { next, ROWS } from "../src/lib/screenData.mjs";
import { screenFile } from "../src/lib/screen.mjs";

const FILE = "src/data/screen.json";
const old = JSON.parse(fs.readFileSync(FILE, "utf8"));
const was = Object.keys(old.rows).length;
if (ROWS.length < was * 0.9) {
  console.error(`buildScreen: ${ROWS.length} companies against ${was} on file. Not written.`);
  process.exit(1);
}
// The day alone is not a change worth a commit.
const body = (d) => screenFile({ ...d, asOf: null });
if (body(old) === body(next)) console.log("buildScreen: nothing changed.");
else {
  fs.writeFileSync(`${FILE}.tmp`, screenFile(next));
  fs.renameSync(`${FILE}.tmp`, FILE);
  const fresh = Object.entries(next.moves).filter(([id, l]) => l.length > (old.moves[id]?.length || 0) || l.at(-1)[0] > (old.moves[id]?.at(-1)[0] || ""));
  console.log(`buildScreen: ${ROWS.length} companies, ${Object.keys(next.moves).length} with a report in the last month. New: ${fresh.map(([id]) => id).join(", ") || "none"}`);
}
