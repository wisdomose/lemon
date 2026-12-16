const kids = Get(document, { depth: 1 }).children || [];
Print(kids.map((c) => [c.id, c.type, JSON.stringify(c.name || c.content).slice(0, 44), c.x, c.y, c.width, c.height, c.theme ? c.theme.mode : ""].join(" | ")).join("\n"));
