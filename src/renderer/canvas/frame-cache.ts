// Bounded multi-tier GPU FrameCache (SPEC.md §5.3.3):
// - 256 MB GPU Image LRU budget (mips, 512x512 overview chunks, 512x512 dense-frame spatial tiles)
// - 1,500-entry SkPicture LRU cache (recorded with lod: false, sized to bounds.reach)
// - Never evicts items used in the current frame; clamps surfaces to MAX_TEXTURE_SIZE (<= 4096)
// - Never bakes "loading" image placeholders into settled caches
// - Excludes readsBehind / background_blur / moving / browser frames from isolated offscreen mips
import type { Canvas, CanvasKit, Image, Paint as CKPaint, SkPicture, Surface } from "canvaskit-wasm";
import type { TreeNode } from "../../doc/schema.js";
import type { Box } from "../../layout/layout.js";
import { imageFills, isLocalUrl } from "../../doc/assets.js";
import { drawNode, type DrawContext } from "../../render/draw.js";
import { overlaps, type Bounds } from "../../render/damage.js";
import type { SpatialIndex } from "./spatial.js";

export const FRAME_CACHE_BUDGET = 256 * 1024 * 1024;
export const MAX_PICTURES = 1500;
export const CHUNK_SIZE = 512;
export const OVERVIEW_CHUNK_SIZE = 256;
export const DENSE_FRAME_DESCENDANTS = 256;
export const DPR_SHARPNESS_RATIO = 1.25;

export function overviewChunkSize(chunkScale: number): number {
  return chunkScale <= 0.05 ? CHUNK_SIZE : OVERVIEW_CHUNK_SIZE;
}

export const MIP_SCALES = [0.015625, 0.03125, 0.0625, 0.125, 0.25, 0.5, 1, 2] as const;
export const CHUNK_SCALES = [0.00390625, 0.0078125, 0.015625, 0.03125, 0.0625, 0.125, 0.25] as const;

const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

const descCounts = new WeakMap<TreeNode, number>();
export function descendantCount(n: TreeNode): number {
  let c = descCounts.get(n);
  if (c === undefined) {
    c = 0;
    for (const kid of n.children) c += 1 + descendantCount(kid);
    descCounts.set(n, c);
  }
  return c;
}

const pictureTops = new WeakMap<TreeNode, boolean>();
export function hasPictures(n: TreeNode): boolean {
  let known = pictureTops.get(n);
  if (known === undefined) {
    known = imageFills(n.props.fill).length > 0 || imageFills(n.props.stroke).length > 0 || n.children.some(hasPictures);
    pictureTops.set(n, known);
  }
  return known;
}

const shaderTops = new WeakMap<TreeNode, boolean>();
export function hasShaders(n: TreeNode): boolean {
  let known = shaderTops.get(n);
  if (known === undefined) {
    const has = (v: unknown) => list(v).some((f) => !!f && typeof f === "object" && (f as { type?: string }).type === "shader");
    known = has(n.props.fill) || has(n.props.effect) || n.children.some(hasShaders);
    shaderTops.set(n, known);
  }
  return known;
}

const browserTops = new WeakMap<TreeNode, boolean>();
export function hasBrowser(n: TreeNode): boolean {
  let known = browserTops.get(n);
  if (known === undefined) {
    known = n.type === "browser" || n.children.some(hasBrowser);
    browserTops.set(n, known);
  }
  return known;
}

export function browserNodes(n: TreeNode, out: string[] = []): string[] {
  if (n.type === "browser") out.push(n.id);
  if (hasBrowser(n)) n.children.forEach((c) => browserNodes(c, out));
  return out;
}

const bgBlurTops = new WeakMap<TreeNode, boolean>();
export function hasBackgroundBlur(n: TreeNode): boolean {
  let known = bgBlurTops.get(n);
  if (known === undefined) {
    const has = (v: unknown) => list(v).some((e) => !!e && typeof e === "object" && (e as { type?: string }).type === "background_blur");
    known = has(n.props.effect) || n.children.some(hasBackgroundBlur);
    bgBlurTops.set(n, known);
  }
  return known;
}

