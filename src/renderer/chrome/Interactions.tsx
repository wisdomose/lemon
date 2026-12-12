// The Properties panel's Interactions: a node's prototype links (prototype.ts), one card each. A link
// says when (on click, or after a delay on a frame), what (go to a frame, go back, open a link) and
// how it animates. The canvas's link handle makes "on click → go to" links by dragging onto a frame.
import { Minus, MousePointerClick, Plus, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import type { Interaction, Transition, TreeNode } from "../../doc/schema.js";
import { interactionsOf, newLink, screenOf, setInteractions } from "../prototype.js";
import { currentScene } from "../scene.js";
import { Dropdown, FIELD, NumberField, Section } from "./panel-parts.js";
import { cx } from "../ui/kit.js";

const TRANSITIONS: { value: Transition; label: string }[] = [
  { value: "instant", label: "Instant" },
  { value: "dissolve", label: "Dissolve" },
  { value: "slide-left", label: "Slide in ←" },
  { value: "slide-right", label: "Slide in →" },
  { value: "slide-up", label: "Slide in ↑" },
  { value: "slide-down", label: "Slide in ↓" },
  { value: "push-left", label: "Push ←" },
  { value: "push-right", label: "Push →" },
  { value: "push-up", label: "Push ↑" },
  { value: "push-down", label: "Push ↓" },
];

export function InteractionsSection({ node }: { node: TreeNode }) {
  const tree = currentScene()?.tree;
  if (!tree) return null;
  const list = interactionsOf(node);
  const own = screenOf(tree, node.id)?.id;
  const frames = tree.children.filter((f) => f.type === "frame" && f.id !== own);
  const change = (i: number, patch: Partial<Interaction>) => setInteractions(node.id, list.map((l, j) => (j === i ? tidy({ ...l, ...patch }) : l)));
  return (
    <Section
      title="Interactions"
      action={
        <button type="button" aria-label="Add interaction" className="hover:text-foreground" onClick={() => setInteractions(node.id, [...list, newLink(frames[0]?.id)])}>
          <Plus size={16} strokeWidth={1.5} />
        </button>
      }
    >
      {list.length === 0 && <p className="text-[10px] leading-4 text-muted-foreground">Drag the blue + beside the selection onto a frame to link them, then press Ctrl ↵ to try it.</p>}
      {list.map((link, i) => (
        <div key={i} data-interaction={i} className="space-y-[6px] rounded-md border border-line p-[6px]">
          <div className="flex items-center gap-[6px] [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1">
            <Dropdown
              value={link.trigger}
              onChange={(trigger) => change(i, { trigger, delay: trigger === "delay" ? (link.delay ?? 800) : undefined })}
              options={[
                { value: "click", label: "On click", icon: <MousePointerClick size={12} strokeWidth={1.5} /> },
                { value: "delay", label: "After delay", icon: <Timer size={12} strokeWidth={1.5} /> },
              ]}
            />
            {link.trigger === "delay" && <NumberField lead="" title="Delay" suffix="ms" className="w-[84px] shrink-0" value={link.delay ?? 800} onCommit={(delay) => change(i, { delay: Math.max(0, Math.round(delay)) })} />}
            <button type="button" aria-label="Remove interaction" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => setInteractions(node.id, list.filter((_, j) => j !== i))}>
              <Minus size={16} strokeWidth={1.5} />
            </button>
          </div>
          <Dropdown
            value={link.action}
            onChange={(action) => change(i, { action, destination: action === "navigate" ? (link.destination ?? frames[0]?.id) : undefined, url: action === "url" ? (link.url ?? "") : undefined })}
            options={[
              { value: "navigate", label: "Navigate to" },
              { value: "back", label: "Back" },
              { value: "url", label: "Open link" },
            ]}
          />
          {link.action === "navigate" && (
            <Dropdown
              value={link.destination ?? ""}
              onChange={(destination) => change(i, { destination })}
              options={[
                ...frames.map((f) => ({ value: f.id, label: f.props.name || "Frame" })),
                ...(link.destination && !frames.some((f) => f.id === link.destination) ? [{ value: link.destination, label: "Missing frame", disabled: true }] : []),
                ...(!frames.length ? [{ value: "", label: "No other frames", disabled: true }] : []),
              ]}
            />
          )}
          {link.action === "url" && <UrlField value={link.url ?? ""} onSet={(url) => change(i, { url })} />}
          {link.action !== "url" && (
            <div className="flex items-center gap-[6px] [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1">
              <Dropdown value={link.transition ?? "instant"} onChange={(transition) => change(i, { transition })} options={TRANSITIONS} />
              {(link.transition ?? "instant") !== "instant" && (
                <NumberField lead="" title="Duration" suffix="ms" className="w-[84px] shrink-0" value={link.duration ?? 300} onCommit={(duration) => change(i, { duration: Math.max(0, Math.round(duration)) })} />
              )}
            </div>
          )}
        </div>
      ))}
    </Section>
  );
}

/** Leaves out what a link no longer uses, so the file keeps only what matters. */
function tidy(l: Interaction): Interaction {
  const out: Interaction = { trigger: l.trigger, action: l.action };
  if (l.trigger === "delay") out.delay = l.delay ?? 800;
  if (l.action === "navigate" && l.destination) out.destination = l.destination;
  if (l.action === "url") out.url = l.url ?? "";
  if (l.action !== "url") {
    out.transition = l.transition ?? "instant";
    if (out.transition !== "instant") out.duration = l.duration ?? 300;
  }
  return out;
}

function UrlField({ value, onSet }: { value: string; onSet: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className={cx(FIELD, "w-full focus-within:ring-1 focus-within:ring-[#3b82f6] hover:ring-1 hover:ring-input")}>
      <input
        value={text}
        placeholder="https://…"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== value && onSet(text.trim())}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}
