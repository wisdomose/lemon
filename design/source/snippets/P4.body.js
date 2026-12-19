const log = [];
for (const mode of ["dark", "light"]) {
  const LN = (n) => (mode === "dark" ? n : n === "Editor — dark" ? "Editor — light" : n === "Home — dark" ? "Home — light" : n.endsWith(" — dark") ? n.replace(/ — dark$/, " — light") : n + " · light");
  const S = (n) => TOP[LN(n)];
  const go = (id, dest) => { if (!id || !S(dest)) { log.push("miss " + dest); return; } Update(id, { interactions: [{ trigger: "click", action: "navigate", destination: S(dest), transition: "instant" }] }); };
  const item = (w, label, inside) => byName("Item " + label, byName(inside, S(w)));
  go(item("Editor — app menu open", "Home", "Submenu File"), "Home — dark");
  go(item("Editor — app menu open", "Close tab", "Submenu File"), "Home — dark");
  go(item("Editor — app menu open", "Settings…", "App menu"), "Settings — general");
  go(item("Home — app menu open", "Torra — coffee app", "Submenu Open recent"), "Editor — dark");
  go(item("Home — app menu open", "Settings…", "App menu"), "Settings — general");
}
// The Popovers board shows the same top level.
for (const m of ["P3R0L", "kDaWb"]) Replace(m, at(mainMenu(), 330, 478));
Print(log.join(" ") || "wired");
