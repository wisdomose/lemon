const t = Get(document, { depth: 1 }), kids = Array.isArray(t) ? t : t.children;
const ex = new Set(["Parts — shared", "A · Citrus warm", "B · Graphite pro", "C · Soft glass", "D · Bold playful"]);
for (const c of kids) if (ex.has(c.name) || (c.type === "text" && String(c.content).startsWith("Explorations"))) Update(c.id, { y: c.y + 2100 });
Print("moved");