const urlListCache = new WeakMap<TreeNode, string[]>();
export function frameImageUrls(n: TreeNode): string[] {
  let urls = urlListCache.get(n);
  if (urls) return urls;
  const set = new Set<string>();
  const walk = (cur: TreeNode) => {
    for (const f of [...imageFills(cur.props.fill), ...imageFills(cur.props.stroke)]) {
      if (isLocalUrl(f.url)) set.add(f.url);
    }
    cur.children.forEach(walk);
  };
  if (hasPictures(n)) walk(n);
  urls = [...set];
  urlListCache.set(n, urls);
  return urls;
}

export function pickMipScale(targetScale: number): number | undefined {
  const minScale = targetScale / DPR_SHARPNESS_RATIO;
  for (const s of MIP_SCALES) {
    if (s >= minScale) return s;
  }
  return undefined;
}

export function pickChunkScale(targetScale: number): number {
  for (const s of CHUNK_SCALES) {
    if (s >= targetScale) return s;
  }
  return CHUNK_SCALES[CHUNK_SCALES.length - 1]!;
}

export interface PictureEntry {
  top: TreeNode;
  key: string;
  picture: SkPicture;
  used: number;
}

export interface MipEntry {
  topId: string;
  top: TreeNode;
  key: string;
  scale: number;
  rect: Box;
  image: Image;
  bytes: number;
  used: number;
}

export interface FrameTileEntry {
  topId: string;
  top: TreeNode;
  key: string;
  scale: number;
  ti: number;
  tj: number;
  rect: Box;
  image: Image;
  bytes: number;
  used: number;
}

export interface ChunkEntry {
  key: string;
  scale: number;
  i: number;
  j: number;
  rect: Box;
  image: Image;
  bytes: number;
  used: number;
  provisional?: boolean;
}

interface PendingChunk {
  mapKey: string;
  key: string;
  scale: number;
  i: number;
  j: number;
  rect: Box;
  surf: Surface;
  snapshot?: Image;
  frames: readonly TreeNode[];
  cursor: number;
  hasLoading: boolean;
  used: number;
}

const MAX_PENDING_CHUNKS = 16;

type CacheItem =
  | { kind: "mip"; mapKey: string; entry: MipEntry }
  | { kind: "tile"; mapKey: string; entry: FrameTileEntry }
  | { kind: "chunk"; mapKey: string; entry: ChunkEntry }
  | { kind: "prov"; mapKey: string; entry: ChunkEntry };

export class FrameCache {
  private tick = 0;
  private totalBytes = 0;
  private maxTex = 4096;
  private pictures = new Map<string, PictureEntry>();
  private mips = new Map<string, MipEntry>();
  private mipsByTop = new Map<string, Set<string>>();
  private frameTiles = new Map<string, FrameTileEntry>();
  private frameTilesByTop = new Map<string, Set<string>>();
  private chunks = new Map<string, ChunkEntry>();
  private provisionalChunks = new Map<string, ChunkEntry>();
  private pendingChunks = new Map<string, PendingChunk>();
  private imgEpoch = new WeakMap<TreeNode, number>();
  private epochCounter = 0;
  version = 0;

  setMaxTextureSize(maxTex: number): void {
    this.maxTex = Math.max(256, Math.min(4096, maxTex | 0));
  }

  get maxTextureSize(): number {
    return this.maxTex;
  }

  beginFrame(): void {
    this.tick++;
  }

  get currentFrame(): number {
    return this.tick;
  }

  get stats() {
    return {
      bytes: this.totalBytes,
      budget: FRAME_CACHE_BUDGET,
      mips: this.mips.size,
      chunks: this.chunks.size,
      frameTiles: this.frameTiles.size,
      pictures: this.pictures.size,
    };
  }

  bumpFrameImages(tops: Iterable<TreeNode>): void {
    const ver = ++this.epochCounter;
    for (const top of tops) {
      this.imgEpoch.set(top, ver);
      this.invalidatePicture(top.id);
      this.invalidateMipsForTop(top.id);
    }
    this.version++;
  }

