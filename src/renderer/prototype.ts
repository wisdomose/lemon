// Prototype links (a node's `interactions`): what the canvas draws as arrows, what the link handle
// writes, and what Present makes clickable. A link goes from any node to a top-level frame.
import type { Box } from "../layout/layout.js";
import type { Interaction, TreeNode } from "../doc/schema.js";
import * as docStore from "../doc/store.js";
import { doc, edit } from "./scene.js";

export const interactionsOf = (n: TreeNode): Interaction[] => (Array.isArray(n.props.interactions) ? n.props.interactions : []);

/** A new link, as the link handle and the panel's + make it: on click, go to `destination` at once. */
export const newLink = (destination?: string): Interaction => ({ trigger: "click", action: destination ? "navigate" : "back", ...(destination && { destination }), transition: "instant" });

/** Replaces a node's links (none removes the property). */
export function setInteractions(id: string, list: Interaction[]): void {
  edit(() => docStore.exists(doc, id) && docStore.update(doc, id, { interactions: list.length ? list : null } as never));
}

/** Points the node's click at `destination`: its first "on click" link changes, or a new one is added. */
export function connect(node: TreeNode, destination: string): void {
  const list = interactionsOf(node).map((i) => ({ ...i }));
  const click = list.find((i) => i.trigger === "click" && i.action !== "url");
  if (click) Object.assign(click, { action: "navigate", destination });
  else list.push(newLink(destination));
  setInteractions(node.id, list);
}

/** Every "go to a frame" link from these nodes and what is inside them (for the canvas's arrows). */
export function linksFrom(roots: TreeNode[]): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  const walk = (n: TreeNode) => {
    for (const i of interactionsOf(n)) if (i.action === "navigate" && i.destination) out.push({ from: n.id, to: i.destination });
    n.children.forEach(walk);
  };
  roots.forEach(walk);
  return out;
}

/** The top-level frame holding a node (the node itself when it is one). */
export function screenOf(tree: TreeNode, id: string): TreeNode | undefined {
  const holds = (n: TreeNode): boolean => n.id === id || n.children.some(holds);
  return tree.children.find((f) => f.type === "frame" && holds(f));
}

/** The top-level frame under a page point, other than `except` (a link's target). */
export function frameAt(tree: TreeNode, boxes: Map<string, Box>, x: number, y: number, except?: string): TreeNode | undefined {
  for (let i = tree.children.length - 1; i >= 0; i--) {
    const f = tree.children[i]!;
    const b = boxes.get(f.id);
    if (f.type === "frame" && f.id !== except && f.props.enabled !== false && b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return f;
  }
  return undefined;
}

export interface Hotspot {
  id: string;
  /** In the frame's own pixels, from its top-left. */
  box: Box;
  link: Interaction;
}

/** What can be pressed in a frame shown in Present: visible nodes with an "on click" link, topmost last. */
export function hotspots(frame: TreeNode, boxes: Map<string, Box>): Hotspot[] {
  const origin = boxes.get(frame.id);
  if (!origin) return [];
  const out: Hotspot[] = [];
  const walk = (n: TreeNode) => {
    if (n.props.enabled === false) return;
    const link = interactionsOf(n).find((i) => i.trigger === "click");
    const b = boxes.get(n.id);
    if (link && b) out.push({ id: n.id, link, box: { x: b.x - origin.x, y: b.y - origin.y, w: b.w, h: b.h } });
    n.children.forEach(walk);
  };
  walk(frame);
  return out;
}

/** The frame's "after a delay" link, if it has one. */
export const delayed = (frame: TreeNode): Interaction | undefined => interactionsOf(frame).find((i) => i.trigger === "delay");
