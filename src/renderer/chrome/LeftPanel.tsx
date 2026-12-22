// The left panel, beside the tool rail: tabs (Layers, Components, Libraries, Slides), their content, and
// the file's variables at the foot. The agent lives in the command bar at the bottom of the canvas.
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  AlignStartHorizontal,
  AlignStartVertical,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Component,
  Diamond,
  Eye,
  EyeOff,
  File,
  Hash,
  Play,
  Plus,
  Presentation,
  Search,
  Square,
  SquareDashed,
  Code,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { TreeNode } from "../../doc/schema.js";
import { screenshot } from "../../render/screenshot.js";
import { assets, assetsVersion, currentScene, doc, edit, engine } from "../scene.js";
import * as docStore from "../../doc/store.js";
import { isCanvasRoot } from "../../doc/schema.js";
import { store, useEditor, type Tab } from "../store.js";
import { schedule } from "../canvas/canvas.js";
import { Island, Tip, cx } from "../ui/kit.js";
import { COMPONENT_DRAG, COPY_COLOUR, mainComponents, makeComponents, reveal } from "../components.js";
import { ContextContent, ContextItem, ContextRoot, ContextSeparator, ContextTrigger, MENU_PANEL, MenuContent, MenuItem, MenuSeparator } from "../ui/menu.js";
import { deletePage, duplicatePage, movePage, newPage, renamePage, showPage } from "../pages.js";
import { DropdownMenu, Popover } from "radix-ui";
import { exportSlidesPdf } from "../pdf.js";
import { sharePrototype } from "../share.js";
import { CanvasMenu } from "./CanvasMenu.js";
import { slides, startPresenting } from "../present.js";

const TABS: { tab: Tab; label: string }[] = [
  { tab: "layers", label: "Layers" },
  { tab: "components", label: "Components" },
  { tab: "libraries", label: "Libraries" },
];

/** A mono small-caps heading ("LAYERS", "THIS FILE · 6"). */
export function Cap({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx("font-mono text-[10px] tracking-[0.12em] text-ink3 uppercase", className)}>{children}</div>;
}

