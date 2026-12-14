// What the canvas draws over the document while the person works (page coordinates): written by the
// pointer handling (gestures.ts) and the text editor, read by the drawing (canvas.ts).
import type { Box } from "../../layout/layout.js";

export type Line = { x1: number; y1: number; x2: number; y2: number };

/** A point of a path being drawn; `in` and `out` are its curve handles, if dragged out. */
export interface PenPoint {
  x: number;
  y: number;
  in?: { x: number; y: number };
  out?: { x: number; y: number };
}

export const overlay = {
  /** The selection box being dragged out. */
  marquee: null as Box | null,
  /** Snapping guides (red) while moving. */
  guides: [] as Line[],
  /** Where dragged nodes will land in a row or column. */
  drop: null as Line | null,
  /** Outlines of nodes being dragged to another place (they move when dropped). */
  ghosts: [] as Box[],
  /** The shape being drawn with a drawing tool. */
  draft: null as Box | null,
  /** A move is under way: handles, size pill and badge are hidden (as in Pen). */
  moving: false,
  /** A resize is under way: handles are hidden, the size pill stays. */
  resizing: false,
  /** The path being drawn with the pen: its points (with curve handles) and the pointer. */
  pen: null as { points: PenPoint[]; cursor: { x: number; y: number } | null } | null,
  /** A prototype link being dragged from the link handle: from which node, to where (page), onto which frame. */
  link: null as { from: string; to: { x: number; y: number }; target: string | null } | null,
  /** The text being typed into, with its caret and selected range (UTF-16 offsets). */
  editing: null as { id: string; start: number; end: number; since: number } | null,
};
