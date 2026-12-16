// Writes the large benchmark design (scripts/screens-design.ts): N phone screens, default 10,000.
//
//   npm run design:10k                      on one page, in .cache/bench (if not there yet); prints its path
//   npm run design:10k-pages                10 pages of 10,000 screens each (100,000 in all)
//   npx tsx scripts/gen-screens.ts [--screens 10000] [--pages 1] [--columns n] [--out <dir>]
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ensureScreensDesign, screensDesign, screensDesignName } from "./screens-design.js";

const { values } = parseArgs({
  options: {
    screens: { type: "string", default: "10000" },
    pages: { type: "string", default: "1" },
    out: { type: "string" },
    columns: { type: "string" },
  },
});
const options = { screens: Number(values.screens), pages: Number(values.pages), columns: values.columns ? Number(values.columns) : undefined };
if (values.out) {
  // An explicit folder: always written afresh.
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const file = join(out, screensDesignName(options).replace(/\.v\d+\.pen$/, ".pen"));
  writeFileSync(file, JSON.stringify(screensDesign(options)));
  console.log(file);
} else console.log(ensureScreensDesign(options));