export function LeftPanel() {
  const tab = useEditor((s) => s.tab);
  return (
    <Island data-left-panel className="absolute top-[60px] bottom-[10px] left-[58px] flex w-[256px] flex-col overflow-hidden">
      <div role="tablist" className="flex shrink-0 items-center gap-0.5 px-2 pt-2 pb-1">
        {TABS.map((t) => (
          <button
            key={t.tab}
            type="button"
            role="tab"
            aria-selected={t.tab === tab}
            onClick={() => store.set({ tab: t.tab })}
            className={cx(
              "flex h-[26px] items-center rounded-[6px] px-[9px] text-[12.5px] outline-none focus-visible:ring-1 focus-visible:ring-select",
              t.tab === tab ? "bg-island3 font-semibold text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
        <span className="flex-1" />
        {/* Slides fits as an icon at the row's end. */}
        <Tip label="Slides">
          <button
            type="button"
            role="tab"
            aria-label="Slides"
            aria-selected={tab === "slides"}
            onClick={() => store.set({ tab: "slides" })}
            className={cx(
              "flex h-[26px] w-[26px] items-center justify-center rounded-[6px] outline-none focus-visible:ring-1 focus-visible:ring-select",
              tab === "slides" ? "bg-island3 text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground",
            )}
          >
            <Presentation size={14} strokeWidth={1.5} />
          </button>
        </Tip>
      </div>
      {tab === "layers" && (
        <>
          <PagesSection />
          <LayersPanel />
        </>
      )}
      {tab === "slides" && <SlidesPanel />}
      {tab === "components" && <ComponentsPanel />}
      {tab === "libraries" && <LibrariesPanel />}
      <VariablesFoot />
    </Island>
  );
}

/** The foot: how many variables the file has, and how many themes (the values of its theme axes). */
function VariablesFoot() {
  const version = useEditor((s) => s.docVersion);
  const { count, themes } = useMemo(() => {
    const axes = Object.values(docStore.getThemes(doc));
    return { count: docStore.variablesOf(doc).size, themes: axes.reduce((n, values) => n + values.length, 0) };
  }, [version]);
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-hairline2 px-3 py-2.5 font-mono text-[11px] text-ink2">
      <Braces size={13} strokeWidth={1.5} className="text-ink3" />
      {count} variable{count === 1 ? "" : "s"}
      {themes > 0 && ` · ${themes} theme${themes === 1 ? "" : "s"}`}
    </div>
  );
}

// ---- Pages ----------------------------------------------------------------------------------------
// The document's pages above its layers (as in Pen): under the PAGES heading, one row names the page
// the canvas shows, so a file with many pages doesn't crowd out the layers. Clicking it opens the list
// to the right of the panel, which works as the old one did: click to show a page, double-click to rename, drag to reorder, right-click to
// duplicate or delete. Double-click or right-click the trigger to do the same to the shown page.

function PageActions({ id, onRename }: { id: string; onRename: () => void }) {
  return (
    <ContextContent>
      <ContextItem label="Rename" onSelect={onRename} />
      <ContextItem label="Duplicate" onSelect={() => duplicatePage(id)} />
      <ContextSeparator />
      <ContextItem label="Delete" danger onSelect={() => deletePage(id)} />
    </ContextContent>
  );
}

function PagesSection() {
  useEditor((s) => s.docVersion);
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);
  const ids = docStore.pageIds(doc);
  const current = docStore.currentPage(doc);
  const nameOf = (id: string) => docStore.propsOf(doc, id).name || `Page ${ids.indexOf(id) + 1}`;
  const rename = (id: string) => (n: string | null) => {
    if (n !== null) renamePage(id, n);
    setNaming(null);
  };
  const drop = (onto: string, after: boolean) => {
    if (!dragging || dragging === onto) return;
    const others = ids.filter((p) => p !== dragging);
    movePage(dragging, others.indexOf(onto) + (after ? 1 : 0));
  };
  return (
    <Popover.Root open={open} onOpenChange={(o) => (setOpen(o), setNaming(null))}>
      <div className="mb-1 shrink-0 border-b border-hairline2 px-1.5 pb-1.5" data-pages>
        <div className="flex h-7 items-center justify-between pr-0.5 pl-2.5 font-mono text-[10px] tracking-[0.12em] text-ink3 uppercase">
          <span>Pages</span>
          <button
            type="button"
            aria-label="Add page"
            onClick={newPage}
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-ink2 hover:bg-hover hover:text-foreground"
          >
            <Plus size={14} strokeWidth={1.5} />
          </button>
        </div>
        {naming === current && !open ? (
          <div className="flex h-[26px] items-center pr-[10px] pl-[7px]">
            <File size={14} strokeWidth={1.5} className="mr-[10px] shrink-0 text-ink3" />
            <NameField initial={nameOf(current)} onDone={rename(current)} />
          </div>
        ) : (
          <ContextRoot>
            <ContextTrigger asChild>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  aria-label="Pages"
                  data-page-picker
                  onDoubleClick={() => (setOpen(false), setNaming(current))}
                  className={cx(
                    "flex h-[26px] w-full min-w-0 cursor-default items-center rounded-[5px] pr-2 pl-[7px] text-[12px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-select",
                    open ? "bg-hover" : "bg-select-soft",
                  )}
                >
                  <File size={14} strokeWidth={1.5} className="mr-[10px] shrink-0 text-ink3" />
                  <span className="min-w-0 flex-1 overflow-hidden text-left text-ellipsis whitespace-nowrap">{nameOf(current)}</span>
                  {ids.length > 1 && <span className="ml-2 shrink-0 font-mono text-[10.5px] text-ink3">{ids.length}</span>}
                  <ChevronRight size={13} strokeWidth={1.5} className="ml-1 shrink-0 text-ink3" />
                </button>
              </Popover.Trigger>
            </ContextTrigger>
            <PageActions id={current} onRename={() => setNaming(current)} />
          </ContextRoot>
        )}
      </div>
      <Popover.Portal>
        <Popover.Content
          // To the right of the panel, level with the picker (clearing the panel's padding and edge).
          side="right"
          align="start"
          sideOffset={14}
          alignOffset={-5}
          collisionPadding={10}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className={cx(MENU_PANEL, "max-h-[min(420px,var(--radix-popover-content-available-height))] w-[220px] min-w-0 overflow-y-auto outline-none")}
          data-pages-list
        >
          {ids.map((id) => {
            const shown = id === current;
            return (
              <ContextRoot key={id}>
                <ContextTrigger asChild>
                  <div
                    data-page={id}
                    draggable={naming !== id}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setDragImage(NO_DRAG_IMAGE, 0, 0);
                      setDragging(id);
                    }}
                    onDragOver={(e) => {
                      if (!dragging) return;
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      const after = e.clientY > r.top + r.height / 2;
                      if (over?.id !== id || over.after !== after) setOver({ id, after });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (over) drop(over.id, over.after);
                      setDragging(null);
                      setOver(null);
                    }}
                    onDragEnd={() => (setDragging(null), setOver(null))}
                    onClick={(e) => {
                      if (e.detail > 1 || naming === id) return;
                      showPage(id);
                      // Close once it's clear this wasn't the first click of a double-click (rename).
                      clearTimeout(closing.current);
                      closing.current = setTimeout(() => setOpen(false), 250);
                    }}
                    onDoubleClick={() => (clearTimeout(closing.current), setNaming(id))}
                    className={cx(
                      "relative flex h-[26px] shrink-0 cursor-default items-center rounded-[5px] pr-[10px] pl-[7px] text-[12px]",
                      shown ? "bg-select-soft font-medium text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground",
                    )}
                  >
                    <File size={14} strokeWidth={1.5} className="mr-[10px] shrink-0 text-ink3" />
                    {naming === id ? (
                      <NameField initial={nameOf(id)} onDone={rename(id)} />
                    ) : (
                      <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{nameOf(id)}</span>
                    )}
                    {shown && naming !== id && <Check size={13} strokeWidth={1.5} className="ml-2 shrink-0 text-ink2" />}
                    {over?.id === id && <span className={cx("pointer-events-none absolute right-0 left-0 h-px", over.after ? "bottom-0" : "top-0")} style={{ background: DROP }} />}
                  </div>
                </ContextTrigger>
                <PageActions id={id} onRename={() => setNaming(id)} />
              </ContextRoot>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ---- Layers ---------------------------------------------------------------------------------------
// Measured from the reference: 28px rows indented 13px a level; frames, groups and copies in bold;
// a component and what is in it violet, a copy and what is in it periwinkle; hidden layers dimmed
// with a crossed-out eye; an eye on the hovered row; the selected row blue and the rows inside it a
// darker blue, joined into one block.
const expandAll = new URLSearchParams(location.search).get("expand") === "all";
const ROW_H = 26;
const OVERSCAN = 12;
const INDENT = 14;
const MAIN_ROW = "#a78bfa";
const COPY_ROW = "#a5b4fc";
const DROP = "var(--g-select)";
const NO_DRAG_IMAGE = Object.assign(new Image(), { src: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" });

function allIds(n: TreeNode): string[] {
  return [n.id, ...n.children.flatMap(allIds)];
}

/** Groups and frames without layout list their children top first, as they stack; flex frames list them in flow order. */
function stacks(type: string | undefined, layout: unknown): boolean {
  return type === "group" || (type === "frame" && layout === "none");
}
// A script's output isn't listed (it isn't in the document); groups and free frames list top first.
const listed = (n: TreeNode): TreeNode[] =>
  n.type === "script" ? [] : isCanvasRoot(n) || stacks(n.type, n.props.layout) ? [...n.children].reverse() : n.children;
const stacksIn = (id: string) => {
  if (docStore.isTopParent(doc, id)) return true;
  const n = currentScene()?.index.byId.get(id);
  return n ? stacks(n.type, n.props.layout) : stacks(docStore.typeOf(doc, id), docStore.propsOf(doc, id).layout);
};

function typeIcon(n: TreeNode): LucideIcon {
  if (n.instance) return Diamond;
  if (n.props.reusable) return Component;
  if (n.type === "text") return Type;
  if (n.type === "ellipse") return Circle;
  if (n.type === "group") return SquareDashed;
  if (n.type === "script") return Code;
  if (n.type !== "frame") return Square;
  if (n.props.layout === "none") return Hash;
  return n.props.layout === "vertical" ? AlignStartVertical : AlignStartHorizontal;
}

function labelOf(n: TreeNode): string {
  if (n.props.name) return n.props.name;
  if (n.type === "text" && n.props.content) return String(n.props.content).split("\n")[0]!;
  return n.type[0]!.toUpperCase() + n.type.slice(1);
}

const isHidden = (n: TreeNode) => n.props.enabled === false;

function setHidden(n: TreeNode, hide: boolean) {
  // A part of a copy shows again by its own change, in case its component's node is the hidden one.
  edit(() => docStore.update(doc, n.id, { enabled: hide ? false : docStore.isPart(n.id) ? true : null } as never));
}

function rename(id: string, name: string) {
  const current = docStore.exists(doc, id) ? docStore.propsOf(doc, id).name : undefined;
  if ((name.trim() || undefined) === current) return;
  edit(() => docStore.update(doc, id, { name: name.trim() || null } as never));
}

type Zone = "before" | "after" | "into";

/** Drops dragged layers next to a row (above or below it in the list) or into a frame or group row. */
function dropLayers(dragged: string[], row: TreeNode, zone: Zone) {
  const s = currentScene();
  const parent = zone === "into" ? row.id : (s?.index.parentOf.get(row.id)?.id ?? docStore.parentOf(doc, row.id));
  if (!parent) return;
  const isInst = s ? !!s.index.byId.get(parent)?.instance : docStore.isInstance(doc, parent);
  // The parts of a copy of a component keep their places, and a copy takes no new ones.
  if (dragged.some(docStore.isPart) || docStore.isPart(parent) || isInst) return;
  // Nothing goes inside itself.
  for (let p: string | undefined = parent; p && !docStore.isTopParent(doc, p); p = s?.index.parentOf.get(p)?.id ?? docStore.parentOf(doc, p)) {
    if (dragged.includes(p)) return;
  }
  // In a stacking parent the list runs last child first, so below a row means before it in the document.
  const reversed = stacksIn(parent);
  edit(() => {
    let anchor = zone === "into" ? null : row.id;
    // Each dragged layer lands just after the previous one, in list order.
    for (const id of dragged) {
      if (id === anchor) continue;
      const siblings = docStore.childIds(doc, parent).filter((c) => c !== id);
      let at: number | undefined;
      if (anchor) {
        const i = siblings.indexOf(anchor);
        const listAfter = zone === "after" || anchor !== row.id;
        at = listAfter !== reversed ? i + 1 : i;
      } else if (!reversed) at = 0;
      docStore.move(doc, id, parent, at);
      anchor = id;
    }
  });
}

interface Row {
  node: TreeNode;
  depth: number;
  /** Inside a component (violet) or a copy (periwinkle). */
  tone: string | null;
  /** Inside a selected layer. */
  inside: boolean;
}

function LayersPanel() {
  const [dragging, setDragging] = useState<string[] | null>(null);
  const [target, setTarget] = useState<{ id: string; zone: Zone } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEditor((s) => s.docVersion);
  const selection = useEditor((s) => s.selection);
  const hover = useEditor((s) => s.hover);
  const scene = currentScene();
  const tree = scene?.tree;
  // Headless checks can open every row with ?expand=all.
  const [open, setOpen] = useState<Set<string>>(() => new Set(expandAll && tree ? allIds(tree) : []));
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    setViewportH(el.clientHeight || 600);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const selKey = selection.join("\n");

  // What is selected elsewhere (on the canvas) opens the rows above it using O(depth) SceneIndex lookups.
  useEffect(() => {
    if (!scene || !selection.length) return;
    const up = scene.index.parentOf;
    const missing: string[] = [];
    for (const id of selection) {
      for (let p = up.get(id); p && !isCanvasRoot(p); p = up.get(p.id)) {
        if (!open.has(p.id)) missing.push(p.id);
      }
    }
    if (missing.length) setOpen((o) => new Set([...o, ...missing]));
  }, [selKey]);

  const selSet = useMemo(() => new Set(selection), [selKey]);
  const rows: Row[] = [];
  const walk = (n: TreeNode, depth: number, tone: string | null, inside: boolean) => {
    const own = n.instance ? COPY_ROW : n.props.reusable && !docStore.isPart(n.id) ? MAIN_ROW : tone;
    rows.push({ node: n, depth, tone: own, inside });
    if (open.has(n.id)) {
      const nextInside = inside || selSet.has(n.id);
      const kids = listed(n);
      for (let i = 0; i < kids.length; i++) walk(kids[i]!, depth + 1, own, nextInside);
    }
  };
  if (tree) {
    const tops = listed(tree);
    for (let i = 0; i < tops.length; i++) walk(tops[i]!, 0, null, false);
  }
  const lit = (r: Row | undefined) => !!r && (r.inside || selSet.has(r.node.id));

  // Scroll the primary selected layer row into view in the virtualized list.
  const firstSel = selection[0];
  const scrollTargetRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    scrollTargetRef.current = firstSel;
  }, [firstSel]);
  useEffect(() => {
    const targetId = scrollTargetRef.current;
    const el = list.current;
    if (!el || !targetId) return;
    const idx = rows.findIndex((r) => r.node.id === targetId);
    if (idx < 0) return;
    scrollTargetRef.current = undefined;
    const top = idx * ROW_H;
    const bottom = top + ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, bottom - el.clientHeight);
  }, [firstSel, rows.length]);

  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const endIdx = Math.min(rows.length, Math.ceil((scrollTop + viewportH) / ROW_H) + OVERSCAN);
  const padTop = startIdx * ROW_H;
  const padBottom = Math.max(0, (rows.length - endIdx) * ROW_H);

  const pick = (e: MouseEvent, id: string) => {
    if (e.shiftKey && anchor.current && rows.some((r) => r.node.id === anchor.current)) {
      // Shift picks every row between the last one clicked and this one.
      const ids = rows.map((r) => r.node.id);
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(id)].sort((x, y) => x - y);
      store.set({ selection: ids.slice(a, b! + 1) });
    } else if (e.ctrlKey || e.metaKey) {
      store.set((s) => ({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] }));
      anchor.current = id;
    } else {
      store.set({ selection: [id] });
      anchor.current = id;
    }
    schedule();
  };

  return (
    <ContextRoot onOpenChange={setMenuOpen}>
      <ContextTrigger asChild>
        <div
          ref={list}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 pb-2"
          // Only a layer row has a menu.
          onContextMenu={(e) => !(e.target as Element).closest("[data-layer]") && e.preventDefault()}
        >
          <div style={{ paddingTop: padTop, paddingBottom: padBottom }}>
            {rows.slice(startIdx, endIdx).map((row, offset) => {
              const i = startIdx + offset;
              const { node, depth, tone } = row;
              const Icon = typeIcon(node);
              const selected = selSet.has(node.id);
              const hidden = isHidden(node);
              const container = node.type === "frame" || node.type === "group" || !!node.instance;
              const block = lit(row);
              const top = !block || !lit(rows[i - 1]);
              const bottom = !block || !lit(rows[i + 1]);
              const hasKids = listed(node).length > 0;
              return (
                <div
                  key={node.id}
                  data-layer={node.id}
                  draggable={!docStore.isPart(node.id) && naming !== node.id}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    // The reference shows only the drop line, no picture of the row under the pointer.
                    e.dataTransfer.setDragImage(NO_DRAG_IMAGE, 0, 0);
                    if (!selected) store.set({ selection: [node.id] });
                    setDragging(selected ? selection : [node.id]);
                  }}
                  onDragOver={(e) => {
                    if (!dragging) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const k = (e.clientY - r.top) / r.height;
                    const holds = (node.type === "frame" || node.type === "group") && !node.instance && !docStore.isPart(node.id);
                    const zone: Zone = holds && k > 0.3 && k < 0.7 ? "into" : k < 0.5 ? "before" : "after";
                    if (target?.id !== node.id || target.zone !== zone) setTarget({ id: node.id, zone });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging && target) dropLayers(dragging, node, target.zone);
                    setDragging(null);
                    setTarget(null);
                  }}
                  onDragEnd={() => (setDragging(null), setTarget(null))}
                  onClick={(e) => pick(e, node.id)}
                  onDoubleClick={() => setNaming(node.id)}
                  onContextMenu={() => {
                    if (selected) return;
                    store.set({ selection: [node.id] });
                    anchor.current = node.id;
                    schedule();
                  }}
                  onMouseEnter={() => (store.set({ hover: node.id }), schedule())}
                  onMouseLeave={() => (store.set({ hover: null }), schedule())}
                  className={cx(
                    "group relative flex h-[26px] cursor-default items-center pr-2 text-[12.5px]",
                    selected ? "bg-layer-active font-semibold text-layer-active-text" : block ? "bg-layer-inside text-foreground" : container ? "text-foreground" : "text-ink2",
                    !block && (hover === node.id ? "bg-hover" : "hover:bg-hover"),
                    target?.id === node.id && target.zone === "into" && "ring-1 ring-inset ring-select",
                  )}
                  style={{
                    paddingLeft: 2 + depth * INDENT,
                    borderTopLeftRadius: top ? 5 : 0,
                    borderTopRightRadius: top ? 5 : 0,
                    borderBottomLeftRadius: bottom ? 5 : 0,
                    borderBottomRightRadius: bottom ? 5 : 0,
                  }}
                >
                  <span
                    className="flex h-4 w-4 shrink-0 items-center justify-center text-ink3"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (hasKids) toggle(node.id);
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    {hasKids && (open.has(node.id) ? <ChevronDown size={11} strokeWidth={1.75} /> : <ChevronRight size={11} strokeWidth={1.75} />)}
                  </span>
                  <span className={cx("flex min-w-0 flex-1 items-center", hidden && "opacity-40")}>
                    <Icon size={13} strokeWidth={1.5} className={cx("mr-[7px] ml-[3px] shrink-0", selected ? "text-select" : "text-ink3")} style={tone && !selected ? { color: tone } : undefined} />
                    {naming === node.id ? (
                      <NameField
                        initial={labelOf(node)}
                        onDone={(name) => {
                          if (name !== null) rename(node.id, name);
                          setNaming(null);
                        }}
                      />
                    ) : (
                      <span className="min-w-0 flex-1 truncate" style={tone && !selected ? { color: tone } : undefined}>
                        {labelOf(node)}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={hidden ? "Show layer" : "Hide layer"}
                    className={cx(
                      "ml-2 h-4 w-4 shrink-0 items-center justify-center text-ink3 hover:text-foreground",
                      hidden || hover === node.id ? "flex" : "hidden group-hover:flex",
                    )}
                    onClick={(e) => (e.stopPropagation(), setHidden(node, !hidden), schedule())}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    {hidden ? <EyeOff size={12} strokeWidth={1.5} /> : <Eye size={12} strokeWidth={1.5} />}
                  </button>
                  {target?.id === node.id && target.zone !== "into" && (
                    <span className={cx("pointer-events-none absolute right-0 -left-1.5 h-px", target.zone === "before" ? "top-0" : "bottom-0")} style={{ background: DROP }} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </ContextTrigger>
      <CanvasMenu inLayers open={menuOpen} />
    </ContextRoot>
  );
}

/** A layer's name being edited, all of it selected: Enter or clicking away keeps it, Escape drops it. */
function NameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      autoFocus
      defaultValue={initial}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      className="-ml-[5px] h-[22px] w-[154px] max-w-full min-w-0 rounded-[4px] border border-select bg-island2 px-1 text-[12.5px] text-foreground outline-none"
    />
  );
}

// ---- Slides ---------------------------------------------------------------------------------------
// The page's visible top-level frames, in order (present.ts). Click one to select it; drag one to move
// it in the order; Present starts at the selected slide.
const SLIDE_CHUNK_BUDGET_MS = 8;

function SlidesPanel() {
  const version = useEditor((s) => s.docVersion);
  const selection = useEditor((s) => s.selection);
  const [drag, setDrag] = useState<{ id: string; over: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const cacheRef = useRef<Map<string, { node: TreeNode; assetsVer: number; url: string }>>(new Map());
  const visibleRef = useRef<Set<string>>(new Set());
  const [, setTick] = useState(0);
  const s = currentScene();
  const slideList = s ? slides(s.tree) : [];

  useEffect(() => {
    const cache = cacheRef.current;
    const liveIds = new Set(slideList.map((f) => f.id));
    for (const [id, entry] of cache) {
      if (!liveIds.has(id)) {
        if (entry.url) URL.revokeObjectURL(entry.url);
        cache.delete(id);
      }
    }
  }, [version, slideList.length]);

  useEffect(() => {
    return () => {
      for (const entry of cacheRef.current.values()) {
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
      cacheRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const pump = () => {
      timer = undefined;
      if (cancelled) return;
      const scene = currentScene();
      if (!scene) return;
      const curAssetsVer = assetsVersion;
      const t0 = performance.now();
      let rendered = 0;
      const vis = visibleRef.current;
      const cache = cacheRef.current;
      const list = slides(scene.tree);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!;
        if (vis.size > 0 && !vis.has(f.id)) continue;
        const prev = cache.get(f.id);
        if (prev && prev.node === f && prev.assetsVer === curAssetsVer) continue;
        let url = "";
        try {
          const pic = screenshot(engine.ck, scene.tree, scene.boxes, scene.vars, engine.text, assets, f.id, 400, {
            index: scene.index,
            bounds: scene.bounds,
          });
          url = URL.createObjectURL(new Blob([pic.png as BlobPart], { type: "image/png" }));
        } catch {
          url = "";
        }
        if (prev?.url) URL.revokeObjectURL(prev.url);
        cache.set(f.id, { node: f, assetsVer: curAssetsVer, url });
        rendered++;
        if (performance.now() - t0 >= SLIDE_CHUNK_BUDGET_MS) break;
      }
      if (rendered > 0) {
        setTick((n) => n + 1);
      }
      // If more visible slides remain unrendered, yield and continue on next chunk.
      const more = list.some((f) => {
        if (vis.size > 0 && !vis.has(f.id)) return false;
        const c = cache.get(f.id);
        return !c || c.node !== f || c.assetsVer !== curAssetsVer;
      });
      if (more && !cancelled) timer = setTimeout(pump, 0);
    };

    const schedulePump = () => {
      if (timer === undefined && !cancelled) timer = setTimeout(pump, 0);
    };

    if (typeof IntersectionObserver !== "undefined") {
      const obs = new IntersectionObserver(
        (entries) => {
          let added = false;
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.slide;
            if (!id) continue;
            if (e.isIntersecting) {
              visibleRef.current.add(id);
              added = true;
            } else {
              visibleRef.current.delete(id);
            }
          }
          if (added) schedulePump();
        },
        { root, rootMargin: "320px 0px" },
      );
      root.querySelectorAll<HTMLElement>("[data-slide]").forEach((el) => obs.observe(el));
      schedulePump();
      return () => {
        cancelled = true;
        if (timer !== undefined) clearTimeout(timer);
        obs.disconnect();
      };
    } else {
      schedulePump();
      return () => {
        cancelled = true;
        if (timer !== undefined) clearTimeout(timer);
      };
    }
  }, [version, slideList.length]);

  const picked = slideList.find((f) => selection.includes(f.id))?.id;
  /** Puts a slide before the one at `at` in the order (at the end past the last). */
  const moveSlide = (id: string, at: number) => {
    const scene = currentScene();
    if (!scene) return;
    const order = slides(scene.tree).map((f) => f.id);
    if (order[at] === id || order[at - 1] === id) return;
    // Slides and other top-level layers share the page's order: land just before the slide aimed at.
    const page = docStore.currentPage(doc);
    const siblings = docStore.childIds(doc, page).filter((c) => c !== id);
    const target = order[at];
    const i = target ? siblings.indexOf(target) : siblings.indexOf(order.at(-1)!) + 1;
    edit(() => docStore.move(doc, id, page, i));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3">
        {slideList.map((f, i) => {
          const cached = cacheRef.current.get(f.id);
          const url = cached?.url;
          return (
            <div
              key={f.id}
              data-slide={f.id}
              draggable
              onClick={() => (reveal(f.id), schedule())}
              onDoubleClick={() => startPresenting(f.id)}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                setDrag({ id: f.id, over: i });
              }}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const over = e.clientY > r.top + r.height / 2 ? i + 1 : i;
                if (over !== drag.over) setDrag({ ...drag, over });
              }}
              onDrop={(e) => (e.preventDefault(), drag && moveSlide(drag.id, drag.over), setDrag(null))}
              onDragEnd={() => setDrag(null)}
              className={cx(
                "relative flex h-[160px] cursor-default items-center justify-center rounded-[10px] bg-thumb outline-offset-[-2px]",
                f.id === picked && "outline-2 outline-select outline-solid",
                drag?.id === f.id && "opacity-50",
              )}
            >
              {drag && drag.over === i && drag.id !== f.id && <div className="absolute -top-[5px] right-0 left-0 h-0.5 rounded bg-select" />}
              {drag && drag.over === i + 1 && i === slideList.length - 1 && <div className="absolute right-0 -bottom-[5px] left-0 h-0.5 rounded bg-select" />}
              <span className="absolute top-2 left-2 flex h-5 w-5 items-center justify-center rounded-full bg-input text-[11px]">{i + 1}</span>
              {url && <img src={url} alt="" draggable={false} className="max-h-[148px] max-w-[200px] object-contain" />}
            </div>
          );
        })}
        {!slideList.length && (
          <p className="px-1 pt-1 text-[13px] text-muted-foreground">
            Each top-level frame on the page is a slide. Draw one with the Frame tool (A) to start.
          </p>
        )}
      </div>
      <div className="flex h-12 items-center justify-around text-[14px] font-semibold text-foreground">
        <button type="button" disabled={!slideList.length} onClick={() => startPresenting(picked)} className="flex items-center gap-2 disabled:opacity-50">
          <Play size={14} strokeWidth={1.5} /> Present
        </button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" disabled={!slideList.length} data-export-pdf className="flex items-center gap-2 disabled:opacity-50">
              Export PDF <ChevronDown size={14} strokeWidth={1.5} />
            </button>
          </DropdownMenu.Trigger>
          <MenuContent side="top" align="end">
            <MenuItem label="All slides" onSelect={() => void exportSlidesPdf()} />
            <MenuItem label="Selected slides" disabled={!picked} onSelect={() => void exportSlidesPdf(selection)} />
            <MenuSeparator />
            <MenuItem label="Clickable prototype (HTML)" onSelect={() => void sharePrototype()} />
          </MenuContent>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}

// ---- Components ----------------------------------------------------------------------------------
function ComponentsPanel() {
  const selection = useEditor((s) => s.selection);
  useEditor((s) => s.docVersion);
  const [query, setQuery] = useState("");
  const tree = currentScene()?.tree;
  const mains = tree ? mainComponents(tree) : [];
  const shown = mains.filter((m) => (m.props.name ?? "").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-4 text-[13px] leading-5 text-foreground">
      <label className="flex h-8 items-center gap-2 rounded-md border border-input px-2 text-muted-foreground">
        <Search size={14} strokeWidth={1.5} className="shrink-0" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search components..." className="w-full min-w-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground" />
      </label>
      <button
        type="button"
        disabled={!selection.length}
        onClick={makeComponents}
        className="flex h-8 w-full items-center justify-center gap-2 rounded-md bg-muted-foreground font-semibold text-background disabled:opacity-80"
      >
        <Component size={14} strokeWidth={1.5} /> Create Component
      </button>
      {mains.length ? (
        <div className="-mx-1.5">
          {shown.map((m) => (
            <div
              key={m.id}
              data-component={m.id}
              draggable
              title="Drag onto the canvas to place a copy"
              onDragStart={(e) => {
                e.dataTransfer.setData(COMPONENT_DRAG, m.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onClick={() => (reveal(m.id), schedule())}
              className={cx(
                "flex h-7 cursor-default items-center gap-2 rounded-[5px] px-1.5 text-[12px] font-semibold",
                selection.includes(m.id) ? "bg-layer-active text-layer-active-text" : "hover:bg-foreground/[0.04]",
              )}
            >
              <Component size={14} strokeWidth={1.5} className="shrink-0" style={{ color: COPY_COLOUR }} />
              <span className="truncate">{m.props.name ?? "Component"}</span>
            </div>
          ))}
          {!shown.length && <p className="px-1.5 text-muted-foreground">No components match.</p>}
        </div>
      ) : (
        <>
          <p>Select an element to make it a component.</p>
          <p className="font-semibold text-foreground">No components yet.</p>
          <div>
            <div className="font-semibold text-foreground">Why components</div>
            <p className="mt-1">Change the main component once and every copy of it updates.</p>
          </div>
          <div>
            <div className="font-semibold text-foreground">Making one</div>
            <p className="mt-1">
              Select a frame, shape or text and press <kbd className="rounded bg-input px-1 font-mono text-[11px]">Ctrl Alt K</kbd>, or click
              “Create Component” above. The original shows a magenta outline; copies show violet.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

// ---- Libraries (empty state) ---------------------------------------------------------------------
function LibrariesPanel() {
  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 pb-3 text-[13px] text-foreground">
      <div className="font-semibold text-foreground">No libraries yet</div>
      <p className="mt-2 text-muted-foreground">Libraries let several files share the same components and variables.</p>
      <button type="button" className="mt-auto h-9 text-[14px] text-foreground hover:underline">
        Turn this file into a library
      </button>
    </div>
  );
}
