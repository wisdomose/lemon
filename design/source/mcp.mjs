// A tiny MCP client that drives Lemon from the terminal: it starts `lemon mcp --app` (which talks to a
// running `lemon serve` or the app), calls one tool, prints the text and saves any pictures.
//   node design/source/mcp.mjs <tool> [args.json | -]           a tool, JSON arguments from a file or stdin
//   node design/source/mcp.mjs exec <snippet.js> [description]   execute: prelude.js + the snippet as `input`
// PEN names the file to work on; LEMON the CLI binary; LEMON_MCP_PIPE the app's pipe if it isn't found.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const here = dirname(new URL(import.meta.url).pathname);
const root = resolve(here, "../..");
const [tool, src, desc] = process.argv.slice(2);
let name = tool;
let args = {};
if (tool === "exec") {
  name = "execute";
  const body = readFileSync(src, "utf8");
  args = { input: readFileSync(join(here, "prelude.js"), "utf8") + "\n" + body, description: desc ?? src, filePath: resolve(process.env.PEN ?? join(root, "design/lemon-redesign.pen")) };
} else if (src) {
  args = JSON.parse(readFileSync(src === "-" ? 0 : src, "utf8"));
}
const transport = new StdioClientTransport({
  command: process.env.LEMON ?? join(root, "cli/target/release/lemon"),
  args: ["mcp", "--app", "--agent", "claudeCodeCLI"],
  stderr: "inherit",
  env: { ...process.env },
});
const client = new Client({ name: "lemon-redesign", version: "0.0.1" });
await client.connect(transport);
const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 600000 });
const shots = join(root, ".cache/shots");
mkdirSync(shots, { recursive: true });
let n = 0;
for (const c of res.content ?? []) {
  if (c.type === "text") console.log(c.text);
  else if (c.type === "image") {
    const f = join(shots, `${Date.now()}-${n++}.${c.mimeType.split("/")[1]}`);
    writeFileSync(f, Buffer.from(c.data, "base64"));
    console.log(`[image] ${f}`);
  }
}
if (res.isError) process.exitCode = 1;
await client.close();
