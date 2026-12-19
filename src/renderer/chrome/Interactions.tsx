// The Properties panel's Prototype section: how a frame scrolls in Present (a top-level frame's
// viewport, a layer fixed while it scrolls) and a node's links (doc/prototype.ts), one card each. A
// link says when (on click, on hover, after a delay), what (go to a frame, open an overlay, swap in
// another node, close an overlay, go back, open a link, set a variable), how it animates and, if it
// is to run only sometimes, the value a variable must have. The canvas's link handle
// makes "on click → go to" links by dragging onto a frame.
import { Minus, MousePointer2, MousePointerClick, Plus, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { type Interaction, type OverlayPosition, type Transition, type TreeNode, type VariableType, type VariableValue } from "../../doc/schema.js";
import * as docStore from "../../doc/store.js";
import { mainComponents } from "../components.js";
import { LEADS, interactionsOf, newLink, screenOf, setInteractions, viewportOf } from "../prototype.js";
import { flowsOf } from "../../doc/prototype.js";
import { currentScene, doc } from "../scene.js";
import { Check2, Dropdown, FIELD, NumberField, Section, set } from "./panel-parts.js";
import { cx } from "../ui/kit.js";

const TRANSITIONS: { value: Transition; label: string }[] = [
  { value: "instant", label: "Instant" },
  { value: "dissolve", label: "Dissolve" },
  { value: "smart-animate", label: "Smart animate" },
  { value: "slide-left", label: "Slide in ←" },
  { value: "slide-right", label: "Slide in →" },
  { value: "slide-up", label: "Slide in ↑" },
  { value: "slide-down", label: "Slide in ↓" },
  { value: "push-left", label: "Push ←" },
  { value: "push-right", label: "Push →" },
  { value: "push-up", label: "Push ↑" },
  { value: "push-down", label: "Push ↓" },
];
/** The links that move with a transition. */
const ANIMATED = new Set<Interaction["action"]>(["navigate", "back", "overlay", "swap"]);
/** A swap changes one node into another in place: nothing to slide in or push. */
const SWAP_TRANSITIONS = TRANSITIONS.slice(0, 3);

const POSITIONS: { value: OverlayPosition; label: string }[] = [
  { value: "center", label: "Centre" },
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "below", label: "Below this layer" },
];

const ACTIONS: { value: Interaction["action"]; label: string }[] = [
  { value: "navigate", label: "Navigate to" },
  { value: "overlay", label: "Open overlay" },
  { value: "swap", label: "Swap with" },
  { value: "close", label: "Close overlay" },
  { value: "back", label: "Back" },
  { value: "url", label: "Open link" },
  { value: "set", label: "Set variable" },
];