  imageKeyFor(top: TreeNode): number {
    return this.imgEpoch.get(top) ?? 0;
  }

  private invalidatePicture(topId: string): void {
    const p = this.pictures.get(topId);
    if (p) {
      p.picture.delete();
      this.pictures.delete(topId);
    }
  }

  private invalidateMipsForTop(topId: string): void {
    const keys = this.mipsByTop.get(topId);
    if (!keys) return;
    for (const k of keys) {
      const m = this.mips.get(k);
      if (m) {
        m.image.delete();
        this.totalBytes -= m.bytes;
        this.mips.delete(k);
      }
    }
    this.mipsByTop.delete(topId);
  }

  private invalidateFrameTilesForTop(topId: string, rects?: readonly Box[]): void {
    const keys = this.frameTilesByTop.get(topId);
    if (!keys) return;
    for (const k of [...keys]) {
      const t = this.frameTiles.get(k);
      if (!t) {
        keys.delete(k);
        continue;
      }
      if (!rects || rects.some((r) => overlaps(r, t.rect))) {
        t.image.delete();
        this.totalBytes -= t.bytes;
        this.frameTiles.delete(k);
        keys.delete(k);
      }
    }
    if (!keys.size) this.frameTilesByTop.delete(topId);
  }

  invalidateTop(topId: string, damageRects?: readonly Box[]): void {
    this.invalidatePicture(topId);
    this.invalidateMipsForTop(topId);
    this.invalidateFrameTilesForTop(topId, damageRects);
    this.version++;
  }

  invalidateChunks(rects: readonly Box[] | "all"): void {
    if (rects === "all") {
      for (const c of this.chunks.values()) {
        c.image.delete();
        this.totalBytes -= c.bytes;
      }
      this.chunks.clear();
      for (const c of this.provisionalChunks.values()) {
        c.image.delete();
        this.totalBytes -= c.bytes;
      }
      this.provisionalChunks.clear();
      this.dropPendingChunks("all");
      this.version++;
      return;
    }
    if (!rects.length) return;
    let changed = false;
    for (const [k, c] of this.chunks) {
      if (rects.some((r) => overlaps(r, c.rect))) {
        c.image.delete();
        this.totalBytes -= c.bytes;
        this.chunks.delete(k);
        changed = true;
      }
    }
    for (const [k, c] of this.provisionalChunks) {
      if (rects.some((r) => overlaps(r, c.rect))) {
        c.image.delete();
        this.totalBytes -= c.bytes;
        this.provisionalChunks.delete(k);
        changed = true;
      }
    }
    if (this.dropPendingChunks(rects)) changed = true;
    if (changed) this.version++;
  }

  private dropPendingChunks(rects: readonly Box[] | "all"): boolean {
    if (!this.pendingChunks.size) return false;
    let changed = false;
    for (const [k, p] of this.pendingChunks) {
      if (rects === "all" || rects.some((r) => overlaps(r, p.rect))) {
        p.snapshot?.delete();
        p.surf.delete();
        this.pendingChunks.delete(k);
        changed = true;
      }
    }
    return changed;
  }

  invalidateImages(): void {
    for (const m of this.mips.values()) m.image.delete();
    this.mips.clear();
    this.mipsByTop.clear();
    for (const t of this.frameTiles.values()) t.image.delete();
    this.frameTiles.clear();
    this.frameTilesByTop.clear();
    for (const c of this.chunks.values()) c.image.delete();
    this.chunks.clear();
    for (const c of this.provisionalChunks.values()) c.image.delete();
    this.provisionalChunks.clear();
    this.dropPendingChunks("all");
    this.totalBytes = 0;
    this.version++;
  }

  invalidatePictures(): void {
    for (const p of this.pictures.values()) p.picture.delete();
    this.pictures.clear();
    this.version++;
  }

  clear(): void {
    this.invalidatePictures();
    this.invalidateImages();
  }

