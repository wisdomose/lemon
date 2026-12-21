const out = [];
for (const m of ["P3R0L", "kDaWb"]) {
  const nf = byName("Item New file", m);
  const k = Get(nf, (n) => (n.type === "text" && n.content === "⌘N" ? n.id : undefined), { depth: 2 })[0];
  if (k) Update(k, { content: "⇧⌘N" });
  const h = byName("Item Home", m);
  const has = Get(h, (n) => (n.type === "text" && n.content === "⌘N" ? n.id : undefined), { depth: 2 })[0];
  if (!has) N(h, M("⌘N", { fontSize: 10.5, fill: "$ink3" }));
  out.push(m + " " + !!k);
}
Print(out.join(" "));
