// Present and prototypes in the real window: the editor (src/renderer) served by Vite and driven in
// headless Chromium with Playwright. Skipped where Playwright and its browser aren't installed.
//
// One document holds a small app: a splash that moves on by itself, screens linked by clicks with
// transitions, a menu, a bottom sheet, a modal and a tooltip as overlays, hover and click swaps, and a
// feed that scrolls under a fixed header and tab bar.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ROOT_ID } from "../src/doc/schema.js";
import { insert, setVariables, update } from "../src/doc/store.js";
import { pdfText } from "./pdf-text.js";

// Playwright isn't a dependency (CI has no browser): the little of its API used here.
type Box = { x: number; y: number; width: number; height: number };
interface Locator {
  click(options?: { position?: { x: number; y: number } }): Promise<void>;
  hover(): Promise<void>;
  count(): Promise<number>;
  boundingBox(): Promise<Box | null>;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
  evaluate<R, E extends Element = Element>(fn: (e: E) => R): Promise<R>;
  locator(selector: string, options?: { hasText?: string | RegExp }): Locator;
  first(): Locator;
  last(): Locator;
  inputValue(): Promise<string>;
  selectOption(value: string): Promise<unknown>;
  evaluateAll<R>(fn: (els: Element[]) => R): Promise<R>;
  getByRole(role: string, options: { name: string; exact?: boolean }): Locator;
  getByText(text: string, options?: { exact?: boolean }): Locator;
  fill(value: string): Promise<void>;
  press(key: string): Promise<void>;
  isVisible(): Promise<boolean>;
}
interface Page {
  goto(url: string): Promise<unknown>;
  evaluate<R, A = undefined>(fn: ((arg: A) => R | Promise<R>) | string, arg?: A): Promise<R>;
  waitForFunction(fn: () => unknown): Promise<unknown>;
  screenshot(options: { clip: { x: number; y: number; width: number; height: number } }): Promise<Buffer>;
  waitForTimeout(ms: number): Promise<void>;
  on(event: "pageerror", listener: (e: Error) => void): void;
  locator(selector: string, options?: { hasText?: string | RegExp }): Locator;
  getByRole(role: string, options?: { name: string; exact?: boolean }): Locator;
  getByText(text: string, options?: { exact?: boolean }): Locator;
  keyboard: { press(key: string): Promise<void> };
  mouse: { move(x: number, y: number, options?: { steps?: number }): Promise<void>; down(): Promise<void>; up(): Promise<void>; click(x: number, y: number): Promise<void>; wheel(dx: number, dy: number): Promise<void> };
  close(): Promise<void>;
}
interface Browser {
  newPage(options: { viewport: { width: number; height: number } }): Promise<Page>;
  close(): Promise<void>;
}
type Playwright = { chromium: { launch(): Promise<Browser> } };
/** The window's own modules, put on `window.lemon` once it has loaded (types only here). */
type W = {
  lemon: {
    scene: typeof import("../src/renderer/scene.js");
    store: typeof import("../src/renderer/store.js");
    canvas: typeof import("../src/renderer/canvas/canvas.js");
    present: typeof import("../src/renderer/present.js");
  };
};

