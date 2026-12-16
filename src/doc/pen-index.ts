// An index of a .pen file too big to read whole: where each page is in the file, and where each of
// its top-level nodes is (byte range) and lies on the canvas (x, y, width, height, as the file gives
// them). Made by scanning the file's bytes once (PenScanner), a piece at a time: it holds none of the
// file, only a few numbers for each top-level node. Opening such a file reads only the nodes in view
// from their byte ranges (main/huge-file.ts); saving copies the bytes of the ones left as they were.
//
// The scanner doesn't parse JSON values: it follows strings and brackets, and reads only the few
// properties it needs (top-level ones of the file, of its pages and of their nodes). It assumes the
// file is valid JSON (a node that isn't is found when it is read).

/** A top-level node's flags. */
export const HAS_COMPONENT = 1; // it is, or holds, a component (`reusable: true`): always read
export const SIZED = 2; // its x, y, width and height are numbers in the file

/** A growable list of a page's top-level nodes, in file order, in typed arrays (a few bytes each). */
export class Entries {
  length = 0;
  start = new Float64Array(64);
  end = new Float64Array(64);
  /** x, y, width, height, four for each. */
  box = new Float32Array(256);
  flags = new Uint8Array(64);
  /**
   * Each node's order key (doc/on-demand.ts): keyAt(rank), or, for a rank of -1, the one in `keys`.
   * Without ranks, a node's rank is its place in the list (as in a file read whole).
   */
  ranks: Float64Array | undefined;
  keys: Map<number, string> | undefined;

  add(
    start: number,
    end: number,
    x: number,
    y: number,
    w: number,
    h: number,
    flags: number,
    key?: number | string,
  ): void {
    if (this.length === this.start.length) this.grow(this.length * 2);
    const i = this.length++;
    if (key !== undefined) {
      if (!this.ranks) {
        this.ranks = new Float64Array(this.start.length);
        for (let k = 0; k < i; k++) this.ranks[k] = k;
      }
      if (typeof key === "number") this.ranks[i] = key;
      else {
        this.ranks[i] = -1;
        (this.keys ??= new Map()).set(i, key);
      }
    } else if (this.ranks) this.ranks[i] = i;
    this.start[i] = start;
    this.end[i] = end;
    this.box[i * 4] = x;
    this.box[i * 4 + 1] = y;
    this.box[i * 4 + 2] = w;
    this.box[i * 4 + 3] = h;
    this.flags[i] = flags;
  }

  /** Drops the spare room at the end. */
  trim(): this {
    this.grow(this.length);
    return this;
  }

  private grow(n: number): void {
    const s = new Float64Array(n);
    s.set(this.start.subarray(0, Math.min(n, this.length)));
    const e = new Float64Array(n);
    e.set(this.end.subarray(0, Math.min(n, this.length)));
    const b = new Float32Array(n * 4);
    b.set(this.box.subarray(0, Math.min(n, this.length) * 4));
    const f = new Uint8Array(n);
    f.set(this.flags.subarray(0, Math.min(n, this.length)));
    if (this.ranks) {
      const r = new Float64Array(n);
      r.set(this.ranks.subarray(0, Math.min(n, this.length)));
      this.ranks = r;
    }
    this.start = s;
    this.end = e;
    this.box = b;
    this.flags = f;
  }

  /** Bytes the lists take. */
  get bytes(): number {
    return (
      this.start.byteLength +
      this.end.byteLength +
      this.box.byteLength +
      this.flags.byteLength +
      (this.ranks?.byteLength ?? 0)
    );
  }
}

export interface IndexedPage {
  /** Where the page is in the file: its whole object, and its `children` list's brackets. For the
   * nodes outside any page (a file before 2.28), all -1: they go on a page of their own. */
  start: number;
  end: number;
  open: number;
  close: number;
  nodes: Entries;
}

export interface PenIndex {
  /** The file's size in bytes. */
  size: number;
  /** Where the file's top-level `children` list's brackets are. */
  open: number;
  close: number;
  /** The pages in file order; nodes outside any page are on one of their own, first (start -1). */
  pages: IndexedPage[];
  /** The pages' ids, when known (an index made by saving: doc/on-demand.ts). */
  pageIds?: string[];
}

