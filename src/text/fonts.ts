// Fonts for layout and drawing. Both measure and draw text with the same CanvasKit font collection,
// so what the layout measures is exactly what gets drawn.
import type { CanvasKit, FontCollection, TypefaceFontProvider } from "canvaskit-wasm";

/** One font file: a family at a weight, upright or italic. */
export interface FontFace {
  family: string;
  weight: number;
  italic: boolean;
}

/** Where font files come from: Google Fonts in Node, the host app in a browser window. */
export interface FontSource {
  /** Styles a family offers, as "400" / "400i" keys; undefined if the family is unknown. */
  styles(family: string): string[] | undefined;
  load(face: FontFace): Promise<ArrayBuffer>;
}

/** The family used when a node names none, and the fallback for missing glyphs. */
export const DEFAULT_FONT = "Inter";

const key = (f: FontFace) => `${f.family}|${f.weight}|${f.italic ? "i" : ""}`;

/** Thrown during layout when text needs font files that are not loaded yet. */
export class FontsNeeded extends Error {
  constructor(readonly faces: FontFace[]) {
    super(`Fonts not loaded yet: ${faces.map(key).join(", ")}`);
  }
}

/** A face whose file couldn't be loaded: its text is drawn in the fallback font while it is tried again. */
export interface FontFailure {
  face: FontFace;
  /** The last attempt's error. */
  error: string;
  attempts: number;
}

/** How long after each failed attempt a face is tried again; the last delay repeats. */
export const FONT_RETRY_MS = [2_000, 10_000, 60_000, 300_000];

/** A face as people read it: "Playfair Display 800 italic". */
export const faceName = (f: FontFace) => `${f.family} ${f.weight}${f.italic ? " italic" : ""}`;

export class FontLibrary {
  readonly provider: TypefaceFontProvider;
  private coll: FontCollection;
  private loaded = new Set<string>();
  /** Faces that failed to load, by key. Layout doesn't wait for them: they are drawn in the fallback font. */
  private failures = new Map<string, FontFailure & { timer?: ReturnType<typeof setTimeout> }>();
  private listeners = new Set<() => void>();
  private gen = 0;
  private resolved = new Map<string, { face: FontFace; key: string }>();
  private resolvedByParts = new Map<string, Map<number, { face: FontFace; key: string; ready: boolean }>>();
  private defaultFaceReady: FontFace | undefined;

  constructor(
    readonly ck: CanvasKit,
    private source: FontSource,
  ) {
    this.provider = ck.TypefaceFontProvider.Make();
    this.coll = this.makeCollection();
  }

  private makeCollection(): FontCollection {
    const c = this.ck.FontCollection.Make();
    c.setDefaultFontManager(this.provider);
    c.enableFontFallback();
    return c;
  }

  /** What paragraphs are built with: finds the registered fonts by family. */
  get collection(): FontCollection {
    return this.coll;
  }

  /**
   * Goes up when a face that had failed loads after all. Text measured or drawn before then used the
   * fallback font, so whatever keeps measurements or layouts compares this to know they are stale.
   */
  get generation(): number {
    return this.gen;
  }

  /** Families registered from bytes the host already has (e.g. the window's own UI font). */
  private local = new Map<string, string[]>();

  /** Whether the family exists at all. */
  known(family: string): boolean {
    return this.styles(family) !== undefined;
  }

  /** Styles the family offers ("400", "700i", …), or undefined for an unknown family. */
  styles(family: string): string[] | undefined {
    return this.local.get(family) ?? this.source.styles(family);
  }

  /** Registers a font file that doesn't come from the font source. */
  addLocal(face: FontFace, bytes: ArrayBuffer): void {
    const styles = this.local.get(face.family) ?? [];
    styles.push(`${face.weight}${face.italic ? "i" : ""}`);
    this.local.set(face.family, styles);
    this.resolved.clear();
    this.resolvedByParts.clear();
    this.defaultFaceReady = undefined;
    this.localBytes.set(key(face), bytes);
    this.add(face, bytes);
  }

  /** The files of the faces registered with addLocal (the font source has the others). */
  private localBytes = new Map<string, ArrayBuffer>();

  /** The file of a face as it is drawn (its nearest style), for embedding it (an SVG export); undefined when it has none. */
  async bytesOf(face: FontFace): Promise<{ face: FontFace; bytes: ArrayBuffer } | undefined> {
    const used = this.resolve(face);
    const k = key(used);
    if (!this.loaded.has(k)) return undefined;
    const bytes = this.localBytes.get(k) ?? (await this.source.load(used).catch(() => undefined));
    return bytes ? { face: used, bytes } : undefined;
  }

  private resolveEntry(face: FontFace): { face: FontFace; key: string } {
    const k = key(face);
    let hit = this.resolved.get(k);
    if (hit) return hit;
    const family = this.known(face.family) ? face.family : DEFAULT_FONT;
    const styles = this.styles(family) ?? ["400"];
    const want = face.italic ? styles.filter((s) => s.endsWith("i")) : styles.filter((s) => !s.endsWith("i"));
    const pool = (want.length ? want : styles).map((s) => ({ w: parseInt(s, 10), i: s.endsWith("i") }));
    pool.sort((a, b) => Math.abs(a.w - face.weight) - Math.abs(b.w - face.weight) || a.w - b.w);
    const best = pool[0]!;
    const resolvedFace: FontFace = { family, weight: best.w, italic: best.i };
    hit = { face: resolvedFace, key: key(resolvedFace) };
    this.resolved.set(k, hit);
    return hit;
  }

  /** The face that will actually be used for a request: the nearest style the family has. */
  resolve(face: FontFace): FontFace {
    return this.resolveEntry(face).face;
  }

