const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const boards = ["Agent — idle, composing","Agent — finished","Agent — thread open","Agent — team of 3","Settings — agents","Inspector & panels — dark","Prototype mode","Present — prototype","Present — slides","Comments mode","Browser — pick an element","Code mode","Agent — reviewing changes","Agent flows — dark","Settings — general","Settings — appearance","Settings — images","Settings — MCP","Settings — skills","Settings — shortcuts","Settings — custom provider","Home — list view","Home — rename","Home — design systems empty","Home — first run","Home — drop to open","Dialogs & feedback — dark"];
const lit = (v) => typeof v === "string" && v.startsWith("#");
const out = [];
for (const b of boards) {
  const cnt = {};
  Get(TOP[b], (n) => {
    const cs = [];
    if (lit(n.fill)) cs.push("f" + n.fill);
    if (lit(n.stroke)) cs.push("s" + n.stroke);
    if (n.effect && lit(n.effect.color)) cs.push("e" + n.effect.color);
    for (const c of cs) { const k = c + ":" + n.type; cnt[k] = (cnt[k] || 0) + 1; }
  }, { depth: 99 });
  out.push(b + " => " + Object.entries(cnt).map(([k, v]) => k + "×" + v).join(" "));
}
Print(out.join("\n"));