// Keys the scanner tells apart (a key's code); anything else is OTHER.
const OTHER = 0;
const CHILDREN = 1;
const TYPE = 2;
const X = 3;
const Y = 4;
const WIDTH = 5;
const HEIGHT = 6;
const REUSABLE = 7;
/** A key's first eight bytes, packed as the scanner packs them (lo: bytes 0-3, hi: 4-7). */
function pack(key: string): [number, number] {
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < key.length; i++) {
    if (i < 4) lo |= key.charCodeAt(i) << (i * 8);
    else hi |= key.charCodeAt(i) << ((i - 4) * 8);
  }
  return [lo, hi];
}
const KEYS = (
  [
    ["children", CHILDREN],
    ["type", TYPE],
    ["x", X],
    ["y", Y],
    ["width", WIDTH],
    ["height", HEIGHT],
    ["reusable", REUSABLE],
  ] as const
).map(([k, code]) => [...pack(k), k.length, code] as const);

function keyCode(lo: number, hi: number, len: number): number {
  for (const [l, h, n, code] of KEYS)
    if (l === lo && h === hi && n === len) return code;
  return OTHER;
}

// What a container is.
const OBJ = 1;
const ARR = 2;

const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/**
 * Scans a .pen file's bytes, fed in order a piece at a time (feed), into a PenIndex (done). Depths:
 * the file's object is 1, its `children` list 2, a page (or a node outside pages) 3, a page's list 4,
 * a page's node 5.
 */
export class PenScanner {
  private kind = new Uint8Array(1024);
  private key = new Uint8Array(1024); // the key being read at each depth (its value is next)
  private depth = 0;
  private inString = false;
  private escaped = false;
  private expectKey = false;
  private stringIsKey = false;
  private keyLo = 0;
  private keyHi = 0;
  private keyLen = 0; // -1: longer than eight bytes, or escaped
  // A value being read (an id or a number at a depth that matters).
  private valueFor = 0; // the key it is for, or 0
  private valueDepth = 0;
  private value = "";
  private readingScalar = false;
  private pos = 0;

  private rootOpen = -1;
  private rootClose = -1;
  private inRoot = false; // in the file's `children`
  private pages: IndexedPage[] = [];
  private loose = new Entries();
  // The top-level item (depth 3) being read.
  private topStart = 0;
  private topIsPage = false;
  private topOpen = -1;
  private topClose = -1;
  private topKids = new Entries();
  private topBox = [NaN, NaN, NaN, NaN];
  private topFlags = 0;
  // A page's node (depth 5) being read.
  private nodeStart = 0;
  private nodeBox = [NaN, NaN, NaN, NaN];
  private nodeFlags = 0;

