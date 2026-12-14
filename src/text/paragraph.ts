// Text as CanvasKit paragraphs, shared by layout (measuring) and drawing. Text styles are Pen's:
// fontFamily, fontSize, fontWeight ("normal", "bold", "600"), fontStyle, letterSpacing, lineHeight (a
// multiple of the size; the font's own when left out), textAlign. Text is painted with its fill;
// text without one is invisible, as in Pen. Pen doesn't draw `underline` or `strikethrough`, so they
// aren't drawn here either (they stay in the file).
import type { CanvasKit, Paragraph, ParagraphStyle } from "canvaskit-wasm";
import type { Fills, NodeProps, Vars } from "../doc/schema.js";
import { colorOf, resolveOr, type RGBA } from "../doc/values.js";
import { DEFAULT_FONT, type FontFace, type FontLibrary } from "./fonts.js";

const WEIGHTS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};

/** A font weight as a number: "bold" → 700, "600" → 600. */
export function weightOf(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value === undefined || value === null || value === "normal" || value === "regular" || value === "400") return 400;
  if (value === "500") return 500;
  if (value === "semibold" || value === "600") return 600;
  if (value === "bold" || value === "700") return 700;
  if (value === "medium") return 500;
  if (value === "300") return 300;
  if (value === "800") return 800;
  const s = String(value).trim().toLowerCase().replace(/[\s_-]/g, "");
  if (WEIGHTS[s] !== undefined) return WEIGHTS[s]!;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(1000, n)) : 400;
}

export function resolveFaceParts(props: NodeProps, vars: Vars): [string, number, boolean] {
  const ff = props.fontFamily;
  const family =
    ff === undefined ? DEFAULT_FONT : typeof ff === "string" && !ff.startsWith("$") ? ff : String(resolveOr(ff, vars, DEFAULT_FONT));
  const fw = props.fontWeight;
  const weight = weightOf(typeof fw === "string" && fw.startsWith("$") ? resolveOr(fw, vars, "normal") : fw);
  const fs = props.fontStyle;
  const rawStyle = fs === undefined ? "normal" : typeof fs === "string" && !fs.startsWith("$") ? fs : String(resolveOr(fs, vars, "normal"));
  const italic =
    rawStyle === "italic" ||
    rawStyle === "oblique" ||
    (rawStyle !== "normal" && (rawStyle.toLowerCase() === "italic" || rawStyle.toLowerCase() === "oblique"));
  return [family, weight, italic];
}

export function faceOf(props: NodeProps, vars: Vars): FontFace {
  const [family, weight, italic] = resolveFaceParts(props, vars);
  return { family, weight, italic };
}

/** Whether a fill (one of a list) is switched on. */
export const isEnabled = (f: unknown, vars: Vars) =>
  !(f && typeof f === "object" && "enabled" in f && resolveOr((f as { enabled?: unknown }).enabled, vars, true) === false);

/** The colour text is painted in: its top switched-on colour fill (transparent when it has none). */
export function textColor(fill: Fills | undefined, vars: Vars): RGBA {
  const list = Array.isArray(fill) ? fill : fill === undefined ? [] : [fill];
  for (let i = list.length - 1; i >= 0; i--) {
    const f = list[i];
    if (!isEnabled(f, vars)) continue;
    try {
      if (typeof f === "string") return colorOf(f, vars);
      if (f && typeof f === "object" && f.type === "color") return colorOf(f.color, vars);
      if (f && typeof f === "object" && f.type === "gradient" && f.colors?.length) return colorOf(f.colors[0]!.color, vars);
    } catch {
      /* an unresolvable colour: try the next fill */
    }
  }
  return [0, 0, 0, 0];
}

const num = (v: unknown, vars: Vars, fallback: number) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (v === undefined || v === null) return fallback;
  const r = Number(resolveOr(v, vars, fallback));
  return Number.isFinite(r) ? r : fallback;
};

const MAX_CACHED = 16384;
const METRICS_CACHED = 131072;
const STYLE_CACHED = 4096;
const MEASURE_COLOR: RGBA = [0, 0, 0, 1];

export interface TextMetrics {
  width: number;
  height: number;
}

/**
 * Measurements of text taken elsewhere (the host measures a document's text while its window starts):
 * cache keys, and each one's width and height in `sizes` (two numbers a key).
 */
export interface MeasuredText {
  keys: string[];
  sizes: Float64Array;
}

/** What a paragraph says and how (one style for all of it), for drawing it as text elsewhere (an SVG export). */
export interface ParagraphInfo {
  text: string;
  face: FontFace;
  size: number;
  color: RGBA;
  letterSpacing: number;
}

