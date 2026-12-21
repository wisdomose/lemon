// Present browser in the real app (Electron, built with `pnpm build`), on a real site served here: the
// page loads and draws, links and Back work, a form takes typing and Enter sends it, and an address
// typed in the bar loads (this computer over http, as a browser's address bar does). The window tests
// use a stand-in for the pages; this is the host's own. Runs with LEMON_ELECTRON_TESTS=1 (on Linux under
// xvfb-run).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const RUN = process.env.LEMON_ELECTRON_TESTS === "1";
const require = createRequire(import.meta.url);
const ROOT = join(import.meta.dirname, "..");

interface Locator {
  click(): Promise<void>;
  waitFor(): Promise<void>;
  count(): Promise<number>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  inputValue(): Promise<string>;
  fill(value: string): Promise<void>;
  press(key: string): Promise<void>;
  evaluate<R, A>(fn: (e: HTMLCanvasElement, arg: A) => R, arg: A): Promise<R>;
}
interface Page {
  url(): string;
  waitForFunction(fn: () => unknown, arg: null, options: { timeout: number }): Promise<unknown>;
  getByRole(role: string, options: { name: string }): Locator;
  locator(selector: string): Locator;
  mouse: { click(x: number, y: number): Promise<void>; dblclick(x: number, y: number): Promise<void> };
  keyboard: { type(text: string): Promise<void>; press(key: string): Promise<void> };
}
interface App {
  firstWindow(): Promise<Page>;
  windows(): Page[];
  close(): Promise<void>;
}

// The site: a link, a form, and pages of their own colours (the test reads the page's picture).
const TEAL = [42, 157, 143];
const NAVY = [38, 70, 83];
const SAND = [233, 196, 106];
const css = (rgb: number[]) => `margin:0;background:rgb(${rgb.join(",")});font:24px sans-serif`;
const PAGES: Record<string, string> = {
  "/": `<body style="${css(TEAL)}"><a href="/two" style="display:block;width:300px;height:120px;background:#e76f51">Next page</a><form action="/found"><input name=q style="font-size:24px"></form></body>`,
  "/two": `<body style="${css(NAVY)}">Second page</body>`,
};

describe.skipIf(!RUN)("Present browser in the app", () => {
  let server: Server;
  let origin = "";
  let dir = "";
  let app: App;
  let editor: Page;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://here");
      res.setHeader("content-type", "text/html");
      res.end(u.pathname === "/found" ? `<body style="${css(SAND)}">Found ${u.searchParams.get("q")}</body>` : (PAGES[u.pathname] ?? ""));
    }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const address = server.address();
    origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    dir = mkdtempSync(join(tmpdir(), "lemon-electron-"));
    const file = join(dir, "site.pen");
    writeFileSync(file, JSON.stringify({ version: "2.28", children: [{ type: "browser", id: "web", name: "Web", x: 0, y: 0, width: 800, height: 600, url: `${origin}/` }] }));
    const { _electron } = require("playwright-core") as { _electron: { launch(o: object): Promise<App> } };
    app = await _electron.launch({
      executablePath: require("electron") as string,
      args: [ROOT, `--user-data-dir=${join(dir, "user")}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
      env: { ...process.env, LEMON_OPEN: file },
      cwd: ROOT,
    });
    await app.firstWindow();
    for (let i = 0; i < 300 && !editor; i++) {
      editor = app.windows().find((w) => w.url().endsWith("/index.html"))!;
      if (!editor) await new Promise((r) => setTimeout(r, 100));
    }
    await editor.waitForFunction(() => document.body.dataset.ready, null, { timeout: 60000 });
  }, 90000);

  afterAll(async () => {
    await app?.close();
    server?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("loads a real page, follows links, goes back, sends a form and takes an address", async () => {
    // The node is the only thing in the file: the middle of the canvas is on it. In use, then presented.
    const canvas = (await editor.locator("canvas").boundingBox())!;
    await editor.mouse.dblclick(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await editor.getByRole("button", { name: "Present browser" }).click();
    const live = editor.locator("[data-present-browser] [data-live-page]");
    await live.waitFor();
    const address = editor.getByRole("textbox", { name: "Address" });
    /** The page's colour, low on the right (away from the link and the form). */
    const colour = () => live.evaluate((c, at) => [...c.getContext("2d")!.getImageData(Math.floor(c.width * at), Math.floor(c.height * at), 1, 1).data].slice(0, 3), 0.75);
    const poll = { timeout: 15000 };
    await expect.poll(colour, poll).toEqual(TEAL);
    expect(await address.inputValue()).toBe(`${origin}/`);
    // A press on the link, in the page's own units (the page is fitted to the screen).
    const box = (await live.boundingBox())!;
    const k = box.width / 800;
    await editor.mouse.click(box.x + 150 * k, box.y + 60 * k);
    await expect.poll(() => address.inputValue(), poll).toBe(`${origin}/two`);
    await expect.poll(colour, poll).toEqual(NAVY);
    await editor.getByRole("button", { name: "Back" }).click();
    await expect.poll(() => address.inputValue(), poll).toBe(`${origin}/`);
    await expect.poll(colour, poll).toEqual(TEAL);
    // Typing into the page's form; Enter sends it.
    await editor.mouse.click(box.x + 100 * k, box.y + 135 * k);
    await editor.keyboard.type("lemons");
    await editor.keyboard.press("Enter");
    await expect.poll(() => address.inputValue(), poll).toBe(`${origin}/found?q=lemons`);
    await expect.poll(colour, poll).toEqual(SAND);
    // An address typed with no scheme: this computer, so http.
    await address.fill(`${origin.replace("http://", "")}/two`);
    await address.press("Enter");
    await expect.poll(colour, poll).toEqual(NAVY);
    // Escape leaves.
    await editor.keyboard.press("Escape");
    await expect.poll(() => editor.locator("[data-present-browser]").count()).toBe(0);
  }, 90000);
});
