const gv = GetVariables().variables;
SetVariables({
  primary: { type: "color", value: [{ value: "#ECEDF0", theme: { dir: "graphite", mode: "dark" } }, { value: "#14161B", theme: { dir: "graphite", mode: "light" } }] },
  onPrimary: { type: "color", value: [{ value: "#0C0D0F", theme: { dir: "graphite", mode: "dark" } }, { value: "#FFFFFF", theme: { dir: "graphite", mode: "light" } }] },
  agent3: { type: "color", value: [{ value: "#F28AC6", theme: { dir: "graphite", mode: "dark" } }, { value: "#B4236E", theme: { dir: "graphite", mode: "light" } }] },
});
const roots = ["Editor — dark", "Editor — light", "Agent — idle, composing", "Agent — finished", "Agent — thread open", "Agent — team of 3", "Home — dark", "Home — light", "Settings — agents", "Popovers & menus — dark", "Popovers & menus — light", "Graphite · Components", "Graphite · Tokens & UI kit"].map((n) => byName(n));
const KEEP = new Set(["Row Order", "Ctx", "Selected row", "Chip @Order", "Command bar (focused)", "F2", "Selection", "Size badge"]);
const AGENT3 = new Set(["Lane Claude 2", "Cursor Claude 2"]);
const counts = { primary: 0, onPrimary: 0, ink: 0, soft: 0, stroke: 0, agent3: 0 };
const walk = (n, keep, onP, a3) => {
  if (n.type === "ref") return;
  const k = keep || KEEP.has(n.name), agent3 = a3 || AGENT3.has(n.name);
  let p = onP;
  const set = {};
  if (agent3) { if (n.fill === "$accent") { set.fill = "$agent3"; counts.agent3++; } }
  else if (!k) {
    if (n.fill === "$accent") { if (n.type === "frame") { set.fill = "$primary"; p = true; counts.primary++; } else if (n.type === "text" || n.type === "icon") { set.fill = "$ink"; counts.ink++; } }
    if (n.fill === "$accentSoft" && n.type === "frame") { set.fill = "$island3"; counts.soft++; }
    if (n.stroke === "$accent") { set.stroke = "$ink"; counts.stroke++; }
  }
  if (p && n.fill === "$onAccent") { set.fill = "$onPrimary"; counts.onPrimary++; }
  if (Object.keys(set).length) Update(n.id, set);
  for (const c of n.children ?? []) walk(c, k, p, agent3);
};
for (const r of roots) walk(Get(r, { depth: 99 }), false, false, false);
const kit = byName("Graphite · Tokens & UI kit"), table = byName("Colour tokens", kit);
const accRow = byName("Token accent", table); Update(Get(accRow, { depth: 1 }).children[1].id, { content: "Selection & focus only" });
const softRow = byName("Token accentSoft", table); Update(Get(softRow, { depth: 1 }).children[1].id, { content: "Selected layer, @chips" });
const rows = Get(table, { depth: 1 }).children, at = rows.findIndex((c) => c.name === "Token accent");
const tokRow = (k, use, d, l) => H({ name: "Token " + k, width: "fill_container", height: 34, gap: 12, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [
  M(k, { fontSize: 11.5, fill: "$ink", width: 110, textGrowth: "fixed-width" }), T(use, { fontSize: 12.5, fill: "$ink2", width: 160, textGrowth: "fixed-width" }), Sp(),
  Fr({ name: "Dark", theme: { dir: "graphite", mode: "dark" }, layout: "horizontal", alignItems: "center", gap: 8, padding: [4, 8], cornerRadius: 6, fill: "$canvas", width: 140 }, [R({ name: "Sw", width: 18, height: 18, cornerRadius: 4, fill: "$" + k, stroke: "$line", strokeWidth: 1 }), M(d, { fontSize: 10.5, fill: "$ink2" })]),
  Fr({ name: "Light", theme: { dir: "graphite", mode: "light" }, layout: "horizontal", alignItems: "center", gap: 8, padding: [4, 8], cornerRadius: 6, fill: "$canvas", width: 140 }, [R({ name: "Sw", width: 18, height: 18, cornerRadius: 4, fill: "$" + k, stroke: "$line", strokeWidth: 1 }), M(l, { fontSize: 10.5, fill: "$ink2" })]),
]);
const r1 = N(table, tokRow("primary", "Main buttons: send, export", "#ECEDF0", "#14161B")); Move(r1, table, at);
const r2 = N(table, tokRow("onPrimary", "Text on main buttons", "#0C0D0F", "#FFFFFF")); Move(r2, table, at + 1);
const r3 = N(table, tokRow("agent3", "Agent 3", "#F28AC6", "#B4236E")); Move(r3, table, Get(table, { depth: 1 }).children.findIndex((c) => c.name === "Token agent2") + 1);
Print(JSON.stringify(counts));
TakeScreenshot([byName("Home — dark"), byName("Editor — light")]);
