const df = byName("Dialogs & feedback — dark");
for (const id of Get(df, (n) => (n.type === "frame" && n.width === 24 && n.height === 24 && n.fill === "$ink" && !(n.children ?? []).length ? n.id : undefined), { depth: 99 })) Update(id, { layout: "horizontal", justifyContent: "center", alignItems: "center", cornerRadius: 6 }), N(id, Ic("citrus", { width: 14, height: 14, fill: "$island" }));
const ta = byName("Toast agent", df); const av = Get(ta, { depth: 1 }).children[0].id;
N(av, { type: "path", name: "Logo claude", geometry: LOGOS.claude[0].d, viewBox: [0, 0, 24, 24], width: 13, height: 13, fill: "#D97757" }); Update(av, { layout: "horizontal", justifyContent: "center", alignItems: "center" });
// Clickable flows.
const S = (n) => byName(n);
const go = (id, dest, o = {}) => { if (!id) return "miss"; Update(id, { interactions: [{ trigger: o.trigger ?? "click", action: "navigate", destination: S(dest), transition: o.t ?? "dissolve", duration: o.d ?? 200, ...(o.delay ? { delay: o.delay } : {}) }] }); return "ok"; };
const inW = (win, name) => byName(name, S(win));
const ref = (win, name) => Get(S(win), (n) => (n.type === "ref" && n.name === name ? n.id : undefined), { depth: 1 })[0];
const txtBtn = (win, label) => Get(S(win), (n) => (n.type === "frame" && (n.children ?? []).some((c) => c.type === "text" && c.content === label) ? n.id : undefined), { depth: 99 })[0];
const log = [];
const L = (k, r) => log.push(k + ":" + r);
const editors = ["Editor — dark", "Prototype mode", "Code mode", "Comments mode", "Browser — pick an element", "Agent — finished", "Agent — thread open", "Agent — team of 3", "Agent — reviewing changes", "Agent — idle, composing"];
for (const w of editors) {
  const m = ref(w, "Modes"), t = ref(w, "Tool rail"), tr = ref(w, "Top right"), tl = ref(w, "Top left");
  if (m) { L(w + " design", go(m + "/qm1pQ", "Editor — dark")); L(w + " proto", go(m + "/lCkms", "Prototype mode")); L(w + " code", go(m + "/fPiDi", "Code mode")); }
  if (t) { L(w + " sel", go(t + "/cwpzE", "Editor — dark")); go(t + "/RyGeE", "Comments mode"); go(t + "/V9rpM", "Browser — pick an element"); }
  if (tr) go(tr + "/inB8D", "Present — prototype", { t: "instant" });
  if (tl) go(tl + "/KD4UY", "Home — dark");
}
L("bar", go(ref("Editor — dark", "Command bar"), "Agent — idle, composing"));
L("send", go(inW("Agent — idle, composing", "Send"), "Agent — finished"));
L("review", go(txtBtn("Agent — finished", "Review changes"), "Agent — reviewing changes"));
L("thread", go(txtBtn("Agent — finished", "Open thread"), "Agent — thread open"));
for (const id of Get(S("Agent — reviewing changes"), (n) => (n.name === "Primary Keep all" || n.name === "Ghost Undo all" ? n.id : undefined), { depth: 99 })) go(id, "Editor — dark");
L("exit p", go(inW("Present — prototype", "Exit"), "Prototype mode", { t: "instant" }));
L("exit s", go(inW("Present — slides", "Exit"), "Editor — dark", { t: "instant" }));
L("browser x", go(byName("Btn x", inW("Browser — pick an element", "Toolbar")), "Editor — dark"));
// Home.
L("home card", go(inW("Home — dark", "File Torra — coffee app"), "Editor — dark", { t: "push-left", d: 300 }));
L("home list", go(byName("Btn list", inW("Home — dark", "Files")), "Home — list view"));
L("list grid", go(byName("Btn layout-grid", inW("Home — list view", "Files")), "Home — dark"));
L("list row", go(inW("Home — list view", "Row Torra — coffee app"), "Editor — dark", { t: "push-left", d: 300 }));
L("list rename", go(inW("Home — list view", "Item Rename"), "Home — rename"));
for (const id of Get(S("Home — rename"), (n) => (n.name === "Primary Rename" || n.name === "Ghost Cancel" ? n.id : undefined), { depth: 99 })) go(id, "Home — list view");
for (const h of ["Home — dark", "Home — list view"]) { L(h + " ds", go(txtBtn(h, "Design systems"), "Home — design systems empty")); }
L("ds recents", go(txtBtn("Home — design systems empty", "Recents"), "Home — dark"));
const gear = Get(byName("Account", S("Home — dark")), (n) => (n.type === "frame" && (n.children ?? []).some((c) => c.type === "icon" && c.icon === "settings") ? n.id : undefined), { depth: 3 })[0];
L("gear", go(gear, "Settings — general"));
// Settings.
const tabs = { General: "Settings — general", Appearance: "Settings — appearance", Agents: "Settings — agents", Images: "Settings — images", "MCP servers": "Settings — MCP", Skills: "Settings — skills", Shortcuts: "Settings — shortcuts" };
for (const scr of [...Object.values(tabs), "Settings — custom provider"]) {
  const side = inW(scr, "Sidebar");
  for (const [t, dest] of Object.entries(tabs)) go(byName("Nav " + t, side), dest, { t: "instant" });
  go(byName("Btn x", inW(scr, "Title row")), "Editor — dark");
}
L("custom", go(inW("Settings — agents", "Add custom"), "Settings — custom provider", { t: "push-left", d: 250 }));
L("back", go(byName("Btn arrow-left", inW("Settings — custom provider", "Title row")), "Settings — agents", { t: "push-right", d: 250 }));
for (const id of Get(S("Settings — custom provider"), (n) => (n.name === "Primary Save provider" || n.name === "Ghost Cancel" ? n.id : undefined), { depth: 99 })) go(id, "Settings — agents");
Print(log.join("  "));
const chk = Get(ref("Editor — dark", "Modes") + "/lCkms", { depth: 0 });
Print("override kept: " + JSON.stringify(chk.interactions ?? null).slice(0, 120));
