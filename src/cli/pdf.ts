// PDFs: SVG pages printed by headless Chromium (vectors and real text), each page its own size; and,
// where no Chromium can start, pictures of the pages in a PDF written here.
import { deflateSync } from "node:zlib";
import { chromium } from "./pages.js";
import { pdfPagesHtml } from "../render/vector.js";

/** Printed by Chromium: one page an SVG, `w` × `h` page units (CSS pixels). */
export async function printPdf(pages: { svg: string; w: number; h: number }[]): Promise<Uint8Array> {
  const browser = await chromium();
  const page = await browser.newPage();
  try {
    await page.setContent(pdfPagesHtml(pages), { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return await page.pdf({ preferCSSPageSize: true, printBackground: true });
  } finally {
    await page.close().catch(() => {});
  }
}

/** A PDF of pictures: one page each, `w` × `h` page units, from its RGBA pixels (`pw` × `ph`). */
export function picturePdf(pages: { w: number; h: number; pw: number; ph: number; rgba: Uint8Array }[]): Uint8Array {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const put = (b: Buffer | string) => {
    const buf = typeof b === "string" ? Buffer.from(b, "latin1") : b;
    chunks.push(buf);
    length += buf.length;
  };
  const object = (n: number, dict: string, stream?: Buffer) => {
    offsets[n] = length;
    put(`${n} 0 obj\n${dict}`);
    if (stream) {
      put("\nstream\n");
      put(stream);
      put("\nendstream");
    }
    put("\nendobj\n");
  };
  put("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  // 1: catalog, 2: pages, then four objects a page: page, contents, picture, its alpha.
  const kids = pages.map((_, i) => `${3 + i * 4} 0 R`).join(" ");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((p, i) => {
    const n = 3 + i * 4;
    // CSS pixels to points.
    const [w, h] = [p.w * 0.75, p.h * 0.75];
    const rgb = Buffer.alloc(p.pw * p.ph * 3);
    const alpha = Buffer.alloc(p.pw * p.ph);
    for (let k = 0; k < p.pw * p.ph; k++) {
      rgb[k * 3] = p.rgba[k * 4]!;
      rgb[k * 3 + 1] = p.rgba[k * 4 + 1]!;
      rgb[k * 3 + 2] = p.rgba[k * 4 + 2]!;
      alpha[k] = p.rgba[k * 4 + 3]!;
    }
    const draw = Buffer.from(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 0 cm /Im0 Do Q`, "latin1");
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    object(n + 1, `<< /Length ${draw.length} >>`, draw);
    const pic = deflateSync(rgb);
    object(n + 2, `<< /Type /XObject /Subtype /Image /Width ${p.pw} /Height ${p.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask ${n + 3} 0 R /Length ${pic.length} >>`, pic);
    const a = deflateSync(alpha);
    object(n + 3, `<< /Type /XObject /Subtype /Image /Width ${p.pw} /Height ${p.ph} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${a.length} >>`, a);
  });
  const xref = length;
  const count = 3 + pages.length * 4;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) put(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(chunks));
}