export function InteractionsSection({ node }: { node: TreeNode }) {
  const s = currentScene();
  if (!s) return null;
  const { tree, boxes } = s;
  const list = interactionsOf(node);
  const own = screenOf(tree, node.id);
  const parent = docStore.parentOf(doc, node.id);
  const topLevel = docStore.isTopParent(doc, parent) && node.type === "frame";
  const ownBox = boxes.get(node.id);
  const parentFrame = own && parent === own.id ? own : undefined;
  const parentScrolls = !!parentFrame && !!boxes.get(parentFrame.id) && !!viewportOf(parentFrame, boxes.get(parentFrame.id)!);
  const frames = tree.children.filter((f) => f.type === "frame" && f.id !== own?.id);
  // What a swap can show: other frames and the components (a button's hover state, say).
  const pieces = [...frames, ...mainComponents(tree).filter((m) => m.id !== node.id && !frames.includes(m))];
  const variables = docStore.getVariables(doc);
  const values = docStore.getVars(doc);
  const names = Object.keys(variables);
  const variableOptions = (current?: string) => [
    ...names.map((n) => ({ value: n, label: n })),
    ...(current && !variables[current] ? [{ value: current, label: `${current} (missing)`, disabled: true }] : []),
    ...(!names.length ? [{ value: "", label: "No variables yet", disabled: true }] : []),
  ];
  const change = (i: number, patch: Partial<Interaction>) => setInteractions(node.id, list.map((l, j) => (j === i ? tidy({ ...l, ...patch }) : l)));
  const destinations = (link: Interaction) => {
    const choices = link.action === "swap" ? pieces : frames;
    return [
      ...choices.map((f) => ({ value: f.id, label: f.props.name || (f.type === "frame" ? "Frame" : "Layer") })),
      ...(link.destination && !choices.some((f) => f.id === link.destination) ? [{ value: link.destination, label: "Missing layer", disabled: true }] : []),
      ...(!choices.length ? [{ value: "", label: link.action === "swap" ? "No frames or components" : "No other frames", disabled: true }] : []),
    ];
  };
  return (
    <Section
      title="Prototype"
      action={
        <button type="button" aria-label="Add interaction" className="hover:text-foreground" onClick={() => setInteractions(node.id, [...list, newLink(frames[0]?.id)])}>
          <Plus size={16} strokeWidth={1.5} />
        </button>
      }
    >
      {topLevel && ownBox && (
        <div className="flex h-6 items-center justify-between gap-[6px]">
          <Check2
            label="Scroll"
            checked={typeof node.props.viewportHeight === "number"}
            onChange={(on) => set([node.id], { viewportHeight: on ? Math.min(844, Math.round(ownBox.h / 2)) : null } as never)}
          />
          {typeof node.props.viewportHeight === "number" && (
            <NumberField lead="H" title="Height shown at a time (the rest scrolls)" suffix="px" className="w-[96px] shrink-0" value={node.props.viewportHeight} onCommit={(h) => set([node.id], { viewportHeight: Math.max(1, Math.round(h)) } as never)} />
          )}
        </div>
      )}
      {topLevel && (
        <div data-flow className="flex h-6 items-center justify-between gap-[6px]">
          <Check2
            label="Starts a flow"
            checked={typeof node.props.flow === "string"}
            onChange={(on) => set([node.id], { flow: on ? `Flow ${flowsOf(tree).length + 1}` : null } as never)}
          />
          {typeof node.props.flow === "string" && <FlowName key={node.id} value={node.props.flow} onCommit={(flow) => set([node.id], { flow } as never)} />}
        </div>
      )}
      {node.type === "frame" && !topLevel && (
        <div className="flex items-center gap-[6px] [&>*:last-child]:min-w-0 [&>*:last-child]:flex-1">
          <span className="w-[52px] shrink-0 text-[11px] text-muted-foreground">Scroll</span>
          <Dropdown
            value={node.props.scroll ?? "none"}
            // Scrolling content is clipped to the frame on the canvas too.
            onChange={(v) => set([node.id], (v === "none" ? { scroll: null } : { scroll: v, clip: true }) as never)}
            options={[
              { value: "none", label: "No scrolling" },
              { value: "vertical", label: "Vertical" },
              { value: "horizontal", label: "Horizontal" },
              { value: "both", label: "Both ways" },
            ]}
          />
        </div>
      )}
      {parentScrolls && <Check2 label="Fixed while scrolling" checked={node.props.fixed === true} onChange={(on) => set([node.id], { fixed: on || null } as never)} />}
      {list.length === 0 && <p className="text-[10px] leading-4 text-muted-foreground">Drag the blue + beside the selection onto a frame to link them, then press Ctrl ↵ to try it.</p>}
      {list.map((link, i) => (
        <div key={i} data-interaction={i} className="space-y-[6px] rounded-md border border-line p-[6px]">
          <div className="flex items-center gap-[6px] [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1">
            <Dropdown
              value={link.trigger}
              onChange={(trigger) => change(i, { trigger, delay: trigger === "delay" ? (link.delay ?? 800) : undefined })}
              options={[
                { value: "click", label: "On click", icon: <MousePointerClick size={12} strokeWidth={1.5} /> },
                { value: "hover", label: "On hover", icon: <MousePointer2 size={12} strokeWidth={1.5} /> },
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
            onChange={(action) => {
              const choices = action === "swap" ? pieces : frames;
              const keep = link.destination && choices.some((f) => f.id === link.destination);
              change(i, {
                action,
                destination: LEADS.has(action) ? (keep ? link.destination : choices[0]?.id) : undefined,
                url: action === "url" ? (link.url ?? "") : undefined,
                variable: action === "set" ? (link.variable ?? names[0]) : undefined,
              });
            }}
            options={ACTIONS}
          />
          {LEADS.has(link.action) && <Dropdown value={link.destination ?? ""} onChange={(destination) => change(i, { destination })} options={destinations(link)} />}
          {link.action === "url" && <UrlField value={link.url ?? ""} onSet={(url) => change(i, { url })} />}
          {link.action === "set" && (
            <>
              <Dropdown value={link.variable ?? ""} onChange={(variable) => change(i, { variable, value: undefined, add: undefined })} options={variableOptions(link.variable)} />
              {link.variable && variables[link.variable] && <SetValue type={variables[link.variable]!.type} link={link} onChange={(patch) => change(i, patch)} />}
            </>
          )}
          <Check2
            label="Only if a variable is…"
            checked={!!link.when}
            onChange={(on) => {
              const first = names[0];
              change(i, { when: on && first ? { variable: first, equals: values[first] ?? "" } : undefined });
            }}
          />
          {link.when && (
            <div data-condition className="flex items-center gap-[6px] [&>*]:min-w-0 [&>*]:flex-1">
              <Dropdown value={link.when.variable} onChange={(variable) => change(i, { when: { variable, equals: values[variable] ?? "" } })} options={variableOptions(link.when.variable)} />
              <ValueField type={variables[link.when.variable]?.type ?? "string"} value={link.when.equals} onSet={(equals) => change(i, { when: { variable: link.when!.variable, equals } })} />
            </div>
          )}
          {link.action === "overlay" && (
            <>
              <Dropdown value={link.position ?? "center"} onChange={(position) => change(i, { position })} options={POSITIONS} />
              {link.trigger !== "hover" && (
                <>
                  <Check2 label="Dim the screen behind" checked={link.dim !== false} onChange={(dim) => change(i, { dim })} />
                  <Check2 label="Close on outside click" checked={link.closeOutside !== false} onChange={(closeOutside) => change(i, { closeOutside })} />
                </>
              )}
            </>
          )}
          {ANIMATED.has(link.action) && (
            <div className="flex items-center gap-[6px] [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1">
              <Dropdown value={link.transition ?? "instant"} onChange={(transition) => change(i, { transition })} options={link.action === "swap" ? SWAP_TRANSITIONS : TRANSITIONS} />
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
  if (LEADS.has(l.action) && l.destination) out.destination = l.destination;
  if (l.action === "url") out.url = l.url ?? "";
  if (l.action === "set") {
    if (l.variable) out.variable = l.variable;
    if (typeof l.add === "number") out.add = l.add;
    else if (l.value !== undefined) out.value = l.value;
  }
  if (l.when) out.when = l.when;
  if (l.action === "overlay") {
    out.position = l.position ?? "center";
    if (l.dim === false) out.dim = false;
    if (l.closeOutside === false) out.closeOutside = false;
  }
  if (ANIMATED.has(l.action)) {
    // A swap keeps only its own kinds (a slide chosen before it became a swap dissolves).
    out.transition = l.action === "swap" && !SWAP_TRANSITIONS.some((t) => t.value === l.transition) ? (l.transition ? "dissolve" : "instant") : (l.transition ?? "instant");
    if (out.transition !== "instant") out.duration = l.duration ?? 300;
  }
  return out;
}

/** A "set" link's change: a boolean flips or takes a value; a number takes a value or adds one; else a value. */
function SetValue({ type, link, onChange }: { type: VariableType; link: Interaction; onChange: (patch: Partial<Interaction>) => void }) {
  if (type === "boolean")
    return (
      <Dropdown
        value={link.value === undefined ? "toggle" : String(link.value)}
        onChange={(v) => onChange({ value: v === "toggle" ? undefined : v === "true", add: undefined })}
        options={[
          { value: "toggle", label: "Flip it" },
          { value: "true", label: "To true" },
          { value: "false", label: "To false" },
        ]}
      />
    );
  if (type === "number") {
    const adding = typeof link.add === "number";
    return (
      <div className="flex items-center gap-[6px] [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1">
        <Dropdown
          value={adding ? "add" : "to"}
          onChange={(v) => onChange(v === "add" ? { add: 1, value: undefined } : { add: undefined, value: 0 })}
          options={[
            { value: "to", label: "To" },
            { value: "add", label: "Add" },
          ]}
        />
        <NumberField
          lead=""
          title={adding ? "Added each time (negative counts down)" : "New value"}
          className="w-[84px] shrink-0"
          value={adding ? link.add! : typeof link.value === "number" ? link.value : 0}
          onCommit={(n) => onChange(adding ? { add: n } : { value: n })}
        />
      </div>
    );
  }
  return <ValueField type={type} value={link.value ?? ""} onSet={(value) => onChange({ value, add: undefined })} />;
}

/** A variable's value of its type: true/false, a number or text (a colour as #rrggbb). */
function ValueField({ type, value, onSet }: { type: VariableType; value: VariableValue; onSet: (v: VariableValue) => void }) {
  if (type === "boolean")
    return (
      <Dropdown
        value={String(value === true || value === "true")}
        onChange={(v) => onSet(v === "true")}
        options={[
          { value: "true", label: "True" },
          { value: "false", label: "False" },
        ]}
      />
    );
  if (type === "number") return <NumberField lead="" title="Value" value={typeof value === "number" ? value : Number(value) || 0} onCommit={onSet} />;
  return <UrlField value={String(value)} placeholder={type === "color" ? "#000000" : "Text"} onSet={onSet} />;
}

function UrlField({ value, onSet, placeholder = "https://…" }: { value: string; onSet: (v: string) => void; placeholder?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className={cx(FIELD, "w-full focus-within:ring-1 focus-within:ring-[#3b82f6] hover:ring-1 hover:ring-input")}>
      <input
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== value && onSet(text.trim())}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}

/** A flow's name, kept on Enter or leaving (an empty one keeps the old). */
function FlowName({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      aria-label="Flow name"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => (text.trim() && text.trim() !== value ? onCommit(text.trim()) : setText(value))}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={cx(FIELD, "w-[104px] shrink-0 outline-none focus:ring-1 focus:ring-[#3b82f6]")}
    />
  );
}
