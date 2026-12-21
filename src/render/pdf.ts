// A PDF of pictures, one page each: what Export PDF writes. Each page is a JPEG (kept as it is, the
// format PDF reads directly) drawn over the whole page, sized in points as the frame is in pixels.
// Over it lies the page's text, unseen, each character where it is in the picture: it can be selected,
// copied and searched. Its fonts draw nothing (Type 3 fonts with empty glyphs, as scanners' OCR layers
// do) and say what each character is, so no font has to be embedded and any character can be used.
import type { PlacedText } from "./vector.js";

export interface PdfPage {
  /** The page's size in points (a frame's size in pixels: 1px is 1pt, as other design tools export). */
  width: number;
  height: number;
  /** A baseline RGB JPEG, and its size in pixels (it can be sharper than the page). */
  jpeg: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  /** The page's text, placed in its units (y down from the top-left), to lie unseen over the picture. */
  text?: PlacedText[];
}

/** A character with the advance it has where it is (thousandths of its size): one hidden glyph. */
const glyphKey = (text: string, advance: number) => `${Math.max(0, Math.round(advance))}|${text}`;
const advanceOf = (key: string) => Number(key.slice(0, key.indexOf("|")));
const textOf = (key: string) => key.slice(key.indexOf("|") + 1);
/** A unit's advance in thousandths of the size: to the next one, or its own for the last. */
const advance = (t: PlacedText, i: number) => (t.size > 0 ? (((t.units[i + 1]?.x ?? t.units[i]!.end) - t.units[i]!.x) / t.size) * 1000 : 0);

/** A CMap saying which characters codes 0–255 of one hidden font are. */
function toUnicode(chars: string[]): string {
  const hex = (s: string) => {
    let out = "";
    for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
    return out;
  };
  const lines: string[] = [];
  for (let i = 0; i < chars.length; i += 100) {
    const part = chars.slice(i, i + 100);
    lines.push(`${part.length} beginbfchar`, ...part.map((c, j) => `<${(i + j).toString(16).padStart(2, "0").toUpperCase()}> <${hex(c)}>`), "endbfchar");
  }
  return [
    "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def", "/CMapName /Lemon-UCS def", "/CMapType 2 def",
    "1 begincodespacerange", "<00> <FF>", "endcodespacerange", ...lines, "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
  ].join("\n");
}

/** The drawing that lays `texts` unseen over a page `h` points high, shrunk by `fit`; `code` names each character. */
function textDrawing(texts: PlacedText[], h: number, fit: number, code: (key: string) => [number, number]): string {
  const out: string[] = [`q ${num(fit)} 0 0 ${num(-fit)} 0 ${num(h)} cm BT 3 Tr`];
  const n4 = (n: number) => String(Math.round(n * 10000) / 10000);
  for (const t of texts) {
    const [a, b, c, d, e, f] = t.m;
    const first = t.units[0]!;
    // The baseline's start, and text space with y up (the page's y is down).
    out.push(`${n4(a)} ${n4(b)} ${n4(-c)} ${n4(-d)} ${num(a * first.x + c * t.y + e)} ${num(b * first.x + d * t.y + f)} Tm`);
    let font = -1;
    let shown: string[] = [];
    const show = () => {
      if (shown.length) out.push(`[${shown.join(" ")}] TJ`);
      shown = [];
    };
    t.units.forEach((u, i) => {
      const key = glyphKey(u.text, advance(t, i));
      const [f0, k] = code(key);
      if (f0 !== font) {
        show();
        out.push(`/T${f0} ${num(t.size)} Tf`);
        font = f0;
      }
      shown.push(`<${k.toString(16).padStart(2, "0")}>`);
      // The glyph's width is its advance, rounded: what is left takes the pen to the next one.
      const left = advanceOf(key) - advance(t, i);
      if (Math.abs(left) >= 0.05 && t.units[i + 1]) shown.push(num(left));
    });
    show();
  }
  out.push("ET Q");
  return out.join("\n");
}

/** The biggest page side PDF readers take, in points. */
const MOST_POINTS = 14400;