  /** Reads the next piece of the file. */
  feed(buf: Uint8Array): void {
    const n = buf.length;
    const kind = this.kind;
    let i = 0;
    // The string being read, kept in locals (written back at the end).
    let inString = this.inString;
    let escaped = this.escaped;
    let isKey = this.stringIsKey;
    let keyLo = this.keyLo;
    let keyHi = this.keyHi;
    let keyLen = this.keyLen;
    while (i < n) {
      if (inString) {
        if (escaped) {
          escaped = false;
          keyLen = -1;
          i++;
          continue;
        }
        let j = i;
        if (isKey) {
          // A key: its first eight bytes, packed, tell the ones that matter apart.
          while (j < n) {
            const c = buf[j]!;
            if (c === QUOTE || c === BACKSLASH) break;
            if (keyLen >= 0) {
              if (keyLen < 4) keyLo |= c << (keyLen * 8);
              else if (keyLen < 8) keyHi |= c << ((keyLen - 4) * 8);
              keyLen = keyLen < 8 ? keyLen + 1 : -1;
            }
            j++;
          }
        } else {
          while (j < n) {
            const c = buf[j]!;
            if (c === QUOTE || c === BACKSLASH) break;
            j++;
          }
          if (this.valueFor) this.take(buf, i, j);
        }
        if (j === n) {
          i = n;
          break;
        }
        i = j + 1;
        if (buf[j] === BACKSLASH) {
          escaped = true;
          continue;
        }
        inString = false;
        if (isKey) {
          this.key[this.depth] =
            keyLen < 0 ? OTHER : keyCode(keyLo, keyHi, keyLen);
          isKey = false;
        } else if (this.valueFor) this.endValue(true);
        continue;
      }
      const b = buf[i]!;
      if (this.readingScalar) {
        if (
          b === 0x2c ||
          b === 0x7d ||
          b === 0x5d ||
          b === 0x20 ||
          b === 0x0a ||
          b === 0x0d ||
          b === 0x09
        )
          this.endScalar();
        else {
          this.value += String.fromCharCode(b);
          i++;
          continue;
        }
      }
      switch (b) {
        case QUOTE:
          inString = true;
          isKey = this.expectKey;
          if (isKey) {
            keyLo = keyHi = keyLen = 0;
          } else this.startValue();
          break;
        case 0x7b: // {
          this.valueFor = 0;
          this.open(OBJ, this.pos + i);
          break;
        case 0x5b: // [
          this.valueFor = 0;
          this.open(ARR, this.pos + i);
          break;
        case 0x7d: // }
        case 0x5d: // ]
          this.close(this.pos + i);
          break;
        case 0x2c: // ,
          if (kind[this.depth] === OBJ) this.expectKey = true;
          break;
        case 0x3a: // :
          this.expectKey = false;
          break;
        case 0x20:
        case 0x0a:
        case 0x0d:
        case 0x09:
          break;
        default: {
          // A number, true, false or null.
          this.startValue();
          if (this.valueFor) {
            this.readingScalar = true;
            this.value = String.fromCharCode(b);
          } else {
            // Not one to read: skip to its end.
            let j = i + 1;
            while (j < n) {
              const c = buf[j]!;
              if (
                c === 0x2c ||
                c === 0x7d ||
                c === 0x5d ||
                c === 0x20 ||
                c === 0x0a ||
                c === 0x0d ||
                c === 0x09
              )
                break;
              j++;
            }
            i = j;
            continue;
          }
        }
      }
      i++;
    }
    this.inString = inString;
    this.escaped = escaped;
    this.stringIsKey = isKey;
    this.keyLo = keyLo;
    this.keyHi = keyHi;
    this.keyLen = keyLen;
    this.pos += n;
  }

  /** The index, once the whole file was fed. */
  done(): PenIndex {
    if (this.depth !== 0 || this.rootOpen < 0 || this.rootClose < 0)
      throw new Error(
        "This isn't a .pen file (its JSON ends early, or has no `children`).",
      );
    const pages = this.pages;
    if (this.loose.length)
      pages.unshift({
        start: -1,
        end: -1,
        open: -1,
        close: -1,
        nodes: this.loose.trim(),
      });
    return {
      size: this.pos,
      open: this.rootOpen,
      close: this.rootClose,
      pages,
    };
  }

  private take(buf: Uint8Array, from: number, to: number): void {
    for (let k = from; k < to && this.value.length < 64; k++)
      this.value += String.fromCharCode(buf[k]!);
  }

  /** A value starts (in an object, after its key): note it if it is one to read. */
  private startValue(): void {
    this.valueFor = 0;
    if (!this.inRoot || this.kind[this.depth] !== OBJ) return;
    const k = this.key[this.depth]!;
    if (k === OTHER || k === CHILDREN) return;
    const d = this.depth;
    if (d === 3 || d === 5 || k === REUSABLE) {
      this.valueFor = k;
      this.valueDepth = d;
      this.value = "";
    }
  }

  private endScalar(): void {
    this.readingScalar = false;
    this.endValue(false);
  }

