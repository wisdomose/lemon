// One file tab and the design file it shows (Pen keeps open files as tabs of one window, shell.ts).
// The tab's page shows the document and sends its changes back as Yjs updates; the agent works on the
// same document here.
// The file is saved about a second after a change (at most once a second while changes keep coming),
// and when the tab closes. A new file goes to the Drafts folder on its first change. The file's
// picture for the Dashboard is redrawn a little after the saves stop, and on close.
import { app, dialog, type BaseWindow, type WebContentsView } from "electron";
import { appendFileSync, existsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import * as Y from "yjs";
import { LOAD_ORIGIN, PersonChange, REPAIR, agentClientId, repairTree, touchesTree } from "../doc/live.js";
import { getVars, insertBatch, insertBatchSteps, nodesOf, onlyView, pageIds } from "../doc/store.js";
import { PRODUCT } from "../product.js";
import type { Engine } from "../engine.js";
import type { Sandbox } from "../sandbox/sandbox.js";
import type { ScriptRuns } from "../agent/runs.js";
import { AGENTS, type Team } from "../agent/models.js";
import { runAgent, type AgentStats, type Variants } from "../agent/agent.js";
import type { Attachment } from "../agent/attachments.js";
import { runTeam, type TaggedEvent } from "../agent/team.js";
import type { ServerSignIns } from "../agent/mcp-servers.js";
import { resolveProviderModel } from "./provider-store.js";
import { thumbnail } from "../render/thumbnail.js";
import { EXT, addRecent, displayName, isDraft, newDraftPath, readPenParts, withoutExt, writePen, writePenAsync, writeThumb, writeThumbAsync } from "./files.js";
import { PICTURES_SAVED, assetsOf, setPictureReader } from "../doc/assets.js";
import { pictureFile, picturesBeside } from "../doc/picture-files.js";
import { page, reachable, type FileTab, type TabInfo } from "./shell.js";
import { BrowserPages } from "./browser-pages.js";
import { Scripts } from "./scripts.js";
import { Comments } from "./comments.js";
import { Debounced, UpdateBatcher } from "./coalesce.js";
import { IncrementalTree } from "../doc/incremental.js";
import { measureAhead } from "../text/measure-ahead.js";
import { PAGE_LOAD, WINDOW_COPY_RECORDS, WindowCopy, windowShare } from "../doc/window-copy.js";
import { fillMeta, readPictures, type PenParts } from "../doc/file.js";
import type { MeasuredText } from "../text/paragraph.js";
import { LOADING, OnDemand, type Rect } from "../doc/on-demand.js";
import { FileSource, indexFile, isHuge, keepIndex, memoryCap, writeHuge } from "./huge-file.js";

/** How long after a change the file is written. */
const SAVE_AFTER_MS = 1000;
/** A huge file (doc/on-demand.ts) is written afresh each time, gigabytes of it: not as often. */
const HUGE_SAVE_AFTER_MS = Number(process.env.LEMON_HUGE_SAVE_MS) || 30_000;
/** How often a huge file's memory use is looked at (against the cap: main/huge-file.ts). */
const MEMORY_EVERY_MS = 3000;
/** How long after the last save the file's picture is redrawn. */
const THUMB_AFTER_MS = 3000;
/** Changes go to the window at most once a frame, merged. */
const SEND_EVERY_MS = 16;
/** Live pages, scripts and the saved state follow the document once its changes pause this long. */
const SETTLE_MS = 50;

/** Writes of closed tabs' last edits that wait for a save already under way. */
const closeSaves = new Set<Promise<void>>();
/** Settles once closed tabs' last edits are written; undefined when none are waiting. The app waits for it before quitting. */
export function pendingSaves(): Promise<void> | undefined {
  return closeSaves.size ? Promise.allSettled([...closeSaves]).then(() => undefined) : undefined;
}

/** A prompt to start the agent with once the window is ready (sent from the Dashboard). */
export interface StartPrompt {
  /** What the chat shows. */
  text: string;
  /** What the agent is sent. */
  forAgent: string;
  model?: string;
  /** Codex reasoning effort carried from the Dashboard into the new editor. */
  effort?: string;
  /** Several agents (from the Dashboard's ⚡ choice). */
  team?: Team;
  /** More variations after the first design (the Dashboard's ▦ choice, "Let it cook"). */
  cook?: Variants;
}

export type SaveState = "saved" | "saving" | "error";

/** Something the window tells the person once it opens (what an import brought over). */
export interface Notice {
  title: string;
  details: string[];
}

/** A document made elsewhere (an imported Pen file): it opens as a new draft named `name`. */
export interface Seed {
  state: Uint8Array;
  name: string;
  notice?: Notice;
}
export interface FileInfo {
  name: string;
  state: SaveState;
  /** Why the last save failed. */
  error?: string;
  draft: boolean;
}

export interface Shared {
  engine: Engine;
  sandbox: Sandbox;
  /** Where agents' scripts run (a utility process); `forget` lets go of a closed document's copy. */
  runs?: ScriptRuns & {
    forget?(doc: Y.Doc): void;
    thumbnail?(doc: Y.Doc): Promise<Uint8Array | undefined>;
    /** Where the document's file is (its pictures are beside it), and that it moved. */
    home?(doc: Y.Doc, path: () => string | null): void;
    moved?(doc: Y.Doc): void;
  };
  /** The address of one of the window's pages ("index" is the editor, "dashboard" the Dashboard). */
  pageUrl: (page: "index" | "dashboard") => string;
  preload: string;
  log: (msg: string) => void;
  /** Developer runs (captures, scripted prompts) don't write files. */
  noSave: boolean;
  /** Called when a tab closes, or a file is created, moved or redrawn (the menu and Dashboard follow). */
  changed: () => void;
  /** A tab's name or saved state changed (the tab strips follow). */
  tabsChanged: () => void;
  /** The window, for dialogs. */
  window: () => BaseWindow | undefined;
  /** Shows the tab in the window (an agent pointed at something in it). */
  reveal?: (tab: Editor) => void;
  /** The MCP servers the person added in Settings → MCP, with their sign-ins, for the agents. */
  signIns?: ServerSignIns;
}

export class Editor implements FileTab {
  readonly doc = new Y.Doc();
  readonly view: WebContentsView;
  /** Resolves once the initial document load & hydration completes (parallel with renderer boot). */
  readonly ready: Promise<void>;
  /** Resolves once the window can have the document: a big file's window gets its share before the whole document is made. */
  readonly windowReady: Promise<void>;
  private windowIsReady!: () => void;
  /** The live pages of the file's browser nodes. */
  readonly pages: BrowserPages;
  /** The file's script nodes, run beside it. */
  readonly scripts: Scripts;
  /** The file's comments, kept beside the app's data. */
  readonly comments: Comments;
  /** The origin of the window's changes in this document. */
  readonly fromWindow: PersonChange;
  /** Changes on their way to the window. */
  private readonly toWindow: UpdateBatcher;
  /** What the window has of a big document (its pages so far); undefined when it has all of it. */
  private copy: WindowCopy | undefined;
  /** A file too big to read whole: what of it the document holds (doc/on-demand.ts). */
  private od: OnDemand | undefined;
  private odSource: FileSource | undefined;
  /** The part of a page the window shows (a huge file reads what is there). */
  private odView: { page: string; rect: Rect; view?: Rect | undefined } | undefined;
  private memoryTimer: NodeJS.Timeout | undefined;
  /** A huge file's index being kept after a save. */
  private keeping: Promise<void> | undefined;
  /** Following the document once its changes pause: live pages, scripts, saving. */
  private readonly settled: Debounced;
  path: string | null;
  private state: SaveState = "saved";
  private error: string | undefined;
  private dirty = false;
  private closed = false;
  private timer: NodeJS.Timeout | undefined;
  private lastEditAt = 0;
  private firstUnflushedAt = 0;
  private flushing: Promise<void> | undefined;
  private flushAgain = false;
  /** The agent runs going on, by the chat conversation each belongs to (several can run at once). */
  private running = new Map<string, AbortController>();
  private thumbTimer: NodeJS.Timeout | undefined;
  /** Nothing has been changed since the window opened on a new file. */
  pristine: boolean;
  /** The canvas's selected node ids, as the window reports them (for outside agents). */
  selection: string[] = [];

  /** An outside agent points the person at these elements (MCP highlight): the canvas goes to them. */
  highlight(ids: string[], note: string | undefined, who: string): void {
    if (reachable(this.page)) this.page.send("canvas:highlight", { ids, ...(note ? { note } : {}), who });
  }

  /** Opens `path` (a design file, or a raw .yjs state for developer captures), or a new file. */
  constructor(
    private readonly shared: Shared,
    path?: string,
    private startPrompt?: StartPrompt,
    seed?: Seed,
  ) {
    // Agents write to this copy directly, statement by statement: it loses same-moment ties to people (doc/live.ts).
    this.doc.clientID = agentClientId();
    this.notice = seed?.notice;
    const initialPath = seed ? (shared.noSave ? undefined : newDraftPath(seed.name)) : path?.endsWith(".yjs") ? undefined : path;
    // A new file starts empty (decided 26 Oct 2026; Pen starts with an 800 × 600 frame).
    this.path = initialPath ?? null;
    // Pictures stay in their files beside this one, wherever it is; each is read when it is drawn.
    setPictureReader(this.doc, picturesBeside(() => this.path));
    shared.runs?.home?.(this.doc, () => this.path);
    this.pristine = !seed && !path;

    this.view = page(shared.preload);
    // A benchmark's window keeps drawing when other windows cover it (scripts/bench-volume.ts).
    if (process.env.LEMON_BENCH) this.view.webContents.setBackgroundThrottling(false);
    const { log } = shared;
    if (process.env.LEMON_LOG) {
      const wc = this.view.webContents;
      wc.on("dom-ready", () => log("window dom ready"));
      wc.on("console-message", (e) => log(`[window] ${e.level}: ${e.message}`));
      wc.on("did-fail-load", (_e, code, desc) => log(`[window] failed to load: ${code} ${desc}`));
      wc.on("render-process-gone", (_e, d) => log(`[window] gone: ${d.reason}`));
    }

    // The window's changes carry its own origin, so they are not echoed back and agents can tell
    // them apart (see doc/live.ts). Others go to it at most once a frame, merged into one update.
    const fromWindow = new PersonChange(this.view.webContents.id);
    this.toWindow = new UpdateBatcher((u) => reachable(this.page) && this.page.send("doc:update", u), SEND_EVERY_MS);
    this.settled = new Debounced(() => {
      this.pages.sync();
      // changed() first: a new file gets its place in Drafts, so its scripts resolve beside it.
      this.changed();
      this.scripts.sync();
    }, SETTLE_MS);
    this.fromWindow = fromWindow;
    this.pages = new BrowserPages(this.doc, () => (reachable(this.page) ? this.page : undefined));
    this.scripts = new Scripts(this.doc, shared.sandbox, () => this.path, () => (reachable(this.page) ? this.page : undefined));
    this.comments = new Comments(this.doc);

    let pageLoaded = false;
    let docLoaded = false;
    const syncPage = () => {
      if (this.closed) return;
      this.pages.sync();
      this.pages.repaint();
      this.scripts.sync();
      this.scripts.resend();
    };
    const scheduleSyncPage = () => setImmediate(syncPage);
    // Start loading the renderer view immediately so CanvasKit/React boot overlaps with file read + Y.Doc hydration.
    void this.page.loadURL(shared.pageUrl("index"));
    this.page.on("did-finish-load", () => {
      pageLoaded = true;
      if (docLoaded && !this.closed) scheduleSyncPage();
    });

    let windowFailed!: (e: unknown) => void;
    this.windowReady = new Promise<void>((resolve, reject) => ((this.windowIsReady = resolve), (windowFailed = reject)));
    this.windowReady.catch(() => undefined);
    // The window shapes the same text again unless it is measured here while it starts (big files).
    void this.windowReady.then(() => {
      if (!this.closed) this.measuring = this.measureText();
    });
    this.ready = this.loadInitial(path, seed, fromWindow).then(() => {
      if (this.closed) return;
      docLoaded = true;
      if (pageLoaded) scheduleSyncPage();
      if (seed && this.path) {
        this.dirty = true;
        void this.flush();
      }
    });
    this.ready.then(this.windowIsReady, windowFailed);
  }

  /** Resolved once the window has been sent the document (see docState). */
  private readonly stateSent = (() => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
  })();

  /** The document as an update, for the window to start from. */
  async docState(): Promise<Uint8Array> {
    await this.windowReady;
    const state = this.copy ? this.copy.state() : Y.encodeStateAsUpdate(this.doc);
    this.shared.log(`document sent to the window (${(state.byteLength / 2 ** 20).toFixed(1)} MB)`);
    this.stateSent.resolve();
    return state;
  }

  /**
   * Page `id`'s records for a window about to show it, as an update, when it doesn't have them yet
   * (a big document: doc/window-copy.ts). What was on its way to the window goes first.
   */
  async loadPage(id: string): Promise<Uint8Array | undefined> {
    await this.ready;
    if (!this.copy || this.closed) return undefined;
    this.toWindow.flush();
    return this.copy.loadPage(id);
  }

  /** The document's text measured for the window as it starts (see text/measure-ahead.ts), until it takes it. */
  private measuring: Promise<MeasuredText> | undefined;

  private async measureText(): Promise<MeasuredText> {
    const none: MeasuredText = { keys: [], sizes: new Float64Array() };
    try {
      // The window's document goes first: it waits for that, and only then for this (or up to a second,
      // for a window that asks late).
      await Promise.race([this.stateSent.promise, new Promise((r) => setTimeout(r, 1000))]);
      await new Promise((r) => setTimeout(r, 16));
      if (this.closed) return none;
      const doc = this.copy?.doc ?? this.doc;
      const tree = new IncrementalTree(doc).build();
      return await measureAhead(this.shared.engine, tree, getVars(doc), () => this.closed);
    } catch (e) {
      this.shared.log(`measuring text ahead failed: ${e instanceof Error ? e.message : String(e)}`);
      return none;
    }
  }

  /** The text measured for the window as it opens, once (later asks, a reloaded window, get none). */
  async measuredText(): Promise<MeasuredText> {
    const none: MeasuredText = { keys: [], sizes: new Float64Array() };
    await this.windowReady.catch(() => undefined);
    const m = this.measuring;
    this.measuring = undefined;
    return m ? await m : none;
  }

  private async loadInitial(path: string | undefined, seed: Seed | undefined, fromWindow: PersonChange): Promise<void> {
    if (seed) {
      Y.applyUpdate(this.doc, seed.state, LOAD_ORIGIN);
    } else if (path?.endsWith(".yjs")) {
      const bytes = await readFile(path);
      if (this.closed) return;
      Y.applyUpdate(this.doc, bytes, LOAD_ORIGIN);
    } else if (path && isHuge(statSync(path).size)) {
      await this.openHuge(path);
      addRecent(path);
    } else if (path) {
      const opened = performance.now();
      const parts = await readPenParts(path);
      if (this.closed) return;
      this.shared.log(`read ${parts.records} nodes in ${Math.round(performance.now() - opened)} ms`);
      if (this.bigFile(parts)) {
        // The window's share first (the page it shows, the components), from the file: it opens on
        // that while the whole document is made here, a little at a time.
        const { page, keep } = windowShare(parts.children);
        this.startCopy(
          WindowCopy.ahead(fromWindow, page, (d) => {
            for (const _ of insertBatchSteps(d, parts.children, keep)) void _;
            fillMeta(d, parts);
          }),
          fromWindow,
        );
        this.windowIsReady();
        this.shared.log(`window's share (${this.copy!.stats().records} records) ready in ${Math.round(performance.now() - opened)} ms`);
        await this.fillInSteps(parts);
        if (this.closed) return;
        this.shared.log(`whole document made in ${Math.round(performance.now() - opened)} ms`);
      } else {
        this.doc.transact(() => {
          insertBatch(this.doc, parts.children);
          fillMeta(this.doc, parts);
        });
      }
      const report = readPictures(this.doc, parts, picturesBeside(() => this.path));
      if (report.missingPictures.length) {
        this.notice = {
          title: `${report.missingPictures.length} picture${report.missingPictures.length > 1 ? "s" : ""} not found`,
          details: report.missingPictures.map((u) => `${u} isn't beside the file.`),
        };
      }
      addRecent(path);
    }
    if (this.closed) return;
    // Load persisted comments now that `metaOf(this.doc)` (including `fileToken`) is hydrated.
    this.comments.load();
    if (!this.copy && !this.od && this.bigFile({ records: nodesOf(this.doc).size, pages: pageIds(this.doc).length })) this.startCopy(new WindowCopy(fromWindow, this.doc), fromWindow);
    this.doc.on("update", (update: Uint8Array, origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
      if (!this.copy && origin !== fromWindow) this.toWindow.push(update);
      // A huge file's nodes read or let go: nothing changed.
      if (origin === LOADING) return;
      // Saved pictures leaving the document: nothing to repair, follow or save.
      if (origin === PICTURES_SAVED) return;
      // Showing another page changes nothing in the file.
      if (onlyView(this.doc, tr)) return;
      // Concurrent edits can leave nodes inside a deleted frame, or two frames inside each other: only
      // a change that deleted, moved or added a node can.
      if (origin !== REPAIR && touchesTree(this.doc, tr)) repairTree(this.doc);
      this.settled.call();
    });
    // A copy made ahead (from the file): what the window did meanwhile comes now, as its changes.
    this.copy?.attach(this.doc);
  }

  /** Where huge files' indexes are kept between openings. */
  private get indexDir(): string {
    return join(app.getPath("userData"), "indexes");
  }

  /** Opens a file too big to read whole: its index, then its pages and components (doc/on-demand.ts). */
  private async openHuge(path: string): Promise<void> {
    const { log } = this.shared;
    const opened = performance.now();
    let told = 0;
    const { index, kept } = await indexFile(path, {
      cacheDir: this.indexDir,
      worker: join(import.meta.dirname, "index-worker.js"),
      log,
      progress: (done) => {
        if (reachable(this.page)) this.page.send("doc:opening", `Opening a ${(statSync(path).size / 2 ** 30).toFixed(1)} GB file: looking through it, ${Math.round(done * 100)}%. The next time it opens at once.`);
        if (done - told < 0.1) return;
        told = done;
        log(`indexing ${Math.round(done * 100)}%`);
      },
    });
    if (this.closed) return;
    let nodes = 0;
    let bytes = 0;
    for (const p of index.pages) (nodes += p.nodes.length), (bytes += p.nodes.bytes);
    const { cap, budget } = memoryCap(bytes);
    log(`${kept ? "index kept from before" : "indexed"}: ${(index.size / 2 ** 30).toFixed(2)} GB, ${index.pages.length} pages, ${nodes} top-level nodes (index ${(bytes / 2 ** 20).toFixed(0)} MB) in ${Math.round(performance.now() - opened)} ms`);
    log(`memory cap ${(cap / 2 ** 30).toFixed(1)} GB: holds up to ${(budget / 2 ** 20).toFixed(0)} MB of the file`);
    this.odSource = await FileSource.open(path);
    this.od = new OnDemand(this.doc, index, this.odSource, { budget });
    await this.od.open();
    log(`opened a part at a time in ${Math.round(performance.now() - opened)} ms (${this.od.stats().nodes} top-level nodes held)`);
    this.watchMemory(cap, budget);
  }

  /** Keeps the app under its memory cap: past it, the document holds less (and more again once well under). */
  private watchMemory(cap: number, budget: number): void {
    this.memoryTimer = setInterval(() => {
      const od = this.od;
      if (!od || this.closed) return;
      const used = app.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize * 1024, 0);
      if (used > cap) {
        od.budget = Math.max(4 << 20, Math.floor(od.budget * 0.75));
        this.shared.log(`memory ${(used / 2 ** 30).toFixed(2)} GB is over the cap (${(cap / 2 ** 30).toFixed(1)} GB): holds up to ${(od.budget / 2 ** 20).toFixed(0)} MB of the file now`);
        if (this.odView) void this.showPart(this.odView.page, this.odView.rect, this.odView.view);
      } else if (used < cap * 0.6 && od.budget < budget) od.budget = Math.min(budget, Math.ceil(od.budget * 1.25));
    }, MEMORY_EVERY_MS);
  }

  /** A huge file's pages, and what each one's nodes cover, for the window; null for any other file. */
  async hugeInfo(): Promise<{ pages: { id: string; box: Rect | null }[] } | null> {
    await this.ready;
    const od = this.od;
    if (!od) return null;
    return { pages: pageIds(this.doc).map((id) => ({ id, box: od.pageBounds(id) ?? null })) };
  }

  /** The window shows `rect` of page `page`: what is there is read. Resolves to boxes for what isn't, once read. */
  async showPart(page: string, rect: Rect, view?: Rect): Promise<Float32Array> {
    await this.ready;
    const od = this.od;
    if (!od || this.closed) return new Float32Array();
    this.odView = { page, rect, view };
    await od.show(page, view ?? rect, view ? rect : undefined);
    // What was read goes to the window before the boxes standing for it leave.
    this.toWindow.flush();
    return od.ghosts(page, rect);
  }

  /** Boxes for what of `rect` of page `page` the document doesn't hold (a huge file), at once. */
  async ghosts(page: string, rect: Rect): Promise<Float32Array> {
    await this.ready;
    return this.od?.ghosts(page, rect) ?? new Float32Array();
  }

  /** Writes a huge document's file to `target` (main/huge-file.ts), then goes on from the new file. */
  private async writeHugeFile(target: string, options: { all?: boolean } = {}): Promise<void> {
    const od = this.od!;
    const began = performance.now();
    let index: Awaited<ReturnType<typeof writeHuge>> | undefined;
    try {
      await writePenAsync(target, this.doc, { ...options, text: async (temp) => void (index = await writeHuge(od, temp)) });
    } catch (e) {
      if (index) od.abandon();
      throw e;
    }
    const source = await FileSource.open(target);
    const old = this.odSource;
    this.odSource = source;
    od.adopt(index!, source);
    await old?.close();
    // Kept for the next opening (closing waits for it).
    this.keeping = keepIndex(this.indexDir, target, index!);
    this.lastSaveMs = performance.now() - began;
    this.shared.log(`saved ${(index!.size / 2 ** 30).toFixed(2)} GB in ${Math.round(this.lastSaveMs)} ms`);
  }

  /** Whether the window gets the document a page at a time (doc/window-copy.ts). LEMON_WINDOW_COPY=always|never overrides. */
  private bigFile(file: PenParts | { records: number; pages: number }): boolean {
    const mode = process.env.LEMON_WINDOW_COPY;
    if (mode === "always" || mode === "never") return mode === "always";
    const pages = "pages" in file ? file.pages : file.children.filter((c) => c.type === "page").length;
    return file.records >= WINDOW_COPY_RECORDS && pages > 1;
  }

  /** The window replicates `copy`; the copy follows the document (and the document it). */
  private startCopy(copy: WindowCopy, fromWindow: PersonChange): void {
    this.copy = copy;
    copy.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== fromWindow && origin !== PAGE_LOAD) this.toWindow.push(update);
    });
  }

  /** Makes the document from a read file a little at a time, so the window (and all else here) goes on meanwhile. */
  private async fillInSteps(parts: PenParts): Promise<void> {
    const steps = insertBatchSteps(this.doc, parts.children, undefined, 2_000);
    for (let done = false; !done; ) {
      const until = performance.now() + 40;
      this.doc.transact(() => {
        while (!done && performance.now() < until) done = !!steps.next().done;
      });
      if (this.closed) return;
      if (!done) await new Promise((r) => setImmediate(r));
    }
    this.doc.transact(() => fillMeta(this.doc, parts));
  }

  /** The tab's page. */
  get page() {
    return this.view.webContents;
  }

  tab(): TabInfo {
    return { id: this.page.id, name: displayName(this.path), path: this.path, edited: this.dirty || this.state !== "saved" };
  }

  /** The tab is closing (or the window): stop the agent, write the file and its picture. */
  closing(): void {
    this.closed = true;
    for (const run of this.running.values()) run.abort();
    this.settled.now();
    this.toWindow.dispose();
    this.pages.dispose();
    this.scripts.dispose();
    this.comments.dispose();
    this.copy?.dispose();
    this.shared.runs?.forget?.(this.doc);
    clearTimeout(this.timer);
    this.timer = undefined;
    clearInterval(this.memoryTimer);
    if (this.od) {
      // A huge file is written afresh, gigabytes of it: the app waits for that before it quits.
      const od = this.od;
      const last = (async () => {
        if (this.flushing) await this.flushing.catch(() => undefined);
        if (this.dirty && this.path) {
          try {
            this.dirty = false;
            await this.writeHugeFile(this.path);
          } catch (e) {
            this.shared.log(`save failed on close: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        od.dispose();
        await this.keeping;
        await this.odSource?.close();
      })();
      closeSaves.add(last);
      void last.finally(() => closeSaves.delete(last));
    } else if (this.dirty && this.path) {
      const target = this.path;
      if (!this.flushing) {
        try {
          writePen(target, this.doc);
          this.dirty = false;
        } catch (e) {
          this.shared.log(`save failed on close: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        // A write is under way: the last edits are written once it ends. The app waits for this
        // before it quits (see pendingSaves).
        const last = this.flushing.then(() => {
          if (this.dirty && this.path) {
            try {
              writePen(this.path, this.doc);
              this.dirty = false;
            } catch (e) {
              this.shared.log(`save failed on close: ${e instanceof Error ? e.message : String(e)}`);
            }
          }
        });
        closeSaves.add(last);
        void last.finally(() => closeSaves.delete(last));
      }
    }
    if (this.thumbTimer) void this.redrawThumb();
    this.shared.changed();
  }

  private notice: Notice | undefined;
  /** What to tell the person when the window opens, once (the window asks when it is ready). */
  takeNotice(): Notice | undefined {
    const n = this.notice;
    this.notice = undefined;
    return n;
  }

  /** A picture's bytes for the window: one the document still carries, or its file beside this one. */
  async pictureBytes(url: string): Promise<Uint8Array | null> {
    const carried = assetsOf(this.doc).get(url);
    if (carried) return carried;
    if (!this.path) return null;
    try {
      return new Uint8Array(await readFile(pictureFile(this.path, url)));
    } catch {
      return null;
    }
  }

  /** Applies a change made in the window. */
  push(update: Uint8Array): void {
    if (this.copy) this.copy.push(update);
    else Y.applyUpdate(this.doc, update, this.fromWindow);
  }

  info(): FileInfo {
    return {
      name: displayName(this.path),
      state: this.state,
      ...(this.error ? { error: this.error } : {}),
      draft: !this.path || isDraft(this.path),
    };
  }

  private tell(): void {
    if (!reachable(this.page)) return;
    this.page.send("file:info", this.info());
    this.shared.tabsChanged();
  }

  /** The document changed: save soon (a new file gets its place in Drafts now). */
  private changed(): void {
    this.pristine = false;
    if (this.shared.noSave) return;
    const now = performance.now();
    this.lastEditAt = now;
    if (!this.dirty) this.firstUnflushedAt = now;
    if (!this.path) {
      this.path = newDraftPath();
      this.shared.runs?.moved?.(this.doc);
      addRecent(this.path);
      this.shared.changed();
    }
    this.dirty = true;
    if (this.state !== "saving") ((this.state = "saving"), this.tell());
    this.timer ??= setTimeout(() => void this.autoFlush(), this.saveAfter());
  }

  /** How long after a change the file is written: a huge one's saves take minutes, so at most a tenth of the time goes to saving. */
  private saveAfter(): number {
    return this.od ? Math.max(HUGE_SAVE_AFTER_MS, this.lastSaveMs * 10) : SAVE_AFTER_MS;
  }
  /** How long the last save of a huge file took. */
  private lastSaveMs = 0;

  /** Auto-save timer: defers briefly if edits are actively streaming, with a 5s max deferral cap. */
  private autoFlush(): Promise<void> {
    this.timer = undefined;
    if (!this.dirty || !this.path || this.closed) return Promise.resolve();
    const now = performance.now();
    if (now - this.lastEditAt < 250 && now - this.firstUnflushedAt < (this.od ? this.saveAfter() : 5000)) {
      this.timer = setTimeout(() => void this.autoFlush(), 250);
      return Promise.resolve();
    }
    return this.flush();
  }

  /** Writes the file asynchronously if anything changed since the last write. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty || !this.path) return this.flushing ?? Promise.resolve();
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      try {
        do {
          this.flushAgain = false;
          if (!this.dirty || !this.path) break;
          this.dirty = false;
          const target = this.path;
          try {
            if (this.od) await this.writeHugeFile(target);
            else await writePenAsync(target, this.doc);
            if (!this.dirty && !this.flushAgain) {
              this.state = "saved";
              this.error = undefined;
              clearTimeout(this.thumbTimer);
              if (!this.closed) this.thumbTimer = setTimeout(() => void this.redrawThumb(), THUMB_AFTER_MS);
            }
          } catch (e) {
            this.dirty = true;
            this.state = "error";
            this.error = e instanceof Error ? e.message : String(e);
            this.shared.log(`save failed: ${this.error}`);
            this.tell();
            break;
          }
          this.tell();
        } while (this.dirty || this.flushAgain);
      } finally {
        this.flushing = undefined;
      }
    })();
    return this.flushing;
  }

  /** Redraws the file's picture for the Dashboard (delegated to WorkerScripts when available). */
  private async redrawThumb(): Promise<void> {
    clearTimeout(this.thumbTimer);
    this.thumbTimer = undefined;
    const path = this.path;
    if (!path) return;
    try {
      // Drawn and encoded in the scripts' utility process when there is one.
      const png = await (this.shared.runs?.thumbnail ? this.shared.runs.thumbnail(this.doc) : thumbnail(this.shared.engine, this.doc));
      await writeThumbAsync(path, png);
      this.shared.changed();
    } catch (e) {
      this.shared.log(`picture failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The prompt to start with, once (the window asks when it is ready). */
  takeStartPrompt(): StartPrompt | undefined {
    const p = this.startPrompt;
    this.startPrompt = undefined;
    return p;
  }

  /** Ctrl+S: a file somewhere of the person's choosing is written now; a draft asks where to keep it. */
  async save(): Promise<void> {
    if (!this.path || isDraft(this.path)) return this.saveAs();
    this.dirty = true;
    await this.flush();
  }

  /** Save As: writes the file where the person chooses; a draft moves there (it leaves Drafts). */
  async saveAs(): Promise<void> {
    const name = this.path ? withoutExt(this.path) : "Untitled";
    const win = this.shared.window();
    const options = {
      defaultPath: join(app.getPath("documents"), `${name}${EXT}`),
      filters: [{ name: "Pen design", extensions: [PRODUCT.fileExtension] }],
    };
    const r = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
    if (r.canceled || !r.filePath) return;
    const target = r.filePath.endsWith(EXT) ? r.filePath : `${r.filePath}${EXT}`;
    // Another write may start while one is awaited: wait until none is running.
    while (this.flushing) await this.flushing;
    clearTimeout(this.timer);
    this.timer = undefined;
    // This write counts as the running flush: an auto-save or a close during it waits for it (and then
    // writes to the new place) instead of writing to the draft that is about to be removed.
    const wasDirty = this.dirty;
    this.dirty = false;
    this.flushAgain = false;
    let failure: { error: unknown } | undefined;
    const writing = (async () => {
      try {
        // Every picture comes along (read from beside the file as it is now).
        if (this.od) await this.writeHugeFile(target, { all: true });
        else await writePenAsync(target, this.doc, { all: true });
      } catch (error) {
        failure = { error };
      } finally {
        this.flushing = undefined;
      }
    })();
    this.flushing = writing;
    await writing;
    // Edits made while it was writing are not in the file yet.
    const changedMeanwhile = this.dirty || this.flushAgain;
    this.flushAgain = false;
    if (failure) {
      this.dirty = wasDirty || changedMeanwhile;
      if (this.dirty && this.path && !this.closed) {
        this.timer ??= setTimeout(() => void this.autoFlush(), SAVE_AFTER_MS);
      }
      const e = failure.error;
      dialog.showErrorBox("Couldn't save", e instanceof Error ? e.message : String(e));
      return;
    }
    const old = this.path;
    this.path = target;
    this.dirty = changedMeanwhile;
    this.state = changedMeanwhile ? "saving" : "saved";
    this.error = undefined;
    if (changedMeanwhile && !this.closed) void this.flush();
    if (old && old !== target && isDraft(old)) {
      if (existsSync(old)) unlinkSync(old);
      writeThumb(old, undefined);
    }
    this.shared.runs?.moved?.(this.doc);
    void this.redrawThumb();
    this.scripts.sync(true);
    addRecent(target);
    this.shared.changed();
    this.tell();
  }

  /** Asks for a script file; its path relative to this file ("./bars.js"), or absolute for a new file. */
  async chooseScript(): Promise<string | undefined> {
    const win = this.shared.window();
    const options: Electron.OpenDialogOptions = { properties: ["openFile"], filters: [{ name: "Script", extensions: ["js", "mjs"] }] };
    if (this.path) options.defaultPath = dirname(this.path);
    const r = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    const picked = r.filePaths[0];
    if (r.canceled || !picked) return undefined;
    if (!this.path) return picked;
    const rel = relative(dirname(this.path), picked).replaceAll("\\", "/");
    return rel.startsWith(".") || /^[A-Za-z]:/.test(rel) ? rel : `./${rel}`;
  }

  /** The file was renamed on Home: it is at `to` now. */
  renamed(to: string): void {
    this.path = to;
    this.shared.runs?.moved?.(this.doc);
    this.tell();
    this.scripts.sync(true);
  }

  /** Where a script node's file is, beside this file. */
  scriptPath(uri: string): string | undefined {
    return this.path ? resolve(dirname(this.path), uri) : undefined;
  }

  // ---- The agent -----------------------------------------------------------------------------------
  /**
   * Runs one agent, or a team of them (`team.count` > 1), on this tab's document, for the chat
   * conversation `runId`: its events go to the window tagged with it, and a run of another
   * conversation goes on beside it (a new run of the same one replaces it).
   */
  async runAgent(prompt: string, model?: string, team?: Team, effort?: string, variants?: Variants, attachments?: Attachment[], runId = ""): Promise<AgentStats[]> {
    await this.ready;
    this.running.get(runId)?.abort();
    const running = new AbortController();
    this.running.set(runId, running);
    const { engine, sandbox, log } = this.shared;
    const film = process.env.LEMON_FILM;
    const onEvent = (e: TaggedEvent) => {
      if (!reachable(this.page)) return;
      if (e.type === "highlight") this.shared.reveal?.(this);
      this.page.send("agent:event", e, runId);
      const who = "agent" in e && e.agent !== undefined ? ` [${AGENTS[e.agent]?.name}]` : "";
      if (e.type !== "step-target" && e.type !== "step-progress") log(`agent${who} ${e.type}${"step" in e ? ` ${e.step.index} ${e.step.title}` : "title" in e ? ` ${e.index} ${e.title}` : ""}`);
      if (film && e.type === "step-end") {
        const n = String(e.step.index).padStart(2, "0");
        setTimeout(() => this.page.capturePage().then((img) => writeFileSync(join(film, `step-${n}${who ? `-${e.agent}` : ""}.png`), img.toPNG())), 600);
      }
    };
    const provider = model?.startsWith("prov:") ? resolveProviderModel(model) : undefined;
    const base = { doc: this.doc, engine, sandbox, ...(this.shared.runs ? { runs: this.shared.runs } : {}), prompt, ...(attachments?.length ? { attachments } : {}), browser: this.pages, ...(this.shared.signIns ? { signIns: this.shared.signIns } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(provider ? { provider } : {}), signal: running.signal };
    const stats =
      team && team.count > 1 ? await runTeam({ ...base, team, onEvent }) : [await runAgent({ ...base, name: AGENTS[0].name, ...(variants ? { variants } : {}), onEvent })];
    if (this.running.get(runId) === running) this.running.delete(runId);
    return stats;
  }

  /** Stops the run of conversation `runId`, or every run. */
  stopAgent(runId?: string): void {
    if (runId === undefined) for (const run of this.running.values()) run.abort();
    else this.running.get(runId)?.abort();
  }
}

export const logTo = (file: string | undefined) => (msg: string) => file && appendFileSync(file, `${new Date().toISOString().slice(11, 23)} ${msg}\n`);