/** A text string for the document's info, with what PDF strings need escaped. */
function text(s: string): string {
  // Non-ASCII as UTF-16 hex, which every reader shows; plain text as it is.
  if (/[^\x20-\x7e]/.test(s)) {
    let hex = "FEFF";
    for (const c of s) {
      const code = c.codePointAt(0)!;
      const units = code > 0xffff ? [0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)] : [code];
      for (const u of units) hex += u.toString(16).padStart(4, "0").toUpperCase();
    }
    return `<${hex}>`;
  }
  return `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
}

const num = (n: number) => String(Math.round(n * 100) / 100);

/** The PDF file: one page per picture, in order, titled `title`. */
export function pdfOf(pages: PdfPage[], title = "Slides"): Uint8Array {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const encoder = new TextEncoder();
  const put = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  /** Starts object `n` (1-based), noting where it is for the cross-reference table. */
  const object = (n: number, body: string) => {
    offsets[n] = length;
    put(`${n} 0 obj\n${body}\nendobj\n`);
  };

  // Binary marker after the header, so tools treat the file as binary.
  put("%PDF-1.4\n%");
  put(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  // The characters the pages' text uses, 256 to a hidden font.
  const codes = new Map<string, number>();
  for (const p of pages) {
    for (const t of p.text ?? []) {
      t.units.forEach((u, i) => {
        const key = glyphKey(u.text, advance(t, i));
        if (!codes.has(key)) codes.set(key, codes.size);
      });
    }
  }
  const chars = [...codes.keys()];
  const fonts = Math.ceil(chars.length / 256);
  const code = (key: string): [number, number] => {
    const k = codes.get(key)!;
    return [k >> 8, k & 255];
  };
  // Objects: 1 catalog, 2 page tree, 3 info, then per page: the page, its drawing, its picture; then
  // the empty glyph and, per hidden font, the font and its CMap.
  const first = 4;
  const glyph = first + pages.length * 3;
  const fontAt = (i: number) => glyph + 1 + i * 2;
  const fontRefs = fonts ? ` /Font << ${Array.from({ length: fonts }, (_, i) => `/T${i} ${fontAt(i)} 0 R`).join(" ")} >>` : "";
  const kids = pages.map((_, i) => `${first + i * 3} 0 R`).join(" ");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  object(3, `<< /Title ${text(title)} /Producer (Lemon) >>`);
  pages.forEach((p, i) => {
    const n = first + i * 3;
    // A page past the readers' limit is shrunk to fit it, keeping its shape.
    const fit = Math.min(1, MOST_POINTS / Math.max(p.width, p.height, 1));
    const w = Math.max(1, p.width * fit);
    const h = Math.max(1, p.height * fit);
    const texts = p.text?.filter((t) => t.units.length) ?? [];
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(w)} ${num(h)}] /Resources << /XObject << /Im0 ${n + 2} 0 R >>${texts.length ? fontRefs : ""} >> /Contents ${n + 1} 0 R >>`);
    const draw = `q ${num(w)} 0 0 ${num(h)} 0 0 cm /Im0 Do Q` + (texts.length ? `\n${textDrawing(texts, h, fit, code)}` : "");
    object(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    offsets[n + 2] = length;
    put(
      `${n + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
    );
    put(p.jpeg);
    put("\nendstream\nendobj\n");
  });

  if (fonts) {
    // One empty glyph for all: d0's width is ignored where /Widths gives one.
    const empty = "0 0 d0";
    object(glyph, `<< /Length ${empty.length} >>\nstream\n${empty}\nendstream`);
    for (let i = 0; i < fonts; i++) {
      const own = chars.slice(i * 256, i * 256 + 256);
      const names = own.map((_, k) => `/g${k}`).join(" ");
      const procs = own.map((_, k) => `/g${k} ${glyph} 0 R`).join(" ");
      object(
        fontAt(i),
        `<< /Type /Font /Subtype /Type3 /FontBBox [0 -250 1000 750] /FontDescriptor << /Type /FontDescriptor /FontName /LemonText /Flags 32 /FontBBox [0 -250 1000 750] /ItalicAngle 0 /Ascent 750 /Descent -250 /CapHeight 700 /StemV 80 >> /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << ${procs} >> /Encoding << /Type /Encoding /Differences [0 ${names}] >> /FirstChar 0 /LastChar ${own.length - 1} /Widths [${own.map(advanceOf).join(" ")}] /Resources << >> /ToUnicode ${fontAt(i) + 1} 0 R >>`,
      );
      const cmap = toUnicode(own.map(textOf));
      object(fontAt(i) + 1, `<< /Length ${new TextEncoder().encode(cmap).length} >>\nstream\n${cmap}\nendstream`);
    }
  }
  const count = fonts ? fontAt(fonts) : first + pages.length * 3;
  const xref = length;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  put(`${table}trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
