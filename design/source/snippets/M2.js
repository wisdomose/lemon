const t = Get(document, { depth: 1 }), kids = Array.isArray(t) ? t : t.children;
Print(JSON.stringify(Object.fromEntries(kids.filter((c) => c.type === "frame" && c.y >= 5500 && c.y < 15000 + 2000).map((c) => [c.name, c.id]))));
