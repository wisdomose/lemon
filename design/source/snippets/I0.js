const top = Get(document, { depth: 1 });
const kids = Array.isArray(top) ? top : top.children;
Print(kids.filter((c) => c.type === "text").map((c) => JSON.stringify({ id: c.id, content: c.content, x: c.x, y: c.y, fontSize: c.fontSize, fill: c.fill, fontFamily: c.fontFamily, fontWeight: c.fontWeight, letterSpacing: c.letterSpacing, theme: c.theme })).join("\n"));
Print(kids.filter((c) => c.type !== "text").map((c) => c.name + " " + c.x + "," + c.y + " " + c.width + "x" + c.height).join("\n"));
