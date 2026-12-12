# Pages support: research and plan

Goal: parity with pen.dev's pages, so a .pen file made in pen.dev opens and works in Lemon.

## TL;DR

- A current pen.dev file **won't open in Lemon today**.
- Pen's format moved from **2.21** (what Lemon reads) to **2.28**.
- Two changes in 2.28 break opening a file: **pages** and **variants**.
- Rough estimate: **2–3 weeks** for one person, for both.

## What pen.dev did

Pages shipped on 30 Nov 2026 (desktop v2.0.0, "Organize designs in pages…").

**In the file (schema 2.28):**

```ts
interface Page { type: "page"; id: string; name?: string; children?: Child[] }
interface Document {
  version: "2.28";
  themes?; imports?; variables?;   // still for the whole file, not per page
  /** The pages of the document, at least one. Node IDs are unique across the whole document. */
  children: Page[];
}
```

- The top-level `children` holds only pages. A file has at least one page.
- Each page is its own infinite canvas. Its children are placed in the page's own coordinates.
- Ids are unique across the whole file, so a component on one page should be usable on another. (Not stated outright; it follows from the unique ids.)
- Pen converts older files when it opens them, and saving writes the new format.

**In the app:**
- A page switcher at the bottom left, and a Pages list in the sidebar.
- Add, rename, reorder, duplicate, delete.
- The command-line tool can export a page by its id (changelog, 2 Dec).
- The changelog says nothing about the agent/MCP tools changing for pages.

**Other changes between 2.21 and 2.28 that Lemon lacks:**

| Change | Effect in Lemon today |
|---|---|
| `variants` node type; `reusable` can be a map of axis values; `ref.variant` | **File fails to open** (unknown node type) |
| `glass` effect | Kept in the file, not drawn |
| `strokeDash` | Kept in the file, not drawn |
| Note `color` | Kept in the file, not drawn |
| `line`, `prompt`, `context` no longer in Pen's list of node types | Lemon still writes them. Pen may refuse a file that has them: **needs testing** |

## Where Lemon stands

- `src/doc/file.ts` reads top-level `children` as plain nodes. A `"page"` type is unknown, so it fails with "unknown type".
- Everything hangs off one root, `ROOT_ID = "document"` (`src/doc/schema.ts`). 26 files assume it, mostly `src/agent/script-api.ts`, `src/doc/store.ts`, `src/doc/live.ts` and the canvas and left panel.

## Plan

1. **Open and save 2.28 (~2–3 days).** Read pages. Wrap older files in one page so they still open. Save as 2.28.
2. **Document model (~3–5 days).** Make pages real nodes under the root. Anything that means "top level" becomes "the current page". Each window remembers its current page; that isn't saved in the file.
3. **Pages UI (~2–3 days).** Switcher, sidebar list, the five actions, undo, scroll and zoom per page.
4. **Agent (~2 days).** New items go into the current page. Reading the document lists its pages. Screenshots and the automatic layout check work per page. Update the agent's instructions.
5. **Variants (~3–5 days).** Needed for parity: without it, many pen.dev files still won't open.
6. **Catch-up (~1 day).** Draw glass, dashes and note colour. Decide what to do with `line`, `prompt` and `context` when saving.

## What I need from you (from pen.dev on your machine)

Put everything in `test/fixtures/pen-2.28/`. These become the test files.

1. **`pages.pen`**: a new file with:
   - 3 or more pages: one renamed, one left empty, and the order changed from the default
   - a component (button) on page 1, used on page 2, with an override (changed label)
   - a component with **variants** on 2 axes (e.g. size: small/large, state: default/hover), and an instance that picks a non-default variant
   - variables with a light/dark theme, and a frame set to dark
   - one image fill, so the `images/` folder comes along
2. **`converted.pen`**: open Lemon's `test/fixtures/sample.pen` in pen.dev, change nothing, save as a copy. This shows exactly how Pen converts a 2.21 file.
3. **`legacy-types.pen`**: a Lemon-made file that has a `line`, a `prompt` and a `context` node, opened in pen.dev. Tell me whether it opens and what Pen saves.
4. **Pen's agent tools**: the list of tools its MCP server offers, with their parameters. Ask Claude Code or Cursor connected to Pen to "list the pen.dev MCP tools and their parameters", then paste the result into `pen-mcp-tools.md`. This shows whether Pen's tools changed for pages.
5. **Screenshots** of the page switcher and the Pages list, for matching the UI.
6. Your answer: **ship variants together with pages?** (Recommended: yes.)

## Sources

- pen.dev format docs, updated 10 Dec 2026: https://docs.pen.dev/for-developers/the-pen-format
- pen.dev changelog: https://www.pen.dev/changelog
