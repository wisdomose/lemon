// The app's MCP server, as Pen's: outside agents (Claude Code, Codex, Claude Desktop…) design in the
// open files through the same tools the app's own agents use. They start the connector
// (mcp/connector.ts), which reaches this server over a local pipe (mcp/pipe.ts); each connection is
// one agent, named by the connector's first line.
import { existsSync, rmSync } from "node:fs";
import { createServer, type Server as NetServer } from "node:net";
import type { Readable, Writable } from "node:stream";
import { resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PRODUCT } from "../product.js";
import type { Engine } from "../engine.js";
import type { Sandbox, Globals } from "../sandbox/sandbox.js";
import { AgentChange, PersonEdits } from "../doc/live.js";
import { nodesOf, toTree } from "../doc/store.js";
import { commentsOf, reply, setResolved, threads, type CommentThread } from "../doc/comments.js";
import { inProcess, type ScriptRuns } from "../agent/runs.js";
import { AgentPlaceholders, placeholderIds } from "../agent/placeholders.js";
import { FailedScripts } from "../agent/patches.js";
import { notRun, summarise } from "../agent/agent.js";
import { runBrowser, browserSchema } from "../agent/browser-tool.js";
import { INSTRUCTIONS, TOOLS } from "../mcp/tools.js";
import { answerLocally } from "../mcp/content.js";
import { pipePath, type Hello } from "../mcp/pipe.js";
import type * as Y from "yjs";
import type { PageDriver } from "../agent/browser-tool.js";
import type { Focus } from "../agent/execute.js";
import type { PickInfo } from "./browser-pages.js";
import { EXT } from "./pen-files.js";

/**
 * An open design file as the MCP server needs it: a file tab in the app (main/editor.ts), or a file
 * the headless CLI has open (cli/session.ts).
 */
export interface Editor {
  readonly doc: Y.Doc;
  path: string | null;
  /** The canvas's selected node ids (none headless). */
  selection: string[];
  /** Settles once the file is read in (an app tab reads it in the background); none when it already is. */
  readonly ready?: Promise<void>;
  /** The file's browser pages: its browser nodes' and the integrated browser's. */
  readonly pages: PageDriver & { state(): { url: string | null; pick: PickInfo | null } };
  /** Shows the person these nodes (the highlight tool): the view moves to them and outlines them. */
  highlight?(ids: string[], note: string | undefined, who: string): void;
  /** An outside agent ran a script here (for a live view to follow it). */
  worked?(who: string, step: AgentStep): void;
}

/** One script an outside agent ran, as a live view needs it. */
export interface AgentStep {
  title: string;
  ok: boolean;
  /** Where it last worked. */
  focus?: Focus;
  /** Top-level frames it changed. */
  frames: string[];
}

export interface McpHost {
  engine: Engine;
  sandbox: Sandbox;
  /** Where scripts run (a utility process in the app; in this process when not given). */
  runs?: ScriptRuns;
  /** The file tab shown, if any. */
  shown(): Editor | undefined;
  /** Every open file tab. */
  editors(): Editor[];
  /** Opens `path` in a tab (or shows its tab). */
  open(path: string): Editor | undefined;
  /** Brings the file's tab to the front (to show the person what an agent points at). */
  reveal?(editor: Editor): void;
  log(msg: string): void;
}

/** The agents the connector is started for (its --agent flag), by the names they are shown under. */
export const AGENT_NAMES: Record<string, string> = {
  claudeCodeCLI: "Claude Code",
  codexCLI: "Codex",
  geminiCLI: "Gemini",
  antigravity: "Antigravity",
  openCodeCLI: "OpenCode",
  kiroCLI: "Kiro",
  claudeDesktop: "Claude",
};

/** What one agent has going in one document: its failed scripts, its globals and its steps. */
interface Session {
  failed: FailedScripts;
  globals: Globals;
  steps: number;
  personEdits: PersonEdits;
  /** The frames it marked as being built ("Generating") and hasn't finished. */
  placeholders: AgentPlaceholders;
}

