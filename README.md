# Lemon

A desktop design tool where AI agents and people design together on one infinite canvas. Agents run on
your own computer with your own AI subscription (Claude or Codex); nothing runs on our servers.

**Status:** early proof of the engine — document, layout, drawing and the agent's tool. Not usable yet.

## How it fits together

| Part | Folder | What it does |
|---|---|---|
| Document | `src/doc` | Pen's .pen format (schema 2.21) is the native file and document model: flat records in Yjs so people and agents can edit at the same time, read as a tree; pictures are files beside the .pen. |
| Layout | `src/layout` | Yoga (single-axis flexbox) positions every node; the automatic check finds clipped, overflowing, cut-off or low-contrast content by measuring. |
| Text | `src/text` | Fonts from Google Fonts; text measured and drawn by the same CanvasKit paragraphs. |
| Drawing | `src/render` | CanvasKit (Skia) draws the canvas and the agent's screenshots. |
| Sandbox | `src/sandbox` | QuickJS (WebAssembly) runs the agent's scripts with no access to the computer. |
| Agent | `src/agent` | The Claude Agent SDK (or Codex) with one tool, `execute`: a script against the document in Pen's API (Insert, Update, Get, …), all-or-nothing. |

The product name lives in one place: `product.json`.

## Development

```sh
pnpm install
pnpm test          # engine tests (downloads fonts into .cache/ the first time); the window's
                   # Present and prototype tests run in headless Chromium where Playwright is installed
pnpm typecheck
npx tsx scripts/proof.ts --name landing --prompt "A landing page for a coffee shop in Lisbon"
```

The proof script needs Claude Code installed and signed in (`claude auth status`).

### Running the app from source

```sh
pnpm dev     # the app, live: the window updates on save; Electron restarts when the main process changes
pnpm build   # build into out/
pnpm start   # run the built app
```

Optional developer settings (logging, opening a file, …) go in a `.env` file; `.env.example` lists them.
`.env` is read only when running from source. On Linux machines where Chromium's sandbox won't start,
use `pnpm dev --noSandbox`.

### Codex provider

Codex comes with Lemon (the `@openai/codex` package, pinned to the version Lemon is tested with),
so nothing needs installing. Sign in under Settings → Agents → Codex: it opens the browser for your
ChatGPT account, as `codex login` does, and Codex keeps the credentials (shared with a Codex CLI you
may also have). Pick a model from the OpenAI group of the model picker; the list comes from Codex and
is reused for ten minutes. The selected model's reasoning effort opens from its own row. Until the list
has loaded, **Codex (default)** lets Codex choose. Model and effort choices follow prompts from the
Dashboard into editor windows and team runs.

Codex supports canvas scripts, screenshots, failed-script repairs, streamed chat replies, Stop, and
both team modes. Canvas changes appear when each complete tool call arrives; Claude also previews
scripts while their arguments stream. Codex subscription runs report tokens, without a dollar cost.

The integration uses the local [Codex app server](https://learn.chatgpt.com/docs/app-server) and its
experimental dynamic-tool API. Start-up, authentication, model-access, and rate-limit errors appear
in chat. Team planning follows the selected provider.

## Releases

The app (Windows installer, Linux `.deb` and AppImage) and the `lemon` command line (six platforms, see
`cli/README.md`) are built from the same commit and published together on one GitHub Release, tagged
`v…`. Releases are made from `main` only (`.github/workflows/release.yml`).

**Every merge into `main` releases a new version.** Which one depends on `version` in `package.json`:

| `package.json` | What each merge into `main` releases |
|---|---|
| no higher than the newest release | the next patch: `v0.3.0` → `v0.3.1` → `v0.3.2` … |
| a higher version, e.g. `0.4.0` | `v0.4.0`, then patches from there |
| a pre-release of a higher version, e.g. `0.4.0-beta` | `v0.4.0-beta.1`, `v0.4.0-beta.2` … (marked as pre-releases) |

So to choose the next version, set it in `package.json` in the pull request: it's reviewed with the
change and released when that merges. A beta counts up on its own, so it doesn't need changing on
every merge; move it on to `0.4.0-rc.1` for release candidates and to `0.4.0` for the final release.
The version is written into the app and the CLI at build time only; nothing is committed back.

- **Skip a release:** put `[skip release]` in the pull request's title (with a rebase merge, in the
  last commit's message).
- **Release by hand:** Actions › Release › Run workflow, on `main`. Pick patch, minor or major to
  count up from the newest release, or type an exact version.
- **Release a tag:** push a `v…` tag on a commit that's on `main`, for that exact version.

A run on another branch, a tag on a commit that isn't on `main`, or a version that's already released
stops before anything is built. Pull requests into `main` build and test the app (`build.yml`) without
releasing; a `lemon-cli-v…` tag still makes a CLI-only release (`cli-release.yml`).
