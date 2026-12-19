// The bridge between a window and the main process. Windows get exactly these functions, nothing more.
import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../renderer/bridge.js";

const bridge: Bridge = {
  docState: () => ipcRenderer.invoke("doc:state"),
  measuredText: () => ipcRenderer.invoke("doc:measured-text"),
  loadPage: (id) => ipcRenderer.invoke("doc:load-page", id),
  huge: () => ipcRenderer.invoke("doc:huge"),
  showPart: (page, rect, view) => ipcRenderer.invoke("doc:show-part", page, rect, view),
  ghosts: (page, rect) => ipcRenderer.invoke("doc:ghosts", page, rect),
  onDocUpdate: (fn) => {
    ipcRenderer.on("doc:update", (_e, update: Uint8Array) => fn(update));
  },
  pushDocUpdate: (update) => ipcRenderer.send("doc:push", update),
  pictureBytes: (url) => ipcRenderer.invoke("picture:read", url),
  fontCatalogue: () => ipcRenderer.invoke("fonts:catalogue"),
  loadFont: (face) => ipcRenderer.invoke("fonts:load", face),
  runAgent: (prompt, model, team, effort, variants, attachments, runId) => ipcRenderer.invoke("agent:run", prompt, model, team, effort, variants, attachments, runId),
  stopAgent: (runId) => ipcRenderer.invoke("agent:stop", runId),
  onAgentEvent: (fn) => {
    ipcRenderer.on("agent:event", (_e, event, runId) => fn(event, runId));
  },
  onHighlight: (fn) => {
    ipcRenderer.on("canvas:highlight", (_e, h) => fn(h));
  },
  onOpening: (fn) => {
    ipcRenderer.on("doc:opening", (_e, what: string) => fn(what));
  },
  canRunAgent: true,
  claudeStatus: () => ipcRenderer.invoke("claude:status"),
  codexModels: (fresh) => ipcRenderer.invoke("codex:models", fresh),
  claudeModels: (fresh) => ipcRenderer.invoke("claude:models", fresh),
  codexSignIn: () => ipcRenderer.invoke("codex:sign-in"),
  codexStatus: () => ipcRenderer.invoke("codex:status"),
  listProviders: () => ipcRenderer.invoke("providers:list"),
  saveProvider: (draft) => ipcRenderer.invoke("providers:save", draft),
  removeProvider: (id) => ipcRenderer.invoke("providers:remove", id),
  setProviderKey: (id, key) => ipcRenderer.invoke("providers:key:set", id, key),
  clearProviderKey: (id) => ipcRenderer.invoke("providers:key:clear", id),
  openProviderKeysPage: (id) => ipcRenderer.invoke("providers:keys-page", id),
  imageSettings: () => ipcRenderer.invoke("images:get"),
  setImageSettings: (draft) => ipcRenderer.invoke("images:set", draft),
  fileInfo: () => ipcRenderer.invoke("file:info"),
  workspaceFiles: (withOpen) => ipcRenderer.invoke("workspace:list", withOpen),
  readWorkspaceFiles: (paths, byPath) => ipcRenderer.invoke("workspace:read", paths, byPath),
  skills: () => ipcRenderer.invoke("skills:list"),
  openDesignSystem: (id) => ipcRenderer.invoke("gallery:open-design-system", id),
  placeScript: (id) => ipcRenderer.invoke("gallery:place-script", id),
  shaderSource: (url) => ipcRenderer.invoke("shader:source", url),
  placeShader: (id) => ipcRenderer.invoke("gallery:place-shader", id),
  addSkill: () => ipcRenderer.invoke("skills:add"),
  removeSkill: (path, name) => ipcRenderer.invoke("skills:remove", path, name),
  readSkills: (paths) => ipcRenderer.invoke("skills:read", paths),
  onFileInfo: (fn) => {
    ipcRenderer.on("file:info", (_e, info) => fn(info));
  },
  onMenuCommand: (fn) => {
    ipcRenderer.on("menu:command", (_e, command) => fn(command));
  },
  startPrompt: () => ipcRenderer.invoke("agent:start-prompt"),
  notice: () => ipcRenderer.invoke("editor:notice"),
  showDashboard: () => ipcRenderer.invoke("dashboard:show"),
  browser: {
    onFrame: (fn) => {
      ipcRenderer.on("browser:frame", (_e, id, frame) => fn(id, frame));
    },
    onCursor: (fn) => {
      ipcRenderer.on("browser:cursor", (_e, id, cursor) => fn(id, cursor));
    },
    onClosed: (fn) => {
      ipcRenderer.on("browser:closed", (_e, id) => fn(id));
    },
    input: (id, ev) => ipcRenderer.send("browser:input", id, ev),
    command: (id, what) => ipcRenderer.invoke("browser:command", id, what),
    repaint: () => ipcRenderer.send("browser:repaint"),
    onSidebar: (fn) => {
      ipcRenderer.on("browser:sidebar", (_e, state) => fn(state));
    },
    sidebar: (action, arg) => ipcRenderer.invoke("browser:sidebar", action, arg),
    capture: (mode) => ipcRenderer.invoke("browser:capture", mode),
    importable: (mode) => ipcRenderer.invoke("browser:importable", mode),
  },
  menuState: (state) => ipcRenderer.send("menu:state", state),
  selection: (ids) => ipcRenderer.send("editor:selection", ids),
  mcp: {
    page: () => ipcRenderer.invoke("mcp:page"),
    setServers: (text) => ipcRenderer.invoke("mcp:set-servers", text),
    setClient: (id, on) => ipcRenderer.invoke("mcp:set-client", id, on),
    copyConfig: () => ipcRenderer.invoke("mcp:copy-config"),
    signInStatus: () => ipcRenderer.invoke("mcp:sign-in-status"),
    signIn: (name) => ipcRenderer.invoke("mcp:sign-in", name),
    signOut: (name) => ipcRenderer.invoke("mcp:sign-out", name),
  },
  who: () => ipcRenderer.invoke("app:who"),
  reloadComments: () => ipcRenderer.invoke("comments:reload"),
  appCommand: (command) => ipcRenderer.invoke("app:command", command),
  recents: () => ipcRenderer.invoke("app:recents"),
  openPath: (path) => ipcRenderer.invoke("app:open-path", path),
  platform: process.platform,
  saveExport: (bytes, name, ext) => ipcRenderer.invoke("export:save", bytes, name, ext),
  printPdf: (pages) => ipcRenderer.invoke("export:pdf", pages),
  scripts: {
    onOutput: (fn) => {
      ipcRenderer.on("script:output", (_e, id, out) => fn(id, out));
    },
    choose: () => ipcRenderer.invoke("script:choose"),
    reveal: (uri) => ipcRenderer.invoke("script:reveal", uri),
  },
  tabs: {
    get: () => ipcRenderer.invoke("tabs:get"),
    onChange: (fn) => {
      ipcRenderer.on("tabs:state", (_e, tabs) => fn(tabs));
    },
    show: (id) => ipcRenderer.invoke("tabs:show", id),
    close: (id) => ipcRenderer.invoke("tabs:close", id),
    newFile: () => ipcRenderer.invoke("tabs:new"),
  },
  dashboard: {
    files: () => ipcRenderer.invoke("dashboard:files"),
    onFiles: (fn) => {
      ipcRenderer.on("dashboard:files", (_e, files) => fn(files));
    },
    open: (path) => ipcRenderer.invoke("dashboard:open", path),
    newFile: (start) => ipcRenderer.invoke("dashboard:new", start),
    openDialog: () => ipcRenderer.invoke("dashboard:open-dialog"),
    reveal: (path) => ipcRenderer.invoke("dashboard:reveal", path),
    forget: (path) => ipcRenderer.invoke("dashboard:forget", path),
    rename: (path, name) => ipcRenderer.invoke("dashboard:rename", path, name),
    deleteDraft: (path) => ipcRenderer.invoke("dashboard:delete", path),
  },
};

contextBridge.exposeInMainWorld("lemon", bridge);
