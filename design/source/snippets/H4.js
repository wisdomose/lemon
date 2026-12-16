const gWin = (icon, name, o = {}) => H({ name: "Win " + name, width: 28, height: 28, cornerRadius: 6, justifyContent: "center", fill: o.fill }, [Ic(icon, { width: icon === "square" ? 11 : 14, height: icon === "square" ? 11 : 14, fill: o.ink ?? "$ink2", strokeWidth: icon === "square" ? 1.8 : undefined })]);
const gWinCtl = (o = {}) => H({ name: "Window controls", gap: 2 }, [
  gWin("minus", "minimise"),
  gWin("square", "maximise", o.hover ? { fill: "$island3", ink: "$ink" } : {}),
  gWin("x", "close", o.close ? { fill: "$danger", ink: "#FFFFFF" } : {}),
]);
const ADD = 8 + 1 + 8 + 88;
const out = [];
// 1. The top-right island (a component: every editor screen picks it up).
const comp = byName("Graphite · Components"), tr = byName("G/Top right", comp);
N(tr, Div({ height: 18 })); N(tr, gWinCtl());
Update(tr, { width: 318 + ADD });
const walk = (n) => { if (n.type === "ref" && n.ref === tr && n.x === 1112) { Update(n.id, { x: 1112 - ADD }); out.push("moved " + n.id); } for (const c of n.children ?? []) walk(c); };
for (const r of ["Editor — dark", "Editor — light", "Agent — idle, composing", "Agent — finished", "Agent — thread open", "Agent — team of 3", "Settings — agents"]) walk(Get(byName(r), { depth: 99 }));
// 2. Home: the account island gets them too.
for (const h of ["Home — dark", "Home — light"]) {
  const acc = byName("Account", byName(h)), a = Get(acc, { depth: 1 });
  N(acc, Div({ height: 18 })); N(acc, gWinCtl());
  Update(acc, { x: a.x - ADD, ...(typeof a.width === "number" ? { width: a.width + ADD } : {}) });
  out.push(h + " account " + a.x + " w" + a.width + " gap" + a.gap + " pad" + JSON.stringify(a.padding));
}
// 3. The native menu bar's menus move into the Lemon ⌄ app menu.
for (const p of ["Popovers & menus — dark", "Popovers & menus — light"]) {
  const am = byName("App menu", byName(p));
  const kids = Get(am, { depth: 1 }).children, at = kids.findIndex((c) => c.name === "Item Save as…") + 1;
  const rows = [gSep(), gItem("Edit", null, { icon: "pencil", sub: true }), gItem("View", null, { icon: "eye", sub: true }), gItem("Window", null, { icon: "app-window", sub: true }), gItem("Help", null, { icon: "circle-help", sub: true })];
  rows.forEach((r, i) => Move(N(am, r), am, at + i));
}
// 4. Reference on the components board: states, and the macOS variant.
const cap = (t, x, y) => N(comp, M(t, { x, y, fontSize: 10, fill: "$ink3", letterSpacing: 1.2 }));
const isl = (name, x, y, kids, o = {}) => N(comp, gIsl({ name, x, y, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 6], gap: 8, ...o }, kids));
cap("WINDOW CONTROLS · WINDOWS & LINUX", 1300, 140);
[["Default", {}], ["Hover", { hover: true }], ["Close hover", { close: true }]].forEach(([label, o], i) => {
  isl("Win " + label, 1300, 160 + i * 52, [gWinCtl(o)]);
  N(comp, T(label, { x: 1410, y: 172 + i * 52, fontSize: 12, fill: "$ink2" }));
});
cap("MACOS · TRAFFIC LIGHTS IN THE FILE ISLAND", 1300, 330);
isl("G/Top left · macOS", 1300, 350, [
  H({ name: "Traffic lights", gap: 8, padding: [0, 4, 0, 6] }, [E({ name: "Close", width: 12, height: 12, fill: "#FF5F57" }), E({ name: "Minimise", width: 12, height: 12, fill: "#FEBC2E" }), E({ name: "Zoom", width: 12, height: 12, fill: "#28C840" })]),
  Div({ height: 18 }),
  Fr({ name: "Mark", width: 24, height: 24, cornerRadius: 6, fill: "$ink", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("citrus", { width: 14, height: 14, fill: "$island" })]),
  T("Lemon", { fontSize: 13.5, fontWeight: "600" }), Ic("chevron-down", { width: 12, height: 12, fill: "$ink3" }),
], { padding: [0, 12, 0, 8] });
N(comp, T("No OS title bar. The window buttons sit in the top-right island; on macOS the traffic lights sit in the file island. The empty strip between islands drags the window, and double-clicking it maximises. File, Edit, View, Window and Help live in the Lemon ⌄ menu.", { x: 1300, y: 410, width: 300, textGrowth: "fixed-width", fontSize: 12, lineHeight: 1.5, fill: "$ink2" }));
Print(out.join("\n"));
TakeScreenshot([byName("Editor — dark"), byName("Home — light")]);