/** Playwright: the project's, the one beside Node, or npm's global one (as CI installs it). */
function findPlaywright(): Playwright | null {
  const require = createRequire(import.meta.url);
  const globalRoot = () => {
    try {
      return execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  const places = ["playwright", "/opt/node-tools/node_modules/playwright", join(dirname(process.execPath), "..", "lib", "node_modules", "playwright")];
  for (const at of [...places, () => join(globalRoot(), "playwright")]) {
    try {
      return require(typeof at === "string" ? at : at()) as Playwright;
    } catch {}
  }
  return null;
}
const playwright = findPlaywright();
// CI sets LEMON_WINDOW_TESTS: there a missing browser is a failure, not a reason to skip.
if (!playwright && process.env.LEMON_WINDOW_TESTS) throw new Error("LEMON_WINDOW_TESTS is set but Playwright isn't installed");
const here = join(import.meta.dirname, "..");
const DOC = join(here, ".cache", "prototype-window.yjs");

/** The test app (see the top of the file); returns nothing, the window finds nodes by name. */
function app(): Uint8Array {
  const doc = new Y.Doc();
  const add = (parent: string, props: object) => insert(doc, parent, props as never);
  const frame = (name: string, x: number, w: number, h: number, more: object = {}) => add(ROOT_ID, { type: "frame", name, x, y: 0, width: w, height: h, fill: "#ffffff", layout: "none", ...more });
  const button = (parent: string, name: string, x: number, y: number, interactions: object[], w = 120, h = 44) =>
    add(parent, { type: "rectangle", name, x, y, width: w, height: h, cornerRadius: 8, fill: "#444444", interactions });

  const splash = frame("Splash", 0, 390, 844);
  const home = frame("Home", 500, 390, 844, { flow: "Onboarding" });
  const detail = frame("Detail", 1000, 390, 844, { fill: "#1f6feb" });
  const feed = frame("Feed", 1500, 390, 2000, { viewportHeight: 844, flow: "Browse" });
  const menu = frame("Menu", 2000, 200, 240, { fill: "#222222" });
  const sheet = frame("Sheet", 2300, 390, 300, { fill: "#f0b429" });
  const modal = frame("Modal", 2800, 300, 200, { fill: "#eeeeee" });
  const tip = frame("Tip", 3200, 160, 60, { fill: "#111111" });
  const plain = frame("Plain", 3500, 390, 844);
  // Shaders (files beside the document): one still, one that reads the time.
  add(plain, { type: "rectangle", name: "Glow", x: 20, y: 20, width: 100, height: 100, fill: { type: "shader", url: "./still.glsl" } });
  // Variables: a heart shown while "liked", a box as opaque as "level"; buttons that set them, and one
  // that only goes on while liked.
  setVariables(doc, { liked: { type: "boolean", value: false }, level: { type: "number", value: 0.2 } });
  add(plain, { type: "rectangle", name: "Heart", x: 250, y: 20, width: 100, height: 100, fill: "#e5534b", enabled: "$liked" });
  add(plain, { type: "rectangle", name: "Dim box", x: 250, y: 260, width: 100, height: 100, fill: "#000000", opacity: "$level" });
  add(plain, { type: "text", name: "Caption", x: 20, y: 600, content: "Plain", fontSize: 16, fill: "#111111" });
  add(plain, { type: "rectangle", name: "Pulse", x: 20, y: 200, width: 200, height: 200, fill: { type: "shader", url: "./pulse.glsl" } });
  // A browser on the page (Present browser shows it), and one inside a screen (used live in Present).
  add(ROOT_ID, { type: "browser", name: "Site", x: 4200, y: 0, width: 800, height: 600, url: "https://example.com" });
  const likeOn = add(ROOT_ID, { type: "rectangle", name: "Like on", reusable: true, x: 4000, y: 0, width: 120, height: 44, fill: "#e5534b" });
  // Swaps that move: one dissolves, one smart-animates its dot from left to right as it widens.
  const fadeOn = add(ROOT_ID, { type: "rectangle", name: "Fade on", reusable: true, x: 4000, y: 100, width: 120, height: 44, fill: "#2da44e" });
  // (A group: a top-level frame would be a slide.)
  const morphOn = add(ROOT_ID, { type: "group", name: "Morph on", reusable: true, x: 4000, y: 200 });
  add(morphOn, { type: "rectangle", name: "Pill", x: 0, y: 0, width: 160, height: 44, fill: "#dddddd" });
  // The dot ends red and round: Smart animate changes its colour and corners as it moves.
  add(morphOn, { type: "rectangle", name: "Dot", x: 120, y: 4, width: 36, height: 36, fill: "#e5534b", cornerRadius: 18 });

  doc.transact(() => {
    add(detail, { type: "browser", name: "Web", x: 20, y: 300, width: 350, height: 300, url: "https://example.org" });
    add(splash, { type: "rectangle", name: "Logo", x: 145, y: 372, width: 100, height: 100, fill: "#111111" });
    button(home, "Open", 16, 700, [{ trigger: "click", action: "navigate", destination: detail, transition: "slide-left", duration: 400 }], 358);
    button(home, "Menu button", 300, 16, [{ trigger: "click", action: "overlay", destination: menu, position: "below", dim: false }], 60, 40);
    button(home, "Sheet button", 16, 600, [{ trigger: "click", action: "overlay", destination: sheet, position: "bottom", transition: "slide-up", duration: 100 }]);
    button(home, "Modal button", 150, 600, [{ trigger: "click", action: "overlay", destination: modal, closeOutside: false }]);
    button(home, "Tip button", 16, 16, [{ trigger: "hover", action: "overlay", destination: tip, position: "below" }], 40, 40);
    button(home, "Like", 16, 300, [{ trigger: "hover", action: "swap", destination: likeOn }]);
    button(home, "Toggle", 16, 400, [{ trigger: "click", action: "swap", destination: likeOn }]);
    button(home, "Fade", 200, 300, [{ trigger: "click", action: "swap", destination: fadeOn, transition: "dissolve", duration: 600 }]);
    const morph = add(home, { type: "frame", name: "Morph", x: 200, y: 400, width: 80, height: 44, fill: "#dddddd", layout: "none", interactions: [{ trigger: "click", action: "swap", destination: morphOn, transition: "smart-animate", duration: 1500 }] });
    add(morph, { type: "rectangle", name: "Pill", x: 0, y: 0, width: 80, height: 44, fill: "#dddddd" });
    add(morph, { type: "rectangle", name: "Dot", x: 4, y: 4, width: 36, height: 36, fill: "#1f6feb" });
    button(home, "Feed button", 260, 600, [{ trigger: "click", action: "navigate", destination: feed }], 114);
    // A carousel: a row of five cards and a linked one (950 wide) in a 358-wide frame that scrolls sideways.
    const carousel = add(home, { type: "frame", name: "Carousel", x: 16, y: 470, width: 358, height: 100, layout: "horizontal", gap: 10, clip: true, scroll: "horizontal" });
    for (let i = 0; i < 5; i++) add(carousel, { type: "rectangle", name: `Slide card ${i}`, width: 150, height: 100, fill: i % 2 ? "#dbe7ff" : "#e9f7ee" });
    button(carousel, "Last card link", 0, 0, [{ trigger: "click", action: "navigate", destination: detail }], 150, 100);
    // Smart animate: "Hero" is on both screens, small on Home and big on Detail.
    add(home, { type: "rectangle", name: "Hero", x: 100, y: 100, width: 100, height: 60, fill: "#e5534b" });
    add(detail, { type: "rectangle", name: "Hero", x: 20, y: 80, width: 350, height: 200, fill: "#e5534b" });
    button(home, "Smart button", 220, 100, [{ trigger: "click", action: "navigate", destination: detail, transition: "smart-animate", duration: 800 }], 120, 60);
    button(plain, "Like toggle", 250, 140, [{ trigger: "click", action: "set", variable: "liked" }], 100, 40);
    button(plain, "Brighter", 250, 200, [{ trigger: "click", action: "set", variable: "level", add: 0.4 }], 100, 40);
    button(plain, "Go if liked", 250, 380, [{ trigger: "click", action: "navigate", destination: detail, when: { variable: "liked", equals: true } }], 100, 40);
    button(detail, "Back", 16, 16, [{ trigger: "click", action: "back" }], 80, 40);
    button(menu, "Go to detail", 10, 10, [{ trigger: "click", action: "navigate", destination: detail }], 180, 40);
    button(sheet, "Close sheet", 135, 230, [{ trigger: "click", action: "close" }]);
    button(modal, "Dismiss", 90, 140, [{ trigger: "click", action: "back" }]);
    for (let i = 0; i < 9; i++) add(feed, { type: "rectangle", name: `Card ${i}`, x: 16, y: 100 + i * 200, width: 358, height: 180, fill: i % 2 ? "#dbe7ff" : "#e9f7ee" });
    const header = add(feed, { type: "frame", name: "Header", x: 0, y: 0, width: 390, height: 80, fill: "#1f6feb", layout: "none", fixed: true });
    button(header, "Feed menu", 16, 20, [{ trigger: "click", action: "overlay", destination: menu, position: "below", dim: false }], 40, 40);
    const tabs = add(feed, { type: "frame", name: "Tab bar", x: 0, y: 1920, width: 390, height: 80, fill: "#111111", layout: "none", fixed: true });
    button(tabs, "Home tab", 135, 18, [{ trigger: "click", action: "navigate", destination: home }]);
  });
  update(doc, splash, { interactions: [{ trigger: "delay", delay: 300, action: "navigate", destination: home }] });
  return Y.encodeStateAsUpdate(doc);
}

describe.skipIf(!playwright)("prototypes in the window", { timeout: 120_000 }, () => {
  let server: import("vite").ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url: string;

  beforeAll(async () => {
    mkdirSync(dirname(DOC), { recursive: true });
    writeFileSync(DOC, app());
    writeFileSync(join(dirname(DOC), "still.glsl"), "void main() {\n  gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0);\n}\n");
    writeFileSync(
      join(dirname(DOC), "pulse.glsl"),
      "/** @time */\nuniform float u_time;\n\nvoid main() {\n  gl_FragColor = vec4(0.5 + 0.5 * sin(u_time * 6.0), 0.0, 0.0, 1.0);\n}\n",
    );
    const { resolveConfig } = await import("electron-vite");
    const { createServer } = await import("vite");
    const { config } = await resolveConfig({}, "serve");
    server = await createServer({ ...config!.renderer!, configFile: false, logLevel: "error", server: { ...config!.renderer!.server, port: 0, strictPort: false } });
    await server.listen();
    // Vite serves files by absolute path under /@fs/, with forward slashes (C:/… on Windows).
    url = `${server.resolvedUrls!.local[0]}?doc=${encodeURIComponent(`/@fs/${DOC.replace(/\\/g, "/").replace(/^\//, "")}`)}`;
    browser = await playwright!.chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    // As text: the test runner would rewrite an import() written as code.
    await page.evaluate(`(async () => {
      window.lemon = { scene: await import("/scene.ts"), store: await import("/store.ts"), canvas: await import("/canvas/canvas.ts"), present: await import("/present.ts") };
    })()`);
    // The drawing engine starts after the page: wait for it, then for the document, then for the editor
    // (mounted once the document is laid out, its key shortcuts listening only after that: data-ready).
    await page.waitForFunction(() => {
      const { scene } = (window as unknown as W).lemon;
      return !!scene.engine && (scene.currentScene()?.tree.children.length ?? 0) > 0 && document.body.dataset.ready === "1";
    });
    return async () => {
      await page.close();
      expect(errors).toEqual([]);
    };
  });

  // ---- Helpers (in the page) ----
  /** A node's id by its name. */
  const id = (name: string) =>
    page.evaluate(async (name) => {
      const { currentScene } = (window as unknown as W).lemon.scene;
      type N = { id: string; props: { name?: string }; children: N[] };
      const find = (n: N): N | undefined => (n.props.name === name ? n : n.children.map(find).find(Boolean));
      const hit = find(currentScene()!.tree as N);
      if (!hit) throw new Error(`No node named ${name}`);
      return hit.id;
    }, name);
  const select = async (name: string) => {
    const node = await id(name);
    await page.evaluate(async (node) => (window as unknown as W).lemon.store.store.set({ selection: [node] }), node);
  };
  /** What Present shows, by name: the screen, the overlays, the frames before. */
  const shown = () =>
    page.evaluate(async () => {
      const { currentScene } = (window as unknown as W).lemon.scene;
      const { store } = (window as unknown as W).lemon.store;
      const p = store.get().presenting;
      const name = (id: string) => currentScene()!.tree.children.find((f) => f.id === id)?.props.name;
      return p && { slide: name(p.slide), overlays: p.overlays.map((o) => name(o.frame)), history: p.history.map(name) };
    });
  const until = async (want: Partial<NonNullable<Awaited<ReturnType<typeof shown>>>>) => expect.poll(shown, { timeout: 5000 }).toMatchObject(want);
  const present = async (from: string) => {
    await select(from);
    await page.keyboard.press("Control+Enter");
    await until({ slide: from });
  };
  const spot = async (name: string) => page.locator(`[data-hotspot="${await id(name)}"]`);
  /** The colour on screen at a point. */
  const colour = async (p: { x: number; y: number }) => {
    const shot = await page.screenshot({ clip: { x: Math.round(p.x), y: Math.round(p.y), width: 1, height: 1 } });
    return page.evaluate(async (b64: string) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(1, 1).getContext("2d")!;
      c.drawImage(img, 0, 0);
      return [...c.getImageData(0, 0, 1, 1).data];
    }, shot.toString("base64"));
  };
  /** Where the middle of a box in the screen shown (in the frame's units, `width` wide) is on screen. */
  const centre = async (width: number, r: { x: number; y: number; w: number; h: number }) => {
    const box = (await page.locator("[data-frame]").boundingBox())!;
    const k = box.width / width;
    return { x: box.x + (r.x + r.w / 2) * k, y: box.y + (r.y + r.h / 2) * k };
  };
  const overlay = async (name: string) => page.locator(`[data-overlay="${await id(name)}"]`);

  // ---- Present as slides ----
  it("presents the slides from the selected one, moves with the keys and returns to the canvas", async () => {
    await present("Detail");
    await expect.poll(() => page.locator("[data-presentation] span.tabular-nums").textContent()).toBe("3 / 5");
    await page.keyboard.press("ArrowRight");
    await until({ slide: "Feed" });
    await page.keyboard.press("Home");
    await until({ slide: "Splash" });
    await page.keyboard.press("End");
    await until({ slide: "Plain" });
    await page.keyboard.press("ArrowRight");
    await until({ slide: "Plain" });
    await page.keyboard.press("Escape");
    await expect.poll(shown).toBeNull();
    const selection = await page.evaluate(async () => (window as unknown as W).lemon.store.store.get().selection);
    expect(selection).toEqual([await id("Plain")]);
  });

  it("leaves frames only used as overlays out of the slides", async () => {
    await present("Feed");
    await page.keyboard.press("ArrowRight");
    // Menu, Sheet, Modal and Tip open over screens: the next slide after Feed is Plain.
    await until({ slide: "Plain" });
    await page.keyboard.press("Escape");
    await page.evaluate(async () => (window as unknown as W).lemon.store.store.set({ tab: "slides" }));
    await expect.poll(() => page.locator("[data-slide]").count()).toBe(5);
  });

  it("starts at the frame holding the selection", async () => {
    // Sheet is an overlay, not a slide: its frame still presents when chosen.
    await select("Close sheet");
    await page.keyboard.press("Control+Enter");
    await until({ slide: "Sheet" });
  });

  // ---- Click-through ----
  it("follows click links with their transition, keeps the way back and flashes hotspots on a miss", async () => {
    await present("Home");
    await (await spot("Open")).click();
    await until({ slide: "Detail", history: ["Home"] });
    // The 400 ms slide: the screen left stays under the new one meanwhile, then goes.
    await expect.poll(() => page.locator("[data-leaving]").count()).toBe(1);
    await expect.poll(() => page.locator("[data-leaving]").count(), { timeout: 2000 }).toBe(0);
    await (await spot("Back")).click();
    await until({ slide: "Home", history: [] });
    // A press on nothing shows what can be pressed, for a moment.
    await page.mouse.click(700, 250);
    await expect.poll(async () => (await spot("Open")).getAttribute("data-flash")).not.toBeNull();
    await expect.poll(async () => (await spot("Open")).getAttribute("data-flash"), { timeout: 2000 }).toBeNull();
    // Backspace goes back, R to the first frame shown.
    await (await spot("Feed button")).click();
    await until({ slide: "Feed" });
    await page.keyboard.press("Backspace");
    await until({ slide: "Home" });
    await (await spot("Open")).click();
    await until({ slide: "Detail" });
    await page.keyboard.press("r");
    await until({ slide: "Home", history: [] });
  });

  it("fires a frame's delay link on its own", async () => {
    // It may move on before a check could see the splash: where it went, and from where, says enough.
    await select("Splash");
    await page.keyboard.press("Control+Enter");
    await until({ slide: "Home", history: ["Splash"] });
  });

  // ---- Overlays ----
  it("opens a menu under the button that opened it and closes it on an outside click", async () => {
    await present("Home");
    const button = await spot("Menu button");
    await button.click();
    await until({ overlays: ["Menu"] });
    const b = (await button.boundingBox())!;
    const m = (await (await overlay("Menu")).boundingBox())!;
    expect(m.y).toBeCloseTo(b.y + b.height, 0);
    // Not dimmed: the backdrop is clear.
    expect(await page.locator("[data-backdrop]").getAttribute("class")).not.toMatch(/bg-black/);
    // A press on an empty part of the screen (clear of the bar at the bottom).
    const device = (await page.locator("[data-frame]").boundingBox())!;
    const k = device.height / 844;
    await page.mouse.click(device.x + 30 * k, device.y + 250 * k);
    await until({ overlays: [] });
    // A press outside the screen closes it too.
    await button.click();
    await until({ overlays: ["Menu"] });
    await page.mouse.click(40, 450);
    await until({ overlays: [] });
  });

  it("opens a sheet at the bottom, dimmed, closed by its Close action", async () => {
    await present("Home");
    await (await spot("Sheet button")).click();
    await until({ overlays: ["Sheet"] });
    const device = (await page.locator("[data-frame]").boundingBox())!;
    const sheet = (await (await overlay("Sheet")).boundingBox())!;
    await expect.poll(async () => (await (await overlay("Sheet")).boundingBox())!.y + sheet.height).toBeCloseTo(device.y + device.height, 0);
    expect(await page.locator("[data-backdrop]").getAttribute("class")).toMatch(/bg-black/);
    await (await spot("Close sheet")).click();
    await until({ overlays: [], slide: "Home" });
  });

  it("keeps a modal open on an outside click when told to; Back closes it before going back", async () => {
    await present("Home");
    await (await spot("Modal button")).click();
    await until({ overlays: ["Modal"] });
    await page.locator("[data-backdrop]").click({ position: { x: 5, y: 5 } });
    await until({ overlays: ["Modal"] });
    await (await spot("Dismiss")).click();
    await until({ overlays: [], slide: "Home" });
  });

  it("navigating from inside an overlay closes it and moves the screen", async () => {
    await present("Home");
    await (await spot("Menu button")).click();
    await until({ overlays: ["Menu"] });
    await (await spot("Go to detail")).click();
    await until({ overlays: [], slide: "Detail", history: ["Home"] });
  });

  // ---- Hover ----
  it("shows a hover overlay while the pointer is on its node", async () => {
    await present("Home");
    await (await spot("Tip button")).hover();
    await until({ overlays: ["Tip"] });
    await page.mouse.move(700, 500);
    await until({ overlays: [] });
  });

  it("swaps in another node while hovered, and toggles it on clicks", async () => {
    await present("Home");
    const like = await spot("Like");
    const screen = page.locator("[data-screen] > div > img").first();
    const plain = await screen.getAttribute("src");
    await like.hover();
    await expect.poll(() => like.locator("img").count()).toBe(1);
    // The node swapped out is gone from the screen's picture, not just covered.
    await expect.poll(() => screen.getAttribute("src")).not.toBe(plain);
    await page.mouse.move(700, 500);
    await expect.poll(() => like.locator("img").count()).toBe(0);
    const toggle = await spot("Toggle");
    await toggle.click();
    await expect.poll(() => toggle.locator("img").count()).toBe(1);
    await toggle.click();
    await expect.poll(() => toggle.locator("img").count()).toBe(0);
  });

  it("dissolves a swap in and back out with its transition", async () => {
    await present("Home");
    const fade = await spot("Fade");
    const moving = fade.locator("[data-swap-moving='dissolve']");
    const pictures = () => moving.locator("img").evaluateAll((els) => els.map((e) => [(e as HTMLElement).dataset.swapPicture, Number(getComputedStyle(e).opacity)] as const));
    await fade.click();
    // Both show while it moves: the node, and the one coming in over it, part way there.
    expect(await moving.count()).toBe(1);
    await page.waitForTimeout(150);
    const [from, to] = await pictures();
    expect(from![0]).toBe("from");
    expect(to![0]).toBe("to");
    expect(to![1]).toBeGreaterThan(0);
    expect(to![1]).toBeLessThan(1);
    // Then only the swapped-in node.
    await expect.poll(() => moving.count()).toBe(0);
    expect(await fade.locator("img").count()).toBe(1);
    // Pressed again, it dissolves back the other way.
    await fade.click();
    expect(await moving.count()).toBe(1);
    await expect.poll(() => moving.count()).toBe(0);
    expect(await fade.locator("img").count()).toBe(0);
  });

  it("smart-animates a swap: the layers both nodes share move to their new places", async () => {
    await present("Home");
    const morph = await spot("Morph");
    const [dotA, dotB] = await Promise.all([id("Dot"), page.evaluate(async () => {
      const { currentScene } = (window as unknown as W).lemon.scene;
      return currentScene()!.tree.children.find((n) => n.props.name === "Morph on")!.children[1]!.id;
    })]);
    const start = (await morph.boundingBox())!;
    await morph.click();
    const dot = morph.locator(`[data-smart-part="${dotA}>${dotB}"]`);
    expect(await dot.count()).toBe(1);
    // Part way, the dot is between where it was (4) and where it goes (120), in the screen's units.
    await page.waitForTimeout(500);
    const k = start.width / 80;
    const at = ((await dot.boundingBox())!.x - start.x) / k;
    expect(at).toBeGreaterThan(10);
    expect(at).toBeLessThan(115);
    // A plain shape: no pictures, its colour part way from blue to red, its corners part way round.
    expect(await dot.getAttribute("data-smart-look")).toBe("");
    const look = await dot.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, r: parseFloat(getComputedStyle(e).borderTopLeftRadius), imgs: e.querySelectorAll("img").length }));
    expect(look.imgs).toBe(0);
    const [r, , b] = look.bg.match(/[\d.]+/g)!.map(Number);
    expect(r).toBeGreaterThan(0x1f + 10);
    expect(r).toBeLessThan(0xe5 - 10);
    expect(b).toBeLessThan(0xeb - 10);
    expect(look.r / k).toBeGreaterThan(1);
    expect(look.r / k).toBeLessThan(17);
    // It ends as the node swapped in, and back again on a second press.
    await expect.poll(() => morph.locator("[data-smart]").count(), { timeout: 4000 }).toBe(0);
    expect(await morph.locator("img").count()).toBe(1);
    await morph.click();
    expect(await morph.locator(`[data-smart-part="${dotB}>${dotA}"]`).count()).toBe(1);
    await expect.poll(() => morph.locator("img").count(), { timeout: 4000 }).toBe(0);
  });

  // ---- Scrolling ----
  it("Escape closes the top overlay first, then leaves", async () => {
    await present("Home");
    await (await spot("Sheet button")).click();
    await until({ overlays: ["Sheet"] });
    await page.keyboard.press("Escape");
    await until({ slide: "Home", overlays: [] });
    await page.keyboard.press("Escape");
    await expect.poll(shown).toBeNull();
  });

  it("finds a scrolled screen where it was left on coming back", async () => {
    await present("Feed");
    const device = (await page.locator("[data-frame]").boundingBox())!;
    await page.mouse.move(device.x + device.width / 2, device.y + device.height / 2);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.locator("[data-scroll]").evaluate((e: Element) => e.scrollTop)).toBeGreaterThan(300);
    const left = await page.locator("[data-scroll]").evaluate((e: Element) => e.scrollTop);
    await (await spot("Home tab")).click();
    await until({ slide: "Home" });
    await page.keyboard.press("Backspace");
    await until({ slide: "Feed" });
    await expect.poll(() => page.locator("[data-scroll]").evaluate((e: Element) => e.scrollTop)).toBe(left);
  });

  it("scrolls a carousel inside a screen by dragging, and its cards stay pressable", async () => {
    await present("Home");
    const area = page.locator(`[data-scroll-area="${await id("Carousel")}"]`);
    const box = (await area.boundingBox())!;
    // Only the first cards show: the last one (the link) is past the edge.
    const link = await spot("Last card link");
    expect((await link.boundingBox())!.x).toBeGreaterThan(box.x + box.width);
    // A drag to the left scrolls it, and isn't a press.
    await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
    await page.mouse.down();
    // Past the carousel's own edge: the drag goes on wherever the pointer goes.
    await page.mouse.move(box.x - 400, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => area.evaluate((e: Element) => e.scrollLeft)).toBeGreaterThan(500);
    await until({ slide: "Home" });
    // The page itself didn't move sideways, only the carousel.
    const shown = (await link.boundingBox())!;
    expect(shown.x).toBeLessThan(box.x + box.width);
    await page.mouse.click(Math.max(shown.x, box.x) + 10, shown.y + shown.height / 2);
    await until({ slide: "Detail" });
  });

  it("scrolls a frame with a viewport under its fixed header and tab bar, which stay pressable", async () => {
    await present("Feed");
    const device = (await page.locator("[data-frame]").boundingBox())!;
    // Shown 844 tall, fitted to the 900 px window.
    expect(device.height / device.width).toBeCloseTo(844 / 390, 1);
    const header = page.locator(`[data-fixed="${await id("Header")}"]`);
    const tabs = page.locator(`[data-fixed="${await id("Tab bar")}"]`);
    const card = await spot("Feed menu");
    const before = { header: (await header.boundingBox())!, tabs: (await tabs.boundingBox())! };
    expect(before.header.y).toBeCloseTo(device.y, 0);
    expect(before.tabs.y + before.tabs.height).toBeCloseTo(device.y + device.height, 0);
    await page.mouse.move(device.x + device.width / 2, device.y + device.height / 2);
    await page.mouse.wheel(0, 700);
    await expect.poll(() => page.locator("[data-scroll]").evaluate((e: Element) => e.scrollTop)).toBeGreaterThan(300);
    expect((await header.boundingBox())!.y).toBeCloseTo(before.header.y, 0);
    expect((await tabs.boundingBox())!.y).toBeCloseTo(before.tabs.y, 0);
    await card.click();
    await until({ overlays: ["Menu"] });
    await page.mouse.click(device.x + 300, device.y + 600);
    await until({ overlays: [] });
    await (await spot("Home tab")).click();
    await until({ slide: "Home" });
  });

  // ---- Making links ----
  it("pans by every bit of fine wheel steps, fractions of a pixel included", async () => {
    // A trackpad's slow glide sends steps under a pixel. Each frame snaps the view to whole pixels:
    // the steps must add up all the same, not be rounded away (or up) one by one.
    const moved = await page.evaluate(async () => {
      const { canvas } = (window as unknown as W).lemon;
      canvas.setView(0, 0, 1);
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await frame();
      const el = document.querySelector("canvas")!;
      let sent = 0;
      for (let i = 0; i < 60; i++) {
        const deltaY = 0.3 + (i % 3) * 0.2;
        sent += deltaY;
        el.dispatchEvent(new WheelEvent("wheel", { deltaY, clientX: 700, clientY: 450, bubbles: true, cancelable: true }));
        await frame();
      }
      return { sent, moved: canvas.view.y, scale: canvas.view.zoom * devicePixelRatio };
    });
    expect(Math.abs(moved.moved - moved.sent)).toBeLessThanOrEqual(1 / moved.scale);
  });

  it("links a node to a frame by dragging the link handle onto it", async () => {
    await select("Logo");
    const handle = () =>
      page.evaluate(() => {
        const { scene, store, canvas } = (window as unknown as W).lemon;
        return canvas.linkHandle(scene.currentScene()!, store.store.get().selection);
      });
    // The handle is only there in Prototype mode.
    expect(await handle()).toBeNull();
    await page.getByRole("radio", { name: "Prototype" }).click();
    await expect.poll(handle).not.toBeNull();
    const [hx, hy, tx, ty] = await page.evaluate(
      async ([target]: [string]) => {
        const { currentScene } = (window as unknown as W).lemon.scene;
        const { store } = (window as unknown as W).lemon.store;
        const { linkHandle, toScreen, zoomToFit } = (window as unknown as W).lemon.canvas;
        const s = currentScene()!;
        zoomToFit(false, { x: 0, y: 0, w: 900, h: 844 });
        const r = document.querySelector("canvas")!.getBoundingClientRect();
        const h = linkHandle(s, store.get().selection)!;
        const b = s.boxes.get(target)!;
        const [x, y] = toScreen(b.x + 100, b.y + 100);
        return [r.left + h[0], r.top + h[1], r.left + x, r.top + y];
      },
      [await id("Home")] as [string],
    );
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(tx, ty, { steps: 8 });
    await page.mouse.up();
    const links = await page.evaluate(async (logo: string) => {
      const { currentScene } = (window as unknown as W).lemon.scene;
      type N = { id: string; props: { interactions?: unknown }; children: N[] };
      const find = (n: N): N | undefined => (n.id === logo ? n : n.children.map(find).find(Boolean));
      return find(currentScene()!.tree as N)?.props.interactions;
    }, await id("Logo"));
    expect(links).toEqual([{ trigger: "click", action: "navigate", destination: await id("Home"), transition: "instant" }]);
  });

  // ---- Live pages ----
  type Traffic = { input: { id: string; type: string; x?: number; y?: number; keyCode?: string }[]; commands: { id: string; what: string }[] };
  /** What was sent to the pages (the stand-in keeps it). */
  const traffic = () =>
    page.evaluate(() => {
      const p = (window as unknown as { standInPages: Traffic }).standInPages;
      return { input: p.input, commands: p.commands };
    });
  /** Sends browser node `name` a whole picture of `width` × `height` in one colour, as the host does. */
  const paint = async (name: string, width: number, height: number) => {
    const node = await id(name);
    await page.evaluate(
      ({ node, width, height }) => {
        const pixels = new Uint8Array(width * height * 4);
        // BGRA: red.
        for (let i = 0; i < pixels.length; i += 4) (pixels[i] = 0), (pixels[i + 1] = 0), (pixels[i + 2] = 255), (pixels[i + 3] = 255);
        const p = (window as unknown as { standInPages: { frames: ((id: string, f: unknown) => void)[] } }).standInPages;
        for (const fn of p.frames) fn(node, { width, height, x: 0, y: 0, w: width, h: height, pixels });
      },
      { node, width, height },
    );
  };
  /** The colour at the middle of a live page's picture. */
  const middle = (node: string) =>
    page.locator(`[data-live-page="${node}"]`).evaluate((c: HTMLCanvasElement) => [...c.getContext("2d")!.getImageData(c.width / 2, c.height / 2, 1, 1).data]);

  it("presents a browser over the whole screen, used as a browser, and returns to it with Escape", async () => {
    const site = await id("Site");
    // From the bar over a page in use, as in Pen.
    await page.evaluate((site) => (window as unknown as W).lemon.store.store.set({ browserLive: site, selection: [site] }), site);
    await page.getByRole("button", { name: "Present browser" }).click();
    const live = page.locator(`[data-present-browser] [data-live-page="${site}"]`);
    await expect.poll(() => live.count()).toBe(1);
    await paint("Site", 800, 600);
    await expect.poll(() => middle(site)).toEqual([255, 0, 0, 255]);
    // Fitted under the bar: a press goes to the page in the node's own units.
    const box = (await live.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(800 / 600, 2);
    await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
    await expect.poll(async () => (await traffic()).input.filter((i) => i.type === "mouseDown").length).toBe(1);
    const pressed = (await traffic()).input.find((i) => i.type === "mouseDown")!;
    expect(pressed.id).toBe(site);
    expect(Math.abs(pressed.x! - 200)).toBeLessThanOrEqual(1);
    expect(Math.abs(pressed.y! - 300)).toBeLessThanOrEqual(1);
    // Keys go to the page, not the editor (Delete would delete the selected browser).
    await page.keyboard.press("a");
    await page.keyboard.press("Delete");
    await expect.poll(async () => (await traffic()).input.filter((i) => i.type === "keyDown").map((i) => i.keyCode)).toEqual(["a", "Delete"]);
    // Back, forward and reload; a new address.
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Reload" }).click();
    expect((await traffic()).commands).toEqual([
      { id: site, what: "back" },
      { id: site, what: "reload" },
    ]);
    const address = page.getByRole("textbox", { name: "Address" });
    expect(await address.inputValue()).toBe("https://example.com");
    await address.fill("example.net");
    await address.press("Enter");
    await expect.poll(() => page.evaluate((site) => (window as unknown as W).lemon.scene.currentScene()!.tree.children.find((n) => n.id === site)?.props.url, site)).toBe("example.net");
    // 100%: the page at its own size.
    await page.getByRole("button", { name: "Show at 100%" }).click();
    await expect.poll(async () => (await live.boundingBox())!.width).toBe(800);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator("[data-present-browser]").count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as W).lemon.store.store.get().selection)).toEqual([site]);
  });

  it("uses a browser inside a screen live, its keys going to the page until Escape", async () => {
    await present("Detail");
    const web = await id("Web");
    const live = page.locator(`[data-presentation] [data-live-page="${web}"]`);
    await expect.poll(() => live.count()).toBe(1);
    await paint("Web", 350, 300);
    await expect.poll(() => middle(web)).toEqual([255, 0, 0, 255]);
    const box = (await live.boundingBox())!;
    // Pressing the page uses it: no flash of hotspots, the screen stays.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(async () => (await traffic()).input.filter((i) => i.type === "mouseDown").length).toBe(1);
    const pressed = (await traffic()).input.find((i) => i.type === "mouseDown")!;
    expect(pressed.id).toBe(web);
    expect(Math.abs(pressed.x! - 175)).toBeLessThanOrEqual(1);
    expect(Math.abs(pressed.y! - 150)).toBeLessThanOrEqual(1);
    expect(await page.locator("[data-flash]").count()).toBe(0);
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await traffic()).input.filter((i) => i.type === "keyDown").map((i) => i.keyCode)).toEqual(["Right"]);
    await until({ slide: "Detail" });
    // Escape gives the keys back to the presentation; the next Escape leaves it.
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowRight");
    await until({ slide: "Feed" });
    await page.keyboard.press("Escape");
    await expect.poll(shown).toBeNull();
  });

  // ---- Smart animate ----
  it("smart-animates the layers two screens share from one to the other", async () => {
    await present("Home");
    const heroes = await page.evaluate(() => {
      const s = (window as unknown as W).lemon.scene.currentScene()!;
      type N = { id: string; props: { name?: string }; children: N[] };
      const all: N[] = [];
      const walk = (n: N) => (all.push(n), n.children.forEach(walk));
      walk(s.tree as unknown as N);
      return all.filter((n) => n.props.name === "Hero").map((n) => n.id);
    });
    await (await spot("Smart button")).click();
    const hero = `[data-smart-part="${heroes[0]}>${heroes[1]}"]`;
    // Mid-way, the hero is between its two sizes (100 → 350 wide, at the screen's scale).
    const k = await page.locator("[data-frame]").evaluate((d) => d.getBoundingClientRect().width / 390);
    const widths: number[] = [];
    for (let i = 0; i < 20; i++) {
      // Read at once with whether the animation is still on: a locator would wait for a part that
      // went when the animation ended between the two (a slow machine), until the test timed out.
      const w = await page.evaluate((part) => {
        if (!document.querySelector("[data-smart]")) return undefined;
        return document.querySelector(part)?.getBoundingClientRect().width ?? null;
      }, hero);
      if (w === undefined) break;
      if (w !== null) widths.push(w / k);
      await page.waitForTimeout(40);
    }
    expect(widths.some((w) => w > 110 && w < 340)).toBe(true);
    expect(widths.every((w, i) => i === 0 || w >= widths[i - 1]! - 0.5)).toBe(true);
    // Then the screen itself, and nothing over it.
    await until({ slide: "Detail", history: ["Home"] });
    await expect.poll(() => page.locator("[data-smart]").count()).toBe(0);
    expect(await page.locator("[data-screen]").evaluate((d) => getComputedStyle(d).visibility)).toBe("visible");
  });

  // ---- Variables ----
  it("sets variables while presenting, shows what they change and runs links only when they hold", async () => {
    await present("Plain");
    const vars = () => page.evaluate(() => (window as unknown as W).lemon.store.store.get().presenting?.vars ?? {});
    const heart = await centre(390, { x: 250, y: 20, w: 100, h: 100 });
    const dim = await centre(390, { x: 250, y: 260, w: 100, h: 100 });
    // Not liked: no heart; the conditional link does nothing.
    await expect.poll(async () => (await colour(heart))[1]).toBeGreaterThan(200);
    await (await spot("Go if liked")).click();
    await page.waitForTimeout(200);
    await until({ slide: "Plain" });
    await (await spot("Like toggle")).click();
    await expect.poll(vars).toEqual({ liked: true });
    await expect.poll(async () => (await colour(heart))[1]).toBeLessThan(120);
    // Opacity from a number variable: 0.2, then 0.6.
    const light = (await colour(dim))[0]!;
    expect(Math.abs(light - 204)).toBeLessThan(12);
    await (await spot("Brighter")).click();
    await expect.poll(async () => Math.abs((await colour(dim))[0]! - 102)).toBeLessThan(12);
    // Liked: the conditional link goes on. The file's own values never changed.
    await (await spot("Go if liked")).click();
    await until({ slide: "Detail" });
    const file = await page.evaluate(() => {
      const s = (window as unknown as W).lemon.scene.currentScene()!;
      return { liked: s.vars.liked, level: s.vars.level };
    });
    expect(file).toEqual({ liked: false, level: 0.2 });
    // R starts again, as the file has it.
    await page.keyboard.press("r");
    await expect.poll(vars).toEqual({});
  });

  // ---- Shaders ----
  it("draws shaders in Present, and a shader that reads the time moves", async () => {
    await present("Plain");
    // The moving one makes the screen draw every frame.
    const moving = page.locator("[data-presentation] canvas[data-moving]");
    await expect.poll(() => moving.count(), { timeout: 10000 }).toBe(1);
    const frames = () => moving.evaluate((c) => Number((c as HTMLElement).dataset.frames));
    const before = await frames();
    await expect.poll(frames).toBeGreaterThan(before + 5);
    // What shows: the still shader green, the moving one red, changing.
    const at = async (name: string) => {
      const node = await page.evaluate((id) => (window as unknown as W).lemon.scene.currentScene()!.boxes.get(id)!, await id(name));
      const plain = await page.evaluate((id) => (window as unknown as W).lemon.scene.currentScene()!.boxes.get(id)!, await id("Plain"));
      const box = (await moving.boundingBox())!;
      const k = box.width / plain.w;
      return { x: box.x + (node.x - plain.x + node.w / 2) * k, y: box.y + (node.y - plain.y + node.h / 2) * k };
    };
    const glow = await colour(await at("Glow"));
    expect(glow[1]).toBeGreaterThan(200);
    expect(glow[0]).toBeLessThan(50);
    const pulse = await at("Pulse");
    const reds = new Set<number>();
    for (let i = 0; i < 8 && reds.size < 3; i++) {
      const c = await colour(pulse);
      expect(c[1]).toBeLessThan(50);
      reds.add(c[0]!);
      await page.waitForTimeout(90);
    }
    expect(reds.size).toBeGreaterThanOrEqual(3);
  });

  it("shares the prototype as one HTML file that plays on its own", async () => {
    await page.evaluate(() => {
      const w = window as unknown as W & { saved?: { ext: string; text: string } };
      w.lemon.scene.bridge.saveExport = async (bytes, _name, ext) => ((w.saved = { ext, text: new TextDecoder().decode(bytes) }), true);
    });
    await select("Open");
    await page.getByRole("tab", { name: "Slides" }).click();
    await page.locator("[data-export-pdf]").click();
    await page.getByRole("menuitem", { name: "Clickable prototype (HTML)" }).click();
    const read = () => page.evaluate(() => (window as unknown as { saved?: { ext: string; text: string } }).saved);
    await expect.poll(read, { timeout: 30000 }).toBeTruthy();
    const saved = (await read())!;
    expect(saved.ext).toBe("html");
    const file = join(dirname(DOC), "prototype-window.html");
    writeFileSync(file, saved.text);
    const ids = Object.fromEntries(await Promise.all(["Home", "Detail", "Feed", "Sheet", "Like", "Like on", "Fade", "Fade on", "Morph", "Morph on", "Smart button", "Open", "Sheet button", "Feed button", "Carousel", "Plain", "Go if liked", "Heart", "Dim box", "Pulse", "Web", "Like toggle", "Brighter"].map(async (n) => [n, await id(n)] as const)));

    // A page of its own: no Lemon, no server.
    const shared = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors: string[] = [];
    shared.on("pageerror", (e) => errors.push(String(e)));
    await shared.goto(`file://${file.replace(/\\/g, "/").replace(/^\/?/, "/")}`);
    const frame = () => shared.locator("[data-frame]").last().getAttribute("data-frame");
    const hot = (name: string) => shared.locator(`[data-frame="${ids.Home}"] [data-hotspot="${ids[name]}"]`);
    // It starts where the selection is, fitted to the window.
    await expect.poll(frame).toBe(ids.Home);
    // The flows, in a menu: one starts there.
    expect(await shared.locator("[data-flows] option").evaluateAll((els) => els.map((e) => e.textContent))).toEqual(["Onboarding", "Browse"]);
    // Smart animate between screens: the hero (a plain shape) changes its size and look on the way.
    await hot("Smart button").click();
    await expect.poll(() => shared.locator("[data-smart] [data-smart-look]").count()).toBeGreaterThan(0);
    await expect.poll(() => shared.locator("[data-smart]").count(), { timeout: 4000 }).toBe(0);
    expect(await frame()).toBe(ids.Detail);
    await shared.keyboard.press("Backspace");
    await expect.poll(frame).toBe(ids.Home);
    await expect.poll(() => shared.locator("[data-smart]").count(), { timeout: 4000 }).toBe(0);
    const box = (await shared.locator("[data-frame]").boundingBox())!;
    expect(Math.round(box.height)).toBe(800);
    // A press on nothing flashes what can be pressed.
    await shared.mouse.click(5, 5);
    await expect.poll(() => shared.locator("#app.flash").count()).toBe(1);
    // An overlay, closed by a press outside it.
    await hot("Sheet button").click();
    await expect.poll(() => shared.locator(`[data-overlay="${ids.Sheet}"]`).count()).toBe(1);
    await shared.locator("[data-backdrop]").click({ position: { x: 10, y: 10 } });
    await expect.poll(() => shared.locator("[data-overlay]").count()).toBe(0);
    // A hover swap: the node, drawn on its own, gives way to what it swaps with (not drawn over it).
    const swapShown = () => hot("Like").locator("img").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.swapPicture));
    expect(await swapShown()).toEqual([ids.Like]);
    await hot("Like").hover();
    await expect.poll(swapShown).toEqual([ids["Like on"]]);
    await shared.mouse.move(2, 2);
    await expect.poll(swapShown).toEqual([ids.Like]);
    // Swaps that move: a dissolve, and a smart animate whose dot moves on its own.
    await hot("Fade").click();
    expect(await hot("Fade").locator("[data-swap-moving='dissolve'] img").count()).toBe(2);
    await expect.poll(() => hot("Fade").locator("[data-swap-moving]").count()).toBe(0);
    expect(await hot("Fade").locator("img").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.swapPicture))).toEqual([ids["Fade on"]]);
    await hot("Morph").click();
    // The node, its pill and its dot: matched, they move as parts.
    expect(await hot("Morph").locator("[data-swap-moving='smart-animate'] > div").count()).toBe(3);
    // The pill and the dot are plain shapes: they change their look instead of fading pictures.
    expect(await hot("Morph").locator("[data-swap-moving='smart-animate'] > [data-smart-look]").count()).toBe(2);
    await expect.poll(() => hot("Morph").locator("[data-swap-moving]").count(), { timeout: 4000 }).toBe(0);
    expect(await hot("Morph").locator("img").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.swapPicture))).toEqual([ids["Morph on"]]);
    // A carousel that scrolls sideways.
    const carousel = shared.locator(`[data-scroll-area="${ids.Carousel}"]`);
    expect(await carousel.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
    // Navigate with its transition, then back.
    await hot("Open").click();
    await expect.poll(() => shared.locator("[data-frame]").count()).toBe(1);
    await expect.poll(frame).toBe(ids.Detail);
    // A browser loads its page, at its own size.
    const web = shared.locator(`[data-frame="${ids.Detail}"] [data-page="${ids.Web}"] iframe`);
    expect(await web.getAttribute("src")).toBe("https://example.org");
    const webBox = (await shared.locator(`[data-page="${ids.Web}"]`).boundingBox())!;
    expect(Math.round(webBox.width / webBox.height * 100)).toBe(Math.round(350 / 300 * 100));
    await shared.keyboard.press("Backspace");
    await expect.poll(frame).toBe(ids.Home);
    // Another flow; R goes back to where it starts.
    await shared.locator("[data-flows]").selectOption(ids.Feed!);
    await expect.poll(frame).toBe(ids.Feed);
    await shared.locator("[data-flows]").selectOption(ids.Home!);
    await expect.poll(frame).toBe(ids.Home);
    // A frame that scrolls under its fixed header.
    await shared.locator(`[data-frame="${ids.Home}"] [data-hotspot="${ids["Feed button"]}"]`).click();
    await expect.poll(frame).toBe(ids.Feed);
    const scroller = shared.locator(`[data-frame="${ids.Feed}"] [data-scroll]`);
    await scroller.evaluate((e) => (e.scrollTop = 600));
    expect(await shared.locator(`[data-frame="${ids.Feed}"] [data-fixed]`).count()).toBe(2);
    // A link that only runs while a variable has a value: "liked" is false in the file.
    await shared.keyboard.press("End");
    await expect.poll(frame).toBe(ids.Plain);
    await shared.locator(`[data-hotspot="${ids["Go if liked"]}"]`).click();
    await shared.waitForTimeout(200);
    expect(await frame()).toBe(ids.Plain);
    // A shader that moves with time runs.
    const frames = () => shared.locator(`[data-shader="${ids.Pulse}"]`).evaluate((e) => Number((e as HTMLElement).dataset.frames ?? 0));
    const first = await frames();
    await expect.poll(frames).toBeGreaterThan(first + 2);
    expect(await shared.locator(`[data-shader="${ids.Pulse}"]`).isVisible()).toBe(true);
    // Links that set variables: the heart shows once liked, the box gets darker, and the link waiting
    // on "liked" now goes.
    const heart = shared.locator(`[data-follows="${ids.Heart}"]`);
    const dim = shared.locator(`[data-follows="${ids["Dim box"]}"]`);
    expect(await heart.isVisible()).toBe(false);
    expect(Number(await dim.evaluate((e) => getComputedStyle(e).opacity))).toBeCloseTo(0.2);
    await shared.locator(`[data-hotspot="${ids["Like toggle"]}"]`).click();
    await expect.poll(() => heart.isVisible()).toBe(true);
    await shared.locator(`[data-hotspot="${ids.Brighter}"]`).click();
    await expect.poll(() => dim.evaluate((e) => Number(getComputedStyle(e).opacity))).toBeCloseTo(0.6);
    // R starts again, variables and all.
    await shared.keyboard.press("r");
    await expect.poll(frame).toBe(ids.Home);
    await shared.keyboard.press("End");
    await expect.poll(frame).toBe(ids.Plain);
    expect(await shared.locator(`[data-follows="${ids.Heart}"]`).isVisible()).toBe(false);
    await shared.locator(`[data-hotspot="${ids["Like toggle"]}"]`).click();
    await shared.locator(`[data-hotspot="${ids["Go if liked"]}"]`).click();
    await expect.poll(frame).toBe(ids.Detail);
    expect(errors).toEqual([]);
    await shared.close();
  });

  it("exports every slide as a page of a PDF from the Slides panel", async () => {
    // The browser's bridge saves nothing: keep what it is asked to save.
    await page.evaluate(() => {
      const w = window as unknown as W & { saved?: { name: string; ext: string; data: string } };
      w.lemon.scene.bridge.saveExport = async (bytes, name, ext) => {
        let data = "";
        for (let i = 0; i < bytes.length; i += 0x8000) data += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        w.saved = { name, ext, data: btoa(data) };
        return true;
      };
    });
    const expected = await page.evaluate(() => {
      const { scene, present } = (window as unknown as W).lemon;
      const s = scene.currentScene()!;
      return present.slides(s.tree).map((f) => s.boxes.get(f.id)!).map((b) => `/MediaBox [0 0 ${b.w} ${b.h}]`);
    });
    await page.getByRole("tab", { name: "Slides" }).click();
    await page.locator("[data-export-pdf]").click();
    await page.getByRole("menuitem", { name: "All slides" }).click();
    const read = () => page.evaluate(() => (window as unknown as { saved?: { name: string; ext: string; data: string } }).saved);
    await expect.poll(read, { timeout: 15000 }).toBeTruthy();
    const saved = (await read())!;
    expect(saved.ext).toBe("pdf");
    const pdf = Buffer.from(saved.data, "base64");
    writeFileSync(join(dirname(DOC), "prototype-window.pdf"), pdf);
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    // One page per slide, in order, each the slide's size, each a JPEG twice as sharp.
    expect([...text.matchAll(/\/MediaBox \[[^\]]*\]/g)].map((m) => m[0])).toEqual(expected);
    expect(text.match(/\/Filter \/DCTDecode/g)).toHaveLength(expected.length);
    expect(text.split("stream\n\xff\xd8").length - 1).toBe(expected.length);
    // Its text lies unseen over the pictures, so it can be selected and searched: the browser's address
    // (wrapped as drawn) and a caption.
    expect(pdfText(pdf).flat()).toEqual(expect.arrayContaining(["examp", "le.org", "Plain"]));
  });

  it("edits links and scrolling in the Properties panel", async () => {
    const props = async (name: string) => {
      const node = await id(name);
      return page.evaluate(async (node: string) => {
        const { currentScene } = (window as unknown as W).lemon.scene;
        type N = { id: string; props: Record<string, unknown>; children: N[] };
        const find = (n: N): N | undefined => (n.id === node ? n : n.children.map(find).find(Boolean));
        return find(currentScene()!.tree as unknown as N)!.props;
      }, node);
    };
    await select("Logo");
    // Interactions are edited in Prototype mode.
    await page.getByRole("radio", { name: "Prototype" }).click();
    await page.getByRole("button", { name: "Add interaction" }).click();
    await expect.poll(async () => (await props("Logo")).interactions).toMatchObject([{ trigger: "click", action: "navigate" }]);
    // Navigate to → Open overlay.
    await page.locator("[data-interaction='0'] button", { hasText: "Navigate to" }).click();
    await page.getByRole("menuitem", { name: "Open overlay" }).click();
    await expect.poll(async () => (await props("Logo")).interactions).toMatchObject([{ action: "overlay", position: "center" }]);
    // Open overlay → Set variable: a number adds or takes a value; a condition on top.
    await page.locator("[data-interaction='0'] button", { hasText: "Open overlay" }).click();
    await page.getByRole("menuitem", { name: "Set variable" }).click();
    await expect.poll(async () => (await props("Logo")).interactions).toEqual([{ trigger: "click", action: "set", variable: "liked" }]);
    await page.locator("[data-interaction='0'] button", { hasText: "liked" }).first().click();
    await page.getByRole("menuitem", { name: "level" }).click();
    await page.locator("[data-interaction='0'] button", { hasText: /^To$/ }).click();
    await page.getByRole("menuitem", { name: "Add" }).click();
    await expect.poll(async () => (await props("Logo")).interactions).toEqual([{ trigger: "click", action: "set", variable: "level", add: 1 }]);
    await page.getByText("Only if a variable is…").click();
    await expect.poll(async () => (await props("Logo")).interactions).toEqual([{ trigger: "click", action: "set", variable: "level", add: 1, when: { variable: "liked", equals: false } }]);
    await page.getByRole("button", { name: "Remove interaction" }).click();
    await expect.poll(async () => (await props("Logo")).interactions).toBeUndefined();
    // A swap moves in place: it dissolves or smart-animates, nothing slides.
    await select("Fade");
    await page.locator("[data-interaction='0'] button", { hasText: "Dissolve" }).click();
    expect(await page.getByRole("menuitem").evaluateAll((els) => els.map((e) => e.textContent))).toEqual(["Instant", "Dissolve", "Smart animate"]);
    await page.getByRole("menuitem", { name: "Smart animate" }).click();
    await expect.poll(async () => (await props("Fade")).interactions).toMatchObject([{ action: "swap", transition: "smart-animate", duration: 600 }]);
    // A top-level frame scrolls; its children can be fixed.
    await select("Plain");
    await page.getByText("Scroll", { exact: true }).click();
    await expect.poll(async () => (await props("Plain")).viewportHeight).toBe(422);
    await select("Header");
    await page.getByText("Fixed while scrolling").click();
    await expect.poll(async () => (await props("Header")).fixed).toBeUndefined();
  });

  it("edits variables and their theme columns in the Variables panel", async () => {
    const read = () =>
      page.evaluate(async () => {
        const { doc } = (window as unknown as W).lemon.scene;
        return { variables: (doc.getMap("variables").toJSON() as Record<string, unknown>), themes: doc.getMap("meta").get("themes") };
      });
    await page.getByRole("button", { name: "Variables" }).click();
    const panel = page.locator("[data-variables-panel]");
    expect(await panel.count()).toBe(1);
    // The document's two variables are rows.
    expect(await panel.locator("[data-variable]").count()).toBe(2);
    // Add a colour: it's named "color" and its name is ready to type over.
    await panel.getByText("Add variable").click();
    await page.getByRole("menuitem", { name: "Color" }).click();
    await expect.poll(async () => (await read()).variables).toMatchObject({ color: { type: "color", value: "#000000" } });
    await page.getByRole("textbox", { name: "Variable name" }).fill("brand");
    await page.keyboard.press("Enter");
    await expect.poll(async () => Object.keys((await read()).variables)).toEqual(["liked", "level", "brand"]);
    // Its value, typed.
    const value = panel.getByRole("textbox", { name: "brand", exact: true });
    await value.fill("3366ff");
    await value.press("Enter");
    await expect.poll(async () => (await read()).variables.brand).toEqual({ type: "color", value: "#3366ff" });
    // "+" beside the columns: Light and Dark, the old value in both; then Dark on its own.
    await panel.getByRole("button", { name: "Add theme value" }).click();
    await expect.poll(async () => (await read()).themes).toEqual({ Theme: ["Light", "Dark"] });
    expect(await panel.locator("[data-column]").evaluateAll((els) => els.map((e) => e.getAttribute("data-column")))).toEqual(["Light", "Dark"]);
    const dark = panel.getByRole("textbox", { name: "brand (Dark)" });
    expect(await dark.inputValue()).toBe("#3366ff");
    await dark.fill("#ffffff");
    await dark.press("Enter");
    await expect.poll(async () => (await read()).variables.brand).toEqual({
      type: "color",
      value: [
        { value: "#3366ff", theme: { Theme: "Light" } },
        { value: "#ffffff", theme: { Theme: "Dark" } },
      ],
    });
    // A reference to a variable of another type is refused; a boolean is a checkbox.
    const lightLevel = panel.getByRole("textbox", { name: "level (Light)" });
    await lightLevel.fill("$brand");
    await lightLevel.press("Enter");
    await expect.poll(() => page.getByText('"brand" is a color, not a number.').count()).toBe(1);
    expect(await lightLevel.inputValue()).toBe("0.2");
    await panel.getByRole("checkbox", { name: "liked (Dark)" }).click();
    await expect.poll(async () => (await read()).variables.liked).toMatchObject({ value: [{ value: false }, { value: true, theme: { Theme: "Dark" } }] });
    // The layout: names and values on one line each, the panel inside the window.
    const box = (await panel.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(1400);
    for (const cell of ["brand", "liked", "level"]) expect((await panel.locator(`[data-variable="${cell}"]`).boundingBox())!.height).toBe(36);
    mkdirSync(join(here, ".cache"), { recursive: true });
    writeFileSync(join(here, ".cache", "variables-panel.png"), await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: box.height } }));
    // Rename the Dark column; remove it: the values agree again and become one.
    await panel.getByRole("button", { name: "Dark options" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await expect.poll(async () => (await read()).variables.brand).toEqual({ type: "color", value: "#3366ff" });
    // Row menu: duplicate, then delete.
    await panel.locator('[data-variable="brand"]').hover();
    await panel.getByRole("button", { name: "brand options" }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(async () => Object.keys((await read()).variables)).toContain("brand-copy");
    await panel.locator('[data-variable="brand-copy"]').hover();
    await panel.getByRole("button", { name: "brand-copy options" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect.poll(async () => Object.keys((await read()).variables)).toEqual(["liked", "level", "brand"]);
    // Escape closes it; so does the rail button.
    await page.mouse.click(1000, 800);
    await page.keyboard.press("Escape");
    await expect.poll(() => panel.count()).toBe(0);
  });

  it("applies variables to properties and sets a frame's theme in the Properties panel", async () => {
    const props = async (name: string) => {
      const node = await id(name);
      return page.evaluate(async (node: string) => {
        const { currentScene } = (window as unknown as W).lemon.scene;
        type N = { id: string; props: Record<string, unknown>; children: N[] };
        const find = (n: N): N | undefined => (n.id === node ? n : n.children.map(find).find(Boolean));
        return find(currentScene()!.tree as unknown as N)!.props;
      }, node);
    };
    // A colour that is blue in Light and white in Dark.
    await page.evaluate(() => {
      const { doc } = (window as unknown as W).lemon.scene;
      doc.transact(() => {
        doc.getMap("variables").set("brand", { type: "color", value: [{ value: "#3366ff", theme: { Theme: "Light" } }, { value: "#ffffff", theme: { Theme: "Dark" } }] });
        doc.getMap("meta").set("themes", { Theme: ["Light", "Dark"] });
      });
    });
    const section = (title: string) => page.locator(`[data-props] [data-section="${title}"]`);
    const apply = async (field: Locator, variable: string) => {
      await field.hover();
      await field.locator('button[aria-label="Apply variable"]').click();
      await page.getByRole("menuitem", { name: variable }).click();
    };
    await select("Hero");
    // The fill follows "brand": the row shows its name and its colour.
    await apply(section("Fill").locator(".group").first(), "brand");
    await expect.poll(async () => (await props("Hero")).fill).toBe("$brand");
    expect(await section("Fill").locator('[data-variable-chip="brand"]').count()).toBe(1);
    const swatch = () => section("Fill").getByRole("button", { name: "Edit colour" }).evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(await swatch()).toBe("rgb(51, 102, 255)");
    // Opacity follows "level"; detached, it keeps the value it had.
    const opacity = page.locator('[data-props] label[title="Opacity"]');
    await apply(opacity, "level");
    await expect.poll(async () => (await props("Hero")).opacity).toBe("$level");
    const chip = page.locator('[data-props] [data-variable-chip="level"]');
    await chip.hover();
    await chip.locator('button[aria-label="Detach variable"]').click();
    await expect.poll(async () => (await props("Hero")).opacity).toBe(0.2);
    // Visible while "liked" (false: hidden), from beside the eye.
    await apply(section("Appearance").locator(".group\\/vis"), "liked");
    await expect.poll(async () => (await props("Hero")).enabled).toBe("$liked");
    // Only variables of the field's type are offered.
    await opacity.hover();
    await opacity.locator('button[aria-label="Apply variable"]').click();
    expect(await page.getByRole("menuitem", { name: "brand" }).count()).toBe(0);
    await page.keyboard.press("Escape");
    // Home in Dark: the fill inside it is white.
    await select("Home");
    await section("Theme").getByRole("button", { name: "Add theme" }).click();
    await page.getByRole("menuitem", { name: "Theme" }).click();
    await expect.poll(async () => (await props("Home")).theme).toEqual({ Theme: "Dark" });
    await select("Hero");
    await expect.poll(swatch).toBe("rgb(255, 255, 255)");
    // Back to Light, then no theme of its own.
    await select("Home");
    await section("Theme").locator("[data-theme-axis='Theme'] button", { hasText: "Dark" }).click();
    await page.getByRole("menuitem", { name: "Light" }).click();
    await expect.poll(async () => (await props("Home")).theme).toEqual({ Theme: "Light" });
    await section("Theme").getByRole("button", { name: "Remove Theme theme" }).click();
    await expect.poll(async () => (await props("Home")).theme).toBeUndefined();
    const box = (await page.locator("[data-props]").boundingBox())!;
    await select("Hero");
    await page.waitForTimeout(100);
    writeFileSync(join(here, ".cache", "apply-variable.png"), await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 760) } }));
  });

  it("applies variables to a node's size, a text's font and the text itself", async () => {
    const props = async (name: string) => {
      const node = await id(name);
      return page.evaluate(async (node: string) => {
        const { currentScene } = (window as unknown as W).lemon.scene;
        type N = { id: string; props: Record<string, unknown>; children: N[] };
        const find = (n: N): N | undefined => (n.id === node ? n : n.children.map(find).find(Boolean));
        return find(currentScene()!.tree as unknown as N)!.props;
      }, node);
    };
    const width = async (name: string) => {
      const node = await id(name);
      return page.evaluate(async (node: string) => (window as unknown as W).lemon.scene.currentScene()!.boxes.get(node)!.w, node);
    };
    await page.evaluate(() => {
      const { doc } = (window as unknown as W).lemon.scene;
      doc.transact(() => {
        const vars = doc.getMap("variables");
        vars.set("size", { type: "number", value: 200 });
        vars.set("label", { type: "string", value: "Hello there" });
        vars.set("serif", { type: "string", value: "Georgia" });
        vars.set("heavy", { type: "number", value: 700 });
        // Reads as text in a text's content ("$4u"), so it isn't offered for it.
        vars.set("4u", { type: "string", value: "four" });
      });
    });
    const section = (title: string) => page.locator(`[data-props] [data-section="${title}"]`);
    const pick = (name: string) => page.getByRole("menuitem", { name }).click();
    // Width follows "size": the box is 200 wide.
    await select("Hero");
    const w = section("Layout").locator("label").first();
    await w.hover();
    await w.locator('button[aria-label="Apply variable"]').click();
    await pick("size");
    await expect.poll(async () => (await props("Hero")).width).toBe("$size");
    await expect.poll(() => width("Hero")).toBe(200);
    expect(await section("Layout").locator('[data-variable-chip="size"]').count()).toBe(1);
    // With a node that doesn't follow it also selected, the field doesn't claim it does.
    const [hero, smart] = [await id("Hero"), await id("Smart button")];
    await page.evaluate(async (sel: string[]) => (window as unknown as W).lemon.store.store.set({ selection: sel }), [smart, hero]);
    await expect.poll(() => section("Layout").locator('[data-variable-chip="size"]').count()).toBe(0);
    // The text follows "label", and is as wide as "Hello there" (wider than "Plain").
    await select("Caption");
    const before = await width("Caption");
    await section("Typography").getByRole("button", { name: "Apply variable to the text" }).click();
    expect(await page.getByRole("menuitem", { name: "4u" }).count()).toBe(0);
    await pick("label");
    await expect.poll(async () => (await props("Caption")).content).toBe("$label");
    await expect.poll(() => width("Caption")).toBeGreaterThan(before * 1.5);
    expect(await section("Typography").locator('[data-variable-chip="label"]').count()).toBe(1);
    // The font follows "serif".
    await section("Typography").locator("[data-font-row]").hover();
    await section("Typography").getByRole("button", { name: "Apply variable to the font" }).click();
    await pick("serif");
    await expect.poll(async () => (await props("Caption")).fontFamily).toBe("$serif");
    // The weight follows "heavy".
    await section("Typography").locator("[data-weight-row]").hover();
    await section("Typography").getByRole("button", { name: "Apply variable to the weight" }).click();
    await pick("heavy");
    await expect.poll(async () => (await props("Caption")).fontWeight).toBe("$heavy");
    await expect.poll(() => section("Typography").locator('[data-variable-chip="heavy"]').count()).toBe(1);
    // Detached, the text keeps what it said.
    const chip = section("Typography").locator('[data-variable-chip="label"]');
    await chip.hover();
    await chip.locator('button[aria-label="Detach variable"]').click();
    await expect.poll(async () => (await props("Caption")).content).toBe("Hello there");
    const box = (await page.locator("[data-props]").boundingBox())!;
    writeFileSync(join(here, ".cache", "text-variables.png"), await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 760) } }));
  });

  it("presents a flow from the top bar or the bar in Present, and R goes back to where it starts", async () => {
    // The top bar's menu beside Present lists the flows.
    await page.getByRole("button", { name: "Present a flow" }).click();
    expect(await page.getByRole("menuitem").evaluateAll((els) => els.map((e) => e.textContent))).toEqual(["From the selectionCtrl↵", "Onboarding", "Browse"]);
    await page.getByRole("menuitem", { name: "Browse" }).click();
    await until({ slide: "Feed" });
    // The bar in Present switches flows.
    await page.mouse.move(700, 450);
    await page.getByRole("button", { name: "Flow", exact: true }).click();
    await page.getByRole("menuitem", { name: "Onboarding" }).click();
    await until({ slide: "Home", history: [] });
    await (await spot("Open")).click();
    await until({ slide: "Detail" });
    await page.keyboard.press("r");
    await until({ slide: "Home", history: [] });
    await page.keyboard.press("Escape");
    // A frame starts a flow from the Prototype section, by a name.
    await expect.poll(() => shown()).toBeNull();
    await select("Detail");
    // Flows are edited in Prototype mode.
    await page.getByRole("radio", { name: "Prototype" }).click();
    await page.locator("[data-flow]").getByText("Starts a flow").click();
    const flow = async () => {
      const node = await id("Detail");
      return page.evaluate(async (node: string) => (window as unknown as W).lemon.scene.currentScene()!.tree.children.find((f) => f.id === node)!.props.flow, node);
    };
    await expect.poll(flow).toBe("Flow 3");
    const name = page.getByRole("textbox", { name: "Flow name" });
    await name.fill("Checkout");
    await name.press("Enter");
    await expect.poll(flow).toBe("Checkout");
    await page.locator("[data-flow]").getByText("Starts a flow").click();
    await expect.poll(flow).toBeUndefined();
  });

  it("shows the prototype in a device, screens moving inside it, in Present and in a shared file", async () => {
    await present("Home");
    const frameWidth = async () => (await page.locator("[data-frame]").last().boundingBox())!.width;
    const plain = await frameWidth();
    await page.mouse.move(700, 450);
    await page.getByRole("button", { name: "Device", exact: true }).click();
    await page.getByRole("menuitem", { name: "Phone" }).click();
    await expect.poll(() => page.locator("[data-device='phone'] [data-glass] [data-frame]").count()).toBe(1);
    expect(await page.evaluate(() => (window as unknown as W).lemon.scene.doc.getMap("meta").get("device"))).toBe("phone");
    // The phone takes room: the screen is smaller, and its glass is rounded.
    expect(await frameWidth()).toBeLessThan(plain);
    expect(await page.locator("[data-glass]").evaluate((e) => getComputedStyle(e).borderRadius)).toBe("42px");
    // A slide moves the screen across the glass (its own width), not across the window.
    await (await spot("Open")).click();
    await page.waitForTimeout(120);
    const moving = await page.locator("[data-glass] [data-frame]").last().evaluate((e) => {
      const m = new DOMMatrix(getComputedStyle(e).transform);
      return { x: m.m41, w: e.getBoundingClientRect().width };
    });
    expect(moving.x).toBeGreaterThan(0);
    expect(moving.x).toBeLessThan(moving.w);
    await until({ slide: "Detail" });
    await page.keyboard.press("Escape");
    await expect.poll(() => shown()).toBeNull();
    // A shared file shows it in the phone too.
    await page.evaluate(() => {
      const w = window as unknown as W & { saved?: { ext: string; text: string } };
      w.lemon.scene.bridge.saveExport = async (bytes, _name, ext) => ((w.saved = { ext, text: new TextDecoder().decode(bytes) }), true);
    });
    await select("Open");
    await page.getByRole("tab", { name: "Slides" }).click();
    await page.locator("[data-export-pdf]").click();
    await page.getByRole("menuitem", { name: "Clickable prototype (HTML)" }).click();
    const read = () => page.evaluate(() => (window as unknown as { saved?: { ext: string; text: string } }).saved);
    await expect.poll(read, { timeout: 30000 }).toBeTruthy();
    const file = join(dirname(DOC), "prototype-device.html");
    writeFileSync(file, (await read())!.text);
    const shared = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors: string[] = [];
    shared.on("pageerror", (e) => errors.push(String(e)));
    await shared.goto(`file://${file.replace(/\\/g, "/").replace(/^\/?/, "/")}`);
    await expect.poll(() => shared.locator("[data-glass] [data-frame]").count()).toBe(1);
    expect(await shared.locator("[data-device='phone']").count()).toBe(1);
    const glass = (await shared.locator("[data-glass]").boundingBox())!;
    // Room for the phone around it: 12px of body and a margin, within the window.
    expect(glass.y).toBeGreaterThanOrEqual(12);
    expect(glass.y + glass.height).toBeLessThanOrEqual(800 - 12);
    writeFileSync(join(here, ".cache", "device-shared.png"), await shared.screenshot({ clip: { x: 0, y: 0, width: 1000, height: 800 } }));
    await shared.close();
    expect(errors).toEqual([]);
  });
});