  private endValue(string: boolean): void {
    const k = this.valueFor;
    this.valueFor = 0;
    const d = this.valueDepth;
    const v = this.value;
    if (k === REUSABLE) {
      if (!string && v === "true") {
        if (this.depth >= 5) this.nodeFlags |= HAS_COMPONENT;
        if (this.depth >= 3) this.topFlags |= HAS_COMPONENT;
      }
      return;
    }
    if (k === TYPE) {
      if (d === 3) this.topIsPage = string && v === "page";
      return;
    }
    const box = d === 3 ? this.topBox : d === 5 ? this.nodeBox : undefined;
    if (!box || string) return;
    box[k - X] = Number(v);
  }

  private open(kind: number, at: number): void {
    const d = ++this.depth;
    if (d >= this.kind.length) {
      const k = new Uint8Array(this.kind.length * 2);
      k.set(this.kind);
      this.kind = k;
      const y = new Uint8Array(this.key.length * 2);
      y.set(this.key);
      this.key = y;
    }
    this.kind[d] = kind;
    this.key[d] = OTHER;
    this.expectKey = kind === OBJ;
    const under = this.key[d - 1];
    if (d === 2 && kind === ARR && under === CHILDREN) {
      this.rootOpen = at;
      this.inRoot = true;
    } else if (!this.inRoot) return;
    else if (d === 3 && kind === OBJ) {
      this.topStart = at;
      this.topIsPage = false;
      this.topOpen = this.topClose = -1;
      this.topKids = new Entries();
      this.topBox = [NaN, NaN, NaN, NaN];
      this.topFlags = 0;
    } else if (d === 4 && kind === ARR && under === CHILDREN) this.topOpen = at;
    else if (
      d === 5 &&
      kind === OBJ &&
      this.topOpen >= 0 &&
      this.topClose < 0
    ) {
      this.nodeStart = at;
      this.nodeBox = [NaN, NaN, NaN, NaN];
      this.nodeFlags = 0;
    }
  }

  private close(at: number): void {
    const d = this.depth--;
    if (d < 1)
      throw new Error("This isn't a .pen file (its brackets don't match).");
    // The container that closes is now inside depth d - 1; its key there is done with.
    this.expectKey = false;
    const kind = this.kind[d];
    if (d === 2 && kind === ARR && this.key[1] === CHILDREN) {
      this.rootClose = at;
      this.inRoot = false;
    } else if (!this.inRoot) return;
    else if (
      d === 4 &&
      kind === ARR &&
      this.key[3] === CHILDREN &&
      this.topClose < 0
    )
      this.topClose = at;
    else if (
      d === 5 &&
      kind === OBJ &&
      this.topOpen >= 0 &&
      this.topClose < 0
    ) {
      this.topKids.add(
        this.nodeStart,
        at + 1,
        ...(this.nodeBox as [number, number, number, number]),
        this.nodeFlags | (sized(this.nodeBox) ? SIZED : 0),
      );
    } else if (d === 3 && kind === OBJ) {
      if (this.topIsPage)
        this.pages.push({
          start: this.topStart,
          end: at + 1,
          open: this.topOpen,
          close: this.topClose,
          nodes: this.topKids.trim(),
        });
      else
        this.loose.add(
          this.topStart,
          at + 1,
          ...(this.topBox as [number, number, number, number]),
          this.topFlags | (sized(this.topBox) ? SIZED : 0),
        );
      this.topKids = new Entries();
    }
  }
}

const sized = (b: number[]) => b.every((v) => Number.isFinite(v));

/** Scans a whole file's bytes at once (for tests and small files). */
export function indexPen(bytes: Uint8Array, piece = 1 << 20): PenIndex {
  const s = new PenScanner();
  for (let at = 0; at < bytes.length; at += piece)
    s.feed(bytes.subarray(at, at + piece));
  return s.done();
}

/** An index as plain data and its lists' buffers: to pass to another thread, or keep in a file. */
export interface PackedIndex {
  meta: {
    size: number;
    open: number;
    close: number;
    pageIds?: string[];
    pages: {
      start: number;
      end: number;
      open: number;
      close: number;
      length: number;
      ranks: boolean;
      keys?: [number, string][];
    }[];
  };
  /** Buffers, or views of them (read in place: indexFromBytes). */
  buffers: (ArrayBuffer | Uint8Array)[];
}