/**
 * An agent quiet this long is taken to have stopped: frames it left "Generating" are turned off, since
 * the canvas draws their sheen for as long as they are on. Should it carry on, they just don't shimmer.
 */
export const QUIET_MS = 2 * 60_000;

const sameFile = (a: string, b: string) => {
  const [x, y] = [resolve(a), resolve(b)];
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/** When a comment was written, to the minute (UTC). */
const when = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/** The Markdown get_comments answers with: each thread, where its pin is and its messages. */
export function commentsText(doc: Y.Doc, status: "open" | "resolved" | "all"): string {
  const all = threads(doc);
  const open = all.filter((t) => !t.resolved).length;
  const list = all.filter((t) => status === "all" || t.resolved === (status === "resolved"));
  const head = `# Comments (${open} open, ${all.length - open} resolved)`;
  if (!list.length) return `${head}\n\nNo ${status === "all" ? "" : `${status} `}comments in this file.`;
  const nodes = nodesOf(doc);
  const where = (t: CommentThread) => {
    if (!t.node) return `on the page at (${Math.round(t.x)}, ${Math.round(t.y)})`;
    const n = nodes.get(t.node);
    return n ? `on \`${t.node}\` (${n.get("type")}) "${n.get("name") ?? n.get("type")}"` : `on \`${t.node}\`, which is no longer in the file`;
  };
  const blocks = list.map((t) =>
    [
      `## Thread \`${t.id}\` (${t.resolved ? "resolved" : "open"}), ${where(t)}`,
      ...t.messages.map((m) => `- ${m.author}, ${when(m.at)}: ${m.text.replace(/\n/g, "\n  ")}`),
    ].join("\n"),
  );
  return [head, ...blocks].join("\n\n");
}

/** The Markdown get_app_state answers with (as Pen's). */
export async function appState(host: McpHost): Promise<string> {
  const editor = host.shown();
  const lines = ["# Current App State", "", "Use your best judgement based on the app state whether the user task relates to the canvas, the browser or both.", "", "## Canvas Editor", ""];
  if (!editor) {
    lines.push("- Currently active canvas editor: none (Home is shown)");
    const open = host.editors().filter((e) => e.path);
    lines.push(`- Open files: ${open.length ? open.map((e) => `\`${e.path}\``).join(", ") : "none"}`);
  } else {
    await editor.ready;
    const nodes = nodesOf(editor.doc);
    const label = (id: string) => {
      const n = nodes.get(id);
      return n ? `\`${id}\` (${n.get("type")}): ${n.get("name") ?? n.get("type")}` : `\`${id}\``;
    };
    const top = toTree(editor.doc).children;
    const components = [...nodes].filter(([, n]) => n.get("reusable") === true).map(([id]) => id);
    lines.push(
      `- Currently active canvas editor: ${editor.path ? `\`${editor.path}\`` : `a new file, not saved yet (pass "" as filePath)`}`,
      `- Selected nodes: ${editor.selection.length ? editor.selection.map(label).join(", ") : "No nodes are selected"}`,
      `- Top-level nodes: ${top.length ? top.map((n) => label(n.id)).join(", ") : "The canvas is empty"}`,
      `- Reusable components: ${components.length ? components.map(label).join(", ") : "No reusable components found"}`,
    );
    const all = [...commentsOf(editor.doc).values()];
    const open = all.filter((t) => !t.resolved).length;
    lines.push(`- Comments: ${all.length ? `${open} open, ${all.length - open} resolved (read them with get_comments)` : "none"}`);
  }
  lines.push("", "## Integrated Browser", "");
  const side = editor?.pages.state();
  const pick = side?.pick;
  const path = pick ? pick.crumbs.slice(0, pick.index + 1).map((c) => [c.tag, ...c.classes].join(".")).join(" > ") : undefined;
  const browserNodes = editor ? [...nodesOf(editor.doc)].filter(([, n]) => n.get("type") === "browser") : [];
  lines.push(
    `- Currently loaded URL: \`${side?.url ?? "no URL loaded in the browser"}\``,
    `- Selected element path in the browser: ${path ? `\`${path}\`` : "no element selected in the browser"}`,
    browserNodes.length
      ? `- Browser nodes on the canvas (type "browser"), driven by passing their node id as the browser tool's "nodeId": ${browserNodes.map(([id, n]) => `\`${id}\` "${n.get("name") ?? "Browser"}" at ${n.get("url") || "no address"}`).join(", ")}`
      : `- Browser nodes on the canvas (type "browser") are driven by passing their node id as the browser tool's "nodeId".`,
  );
  return lines.join("\n");
}