export class TextEngine {
  private cache = new Map<string, Paragraph>();
  private styleCache = new Map<string, ParagraphStyle>();
  private metricsCache = new Map<string, TextMetrics>();
  private heightCache = new Map<string, number>();
  private laidOutWidth = new WeakMap<Paragraph, number>();
  private origLayouts = new WeakMap<Paragraph, (width: number) => void>();
  private autoByProps = new WeakMap<Vars, WeakMap<NodeProps, TextMetrics>>();
  private fwByProps = new WeakMap<Vars, WeakMap<NodeProps, { w: number; wm: number; m: TextMetrics }>>();
  private readonly measureColor4f: Float32Array;
  private infos = new WeakMap<Paragraph, ParagraphInfo>();

  /** Every measurement this engine holds (see `MeasuredText`). */
  measured(): MeasuredText {
    const keys = [...this.metricsCache.keys()];
    const sizes = new Float64Array(keys.length * 2);
    let i = 0;
    for (const m of this.metricsCache.values()) {
      sizes[i++] = m.width;
      sizes[i++] = m.height;
    }
    return { keys, sizes };
  }

  /** Takes measurements from elsewhere, as many as the cache holds (those it already has stay). */
  addMeasured(m: MeasuredText): void {
    const n = Math.min(m.keys.length, Math.floor(m.sizes.length / 2), METRICS_CACHED - this.metricsCache.size);
    for (let i = 0; i < n; i++) {
      const k = m.keys[i]!;
      if (!this.metricsCache.has(k)) this.metricsCache.set(k, { width: m.sizes[2 * i]!, height: m.sizes[2 * i + 1]! });
    }
  }

  /** The text and face a measurement's key stands for (see measureText). */
  static measuredFace(key: string): { text: string; face: FontFace } | undefined {
    const parts = key.split("\0");
    if (parts.length !== 6 && parts.length !== 8) return undefined;
    const [text, family, flags] = parts as [string, string, string];
    const f = Number(flags);
    if (!family || !Number.isInteger(f)) return undefined;
    return { text, face: { family, weight: f >> 3, italic: (f & 4) !== 0 } };
  }

  /** What `p` (one of this engine's paragraphs) says and how. */
  info(p: Paragraph): ParagraphInfo | undefined {
    return this.infos.get(p);
  }

  constructor(
    readonly ck: CanvasKit,
    readonly fonts: FontLibrary,
  ) {
    this.measureColor4f = ck.Color4f(0, 0, 0, 1);
  }

  /**
   * Lays out `para` to `width`, skipping the CanvasKit WASM call if `para` was already laid out
   * at `width`.
   */
  layoutParagraph(para: Paragraph, width: number): void {
    if (this.laidOutWidth.get(para) === width) return;
    const orig = this.origLayouts.get(para);
    if (orig) orig(width);
    else para.layout(width);
    this.laidOutWidth.set(para, width);
  }

  private resolveTextParams(props: NodeProps, vars: Vars) {
    const face = faceOf(props, vars);
    const used = this.fonts.resolveLoaded(face);
    const size = num(props.fontSize, vars, 14);
    const lh = props.lineHeight === undefined ? undefined : num(props.lineHeight, vars, 0) || undefined;
    const letterSpacing = num(props.letterSpacing, vars, 0);
    const rawContent = props.content;
    const text =
      rawContent === undefined
        ? ""
        : typeof rawContent === "string" && !rawContent.startsWith("$")
          ? rawContent
          : String(resolveOr(rawContent, vars, rawContent));
    const align = props.textAlign ?? "left";
    return { used, size, lh, letterSpacing, text, align };
  }

  private getStyle(
    used: FontFace,
    size: number,
    lh: number | undefined,
    letterSpacing: number,
    paint: RGBA,
    align: string,
  ): ParagraphStyle {
    const sk = `${used.family}\0${used.weight}\0${used.italic ? 1 : 0}\0${size}\0${lh ?? ""}\0${letterSpacing}\0${paint[0]},${paint[1]},${paint[2]},${paint[3]}\0${align}`;
    let style = this.styleCache.get(sk);
    if (style) return style;
    const ck = this.ck;
    style = new ck.ParagraphStyle({
      textAlign:
        align === "center" ? ck.TextAlign.Center : align === "right" ? ck.TextAlign.Right : align === "justify" ? ck.TextAlign.Justify : ck.TextAlign.Left,
      textStyle: {
        color: paint === MEASURE_COLOR ? this.measureColor4f : ck.Color4f(...paint),
        fontFamilies: used.family === DEFAULT_FONT ? [DEFAULT_FONT] : [used.family, DEFAULT_FONT],
        fontSize: size,
        fontStyle: {
          weight: { value: used.weight } as never,
          slant: used.italic ? ck.FontSlant.Italic : ck.FontSlant.Upright,
        },
        letterSpacing,
        ...(lh !== undefined ? { heightMultiplier: lh, halfLeading: true } : {}),
      },
    });
    this.styleCache.set(sk, style);
    if (this.styleCache.size > STYLE_CACHED) {
      this.styleCache.delete(this.styleCache.keys().next().value!);
    }
    return style;
  }

