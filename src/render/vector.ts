// The document as SVG: the same drawing (render/draw.ts) recorded instead of painted. draw.ts is
// handed a CanvasKit whose paints, shaders and filters are only written down, and a canvas that turns
// each call into SVG: shapes as paths, gradients as SVG gradients, pictures as images, shadows and
// blurs as filters, and text as real text (selectable, its fonts embedded) placed glyph by glyph where
// CanvasKit laid it out. What SVG can't say is drawn nearest it can: an angular gradient as its first
// colour, a background blur not at all (shader fills aren't drawn here, as in other exports).
import type { Canvas, CanvasKit, Image, Paragraph, Path } from "canvaskit-wasm";
import type { FontFace } from "../text/fonts.js";
import type { TextEngine } from "../text/paragraph.js";

type Mat = [number, number, number, number, number, number]; // SVG's matrix(a b c d e f)
type RGBA = ArrayLike<number>;

const I: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const f = (n: number) => (Math.abs(n) < 1e-9 ? "0" : String(Math.round(n * 1000) / 1000));
const matrix = (m: Mat) => (m.every((v, i) => v === I[i]) ? "" : ` transform="matrix(${m.map(f).join(" ")})"`);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A colour as SVG wants it: rgb() and its opacity apart. */
function colour(c: RGBA): { rgb: string; a: number } {
  const ch = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return { rgb: `rgb(${ch(c[0]!)},${ch(c[1]!)},${ch(c[2]!)})`, a: Math.max(0, Math.min(1, c[3] ?? 1)) };
}

function mimeOf(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
  if (b[0] === 0x52 && b[8] === 0x57) return "image/webp";
  if (b[0] === 0x3c) return "image/svg+xml";
  return "image/png";
}
/** Base64, in Node and in a window alike. */
function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const dataUrl = (b: Uint8Array, mime = mimeOf(b)) => `data:${mime};base64,${base64(b)}`;

function fontMime(b: Uint8Array): string {
  const tag = String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!);
  return tag === "wOF2" ? "font/woff2" : tag === "wOFF" ? "font/woff" : tag === "OTTO" ? "font/otf" : "font/ttf";
}

// ---- What CanvasKit's paints, shaders and filters are, written down --------------------------------

type ShaderDesc =
  | { kind: "linear"; p0: number[]; p1: number[]; colors: RGBA[]; pos: number[]; m: Mat }
  | { kind: "radial"; c: number[]; r: number; colors: RGBA[]; pos: number[]; m: Mat }
  | { kind: "sweep"; colors: RGBA[] }
  | { kind: "image"; image: VImage; m: Mat };

const del = { delete() {} };
/** A CanvasKit 3×3 matrix (row-major) as an SVG one. */
const fromSk = (m?: ArrayLike<number> | null): Mat => (m ? [m[0]!, m[3]!, m[1]!, m[4]!, m[2]!, m[5]!] : [...I]);

class VPaint {
  color: RGBA = [0, 0, 0, 1];
  stroke = false;
  width = 0;
  cap = "butt";
  join = "miter";
  shader: ShaderDesc | null = null;
  blend: string | null = null;
  dash: number[] | null = null;
  blur = 0;
  layerBlur = 0;
  constructor(private ck: CanvasKit) {}
  setAntiAlias() {}
  setColor(c: RGBA) { this.color = Array.from(c); }
  setAlphaf(a: number) { this.color = [this.color[0]!, this.color[1]!, this.color[2]!, a]; }
  setStyle(s: unknown) { this.stroke = s === this.ck.PaintStyle.Stroke; }
  setStrokeWidth(w: number) { this.width = w; }
  setStrokeCap(c: unknown) { this.cap = c === this.ck.StrokeCap.Round ? "round" : c === this.ck.StrokeCap.Square ? "square" : "butt"; }
  setStrokeJoin(j: unknown) { this.join = j === this.ck.StrokeJoin.Round ? "round" : j === this.ck.StrokeJoin.Bevel ? "bevel" : "miter"; }
  setShader(s: ShaderDesc | null) { this.shader = s; }
  setPathEffect(e: { dash: number[] } | null) { this.dash = e?.dash ?? null; }
  setMaskFilter(m: { blur: number } | null) { this.blur = m?.blur ?? 0; }
  setImageFilter(m: { blur: number } | null) { this.layerBlur = m?.blur ?? 0; }
  setBlendMode(b: unknown) {
    const name = Object.entries(this.ck.BlendMode).find(([, v]) => v === b)?.[0];
    this.blend = name && name !== "SrcOver" ? CSS_BLEND[name] ?? null : null;
  }
  delete() {}
}

