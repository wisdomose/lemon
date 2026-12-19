// Prototype links read from the document (a node's `interactions`, a frame's `viewportHeight`, a
// layer's `fixed`): what the canvas draws as arrows and what Present makes pressable, scrollable and
// where it opens overlays. No drawing and no editing here (see renderer/prototype.ts).
import type { Box } from "../layout/layout.js";
import type { Interaction, OverlayPosition, TreeNode, VariableValue, Vars } from "./schema.js";
import { colorOf, resolveOr, type RGBA } from "./values.js";

export const interactionsOf = (n: TreeNode): Interaction[] => (Array.isArray(n.props.interactions) ? n.props.interactions : []);

/** Actions that lead to another node (shown as arrows, edited with a destination). */
export const LEADS = new Set<Interaction["action"]>(["navigate", "overlay", "swap"]);

/** Every link from these nodes and what is inside them that leads to another node (the canvas's arrows). */
export function linksFrom(roots: TreeNode[]): { from: string; to: string; action: Interaction["action"] }[] {
  const out: { from: string; to: string; action: Interaction["action"] }[] = [];
  const walk = (n: TreeNode) => {
    for (const i of interactionsOf(n)) if (LEADS.has(i.action) && i.destination) out.push({ from: n.id, to: i.destination, action: i.action });
    n.children.forEach(walk);
  };
  roots.forEach(walk);
  return out;
}

/** The prototype's flows: top-level frames marked as where one starts, in the page's order, each with its name. */
export function flowsOf(tree: TreeNode): { id: string; name: string }[] {
  return tree.children.flatMap((f) =>
    f.type === "frame" && f.props.enabled !== false && typeof f.props.flow === "string" && f.props.flow.trim() ? [{ id: f.id, name: f.props.flow.trim() }] : [],
  );
}

/**
 * Frames used only as overlays (some link opens them over a screen, none goes to them): menus, sheets,
 * dialogs. They are not slides.
 */
export function overlayFrames(tree: TreeNode): Set<string> {
  const overlays = new Set<string>();
  const screens = new Set<string>();
  const walk = (n: TreeNode) => {
    for (const i of interactionsOf(n)) {
      if (!i.destination) continue;
      if (i.action === "overlay") overlays.add(i.destination);
      if (i.action === "navigate") screens.add(i.destination);
    }
    n.children.forEach(walk);
  };
  walk(tree);
  for (const id of screens) overlays.delete(id);
  return overlays;
}

/** The top-level frame holding a node (the node itself when it is one). */
export function screenOf(tree: TreeNode, id: string): TreeNode | undefined {
  const holds = (n: TreeNode): boolean => n.id === id || n.children.some(holds);
  return tree.children.find((f) => f.type === "frame" && holds(f));
}

