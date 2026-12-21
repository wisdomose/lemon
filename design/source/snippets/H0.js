const roots = ["Editor — dark", "Editor — light", "Agent — idle, composing", "Agent — finished", "Agent — thread open", "Agent — team of 3", "Home — dark", "Home — light", "Settings — agents", "Popovers & menus — dark", "Popovers & menus — light", "Graphite · Components", "Graphite · Tokens & UI kit"];
const out = [];
const walk = (n, path, root) => {
  if (n.type === "icon" && ["sparkles", "terminal", "key-round", "key", "bot"].includes(n.iconFontName ?? n.icon ?? n.name)) out.push([root, path.slice(-3).join(" > "), n.id, n.iconFontName ?? n.name, n.fill, n.width]);
  if (n.type === "ref") out.push([root, "REF " + path.slice(-2).join(" > ") + " > " + n.name, n.id, n.ref]);
  for (const c of n.children ?? []) walk(c, [...path, n.name], root);
};
for (const r of roots) { const n = Get(byName(r), { depth: 99 }); walk(n, [], r); }
Print(out.filter((o) => !String(o[1]).startsWith("REF")).map((o) => o.join(" | ")).join("\n"));