const CSS_BLEND: Record<string, string> = {
  Multiply: "multiply", Screen: "screen", Overlay: "overlay", Darken: "darken", Lighten: "lighten", ColorDodge: "color-dodge",
  ColorBurn: "color-burn", HardLight: "hard-light", SoftLight: "soft-light", Difference: "difference", Exclusion: "exclusion",
  Hue: "hue", Saturation: "saturation", Color: "color", Luminosity: "luminosity", Plus: "plus-lighter",
};

/** A picture: its file (written into the SVG) and its size. */
class VImage {
  constructor(readonly bytes: Uint8Array, private w: number, private h: number) {}
  width() { return this.w; }
  height() { return this.h; }
  makeShaderOptions(_tx: unknown, _ty: unknown, _f: unknown, _m: unknown, local?: ArrayLike<number>): ShaderDesc & typeof del {
    return { kind: "image", image: this, m: fromSk(local), ...del };
  }
  delete() {}
}

/** CanvasKit with its paints, shaders, filters and pictures written down (paths, rects and colours stay CanvasKit's). */
function recordingKit(ck: CanvasKit): CanvasKit {
  const kit = Object.create(ck) as CanvasKit & Record<string, unknown>;
  const grad = (colors: ArrayLike<number>[] | Float32Array, pos: number[] | null) => {
    const list = Array.isArray(colors) ? colors : [];
    return { colors: list.map((c) => Array.from(c)), pos: pos ?? list.map((_, i) => i / Math.max(1, list.length - 1)) };
  };
  Object.assign(kit, {
    Paint: function Paint() { return new VPaint(ck); },
    Shader: {
      ...ck.Shader,
      MakeLinearGradient: (p0: number[], p1: number[], colors: ArrayLike<number>[], pos: number[] | null, _mode: unknown, local?: number[]) =>
        ({ kind: "linear", p0: Array.from(p0), p1: Array.from(p1), ...grad(colors, pos), m: fromSk(local), ...del }),
      MakeRadialGradient: (c: number[], r: number, colors: ArrayLike<number>[], pos: number[] | null, _mode: unknown, local?: number[]) =>
        ({ kind: "radial", c: Array.from(c), r, ...grad(colors, pos), m: fromSk(local), ...del }),
      MakeSweepGradient: (_cx: number, _cy: number, colors: ArrayLike<number>[]) => ({ kind: "sweep", ...grad(colors, null), ...del }),
    },
    MaskFilter: { ...ck.MaskFilter, MakeBlur: (_style: unknown, sigma: number) => ({ blur: sigma, ...del }) },
    ImageFilter: { ...ck.ImageFilter, MakeBlur: (sx: number) => ({ blur: sx, ...del }) },
    PathEffect: { ...ck.PathEffect, MakeDash: (dash: number[]) => ({ dash: [...dash], ...del }) },
    MakeImageFromEncoded: (bytes: Uint8Array) => {
      const real = ck.MakeImageFromEncoded(bytes);
      if (!real) return null;
      const image = new VImage(bytes, real.width(), real.height());
      real.delete();
      return image;
    },
  });
  return kit;
}

// ---- The canvas ----------------------------------------------------------------------------------

