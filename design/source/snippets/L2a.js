const sum = (n, d = 0) => { const { children, geometry, effect, ...r } = n; return "  ".repeat(d) + [r.id, r.type, r.name, r.layout ?? "", r.width ?? "", r.height ?? ""].join(" ") + "\n" + (Array.isArray(children) && d < 2 ? children : []).map((c) => sum(c, d + 1)).join(""); };
Print(sum(Get(byName("Files", byName("Home — dark")), { depth: 3 })));
