// Making prototype links from the editor: the link handle and the Properties panel write a node's
// `interactions` here. Reading them (arrows, hotspots, overlays) is doc/prototype.ts.
import type { Interaction, TreeNode } from "../doc/schema.js";
import * as docStore from "../doc/store.js";
import { interactionsOf } from "../doc/prototype.js";
import { doc, edit } from "./scene.js";

export * from "../doc/prototype.js";

/** A new link, as the link handle and the panel's + make it: on click, go to `destination` at once. */
export const newLink = (destination?: string): Interaction => ({ trigger: "click", action: destination ? "navigate" : "back", ...(destination && { destination }), transition: "instant" });

/** Replaces a node's links (none removes the property). */
export function setInteractions(id: string, list: Interaction[]): void {
  edit(() => docStore.exists(doc, id) && docStore.update(doc, id, { interactions: list.length ? list : null } as never));
}

/** Points the node's click at `destination`: its first "on click" link to a frame changes, or a new one is added. */
export function connect(node: TreeNode, destination: string): void {
  const list = interactionsOf(node).map((i) => ({ ...i }));
  const click = list.find((i) => i.trigger === "click" && (i.action === "navigate" || i.action === "overlay"));
  if (click) click.destination = destination;
  else list.push(newLink(destination));
  setInteractions(node.id, list);
}