/** A group the drawing is in: a clip, a mask (a clip that cuts out) or a layer (opacity, blur). */
interface Scope {
  open: string;
}
interface State {
  m: Mat;
  scopes: Scope[];
}

export interface SvgOptions {
  /** The part of the page drawn, in page units (the SVG's viewBox). */
  area: { x: number; y: number; w: number; h: number };
  /** Its size in the SVG's width and height (default: the area's, 1 unit a pixel). */
  scale?: number;
  /** White behind it (false: transparent). */
  background?: boolean;
  /** Embed the fonts the text uses (default true); without, text names its fonts and the viewer finds them. */
  embedFonts?: boolean;
}

/**
 * A stretch of text on one baseline, each character (or cluster) where CanvasKit put it: what a PDF
 * lays over its picture of a page so the text can be selected and searched. `m` takes the paragraph's
 * units to the area's (its top-left at 0, 0); `x` and `end` are along the baseline `y`, in those units.
 */
export interface PlacedText {
  units: { text: string; x: number; end: number }[];
  y: number;
  size: number;
  m: Mat;
}

let svgs = 0;

class SvgCanvas {
  private defs: string[] = [];
  private body: string[] = [];
  private opened: Scope[] = [];
  private stack: State[] = [];
  private state: State = { m: [...I], scopes: [] };
  private ids = 0;
  /** The faces the text uses, by family|weight|italic. */
  readonly faces = new Map<string, FontFace>();
  /** The text drawn, placed (see PlacedText). */
  readonly texts: PlacedText[] = [];

  constructor(private ck: CanvasKit, private text: TextEngine, private area: SvgOptions["area"]) {}

  /** Its ids are its own, so SVGs put in one page (a PDF's) don't take each other's clips. */
  private readonly prefix = `l${(++svgs).toString(36)}`;
  private id(kind: string) {
    return `${this.prefix}${kind}${++this.ids}`;
  }

  /** Opens and closes groups so what comes next is inside exactly the current scopes. */
  private sync(): void {
    const want = this.state.scopes;
    let same = 0;
    while (same < this.opened.length && same < want.length && this.opened[same] === want[same]) same++;
    while (this.opened.length > same) {
      this.opened.pop();
      this.body.push("</g>");
    }
    for (const s of want.slice(same)) {
      this.opened.push(s);
      this.body.push(s.open);
    }
  }

  private emit(el: string): void {
    this.sync();
    this.body.push(el);
  }