  /** Gets a cached SkPicture (lod: false) or records one. Never caches if any image returned "loading". */
  getOrRecordPicture(
    ck: CanvasKit,
    top: TreeNode,
    reach: Box,
    key: string,
    context: DrawContext,
    lod = false,
  ): { picture: SkPicture; loading: boolean; ephemeral: boolean } {
    const existing = this.pictures.get(top.id);
    if (existing && existing.key === key && existing.top === top) {
      this.pictures.delete(top.id);
      existing.used = this.tick;
      this.pictures.set(top.id, existing);
      return { picture: existing.picture, loading: false, ephemeral: false };
    }
    if (existing) {
      existing.picture.delete();
      this.pictures.delete(top.id);
    }

    let sawLoading = false;
    const recContext: DrawContext = {
      ...context,
      lod,
      pictures: context.pictures
        ? (url, wanted) => {
            const res = context.pictures!(url, wanted);
            if (res === "loading") sawLoading = true;
            return res;
          }
        : undefined,
    };

    const recorder = new ck.PictureRecorder();
    const c = recorder.beginRecording(ck.XYWHRect(reach.x - 1, reach.y - 1, reach.w + 2, reach.h + 2), true);
    drawNode(recContext, c, top);
    const picture = recorder.finishRecordingAsPicture();
    recorder.delete();

    if (sawLoading) {
      return { picture, loading: true, ephemeral: true };
    }

    const entry: PictureEntry = { top, key, picture, used: this.tick };
    this.pictures.set(top.id, entry);
    if (this.pictures.size > MAX_PICTURES) {
      for (const [k, old] of this.pictures) {
        if (this.pictures.size <= MAX_PICTURES) break;
        if (old.used < this.tick) {
          old.picture.delete();
          this.pictures.delete(k);
        }
      }
    }
    return { picture, loading: false, ephemeral: false };
  }

  /** Returns a cached mipmap GPU Image if valid for `top`, `key`, and `tierScale`. */
  getMip(top: TreeNode, tierScale: number, key: string): MipEntry | undefined {
    const mapKey = `${top.id}|${tierScale}`;
    const entry = this.mips.get(mapKey);
    if (!entry) return undefined;
    if (entry.top !== top || entry.key !== key) return undefined;
    entry.used = this.tick;
    return entry;
  }

  /** Finds any cached mipmap for `top` (nearest to `targetScale`) as a temporary stand-in during zoom/pan. */
  findStandInMip(top: TreeNode, targetScale: number, key: string, minScale = 0): MipEntry | undefined {
    const keys = this.mipsByTop.get(top.id);
    if (!keys) return undefined;
    let best: MipEntry | undefined;
    let bestDist = Infinity;
    for (const k of keys) {
      const m = this.mips.get(k);
      if (!m || m.top !== top || m.key !== key || m.scale < minScale) continue;
      const dist = Math.abs(Math.log2(m.scale / targetScale));
      if (dist < bestDist) {
        bestDist = dist;
        best = m;
      }
    }
    if (best) best.used = this.tick;
    return best;
  }

  /** Returns the exact `key` mip if cached, else the nearest cached mip tier for `top` across zoom scales. */
  getNearestMip(top: TreeNode, targetScale: number, key?: string): MipEntry | undefined {
    const keys = this.mipsByTop.get(top.id);
    if (!keys) return undefined;
    let bestMatch: MipEntry | undefined;
    let bestMatchDist = Infinity;
    let bestAny: MipEntry | undefined;
    let bestAnyDist = Infinity;
    for (const k of keys) {
      const m = this.mips.get(k);
      if (!m || m.top !== top) continue;
      const dist = Math.abs(Math.log2(m.scale / targetScale));
      if (key !== undefined && m.key === key) {
        if (dist < bestMatchDist) {
          bestMatchDist = dist;
          bestMatch = m;
        }
      } else if (dist < bestAnyDist) {
        bestAnyDist = dist;
        bestAny = m;
      }
    }
    const chosen = bestMatch ?? bestAny;
    if (chosen) chosen.used = this.tick;
    return chosen;
  }

