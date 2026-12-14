// Packages the `lemon` CLI for the platform it runs on, as one folder that needs nothing installed:
//
//   lemon-<target>/
//     lemon(.exe)            the CLI (cli/, Rust)
//     engine/host.mjs        the engine (out/cli/host.mjs)
//     engine/node_modules/   the packages the engine imports, for this platform (not Claude Code or
//                            Codex: the person's own are used)
//     engine/node(.exe)      the Node that runs it (the one running this script)
//
// then archives it (.tar.gz, or .zip on Windows) in dist-cli/. Run after `pnpm build:cli`:
//   node scripts/package-cli.mjs <target>        e.g. linux-x64, macos-arm64, windows-x64
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const target = process.argv[2];
if (!target) throw new Error("Name the target, e.g. linux-x64.");
const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";
const name = `lemon-${target}`;
const out = join(root, "dist-cli");
const dir = join(out, name);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, "engine"), { recursive: true });

// The CLI and the engine.
const binary = join(root, "cli", "target", "release", `lemon${exe}`);
if (!existsSync(binary)) throw new Error(`No ${binary}: run pnpm build:cli first.`);
copyFileSync(binary, join(dir, `lemon${exe}`));
const host = join(root, "out", "cli", "host.mjs");
copyFileSync(host, join(dir, "engine", "host.mjs"));

// The packages the engine imports (read from the engine itself, so none is missed), and the icon font it
// reads from disk. Claude Code and Codex are not packaged (they are most of the size): the engine runs the
// person's own, the ones they are signed in with (src/agent/programs.ts).
const code = readFileSync(host, "utf8");
const bare = new Set(["@phosphor-icons/web"]);
for (const m of code.matchAll(/^import\s[^;]*?from\s+"([^".][^"]*)"|import\("([^".][^"]*)"\)/gm)) {
  const spec = m[1] ?? m[2];
  if (spec.startsWith("node:")) continue;
  const parts = spec.split("/");
  bare.add(spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
}
// Each at the version this checkout was built and tested with.
const dependencies = {};
for (const pkg of [...bare].sort()) dependencies[pkg] = JSON.parse(readFileSync(join(root, "node_modules", pkg, "package.json"), "utf8")).version;
writeFileSync(join(dir, "engine", "package.json"), JSON.stringify({ name: "lemon-engine", private: true, type: "module", dependencies }, null, 2) + "\n");
console.log("engine packages:", Object.entries(dependencies).map(([k, v]) => `${k}@${v}`).join(" "));
execFileSync(windows ? "npm.cmd" : "npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock"], { cwd: join(dir, "engine"), stdio: "inherit", shell: windows });
const modules = join(dir, "engine", "node_modules");
for (const scope of ["@anthropic-ai", "@openai"]) {
  if (!existsSync(join(modules, scope))) continue;
  for (const pkg of readdirSync(join(modules, scope))) if (/^(claude-agent-sdk|codex)-/.test(pkg)) rmSync(join(modules, scope, pkg), { recursive: true, force: true });
}
// Of the icons, only the fonts are read.
const icons = join(modules, "@phosphor-icons", "web");
for (const entry of readdirSync(icons, { recursive: true, withFileTypes: true }).reverse()) {
  const path = join(entry.parentPath, entry.name);
  if (entry.isFile() && !/\.ttf$/.test(entry.name) && entry.name !== "package.json") rmSync(path);
}

// Node itself.
copyFileSync(process.execPath, join(dir, "engine", `node${exe}`));
if (!windows) {
  chmodSync(join(dir, "engine", "node"), 0o755);
  chmodSync(join(dir, "lemon"), 0o755);
}
cpSync(join(root, "cli", "README.md"), join(dir, "README.md"));

// The archive.
const archive = join(out, windows ? `${name}.zip` : `${name}.tar.gz`);
rmSync(archive, { force: true });
if (windows) execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${dir}' -DestinationPath '${archive}'`], { stdio: "inherit" });
else execFileSync("tar", ["-czf", archive, "-C", out, name], { stdio: "inherit" });
console.log(`packaged ${archive}`);