/** Starts listening; returns a function that stops. */
export function startMcpServer(host: McpHost): () => void {
  const path = pipePath(PRODUCT.slug);
  // A socket file left by an app that didn't close cleanly would refuse the new one (not on Windows).
  if (process.platform !== "win32" && existsSync(path)) rmSync(path);
  const connections = new Set<() => void>();
  const server: NetServer = createServer((socket) => {
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const nl = head.indexOf(0x0a);
      if (nl < 0) return;
      socket.off("data", onData);
      let hello: Hello;
      try {
        hello = JSON.parse(head.subarray(0, nl).toString("utf8")) as Hello;
      } catch {
        socket.destroy();
        return;
      }
      if (nl + 1 < head.length) socket.unshift(head.subarray(nl + 1));
      const end = serveAgent(host, { input: socket, output: socket, close: () => socket.destroy(), onClose: (fn) => socket.once("close", fn) }, hello.agent);
      connections.add(end);
      socket.once("close", () => connections.delete(end));
    };
    socket.on("data", onData);
    socket.on("error", () => {});
  });
  server.on("error", (e) => host.log(`mcp server: ${e.message}`));
  server.listen(path, () => host.log(`mcp server on ${path}`));
  return () => {
    for (const end of connections) end();
    server.close();
  };
}

/** Where one agent's MCP messages come and go: a connector's pipe, or the CLI's stdin and stdout. */
export interface AgentLink {
  input: Readable;
  output: Writable;
  close(): void;
  onClose(fn: () => void): void;
}

