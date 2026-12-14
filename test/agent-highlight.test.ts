// The app's own agents can point the person at elements: their highlight tool sends a "highlight"
// event with the ids it found (the window and the CLI preview go to them), and says which it didn't.
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { runAgent, type AgentEvent } from "../src/agent/agent.js";
import { nodesOf } from "../src/doc/store.js";
import { setup } from "./helpers.js";

type Tool = { name: string; call: (input: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }> };
const mock = vi.hoisted(() => ({ tools: [] as Tool[], results: [] as unknown[], input: {} as unknown, allowed: [] as string[] }));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  // One turn that calls the highlight tool with the test's input, then answers.
  query: vi.fn(async function* (req: { options: { allowedTools: string[] } }) {
    mock.allowed = req.options.allowedTools;
    const highlight = mock.tools.find((t) => t.name === "highlight")!;
    mock.results.push(await highlight.call(mock.input));
    yield { type: "result", subtype: "success", is_error: false, result: "Done", duration_api_ms: 5, num_turns: 1, total_cost_usd: 0, modelUsage: {} };
  }),
  tool: (name: string, _d: unknown, _s: unknown, call: unknown) => ({ name, call }),
  createSdkMcpServer: (o: { tools: Tool[] }) => { mock.tools = o.tools; return {}; },
}));

beforeEach(() => { mock.tools = []; mock.results = []; });

async function run(input: unknown) {
  mock.input = input;
  const doc = new Y.Doc();
  nodesOf(doc).set("card", new Y.Map());
  const events: AgentEvent[] = [];
  await runAgent({ ...(await setup()), doc, prompt: "Show me", onEvent: (e) => events.push(e) });
  return { events: events.filter((e) => e.type === "highlight"), result: mock.results[0] as { content: { text: string }[]; isError?: boolean } };
}

describe("the agents' highlight tool", () => {
  it("shows the ids it finds, with the note, and names the ones it doesn't", async () => {
    const { events, result } = await run({ nodeIds: ["card", "nope", "card"], note: "  Replace this photo " });
    expect(events).toEqual([{ type: "highlight", ids: ["card"], note: "Replace this photo" }]);
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("Not found: nope");
    expect(mock.allowed).toContain("mcp__lemon__highlight");
  });

  it("is an error when none are in the document", async () => {
    const { events, result } = await run({ nodeIds: ["nope"] });
    expect(events).toEqual([]);
    expect(result.isError).toBe(true);
  });
});
