# Lemon UI overhaul — design file

`lemon-redesign.pen` is the redesign of Lemon's own window, made **in Lemon, by Lemon's MCP tools**
(`lemon serve` + `lemon mcp`, driven by an outside agent). Open it in Lemon, or `lemon preview design/lemon-redesign.pen`.

**Direction picked: Graphite pro** — a quiet instrument: near-monochrome, hairlines, Geist + Geist Mono,
agents in teal / orange / pink. Floating islands stay; the layout is new:

- Top: file island (left), **Design / Prototype / Code** mode switch (centre), presence + share/export +
  **window buttons** (right). No OS title bar or menu strip: the empty strip between islands drags the
  window, File / Edit / View / Window / Help live in the **Lemon ⌄** menu (on Home too), and on macOS
  the traffic lights sit in the file island. The menu's top level is just File, Edit, View, Window and
  Help, then Settings and Quit; every file command is under File, as in `src/main/menu.ts`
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
| Agent states | idle (composing + suggestions), finished (summary, review/undo), thread open, team of 3 (split) — dark row, light row under it |
| Home & settings | Home — dark, Home — light, Settings — agents (dark and light) |
| Popovers & menus | command palette, model picker + effort, tool menu, context menu, colour picker, app menu, comment, export, toast, tooltip — dark and light |
| Components & tokens | `G/*` components (every screen is built from instances), tokens dark/light, type, shape, controls |
| Interaction states | every control in every state: buttons, fields, pickers, toggles, menu rows, layer rows, file tabs, chips, tooltips, busy — dark and light |
| Canvas interactions | hover, select, marquee, multi-select, resize, move with guides, measure, Alt-duplicate, draw, edit text, pen, rotate, notes / prompts / context / live pages, dropping files, zoom menu, pixel grid — dark and light |
| Inspector & panels | inspector for nothing selected, text, image, instance, several layers; font / effect / variable pickers, export; Components, Libraries, Slides tabs; variables & themes editor — dark and light |
| Modes & surfaces | Prototype mode (links + interactions panel), Present (prototype and slides), comments mode, browser picker, code mode, reviewing an agent's changes — dark row, light row under it |
| Agent flows | add context, @ mention, run options, queued ask, plan to agree, working, asks a question, stopped, error, finished, thread, link menu, history, empty, style gallery, shaders, workspace files, skills — dark and light |
| Settings | General, Appearance, Agents, Images, MCP, Skills, Shortcuts, custom provider form — dark row, light row under it |
| Home variants | list view + file menu, rename, empty design systems, first run, drop to open — dark row, light row under it |
| Dialogs & feedback | confirmations, toasts, save states, opening, missing fonts, empty canvas, offline — dark and light |
| App menu | the Lemon ⌄ menu: File, Edit, View, Window, Help, Settings, Quit. File holds new, open, open recent, save, save as, import, export and close tab. Every submenu open, greyed items on Home, keyboard use; the editor and Home with the menu open — dark and light |
| Explorations | the four directions that were compared: A Citrus warm, B Graphite pro, C Soft glass, D Bold playful |
| Picaso logo directions | logos for the app's new name: fifteen directions, each a sheet with the mark, the wordmark and the app icon on light and dark and at 64, 32 and 16 px (01 Two views, 02 One line, 03 Facets, 04 Blue period, 05 Palette, 06 Stroke & pointer, 07 The eye, 08 Selection, 09 Collage, 10 Dot matrix, 11 Two cursors, 12 Harlequin, 13 Easel π, 14 Drip P, 15 Fragments); above them, all fifteen icons at dock size on a dark and a light dock; under them, 08 Selection in six one-colour versions (black, white, periwinkle, blue, tone on tone, on periwinkle) |

Colours, fonts and modes are variables themed on two axes, `dir` (citrus / graphite / glass / bold) and
`mode` (dark / light): a frame with `theme: { dir: "graphite", mode: "light" }` shows the light values.
Every screen and sheet now has a light version: a light frame is named `… · light` (or `… — light`),
sits under its dark row or beside its dark sheet, and is the same frame with the light theme.
Present stays black in both modes on purpose: the player shouldn't change with the editor's theme.
PNGs of every frame are in `exports/` (`graphite-40` to `graphite-66` are the light versions, `graphite-67` to `graphite-72` the app menu).

## Clicking through it

The screens are wired with Lemon's own prototype links, so **Present** walks through the main flows:
Home → click a file → editor; the Design / Prototype / Code switch; the comment and browser tools;
play → Present → Exit; the command bar → composing → Send → finished → Review changes → Keep all;
Home's gear → every settings tab, the custom-provider form and back; grid ↔ list, the file menu →
Rename; the logo → Home; Lemon ⌄ → the app menu (File › Close tab, Settings and recent files go where they say). The light screens are wired the same way and only link to light screens.

State tokens added for interactions: `primaryHover`, `primaryPress`, `hover`, `press`, `guide`, `onGuide`.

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
7. ~~**A font that fails to load once is drawn in Inter for the rest of the session, with no warning.**~~
   Fixed. A face that fails is now logged with its error. It is tried again after 2 s, 10 s, 1 min, then every
   5 min. The check reports its text as `font-not-loaded`, and `Font()` lists it under `failedToLoad`. Once it
   loads, the text is measured, laid out and drawn again with it (`test/font-retry.test.ts`). Bodoni Moda,
   Playfair Display 800/900 and Urbanist 800 hit this while making the Picaso sheets, though the same downloads
   work from Node. Why they failed is still unknown; the warning will show it next time.
