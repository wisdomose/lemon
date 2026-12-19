const mi = (label, keys, o = {}) => H({ name: "Item " + label, width: "fill_container", height: o.h ?? 28, padding: [0, 8], gap: 8, cornerRadius: 5, fill: o.on ? "$island3" : undefined }, [
  o.check !== undefined ? Fr({ name: "Tick", width: 12, height: 12, layout: "horizontal", justifyContent: "center", alignItems: "center" }, o.check ? [Ic("check", { width: 12, height: 12, fill: "$ink" })] : []) : null,
  o.icon ? Ic(o.icon, { width: 14, height: 14, fill: o.off ? "$ink3" : o.danger ? "$danger" : "$ink2" }) : null,
  o.path ? V({ name: "Label", gap: 2 }, [T(label, { fontSize: 12.5, fill: "$ink" }), M(o.path, { fontSize: 10, fill: "$ink3" })]) : T(label, { fontSize: 12.5, fill: o.off ? "$ink3" : o.danger ? "$danger" : "$ink", fontWeight: o.bold ? "600" : "400" }),
  Sp(), ...(o.right ?? []), keys ? M(keys, { fontSize: 10.5, fill: "$ink3" }) : null, o.sub ? Ic("chevron-right", { width: 12, height: 12, fill: "$ink3" }) : null,
]);
const W = 272, SW = 232;
const mainMenu = (o = {}) => {
  const off = (k) => !!(o.home && ["Save", "Save as…", "Export selection", "Export snapshot…", "Close tab"].includes(k));
  const it = (l, k, x = {}) => mi(l, k, { ...x, off: off(l), on: o.hover === l });
  return gMenu({ name: o.name ?? "App menu", width: W }, [
    gGroup("OPEN"),
    mi("Home", "⌘N", { icon: "house", bold: o.home }),
    mi("Torra — coffee app", "", { icon: "file", bold: !o.home, right: [E({ name: "Edited", width: 6, height: 6, fill: "$ink3" })] }),
    mi("Pitch deck", "", { icon: "file" }),
    gSep(),
    it("New file", "⇧⌘N", { icon: "file-plus" }), it("Open…", "⌘O", { icon: "folder-open" }), it("Open recent", "", { icon: "history", sub: true }),
    gSep(),
    it("Save", "⌘S", { icon: "save" }), it("Save as…", "⇧⌘S", { icon: "save-all" }), it("Import image, SVG or Figma…", "⌘I", { icon: "import" }), it("Export selection", "", { icon: "download", sub: true }), it("Export snapshot…", "", { icon: "camera" }),
    gSep(),
    it("Edit", "", { icon: "square-pen", sub: true }), it("View", "", { icon: "eye", sub: true }), it("Window", "", { icon: "app-window", sub: true }), it("Help", "", { icon: "circle-help", sub: true }),
    gSep(),
    it("Settings…", "⌘,", { icon: "settings" }), it("Install the lemon CLI…", "", { icon: "terminal" }),
    gSep(),
    it("Close tab", "⌘W", { icon: "x" }), it("Quit Lemon", "⌘Q", { icon: "power" }),
  ]);
};
const sub = (name, kids, o = {}) => gMenu({ name: "Submenu " + name, width: o.w ?? SW }, kids);
const recent = sub("Open recent", [mi("Torra — coffee app", "", { h: 38, path: "~/Design/torra" }), mi("Torra — website", "", { h: 38, path: "~/Design/torra" }), mi("Surf school — Ericeira", "", { h: 38, path: "~/Design" }), mi("brand.pen", "", { h: 38, path: "~/Downloads" }), gSep(), mi("Clear recent files", "", { icon: "eraser" })], { w: 248 });
const exp = sub("Export selection", [gGroup("ORDER · 1 LAYER"), mi("PNG", "", { icon: "image" }), mi("JPEG", "", { icon: "image" }), mi("WebP", "", { icon: "image" }), mi("SVG", "", { icon: "pen-tool" }), mi("PDF", "", { icon: "file-text" }), gSep(), mi("Export settings…", "⇧⌘E", { icon: "sliders-horizontal" })]);
const edit = sub("Edit", [mi("Undo", "⌘Z", { icon: "undo-2" }), mi("Redo", "⇧⌘Z", { icon: "redo-2" }), gSep(), mi("Cut", "⌘X", { icon: "scissors" }), mi("Copy", "⌘C", { icon: "copy" }), mi("Paste", "⌘V", { icon: "clipboard" }), mi("Duplicate", "⌘D", { icon: "copy-plus" }), mi("Delete", "Del", { icon: "trash-2" }), gSep(), mi("Select all", "⌘A", { icon: "square-dashed" })]);
const size = sub("Agent chat text size", [mi("Small", "", { check: false }), mi("Medium", "", { check: true }), mi("Large", "", { check: false })], { w: 150 });
const view = sub("View", [mi("Show / hide UI", "⌘\\", { icon: "panels-top-left" }), mi("Agent chat text size", "", { icon: "type", sub: true, on: true }), gSep(), mi("Zoom to fit", "⇧1", { icon: "maximize" }), mi("Zoom to selection", "⇧2", { icon: "scan" }), gSep(), mi("Full screen", "F11", { icon: "fullscreen" })]);
const win = sub("Window", [mi("Minimise", "⌘M", { icon: "minus" }), mi("Zoom", "", { icon: "square" }), gSep(), mi("Dark mode", "", { icon: "moon", right: [gSwitch(true)] }), gSep(), mi("Previous tab", "⌘PgUp", { icon: "arrow-left" }), mi("Next tab", "⌘PgDn", { icon: "arrow-right" }), mi("Move tab left", "⇧⌘PgUp", { icon: "move-left" }), mi("Move tab right", "⇧⌘PgDn", { icon: "move-right" })], { w: 248 });
const help = sub("Help", [mi("Keyboard shortcuts", "?", { icon: "keyboard" }), mi("Guide: design to code", "", { icon: "code" }), mi("Guide: import from Figma", "", { icon: "file-input" }), gSep(), mi("Check for updates", "", { icon: "refresh-cw" }), mi("About Lemon", "", { icon: "info" })]);
const tip = (t) => H({ name: "Tooltip", padding: [5, 8], cornerRadius: 6, fill: "$ink" }, [T(t, { fontSize: 11.5, fill: "$canvas" })]);
const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const Y = 24000;
// Editor with the menu open, Export selection's submenu showing.
const ed = Copy(TOP["Editor — dark"], document, { name: "Editor — app menu open", x: 0, y: Y });
const tl = Get(ed, (n, ctx) => (ctx.depth === 1 && n.name === "Top left" ? n.id : undefined), { depth: 1 })[0];
Update(tl + "/5BC59", { icon: "chevron-up", fill: "$ink" });
N(ed, at(mainMenu({ name: "App menu", hover: "Export selection" }), 10, 56));
N(ed, at(exp, 10 + W + 4, 56 + 288));
N(ed, ptr(10 + 204, 56 + 290));
// Home with the menu open, Open recent's submenu showing.
const ho = Copy(TOP["Home — dark"], document, { name: "Home — app menu open", x: 3080, y: Y });
const htl = Get(ho, (n, ctx) => (ctx.depth === 1 && n.name === "Top left" ? n.id : undefined), { depth: 1 })[0];
const chev = byName("Menu chevron", htl);
Update(chev, { icon: "chevron-up", fill: "$ink" });
N(ho, at(mainMenu({ name: "App menu", home: true, hover: "Open recent" }), 10, 56));
N(ho, at(recent, 10 + W + 4, 56 + 170));
N(ho, ptr(10 + 196, 56 + 182));
Print(ed + " " + ho);
