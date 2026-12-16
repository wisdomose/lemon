const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const df = TOP["Dialogs & feedback — dark"];
for (const id of Get(df, (n) => (n.type === "frame" && n.width === 24 && n.height === 24 && n.fill === "$ink" && !(n.children ?? []).length ? n.id : undefined), { depth: 99 })) Update(id, { layout: "horizontal", justifyContent: "center", alignItems: "center", cornerRadius: 6 }), N(id, Ic("citrus", { width: 14, height: 14, fill: "$island" }));
const ta = byName("Toast agent", df); const av = Get(ta, { depth: 1 }).children[0].id;
N(av, { type: "path", name: "Logo claude", geometry: LOGOS.claude[0].d, viewBox: [0, 0, 24, 24], width: 13, height: 13, fill: "#D97757" }); Update(av, { layout: "horizontal", justifyContent: "center", alignItems: "center" });