export function packIndex(
  idx: PenIndex,
): PackedIndex & { buffers: ArrayBuffer[] } {
  const buffers: ArrayBuffer[] = [];
  const own = (a: ArrayBufferView) => {
    const b =
      a.buffer.byteLength === a.byteLength
        ? a.buffer
        : a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength);
    buffers.push(b as ArrayBuffer);
  };
  const pages = idx.pages.map((p) => {
    const e = p.nodes.trim();
    own(e.start);
    own(e.end);
    own(e.box);
    // Padded to eight bytes, so the buffers after it stay aligned.
    const flags = new Uint8Array(Math.ceil(e.length / 8) * 8);
    flags.set(e.flags.subarray(0, e.length));
    buffers.push(flags.buffer);
    if (e.ranks) own(e.ranks);
    return {
      start: p.start,
      end: p.end,
      open: p.open,
      close: p.close,
      length: e.length,
      ranks: !!e.ranks,
      ...(e.keys ? { keys: [...e.keys] } : {}),
    };
  });
  return {
    meta: {
      size: idx.size,
      open: idx.open,
      close: idx.close,
      ...(idx.pageIds ? { pageIds: idx.pageIds } : {}),
      pages,
    },
    buffers,
  };
}

export function unpackIndex({ meta, buffers }: PackedIndex): PenIndex {
  let b = 0;
  const view = <T>(
    of: new (buffer: ArrayBufferLike, offset: number, length: number) => T,
    size: number,
    count?: number,
  ): T => {
    const x = buffers[b++]!;
    return x instanceof Uint8Array
      ? new of(x.buffer, x.byteOffset, count ?? x.byteLength / size)
      : new of(x, 0, count ?? x.byteLength / size);
  };
  const pages = meta.pages.map((p) => {
    const e = new Entries();
    e.start = view(Float64Array, 8);
    e.end = view(Float64Array, 8);
    e.box = view(Float32Array, 4);
    e.flags = view(Uint8Array, 1, p.length);
    if (p.ranks) e.ranks = view(Float64Array, 8);
    if (p.keys) e.keys = new Map(p.keys);
    e.length = p.length;
    return {
      start: p.start,
      end: p.end,
      open: p.open,
      close: p.close,
      nodes: e,
    };
  });
  return {
    size: meta.size,
    open: meta.open,
    close: meta.close,
    pages,
    ...(meta.pageIds ? { pageIds: meta.pageIds } : {}),
  };
}

/** A packed index as one file's bytes: its meta's length, the meta (JSON), then each buffer's length and bytes. */
export function indexBytes(p: PackedIndex): Uint8Array[] {
  // The meta padded to eight bytes: the buffers after it can be read in place (indexFromBytes).
  let json = JSON.stringify(p.meta);
  json += " ".repeat((8 - (new TextEncoder().encode(json).length % 8)) % 8);
  const meta = new TextEncoder().encode(json);
  const out: Uint8Array[] = [];
  const head = new Float64Array([
    meta.length,
    p.buffers.length,
    ...p.buffers.map((x) => x.byteLength),
  ]);
  out.push(new Uint8Array(head.buffer), meta);
  for (const x of p.buffers)
    out.push(x instanceof Uint8Array ? x : new Uint8Array(x));
  return out;
}

export function indexFromBytes(bytes: Uint8Array): PackedIndex {
  const f = (at: number) =>
    new DataView(bytes.buffer, bytes.byteOffset + at, 8).getFloat64(0, true);
  const metaLen = f(0);
  const n = f(8);
  const lens = Array.from({ length: n }, (_, i) => f(16 + i * 8));
  let at = 16 + n * 8;
  const meta = JSON.parse(
    new TextDecoder().decode(bytes.subarray(at, at + metaLen)),
  ) as PackedIndex["meta"];
  at += metaLen;
  // Read in place where they are aligned (no second copy of a big index), else copied.
  const buffers = lens.map((len) => {
    const b =
      (bytes.byteOffset + at) % 8 === 0
        ? bytes.subarray(at, at + len)
        : bytes.slice(at, at + len);
    at += len;
    return b;
  });
  return { meta, buffers };
}
