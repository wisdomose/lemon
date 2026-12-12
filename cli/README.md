# lemon — the command line

Lemon without the window. Same engine, same agents, same MCP tools.

Build: `pnpm build:cli` (needs Node 22+ and Rust). Binary: `cli/target/release/lemon`.
It runs the TypeScript engine (`out/cli/host.mjs`) as a hidden helper.

| Command | What it does |
| --- | --- |
| `lemon design FILE "prompt"` | An agent designs in FILE (saved as it goes). `-e out.png`, `--preview`, `--team "3 split"`, `--variants "2 layout"` |
| `lemon export FILE -o out.png` | PNG, JPEG or WEBP. `--node ID`, `--scale 2` |
| `lemon preview FILES…` | Live browser preview; follows edits from anything |
| `lemon shell FILE` | Call MCP tools by hand: `get_app_state({})`, plain lines run as scripts. `--app` drives the open app |
| `lemon inspect FILE` | Outline + problems |
| `lemon new FILE --style citrus` | Start from a design system |
| `lemon tasks tasks.json --jobs 2` | Batch of design/export jobs |
| `lemon mcp` | MCP server over stdio (uses the app if it's open, else headless) |
| `lemon serve FILES…` | Headless stand-in for the app, on the app's pipe |
| `lemon connect claude` | Register `lemon mcp` with an agent CLI |
| `lemon status` / `models` / `providers` / `images` / `servers` / `codex` / `library` | Setup |

`--json` gives NDJSON. Settings live in `~/.lemon` (`LEMON_HOME`).
Headless browser pages use Chromium via Playwright (`LEMON_CHROMIUM` to pick one).

Limits: shader fills draw as stand-ins; no PDF/SVG export; Windows untested.