  /** Builds and caches a mipmap GPU Image for `top` at `tierScale`, unless an image is still "loading" or dimensions exceed `maxTex`. */
  buildMip(
    ck: CanvasKit,
    makeSurface: (w: number, h: number) => Surface | null,
    top: TreeNode,
    reach: Box,
    tierScale: number,
    mipKey: string,
    _picKey: string,
    context: DrawContext,
  ): { entry?: MipEntry; loadingImage?: Image; loadingRect?: Box; loading: boolean } {
    const x0 = Math.floor(reach.x * tierScale) / tierScale;
    const y0 = Math.floor(reach.y * tierScale) / tierScale;
    const x1 = Math.ceil((reach.x + reach.w) * tierScale) / tierScale;
    const y1 = Math.ceil((reach.y + reach.h) * tierScale) / tierScale;
    const rect: Box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const w = Math.max(1, Math.round(rect.w * tierScale));
    const h = Math.max(1, Math.round(rect.h * tierScale));
    if (w <= 0 || h <= 0 || w > this.maxTex || h > this.maxTex) {
      return { loading: false };
    }

    let sawLoading = false;
    const surf = makeSurface(w, h);
    if (!surf) return { loading: false };
    const canvas = surf.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    canvas.scale(tierScale, tierScale);
    canvas.translate(-rect.x, -rect.y);
    drawNode(
      {
        ...context,
        scale: Math.max(tierScale, tierScale > 0.25 ? 1 : tierScale),
        lod: tierScale <= 0.25,
        pictures: context.pictures
          ? (url, wanted) => {
              const res = context.pictures!(url, wanted);
              if (res === "loading") sawLoading = true;
              return res;
            }
          : undefined,
      },
      canvas,
      top,
    );
    const image = surf.makeImageSnapshot();
    surf.delete();

    if (sawLoading) {
      return { loadingImage: image, loadingRect: rect, loading: true };
    }

    const mapKey = `${top.id}|${tierScale}`;
    const old = this.mips.get(mapKey);
    if (old) {
      old.image.delete();
      this.totalBytes -= old.bytes;
    }

    const bytes = w * h * 4;
    const entry: MipEntry = { topId: top.id, top, key: mipKey, scale: tierScale, rect, image, bytes, used: this.tick };
    this.mips.set(mapKey, entry);
    let set = this.mipsByTop.get(top.id);
    if (!set) this.mipsByTop.set(top.id, (set = new Set()));
    set.add(mapKey);
    this.totalBytes += bytes;
    this.version++;
    return { entry, loading: false };
  }

  /** Gets a cached dense-frame spatial tile. */
  getFrameTile(top: TreeNode, tileScale: number, ti: number, tj: number, key: string): FrameTileEntry | undefined {
    const mapKey = `${top.id}|${tileScale}|${ti},${tj}`;
    const entry = this.frameTiles.get(mapKey);
    if (!entry) return undefined;
    if (entry.top !== top || entry.key !== key) return undefined;
    entry.used = this.tick;
    return entry;
  }

  /** Finds a stand-in tile or mip for a dense frame tile while building. */
  findStandInFrameTile(top: TreeNode, targetScale: number, key: string, ignoreKey = false): FrameTileEntry[] {
    const keys = this.frameTilesByTop.get(top.id);
    if (!keys) return [];
    const out: FrameTileEntry[] = [];
    for (const k of keys) {
      const t = this.frameTiles.get(k);
      if (t && t.top === top && (ignoreKey || t.key === key) && t.scale !== targetScale) out.push(t);
    }
    return out;
  }

