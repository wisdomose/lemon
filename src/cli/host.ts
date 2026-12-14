// The engine host: the part of the `lemon` CLI that runs Lemon's TypeScript engine (documents, layout,
// drawing, the sandbox and the agents). The CLI itself is Rust (cli/); it starts this with Node and talks
// to it over stdin and stdout, one JSON message a line:
//   → {"id": 1, "method": "open", "params": {…}}
//   ← {"id": 1, "result": …}  or  {"id": 1, "error": {"message": "…"}}
//   ← {"method": "agent" | "changed" | "mcp", "params": {…}}   (notifications, no id)
// Files are named by their absolute path. Nothing else may write to stdout: logs go to stderr.
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { PRODUCT } from "../product.js";
import { AGENTS, type Team } from "../agent/models.js";
import { runAgent, type AgentEvent, type Variants } from "../agent/agent.js";
import { runTeam, type TaggedEvent } from "../agent/team.js";
import { kindOf, type Attachment } from "../agent/attachments.js";
import { claudeModels } from "../agent/claude-models.js";
import { codexModels, codexSignIn, codexStatus } from "../agent/codex.js";
import { DESIGN_SYSTEMS } from "../agent/design-systems.js";
import { SCRIPTS } from "../agent/script-library.js";
import { SHADERS } from "../agent/shader-library.js";
import { MODELS } from "../agent/models.js";
import { ROOT_ID } from "../doc/schema.js";
import * as docStore from "../doc/store.js";
import { placeLibraryScript } from "../main/script-library.js";
import { placeLibraryShader } from "../main/shader-library.js";
import { appState, serveAgent, startMcpServer, type McpHost } from "../main/mcp.js";
import { TOOLS } from "../mcp/tools.js";
import { OpenFile, type OpenOptions } from "./session.js";
import { boxesOf, frames, inspect, render, renderPdf, renderSvg, type RenderOptions } from "./render.js";
import { runtime, openInBrowser, type Runtime } from "./runtime.js";
import { closeBrowser } from "./pages.js";
import * as config from "./config.js";

// ---- The line protocol ----------------------------------------------------------------------------------
const write = process.stdout.write.bind(process.stdout);
// Libraries that print would break the protocol: everything printed goes to stderr.
console.log = console.info = console.debug = (...a: unknown[]) => process.stderr.write(`${a.map(String).join(" ")}\n`);
const debug = !!process.env.LEMON_DEBUG;
const log = (msg: string) => debug && process.stderr.write(`[engine] ${msg}\n`);

/** Bytes travel as their length only (pictures are asked for on their own, as base64). */
const replacer = (_k: string, v: unknown) => (v instanceof Uint8Array ? { bytes: v.length } : v);
const send = (msg: Record<string, unknown>) => write(JSON.stringify(msg, replacer) + "\n");
const notify = (method: string, params: Record<string, unknown>) => send({ method, params });

// ---- Open files --------------------------------------------------------------------------------------------
const files = new Map<string, OpenFile>();
/** The file get_app_state calls the shown one: the one opened last (or chosen with `use`). */
let shown: OpenFile | undefined;
const running = new Map<string, AbortController>();
let stopServing: (() => void) | undefined;

function fileOf(path: unknown): OpenFile {
  if (typeof path !== "string") throw new Error("Which file? Pass its path as `file`.");
  const f = files.get(resolve(path));
  if (!f) throw new Error(`${path} isn't open.`);
  return f;
}

function open(rt: Runtime, path: string, o: OpenOptions = {}): OpenFile {
  const abs = resolve(path);
  let f = files.get(abs);
  if (!f) {
    f = new OpenFile(rt, abs, o);
    files.set(abs, f);
    f.onChanged((x) => notify("changed", { file: x.path, version: x.version }));
    const file = f;
    f.onAgent((e) => {
      // A highlight carries where its elements are, so the preview can go to them.
      if (e.type === "highlight") void boxesOf(rt, file, e.ids).then((boxes) => notify("agent", { file: file.path, event: { ...e, boxes } }), () => undefined);
      else notify("agent", { file: file.path, event: e });
    });
  }
  shown = f;
  return f;
}

const fileInfo = (f: OpenFile) => ({ file: f.path, version: f.version, created: f.created, missingPictures: f.missingPictures, nodes: docStore.nodesOf(f.doc).size });

