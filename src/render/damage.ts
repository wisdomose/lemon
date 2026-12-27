// What a change repaints. Each node's painted bounds (its box grown by what it paints outside it:
// strokes, shadows, a layer blur, text running over; turned and flipped as its ancestors are), each
// node's reach (its bounds and all its children's), and, between two scenes, the damage: the old and
// new bounds of every node that changed, in page coordinates. Unchanged top-level frames are the same
// objects (doc/incremental.ts), so they cost nothing to compare.
import type { Effect, NodeProps, TreeNode, Vars } from "../doc/schema.js";
import { resolveOr } from "../doc/values.js";
import { ChunkedBoxMap, isOff, num, resolveThemeVars, type Box, type BoxLookup } from "../layout/layout.js";
import { isEnabled, type TextEngine } from "../text/paragraph.js";
import { strokeSides } from "./draw.js";

export { ChunkedBoxMap, type BoxLookup };

export interface Bounds<L extends BoxLookup = BoxLookup> {
  /** What each node paints itself, page coordinates. */
  own: L;
  /** What each node and its children paint. */
  reach: L;
  /** Nodes whose drawing reads what is behind them (a background blur, a shader). */
  readsBehind: string[];
}

/** A scene as damage needs it. */
export interface Drawn {
  tree: TreeNode;
  boxes: BoxLookup;
  vars: Vars;
}

export const union = (a: Box | undefined, b: Box | undefined): Box | undefined => {
  if (!a) return b;
  if (!b) return a;
  const x = a.x < b.x ? a.x : b.x;
  const y = a.y < b.y ? a.y : b.y;
  const r = a.x + a.w > b.x + b.w ? a.x + a.w : b.x + b.w;
  const bt = a.y + a.h > b.y + b.h ? a.y + a.h : b.y + b.h;
  return { x, y, w: r - x, h: bt - y };
};
export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const sameBox = (a: Box | undefined, b: Box | undefined) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

type Matrix = [number, number, number, number, number, number]; // a b c d e f: x' = a x + c y + e
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const sameMatrix = (a: Matrix, b: Matrix) =>
  a === b || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5]);
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

