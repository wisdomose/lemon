
const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const LN = (n) => (n === "Editor — dark" ? "Editor — light" : n === "Home — dark" ? "Home — light" : n.endsWith(" — dark") ? n.replace(/ — dark$/, " — light") : n + " · light"); const S = (n) => TOP[LN(n)];
const go = (id, dest, o = {}) => { if (!id) return "miss"; Update(id, { interactions: [{ trigger: o.trigger ?? "click", action: "navigate", destination: S(dest), transition: o.t ?? "dissolve", duration: o.d ?? 200, ...(o.delay ? { delay: o.delay } : {}) }] }); return "ok"; };
const inW = (win, name) => byName(name, S(win));
const ref = (win, name) => Get(S(win), (n) => (n.type === "ref" && n.name === name ? n.id : undefined), { depth: 1 })[0];
const txtBtn = (win, label) => Get(S(win), (n) => (n.type === "frame" && (n.children ?? []).some((c) => c.type === "text" && c.content === label) ? n.id : undefined), { depth: 99 })[0];
const log = [];
const L = (k, r) => log.push(k + ":" + r);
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
