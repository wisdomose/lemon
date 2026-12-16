# Lemon UI overhaul — design file

`lemon-redesign.pen` is the redesign of Lemon's own window, made **in Lemon, by Lemon's MCP tools**
(`lemon serve` + `lemon mcp`, driven by an outside agent). Open it in Lemon, or `lemon preview design/lemon-redesign.pen`.

**Direction picked: Graphite pro** — a quiet instrument: near-monochrome, hairlines, Geist + Geist Mono,
agents in teal / orange / pink. Floating islands stay; the layout is new:

- Top: file island (left), **Design / Prototype / Code** mode switch (centre), presence + share/export +
  **window buttons** (right). No OS title bar or menu strip: the empty strip between islands drags the
  window, File / Edit / View / Window / Help live in the **Lemon ⌄** menu, and on macOS the traffic
  lights sit in the file island
- Left: slim **tool rail** + **Layers** (pages, tree, the agent's badge on the layer it's editing)
- Right: **Inspector** with mono numbers, the tokens a layer uses, and the automatic check
- Bottom centre: the agent as a **command bar** (⌘K) with a build-log **run card** above it

**Colour rule.** The periwinkle accent is rare: it means *selected* or *focused* only — the canvas
selection and size badge, the selected layer, `@` context chips, the focused field or command bar.
Main buttons (Send, Export, Review changes, Sign in, Apply, the export button) use `primary`: white
with dark text in dark mode, black with white text in light. Everything else — links, active tabs,
menu checks, switches, hovered rows — is neutral ink and greys.

**Provider logos** are the real marks (Claude, Claude Code, Codex, OpenAI, DeepSeek, Kimi, Together),
taken from `@lobehub/icons-static-svg` and kept in their brand colours on a neutral tile. An agent's
tile is ringed in its cursor colour, so you can match an avatar to its cursor on the canvas.

## What's in the file

| Row | Frames |
| --- | --- |
| Screens | Editor — dark, Editor — light |
| Agent states | idle (composing + suggestions), finished (summary, review/undo), thread open, team of 3 (split) |
| Home & settings | Home — dark, Home — light, Settings — agents |
| Popovers & menus | command palette, model picker + effort, tool menu, context menu, colour picker, app menu, comment, export, toast, tooltip — dark and light |
| Components & tokens | `G/*` components (every screen is built from instances), tokens dark/light, type, shape, controls |
| Explorations | the four directions that were compared: A Citrus warm, B Graphite pro, C Soft glass, D Bold playful |

Colours, fonts and modes are variables themed on two axes, `dir` (citrus / graphite / glass / bold) and
`mode` (dark / light): a frame with `theme: { dir: "graphite", mode: "light" }` shows the light values.
PNGs of every frame are in `exports/`.

## Rebuilding it

`source/` has the client and the snippets that made the file, in order (A*, B*, C*, D* the directions,
G* the Graphite set): `pnpm build:cli`, `lemon serve design/lemon-redesign.pen`, then
`node design/source/mcp.mjs exec design/source/snippets/<file>.js`.

## Lemon issues found while doing this

1. **`lemon mcp --app` can't find `lemon serve` when `$USER` is unset** (containers, CI): the CLI falls back
   to `lemon-mcp-user.sock`, the engine listens on `lemon-mcp-<os user>.sock`. Workaround: `LEMON_MCP_PIPE`.
2. **`TakeScreenshot` of a nested frame ignores the `theme` set on its ancestors** — it draws the default theme.
3. **The contrast check doesn't composite `#RRGGBBAA` fills**, so text on a translucent tint is reported at
   ~1.3:1 when it's fine.
4. **`function` declarations in an `execute` snippet aren't defined** ("'N' is not defined"); `const N = () => …` works.
5. A text whose content starts with `$` is read as a variable (`"$canvas"` shows the colour's hex).
6. **`lemon inspect FILE | grep …` panics** ("failed printing to stdout: Resource temporarily unavailable"):
   stdout ends up non-blocking when piped. Redirecting to a file works.
