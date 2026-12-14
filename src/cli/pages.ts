// The browser pages of a file opened headless: what main/browser-pages.ts does with Electron's off-screen
// windows, done with a headless Chromium (Playwright). Each browser node with an address gets a page at
// the node's size, opened when the agent (or a preview) first needs it; the integrated browser is one more
// page, under SIDEBAR. Chromium is found by Playwright, or at $LEMON_CHROMIUM.
import type { Browser, BrowserContext, CDPSession, Page } from "playwright-core";
import * as Y from "yjs";
import * as docStore from "../doc/store.js";
import { SIDEBAR, type Importable, type PageDriver, type PageShot } from "../agent/browser-tool.js";
import { imageUrls, relinkImages, snapshotInPage, toPen, type Snap } from "../agent/import-page.js";
import { describeElement } from "../agent/describe-element.js";
import { pictureUrl } from "../doc/assets.js";

/** The origin of address changes the pages make in the document. */
export const FROM_PAGE = Symbol("browser page");

const loadable = (url: string) => (/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
/** The integrated browser's page size headless: a laptop's. */
const SIDEBAR_SIZE = { width: 1280, height: 800 };
const LOAD_TIMEOUT_MS = 30_000;

interface Live {
  context: BrowserContext;
  page: Page;
  cdp?: CDPSession;
  url: string;
  width: number;
  height: number;
  zoom: number;
}

let browser: Promise<Browser> | undefined;

/** One headless Chromium for the whole process, started the first time a page is needed. */
export function chromium(): Promise<Browser> {
  browser ??= (async () => {
    const { chromium } = await import("playwright-core");
    const executablePath = process.env.LEMON_CHROMIUM || undefined;
    try {
      return await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    } catch (e) {
      browser = undefined;
      throw new Error(
        `No browser could be started for the browser tool (${(e as Error).message.split("\n")[0]}). Install one with \`npx playwright install chromium\`, or set LEMON_CHROMIUM to a Chrome or Chromium.`,
      );
    }
  })();
  return browser;
}

/** Closes the shared Chromium, if it was started. */
export async function closeBrowser(): Promise<void> {
  const b = browser;
  browser = undefined;
  if (b) await (await b).close().catch(() => {});
}

export class HeadlessPages implements PageDriver {
  private readonly pages = new Map<string, Live>();
  private opening = new Map<string, Promise<Live>>();

  constructor(private readonly doc: Y.Doc) {}

  /** What the node asks for: its address, size and zoom; undefined when it shows no page. */
  private wanted(id: string): { url: string; width: number; height: number; zoom: number } | undefined {
    const rec = docStore.exists(this.doc, id) ? docStore.nodesOf(this.doc).get(id) : undefined;
    if (rec?.get("type") !== "browser" || rec.get("enabled") === false) return undefined;
    const url = rec.get("url");
    if (typeof url !== "string" || !url.trim()) return undefined;
    const size = (v: unknown, d: number) => (typeof v === "number" && v > 0 ? Math.round(v) : d);
    const zoom = rec.get("zoom");
    return { url: url.trim(), width: size(rec.get("width"), 1200), height: size(rec.get("height"), 1200), zoom: typeof zoom === "number" && zoom > 0 ? zoom : 1 };
  }

  /** Pages follow the document: closed when their node goes, resized, or sent to a new address. */
  async sync(): Promise<void> {
    for (const [id, live] of this.pages) {
      if (id === SIDEBAR) continue;
      const want = this.wanted(id);
      if (!want) {
        this.close(id);
        continue;
      }
      if (want.width !== live.width || want.height !== live.height || want.zoom !== live.zoom) {
        // A zoom is the page laid out smaller and drawn larger.
        if (want.zoom !== live.zoom) {
          this.close(id);
          continue;
        }
        await live.page.setViewportSize({ width: Math.round(want.width / want.zoom), height: Math.round(want.height / want.zoom) });
        Object.assign(live, { width: want.width, height: want.height });
      }
      if (want.url !== live.url) {
        live.url = want.url;
        await live.page.goto(loadable(want.url), { timeout: LOAD_TIMEOUT_MS }).catch(() => {});
      }
    }
  }

  private async open(id: string, want: { url: string; width: number; height: number; zoom: number }): Promise<Live> {
    const b = await chromium();
    const context = await b.newContext({ viewport: { width: Math.round(want.width / want.zoom), height: Math.round(want.height / want.zoom) }, deviceScaleFactor: want.zoom });
    const page = await context.newPage();
    const live: Live = { context, page, ...want };
    // Following a link changes the node's address, as in the app.
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = frame.url();
      if (url === "about:blank") return;
      live.url = url;
      if (id !== SIDEBAR && docStore.exists(this.doc, id) && docStore.propsOf(this.doc, id).url !== url) {
        this.doc.transact(() => docStore.update(this.doc, id, { url }), FROM_PAGE);
      }
    });
    // Links that open a new window open in this page instead.
    context.on("page", (p) => {
      const url = p.url();
      void p.close();
      if (url && url !== "about:blank") void page.goto(url).catch(() => {});
    });
    this.pages.set(id, live);
    await page.goto(loadable(want.url), { timeout: LOAD_TIMEOUT_MS }).catch(() => {});
    return live;
  }

  private close(id: string): void {
    const live = this.pages.get(id);
    this.pages.delete(id);
    if (live) void live.context.close().catch(() => {});
  }

  /** A page that is open, or opened now for its node. */
  private async live(id: string): Promise<Live> {
    const open = this.pages.get(id);
    if (open) return open;
    if (id === SIDEBAR) throw new Error("The integrated browser has no page open: open one with load-page.");
    const rec = docStore.exists(this.doc, id) ? docStore.nodesOf(this.doc).get(id) : undefined;
    if (rec?.get("type") !== "browser") throw new Error(`No browser node with id "${id}" in this document.`);
    const want = this.wanted(id);
    if (!want) throw new Error(`Browser node "${id}" has no page yet: open one with load-page.`);
    let p = this.opening.get(id);
    if (!p) this.opening.set(id, (p = this.open(id, want).finally(() => this.opening.delete(id))));
    return p;
  }

  isNode(id: string): boolean {
    return docStore.exists(this.doc, id) && docStore.nodesOf(this.doc).get(id)?.get("type") === "browser";
  }

  /** There is no picker headless. */
  picked(): boolean {
    return false;
  }

  state(): { url: string | null; pick: null } {
    return { url: this.pages.get(SIDEBAR)?.url ?? null, pick: null };
  }

  summary(): string {
    const side = this.pages.get(SIDEBAR);
    const nodes = [...docStore.nodesOf(this.doc)].filter(([, r]) => r.get("type") === "browser");
    return [
      side
        ? `The integrated browser (a headless page) shows ${side.page.url()}. Use the browser tool without a nodeId to work with it.`
        : `The integrated browser (a headless page; nobody sees it) has no page open. To look at a live website, open it with the browser tool (load-page, no nodeId).`,
      nodes.length
        ? `Browser nodes on the canvas (drive one by passing its id as nodeId): ${nodes.map(([id, r]) => `"${r.get("name") ?? "Browser"}" (${id}) at ${r.get("url") || "no address"}`).join(", ")}.`
        : 'Browser nodes on the canvas (type "browser") are driven by passing their id as nodeId.',
    ].join("\n");
  }

  async load(id: string, url: string): Promise<{ url: string; title: string }> {
    const target = new URL(loadable(url.trim())).href;
    let live = this.pages.get(id);
    if (id !== SIDEBAR) {
      if (!this.isNode(id)) throw new Error(`No browser node with id "${id}" in this document.`);
      if (docStore.propsOf(this.doc, id).url !== url) this.doc.transact(() => docStore.update(this.doc, id, { url }), FROM_PAGE);
      live ??= await this.live(id);
    } else live ??= await this.open(SIDEBAR, { url: target, zoom: 1, ...SIDEBAR_SIZE });
    live.url = url.trim();
    try {
      await live.page.goto(target, { timeout: LOAD_TIMEOUT_MS, waitUntil: "load" });
    } catch (e) {
      throw new Error(`Could not load ${target} (${(e as Error).message.split("\n")[0]}).`);
    }
    return { url: live.page.url(), title: await live.page.title() };
  }

  async cdp(id: string, method: string, params?: Record<string, unknown>): Promise<{ result: unknown; page: string }> {
    const live = await this.live(id);
    live.cdp ??= await live.context.newCDPSession(live.page);
    let navigated = false;
    const went = (f: { parentFrame(): unknown }) => {
      if (!f.parentFrame()) navigated = true;
    };
    live.page.on("framenavigated", went);
    try {
      const result: unknown = await live.cdp.send(method as "Runtime.evaluate", (params ?? {}) as never);
      // A click on a link starts its navigation a moment after the click itself.
      await new Promise((r) => setTimeout(r, 100));
      if (navigated) await live.page.waitForLoadState("load", { timeout: LOAD_TIMEOUT_MS }).catch(() => {});
      return { result, page: `${live.page.url()} ("${await live.page.title()}")` };
    } finally {
      live.page.off("framenavigated", went);
    }
  }

  async capture(id: string, selector?: string, full = false): Promise<PageShot> {
    const live = await this.live(id);
    const { page } = live;
    let clip: { x: number; y: number; width: number; height: number } | undefined;
    if (selector !== undefined) {
      const box = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }, selector);
      if (!box) throw new Error(`No element matched the CSS selector "${selector}".`);
      const vp = page.viewportSize() ?? { width: live.width, height: live.height };
      const x0 = Math.max(0, box.x), y0 = Math.max(0, box.y);
      const x1 = Math.min(vp.width, box.x + box.width), y1 = Math.min(vp.height, box.y + box.height);
      if (x1 <= x0 || y1 <= y0) throw new Error(`The element matching "${selector}" has no visible area.`);
      clip = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    }
    const fullPage = full && selector === undefined;
    const shoot = (type: "png" | "jpeg") => page.screenshot({ type, ...(type === "jpeg" ? { quality: 85 } : {}), ...(clip ? { clip } : {}), fullPage });
    const png = new Uint8Array(await shoot("png"));
    const jpeg = new Uint8Array(await shoot("jpeg"));
    let size = clip ? { width: clip.width * live.zoom, height: clip.height * live.zoom } : { width: live.width, height: live.height };
    if (fullPage) {
      const m = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
      size = { width: m.width, height: Math.min(m.height, 16384) };
    }
    return { png, jpeg, width: Math.round(size.width), height: Math.round(size.height), title: await page.title(), url: page.url() };
  }

  async importable(id: string, selector?: string): Promise<Importable> {
    const live = await this.live(id);
    const { page } = live;
    const snap = (await page.evaluate(`(${snapshotInPage.toString()})(${JSON.stringify(selector ?? null)})`)) as Snap | null;
    if (!snap) throw new Error(`No element matched the CSS selector "${selector}".`);
    const node = toPen(snap, selector === undefined ? (await page.title()) || snap.tag : undefined);
    const pictures: Importable["pictures"] = [];
    const moved = new Map<string, string>();
    for (const url of imageUrls(node)) {
      try {
        let bytes: Uint8Array;
        if (url.startsWith("capture:")) {
          const [x, y, w, h] = url.slice(8).split(",").map(Number) as [number, number, number, number];
          if (!(w > 0 && h > 0)) continue;
          bytes = new Uint8Array(await page.screenshot({ type: "png", clip: { x: Math.max(0, x), y: Math.max(0, y), width: w, height: h } }));
        } else if (url.startsWith("data:")) bytes = new Uint8Array(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
        else {
          const res = await live.context.request.get(url);
          if (!res.ok()) continue;
          bytes = new Uint8Array(await res.body());
        }
        const local = await pictureUrl(bytes);
        moved.set(url, local);
        pictures.push({ url: local, bytes });
      } catch {}
    }
    relinkImages(node, moved);
    return { node, pictures };
  }

  async element(id: string, selector?: string): Promise<string> {
    const live = await this.live(id);
    const text = (await live.page.evaluate(`(${describeElement.toString()})(${JSON.stringify(selector ?? null)})`)) as string | null;
    if (text === null) throw new Error(`No element matched the CSS selector "${selector}".`);
    return text;
  }

  /** Pictures of the browser nodes' pages that are open, for drawing them (PNG, by node id). */
  async pictures(): Promise<Map<string, Uint8Array>> {
    const out = new Map<string, Uint8Array>();
    await this.sync();
    for (const [id, live] of this.pages) {
      if (id === SIDEBAR) continue;
      try {
        out.set(id, new Uint8Array(await live.page.screenshot({ type: "png" })));
      } catch {}
    }
    return out;
  }

  dispose(): void {
    for (const id of [...this.pages.keys()]) this.close(id);
  }
}
