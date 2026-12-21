const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const log = [];
// Lemon ⌄ on every Home screen.
for (const [name, id] of Object.entries(TOP)) {
  if (!name.startsWith("Home")) continue;
  const tl = Get(id, (n, ctx) => (ctx.depth === 1 && n.name === "Top left" ? n.id : undefined), { depth: 1 })[0];
  if (!tl) continue;
  const gap = Get(tl, (n, ctx) => (ctx.depth === 1 && n.name === "Gap" ? n.id : undefined), { depth: 1 })[0];
  if (gap) { Replace(gap, Ic("chevron-down", { name: "Menu chevron", width: 12, height: 12, fill: "$ink3" })); log.push(name); }
}
// The sheet's Home menu also lists the open file.
const hm = byName("App menu (Home)", TOP["App menu — dark"]);
const tr = N(hm, mi("Torra — coffee app", "", { icon: "file", right: [E({ name: "Edited", width: 6, height: 6, fill: "$ink3" })] }));
Move(tr, hm, 2);
Update(byName("Tooltip", TOP["App menu — dark"]), { y: 224 });
Print("chevrons: " + log.length + " " + log.join(", "));
