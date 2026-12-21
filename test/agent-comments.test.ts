// The app's own agents can answer the person's comments: the same comment tools outside agents get, each
// call with a card in the chat, and a reply goes in under the agent's name.
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { runAgent, type AgentEvent } from "../src/agent/agent.js";
import { addThread, commentsOf } from "../src/doc/comments.js";
import { insert } from "../src/doc/store.js";
import { ROOT_ID } from "../src/doc/schema.js";
import { setup } from "./helpers.js";

type Result = { content: { text: string }[]; isError?: boolean };
type Tool = { name: string; call: (input: unknown) => Promise<Result> };
const mock = vi.hoisted(() => ({ tools: [] as Tool[], results: [] as unknown[], calls: [] as [string, unknown][], allowed: [] as string[] }));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  // One turn that makes the test's calls in order, then answers.
  query: vi.fn(async function* (req: { options: { allowedTools: string[] } }) {
    mock.allowed = req.options.allowedTools;
    for (const [name, input] of mock.calls) mock.results.push(await mock.tools.find((t) => t.name === name)!.call(input));
    yield { type: "result", subtype: "success", is_error: false, result: "Done", duration_api_ms: 5, num_turns: 1, total_cost_usd: 0, modelUsage: {} };
  }),
  tool: (name: string, _d: unknown, _s: unknown, call: unknown) => ({ name, call }),
  createSdkMcpServer: (o: { tools: Tool[] }) => {
    mock.tools = o.tools;
    return {};
  },
}));

beforeEach(() => {
  mock.tools = [];
  mock.results = [];
});

async function run(calls: (doc: Y.Doc, thread: string) => [string, unknown][]) {
  const doc = new Y.Doc();
  const card = insert(doc, ROOT_ID, { type: "frame", name: "Card", width: 300, height: 200 } as never);
  const thread = addThread(doc, { node: card, x: 0, y: 0 }, { author: "Dana", at: 0, text: "Make it rounder" });
  mock.calls = calls(doc, thread);
  const events: AgentEvent[] = [];
  await runAgent({ ...(await setup()), doc, prompt: "Apply this feedback", name: "Pip", onEvent: (e) => events.push(e) });
  return { doc, thread, events, results: mock.results as Result[] };
}

const titles = (events: AgentEvent[], type: "step-start" | "step-end") =>
  events.flatMap((e) => (e.type === type ? [e.type === "step-start" ? e.title : e.step.title] : []));

describe("the agents' comment tools", () => {
  it("read the comments, reply under the agent's name and resolve, each with a card", async () => {
    const { doc, thread, events, results } = await run((_doc, t) => [
      ["get_comments", {}],
      ["reply_comment", { threadId: t, text: "Corner radius is 16 now.", resolve: true }],
    ]);
    expect(results[0]!.content[0]!.text).toContain(`Thread \`${thread}\` (open), on`);
    expect(results[1]!.content[0]!.text).toBe("Replied and resolved the thread.");
    const t = commentsOf(doc).get(thread)!;
    expect(t.resolved).toBe(true);
    expect(t.messages.at(-1)).toMatchObject({ author: "Pip", text: "Corner radius is 16 now." });
    expect(titles(events, "step-start")).toEqual(["Read the comments", "Replied and resolved a comment"]);
    expect(titles(events, "step-end")).toEqual(["Read the comments", "Replied and resolved a comment"]);
    expect(mock.allowed).toEqual(expect.arrayContaining(["mcp__lemon__get_comments", "mcp__lemon__reply_comment", "mcp__lemon__resolve_comment"]));
  });

  it("resolve threads, and say so when one isn't there", async () => {
    const { doc, thread, results } = await run((_doc, t) => [
      ["resolve_comment", { threadIds: [t] }],
      ["reply_comment", { threadId: "nope", text: "Hi" }],
    ]);
    expect(results[0]!.content[0]!.text).toBe("Resolved 1 thread.");
    expect(commentsOf(doc).get(thread)!.resolved).toBe(true);
    expect(results[1]!.isError).toBe(true);
  });
});