// ---- MCP: the same server outside agents reach in the app (main/mcp.ts) ------------------------------------
function mcpHost(rt: Runtime): McpHost {
  return {
    engine: rt.engine,
    sandbox: rt.sandbox,
    runs: rt.runs,
    shown: () => shown,
    editors: () => [...files.values()],
    open: (path) => open(rt, path),
    log,
  };
}

/** One agent's MCP connection inside this process: its messages come and go through `in` and `out`. */
interface Link {
  in: PassThrough;
  out: PassThrough;
  end: () => void;
}
const links = new Map<string, Link>();
let linkCount = 0;

function link(rt: Runtime, agent: string, onMessage: (line: string) => void): string {
  const id = `s${++linkCount}`;
  const input = new PassThrough();
  const output = new PassThrough();
  const end = serveAgent(mcpHost(rt), { input, output, close: () => (input.end(), output.end()), onClose: (fn) => input.once("end", fn) }, agent);
  createInterface({ input: output }).on("line", (line) => line.trim() && onMessage(line));
  links.set(id, { in: input, out: output, end });
  return id;
}

/** A client of a link, for the shell's tool calls (one per session, made once). */
const clients = new Map<string, Promise<Client>>();
function clientFor(rt: Runtime, session: string | undefined): Promise<Client> {
  const id = session ?? "shell";
  let c = clients.get(id);
  if (!c) clients.set(id, (c = connectClient(rt)));
  return c;
}

async function connectClient(rt: Runtime): Promise<Client> {
  let deliver: ((m: JSONRPCMessage) => void) | undefined;
  const linkId = link(rt, "Shell", (line) => deliver?.(JSON.parse(line) as JSONRPCMessage));
  const l = links.get(linkId)!;
  const transport: Transport = {
    async start() {
      deliver = (m) => transport.onmessage?.(m);
    },
    async send(m) {
      l.in.write(JSON.stringify(m) + "\n");
    },
    async close() {
      l.end();
    },
  };
  const c = new Client({ name: `${PRODUCT.slug}-shell`, version: "0.0.1" });
  await c.connect(transport);
  return c;
}

// ---- Agent runs ------------------------------------------------------------------------------------------------
function attachment(path: string): Attachment {
  const abs = resolve(path);
  const name = basename(abs);
  const kind = kindOf(name);
  if (!kind) throw new Error(`${name} can't be attached (images, PDFs and text files can).`);
  const bytes = readFileSync(abs);
  return { name, ...kind, data: kind.kind === "text" ? bytes.toString("utf8") : bytes.toString("base64") };
}

/** What an event says without its pictures and scripts' bulk (which the terminal doesn't show). */
function slim(e: TaggedEvent | AgentEvent): Record<string, unknown> {
  if (e.type === "step-end") {
    const { detail, ...rest } = e;
    return { ...rest, detail: { script: detail.script, output: detail.output.slice(0, 4000), pictures: detail.pictures.length } };
  }
  return e as unknown as Record<string, unknown>;
}

async function design(rt: Runtime, p: Record<string, unknown>) {
  const f = fileOf(p.file);
  running.get(f.path)?.abort();
  const stop = new AbortController();
  running.set(f.path, stop);
  const model = typeof p.model === "string" && p.model ? p.model : undefined;
  const provider = model?.startsWith("prov:") ? config.resolveProviderModel(model) : undefined;
  const base = {
    doc: f.doc,
    engine: rt.engine,
    sandbox: rt.sandbox,
    runs: rt.runs,
    prompt: String(p.prompt ?? ""),
    browser: f.pages,
    signIns: rt.signIns,
    signal: stop.signal,
    ...(model ? { model } : {}),
    ...(typeof p.effort === "string" && p.effort ? { effort: p.effort } : {}),
    ...(provider ? { provider } : {}),
    ...(Array.isArray(p.attach) && p.attach.length ? { attachments: (p.attach as string[]).map(attachment) } : {}),
  };
  if (!base.prompt.trim()) throw new Error("The prompt is empty.");
  const onEvent = (e: TaggedEvent | AgentEvent) => {
    // A highlight carries where its elements are, so the preview can go to them.
    if (e.type === "highlight") void boxesOf(rt, f, e.ids).then((boxes) => notify("agent", { file: f.path, event: { ...e, boxes } }), () => undefined);
    else notify("agent", { file: f.path, event: slim(e) });
  };
  const team = p.team as Team | undefined;
  try {
    const stats = team && team.count > 1 ? await runTeam({ ...base, team, onEvent }) : [await runAgent({ ...base, name: AGENTS[0].name, ...(p.variants ? { variants: p.variants as Variants } : {}), onEvent })];
    // Pictures asked of the image model land after the scripts: the file is written once they have.
    await rt.pictures();
    f.save();
    return { stats, file: f.path };
  } finally {
    if (running.get(f.path) === stop) running.delete(f.path);
  }
}

