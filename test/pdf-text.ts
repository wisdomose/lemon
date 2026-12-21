// Reads back the text a picture PDF (render/pdf.ts) lays unseen over its pages: each page's lines, in
// the order they were written, each character told by its font's ToUnicode CMap. A small reader for
// what pdfOf writes, not for PDFs in general.
export function pdfText(pdf: Uint8Array | Buffer): string[][] {
  const s = Buffer.from(pdf).toString("latin1");
  const objects = new Map<number, string>();
  for (const m of s.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) objects.set(Number(m[1]), m[2]!);
  const stream = (body: string) => /stream\n([\s\S]*?)\nendstream/.exec(body)?.[1] ?? "";
  // Each hidden font's codes: what characters they are.
  const fonts = new Map<number, Map<number, string>>();
  const fontOf = (n: number) => {
    let map = fonts.get(n);
    if (map) return map;
    map = new Map();
    const unicode = /\/ToUnicode (\d+) 0 R/.exec(objects.get(n) ?? "")?.[1];
    const cmap = Buffer.from(stream(objects.get(Number(unicode)) ?? ""), "latin1").toString("utf8");
    for (const m of cmap.matchAll(/<([0-9A-F]{2})> <([0-9A-F]{4,})>/g)) {
      const units = m[2]!.match(/.{4}/g)!.map((h) => parseInt(h, 16));
      map.set(parseInt(m[1]!, 16), String.fromCharCode(...units));
    }
    fonts.set(n, map);
    return map;
  };
  const pages = /\/Kids \[([^\]]*)\]/.exec(objects.get(2)!)![1]!.match(/\d+(?= 0 R)/g)!.map(Number);
  return pages.map((n) => {
    const page = objects.get(n)!;
    const names = new Map([...(/\/Font << ([^>]*) >>/.exec(page)?.[1] ?? "").matchAll(/\/(T\d+) (\d+) 0 R/g)].map((m) => [m[1]!, Number(m[2])]));
    const drawing = stream(objects.get(Number(/\/Contents (\d+) 0 R/.exec(page)![1]))!);
    const lines: string[] = [];
    let font = new Map<number, string>();
    for (const op of drawing.matchAll(/ Tm|\/(T\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g)) {
      if (op[0] === " Tm") lines.push("");
      else if (op[1]) font = fontOf(names.get(op[1])!);
      else for (const code of op[2]!.matchAll(/<([0-9a-f]{2})>/g)) lines[lines.length - 1] += font.get(parseInt(code[1]!, 16)) ?? "?";
    }
    return lines;
  });
}