  private getParagraphResolved(
    used: FontFace,
    size: number,
    lh: number | undefined,
    letterSpacing: number,
    paint: RGBA,
    text: string,
    align: string,
  ): Paragraph {
    const k = `${text}\0${used.family}\0${used.weight}\0${used.italic ? 1 : 0}\0${size}\0${lh ?? ""}\0${letterSpacing}\0${paint[0]},${paint[1]},${paint[2]},${paint[3]}\0${align}`;
    const hit = this.cache.get(k);
    if (hit) {
      if (this.cache.size > MAX_CACHED * 0.75) {
        this.cache.delete(k);
        this.cache.set(k, hit);
      }
      return hit;
    }
    const style = this.getStyle(used, size, lh, letterSpacing, paint, align);
    const builder = this.ck.ParagraphBuilder.MakeFromFontCollection(style, this.fonts.collection);
    builder.addText(text);
    const p = builder.build();
    builder.delete();
    const origLayout = p.layout.bind(p);
    this.origLayouts.set(p, origLayout);
    p.layout = (w: number) => {
      if (this.laidOutWidth.get(p) === w) return;
      origLayout(w);
      this.laidOutWidth.set(p, w);
    };
    this.cache.set(k, p);
    this.infos.set(p, { text, face: used, size, color: paint, letterSpacing });
    if (this.cache.size > MAX_CACHED) {
      const oldKey = this.cache.keys().next().value!;
      this.cache.delete(oldKey);
    }
    return p;
  }

  /**
   * The paragraph for a text node (or a note's, prompt's or context's text), not yet laid out to a
   * width. Throws FontsNeeded when its font isn't loaded, so the caller can load it and try again.
   */
  paragraph(props: NodeProps, vars: Vars, color?: RGBA): Paragraph {
    const { used, size, lh, letterSpacing, text, align } = this.resolveTextParams(props, vars);
    const paint = color ?? textColor(props.fill, vars);
    return this.getParagraphResolved(used, size, lh, letterSpacing, paint, text, align);
  }

