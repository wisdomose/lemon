// A PDF of pictures, one page each: what Export PDF writes. Each page is a JPEG (kept as it is, the
// format PDF reads directly) drawn over the whole page, sized in points as the frame is in pixels.

export interface PdfPage {
  /** The page's size in points (a frame's size in pixels: 1px is 1pt, as other design tools export). */
  width: number;
  height: number;
  /** A baseline RGB JPEG, and its size in pixels (it can be sharper than the page). */
  jpeg: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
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
  // Objects: 1 catalog, 2 page tree, 3 info, then per page: the page, its drawing, its picture.
  const first = 4;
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
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(w)} ${num(h)}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    const draw = `q ${num(w)} 0 0 ${num(h)} 0 0 cm /Im0 Do Q`;
    object(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    offsets[n + 2] = length;
    put(
      `${n + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
    );
    put(p.jpeg);
    put("\nendstream\nendobj\n");
  });

  const count = first + pages.length * 3;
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
