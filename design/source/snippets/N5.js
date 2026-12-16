const kids = (id) => { const n = Get(id, { depth: 1 }); return Array.isArray(n.children) ? n.children : []; };
const out = [];
for (const [t, on] of [["Dark", false], ["Light", true]]) {
  const card = byName("Theme " + t, "EEIro");
  const [pv, lab] = kids(card);
  Update(pv.id, { stroke: on ? "$select" : "$line", strokeWidth: on ? 2 : 1 });
  const [ic, tx] = kids(lab.id);
  Update(ic.id, { icon: on ? "circle-check" : "circle", fill: on ? "$ink" : "$ink3" });
  Update(tx.id, { fontWeight: on ? "600" : "400" });
  out.push(t + " ok");
}
const sec = byName("Section THEME", "ormVy");
const seg = byName("Seg", sec);
out.push("seg " + JSON.stringify(kids(seg).map((c) => [c.id, c.name, c.fill, kids(c.id).map((x) => [x.id, x.content, x.fill, x.fontWeight])])));
Print(out.join("\n"));
