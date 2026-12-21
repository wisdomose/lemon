for (const nm of ["Prototype mode", "Comments mode", "Browser — pick an element", "Code mode"]) {
  const w = byName(nm);
  for (const id of Get(w, (n) => (["Selection", "Handle", "Size badge"].includes(n.name) ? n.id : undefined), { depth: 1 })) Delete(id);
  const lab = Get(w, (n) => (n.type === "text" && n.content === "Order" && n.fill === "$select" ? n.id : undefined), { depth: 1 })[0];
  if (lab) Update(lab, { fill: "$frameLabel", fontWeight: "400" });
}
const p = byName("Prototype mode");
Update(byName("Flow chip", p), { x: 384, y: 83 });
// Drop the grey back link (the third link drawn).
const links = Get(p, (n) => (["Link", "Link start", "Arrow head"].includes(n.name) ? n.id : undefined), { depth: 1 });
for (const id of links.slice(6)) Delete(id);
TakeScreenshot([byName("Present — prototype"), byName("Present — slides"), byName("Browser — pick an element"), byName("Code mode")]);
