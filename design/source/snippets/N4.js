const th = byName("Section THEME", "EEIro") || byName("Theme", "EEIro");
Print("sec " + th);
const dump = (id, d = 0) => { const n = Get(id, { depth: 1 }); const pr = (x, ind) => Print(ind + [x.id, x.type, x.name, x.content ?? "", x.fill ?? "", x.stroke ?? "", x.strokeWidth ?? "", x.icon ?? ""].join(" | ")); pr(n, ""); for (const c of (Array.isArray(n.children) ? n.children : [])) { pr(c, "  "); const g = Get(c.id, { depth: 1 }); for (const cc of (Array.isArray(g.children) ? g.children : [])) { pr(cc, "    "); const g2 = Get(cc.id, { depth: 1 }); for (const c3 of (Array.isArray(g2.children) ? g2.children : [])) pr(c3, "      "); } } };
const dark = Get("EEIro", (n) => (n.type === "text" && n.content === "Match system" ? n.id : undefined), { depth: 99 })[0];
Print("ms " + dark);
