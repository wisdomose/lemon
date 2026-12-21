// Code mode's panel: the selection as HTML (Tailwind or CSS), read-only, with line numbers, a copy
// button and, at its foot, Export HTML and a hand-off to the agent.
import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, MousePointerClick } from "lucide-react";
import { currentScene } from "../scene.js";
import { store, useEditor } from "../store.js";
import { IconButton, Island, Tip, cx } from "../ui/kit.js";
import { copyAsHtml, exportHtml, selectionHtml } from "../copyAs.js";
import { sendPrompt } from "../agent/chat.js";
import { useRightInset } from "./BrowserSidebar.js";

/** Its width, for the agent's dock to keep clear of. */
export const CODE_PANEL_WIDTH = 540;

const STYLES = [
  { value: "tailwind", label: "Tailwind" },
  { value: "css", label: "CSS" },
] as const;

export function CodePanel() {
  const right = useRightInset();
  const selection = useEditor((s) => s.selection);
  const style = useEditor((s) => s.codeStyle);
  const version = useEditor((s) => s.docVersion);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    void selectionHtml(style).then((html) => live && setCode(html));
    return () => {
      live = false;
    };
  }, [selection, style, version]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const tree = currentScene()?.index.byId;
  const nodes = tree ? selection.map((id) => tree.get(id)).filter((n) => !!n) : [];
  const name = nodes.length > 1 ? `${nodes.length} layers` : nodes[0] ? String(nodes[0].props.name ?? nodes[0].type) : null;
  const toApp = () => {
    const refs = nodes.map((n) => `<ref id="${n.id}" type="${n.type}">${String(n.props.name ?? n.type)}</ref>`).join(" ");
    sendPrompt(`Turn ${name} into an app`, `Build ${refs} as a working React + Tailwind app, with its screens wired together.`);
    store.set({ threadOpen: true });
  };
  const lines = code?.split("\n") ?? [];
  return (
    <Island data-code-panel className="absolute top-[60px] bottom-[10px] flex flex-col overflow-hidden" style={{ right, width: CODE_PANEL_WIDTH }}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline2 pr-2 pl-3">
        <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">{name ?? "Code"}</span>
        <span className="flex-1" />
        <div role="radiogroup" aria-label="Code style" className="flex gap-0.5 rounded-[6px] bg-island2 p-[2px]">
          {STYLES.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={style === o.value}
              onClick={() => store.set({ codeStyle: o.value })}
              className={cx(
                "flex h-[22px] items-center rounded-[4px] px-2 font-mono text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-select",
                style === o.value ? "bg-island3 text-foreground" : "text-ink3 hover:text-foreground",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <Tip label={copied ? "Copied" : "Copy code"}>
          <IconButton
            icon={copied ? Check : Copy}
            aria-label="Copy code"
            disabled={!code}
            onClick={() => void copyAsHtml(style).then(() => setCopied(true))}
          />
        </Tip>
      </div>
      {code ? (
        <pre className="chat-select min-h-0 flex-1 overflow-auto py-2.5 font-mono text-[11.5px] leading-5">
          {lines.map((line, i) => (
            <div key={i} className="flex px-3 hover:bg-hover">
              <span className="w-7 shrink-0 text-right text-[11px] text-ink3 select-none">{i + 1}</span>
              <span className="pl-3 whitespace-pre">{highlight(line)}</span>
            </div>
          ))}
        </pre>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-ink3">
          <MousePointerClick size={20} strokeWidth={1.5} />
          <span className="text-[12.5px]">Select a layer to see its code.</span>
        </div>
      )}
      <div className="flex shrink-0 flex-col gap-2 border-t border-hairline2 p-3">
        <p className="text-[11.5px] text-ink3">Read-only: edits happen on the canvas.</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!code}
            onClick={() => void exportHtml(style)}
            className="flex h-7 items-center rounded-[6px] border border-hairline bg-island2 px-3 text-[12.5px] font-semibold text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-select disabled:opacity-50"
          >
            Export HTML…
          </button>
          <button
            type="button"
            disabled={!code}
            onClick={toApp}
            className="flex h-7 items-center rounded-[6px] bg-primary px-3 text-[12.5px] font-semibold text-primary-foreground outline-none hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-select disabled:opacity-50"
          >
            Turn it into an app
          </button>
        </div>
      </div>
    </Island>
  );
}

/** One line of HTML or CSS, coloured: tags in ink, attribute names dim, quoted values in green. */
function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(<\/?[\w-]+|\/?>)|(\s[\w:@-]+=)|("[^"]*")|([\w-]+(?=:\s))/g;
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > last) out.push(<span key={last} className="text-ink2">{line.slice(last, m.index)}</span>);
    const cls = m[1] ? "text-foreground" : m[2] ? "text-ink3" : m[3] ? "text-ok" : "text-ink3";
    out.push(
      <span key={m.index} className={cls}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(<span key={last} className="text-ink2">{line.slice(last)}</span>);
  return out;
}