  // State
  save(): number {
    this.stack.push(this.state);
    this.state = { m: this.state.m, scopes: this.state.scopes };
    return this.stack.length;
  }
  restore(): void {
    const s = this.stack.pop();
    if (s) this.state = s;
  }
  getSaveCount(): number {
    return this.stack.length + 1;
  }
  restoreToCount(n: number): void {
    while (this.stack.length + 1 > n && this.stack.length) this.restore();
  }
  translate(x: number, y: number): void {
    this.state.m = mul(this.state.m, [1, 0, 0, 1, x, y]);
  }
  scale(x: number, y: number): void {
    this.state.m = mul(this.state.m, [x, 0, 0, y, 0, 0]);
  }
  rotate(deg: number, px: number, py: number): void {
    const r = (deg * Math.PI) / 180;
    const [c, s] = [Math.cos(r), Math.sin(r)];
    this.state.m = mul(mul(mul(this.state.m, [1, 0, 0, 1, px, py]), [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -px, -py]);
  }
  saveLayer(paint?: VPaint | null, _bounds?: unknown, backdrop?: unknown): number {
    const n = this.save();
    // A background blur's layer (`backdrop`) has nothing SVG can say: it only keeps the save count.
    if (!paint || backdrop) return n;
    const attrs: string[] = [];
    const a = paint.color[3] ?? 1;
    if (a < 1) attrs.push(`opacity="${f(a)}"`);
    if (paint.layerBlur > 0) {
      const k = Math.sqrt(Math.abs(this.state.m[0] * this.state.m[3] - this.state.m[1] * this.state.m[2])) || 1;
      attrs.push(`filter="url(#${this.blurFilter(paint.layerBlur * k)})"`);
    }
    if (attrs.length) this.state.scopes = [...this.state.scopes, { open: `<g ${attrs.join(" ")}>` }];
    return n;
  }

  /** A blur over the whole drawing (in the SVG's own units, so the region needn't fit the shape). */
  private blurFilter(sigma: number, region?: string): string {
    const id = this.id("b");
    const r = region ?? `x="${f(this.area.x - this.area.w)}" y="${f(this.area.y - this.area.h)}" width="${f(this.area.w * 3)}" height="${f(this.area.h * 3)}"`;
    this.defs.push(`<filter id="${id}" filterUnits="userSpaceOnUse" ${r}><feGaussianBlur stdDeviation="${f(sigma)}"/></filter>`);
    return id;
  }

  // Clips
  private clipWith(d: string, evenOdd: boolean, difference: boolean): void {
    const id = this.id("c");
    const t = matrix(this.state.m);
    if (difference) {
      const { x, y, w, h } = this.area;
      const big = `x="${f(x - w * 2)}" y="${f(y - h * 2)}" width="${f(w * 5)}" height="${f(h * 5)}"`;
      this.defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" ${big}><rect ${big} fill="#fff"/><path d="${d}"${t} fill="#000"${evenOdd ? ' fill-rule="evenodd"' : ""}/></mask>`);
      this.state.scopes = [...this.state.scopes, { open: `<g mask="url(#${id})">` }];
    } else {
      this.defs.push(`<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${d}"${t}${evenOdd ? ' clip-rule="evenodd"' : ""}/></clipPath>`);
      this.state.scopes = [...this.state.scopes, { open: `<g clip-path="url(#${id})">` }];
    }
  }
  clipPath(path: Path, op: unknown): void {
    this.clipWith(path.toSVGString(), path.getFillType() === this.ck.FillType.EvenOdd, op === this.ck.ClipOp.Difference);
  }
  clipRect(r: ArrayLike<number>, op: unknown): void {
    this.clipWith(rectD(r), false, op === this.ck.ClipOp.Difference);
  }
  clipRRect(rr: ArrayLike<number>, op: unknown): void {
    this.clipWith(rrectD(rr), false, op === this.ck.ClipOp.Difference);
  }

  // Drawing
  clear(c: RGBA): void {
    const { rgb, a } = colour(c);
    if (a > 0) this.emit(`<rect x="${f(this.area.x)}" y="${f(this.area.y)}" width="${f(this.area.w)}" height="${f(this.area.h)}" fill="${rgb}"${a < 1 ? ` fill-opacity="${f(a)}"` : ""}/>`);
  }
  drawPath(path: Path, paint: VPaint): void {
    this.shape(path.toSVGString(), paint, path.getFillType() === this.ck.FillType.EvenOdd, () => boundsOf(path));
  }
  drawRect(r: ArrayLike<number>, paint: VPaint): void {
    this.shape(rectD(r), paint, false, () => [r[0]!, r[1]!, r[2]!, r[3]!]);
  }
  drawRRect(rr: ArrayLike<number>, paint: VPaint): void {
    this.shape(rrectD(rr), paint, false, () => [rr[0]!, rr[1]!, rr[2]!, rr[3]!]);
  }
  drawLine(x0: number, y0: number, x1: number, y1: number, paint: VPaint): void {
    this.shape(`M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`, paint, false, () => [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]);
  }
  drawImageRect(image: Image | VImage, _src: ArrayLike<number>, dst: ArrayLike<number>, paint?: VPaint | null): void {
    const bytes = image instanceof VImage ? image.bytes : image.encodeToBytes();
    if (!bytes) return;
    const a = paint ? (paint.color[3] ?? 1) : 1;
    this.emit(`<image x="${f(dst[0]!)}" y="${f(dst[1]!)}" width="${f(dst[2]! - dst[0]!)}" height="${f(dst[3]! - dst[1]!)}" preserveAspectRatio="none"${matrix(this.state.m)}${a < 1 ? ` opacity="${f(a)}"` : ""} href="${dataUrl(bytes)}"/>`);
  }
  drawImageRectOptions(image: Image | VImage, src: ArrayLike<number>, dst: ArrayLike<number>, _f: unknown, _m: unknown, paint?: VPaint | null): void {
    this.drawImageRect(image, src, dst, paint);
  }

  /** A shape in a paint: its fill or stroke, opacity, blend, dash and blur, with a gradient or picture where it has one. */
  private shape(d: string, paint: VPaint, evenOdd: boolean, bounds: () => [number, number, number, number]): void {
    const t = matrix(this.state.m);
    const s = paint.shader;
    const attrs: string[] = [];
    const { rgb, a } = colour(paint.color);
    // A picture: drawn as an image inside the shape (a pattern would tile it).
    if (s?.kind === "image") {
      if (paint.stroke) return;
      this.save();
      this.clipWith(d, evenOdd, false);
      const m = mul(this.state.m, s.m);
      this.emit(`<image width="${s.image.width()}" height="${s.image.height()}" preserveAspectRatio="none"${matrix(m)}${a < 1 ? ` opacity="${f(a)}"` : ""}${paint.blend ? ` style="mix-blend-mode:${paint.blend}"` : ""} href="${dataUrl(s.image.bytes)}"/>`);
      this.restore();
      return;
    }
    let ink = rgb;
    let opacity = a;
    if (s?.kind === "linear" || s?.kind === "radial") {
      const id = this.id("g");
      const stops = s.colors.map((c, i) => {
        const k = colour(c);
        return `<stop offset="${f(s.pos[i] ?? 0)}" stop-color="${k.rgb}"${k.a < 1 ? ` stop-opacity="${f(k.a)}"` : ""}/>`;
      }).join("");
      const gt = ` gradientUnits="userSpaceOnUse"${matrix(s.m).replace("transform", "gradientTransform")}`;
      this.defs.push(
        s.kind === "linear"
          ? `<linearGradient id="${id}" x1="${f(s.p0[0]!)}" y1="${f(s.p0[1]!)}" x2="${f(s.p1[0]!)}" y2="${f(s.p1[1]!)}"${gt}>${stops}</linearGradient>`
          : `<radialGradient id="${id}" cx="${f(s.c[0]!)}" cy="${f(s.c[1]!)}" r="${f(s.r)}"${gt}>${stops}</radialGradient>`,
      );
      ink = `url(#${id})`;
    } else if (s?.kind === "sweep") {
      // SVG has no angular gradient: its first colour.
      const k = colour(s.colors[0] ?? [0, 0, 0, 1]);
      ink = k.rgb;
      opacity = a * k.a;
    }
    if (paint.stroke) {
      attrs.push(`fill="none" stroke="${ink}" stroke-width="${f(paint.width || 1)}"`);
      if (paint.cap !== "butt") attrs.push(`stroke-linecap="${paint.cap}"`);
      if (paint.join !== "miter") attrs.push(`stroke-linejoin="${paint.join}"`);
      if (paint.dash) attrs.push(`stroke-dasharray="${paint.dash.map(f).join(" ")}"`);
      if (opacity < 1) attrs.push(`stroke-opacity="${f(opacity)}"`);
    } else {
      attrs.push(`fill="${ink}"`);
      if (evenOdd) attrs.push(`fill-rule="evenodd"`);
      if (opacity < 1) attrs.push(`fill-opacity="${f(opacity)}"`);
    }
    if (paint.blend) attrs.push(`style="mix-blend-mode:${paint.blend}"`);
    if (paint.blur > 0) {
      const [x0, y0, x1, y1] = bounds();
      const m = paint.blur * 3 + (paint.stroke ? paint.width : 0);
      attrs.push(`filter="url(#${this.blurFilter(paint.blur, `x="${f(x0 - m)}" y="${f(y0 - m)}" width="${f(x1 - x0 + 2 * m)}" height="${f(y1 - y0 + 2 * m)}"`)})"`);
    }
    this.emit(`<path d="${d}"${t} ${attrs.join(" ")}/>`);
  }

  /** A paragraph as text, each glyph where CanvasKit put it. */
  drawParagraph(para: Paragraph, x: number, y: number): void {
    const info = this.text.info(para);
    if (!info) return;
    const { face } = info;
    this.faces.set(`${face.family}|${face.weight}|${face.italic}`, face);
    const { rgb, a } = colour(info.color);
    const style = `font-family="${esc(`'${face.family}', 'Inter', sans-serif`)}" font-size="${f(info.size)}"${face.weight !== 400 ? ` font-weight="${face.weight}"` : ""}${face.italic ? ' font-style="italic"' : ""} fill="${rgb}"${a < 1 ? ` fill-opacity="${f(a)}"` : ""}`;
    const m = mul(this.state.m, [1, 0, 0, 1, x, y]);
    const spans: string[] = [];
    // CanvasKit's glyph offsets count UTF-8 bytes: where each byte offset is in the string.
    const at = new Map<number, number>();
    let byte = 0;
    for (let i = 0; i < info.text.length; ) {
      at.set(byte, i);
      const cp = info.text.codePointAt(i)!;
      byte += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      i += cp > 0xffff ? 2 : 1;
    }
    at.set(byte, info.text.length);
    const placed = [m[0], m[1], m[2], m[3], m[4] - this.area.x, m[5] - this.area.y] as Mat;
    let units: PlacedText["units"] = [];
    let uy = 0;
    const place = () => {
      if (units.some((u) => u.text.trim())) this.texts.push({ units, y: uy, size: info.size, m: placed });
      units = [];
    };
    // Characters and their places: one tspan a run of single-character glyphs, one a cluster.
    for (const line of para.getShapedLines()) {
      place();
      for (const run of line.runs) {
        const n = run.glyphs.length;
        let chars = "";
        let xs: string[] = [];
        let y0 = 0;
        const flush = () => {
          if (chars) spans.push(`<tspan x="${xs.join(" ")}" y="${f(y0)}">${esc(chars)}</tspan>`);
          chars = "";
          xs = [];
        };
        for (let i = 0; i < n; i++) {
          const piece = info.text.slice(at.get(run.offsets[i]!) ?? 0, at.get(run.offsets[i + 1]!) ?? info.text.length);
          if (!piece || /^[\n\r]+$/.test(piece)) continue;
          const gx = run.positions[i * 2]!;
          const gy = run.positions[i * 2 + 1]!;
          if (units.length && Math.abs(gy - uy) > 0.01) place();
          uy = gy;
          units.push({ text: piece, x: gx, end: run.positions[i * 2 + 2] ?? gx });
          if (chars && Math.abs(gy - y0) > 0.01) flush();
          y0 = gy;
          const points = [...piece];
          if (points.length > 1) {
            // A cluster (a ligature, an emoji, an icon font's name): placed as one.
            flush();
            spans.push(`<tspan x="${f(gx)}" y="${f(gy)}">${esc(piece)}</tspan>`);
            continue;
          }
          chars += piece;
          xs.push(f(gx));
        }
        flush();
      }
    }
    place();
    if (spans.length) this.emit(`<text${matrix(m)} ${style} xml:space="preserve">${spans.join("")}</text>`);
  }

  /** The SVG: its size, defs (gradients, clips, filters, fonts) and drawing. */
  finish(o: SvgOptions, fonts: string): string {
    this.state.scopes = [];
    this.sync();
    const { x, y, w, h } = o.area;
    const scale = o.scale ?? 1;
    const defs = [fonts ? `<style>${fonts}</style>` : "", ...this.defs].join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w * scale)}" height="${f(h * scale)}" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}">${defs ? `<defs>${defs}</defs>` : ""}${this.body.join("")}</svg>`;
  }
}

function rectD(r: ArrayLike<number>): string {
  return `M${f(r[0]!)} ${f(r[1]!)}H${f(r[2]!)}V${f(r[3]!)}H${f(r[0]!)}Z`;
}

/** A CanvasKit rounded rect (rect, then x/y radii for each corner: TL, TR, BR, BL) as a path. */
function rrectD(rr: ArrayLike<number>): string {
  const [l, t, r, b] = [rr[0]!, rr[1]!, rr[2]!, rr[3]!];
  const k = (i: number) => rr[4 + i] ?? 0;
  const [tlx, tly, trx, try_, brx, bry, blx, bly] = [k(0), k(1), k(2), k(3), k(4), k(5), k(6), k(7)];
  if (![tlx, tly, trx, try_, brx, bry, blx, bly].some((v) => v > 0)) return rectD(rr);
  const arc = (rx: number, ry: number, x: number, y: number) => (rx > 0 && ry > 0 ? `A${f(rx)} ${f(ry)} 0 0 1 ${f(x)} ${f(y)}` : `L${f(x)} ${f(y)}`);
  return (
    `M${f(l + tlx)} ${f(t)}H${f(r - trx)}${arc(trx, try_, r, t + try_)}V${f(b - bry)}${arc(brx, bry, r - brx, b)}` +
    `H${f(l + blx)}${arc(blx, bly, l, b - bly)}V${f(t + tly)}${arc(tlx, tly, l + tlx, t)}Z`
  );
}

function boundsOf(path: Path): [number, number, number, number] {
  const b = path.getBounds();
  return [b[0]!, b[1]!, b[2]!, b[3]!];
}

/** A page of HTML holding SVGs as the pages of a PDF, each its own size, for a browser to print. */
export function pdfPagesHtml(pages: { svg: string; w: number; h: number }[]): string {
  const css = pages.map((p, i) => `@page p${i}{size:${p.w}px ${p.h}px;margin:0}.p${i}{page:p${i};width:${p.w}px;height:${p.h}px}`).join("");
  const body = pages.map((p, i) => `<div class="pg p${i}">${p.svg}</div>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}.pg{overflow:hidden;break-after:page}.pg:last-child{break-after:auto}.pg>svg{display:block;width:100%;height:100%}${css}</style></head><body>${body}</body></html>`;
}

/**
 * Records `draw` (draw.ts calls, given the recording CanvasKit and canvas) as an SVG of `o.area`, with
 * the fonts its text uses embedded.
 */
export async function recordSvg(
  ck: CanvasKit,
  text: TextEngine,
  o: SvgOptions,
  draw: (kit: CanvasKit, canvas: Canvas) => void,
): Promise<string> {
  const canvas = new SvgCanvas(ck, text, o.area);
  if (o.background !== false) canvas.clear(ck.WHITE);
  draw(recordingKit(ck), canvas as unknown as Canvas);
  let fonts = "";
  if (o.embedFonts !== false) {
    const rules: string[] = [];
    for (const face of canvas.faces.values()) {
      const got = await text.fonts.bytesOf(face);
      if (!got) continue;
      const b = new Uint8Array(got.bytes);
      rules.push(
        `@font-face{font-family:'${got.face.family.replace(/'/g, "")}';font-weight:${got.face.weight};font-style:${got.face.italic ? "italic" : "normal"};src:url(${dataUrl(b, fontMime(b))})}`,
      );
    }
    fonts = rules.join("");
  }
  return canvas.finish(o, fonts);
}

/** The text `draw` draws in `area`, placed (see PlacedText), with no SVG made of it. */
export function recordText(ck: CanvasKit, text: TextEngine, area: SvgOptions["area"], draw: (kit: CanvasKit, canvas: Canvas) => void): PlacedText[] {
  const canvas = new SvgCanvas(ck, text, area);
  draw(recordingKit(ck), canvas as unknown as Canvas);
  return canvas.texts;
}
