// Window entry: connect to the document and engine, then render the editor.
import "./theme.css";
import { toast } from "sonner";
import { createRoot } from "react-dom/client";
import { PRODUCT } from "../product.js";
import type { TaggedEvent } from "../agent/team.js";
import { App } from "./App.js";
import { handleAgentEvent, loadHistory, sendPrompt } from "./agent/chat.js";
import { canvasState, highlight, setView, zoomToFit } from "./canvas/canvas.js";
import { boot, bridge, doc, edit, laidOut } from "./scene.js";
import { childIds, currentPage, pageIds, update } from "../doc/store.js";
import { hugeState } from "./huge.js";
import { showPage } from "./pages.js";
import { store, type Tab } from "./store.js";
import { applyTheme, setSetting } from "./settings.js";

document.title = PRODUCT.name;
if (new URLSearchParams(location.search).get("theme") === "light") setSetting("theme", "light");
applyTheme();
// Headless checks can preload the conversation history with ?history=<url>.
const historyUrl = new URLSearchParams(location.search).get("history");
if (historyUrl) {
  localStorage.setItem("agent-history", await (await fetch(historyUrl)).text());
  loadHistory();
}
// A huge file's first opening is a scan of all of it (minutes): what it has got to, until it opens.
const opening = document.createElement("div");
opening.style.cssText = "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font:13px system-ui;color:#888;pointer-events:none";
document.body.append(opening);
bridge.onOpening?.((what) => (opening.textContent = what));
await boot();
opening.remove();
const firstScene = await laidOut();
bridge.onAgentEvent(handleAgentEvent);
bridge.onHighlight((h) => highlight(h.ids, h.note, h.who));
// The host knows the selection, for outside agents (MCP get_app_state).
let sentSelection = store.get().selection;
bridge.selection(sentSelection);
store.subscribe(() => {
  const now = store.get().selection;
  if (now !== sentSelection) bridge.selection((sentSelection = now));
});

// Benchmarks drive the canvas from outside (over the DevTools protocol).
(window as unknown as { __lemon?: unknown }).__lemon = {
  setView,
  zoomToFit,
  canvasState,
  showPage,
  pages: () => ({ ids: pageIds(doc), current: currentPage(doc) }),
  // A huge file: what stands in for what isn't read, what is, and a change to one of its nodes.
  huge: () => ({ ...hugeState(), held: childIds(doc, currentPage(doc)).length }),
  rename: (id: string, name: string) => edit(() => update(doc, id, { name })),
};
// Headless checks set up a state from the address: ?view=x,y,zoom&select=id&tab=layers&chat=events.jsonl
const q = new URLSearchParams(location.search);
const initial = q.get("initial") ?? "Y";
createRoot(document.getElementById("root")!).render(<App initial={initial} />);
// What an import brought over (and what it couldn't), shown for a while. Not waited for: a big file's
// window works while the host is still making the whole document, and the notice comes after that.
void bridge.notice().then((notice) => {
  if (notice) toast(notice.title, { description: notice.details.join("\n"), duration: notice.details.length ? 30000 : 8000, closeButton: true, className: "whitespace-pre-line" });
});
// A file started from the Dashboard's prompt: the agent starts on it here, so the chat shows it.
const start = await bridge.startPrompt();
if (start) {
  if (start.model) store.set({ model: start.model, effort: start.effort });
  if (start.team) store.set({ team: start.team });
  if (start.cook) store.set({ cook: start.cook });
  sendPrompt(start.text, start.forAgent);
}
if (q.get("view")) {
  const [x, y, zoom] = q.get("view")!.split(",").map(Number);
  setView(x!, y!, zoom!);
}
if (q.get("select")) {
  // "@first" picks the first top-level frame, "@first-child" its first child (fixture ids are random).
  const want = q.get("select")!;
  const first = firstScene.tree.children[0];
  const id = want === "@first" ? first?.id : want === "@first-child" ? first?.children[0]?.id : want;
  store.set({ selection: id ? [id] : [] });
}
if (q.get("tab")) store.set({ tab: q.get("tab") as Tab });
if (q.get("settings")) store.set({ settingsOpen: true });
if (q.get("chat")) {
  const lines = (await (await fetch(q.get("chat")!)).text()).split("\n").filter(Boolean);
  for (const line of lines) {
    const e = JSON.parse(line) as TaggedEvent | { type: "user"; text: string };
    if (e.type === "user") {
      store.set((s) => ({ chat: [...s.chat, { kind: "user", text: e.text }] }));
      continue;
    }
    handleAgentEvent(e);
    // Fixture pictures are given by address rather than as bytes.
    if (e.type === "step-end") {
      const urls = (e.detail.pictures as unknown as { url?: string; width: number; height: number }[]).filter((p) => p.url);
      if (urls.length)
        store.set((s) => ({
          chat: s.chat.map((c) => (c.kind === "step" && c.index === e.step.index ? { ...c, pictures: urls as { url: string; width: number; height: number }[] } : c)),
        }));
    }
  }
  if (q.get("running") === null) store.set({ agentStatus: null });
}
requestAnimationFrame(() => requestAnimationFrame(() => document.body.setAttribute("data-ready", "1")));
