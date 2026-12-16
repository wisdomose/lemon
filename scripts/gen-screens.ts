// Writes the large benchmark design (scripts/screens-design.ts): N phone screens, default 10,000.
//
//   npm run design:10k                      makes it in .cache/bench (if not there yet) and prints its path
//   npx tsx scripts/gen-screens.ts [--screens 10000] [--columns 100] [--out <dir>]
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ensureScreensDesign, screensDesign } from "./screens-design.js";

const { values } = parseArgs({
  options: {
    screens: { type: "string", default: "10000" },
    out: { type: "string" },
    columns: { type: "string", default: "100" },
  },
});
const screens = Number(values.screens);
const columns = Number(values.columns);
if (values.out) {
  // An explicit folder: always written afresh, named as before (screens-N.pen).
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const file = join(out, `screens-${screens}.pen`);
  writeFileSync(file, JSON.stringify(screensDesign(screens, columns)));
  console.log(file);
} else console.log(ensureScreensDesign(screens, undefined, columns));