// ---- Methods --------------------------------------------------------------------------------------------------
type Params = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

const methods: Record<string, (rt: Runtime, p: Params) => unknown> = {
  hello: () => ({ product: PRODUCT.name, slug: PRODUCT.slug, extension: PRODUCT.fileExtension, home: config.home() }),

  open: (rt, p) => fileInfo(open(rt, String(p.file), { ...(str(p.from) ? { from: str(p.from) } : {}), ...(p.autosave === false ? { autosave: false } : {}), ...(p.follow ? { follow: true } : {}) })),
  use: (_rt, p) => ((shown = fileOf(p.file)), fileInfo(shown)),
  files: () => [...files.values()].map(fileInfo),
  save: (_rt, p) => ({ file: fileOf(p.file).save(str(p.to)) }),
  close: (_rt, p) => {
    const f = fileOf(p.file);
    running.get(f.path)?.abort();
    f.close();
    files.delete(f.path);
    if (shown === f) shown = [...files.values()].at(-1);
    return {};
  },

  frames: (rt, p) => frames(rt, fileOf(p.file)),
  inspect: (rt, p) => inspect(rt, fileOf(p.file), typeof p.depth === "number" ? p.depth : Infinity),
  render: async (rt, p) => {
    const r = await render(rt, fileOf(p.file), p as RenderOptions);
    return { data: Buffer.from(r.bytes).toString("base64"), mime: r.mime, width: r.width, height: r.height };
  },
  svg: async (rt, p) => {
    const r = await renderSvg(rt, fileOf(p.file), { ...(str(p.node) ? { node: String(p.node) } : {}), transparent: p.transparent === true, noFonts: p.noFonts === true });
    return { svg: r.svg, width: r.width, height: r.height };
  },
  pdf: async (rt, p) => {
    const r = await renderPdf(rt, fileOf(p.file), { ...(str(p.node) ? { node: String(p.node) } : {}), ...(typeof p.scale === "number" ? { scale: p.scale } : {}) });
    return { data: Buffer.from(r.bytes).toString("base64"), vector: r.vector, pages: r.pages };
  },
  state: (rt) => ({ text: appState(mcpHost(rt)) }),

  design,
  stop: (_rt, p) => {
    if (str(p.file)) running.get(resolve(String(p.file)))?.abort();
    else for (const r of running.values()) r.abort();
    return {};
  },

  // The tools, as the shell calls them.
  "tool.list": () => Object.entries(TOOLS).map(([name, t]) => ({ name, description: (t as { description?: string }).description ?? "" })),
  "tool.call": async (rt, p) => {
    const c = await clientFor(rt, str(p.session));
    return c.callTool({ name: String(p.name), arguments: (p.args as Record<string, unknown>) ?? {} }, undefined, { timeout: 10 * 60_000 });
  },

  // MCP passed straight through, for `lemon mcp`: messages in with mcp.send, out as "mcp" notifications.
  "mcp.open": (rt, p) => {
    let session = "";
    session = link(rt, String(p.agent ?? ""), (line) => notify("mcp", { session, message: line }));
    return { session };
  },
  "mcp.send": (_rt, p) => {
    const l = links.get(String(p.session));
    if (!l) throw new Error("No such MCP session.");
    l.in.write(String(p.message).trim() + "\n");
    return {};
  },

  // Settings.
  models: async () => {
    const [claude, codex] = await Promise.allSettled([claudeModels(), codexModels()]);
    return {
      claude: claude.status === "fulfilled" ? claude.value : MODELS.filter((m) => m.provider === "claude"),
      claudeError: claude.status === "rejected" ? String((claude.reason as Error)?.message ?? claude.reason) : undefined,
      codex: codex.status === "fulfilled" ? codex.value : [],
      codexError: codex.status === "rejected" ? String((codex.reason as Error)?.message ?? codex.reason) : undefined,
      providers: config.listProviders(),
    };
  },
  "providers.list": () => config.listProviders(),
  "providers.key": (_rt, p) => (config.setProviderKey(String(p.id), String(p.key ?? "").trim()), {}),
  "providers.save": (_rt, p) => config.saveProvider(p.draft),
  "providers.remove": (_rt, p) => (config.removeProvider(String(p.id)), {}),
  "images.get": () => {
    const m = config.imageModel();
    return { baseUrl: m?.baseUrl ?? null, key: !!m };
  },
  "images.set": (_rt, p) => (config.setImageModel(str(p.baseUrl), typeof p.key === "string" ? p.key.trim() : undefined), {}),
  "servers.list": async (rt) => {
    const servers = config.personServers();
    return { servers, status: await rt.auth.status(servers) };
  },
  "servers.set": (_rt, p) => (config.setServers(p.servers as Record<string, Record<string, unknown>>), {}),
  "servers.signIn": async (rt, p) => {
    const s = config.personServers()[String(p.name)];
    if (typeof s?.url !== "string") throw new Error(`"${String(p.name)}" isn't a server on the web (only those sign in).`);
    await rt.auth.signIn(s.url);
    return {};
  },
  "servers.signOut": (rt, p) => {
    const s = config.personServers()[String(p.name)];
    if (typeof s?.url === "string") rt.auth.signOut(s.url);
    return {};
  },
  "codex.status": () => codexStatus(),
  "codex.login": () => codexSignIn((url) => openInBrowser(url)),

  // What comes with Lemon.
  library: () => ({
    designSystems: DESIGN_SYSTEMS.map(({ id, name, brief }) => ({ id, name, brief })),
    scripts: SCRIPTS,
    shaders: SHADERS.map(({ id, name, kind, example }) => ({ id, name, kind, example })),
  }),
  "library.add": (_rt, p) => {
    const f = fileOf(p.file);
    const id = String(p.id);
    if (p.kind === "shader") {
      const placed = placeLibraryShader(f.path, id);
      if ("error" in placed) throw new Error(placed.error);
      return placed;
    }
    const script = SCRIPTS.find((s) => s.id === id);
    const placed = placeLibraryScript(f.path, id);
    if (!script || "error" in placed) throw new Error("error" in placed ? placed.error : `There is no script "${id}".`);
    let right = 0;
    for (const n of docStore.toTree(f.doc).children) {
      const x = Number(n.props.x ?? 0) + Number(n.props.width ?? 0);
      if (Number.isFinite(x)) right = Math.max(right, x);
    }
    let node = "";
    f.doc.transact(() => {
      node = docStore.insert(f.doc, ROOT_ID, { type: "script", name: script.name, scriptUri: placed.uri, x: right ? right + 80 : 0, y: 0, width: script.width, height: script.height });
    });
    return { ...placed, node };
  },

  // `lemon serve`: listen where the app does, so the app's connector and `lemon shell --app` reach this.
  serve: (rt) => {
    stopServing ??= startMcpServer({ ...mcpHost(rt), log: (m) => (log(m), notify("log", { message: m })) });
    return {};
  },

  shutdown: async () => {
    stopServing?.();
    for (const r of running.values()) r.abort();
    for (const f of files.values()) f.close();
    files.clear();
    await closeBrowser();
    setTimeout(() => process.exit(0), 10);
    return {};
  },
};

// ---- The loop ------------------------------------------------------------------------------------------------------
const rt = runtime(log);
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg: { id?: number; method?: string; params?: Params };
  try {
    msg = JSON.parse(line) as typeof msg;
  } catch {
    return send({ error: { message: "That wasn't JSON." } });
  }
  const { id, method = "", params = {} } = msg;
  void (async () => {
    try {
      const fn = methods[method];
      if (!fn) throw new Error(`Unknown method "${method}".`);
      const result = await fn(await rt, params);
      if (id !== undefined) send({ id, result: result ?? {} });
    } catch (e) {
      if (id !== undefined) send({ id, error: { message: e instanceof Error ? e.message : String(e) } });
      else log(`${method}: ${e instanceof Error ? e.message : String(e)}`);
    }
  })();
});
process.stdin.on("end", () => void methods.shutdown!(undefined as never, {}));
// Ctrl+C is the CLI's to handle (it stops the agent first); a terminal sends it to this process too.
process.on("SIGINT", () => {});
process.on("SIGTERM", () => void methods.shutdown!(undefined as never, {}));