  /** Builds a 512x512 GPU tile for a dense frame using intra-frame spatial culling. */
  buildFrameTile(
    ck: CanvasKit,
    makeSurface: (w: number, h: number) => Surface | null,
    top: TreeNode,
    bounds: Bounds,
    tileScale: number,
    ti: number,
    tj: number,
    key: string,
    context: DrawContext,
  ): { entry?: FrameTileEntry; ephemeral?: Image; loading: boolean } {
    const pageSize = CHUNK_SIZE / tileScale;
    const rect: Box = { x: ti * pageSize, y: tj * pageSize, w: pageSize, h: pageSize };
    const surf = makeSurface(CHUNK_SIZE, CHUNK_SIZE);
    if (!surf) return { loading: false };

    let sawLoading = false;
    const tileCtx: DrawContext = {
      ...context,
      scale: tileScale,
      lod: false,
      cull: { rect, reach: (id) => bounds.reach.get(id) },
      pictures: context.pictures
        ? (url, wanted) => {
            const res = context.pictures!(url, wanted);
            if (res === "loading") sawLoading = true;
            return res;
          }
        : undefined,
    };

    const canvas = surf.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    canvas.scale(tileScale, tileScale);
    canvas.translate(-rect.x, -rect.y);
    drawNode(tileCtx, canvas, top);
    const image = surf.makeImageSnapshot();
    surf.delete();

    if (sawLoading) {
      return { ephemeral: image, loading: true };
    }

    const mapKey = `${top.id}|${tileScale}|${ti},${tj}`;
    const old = this.frameTiles.get(mapKey);
    if (old) {
      old.image.delete();
      this.totalBytes -= old.bytes;
    }
    const bytes = CHUNK_SIZE * CHUNK_SIZE * 4;
    const entry: FrameTileEntry = { topId: top.id, top, key, scale: tileScale, ti, tj, rect, image, bytes, used: this.tick };
    this.frameTiles.set(mapKey, entry);
    let set = this.frameTilesByTop.get(top.id);
    if (!set) this.frameTilesByTop.set(top.id, (set = new Set()));
    set.add(mapKey);
    this.totalBytes += bytes;
    this.version++;
    return { entry, loading: false };
  }

  /** Gets a cached 512x512 overview chunk tile (settled or provisional). */
  getChunk(chunkScale: number, i: number, j: number, key: string): ChunkEntry | undefined {
    const mapKey = `${chunkScale}|${i},${j}`;
    const entry = this.chunks.get(mapKey) ?? this.provisionalChunks.get(mapKey);
    if (!entry || entry.key !== key) return undefined;
    entry.used = this.tick;
    return entry;
  }

  /** Finds stand-in chunk tiles from other zoom scales covering `rect`. */
  findStandInChunks(rect: Box, excludeScale: number, key: string): ChunkEntry[] {
    const out: ChunkEntry[] = [];
    for (const c of this.chunks.values()) {
      if (Math.abs(c.scale - excludeScale) > 1e-6 && c.key === key && overlaps(rect, c.rect)) {
        c.used = this.tick;
        out.push(c);
      }
    }
    if (!out.length) {
      for (const c of this.provisionalChunks.values()) {
        if (Math.abs(c.scale - excludeScale) > 1e-6 && c.key === key && overlaps(rect, c.rect)) {
          c.used = this.tick;
          out.push(c);
        }
      }
    }
    out.sort((a, b) => Math.abs(Math.log2(b.scale / excludeScale)) - Math.abs(Math.log2(a.scale / excludeScale)));
    return out;
  }

