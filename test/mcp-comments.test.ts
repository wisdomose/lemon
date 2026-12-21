// The MCP comment tools: an outside agent reads the person's comments, answers them and resolves them.
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { serveAgent, type Editor, type McpHost } from "../src/main/mcp.js";
import { insert } from "../src/doc/store.js";
import { ROOT_ID } from "../src/doc/schema.js";
import { addThread, commentsOf, setResolved } from "../src/doc/comments.js";

async function connect(editor: Editor): Promise<Client> {
  const host = { shown: () => editor, editors: () => [editor], open: () => undefined, log: () => {} } as unknown as McpHost;
  const input = new PassThrough();
  const output = new PassThrough();
  const end = serveAgent(host, { input, output, close: () => (input.end(), output.end()), onClose: (fn) => input.once("end", fn) }, "claudeCodeCLI");
  let deliver: ((m: JSONRPCMessage) => void) | undefined;
  createInterface({ input: output }).on("line", (line) => line.trim() && deliver?.(JSON.parse(line) as JSONRPCMessage));
  const transport: Transport = {
    async start() {
      deliver = (m) => transport.onmessage?.(m);
    },
    async send(m) {
      input.write(JSON.stringify(m) + "\n");
    },
    async close() {
      end();
    },
  };
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return client;
}

/** A file with a frame, a comment on it, a comment on the page and a resolved one. */
function file() {
  const doc = new Y.Doc();
  const card = insert(doc, ROOT_ID, { type: "frame", name: "Card", width: 300, height: 200 } as never);
  const onCard = addThread(doc, { node: card, x: 10, y: 20 }, { author: "Dana", at: Date.UTC(2026, 11, 18, 14, 2), text: "Make it rounder\nand softer" });
  const onPage = addThread(doc, { x: 400.4, y: 80 }, { author: "Dana", at: Date.UTC(2026, 11, 18, 14, 5), text: "Needs a footer" });
  const done = addThread(doc, { x: 0, y: 0 }, { author: "Dana", at: Date.UTC(2026, 11, 18, 14, 9), text: "Old note" });
  setResolved(doc, done, true);
  const editor = { doc, path: "/tmp/x.pen", selection: [], pages: { state: () => ({ url: null, pick: null }) } } as unknown as Editor;
  return { editor, doc, card, onCard, onPage, done };
}

const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe("get_comments", () => {
  it("lists the open threads, where each pin is and its messages", async () => {
    const { editor, card, onCard, onPage, done } = file();
    const client = await connect(editor);
    const r = await client.callTool({ name: "get_comments", arguments: {} });
    expect(r.isError).toBeFalsy();
    const t = text(r);
    expect(t).toContain("2 open, 1 resolved");
    expect(t).toContain(`Thread \`${onCard}\` (open), on \`${card}\` (frame) "Card"`);
    expect(t).toContain("- Dana, 2026-12-18 14:02: Make it rounder\n  and softer");
    expect(t).toContain(`Thread \`${onPage}\` (open), on the page at (400, 80)`);
    expect(t).not.toContain(done);
  });

  it("reads resolved or all threads when asked", async () => {
    const { editor, onCard, done } = file();
    const client = await connect(editor);
    const resolved = text(await client.callTool({ name: "get_comments", arguments: { status: "resolved" } }));
    expect(resolved).toContain(done);
    expect(resolved).not.toContain(onCard);
    const all = text(await client.callTool({ name: "get_comments", arguments: { status: "all" } }));
    expect(all).toContain(done);
    expect(all).toContain(onCard);
  });

  it("says when a pin's element is gone, and when there are none", async () => {
    const doc = new Y.Doc();
    addThread(doc, { node: "gone", x: 0, y: 0 }, { author: "Dana", at: 0, text: "Hm" });
    const client = await connect({ doc, path: "/tmp/x.pen", selection: [], pages: {} } as unknown as Editor);
    expect(text(await client.callTool({ name: "get_comments", arguments: {} }))).toContain("on `gone`, which is no longer in the file");
    expect(text(await client.callTool({ name: "get_comments", arguments: { status: "resolved" } }))).toContain("No resolved comments in this file.");
  });
});

describe("reply_comment", () => {
  it("adds the reply under the agent's name", async () => {
    const { editor, doc, onCard } = file();
    const client = await connect(editor);
    const r = await client.callTool({ name: "reply_comment", arguments: { threadId: onCard, text: "  Corner radius is 16 now  " } });
    expect(text(r)).toBe("Replied.");
    const t = commentsOf(doc).get(onCard)!;
    expect(t.messages.at(-1)).toMatchObject({ author: "Claude Code", text: "Corner radius is 16 now" });
    expect(t.resolved).toBe(false);
  });

  it("resolves the thread too when asked", async () => {
    const { editor, doc, onPage } = file();
    const client = await connect(editor);
    const r = await client.callTool({ name: "reply_comment", arguments: { threadId: onPage, text: "Added one", resolve: true } });
    expect(text(r)).toBe("Replied and resolved the thread.");
    expect(commentsOf(doc).get(onPage)!.resolved).toBe(true);
  });

  it("is an error for a thread that isn't there, or an empty reply", async () => {
    const { editor, onCard } = file();
    const client = await connect(editor);
    expect((await client.callTool({ name: "reply_comment", arguments: { threadId: "nope", text: "Hi" } })).isError).toBe(true);
    expect((await client.callTool({ name: "reply_comment", arguments: { threadId: onCard, text: "   " } })).isError).toBe(true);
  });
});

describe("resolve_comment", () => {
  it("resolves the threads that are there and names the ones that aren't", async () => {
    const { editor, doc, onCard, onPage } = file();
    const client = await connect(editor);
    const r = await client.callTool({ name: "resolve_comment", arguments: { threadIds: [onCard, onPage, "nope"] } });
    expect(text(r)).toBe("Resolved 2 threads. Not found: nope.");
    expect(commentsOf(doc).get(onCard)!.resolved).toBe(true);
    expect(commentsOf(doc).get(onPage)!.resolved).toBe(true);
  });

  it("reopens them when asked", async () => {
    const { editor, doc, done } = file();
    const client = await connect(editor);
    expect(text(await client.callTool({ name: "resolve_comment", arguments: { threadIds: [done], reopen: true } }))).toBe("Reopened 1 thread.");
    expect(commentsOf(doc).get(done)!.resolved).toBe(false);
  });

  it("is an error when none of the threads are there", async () => {
    const client = await connect(file().editor);
    expect((await client.callTool({ name: "resolve_comment", arguments: { threadIds: ["nope"] } })).isError).toBe(true);
  });
});

describe("get_app_state", () => {
  it("counts the comments", async () => {
    const client = await connect(file().editor);
    expect(text(await client.callTool({ name: "get_app_state", arguments: {} }))).toContain("- Comments: 2 open, 1 resolved (read them with get_comments)");
  });
});
