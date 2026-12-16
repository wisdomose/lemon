# lemon — the command line

Lemon without the window. Same engine, same agents, same MCP tools.

**Install:** download the archive for your computer from the repo's Releases (`v…`, with the app, or CLI-only `lemon-cli-v…`), unpack
it and run `lemon` inside it (keep the `engine` folder beside it). Node comes with it. Agents use the
Claude Code (`claude`) or Codex (`codex`) already installed and signed in on the computer
(`LEMON_CLAUDE` / `LEMON_CODEX` to point at others); `lemon status` checks.

**Build from source:** `pnpm build:cli` (needs Node 22+ and Rust). Binary: `cli/target/release/lemon`.
It runs the TypeScript engine (`out/cli/host.mjs`) as a hidden helper. `node scripts/package-cli.mjs
<target>` packages it as a release does.

| Command | What it does |
| --- | --- |
| `lemon design FILE "prompt"` | An agent designs in FILE (saved as it goes). `-e out.png`, `--preview`, `--team "3 split"`, `--variants "2 layout"` |
| `lemon export FILE -o out.png` | PNG, JPEG, WEBP, or SVG/PDF (vectors, real text; a PDF page per frame). `--node ID`, `--scale 2` |
| `lemon preview FILES…` | Live browser preview; follows edits from anything |
| `lemon shell FILE` | Call MCP tools by hand: `get_app_state({})`, plain lines run as scripts. `--app` drives the open app |
| `lemon inspect FILE` | Outline + problems |
| `lemon new FILE --style citrus` | Start from a design system |
| `lemon tasks tasks.json --jobs 2` | Batch of design/export jobs |
| `lemon mcp` | MCP server over stdio (uses the app if it's open, else headless) |
| `lemon serve FILES…` | Headless stand-in for the app, on the app's pipe |
| `lemon connect claude` | Register `lemon mcp` with an agent CLI |
| `lemon status` / `models` / `providers` / `images` / `servers` / `codex` / `library` | Setup |

**The preview** (`lemon preview`, or `--preview` on `design`, `mcp`, `serve`) looks like the app,
dark by default (`T` for light). The design fills the window; drag or scroll to move, Ctrl+scroll to zoom.
While agents work, the view follows them, with their cursors on the canvas; move the view and it stops,
`F` follows again. The Activity panel folds away with `A`. Click a frame to download it.

**`highlight`** is an MCP tool for outside agents: they point at elements with a note, and the app
(or the preview) goes to them and outlines them.

`--json` gives NDJSON. Settings live in `~/.lemon` (`LEMON_HOME`).
Headless browser pages use Chromium via Playwright (`LEMON_CHROMIUM` to pick one).

Shader fills and effects run as in the app (on the CPU; SVG and PDF hold them as pictures). A PDF prints through Chromium (vectors); without one it holds pictures of its pages.