  /** Progressively builds an overview chunk tile strictly within `deadlineMs` and `maxFrames` (no mid-slice snapshot copy). */
  stepChunk(
    ck: CanvasKit,
    makeSurface: (w: number, h: number) => Surface | null,
    chunkScale: number,
    i: number,
    j: number,
    key: string,
    frames: readonly TreeNode[],
    bounds: Bounds,
    context: DrawContext,
    paint: CKPaint,
    isLiveFrame: (top: TreeNode) => boolean,
    deadlineMs: number,
    clearColor?: Float32Array,
    maxFrames = Infinity,
  ): { done: boolean; loading: boolean; entry?: ChunkEntry; snapshot?: Image; rect: Box } {
    const mapKey = `${chunkScale}|${i},${j}`;
    const chunkPx = overviewChunkSize(chunkScale);
    const pageSize = chunkPx / chunkScale;
    const rect: Box = { x: i * pageSize, y: j * pageSize, w: pageSize, h: pageSize };

    let pending = this.pendingChunks.get(mapKey);
    if (pending && (pending.key !== key || pending.frames.length !== frames.length)) {
      pending.snapshot?.delete();
      pending.surf.delete();
      this.pendingChunks.delete(mapKey);
      pending = undefined;
    }

    if (!pending) {
      if (this.pendingChunks.size >= MAX_PENDING_CHUNKS) {
        let oldestKey: string | undefined;
        let oldestUsed = Infinity;
        for (const [pk, pv] of this.pendingChunks) {
          if (pv.used < this.tick && pv.used < oldestUsed) {
            oldestUsed = pv.used;
            oldestKey = pk;
          }
        }
        if (oldestKey) {
          const ev = this.pendingChunks.get(oldestKey)!;
          ev.snapshot?.delete();
          ev.surf.delete();
          this.pendingChunks.delete(oldestKey);
        }
      }
      const surf = makeSurface(chunkPx, chunkPx);
      if (!surf) return { done: true, loading: false, rect };
      surf.getCanvas().clear(clearColor ?? ck.TRANSPARENT);
      pending = {
        mapKey,
        key,
        scale: chunkScale,
        i,
        j,
        rect,
        surf,
        frames,
        cursor: 0,
        hasLoading: false,
        used: this.tick,
      };
      this.pendingChunks.set(mapKey, pending);
    }
    pending.used = this.tick;

    const chunkCtx: DrawContext = {
      ...context,
      scale: chunkScale,
      lod: true,
      cull: { rect, reach: (id) => bounds.reach.get(id) },
      pictures: context.pictures
        ? (url, wanted) => {
            const res = context.pictures!(url, wanted);
            if (res === "loading") pending!.hasLoading = true;
            return res;
          }
        : undefined,
    };

    const canvas = pending.surf.getCanvas();
    canvas.save();
    canvas.scale(chunkScale, chunkScale);
    canvas.translate(-rect.x, -rect.y);

    let drawnThisSlice = 0;
    while (pending.cursor < pending.frames.length) {
      const top = pending.frames[pending.cursor++]!;
      if (!isLiveFrame(top)) {
        const mip = this.findExactOrHigherMip(top, chunkScale);
        if (mip) {
          canvas.drawImageRectOptions(
            mip.image,
            ck.XYWHRect(0, 0, mip.image.width(), mip.image.height()),
            ck.XYWHRect(mip.rect.x, mip.rect.y, mip.rect.w, mip.rect.h),
            ck.FilterMode.Linear,
            ck.MipmapMode.None,
            paint,
          );
        } else {
          drawNode(chunkCtx, canvas, top);
        }
      }
      drawnThisSlice++;
      if (pending.cursor < pending.frames.length && (drawnThisSlice >= maxFrames || performance.now() >= deadlineMs)) break;
    }
    canvas.restore();

    if (pending.cursor < pending.frames.length) {
      return { done: false, loading: pending.hasLoading, rect };
    }

    pending.snapshot?.delete();
    this.pendingChunks.delete(mapKey);

    const image = pending.surf.makeImageSnapshot();
    pending.surf.delete();
    const bytes = chunkPx * chunkPx * 4;

    if (pending.hasLoading) {
      const oldProv = this.provisionalChunks.get(mapKey);
      if (oldProv) {
        oldProv.image.delete();
        this.totalBytes -= oldProv.bytes;
      }
      const entry: ChunkEntry = { key, scale: chunkScale, i, j, rect, image, bytes, used: this.tick, provisional: true };
      this.provisionalChunks.set(mapKey, entry);
      this.totalBytes += bytes;
      this.version++;
      return { done: true, loading: true, entry, rect };
    }

    const oldProv = this.provisionalChunks.get(mapKey);
    if (oldProv) {
      oldProv.image.delete();
      this.totalBytes -= oldProv.bytes;
      this.provisionalChunks.delete(mapKey);
    }
    const old = this.chunks.get(mapKey);
    if (old) {
      old.image.delete();
      this.totalBytes -= old.bytes;
    }
    const entry: ChunkEntry = { key, scale: chunkScale, i, j, rect, image, bytes, used: this.tick };
    this.chunks.set(mapKey, entry);
    this.totalBytes += bytes;
    this.version++;
    return { done: true, loading: false, entry, rect };
  }

