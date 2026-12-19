// Electron's main process: owns the window (shell.ts: Home and a tab per open file), the documents (one
// per file tab, editor.ts), the fonts and the agents. Tabs show their document and receive every change
// as a Yjs update.
import type { Rect } from "../doc/on-demand.js";
import { app, BrowserWindow, clipboard, dialog, ipcMain, net, protocol, safeStorage, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import * as Y from "yjs";
import { nodesOf } from "../doc/store.js";
import { PRODUCT } from "../product.js";
import { pdfPagesHtml } from "../render/vector.js";
import { createEngine } from "../engine.js";
import { GoogleFonts } from "../text/google-fonts.js";
import { Sandbox } from "../sandbox/sandbox.js";
import type { FontFace } from "../text/fonts.js";
import { Editor, logTo, pendingSaves, type Shared, type StartPrompt } from "./editor.js";
import { EXT, clearRecents, dashboardFiles, deleteDraft, forgetRecent, recents, renameDesign } from "./files.js";
import { reachable, Shell } from "./shell.js";
import { PICKED, SIDEBAR, type PageInput, type SidebarAction } from "./browser-pages.js";
import { buildMenu, type AppCommand, type MenuState } from "./menu.js";
import { codexModels, codexSignIn, codexStatus } from "../agent/codex.js";
import { claudeModels } from "../agent/claude-models.js";
import { startMcpServer } from "./mcp.js";
import { WorkerScripts } from "./script-runs.js";
import { McpSettingsStore, copyableConfig, type Launch } from "./mcp-settings.js";
import { McpAuth } from "./mcp-auth.js";
import { clearProviderKey, imageModel, imageSettings, listProviders, removeProvider, saveProvider, setImageSettings, setProviderKey } from "./provider-store.js";
import { makePictures } from "../agent/image-gen.js";
import { setImagesReady } from "../agent/script-api.js";
import { builtInProvider } from "../agent/providers.js";
import type { Team } from "../agent/models.js";
import type { Variants } from "../agent/agent.js";
import type { Attachment } from "../agent/attachments.js";
import { listWorkspace, readWorkspace, workspaceFolder } from "./workspace.js";
import { Skills } from "./skills.js";
import { copyDesignSystem } from "./design-systems.js";
import { placeLibraryScript } from "./script-library.js";
import { placeLibraryShader, shaderSource } from "./shader-library.js";

// Developer switches are environment variables, all off in normal use; .env.example lists them.
// While developing (not in the installed app), a .env file in the project folder is read first; values
// already set in the real environment win.
if (!app.isPackaged) {
  try {
    process.loadEnvFile(join(app.getAppPath(), ".env"));
  } catch {
    // No .env file: nothing to load.
  }
}
const env = process.env;

app.setName(PRODUCT.name);

// The window is served from app://ui/… rather than file://, so it can fetch its own WebAssembly files.
const UI_SCHEME = "app";
protocol.registerSchemesAsPrivileged([
  { scheme: UI_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
const UI_ROOT = join(import.meta.dirname, "..", "renderer");
if (process.platform === "win32") app.setAppUserModelId(PRODUCT.appId);

const log = logTo(env.LEMON_LOG);

/** File tabs, by the id of their page (each page's messages are routed to its editor). */
const editors = new Map<number, Editor>();
let shared: Shared | undefined;
/** Settings → MCP (set up once the app is ready; developer runs have none). */
let mcpSettings: McpSettingsStore | undefined;
/** Sign-ins to the MCP servers added there that want one. */
let mcpAuth: McpAuth | undefined;
/** The window; it opens with the first file or with Home, and the app quits when it closes. */
let window: Shell | undefined;

function theWindow(): Shell {
  window ??= new Shell({ homeUrl: shared!.pageUrl("dashboard"), preload: shared!.preload, onClosed: () => app.quit() });
  return window;
}
/** Files asked for before the app was ready (double-clicked, or passed on the command line). */
const pending: string[] = [];

const designFiles = (args: string[]) => args.filter((a) => a.toLowerCase().endsWith(EXT) && existsSync(a));

/** Opens a tab on `path` (or a new file); an already open file's tab is shown. */
function openEditor(path?: string, start?: StartPrompt): Editor | undefined {
  if (!shared) {
    if (path) pending.push(path);
    return undefined;
  }
  const open = path && [...editors.values()].find((e) => e.path === path);
  if (open) {
    theWindow().show(open);
    return open;
  }
  const editor = new Editor(shared, path, start);
  const id = editor.page.id;
  editors.set(id, editor);
  editor.page.once("destroyed", () => editors.delete(id));
  theWindow().add(editor);
  refreshMenu();
  editor.ready.catch((e) => {
    if (editors.get(id) === editor) closeTab(editor);
    dialog.showErrorBox(`Couldn't open ${path ? basename(path) : "the file"}`, e instanceof Error ? e.message : String(e));
    if (path) forgetRecent(path);
    refreshMenu();
  });
  return editor;
}

/** The file tab shown. */
const focused = () => {
  const tab = window?.shown();
  return tab ? editors.get(tab.view.webContents.id) : undefined;
};

/** Closes a file tab. */
function closeTab(editor: Editor) {
  window?.close(editor);
  editors.delete(editor.page.id);
  refreshMenu();
}

/** Open…: files chosen open in their own tabs; a new file nobody has touched gives way to them. */
async function openDialog(): Promise<number> {
  const before = focused();
  const options: Electron.OpenDialogOptions = {
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Pen design", extensions: [PRODUCT.fileExtension] }],
  };
  const r = await (window ? dialog.showOpenDialog(window.win, options) : dialog.showOpenDialog(options));
  if (r.canceled) return 0;
  return openPaths(r.filePaths, before);
}

async function openPaths(paths: string[], replacing?: Editor): Promise<number> {
  const opened: Editor[] = [];
  for (const p of paths) {
    const e = openEditor(p);
    if (e) opened.push(e);
  }
  if (opened.length && replacing?.pristine && !opened.includes(replacing)) closeTab(replacing);
  return opened.length;
}

/** Shows the Home tab (the Dashboard). */
function showDashboard() {
  if (shared) theWindow().show(null);
}

/** What the menu shows checked; the window tells it when its settings change. */
let menuState: MenuState = { chatTextSize: "small" };

function refreshMenu() {
  buildMenu(
    {
      newFile: () => openEditor(),
      home: showDashboard,
      open: () => void openDialog(),
      openPath: (path) => void openPaths([path], focused()),
      clearRecents: () => (clearRecents(), refreshMenu()),
      save: () => void focused()?.save(),
      saveAs: () => void focused()?.saveAs(),
      closeTab: () => {
        const editor = focused();
        if (editor) closeTab(editor);
      },
      stepTab: (by) => window?.step(by),
      moveTab: (by) => window?.shift(by),
      // The tab shown: editors take every command, Home takes Settings and the theme.
      toWindow: (command) => {
        const page = window?.shown()?.view.webContents ?? window?.pages()[0];
        if (page && reachable(page)) page.send("menu:command", command);
      },
    },
    menuState,
  );
}

// One app, one window: opening a file while the app runs (a double-click in Explorer, say) reaches
// the running app and opens a tab instead of starting another.
// Developer runs (captures, scripted prompts) stand alone, so they can run beside the app.
const developer = !!(env.LEMON_CAPTURE || env.LEMON_PROMPT);
const alone = developer || app.requestSingleInstanceLock();
if (!alone) app.quit();
app.on("second-instance", (_e, argv) => {
  const files = designFiles(argv);
  if (files.length) files.forEach((f) => openEditor(f));
  else showDashboard();
});
app.on("open-file", (e, path) => {
  e.preventDefault();
  openEditor(path);
});

async function main() {
  if (!alone) return;
  await app.whenReady();
  // macOS uses its Dock icon instead of the native window icon.
  app.dock?.setIcon(join(app.getAppPath(), "assets", "icon.png"));
  log("ready");
  protocol.handle(UI_SCHEME, (req) => {
    const path = join(UI_ROOT, decodeURIComponent(new URL(req.url).pathname));
    if (!path.startsWith(UI_ROOT)) return new Response("not found", { status: 404 });
    return net.fetch(pathToFileURL(path).toString());
  });
  const fonts = await GoogleFonts.open(join(app.getPath("userData"), "fonts"));
  const [engine, sandbox] = await Promise.all([createEngine(fonts), Sandbox.create()]);
  log("engine and sandbox ready");
  // Agents' scripts run in a utility process of their own, so the main process keeps answering.
  const scripts = new WorkerScripts(join(import.meta.dirname, "script-worker.js"), join(app.getPath("userData"), "fonts"), log);
  // A closed tab whose last edits wait for a save under way: quitting waits until they are written.
  // The handlers after this one skip a quit that was put off; they run when it is asked for again.
  app.on("will-quit", (e) => {
    const saves = pendingSaves();
    if (!saves) return;
    e.preventDefault();
    void saves.then(() => app.quit());
  });
  app.on("will-quit", (e) => e.defaultPrevented || scripts.dispose());
  // Generate("ai", …) in a script: the picture is asked of the image model here, where its key is, and
  // lands in the document once made. Scripts (here and in the worker) are told whether a key is set.
  scripts.pictures = (doc, generations, origin) => void makePictures(doc, generations, origin, imageModel, log);
  const imagesChanged = () => {
    const on = !!imageModel();
    setImagesReady(on);
    scripts.imagesReady(on);
  };
  imagesChanged();

  // Messages come from a window; each goes to that window's editor.
  const editorOf = (e: IpcMainEvent | IpcMainInvokeEvent) => editors.get(e.sender.id);
  ipcMain.on("doc:push", (e, update: Uint8Array) => editorOf(e)?.push(update));
  ipcMain.handle("doc:state", async (e) => {
    const editor = editorOf(e);
    if (!editor) return new Uint8Array();
    try {
      return await editor.docState();
    } catch {
      return new Uint8Array();
    }
  });
  // A page's records for a window about to show it (a big document comes to the window a page at a time).
  ipcMain.handle("doc:load-page", async (e, id: string) => (await editorOf(e)?.loadPage(id)) ?? null);
  // A file too big to read whole (doc/on-demand.ts): its pages' extents; what is in view is read as it is shown.
  ipcMain.handle("doc:huge", async (e) => (await editorOf(e)?.hugeInfo()) ?? null);
  ipcMain.handle("doc:show-part", async (e, page: string, rect: Rect, view?: Rect) => (await editorOf(e)?.showPart(page, rect, view)) ?? new Float32Array());
  ipcMain.handle("doc:ghosts", async (e, page: string, rect: Rect) => (await editorOf(e)?.ghosts(page, rect)) ?? new Float32Array());
  // The document's text, measured while the window started (text/measure-ahead.ts).
  ipcMain.handle("doc:measured-text", async (e) => (await editorOf(e)?.measuredText()) ?? { keys: [], sizes: new Float64Array() });
  // A picture's bytes, read from beside the file when the window draws it.
  ipcMain.handle("picture:read", async (e, url: string) => {
    const editor = editorOf(e);
    if (!editor) return null;
    try {
      await editor.windowReady;
    } catch {
      return null;
    }
    return editor.pictureBytes(url);
  });
  ipcMain.handle("file:info", (e) => editorOf(e)?.info());
  // The "@" list offers the open file too (as Pen's does); "Add from workspace" doesn't.
  ipcMain.handle("workspace:list", (e, withOpen?: boolean) => listWorkspace(workspaceFolder(editorOf(e)?.path ?? null), withOpen ? null : editorOf(e)?.path));
  ipcMain.handle("workspace:read", (e, paths: string[], byPath?: boolean) => readWorkspace(workspaceFolder(editorOf(e)?.path ?? null), paths, !!byPath));
  // "Choose a style" → Design Systems: a copy opens as a new draft.
  ipcMain.handle("gallery:open-design-system", async (_e, id: string) => {
    const path = copyDesignSystem(id);
    return path ? (await openPaths([path])) > 0 : false;
  });
  // "Choose a style" → Scripts: the script goes beside the file; the tab adds the node.
  ipcMain.handle("gallery:place-script", (e, id: string) => placeLibraryScript(editorOf(e)?.path ?? null, id));
  // A shader fill's or effect's file, beside the document (as its url says).
  ipcMain.handle("shader:source", (e, url: string) => shaderSource(editorOf(e)?.path ?? null, url));
  ipcMain.handle("gallery:place-shader", (e, id: string) => placeLibraryShader(editorOf(e)?.path ?? null, id));
  // The prompt's "/" skills: Pen's, and ones added from a folder (kept where they are).
  const skills = new Skills(join(app.getPath("userData"), "skills.json"));
  ipcMain.handle("skills:list", () => skills.list());
  ipcMain.handle("skills:add", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const options: Electron.OpenDialogOptions = { title: "Select a skill", properties: ["openDirectory"] };
    const r = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    if (r.canceled || !r.filePaths[0]) return skills.list();
    const error = skills.add(r.filePaths[0]);
    if (error) await (win ? dialog.showMessageBox(win, { type: "warning", message: error }) : dialog.showMessageBox({ type: "warning", message: error }));
    return skills.list();
  });
  ipcMain.handle("skills:remove", async (e, path: string, name: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    // Pen's question, word for word but the app's name.
    const options: Electron.MessageBoxOptions = {
      type: "warning",
      message: `Do you want to remove the ${name} skill from ${PRODUCT.name}?`,
      detail: "The folder and the SKILL.md won't be deleted.",
      buttons: ["Remove", "Cancel"],
      defaultId: 0,
      cancelId: 1,
    };
    const r = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    if (r.response === 0) skills.remove(path);
    return skills.list();
  });
  // A skill goes to the agent as its SKILL.md, named by where it is (as Pen's does).
  ipcMain.handle("skills:read", (_e, paths: string[]): Attachment[] =>
    paths.flatMap((path) => {
      const text = skills.read(path);
      return text === null ? [] : [{ name: path, kind: "text" as const, mediaType: "text/plain", data: text }];
    }),
  );
  ipcMain.handle("fonts:catalogue", () => fonts.catalogue.families);
  ipcMain.handle("fonts:load", (_e, face: FontFace) => fonts.load(face));
  ipcMain.handle("agent:run", (e, prompt: string, model?: string, team?: Team, effort?: string, variants?: Variants, attachments?: Attachment[], runId?: string) =>
    editorOf(e)?.runAgent(prompt, model, team, effort, variants, attachments, runId),
  );
  ipcMain.handle("agent:stop", (e, runId?: string) => editorOf(e)?.stopAgent(runId));
  ipcMain.handle("mcp:page", () => mcpSettings?.page());
  ipcMain.handle("mcp:set-servers", (_e, text: string) => {
    try {
      return mcpSettings!.setServers(text);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });
  ipcMain.handle("mcp:set-client", (_e, id: string, on: boolean) => mcpSettings!.setClient(id, on));
  // Signing in to an added server: its page opens in the browser; the answer comes once it's done.
  const urlOf = (name: string) => {
    const url = mcpSettings?.servers()[name]?.url;
    if (typeof url !== "string") throw new Error(`"${name}" isn't a server with a url.`);
    return url;
  };
  ipcMain.handle("mcp:sign-in-status", () => mcpAuth?.status(mcpSettings?.servers() ?? {}) ?? {});
  ipcMain.handle("mcp:sign-in", async (_e, name: string) => {
    try {
      await mcpAuth!.signIn(urlOf(name));
    } catch {
      // The row shows why.
    }
    return mcpAuth!.status(mcpSettings!.servers());
  });
  ipcMain.handle("mcp:sign-out", (_e, name: string) => (mcpAuth!.signOut(urlOf(name)), mcpAuth!.status(mcpSettings!.servers())));
  ipcMain.on("editor:selection", (e, ids: string[]) => {
    const editor = editorOf(e);
    if (editor) editor.selection = ids;
  });
  ipcMain.handle("claude:status", () => claudeStatus());
  // Ask the local Codex server for public account metadata only.
  ipcMain.handle("codex:status", () => codexStatus());
  ipcMain.handle("codex:sign-in", () => codexSignIn((url) => void shell.openExternal(url)));
  ipcMain.handle("codex:models", (_e, fresh?: boolean) => codexModels(!!fresh));
  ipcMain.handle("claude:models", (_e, fresh?: boolean) => claudeModels(!!fresh));
  // AI providers and their keys are owned here; answers to the window only carry masked key previews.
  ipcMain.handle("providers:list", () => listProviders());
  // What a window sends is checked by the store before anything is kept.
  ipcMain.handle("providers:save", (_e, draft: unknown) => saveProvider(draft));
  ipcMain.handle("providers:remove", (_e, id: unknown) => removeProvider(id));
  ipcMain.handle("providers:key:set", (_e, id: unknown, key: unknown) => setProviderKey(id, key));
  ipcMain.handle("providers:key:clear", (_e, id: unknown) => clearProviderKey(id));
  // Settings → Images: the image model's server and key (answers carry a masked key only).
  ipcMain.handle("images:get", () => imageSettings());
  ipcMain.handle("images:set", (_e, draft: unknown) => {
    const saved = setImageSettings(draft);
    imagesChanged();
    return saved;
  });
  // A built-in's "Generate … key" button: the window names the provider, the address is our own.
  ipcMain.handle("providers:keys-page", (_e, id: unknown) => {
    const url = typeof id === "string" ? builtInProvider(id)?.getStarted.url : undefined;
    if (url) void shell.openExternal(url);
  });
  ipcMain.handle("agent:start-prompt", (e) => editorOf(e)?.takeStartPrompt());
  ipcMain.handle("editor:notice", async (e) => {
    const editor = editorOf(e);
    if (!editor) return undefined;
    try {
      await editor.ready;
    } catch {
      return undefined;
    }
    return editor.takeNotice();
  });
  ipcMain.handle("dashboard:show", () => showDashboard());
  // The tab strip in every page's top bar.
  ipcMain.handle("tabs:get", () => window?.tabs() ?? { tabs: [], active: "home" });
  ipcMain.handle("tabs:show", (_e, id: number | "home") => {
    const editor = id === "home" ? undefined : editors.get(id);
    if (id === "home" || editor) theWindow().show(editor ?? null);
  });
  ipcMain.handle("tabs:close", (_e, id: number) => {
    const editor = editors.get(id);
    if (editor) closeTab(editor);
  });
  ipcMain.handle("tabs:new", () => void openEditor());
  // A tab's live browser pages.
  ipcMain.on("browser:input", (e, id: string, ev: PageInput) => editorOf(e)?.pages.input(id, ev));
  ipcMain.handle("browser:command", (e, id: string, what: "reload" | "back" | "forward") => editorOf(e)?.pages.command(id, what));
  ipcMain.on("browser:repaint", (e) => editorOf(e)?.pages.repaint());
  ipcMain.handle("browser:sidebar", (e, action: SidebarAction, arg?: unknown) => editorOf(e)?.pages.sidebar(action, arg));
  ipcMain.handle("browser:importable", (e, mode: "full" | "pick") => editorOf(e)?.pages.importable(SIDEBAR, mode === "pick" ? PICKED : undefined));
  ipcMain.handle("browser:capture", (e, mode: "full" | "visible" | "pick") => {
    const pages = editorOf(e)?.pages;
    return pages?.capture(SIDEBAR, mode === "pick" ? PICKED : undefined, mode === "full");
  });
  // The menu shows the window's settings (chat text size) checked.
  ipcMain.on("menu:state", (_e, state: MenuState) => {
    if (state.chatTextSize === menuState.chatTextSize) return;
    menuState = state;
    refreshMenu();
  });
  // Export Selection to…: the tab drew the picture; it is saved where the person chooses.
  ipcMain.handle("export:save", async (_e, bytes: Uint8Array, name: string, ext: string) => {
    const options: Electron.SaveDialogOptions = {
      defaultPath: join(app.getPath("downloads"), `${name}.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    };
    const r = await (window ? dialog.showSaveDialog(window.win, options) : dialog.showSaveDialog(options));
    if (r.canceled || !r.filePath) return false;
    writeFileSync(r.filePath, bytes);
    return true;
  });
  // A PDF of the selection's SVG pages: printed by a hidden window (vectors and real text).
  ipcMain.handle("export:pdf", async (_e, pages: { svg: string; w: number; h: number }[]) => {
    const dir = mkdtempSync(join(tmpdir(), `${PRODUCT.slug}-pdf-`));
    const page = join(dir, "pages.html");
    writeFileSync(page, pdfPagesHtml(pages));
    const printer = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: true } });
    try {
      await printer.loadFile(page);
      await printer.webContents.executeJavaScript("document.fonts.ready.then(() => true)");
      return new Uint8Array(await printer.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } }));
    } catch {
      return undefined;
    } finally {
      printer.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  // Comments: who is writing (the computer's user name), and reading them again.
  ipcMain.handle("app:who", () => userInfo().username);
  ipcMain.handle("comments:reload", async (e) => {
    const editor = editorOf(e);
    if (!editor) return;
    await editor.ready;
    return editor.comments.load();
  });
  // The command palette's file commands, as the menu runs them.
  ipcMain.handle("app:command", (e, command: AppCommand) => {
    const editor = focused();
    if (command === "copy") return e.sender.copy();
    if (command === "cut") return e.sender.cut();
    if (command === "paste") return e.sender.paste();
    if (command === "home") showDashboard();
    else if (command === "new-file") openEditor();
    else if (command === "open") void openDialog();
    else if (command === "save") void editor?.save();
    else if (command === "save-as") void editor?.saveAs();
    else if (command === "close-tab" && editor) closeTab(editor);
    else if (command === "clear-recents") (clearRecents(), refreshMenu(), fileListChanged());
    else if (command === "previous-tab" || command === "next-tab") window?.step(command === "next-tab" ? 1 : -1);
    else if (command === "move-tab-left" || command === "move-tab-right") window?.shift(command === "move-tab-right" ? 1 : -1);
    else if (command === "minimize") window?.win.minimize();
    else if (command === "maximize") window?.win.isMaximized() ? window.win.unmaximize() : window?.win.maximize();
    else if (command === "full-screen") window?.win.setFullScreen(!window.win.isFullScreen());
    else if (command === "close-window") window?.win.close();
    else if (command === "quit") app.quit();
    else if (command === "about") app.showAboutPanel();
  });
  // The Lemon ⌄ menu's Open recent, and opening one of them.
  ipcMain.handle("app:recents", () => recents().map((r) => r.path));
  ipcMain.handle("app:open-path", (_e, path: string) => void openPaths([path], focused()));
  // A tab's script nodes.
  ipcMain.handle("script:choose", (e) => editorOf(e)?.chooseScript());
  ipcMain.handle("script:reveal", (e, uri: string) => {
    const path = editorOf(e)?.scriptPath(uri);
    if (path && existsSync(path)) shell.showItemInFolder(path);
  });
  // The Dashboard's own requests.
  ipcMain.handle("dashboard:files", () => dashboardFiles());
  ipcMain.handle("dashboard:open", (_e, path: string) => void openEditor(path));
  ipcMain.handle("dashboard:new", (_e, start?: StartPrompt) => void openEditor(undefined, start));
  ipcMain.handle("dashboard:open-dialog", async () => void (await openDialog()));
  ipcMain.handle("dashboard:reveal", (_e, path: string) => shell.showItemInFolder(path));
  ipcMain.handle("dashboard:forget", (_e, path: string) => (forgetRecent(path), fileListChanged()));
  // Rename renames the file on disk; an open tab follows it. Returns why it couldn't, if it couldn't.
  ipcMain.handle("dashboard:rename", (_e, path: string, name: string) => {
    try {
      const to = renameDesign(path, name);
      [...editors.values()].find((ed) => ed.path === path)?.renamed(to);
      fileListChanged();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });
  ipcMain.handle("dashboard:delete", async (_e, path: string) => {
    const win = window?.win;
    const ask = (o: Electron.MessageBoxOptions) => (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o));
    if ([...editors.values()].some((ed) => ed.path === path)) {
      await ask({ type: "info", message: `${basename(path)} is open.`, detail: "Close its tab first." });
      return;
    }
    const r = await ask({
      type: "warning",
      message: `Delete ${basename(path)}?`,
      detail: "The draft is deleted for good.",
      buttons: ["Delete", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (r.response !== 0) return;
    deleteDraft(path);
    fileListChanged();
  });

  // `pnpm dev` (electron-vite) serves the window live and passes its address.
  const devUrl = !app.isPackaged ? env.ELECTRON_RENDERER_URL : undefined;
  shared = {
    engine,
    sandbox,
    runs: scripts,
    pageUrl: (page) => (devUrl ? `${devUrl.replace(/\/$/, "")}/${page}.html` : `${UI_SCHEME}://ui/${page}.html`),
    preload: join(import.meta.dirname, "..", "preload", "index.cjs"),
    log,
    noSave: developer,
    changed: fileListChanged,
    tabsChanged: () => window?.tell(),
    window: () => window?.win,
    // An agent pointing at something in a tab that isn't shown brings that tab forward.
    reveal: (tab) => {
      if (window && window.shown() !== tab) window.show(tab);
    },
    // The agents' added servers, with their sign-ins (asked for as an agent starts, as in Pen).
    signIns: {
      wanted: async () => (mcpAuth && mcpSettings ? mcpAuth.wanted(mcpSettings.servers()) : []),
      signIn: (url) => mcpAuth!.signInForAgent(url),
      servers: async () => (mcpAuth && mcpSettings ? mcpAuth.forAgents(mcpSettings.servers()) : {}),
    },
  };
  // The menu bar before any window opens (the app may start on the Dashboard alone).
  refreshMenu();

  // Developer runs: a scripted prompt on an empty document, or a capture of a saved one.
  if (developer) return developerRun(env.LEMON_OPEN);
  // Settings → MCP. Outside agents turned on there get the connector in their config, again on each start:
  // the app's executable in Node mode, running connector.js from beside this file.
  const launch: Launch = {
    command: process.execPath,
    script: join(import.meta.dirname, "connector.js"),
    env: { ELECTRON_RUN_AS_NODE: "1", ...(env.LEMON_MCP_PIPE ? { LEMON_MCP_PIPE: env.LEMON_MCP_PIPE } : {}) },
  };
  mcpSettings = new McpSettingsStore(join(app.getPath("userData"), "mcp.json"), launch, log);
  mcpSettings.applyAll();
  mcpAuth = new McpAuth(
    join(app.getPath("userData"), "mcp-sign-ins"),
    { available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) },
    (url) => void shell.openExternal(url),
    log,
  );
  ipcMain.handle("mcp:copy-config", () => clipboard.writeText(copyableConfig(launch)));
  // Outside agents (Claude Code, Codex…) design in the open files through the MCP server.
  const stopMcp = startMcpServer({
    engine,
    sandbox,
    runs: scripts,
    shown: focused,
    editors: () => [...editors.values()],
    open: (path) => openEditor(path),
    reveal: (e) => {
      const tab = [...editors.values()].find((x) => x === e);
      if (tab && window?.shown() !== tab) window?.show(tab);
    },
    log,
  });
  app.on("will-quit", (e) => e.defaultPrevented || stopMcp());
  const files = [...pending, ...designFiles(process.argv.slice(1))];
  if (env.LEMON_OPEN) files.push(env.LEMON_OPEN);
  if (files.length) await openPaths(files);
  if (!editors.size) showDashboard();
}

function fileListChanged() {
  refreshMenu();
  const home = window?.pages()[0];
  if (home && reachable(home)) home.send("dashboard:files", dashboardFiles());
  window?.tell();
}

/** LEMON_PROMPT runs the agent on an empty document; LEMON_CAPTURE saves a picture of the window. */
async function developerRun(open: string | undefined) {
  const editor = openEditor(open)!;
  const win = { webContents: editor.page };
  const pageLoaded = new Promise<void>((r) => win.webContents.once("did-finish-load", () => r()));
  await editor.ready;
  if (env.LEMON_PROMPT) editor.doc.transact(() => nodesOf(editor.doc).clear());
  await pageLoaded;
  log("window loaded");
  if (env.LEMON_PROMPT) {
    // LEMON_TEAM="3 split" (or "2 side") sends the prompt to several agents.
    const [count, mode] = (env.LEMON_TEAM ?? "").split(/\s+/);
    const team = count ? { count: Number(count), mode: mode === "side" ? ("side" as const) : ("split" as const) } : undefined;
    // LEMON_VARIANTS="2 layout" (or "3 style") lets it cook.
    const [n, how] = (env.LEMON_VARIANTS ?? "").split(/\s+/);
    const variants = n ? { count: Number(n), mode: how === "style" ? ("style" as const) : ("layout" as const) } : undefined;
    const all = await editor.runAgent(env.LEMON_PROMPT, undefined, team, undefined, variants);
    for (const stats of all) {
      console.log(JSON.stringify({ ok: stats.ok, seconds: Math.round(stats.durationMs / 1000), steps: stats.steps.length, costUsd: stats.costUsd, reply: stats.reply }));
    }
    if (env.LEMON_CAPTURE) writeFileSync(env.LEMON_CAPTURE.replace(/\.png$/, ".yjs"), Y.encodeStateAsUpdate(editor.doc));
  }
  if (!env.LEMON_CAPTURE) return;
  // Wait until the window has drawn (it marks <body data-ready>), then a moment for the last change.
  for (let i = 0; i < 100 && !(await win.webContents.executeJavaScript("!!document.body.dataset.ready")); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 1000));
  const image = await win.webContents.capturePage();
  writeFileSync(env.LEMON_CAPTURE, image.toPNG());
  if (open) writeFileSync(env.LEMON_CAPTURE.replace(/\.png$/, ".yjs"), Y.encodeStateAsUpdate(editor.doc));
  app.quit();
}

/** `claude auth status`: whether Claude Code is signed in, and as whom. Lemon never sees credentials. */
function claudeStatus(): Promise<{ loggedIn: boolean; email?: string; plan?: string }> {
  return new Promise((resolve) => {
    execFile("claude", ["auth", "status"], { timeout: 10_000 }, (err, stdout) => {
      try {
        const s = JSON.parse(stdout) as { loggedIn?: boolean; email?: string; subscriptionType?: string };
        resolve({ loggedIn: !!s.loggedIn, ...(s.email ? { email: s.email } : {}), ...(s.subscriptionType ? { plan: s.subscriptionType } : {}) });
      } catch {
        resolve({ loggedIn: false });
      }
      void err;
    });
  });
}

main().catch((e) => {
  console.error(e);
  app.exit(1);
});
