const t = Get(document, { depth: 1 }); const kids = Array.isArray(t) ? t : t.children;
const byN = {}, mode = {}, nm = {}; for (const c of kids) { byN[c.name] = c.id; mode[c.id] = c.theme ? c.theme.mode : ""; nm[c.id] = c.name; }
const LN = (n) => (n === "Editor — dark" ? "Editor — light" : n === "Home — dark" ? "Home — light" : n.endsWith(" — dark") ? n.replace(/ — dark$/, " — light") : n + " · light");
let fixed = 0, miss = [], seen = 0;
for (const c of kids) {
  if (c.type !== "frame" || !c.theme || c.theme.mode !== "light") continue;
  const hits = Get(c.id, (n) => ((n.interactions ?? []).some((i) => i.destination && mode[i.destination] === "dark") ? { id: n.id, ints: n.interactions } : undefined), { depth: 99 });
  for (const h of hits) {
    const ints = h.ints.map((i) => { if (!i.destination || mode[i.destination] !== "dark") return i; const l = byN[LN(nm[i.destination])]; if (!l) { miss.push(nm[i.destination]); return i; } return { ...i, destination: l }; });
    Update(h.id, { interactions: ints }); fixed++;
  }
  seen++;
}
// Check, counting instance overrides too.
const bad = [];
for (const c of kids) {
  if (c.type !== "frame" || !c.theme) continue;
  Get(c.id, (n) => { for (const i of n.interactions ?? []) if (i.destination && mode[i.destination] && mode[i.destination] !== c.theme.mode) bad.push(c.name + ":" + n.id); }, { depth: 99 });
}
const ov = Get("Editor — app menu open · light" in byN ? byN["Editor — app menu open · light"] : "x", (n, ctx) => (ctx.depth === 1 && n.name === "Modes" ? n.id : undefined), { depth: 1 })[0];
Print("fixed " + fixed + " in " + seen + " light boards; miss " + [...new Set(miss)].join(",") + "; bad " + bad.length + "; override " + JSON.stringify(Get(ov + "/lCkms", { depth: 0 }).interactions));