  /** Gets an existing partial snapshot for a chunk still being time-sliced (if any). */
  getPendingChunkSnapshot(chunkScale: number, i: number, j: number, key: string): Image | undefined {
    const p = this.pendingChunks.get(`${chunkScale}|${i},${j}`);
    if (!p || p.key !== key) return undefined;
    p.used = this.tick;
    return p.snapshot;
  }

  /** Builds a 512x512 overview chunk tile for static non-live frames overlapping `rect`. */
  buildChunk(
    ck: CanvasKit,
    makeSurface: (w: number, h: number) => Surface | null,
    chunkScale: number,
    i: number,
    j: number,
    key: string,
    frames: readonly TreeNode[],
    bounds: Bounds,
    context: DrawContext,
    paint: CKPaint,
    isLiveFrame: (top: TreeNode) => boolean,
    clearColor?: Float32Array,
  ): { entry?: ChunkEntry; loading: boolean } {
    const res = this.stepChunk(ck, makeSurface, chunkScale, i, j, key, frames, bounds, context, paint, isLiveFrame, Infinity, clearColor);
    return { entry: res.entry, loading: res.loading };
  }

  private findExactOrHigherMip(top: TreeNode, minScale: number): MipEntry | undefined {
    const keys = this.mipsByTop.get(top.id);
    if (!keys) return undefined;
    let best: MipEntry | undefined;
    for (const k of keys) {
      const m = this.mips.get(k);
      if (!m || m.top !== top || m.scale < minScale / DPR_SHARPNESS_RATIO) continue;
      if (!best || m.scale < best.scale) best = m;
    }
    if (best) best.used = this.tick;
    return best;
  }

  /** Evicts least-recently-used GPU Images above 256 MB, never evicting items used in the current frame. */
  evict(): void {
    if (this.totalBytes <= FRAME_CACHE_BUDGET) return;
    const items: CacheItem[] = [];
    for (const [mapKey, entry] of this.mips) {
      if (entry.used < this.tick) items.push({ kind: "mip", mapKey, entry });
    }
    for (const [mapKey, entry] of this.frameTiles) {
      if (entry.used < this.tick) items.push({ kind: "tile", mapKey, entry });
    }
    for (const [mapKey, entry] of this.chunks) {
      if (entry.used < this.tick) items.push({ kind: "chunk", mapKey, entry });
    }
    for (const [mapKey, entry] of this.provisionalChunks) {
      if (entry.used < this.tick) items.push({ kind: "prov", mapKey, entry });
    }
    items.sort((a, b) => a.entry.used - b.entry.used);
    for (const item of items) {
      if (this.totalBytes <= FRAME_CACHE_BUDGET) break;
      item.entry.image.delete();
      this.totalBytes -= item.entry.bytes;
      if (item.kind === "mip") {
        this.mips.delete(item.mapKey);
        const set = this.mipsByTop.get(item.entry.topId);
        if (set) {
          set.delete(item.mapKey);
          if (set.size === 0) this.mipsByTop.delete(item.entry.topId);
        }
      } else if (item.kind === "tile") {
        this.frameTiles.delete(item.mapKey);
        const set = this.frameTilesByTop.get(item.entry.topId);
        if (set) {
          set.delete(item.mapKey);
          if (set.size === 0) this.frameTilesByTop.delete(item.entry.topId);
        }
      } else if (item.kind === "chunk") {
        this.chunks.delete(item.mapKey);
      } else {
        this.provisionalChunks.delete(item.mapKey);
      }
    }
  }
}

export function spatialQueryAdapter(spatial: SpatialIndex<TreeNode>): { queryRect(rect: Box): TreeNode[] } {
  return spatial;
}