  isLoaded(face: FontFace): boolean {
    const k = this.resolveEntry(face).key;
    return this.loaded.has(k) || this.failures.has(k);
  }

  /** Resolves `face` and throws `FontsNeeded` if it is not loaded yet (single lookup). */
  resolveLoaded(face: FontFace): FontFace {
    const entry = this.resolveEntry(face);
    if (!this.loaded.has(entry.key) && !this.failures.has(entry.key)) throw new FontsNeeded([face]);
    return entry.face;
  }

  /** Zero-allocation `resolveLoaded` by `(family, weight, italic)`. */
  resolveLoadedParts(family: string, weight: number, italic: boolean): FontFace {
    if (family === DEFAULT_FONT && weight === 400 && !italic && this.defaultFaceReady) {
      return this.defaultFaceReady;
    }
    let byStyle = this.resolvedByParts.get(family);
    const packed = weight * 2 + (italic ? 1 : 0);
    let cached = byStyle?.get(packed);
    if (cached) {
      if (cached.ready) {
        if (family === DEFAULT_FONT && weight === 400 && !italic) this.defaultFaceReady = cached.face;
        return cached.face;
      }
      if (this.loaded.has(cached.key) || this.failures.has(cached.key)) {
        cached.ready = true;
        if (family === DEFAULT_FONT && weight === 400 && !italic) this.defaultFaceReady = cached.face;
        return cached.face;
      }
      throw new FontsNeeded([{ family, weight, italic }]);
    }
    const req: FontFace = { family, weight, italic };
    const entry = this.resolveEntry(req);
    const ready = this.loaded.has(entry.key) || this.failures.has(entry.key);
    if (!byStyle) {
      byStyle = new Map();
      this.resolvedByParts.set(family, byStyle);
    }
    cached = { face: entry.face, key: entry.key, ready };
    byStyle.set(packed, cached);
    if (!ready) throw new FontsNeeded([req]);
    if (family === DEFAULT_FONT && weight === 400 && !italic) this.defaultFaceReady = entry.face;
    return entry.face;
  }

  /** Faces among `faces` that still need loading. */
  missing(faces: FontFace[]): FontFace[] {
    const out = new Map<string, FontFace>();
    for (let i = 0; i < faces.length; i++) {
      const { face, key: k } = this.resolveEntry(faces[i]!);
      if (!this.loaded.has(k) && !this.failures.has(k) && !out.has(k)) out.set(k, face);
    }
    return [...out.values()];
  }

  /**
   * Loads the faces that `faces` need. One that fails doesn't fail the rest: it is drawn in the fallback
   * font, reported by `failure`, and tried again in the background (see `onChange`).
   */
  async ensure(faces: FontFace[]): Promise<void> {
    await Promise.all(
      this.missing([...faces, { family: DEFAULT_FONT, weight: 400, italic: false }]).map(async (f) => {
        try {
          this.add(f, await this.source.load(f));
        } catch (e) {
          this.recordFailure(f, e);
        }
      }),
    );
  }

  /** Why `face` (its nearest style, as it is drawn) couldn't be loaded; undefined unless it failed. */
  failure(face: FontFace): FontFailure | undefined {
    const hit = this.failures.get(this.resolveEntry(face).key);
    return hit && { face: hit.face, error: hit.error, attempts: hit.attempts };
  }

  /** Every face that couldn't be loaded and is drawn in the fallback font for now. */
  failedFaces(): FontFailure[] {
    return [...this.failures.values()].map((f) => ({ face: f.face, error: f.error, attempts: f.attempts }));
  }

  /** Calls `fn` when a face that had failed loads after all (`generation` has gone up); returns a stop function. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Records that `face` failed to load, and tries it again later. */
  private recordFailure(face: FontFace, error: unknown): void {
    const k = key(face);
    const was = this.failures.get(k);
    const attempts = (was?.attempts ?? 0) + 1;
    const message = error instanceof Error ? error.message : String(error);
    if (!was) console.warn(`Couldn't load the font ${faceName(face)} (${message}); drawing it in ${DEFAULT_FONT} and trying again.`);
    const timer = setTimeout(() => this.retry(face), FONT_RETRY_MS[Math.min(attempts, FONT_RETRY_MS.length) - 1]);
    // A process that is otherwise done (the CLI, a test) doesn't stay up to try again.
    (timer as { unref?: () => void }).unref?.();
    this.failures.set(k, { face, error: message, attempts, timer });
  }

  private retry(face: FontFace): void {
    const k = key(face);
    if (!this.failures.has(k)) return;
    this.source.load(face).then(
      (bytes) => this.add(face, bytes),
      (e) => {
        if (this.failures.has(k)) this.recordFailure(face, e);
      },
    );
  }

  /** Registers font bytes directly (used by windows that receive fonts from the host). */
  add(face: FontFace, bytes: ArrayBuffer): void {
    const k = key(face);
    if (this.loaded.has(k)) return;
    this.provider.registerFont(bytes, face.family);
    this.loaded.add(k);
    const was = this.failures.get(k);
    if (!was) return;
    // It was drawn in the fallback font until now. The collection remembers looking for it and finding
    // only the fallback (and keeps paragraphs shaped with that), so a new one finds it.
    clearTimeout(was.timer);
    this.failures.delete(k);
    this.coll.delete();
    this.coll = this.makeCollection();
    this.gen++;
    for (const fn of this.listeners) fn();
  }

  loadedFaces(): FontFace[] {
    return [...this.loaded].map((k) => {
      const [family, w, i] = k.split("|");
      return { family: family!, weight: Number(w), italic: i === "i" };
    });
  }
}
