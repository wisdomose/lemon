// Measuring a document's text ahead of its window. Shaping text is most of a big document's first
// layout (a 10,000-screen file: ~2.5 s of a window's ~3 s). The host reads the file seconds before the
// window has started and applied it, so it measures the text meanwhile, a slice at a time, and the
// window takes those measurements instead of shaping the same text again.
//
// Only text drawn wholly in its own font is passed on: what is measured then depends only on that
// font's file and the text, so both processes get the same numbers. Text needing a fallback font for
// a character (an emoji, a script the font lacks) depends on which fonts each process happens to have
// loaded, and the window measures it itself.
import type { Typeface } from "canvaskit-wasm";
import type { TreeNode, Vars } from "../doc/schema.js";
import type { Engine } from "../engine.js";
import { facesUsed, layout } from "../layout/layout.js";
import type { FontFace } from "./fonts.js";
import { TextEngine, type MeasuredText } from "./paragraph.js";

/** Fewer text nodes than this and the window measures them itself in about as long as asking takes. */
export const MEASURE_AHEAD_MIN_TEXTS = 1000;
/** The longest measuring waits for the document's fonts. */
const FONTS_WAIT_MS = 2000;
/** Top-level frames laid out between yields, and the time a slice may take before the next yields. */
const SLICE_TOPS = 50;
const SLICE_MS = 12;

function countTexts(n: TreeNode, limit: number, acc = { n: 0 }): number {
  if (n.type === "text") acc.n++;
  for (const c of n.children) {
    if (acc.n >= limit) break;
    countTexts(c, limit, acc);
  }
  return acc.n;
}

// A timer, not setImmediate: in Electron's main process the latter can keep a window's requests waiting.
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Lays out `tree` with a text engine of its own on `engine`'s fonts (so `engine`'s caches are left as
 * they are), yielding to the event loop every few milliseconds, and returns the measurements a window
 * can take (see above). Empty for a small document, or when `stopped()` says to give up.
 */
export async function measureAhead(engine: Engine, tree: TreeNode, vars: Vars, stopped: () => boolean = () => false): Promise<MeasuredText> {
  const none: MeasuredText = { keys: [], sizes: new Float64Array() };
  if (countTexts(tree, MEASURE_AHEAD_MIN_TEXTS) < MEASURE_AHEAD_MIN_TEXTS) return none;
  // A font not on this computer yet is downloaded; the window doesn't wait that long (the text in it
  // is left for the window to measure).
  await Promise.race([engine.fonts.ensure(facesUsed(tree, vars)), new Promise((r) => setTimeout(r, FONTS_WAIT_MS))]);
  if (stopped()) return none;
  const text = new TextEngine(engine.ck, engine.fonts);
  const tops = tree.children;
  let at = performance.now();
  for (let i = 0; i < tops.length; i += SLICE_TOPS) {
    try {
      layout({ ...tree, children: tops.slice(i, i + SLICE_TOPS) }, vars, text);
    } catch {
      // A font still missing (FontsNeeded) or a node layout can't take: the window measures those.
    }
    if (performance.now() - at > SLICE_MS) {
      await pause();
      if (stopped()) return none;
      at = performance.now();
    }
  }
  return await drawnInOwnFont(engine, text.measured(), stopped);
}

/** The measurements whose text every character of is in the measured face itself. */
async function drawnInOwnFont(engine: Engine, all: MeasuredText, stopped: () => boolean): Promise<MeasuredText> {
  const { ck, fonts } = engine;
  const faces = new Map<string, Typeface | null>();
  const typefaceOf = async (face: FontFace) => {
    const k = `${face.family}|${face.weight}|${face.italic ? "i" : ""}`;
    if (!faces.has(k)) {
      const file = await fonts.bytesOf(face).catch(() => undefined);
      // Only the face itself: bytesOf answers with the nearest style it has.
      const same = file && file.face.family === face.family && file.face.weight === face.weight && file.face.italic === face.italic;
      faces.set(k, same ? ck.Typeface.MakeTypefaceFromData(file.bytes) : null);
    }
    return faces.get(k)!;
  };
  const keys: string[] = [];
  const sizes: number[] = [];
  let at = performance.now();
  try {
    for (let i = 0; i < all.keys.length; i++) {
      const key = all.keys[i]!;
      const parsed = TextEngine.measuredFace(key);
      if (!parsed) continue;
      const tf = await typefaceOf(parsed.face);
      if (!tf || !ownGlyphs(tf, parsed.text)) continue;
      keys.push(key);
      sizes.push(all.sizes[2 * i]!, all.sizes[2 * i + 1]!);
      if ((i & 255) === 0 && performance.now() - at > SLICE_MS) {
        await pause();
        if (stopped()) return { keys: [], sizes: new Float64Array() };
        at = performance.now();
      }
    }
  } finally {
    for (const tf of faces.values()) tf?.delete();
  }
  return { keys, sizes: Float64Array.from(sizes) };
}

/** Whether the face has a glyph of its own for every character of `text` (no control characters). */
function ownGlyphs(tf: Typeface, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return false;
  const points = [...text].length;
  if (!points) return true;
  const ids = tf.getGlyphIDs(text, points);
  for (let i = 0; i < points; i++) if (!ids[i]) return false;
  return true;
}
