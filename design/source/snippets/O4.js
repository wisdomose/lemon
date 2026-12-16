const arrows = Get("SUL30", (n, ctx) => (ctx.depth === 1 && n.name === "Arrow" ? n.id : undefined), { depth: 1 });
Update(arrows[arrows.length - 1], { y: 56 + 302 });
const sh = Get("zFrZW", { depth: 0 });
Copy("zFrZW", document, { name: "App menu — light", x: 1878, y: 22749, theme: { dir: "graphite", mode: "light" } });
Copy("SUL30", document, { name: "Editor — app menu open · light", x: 1540, y: 24000, theme: { dir: "graphite", mode: "light" } });
Copy("Qaw64", document, { name: "Home — app menu open · light", x: 4620, y: 24000, theme: { dir: "graphite", mode: "light" } });
const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const log = [];
for (const mode of ["dark", "light"]) {
  const LN = (n) => (mode === "dark" ? n : n === "Editor — dark" ? "Editor — light" : n === "Home — dark" ? "Home — light" : n.endsWith(" — dark") ? n.replace(/ — dark$/, " — light") : n + " · light");
  const S = (n) => TOP[LN(n)];
  const go = (id, dest) => { if (!id || !S(dest)) { log.push("miss " + dest); return; } Update(id, { interactions: [{ trigger: "click", action: "navigate", destination: S(dest), transition: "instant" }] }); };
  const tlRef = (w) => Get(S(w), (n, ctx) => (ctx.depth === 1 && n.name === "Top left" ? n.id : undefined), { depth: 1 })[0];
  const item = (w, label, inside) => byName("Item " + label, inside ? byName(inside, S(w)) : S(w));
  for (const w of ["Editor — dark", "Editor — app menu open"]) { const r = tlRef(w); const dest = w === "Editor — dark" ? "Editor — app menu open" : "Editor — dark"; go(r + "/5BC59", dest); go(r + "/GDmJo", dest); }
  for (const w of ["Home — dark", "Home — app menu open"]) { const r = tlRef(w); const dest = w === "Home — dark" ? "Home — app menu open" : "Home — dark"; go(byName("Menu chevron", r), dest); go(byName("Lemon", r), dest); }
  go(item("Editor — app menu open", "Home", "App menu"), "Home — dark");
  go(item("Editor — app menu open", "Close tab", "App menu"), "Home — dark");
  go(item("Editor — app menu open", "Settings…", "App menu"), "Settings — general");
  go(item("Home — app menu open", "Torra — coffee app", "App menu"), "Editor — dark");
  go(item("Home — app menu open", "Torra — coffee app", "Submenu Open recent"), "Editor — dark");
  go(item("Home — app menu open", "Settings…", "App menu"), "Settings — general");
}
Print(log.join(" ") || "wired");