/** Serves one agent (named by its connector's --agent id) over `link`; returns a function that ends it. */
export function serveAgent(host: McpHost, link: AgentLink, agentId: string): () => void {
  const agent = AGENT_NAMES[agentId] ?? (agentId || "Agent");
  host.log(`mcp: ${agent} connected`);
  const sessions = new Map<Editor, Session>();
  const sessionOf = (editor: Editor): Session => {
    let s = sessions.get(editor);
    if (!s) sessions.set(editor, (s = { failed: new FailedScripts(), globals: {}, steps: 0, personEdits: new PersonEdits(editor.doc), placeholders: new AgentPlaceholders() }));
    return s;
  };
  /** Turns off the frames this agent left "Generating", in every document it worked in. */
  const finishPlaceholders = (why: string) => {
    for (const [editor, s] of sessions) {
      const ids = s.placeholders.clear(editor.doc, new AgentChange(agent, ++s.steps));
      if (ids.length) host.log(`mcp: ${agent} ${why}: turned off placeholder on ${ids.join(", ")}`);
    }
  };
  let quiet: ReturnType<typeof setTimeout> | undefined;
  /** One of the agent's calls: what it does to placeholders is noted, and the quiet clock starts again. */
  const call = async <T>(editor: Editor, s: Session, run: () => Promise<T>): Promise<T> => {
    clearTimeout(quiet);
    const before = placeholderIds(editor.doc);
    try {
      return await run();
    } finally {
      s.placeholders.track(editor.doc, before);
      if ([...sessions.values()].some((x) => x.placeholders.size)) quiet = setTimeout(() => finishPlaceholders("went quiet"), QUIET_MS);
    }
  };
  /** The tab for `filePath`: an open one, else the file opened now; "" is the tab shown. */
  const editorFor = async (filePath: string | undefined): Promise<Editor> => {
    let editor: Editor;
    if (!filePath) {
      const shown = host.shown();
      if (!shown) throw new Error(`No file is shown in ${PRODUCT.name}. Pass the filePath of a .pen file.`);
      editor = shown;
    } else {
      const open = host.editors().find((e) => e.path && sameFile(e.path, filePath));
      if (open) {
        editor = open;
      } else {
        if (!filePath.toLowerCase().endsWith(EXT)) throw new Error(`"${filePath}" isn't a ${EXT} file.`);
        if (!existsSync(filePath)) throw new Error(`There is no file at "${filePath}".`);
        const opened = host.open(resolve(filePath));
        if (!opened) throw new Error(`${PRODUCT.name} couldn't open "${filePath}".`);
        editor = opened;
      }
    }
    await editor.ready;
    return editor;
  };
  const failure = (e: unknown) => ({ content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }], isError: true });

  const mcp = new McpServer({ name: PRODUCT.slug, version: "0.0.1" }, { instructions: INSTRUCTIONS });

  mcp.registerTool("read_skill", TOOLS.read_skill, async (args) => answerLocally("read_skill", args)!);
  mcp.registerTool("get_style", TOOLS.get_style, async (args) => answerLocally("get_style", args)!);
  mcp.registerTool("get_app_state", TOOLS.get_app_state, async () => {
    try {
      return { content: [{ type: "text", text: await appState(host) }] };
    } catch (e) {
      return failure(e);
    }
  });

  mcp.registerTool(
    "execute",
    TOOLS.execute,
    async ({ input, editId, edits, filePath, description }) => {
      let editor: Editor;
      try {
        editor = await editorFor(filePath);
      } catch (e) {
        return failure(e);
      }
      const s = sessionOf(editor);
      const origin = new AgentChange(agent, ++s.steps);
      let script = input ?? "";
      let problem: string | undefined;
      try {
        if (editId) script = s.failed.patch(editId, edits ?? []);
        else if (!input) problem = "Send `input`, or `edits` with the `editId` of a failed snippet.";
      } catch (e) {
        problem = (e as Error).message;
      }
      const r = problem
        ? notRun(problem, s.globals)
        : await call(editor, s, () => (host.runs ?? inProcess(host.engine, host.sandbox)).execute(editor.doc, script, origin, s.personEdits.peek(), s.globals));
      let failedId: string | undefined;
      if (r.ok) {
        s.globals = r.globals;
        if (editId) s.failed.done(editId);
      } else if (r.timings.attempts) failedId = s.failed.keep(script, editId);
      else failedId = editId;
      s.personEdits.take();
      if (!problem) editor.worked?.(agent, { title: description?.trim() || (editId ? "Fix the last script" : "Run a script"), ok: r.ok, ...(r.focus ? { focus: r.focus } : {}), frames: r.frames });
      return {
        content: [
          { type: "text" as const, text: summarise(r, failedId) },
          ...r.pictures.map((p) => ({ type: "image" as const, data: Buffer.from(p.png).toString("base64"), mimeType: "image/png" })),
        ],
        ...(r.ok ? {} : { isError: true }),
      };
    },
  );

  mcp.registerTool("highlight", TOOLS.highlight, async ({ nodeIds, note, filePath }) => {
    let editor: Editor;
    try {
      editor = await editorFor(filePath);
    } catch (e) {
      return failure(e);
    }
    const known = new Set(nodesOf(editor.doc).keys());
    const found = nodeIds.filter((id) => known.has(id));
    const missing = nodeIds.filter((id) => !known.has(id));
    if (!found.length) return { content: [{ type: "text" as const, text: `None of these ids are in the file: ${missing.join(", ")}.` }], isError: true };
    if (!editor.highlight) return { content: [{ type: "text" as const, text: "Nothing is showing this file, so there is no one to show it to." }], isError: true };
    // The person sees it where they are looking: its tab comes to the front first.
    host.reveal?.(editor);
    editor.highlight(found, note?.trim() || undefined, agent);
    return { content: [{ type: "text" as const, text: `Showing ${found.length} element${found.length === 1 ? "" : "s"} to the person.${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}` }] };
  });

  mcp.registerTool("get_comments", TOOLS.get_comments, async ({ status, filePath }) => {
    try {
      const editor = await editorFor(filePath);
      return { content: [{ type: "text" as const, text: commentsText(editor.doc, status ?? "open") }] };
    } catch (e) {
      return failure(e);
    }
  });

  mcp.registerTool("reply_comment", TOOLS.reply_comment, async ({ threadId, text, resolve: close, filePath }) => {
    let editor: Editor;
    try {
      editor = await editorFor(filePath);
    } catch (e) {
      return failure(e);
    }
    const message = text.trim();
    if (!message) return failure(new Error("The reply is empty."));
    if (!commentsOf(editor.doc).has(threadId)) return failure(new Error(`There is no comment thread "${threadId}" in this file. get_comments lists the ids.`));
    const s = sessionOf(editor);
    editor.doc.transact(() => {
      reply(editor.doc, threadId, { author: agent, at: Date.now(), text: message });
      if (close) setResolved(editor.doc, threadId, true);
    }, new AgentChange(agent, ++s.steps));
    return { content: [{ type: "text" as const, text: close ? "Replied and resolved the thread." : "Replied." }] };
  });

  mcp.registerTool("resolve_comment", TOOLS.resolve_comment, async ({ threadIds, reopen, filePath }) => {
    let editor: Editor;
    try {
      editor = await editorFor(filePath);
    } catch (e) {
      return failure(e);
    }
    const map = commentsOf(editor.doc);
    const found = threadIds.filter((id) => map.has(id));
    const missing = threadIds.filter((id) => !map.has(id));
    if (!found.length) return failure(new Error(`None of these threads are in the file: ${missing.join(", ")}. get_comments lists the ids.`));
    const s = sessionOf(editor);
    editor.doc.transact(() => {
      for (const id of found) setResolved(editor.doc, id, !reopen);
    }, new AgentChange(agent, ++s.steps));
    const n = `${found.length} thread${found.length === 1 ? "" : "s"}`;
    return { content: [{ type: "text" as const, text: `${reopen ? "Reopened" : "Resolved"} ${n}.${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}` }] };
  });

  mcp.registerTool(
    "browser",
    TOOLS.browser,
    async ({ filePath, ...input }) => {
      let editor: Editor;
      try {
        editor = await editorFor(filePath);
      } catch (e) {
        return failure(e);
      }
      const s = sessionOf(editor);
      const r = await call(editor, s, () => runBrowser(browserSchema.parse(input), { pages: editor.pages, doc: editor.doc, engine: host.engine, origin: new AgentChange(agent, ++s.steps) }));
      s.personEdits.take();
      return { content: r.content, ...(r.ok ? {} : { isError: true }) };
    },
  );

  const transport = new StdioServerTransport(link.input, link.output);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(quiet);
    finishPlaceholders("disconnected");
    for (const s of sessions.values()) s.personEdits.dispose();
    sessions.clear();
    void mcp.close().catch(() => {});
    link.close();
  };
  link.onClose(() => {
    host.log(`mcp: ${agent} disconnected`);
    end();
  });
  mcp.connect(transport).catch((e: unknown) => (host.log(`mcp: ${agent}: ${e instanceof Error ? e.message : String(e)}`), end()));
  return end;
}
