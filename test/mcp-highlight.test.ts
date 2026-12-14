// The MCP highlight tool: an outside agent points the person at elements, and the file's view is told.
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { serveAgent, type Editor, type McpHost } from "../src/main/mcp.js";
import { insert } from "../src/doc/store.js";
import { ROOT_ID } from "../src/doc/schema.js";

async function connect(editor: Editor, reveal?: McpHost["reveal"]): Promise<Client> {
  const host = { shown: () => editor, editors: () => [editor], open: () => undefined, log: () => {}, ...(reveal ? { reveal } : {}) } as unknown as McpHost;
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

function file(highlight?: Editor["highlight"]): { editor: Editor; id: string } {
  const doc = new Y.Doc();
  const id = insert(doc, ROOT_ID, { type: "frame", name: "Hero", width: 400, height: 200 } as never);
  const editor = { doc, path: "/tmp/x.pen", selection: [], pages: {} as Editor["pages"], ...(highlight ? { highlight } : {}) } as Editor;
  return { editor, id };
}

const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe("highlight", () => {
  it("shows the elements that are there, with the note and who asked", async () => {
    const shown = vi.fn();
    const { editor, id } = file(shown);
    const client = await connect(editor);
    const r = await client.callTool({ name: "highlight", arguments: { filePath: "/tmp/x.pen", nodeIds: [id, "gone"], note: "  Too tight  " } });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/Showing 1 element.*Not found: gone/);
    expect(shown).toHaveBeenCalledWith([id], "Too tight", "Claude Code");
  });

  it("brings the file's tab to the front before showing it", async () => {
    const order: string[] = [];
    const { editor, id } = file(() => order.push("highlight"));
    const client = await connect(editor, (e) => order.push(e === editor ? "reveal" : "other"));
    await client.callTool({ name: "highlight", arguments: { filePath: "/tmp/x.pen", nodeIds: [id] } });
    expect(order).toEqual(["reveal", "highlight"]);
  });

  it("is an error when none of the ids are in the file", async () => {
    const shown = vi.fn();
    const client = await connect(file(shown).editor);
    const r = await client.callTool({ name: "highlight", arguments: { filePath: "/tmp/x.pen", nodeIds: ["nope"] } });
    expect(r.isError).toBe(true);
    expect(shown).not.toHaveBeenCalled();
  });

  it("is an error when nothing can show the file", async () => {
    const { editor, id } = file();
    const client = await connect(editor);
    const r = await client.callTool({ name: "highlight", arguments: { filePath: "/tmp/x.pen", nodeIds: [id] } });
    expect(r.isError).toBe(true);
  });
});