  /**
   * Cached Yoga measure result for a text node, hitting JS memory without calling SkParagraph WASM
   * on repeated layout passes or identical text/style nodes.
   * `widthMode`: 0 = Undefined, 1 = Exactly, 2 = AtMost.
   */
  measureText(props: NodeProps, vars: Vars, growth: string, width: number, widthMode: number): TextMetrics {
    const auto = growth === "auto";
    if (auto) {
      let byP = this.autoByProps.get(vars);
      const cached = byP?.get(props);
      if (cached) return cached;
    } else if (growth === "fixed-width") {
      const byP = this.fwByProps.get(vars);
      const cached = byP?.get(props);
      if (cached && cached.w === width && cached.wm === widthMode) return cached.m;
    }
    const ff = props.fontFamily;
    const family =
      ff === undefined ? DEFAULT_FONT : typeof ff === "string" && !ff.startsWith("$") ? ff : String(resolveOr(ff, vars, DEFAULT_FONT));
    const fw = props.fontWeight;
    const weight = weightOf(typeof fw === "string" && fw.startsWith("$") ? resolveOr(fw, vars, "normal") : fw);
    const fs = props.fontStyle;
    const rawStyle = fs === undefined ? "normal" : typeof fs === "string" && !fs.startsWith("$") ? fs : String(resolveOr(fs, vars, "normal"));
    const italic =
      rawStyle === "italic" ||
      rawStyle === "oblique" ||
      (rawStyle !== "normal" && (rawStyle.toLowerCase() === "italic" || rawStyle.toLowerCase() === "oblique"));
    const used = this.fonts.resolveLoadedParts(family, weight, italic);
    const size = num(props.fontSize, vars, 14);
    const lh = props.lineHeight === undefined ? undefined : num(props.lineHeight, vars, 0) || undefined;
    const letterSpacing = num(props.letterSpacing, vars, 0);
    const rawContent = props.content;
    const text =
      rawContent === undefined
        ? ""
        : typeof rawContent === "string" && !rawContent.startsWith("$")
          ? rawContent
          : String(resolveOr(rawContent, vars, rawContent));
    const isJustify = props.textAlign === "justify";
    const flags = (used.weight << 3) | (used.italic ? 4 : 0) | (isJustify ? 2 : 0) | (auto ? 0 : 1);
    const modeKey = auto || widthMode === 0 ? 0 : widthMode;
    const widthKey = modeKey === 0 ? 0 : width;
    const mk = auto
      ? `${text}\0${used.family}\0${flags}\0${size}\0${lh ?? ""}\0${letterSpacing}`
      : `${text}\0${used.family}\0${flags}\0${size}\0${lh ?? ""}\0${letterSpacing}\0${modeKey}\0${widthKey}`;
    const hit = this.metricsCache.get(mk);
    if (hit) {
      if (this.metricsCache.size > METRICS_CACHED * 0.75) {
        this.metricsCache.delete(mk);
        this.metricsCache.set(mk, hit);
      }
      if (auto) {
        let byP = this.autoByProps.get(vars);
        if (!byP) this.autoByProps.set(vars, (byP = new WeakMap()));
        byP.set(props, hit);
      } else if (growth === "fixed-width") {
        let byP = this.fwByProps.get(vars);
        if (!byP) this.fwByProps.set(vars, (byP = new WeakMap()));
        byP.set(props, { w: width, wm: widthMode, m: hit });
      }
      return hit;
    }
    const style = this.getStyle(used, size, lh, letterSpacing, MEASURE_COLOR, isJustify ? "justify" : "left");
    const builder = this.ck.ParagraphBuilder.MakeFromFontCollection(style, this.fonts.collection);
    builder.addText(text);
    const para = builder.build();
    builder.delete();
    let w: number;
    let h: number;
    if (auto) {
      para.layout(1e7);
      w = Math.ceil(para.getMaxIntrinsicWidth());
      h = Math.ceil(para.getHeight());
    } else {
      if (widthMode === 1) {
        w = width;
        para.layout(Math.max(1, w));
      } else {
        para.layout(1e7);
        const natural = Math.ceil(para.getMaxIntrinsicWidth());
        w = widthMode === 2 ? Math.min(width, natural) : natural;
        if (w < natural) {
          para.layout(Math.max(1, w));
        }
      }
      h = Math.ceil(para.getHeight());
    }
    para.delete();
    const res: TextMetrics = { width: w, height: h };
    this.metricsCache.set(mk, res);
    if (this.metricsCache.size > METRICS_CACHED) {
      const oldest = this.metricsCache.keys().next().value!;
      this.metricsCache.delete(oldest);
    }
    if (auto) {
      let byP = this.autoByProps.get(vars);
      if (!byP) this.autoByProps.set(vars, (byP = new WeakMap()));
      byP.set(props, res);
    } else if (growth === "fixed-width") {
      let byP = this.fwByProps.get(vars);
      if (!byP) this.fwByProps.set(vars, (byP = new WeakMap()));
      byP.set(props, { w: width, wm: widthMode, m: res });
    }
    return res;
  }

  /**
   * Cached un-ceiled paragraph height at `width` (for `fixed-width-height` overflow bounds in `damage.ts`).
   */
  measureHeight(props: NodeProps, vars: Vars, width: number): number {
    const { used, size, lh, letterSpacing, text, align } = this.resolveTextParams(props, vars);
    const mAlign = align === "justify" ? "justify" : "left";
    const layoutW = Math.max(1, width);
    const hk = `${text}\0${used.family}\0${used.weight}\0${used.italic ? 1 : 0}\0${size}\0${lh ?? ""}\0${letterSpacing}\0${mAlign}\0${layoutW}`;
    const hit = this.heightCache.get(hk);
    if (hit !== undefined) {
      if (this.heightCache.size > METRICS_CACHED * 0.75) {
        this.heightCache.delete(hk);
        this.heightCache.set(hk, hit);
      }
      return hit;
    }
    const style = this.getStyle(used, size, lh, letterSpacing, MEASURE_COLOR, mAlign);
    const builder = this.ck.ParagraphBuilder.MakeFromFontCollection(style, this.fonts.collection);
    builder.addText(text);
    const para = builder.build();
    builder.delete();
    para.layout(layoutW);
    const h = para.getHeight();
    para.delete();
    this.heightCache.set(hk, h);
    if (this.heightCache.size > METRICS_CACHED) {
      const oldest = this.heightCache.keys().next().value!;
      this.heightCache.delete(oldest);
    }
    return h;
  }
}