const inside = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** The top-level frame under a page point, other than `except` (a link's target). */
export function frameAt(tree: TreeNode, boxes: Map<string, Box>, x: number, y: number, except?: string): TreeNode | undefined {
  for (let i = tree.children.length - 1; i >= 0; i--) {
    const f = tree.children[i]!;
    const b = boxes.get(f.id);
    if (f.type === "frame" && f.id !== except && f.props.enabled !== false && b && inside(b, x, y)) return f;
  }
  return undefined;
}

export interface Hotspot {
  id: string;
  /** From the top-left of the node the hotspots were asked of, in its own pixels. */
  box: Box;
  /** Its links that a press or the pointer sets off. */
  links: Interaction[];
}

/**
 * What can be pressed or pointed at inside `root` (visible nodes with a click or hover link), topmost
 * last, from `origin` (the root's box unless said); what is inside `skip` is left out (fixed layers
 * and what scroll areas hold, asked separately).
 */
export function hotspots(root: TreeNode, boxes: Map<string, Box>, skip: ReadonlySet<string> = new Set(), origin = boxes.get(root.id)): Hotspot[] {
  if (!origin) return [];
  const out: Hotspot[] = [];
  const walk = (n: TreeNode) => {
    if (n.props.enabled === false || (n !== root && skip.has(n.id))) return;
    const links = interactionsOf(n).filter((i) => i.trigger !== "delay");
    const b = boxes.get(n.id);
    if (links.length && b) out.push({ id: n.id, links, box: { x: b.x - origin.x, y: b.y - origin.y, w: b.w, h: b.h } });
    n.children.forEach(walk);
  };
  walk(root);
  return out;
}

/** The frame's "after a delay" link, if it has one. */
export const delayed = (frame: TreeNode): Interaction | undefined => interactionsOf(frame).find((i) => i.trigger === "delay");

/** Which ways a frame scrolls in Present, when its content reaches past it that way. */
export function scrollOf(n: TreeNode, boxes: Map<string, Box>): { x: boolean; y: boolean } | undefined {
  const way = n.type === "frame" ? n.props.scroll : undefined;
  const box = boxes.get(n.id);
  if (!way || !box) return undefined;
  const c = contentBox(n, boxes);
  const x = way !== "vertical" && (c.x < box.x - 0.5 || c.x + c.w > box.x + box.w + 0.5);
  const y = way !== "horizontal" && (c.y < box.y - 0.5 || c.y + c.h > box.y + box.h + 0.5);
  return x || y ? { x, y } : undefined;
}

/** A frame and everything visible inside it, wherever it reaches (page coordinates). */
export function contentBox(n: TreeNode, boxes: Map<string, Box>): Box {
  const own = boxes.get(n.id) ?? { x: 0, y: 0, w: 0, h: 0 };
  let [x1, y1, x2, y2] = [own.x, own.y, own.x + own.w, own.y + own.h];
  const walk = (c: TreeNode) => {
    if (c.props.enabled === false) return;
    const b = boxes.get(c.id);
    if (b) [x1, y1, x2, y2] = [Math.min(x1, b.x), Math.min(y1, b.y), Math.max(x2, b.x + b.w), Math.max(y2, b.y + b.h)];
    c.children.forEach(walk);
  };
  n.children.forEach(walk);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** The outermost scroll areas among these nodes and inside them (one inside another is its own business). */
export function scrollAreas(nodes: TreeNode[], boxes: Map<string, Box>): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    if (n.props.enabled === false) return;
    if (scrollOf(n, boxes)) out.push(n);
    else n.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

/** How much of a top-level frame Present shows at a time, when it scrolls. */
export function viewportOf(frame: TreeNode, box: Box): number | undefined {
  const h = frame.props.viewportHeight;
  return typeof h === "number" && h > 0 && h < box.h ? h : undefined;
}

/** The layers of a scrolling frame that stay put while it scrolls. */
export function fixedLayers(frame: TreeNode, box: Box): TreeNode[] {
  return viewportOf(frame, box) ? frame.children.filter((c) => c.props.fixed === true && c.props.enabled !== false) : [];
}

/**
 * Where a fixed layer sits in the visible part of its frame (from its top): one in the upper half of
 * the frame stays that far from the top, one in the lower half that far from the bottom (a tab bar).
 */
export function fixedTop(layer: Box, frameHeight: number, viewport: number): number {
  return layer.y + layer.h / 2 <= frameHeight / 2 ? layer.y : viewport - (frameHeight - layer.y);
}

/**
 * Where an overlay opens over a screen of size `screen` (its top-left, in the screen's pixels). "below"
 * opens under `anchor` (the pressed node, in the same pixels), above it when there is no room below.
 */
export function overlaySpot(position: OverlayPosition, screen: { w: number; h: number }, overlay: { w: number; h: number }, anchor?: Box): { x: number; y: number } {
  const cx = (screen.w - overlay.w) / 2;
  const cy = (screen.h - overlay.h) / 2;
  switch (position) {
    case "top":
      return { x: cx, y: 0 };
    case "bottom":
      return { x: cx, y: screen.h - overlay.h };
    case "left":
      return { x: 0, y: cy };
    case "right":
      return { x: screen.w - overlay.w, y: cy };
    case "below": {
      if (!anchor) return { x: cx, y: cy };
      const x = Math.max(0, Math.min(anchor.x, screen.w - overlay.w));
      const below = anchor.y + anchor.h;
      return { x, y: below + overlay.h <= screen.h || anchor.y < overlay.h ? below : anchor.y - overlay.h };
    }
    default:
      return { x: cx, y: cy };
  }
}

/**
 * One layer of a Smart animate move: what it was in the screen left (`from`) and what it is in the
 * screen shown (`to`). Both: the same layer, moved, resized and faded from one to the other; only `from`:
 * gone, it fades out; only `to`: new, it fades in. `own`: the layer without what is inside it (its
 * insides move as layers of their own).
 */
export interface SmartPart {
  from?: string;
  to?: string;
  own?: boolean;
}

/**
 * The layers Smart animate moves from screen `a` to screen `b`, bottom first: the screens themselves
 * (without what they hold), then their layers, matched by name level by level as Figma and Pen match
 * them (the first unused one of the same name). A matched pair holding layers matched in turn moves
 * those one by one; any other pair moves as one picture.
 */
export function smartParts(a: TreeNode, b: TreeNode): SmartPart[] {
  const out: SmartPart[] = [{ from: a.id, to: b.id, own: true }];
  const shown = (n: TreeNode) => n.props.enabled !== false;
  const level = (from: TreeNode, to: TreeNode) => {
    const left = from.children.filter(shown);
    const used = new Set<string>();
    const pairs = to.children.filter(shown).map((t) => {
      const name = t.props.name;
      const f = name ? left.find((c) => !used.has(c.id) && c.props.name === name) : undefined;
      if (f) used.add(f.id);
      return [f, t] as const;
    });
    // What is gone goes under what stays.
    for (const f of left) if (!used.has(f.id)) out.push({ from: f.id });
    for (const [f, t] of pairs) {
      if (!f) out.push({ to: t.id });
      else if (t.children.some((c) => c.props.name && f.children.some((d) => d.props.name === c.props.name))) {
        out.push({ from: f.id, to: t.id, own: true });
        level(f, t);
      } else out.push({ from: f.id, to: t.id });
    }
  };
  level(a, b);
  return out;
}

/** Whether a link may run with the variables as they are (`vars`): it has no condition, or it holds. */
export function holds(link: Interaction, vars: Vars): boolean {
  if (!link.when) return true;
  const now = vars[link.when.variable];
  // Values typed in a field are text: "3" equals 3, "true" equals true.
  return now === link.when.equals || String(now) === String(link.when.equals);
}

/** What a "set" link makes its variable, from its value `now`: the link's value, `now` plus `add`, or a flip. */
export function setTo(link: Interaction, now: VariableValue | undefined): VariableValue | undefined {
  if (typeof link.add === "number") return (typeof now === "number" ? now : Number(now) || 0) + link.add;
  if (link.value !== undefined) return link.value;
  return typeof now === "boolean" ? !now : undefined;
}

/** How a plain shape looks: one solid colour, its corners (a radius per corner, or round), its opacity. */
export interface PlainLook {
  color: RGBA;
  /** Top-left, top-right, bottom-right, bottom-left; "round" for an ellipse. */
  radius: [number, number, number, number] | "round";
  opacity: number;
}

/**
 * A node Smart animate can change smoothly instead of fading pictures: a rectangle or an ellipse (or a
 * frame drawn without what it holds, `own`) painted one solid colour, with no stroke, effect, rotation
 * or flip. Its colour, corners and opacity then move from one look to the other.
 */
export function plainLook(n: TreeNode, vars: Vars, own = false): PlainLook | null {
  const p = n.props;
  if (!(n.type === "rectangle" || n.type === "ellipse" || (n.type === "frame" && (own || !n.children.length)))) return null;
  if (p.rotation || p.flipX || p.flipY || (Array.isArray(p.effect) ? p.effect.length : p.effect)) return null;
  const strokes = Array.isArray(p.stroke) ? p.stroke : p.stroke ? [p.stroke] : [];
  if (strokes.length && p.strokeWidth !== 0) return null;
  const fills = Array.isArray(p.fill) ? p.fill : p.fill ? [p.fill] : [];
  const f = fills[0];
  if (fills.length > 1) return null;
  const solid = f === undefined ? "transparent" : typeof f === "string" ? f : f.type === "color" && f.enabled !== false ? f.color : null;
  if (solid === null) return null;
  let color: RGBA;
  try {
    color = colorOf(solid, vars);
  } catch {
    return null;
  }
  const num = (v: unknown) => {
    const r = resolveOr(v, vars, 0);
    return typeof r === "number" && Number.isFinite(r) ? Math.max(0, r) : 0;
  };
  const r = p.cornerRadius;
  const radius: PlainLook["radius"] = n.type === "ellipse" ? "round" : Array.isArray(r) ? [num(r[0]), num(r[1]), num(r[2]), num(r[3])] : [num(r), num(r), num(r), num(r)];
  const o = resolveOr(p.opacity, vars, 1);
  return { color, radius, opacity: typeof o === "number" ? Math.max(0, Math.min(1, o)) : 1 };
}

/** A look as CSS, its corners at `scale` (a corner can't be rounder than half the box). */
export function lookCss(look: PlainLook, scale: number): { backgroundColor: string; borderRadius: string; opacity: string } {
  const [r, g, b, a] = look.color;
  return {
    backgroundColor: `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`,
    borderRadius: look.radius === "round" ? "50%" : look.radius.map((x) => `${x * scale}px`).join(" "),
    opacity: String(look.opacity),
  };
}

