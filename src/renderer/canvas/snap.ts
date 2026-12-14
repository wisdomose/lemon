// Snapping while moving: the moved box's left, centre and right (and top, middle, bottom) line up with
// those of the nodes beside it and of its parent when within a few pixels, and red guides show what
// lined up (Pen draws them from edge to edge, with no distance labels: capture 35 and recording R2).
import type { Box } from "../../layout/layout.js";
import type { Line } from "./overlay.js";

export interface Snap {
  dx: number;
  dy: number;
  guides: Line[];
}

/** Where `box` snaps to among `others` (page coordinates), and the guides to draw. */
export function snapBox(box: Box, others: Box[], threshold: number): Snap {
  const n = others.length;
  if (!n) return { dx: 0, dy: 0, guides: [] };

  const mx0 = box.x;
  const mx1 = box.x + box.w / 2;
  const mx2 = box.x + box.w;
  let dx = 0;
  let bestAbsX = threshold + 1e-9;
  for (let m = 0; m < 3; m++) {
    const mv = m === 0 ? mx0 : m === 1 ? mx1 : mx2;
    for (let i = 0; i < n; i++) {
      const o = others[i]!;
      const t0 = o.x;
      const d0 = t0 - mv;
      const a0 = d0 < 0 ? -d0 : d0;
      if (a0 < bestAbsX) { bestAbsX = a0; dx = d0; }
      const t1 = o.x + o.w / 2;
      const d1 = t1 - mv;
      const a1 = d1 < 0 ? -d1 : d1;
      if (a1 < bestAbsX) { bestAbsX = a1; dx = d1; }
      const t2 = o.x + o.w;
      const d2 = t2 - mv;
      const a2 = d2 < 0 ? -d2 : d2;
      if (a2 < bestAbsX) { bestAbsX = a2; dx = d2; }
    }
  }
  if (bestAbsX > threshold) dx = 0;

  const my0 = box.y;
  const my1 = box.y + box.h / 2;
  const my2 = box.y + box.h;
  let dy = 0;
  let bestAbsY = threshold + 1e-9;
  for (let m = 0; m < 3; m++) {
    const mv = m === 0 ? my0 : m === 1 ? my1 : my2;
    for (let i = 0; i < n; i++) {
      const o = others[i]!;
      const t0 = o.y;
      const d0 = t0 - mv;
      const a0 = d0 < 0 ? -d0 : d0;
      if (a0 < bestAbsY) { bestAbsY = a0; dy = d0; }
      const t1 = o.y + o.h / 2;
      const d1 = t1 - mv;
      const a1 = d1 < 0 ? -d1 : d1;
      if (a1 < bestAbsY) { bestAbsY = a1; dy = d1; }
      const t2 = o.y + o.h;
      const d2 = t2 - mv;
      const a2 = d2 < 0 ? -d2 : d2;
      if (a2 < bestAbsY) { bestAbsY = a2; dy = d2; }
    }
  }
  if (bestAbsY > threshold) dy = 0;

  const movedX = box.x + dx;
  const movedY = box.y + dy;
  const movedW = box.w;
  const movedH = box.h;
  const guides: Line[] = [];

  for (let m = 0; m < 3; m++) {
    const x = m === 0 ? movedX : m === 1 ? movedX + movedW / 2 : movedX + movedW;
    let lined = false;
    let top = movedY;
    let bottom = movedY + movedH;
    for (let i = 0; i < n; i++) {
      const o = others[i]!;
      if (
        Math.abs(o.x - x) < 0.5 ||
        Math.abs(o.x + o.w / 2 - x) < 0.5 ||
        Math.abs(o.x + o.w - x) < 0.5
      ) {
        lined = true;
        if (o.y < top) top = o.y;
        if (o.y + o.h > bottom) bottom = o.y + o.h;
      }
    }
    if (lined) guides.push({ x1: x, y1: top, x2: x, y2: bottom });
  }

  for (let m = 0; m < 3; m++) {
    const y = m === 0 ? movedY : m === 1 ? movedY + movedH / 2 : movedY + movedH;
    let lined = false;
    let left = movedX;
    let right = movedX + movedW;
    for (let i = 0; i < n; i++) {
      const o = others[i]!;
      if (
        Math.abs(o.y - y) < 0.5 ||
        Math.abs(o.y + o.h / 2 - y) < 0.5 ||
        Math.abs(o.y + o.h - y) < 0.5
      ) {
        lined = true;
        if (o.x < left) left = o.x;
        if (o.x + o.w > right) right = o.x + o.w;
      }
    }
    if (lined) guides.push({ x1: left, y1: y, x2: right, y2: y });
  }

  return { dx, dy, guides };
}