function transformed(m: Matrix, x: number, y: number, w: number, h: number): Box {
  if (m === IDENTITY) return { x, y, w, h };
  const x1 = x + w;
  const y1 = y + h;
  const a = m[0], bb = m[1], c = m[2], d = m[3], e = m[4], f = m[5];
  const px0 = a * x + c * y + e, py0 = bb * x + d * y + f;
  const px1 = a * x1 + c * y + e, py1 = bb * x1 + d * y + f;
  const px2 = a * x + c * y1 + e, py2 = bb * x + d * y1 + f;
  const px3 = a * x1 + c * y1 + e, py3 = bb * x1 + d * y1 + f;
  const minX = Math.min(px0, px1, px2, px3);
  const minY = Math.min(py0, py1, py2, py3);
  const maxX = Math.max(px0, px1, px2, px3);
  const maxY = Math.max(py0, py1, py2, py3);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** A little more than antialiasing reaches, in page units. */
const EDGE = 2;

function readsBehindNode(p: NodeProps): boolean {
  const ef = p.effect;
  if (ef !== undefined) {
    if (Array.isArray(ef)) {
      for (let i = 0; i < ef.length; i++) {
        const e = ef[i] as Effect | undefined;
        if (e && (e.type === "background_blur" || e.type === "shader")) return true;
      }
    } else if (ef && ((ef as Effect).type === "background_blur" || (ef as Effect).type === "shader")) {
      return true;
    }
  }
  const fl = p.fill;
  if (fl !== undefined) {
    if (Array.isArray(fl)) {
      for (let i = 0; i < fl.length; i++) {
        const f = fl[i] as { type?: string } | string | undefined;
        if (f && typeof f === "object" && f.type === "shader") return true;
      }
    } else if (fl && typeof fl === "object" && (fl as { type?: string }).type === "shader") {
      return true;
    }
  }
  return false;
}

// Reusable 4-element margin scalars to avoid per-node `{ l, t, r, b }` object allocations across 377k nodes.
let mL = 0, mT = 0, mR = 0, mB = 0;

/** Computes what a node paints outside its box into `(mL, mT, mR, mB)`. */
function computeMargin(node: TreeNode, box: Box, vars: Vars, text?: TextEngine): void {
  const p = node.props;
  let m = EDGE;
  const sw = p.strokeWidth;
  if (p.stroke !== undefined && sw !== undefined) {
    let stroke = 0;
    if (typeof sw === "number") {
      stroke = sw > 0 ? sw : 0;
    } else if (typeof sw === "string") {
      stroke = Math.max(0, num(sw, vars));
    } else {
      const sides = strokeSides(sw, vars);
      stroke = Math.max(sides[0], sides[1], sides[2], sides[3]);
    }
    if (stroke > 0) m += stroke * 2;
  }
  let el = 0, et = 0, er = 0, eb = 0;
  const eff = p.effect;
  if (eff !== undefined) {
    const applyEff = (e: Effect | undefined) => {
      if (!e || !isEnabled(e, vars)) return;
      if (e.type === "shadow" && (e.shadowType ?? "outer") === "outer") {
        const blur = num(e.blur, vars, 0) * 1.5 + Math.abs(num((e as { spread?: unknown }).spread, vars, 0));
        const ox = num(e.offset?.x, vars, 0);
        const oy = num(e.offset?.y, vars, 0);
        if (blur - ox > el) el = blur - ox;
        if (blur + ox > er) er = blur + ox;
        if (blur - oy > et) et = blur - oy;
        if (blur + oy > eb) eb = blur + oy;
      } else if (e.type === "blur") {
        m += num((e as { radius?: unknown }).radius, vars, 0) * 1.5;
      }
    };
    if (Array.isArray(eff)) {
      for (let i = 0; i < eff.length; i++) applyEff(eff[i] as Effect | undefined);
    } else {
      applyEff(eff as Effect | undefined);
    }
  }
  let below = 0;
  if (node.type === "text") {
    const size = num(p.fontSize, vars, 14);
    m += size * 0.5;
    if (p.textGrowth === "fixed-width-height" && text) {
      const rawContent = p.content;
      let skipMeasure = false;
      if (typeof rawContent === "string" && !rawContent.startsWith("$") && !rawContent.includes("\n")) {
        const ls = p.letterSpacing === undefined ? 0 : Math.max(0, num(p.letterSpacing, vars, 0));
        const lhVal = p.lineHeight === undefined ? undefined : num(p.lineHeight, vars, 0) || undefined;
        const maxLineH = (lhVal !== undefined ? lhVal : 1.75) * size;
        if (maxLineH <= box.h && (rawContent.length === 0 || rawContent.length * (size * 1.6 + ls) <= box.w - 4)) {
          skipMeasure = true;
        }
      }
      if (!skipMeasure) {
        try {
          const h = text.measureHeight(p, vars, box.w);
          below = Math.max(0, h - box.h);
        } catch {
          below = box.h * 4;
        }
      }
    }
  }
  if (node.type === "icon") m += 2;
  mL = m + el;
  mT = m + et;
  mR = m + er;
  mB = m + eb + below;
}

function nodeMatrix(n: TreeNode, box: Box, v: Vars, m: Matrix): Matrix {
  const p = n.props;
  if (!p.rotation && !p.flipX && !p.flipY) return m;
  const turn = num(p.rotation, v, 0);
  const flipX = resolveOr(p.flipX, v, false) === true;
  const flipY = resolveOr(p.flipY, v, false) === true;
  if (!turn && !flipX && !flipY) return m;
  const a = (-turn * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const rot: Matrix = [cos, sin, -sin, cos, box.x - cos * box.x + sin * box.y, box.y - sin * box.x - cos * box.y];
  const flip: Matrix = [flipX ? -1 : 1, 0, 0, flipY ? -1 : 1, flipX ? 2 * box.x : 0, flipY ? 2 * box.y : 0];
  let here = multiply(m === IDENTITY ? IDENTITY : m, rot);
  here = multiply(here, flip);
  return here;
}

/** Painted bounds of every node under `root` (a scene's tree or one top-level frame). */
export function paintedBounds(root: TreeNode, boxes: BoxLookup, vars: Vars, text?: TextEngine, into?: Bounds<Map<string, Box>>): Bounds<Map<string, Box>> {
  const out: Bounds<Map<string, Box>> = into ?? { own: new Map(), reach: new Map(), readsBehind: [] };
  const walk = (n: TreeNode, v: Vars, m: Matrix): Box | undefined => {
    if (n.props.theme) v = resolveThemeVars(v, n.props.theme);
    if (isOff(n.props, v)) return undefined;
    const box = boxes.get(n.id);
    let here = m;
    let own: Box | undefined;
    if (box) {
      const np = n.props;
      if (
        np.stroke === undefined &&
        np.effect === undefined &&
        np.rotation === undefined &&
        np.flipX === undefined &&
        np.flipY === undefined &&
        n.type !== "text" &&
        n.type !== "icon"
      ) {
        own =
          here === IDENTITY
            ? { x: box.x - EDGE, y: box.y - EDGE, w: box.w + EDGE * 2, h: box.h + EDGE * 2 }
            : transformed(here, box.x - EDGE, box.y - EDGE, box.w + EDGE * 2, box.h + EDGE * 2);
        out.own.set(n.id, own);
        if (np.fill !== undefined && typeof np.fill === "object" && readsBehindNode(np)) out.readsBehind.push(n.id);
      } else {
        here = nodeMatrix(n, box, v, m);
        computeMargin(n, box, v, text);
        own = transformed(here, box.x - mL, box.y - mT, box.w + mL + mR, box.h + mT + mB);
        out.own.set(n.id, own);
        if (readsBehindNode(np)) out.readsBehind.push(n.id);
      }
    }
    const ch = n.children;
    if (ch.length === 0) {
      if (own) out.reach.set(n.id, own);
      return own;
    }
    let rx0 = own ? own.x : Infinity;
    let ry0 = own ? own.y : Infinity;
    let rx1 = own ? own.x + own.w : -Infinity;
    let ry1 = own ? own.y + own.h : -Infinity;
    let hasReach = !!own;
    for (let i = 0; i < ch.length; i++) {
      const cb = walk(ch[i]!, v, here);
      if (cb) {
        hasReach = true;
        if (cb.x < rx0) rx0 = cb.x;
        if (cb.y < ry0) ry0 = cb.y;
        const cx1 = cb.x + cb.w;
        const cy1 = cb.y + cb.h;
        if (cx1 > rx1) rx1 = cx1;
        if (cy1 > ry1) ry1 = cy1;
      }
    }
    if (!hasReach) return undefined;
    const reach: Box = own && rx0 === own.x && ry0 === own.y && rx1 === own.x + own.w && ry1 === own.y + own.h
      ? own
      : { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 };
    out.reach.set(n.id, reach);
    return reach;
  };
  walk(root, vars, IDENTITY);
  return out;
}

// ---- Hierarchical Subtree Bounds Caching & Zero-Copy Lookups ---------------------------------
const OFF_BOX: Box = { x: NaN, y: NaN, w: -1, h: -1 };

class OwnBoxLookup implements BoxLookup {
  constructor(
    private readonly boxes: BoxLookup,
    private readonly special: BoxLookup,
  ) {}
  get(id: string): Box | undefined {
    const sp = this.special.get(id);
    if (sp !== undefined) return sp === OFF_BOX ? undefined : sp;
    const b = this.boxes.get(id);
    return b ? { x: b.x - EDGE, y: b.y - EDGE, w: b.w + EDGE * 2, h: b.h + EDGE * 2 } : undefined;
  }
  has(id: string): boolean {
    const sp = this.special.get(id);
    if (sp !== undefined) return sp !== OFF_BOX;
    return this.boxes.has(id);
  }
}

class ReachBoxLookup implements BoxLookup {
  constructor(
    private readonly own: BoxLookup,
    private readonly diff: BoxLookup,
  ) {}
  get(id: string): Box | undefined {
    return this.diff.get(id) ?? this.own.get(id);
  }
  has(id: string): boolean {
    return this.diff.has(id) || this.own.has(id);
  }
}

interface SubtreeBoundsEntry {
  vars: Vars;
  m: Matrix;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  hasReach: boolean;
  reachX: number;
  reachY: number;
  reachW: number;
  reachH: number;
  ids: string[];
  owns: (Box | undefined)[];
  reaches: (Box | undefined)[];
  readsBehind: string[];
}

interface TopSceneBounds {
  specialOwn: Map<string, Box>;
  reachDiff: Map<string, Box>;
  readsBehind: string[];
}

let retX = 0;
let retY = 0;
let retW = 0;
let retH = 0;

function collectOffFast(n: TreeNode, specialOwn: Map<string, Box>): void {
  specialOwn.set(n.id, OFF_BOX);
  const ch = n.children;
  for (let i = 0; i < ch.length; i++) collectOffFast(ch[i]!, specialOwn);
}

function collectOffGeneric(n: TreeNode, boxes: BoxLookup, specialOwn: Map<string, Box>, idsOut?: string[]): void {
  if (idsOut) idsOut.push(n.id);
  if (boxes.has(n.id)) specialOwn.set(n.id, OFF_BOX);
  const ch = n.children;
  for (let i = 0; i < ch.length; i++) collectOffGeneric(ch[i]!, boxes, specialOwn, idsOut);
}

function walkSceneFast(
  n: TreeNode,
  boxes: Map<string, Box>,
  specialOwn: Map<string, Box>,
  reachDiff: Map<string, Box>,
  readsBehind: string[],
  v: Vars,
  m: Matrix,
  text: TextEngine | undefined,
): boolean {
  if (n.props.theme) v = resolveThemeVars(v, n.props.theme);
  const np = n.props;
  if (np.enabled === false || (np.enabled !== undefined && np.enabled !== true && resolveOr(np.enabled, v, true) === false)) {
    collectOffFast(n, specialOwn);
    return false;
  }
  const box = boxes.get(n.id);
  let here = m;
  let hasOwn = false;
  let ownX = 0;
  let ownY = 0;
  let ownW = 0;
  let ownH = 0;
  if (box) {
    hasOwn = true;
    if (here === IDENTITY && np.rotation === undefined && np.flipX === undefined && np.flipY === undefined) {
      if (np.stroke === undefined && np.effect === undefined) {
        if (n.type !== "text" && n.type !== "icon") {
          ownX = box.x - EDGE;
          ownY = box.y - EDGE;
          ownW = box.w + EDGE * 2;
          ownH = box.h + EDGE * 2;
          if (np.fill !== undefined && typeof np.fill === "object" && readsBehindNode(np)) readsBehind.push(n.id);
        } else if (n.type === "text" && np.textGrowth !== "fixed-width-height") {
          const fsRaw = np.fontSize;
          const fs = typeof fsRaw === "number" ? (Number.isFinite(fsRaw) ? fsRaw : 14) : fsRaw === undefined ? 14 : num(fsRaw, v, 14);
          const pad = EDGE + fs * 0.5;
          ownX = box.x - pad;
          ownY = box.y - pad;
          ownW = box.w + pad * 2;
          ownH = box.h + pad * 2;
          specialOwn.set(n.id, { x: ownX, y: ownY, w: ownW, h: ownH });
          if (np.fill !== undefined && typeof np.fill === "object" && readsBehindNode(np)) readsBehind.push(n.id);
        } else {
          computeMargin(n, box, v, text);
          ownX = box.x - mL;
          ownY = box.y - mT;
          ownW = box.w + mL + mR;
          ownH = box.h + mT + mB;
          specialOwn.set(n.id, { x: ownX, y: ownY, w: ownW, h: ownH });
          if (readsBehindNode(np)) readsBehind.push(n.id);
        }
      } else {
        computeMargin(n, box, v, text);
        ownX = box.x - mL;
        ownY = box.y - mT;
        ownW = box.w + mL + mR;
        ownH = box.h + mT + mB;
        specialOwn.set(n.id, { x: ownX, y: ownY, w: ownW, h: ownH });
        if (readsBehindNode(np)) readsBehind.push(n.id);
      }
    } else {
      here = nodeMatrix(n, box, v, m);
      computeMargin(n, box, v, text);
      const own = transformed(here, box.x - mL, box.y - mT, box.w + mL + mR, box.h + mT + mB);
      specialOwn.set(n.id, own);
      ownX = own.x;
      ownY = own.y;
      ownW = own.w;
      ownH = own.h;
      if (readsBehindNode(np)) readsBehind.push(n.id);
    }
  }
  const ch = n.children;
  if (ch.length === 0) {
    if (!hasOwn) return false;
    retX = ownX;
    retY = ownY;
    retW = ownW;
    retH = ownH;
    return true;
  }
  let rx0 = hasOwn ? ownX : Infinity;
  let ry0 = hasOwn ? ownY : Infinity;
  let rx1 = hasOwn ? ownX + ownW : -Infinity;
  let ry1 = hasOwn ? ownY + ownH : -Infinity;
  let hasReach = hasOwn;
  for (let i = 0; i < ch.length; i++) {
    if (walkSceneFast(ch[i]!, boxes, specialOwn, reachDiff, readsBehind, v, here, text)) {
      hasReach = true;
      if (retX < rx0) rx0 = retX;
      if (retY < ry0) ry0 = retY;
      const cx1 = retX + retW;
      const cy1 = retY + retH;
      if (cx1 > rx1) rx1 = cx1;
      if (cy1 > ry1) ry1 = cy1;
    }
  }
  if (!hasReach) return false;
  if (hasOwn && rx0 === ownX && ry0 === ownY && rx1 === ownX + ownW && ry1 === ownY + ownH) {
    retX = ownX;
    retY = ownY;
    retW = ownW;
    retH = ownH;
    return true;
  }
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  reachDiff.set(n.id, { x: rx0, y: ry0, w: rw, h: rh });
  retX = rx0;
  retY = ry0;
  retW = rw;
  retH = rh;
  return true;
}

function walkSceneCached(
  n: TreeNode,
  top: TreeNode,
  boxes: BoxLookup,
  boxesMap: Map<string, Box> | undefined,
  specialOwn: Map<string, Box>,
  reachDiff: Map<string, Box>,
  readsBehind: string[],
  innerCache: WeakMap<TreeNode, SubtreeBoundsEntry>,
  recordInner: boolean,
  outerV: Vars,
  m: Matrix,
  text: TextEngine | undefined,
  idsOut?: string[],
): boolean {
  const v = n.props.theme ? resolveThemeVars(outerV, n.props.theme) : outerV;
  if (isOff(n.props, v)) {
    collectOffGeneric(n, boxes, specialOwn, idsOut);
    return false;
  }
  const box = boxesMap ? boxesMap.get(n.id) : boxes.get(n.id);

  if (n !== top && n.children.length > 0 && box) {
    const hit = innerCache.get(n);
    if (hit && hit.vars === outerV && hit.boxW === box.w && hit.boxH === box.h) {
      const dx = box.x - hit.boxX;
      const dy = box.y - hit.boxY;
      const canShift = m === IDENTITY && hit.m === IDENTITY;
      const canExact = !canShift && dx === 0 && dy === 0 && sameMatrix(m, hit.m);
      if (canShift || canExact) {
        const { ids, owns, reaches, readsBehind: subRb } = hit;
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i]!;
          const o = owns[i];
          const r = reaches[i];
          if (o) specialOwn.set(id, o === OFF_BOX ? OFF_BOX : dx === 0 && dy === 0 ? o : { x: o.x + dx, y: o.y + dy, w: o.w, h: o.h });
          if (r) reachDiff.set(id, dx === 0 && dy === 0 ? r : { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
          if (idsOut) idsOut.push(id);
        }
        for (let i = 0; i < subRb.length; i++) readsBehind.push(subRb[i]!);
        if (!hit.hasReach) return false;
        retX = hit.reachX + dx;
        retY = hit.reachY + dy;
        retW = hit.reachW;
        retH = hit.reachH;
        return true;
      }
    }
  }

  const shouldRecord = recordInner && n !== top && n.children.length > 0 && !!box;
  const rbStart = shouldRecord ? readsBehind.length : 0;
  const recIds: string[] | undefined = shouldRecord ? [] : undefined;
  if (recIds) recIds.push(n.id);
  if (idsOut) idsOut.push(n.id);

  let here = m;
  let hasOwn = false;
  let ownX = 0;
  let ownY = 0;
  let ownW = 0;
  let ownH = 0;
  if (box) {
    hasOwn = true;
    const np = n.props;
    if (
      here === IDENTITY &&
      np.stroke === undefined &&
      np.effect === undefined &&
      np.rotation === undefined &&
      np.flipX === undefined &&
      np.flipY === undefined &&
      n.type !== "text" &&
      n.type !== "icon"
    ) {
      ownX = box.x - EDGE;
      ownY = box.y - EDGE;
      ownW = box.w + EDGE * 2;
      ownH = box.h + EDGE * 2;
      if (np.fill !== undefined && typeof np.fill === "object" && readsBehindNode(np)) readsBehind.push(n.id);
    } else {
      here = nodeMatrix(n, box, v, m);
      computeMargin(n, box, v, text);
      const own = transformed(here, box.x - mL, box.y - mT, box.w + mL + mR, box.h + mT + mB);
      specialOwn.set(n.id, own);
      ownX = own.x;
      ownY = own.y;
      ownW = own.w;
      ownH = own.h;
      if (readsBehindNode(np)) readsBehind.push(n.id);
    }
  }

  const ch = n.children;
  if (ch.length === 0) {
    if (shouldRecord && box && recIds) {
      if (idsOut) {
        for (let i = 1; i < recIds.length; i++) idsOut.push(recIds[i]!);
      }
      innerCache.set(n, {
        vars: outerV,
        m,
        boxX: box.x,
        boxY: box.y,
        boxW: box.w,
        boxH: box.h,
        hasReach: hasOwn,
        reachX: ownX,
        reachY: ownY,
        reachW: ownW,
        reachH: ownH,
        ids: recIds,
        owns: [specialOwn.get(n.id)],
        reaches: [undefined],
        readsBehind: readsBehind.slice(rbStart),
      });
    }
    if (!hasOwn) return false;
    retX = ownX;
    retY = ownY;
    retW = ownW;
    retH = ownH;
    return true;
  }

  let rx0 = hasOwn ? ownX : Infinity;
  let ry0 = hasOwn ? ownY : Infinity;
  let rx1 = hasOwn ? ownX + ownW : -Infinity;
  let ry1 = hasOwn ? ownY + ownH : -Infinity;
  let hasReach = hasOwn;

  const childIdsCollector = recIds ?? idsOut;
  for (let i = 0; i < ch.length; i++) {
    if (walkSceneCached(ch[i]!, top, boxes, boxesMap, specialOwn, reachDiff, readsBehind, innerCache, recordInner, v, here, text, childIdsCollector)) {
      hasReach = true;
      if (retX < rx0) rx0 = retX;
      if (retY < ry0) ry0 = retY;
      const cx1 = retX + retW;
      const cy1 = retY + retH;
      if (cx1 > rx1) rx1 = cx1;
      if (cy1 > ry1) ry1 = cy1;
    }
  }

  let reachX = 0;
  let reachY = 0;
  let reachW = 0;
  let reachH = 0;
  if (hasReach) {
    if (hasOwn && rx0 === ownX && ry0 === ownY && rx1 === ownX + ownW && ry1 === ownY + ownH) {
      reachX = ownX;
      reachY = ownY;
      reachW = ownW;
      reachH = ownH;
    } else {
      reachX = rx0;
      reachY = ry0;
      reachW = rx1 - rx0;
      reachH = ry1 - ry0;
      reachDiff.set(n.id, { x: reachX, y: reachY, w: reachW, h: reachH });
    }
  }

  if (shouldRecord && box && recIds) {
    if (idsOut) {
      for (let i = 1; i < recIds.length; i++) idsOut.push(recIds[i]!);
    }
    const owns = new Array<Box | undefined>(recIds.length);
    const reaches = new Array<Box | undefined>(recIds.length);
    for (let i = 0; i < recIds.length; i++) {
      const id = recIds[i]!;
      owns[i] = specialOwn.get(id);
      reaches[i] = reachDiff.get(id);
    }
    innerCache.set(n, {
      vars: outerV,
      m,
      boxX: box.x,
      boxY: box.y,
      boxW: box.w,
      boxH: box.h,
      hasReach,
      reachX,
      reachY,
      reachW,
      reachH,
      ids: recIds,
      owns,
      reaches,
      readsBehind: readsBehind.slice(rbStart),
    });
  }

  if (!hasReach) return false;
  retX = reachX;
  retY = reachY;
  retW = reachW;
  retH = reachH;
  return true;
}

function paintedBoundsScene(
  top: TreeNode,
  boxes: BoxLookup,
  vars: Vars,
  text: TextEngine | undefined,
  innerCache: WeakMap<TreeNode, SubtreeBoundsEntry>,
  recordInner = true,
  allowInner = true,
): TopSceneBounds {
  const boxesMap = boxes instanceof Map ? boxes : undefined;
  const specialOwn = new Map<string, Box>();
  const reachDiff = new Map<string, Box>();
  const readsBehind: string[] = [];
  const useInnerCache = allowInner && (boxesMap ? boxesMap.size >= 1024 : top.children.length >= 32);
  if (!useInnerCache && boxesMap) {
    walkSceneFast(top, boxesMap, specialOwn, reachDiff, readsBehind, vars, IDENTITY, text);
  } else {
    walkSceneCached(top, top, boxes, boxesMap, specialOwn, reachDiff, readsBehind, innerCache, recordInner, vars, IDENTITY, text);
  }
  return { specialOwn, reachDiff, readsBehind };
}

/** Each top-level frame's bounds, by the frame object (unchanged frames are the same object, laid out the same). */
export type BoundsCache = WeakMap<
  TreeNode,
  Bounds & { box: Box | undefined; vars?: Vars; specialOwn?: Map<string, Box>; reachDiff?: Map<string, Box> }
>;

interface SceneBoundsState {
  lastVars: Vars | undefined;
  /** The fonts' generation the kept bounds were measured with (see FontLibrary.generation). */
  lastFonts: number;
  lastTops: readonly TreeNode[];
  lastById: Map<string, TreeNode>;
  lastSpecialOwn: ChunkedBoxMap | undefined;
  lastReachDiff: ChunkedBoxMap | undefined;
  innerCache: WeakMap<TreeNode, SubtreeBoundsEntry>;
}

const sceneBoundsState = new WeakMap<BoundsCache, SceneBoundsState>();

function getSceneBoundsState(cache: BoundsCache): SceneBoundsState {
  let st = sceneBoundsState.get(cache);
  if (!st) {
    st = { lastVars: undefined, lastFonts: 0, lastTops: [], lastById: new Map(), lastSpecialOwn: undefined, lastReachDiff: undefined, innerCache: new WeakMap() };
    sceneBoundsState.set(cache, st);
  }
  return st;
}

/** The bounds of every node in a scene, worked out again only for top-level frames that changed (zero-copy ChunkedBoxMap). */
export function sceneBounds(s: Drawn, cache: BoundsCache, text?: TextEngine): Bounds {
  const st = getSceneBoundsState(cache);
  const fonts = text?.fonts.generation ?? 0;
  const varsMatch = st.lastVars === s.vars && st.lastFonts === fonts;
  if (!varsMatch) {
    st.lastTops = [];
    st.lastById.clear();
    st.lastSpecialOwn = undefined;
    st.lastReachDiff = undefined;
    st.innerCache = new WeakMap();
  }

  const tops = s.tree.children;
  const specialOwnMaps: Map<string, Box>[] = new Array(tops.length);
  const reachDiffMaps: Map<string, Box>[] = new Array(tops.length);
  const readsBehind: string[] = [];
  const changedIndices: number[] = [];
  const chunkedBoxes = s.boxes instanceof ChunkedBoxMap ? s.boxes : undefined;
  let structureExact = varsMatch && tops.length === st.lastTops.length;

  for (let i = 0; i < tops.length; i++) {
    const top = tops[i]!;
    if (structureExact && st.lastTops[i]!.id !== top.id) structureExact = false;
    const topBoxes = chunkedBoxes?.chunkAt(i, top.id) ?? s.boxes;
    const box = topBoxes.get(top.id);
    let b = cache.get(top);
    if (!b || b.box !== box || b.vars !== s.vars || !b.specialOwn || !b.reachDiff) {
      changedIndices.push(i);
      const isEdit = varsMatch && st.lastById.has(top.id);
      const computed = paintedBoundsScene(top, topBoxes, s.vars, text, st.innerCache, !isEdit, tops.length <= 32 || top.children.length >= 64);
      const topOwn = new OwnBoxLookup(topBoxes, computed.specialOwn);
      b = {
        own: topOwn,
        reach: new ReachBoxLookup(topOwn, computed.reachDiff),
        specialOwn: computed.specialOwn,
        reachDiff: computed.reachDiff,
        readsBehind: computed.readsBehind,
        box,
        vars: s.vars,
      };
      cache.set(top, b);
    }
    specialOwnMaps[i] = b.specialOwn!;
    reachDiffMaps[i] = b.reachDiff!;
    if (b.readsBehind.length) {
      for (let j = 0; j < b.readsBehind.length; j++) readsBehind.push(b.readsBehind[j]!);
    }
  }

  let removedOwn: Map<string, Box>[] | undefined;
  let removedReachDiff: Map<string, Box>[] | undefined;
  if (varsMatch && st.lastById.size > 0) {
    for (let ci = 0; ci < changedIndices.length; ci++) {
      const idx = changedIndices[ci]!;
      const top = tops[idx]!;
      const oldTop = st.lastById.get(top.id);
      if (oldTop && oldTop !== top) {
        const oldB = cache.get(oldTop);
        if (oldB) {
          if (oldB.specialOwn && oldB.specialOwn !== specialOwnMaps[idx]) (removedOwn ??= []).push(oldB.specialOwn);
          if (oldB.reachDiff && oldB.reachDiff !== reachDiffMaps[idx]) (removedReachDiff ??= []).push(oldB.reachDiff);
        }
      }
    }
    if (!structureExact) {
      const nextIds = new Set<string>();
      for (let i = 0; i < tops.length; i++) nextIds.add(tops[i]!.id);
      for (const [id, oldTop] of st.lastById) {
        if (!nextIds.has(id)) {
          const oldB = cache.get(oldTop);
          if (oldB) {
            if (oldB.specialOwn) (removedOwn ??= []).push(oldB.specialOwn);
            if (oldB.reachDiff) (removedReachDiff ??= []).push(oldB.reachDiff);
          }
        }
      }
      st.lastById.clear();
      for (let i = 0; i < tops.length; i++) st.lastById.set(tops[i]!.id, tops[i]!);
    } else {
      for (let ci = 0; ci < changedIndices.length; ci++) {
        const top = tops[changedIndices[ci]!]!;
        st.lastById.set(top.id, top);
      }
    }
  } else {
    st.lastById.clear();
    for (let i = 0; i < tops.length; i++) st.lastById.set(tops[i]!.id, tops[i]!);
  }

  const specialOwn = ChunkedBoxMap.build(tops, specialOwnMaps, varsMatch ? st.lastSpecialOwn : undefined, changedIndices, removedOwn, structureExact);
  const own = new OwnBoxLookup(s.boxes, specialOwn);
  const reachDiff = ChunkedBoxMap.build(tops, reachDiffMaps, varsMatch ? st.lastReachDiff : undefined, changedIndices, removedReachDiff, structureExact);
  const reach = new ReachBoxLookup(own, reachDiff);
  st.lastVars = s.vars;
  st.lastFonts = fonts;
  st.lastTops = tops;
  st.lastSpecialOwn = specialOwn;
  st.lastReachDiff = reachDiff;

  return { own, reach, readsBehind };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  for (const k in ao) {
    const av = ao[k];
    if (av !== undefined && !deepEqual(av, bo[k])) return false;
  }
  for (const k in bo) {
    if (bo[k] !== undefined && ao[k] === undefined) return false;
  }
  return true;
}

const propsSame = (a: TreeNode, b: TreeNode) => a.props === b.props || (a.type === b.type && deepEqual(a.props, b.props));

/**
 * The areas (page coordinates) to paint again going from scene `a` to `b`: for each node added,
 * removed, changed or moved, where it was and where it is. A node whose own properties changed takes
 * its children's areas too (its opacity, clip or turn reaches them). Then anything that reads what is
 * behind it (a background blur, a shader) and sits over damage is painted again whole.
 */
export function damage(a: Drawn, ab: Bounds, b: Drawn, bb: Bounds): Box[] {
  const out: Box[] = [];
  const add = (box: Box | undefined) => box && box.w > 0 && box.h > 0 && out.push(box);
  const aChunked = a.boxes instanceof ChunkedBoxMap ? a.boxes : undefined;
  const bChunked = b.boxes instanceof ChunkedBoxMap ? b.boxes : undefined;
  const compare = (x: TreeNode, y: TreeNode) => {
    if (x === y && sameBox(a.boxes.get(x.id), b.boxes.get(y.id))) {
      // The same subtree; only where the layout moved things (its parent changed size, say).
      if (sameSubtreeBoxes(x, a.boxes, b.boxes)) return;
    }
    if (!propsSame(x, y)) {
      add(ab.reach.get(x.id));
      add(bb.reach.get(y.id));
      return;
    }
    if (!sameBox(ab.own.get(x.id), bb.own.get(y.id))) {
      add(ab.own.get(x.id));
      add(bb.own.get(y.id));
    }
    const xCh = x.children;
    const yCh = y.children;
    let order = xCh.length !== yCh.length;
    if (!order) {
      for (let i = 0; i < xCh.length; i++) {
        if (xCh[i]!.id !== yCh[i]!.id) {
          order = true;
          break;
        }
      }
    }
    if (!order) {
      for (let i = 0; i < yCh.length; i++) compare(xCh[i]!, yCh[i]!);
      return;
    }
    const kids = new Map(xCh.map((c) => [c.id, c]));
    for (const c of yCh) {
      const old = kids.get(c.id);
      kids.delete(c.id);
      if (!old) {
        add(bb.reach.get(c.id));
      } else {
        // Order changed: the whole of it.
        add(ab.reach.get(old.id));
        add(bb.reach.get(c.id));
      }
    }
    for (const gone of kids.values()) add(ab.reach.get(gone.id));
  };
  const aTops = a.tree.children;
  const bTops = b.tree.children;
  let order = aTops.length !== bTops.length;
  if (!order) {
    for (let i = 0; i < aTops.length; i++) {
      if (aTops[i]!.id !== bTops[i]!.id) {
        order = true;
        break;
      }
    }
  }
  if (!order) {
    for (let i = 0; i < bTops.length; i++) {
      const old = aTops[i]!;
      const t = bTops[i]!;
      if (old === t) {
        if (aChunked && bChunked) {
          const ca = aChunked.chunkAt(i, t.id);
          const cb = bChunked.chunkAt(i, t.id);
          if (ca !== undefined && ca === cb) continue;
        }
        if (!sameSubtreeBoxes(t, a.boxes, b.boxes)) compare(old, t);
      } else {
        compare(old, t);
      }
    }
    return withBehind(out, bb);
  }
  const before = new Map(aTops.map((t) => [t.id, t]));
  for (const t of bTops) {
    const old = before.get(t.id);
    before.delete(t.id);
    if (!old) add(bb.reach.get(t.id));
    else if (order) (add(ab.reach.get(t.id)), add(bb.reach.get(t.id)));
    else if (old !== t || !sameSubtreeBoxes(t, a.boxes, b.boxes)) compare(old, t);
  }
  for (const gone of before.values()) add(ab.reach.get(gone.id));
  return withBehind(out, bb);
}

/** Adds the whole of anything that reads what is behind it and sits over `rects`. */
export function withBehind(rects: Box[], bb: Bounds): Box[] {
  if (!rects.length) return rects;
  const out = [...rects];
  for (const id of bb.readsBehind) {
    const own = bb.own.get(id);
    if (own && rects.some((r) => overlaps(r, own))) out.push(bb.reach.get(id) ?? own);
  }
  return out;
}

function sameSubtreeBoxes(n: TreeNode, a: BoxLookup, b: BoxLookup): boolean {
  if (!sameBox(a.get(n.id), b.get(n.id))) return false;
  const ch = n.children;
  for (let i = 0; i < ch.length; i++) {
    if (!sameSubtreeBoxes(ch[i]!, a, b)) return false;
  }
  return true;
}
