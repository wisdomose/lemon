const comp = byName("Graphite · Components");
const sum = (n, d = 0) => { const { children, geometry, effect, ...r } = n; return "  ".repeat(d) + [r.id, r.type, r.name, r.fill ?? "", r.content ?? r.icon ?? ""].join(" ") + "\n" + (Array.isArray(children) ? children : []).map((c) => sum(c, d + 1)).join(""); };
Print(sum(Get(byName("G/Modes", comp), { depth: 3 })));
Print(sum(Get(byName("G/Tool rail", comp), { depth: 2 })));
const ins = Get(byName("G/Inspector", comp), { depth: 1 });
Print(ins.children.map((c) => c.id + " " + c.name).join(", "));
const lay = Get(byName("G/Layers", comp), { depth: 1 });
Print(lay.children.map((c) => c.id + " " + c.name).join(", "));
