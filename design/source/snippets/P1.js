const mi = (label, keys, o = {}) => H({ name: "Item " + label, width: "fill_container", height: o.h ?? 28, padding: [0, 8], gap: 8, cornerRadius: 5, fill: o.on ? "$island3" : undefined }, [
  o.check !== undefined ? Fr({ name: "Tick", width: 12, height: 12, layout: "horizontal", justifyContent: "center", alignItems: "center" }, o.check ? [Ic("check", { width: 12, height: 12, fill: "$ink" })] : []) : null,
  o.icon ? Ic(o.icon, { width: 14, height: 14, fill: o.off ? "$ink3" : "$ink2" }) : null,
  o.path ? V({ name: "Label", gap: 2 }, [T(label, { fontSize: 12.5, fill: "$ink" }), M(o.path, { fontSize: 10, fill: "$ink3" })]) : T(label, { fontSize: 12.5, fill: o.off ? "$ink3" : "$ink" }),
  Sp(), ...(o.right ?? []), keys ? M(keys, { fontSize: 10.5, fill: "$ink3" }) : null, o.sub ? Ic("chevron-right", { width: 12, height: 12, fill: "$ink3" }) : null,
]);
const W = 200, FW = 240;
const sub = (name, kids, o = {}) => gMenu({ name: "Submenu " + name, width: o.w ?? 232 }, kids);
// The whole top level: five submenus, then Settings and Quit.
const mainMenu = (o = {}) => {
  const it = (l, k, x = {}) => mi(l, k, { ...x, on: o.hover === l });
  return gMenu({ name: o.name ?? "App menu", width: W }, [
    it("File", "", { icon: "file", sub: true }), it("Edit", "", { icon: "square-pen", sub: true }), it("View", "", { icon: "eye", sub: true }), it("Window", "", { icon: "app-window", sub: true }), it("Help", "", { icon: "circle-help", sub: true }),
    gSep(),
    it("Settings…", "⌘,", { icon: "settings" }), it("Quit Lemon", "⌘Q", { icon: "power" }),
  ]);
};
// Everything about files. On Home, the commands that need an open file are greyed.
const fileMenu = (o = {}) => {
  const off = (k) => !!(o.home && ["Save", "Save as…", "Export selection", "Export snapshot…", "Close tab"].includes(k));
  const it = (l, k, x = {}) => mi(l, k, { ...x, off: off(l), on: o.hover === l });
  return sub("File", [
    it("Home", "⌘N", { icon: "house" }), it("New file", "⇧⌘N", { icon: "file-plus" }), it("Open…", "⌘O", { icon: "folder-open" }), it("Open recent", "", { icon: "history", sub: true }),
    gSep(),
    it("Save", "⌘S", { icon: "save" }), it("Save as…", "⇧⌘S", { icon: "save-all" }),
    gSep(),
    it("Import…", "⌘I", { icon: "import" }), it("Export selection", "", { icon: "download", sub: true }), it("Export snapshot…", "", { icon: "camera" }),
    gSep(),
    it("Close tab", "⌘W", { icon: "x" }),
  ], { w: FW });
};
// Item tops inside a menu (5 padding, 28 rows, 1 gap, separators take 2).
const FY = { "Home": 5, "New file": 34, "Open…": 63, "Open recent": 92, "Save": 123, "Save as…": 152, "Import…": 183, "Export selection": 212, "Export snapshot…": 241, "Close tab": 272 };
const recent = sub("Open recent", [mi("Torra — coffee app", "", { h: 38, path: "~/Design/torra" }), mi("Torra — website", "", { h: 38, path: "~/Design/torra" }), mi("Surf school — Ericeira", "", { h: 38, path: "~/Design" }), mi("brand.pen", "", { h: 38, path: "~/Downloads" }), gSep(), mi("Clear recent files", "", { icon: "eraser" })], { w: 248 });
const exp = sub("Export selection", [gGroup("ORDER · 1 LAYER"), mi("PNG", "", { icon: "image" }), mi("JPEG", "", { icon: "image" }), mi("WebP", "", { icon: "image" }), mi("SVG", "", { icon: "pen-tool" }), mi("PDF", "", { icon: "file-text" }), gSep(), mi("Export settings…", "⇧⌘E", { icon: "sliders-horizontal" })]);
const edit = sub("Edit", [mi("Undo", "⌘Z", { icon: "undo-2" }), mi("Redo", "⇧⌘Z", { icon: "redo-2" }), gSep(), mi("Cut", "⌘X", { icon: "scissors" }), mi("Copy", "⌘C", { icon: "copy" }), mi("Paste", "⌘V", { icon: "clipboard" }), mi("Duplicate", "⌘D", { icon: "copy-plus" }), mi("Delete", "Del", { icon: "trash-2" }), gSep(), mi("Select all", "⌘A", { icon: "square-dashed" })]);
const size = sub("Agent chat text size", [mi("Small", "", { check: false }), mi("Medium", "", { check: true }), mi("Large", "", { check: false })], { w: 150 });
const view = sub("View", [mi("Show / hide UI", "⌘\\", { icon: "panels-top-left" }), mi("Agent chat text size", "", { icon: "type", sub: true, on: true }), gSep(), mi("Zoom to fit", "⇧1", { icon: "maximize" }), mi("Zoom to selection", "⇧2", { icon: "scan" }), gSep(), mi("Full screen", "F11", { icon: "fullscreen" })]);
const win = sub("Window", [mi("Minimise", "⌘M", { icon: "minus" }), mi("Zoom", "", { icon: "square" }), gSep(), mi("Dark mode", "", { icon: "moon", right: [gSwitch(true)] }), gSep(), mi("Previous tab", "⌘PgUp", { icon: "arrow-left" }), mi("Next tab", "⌘PgDn", { icon: "arrow-right" }), mi("Move tab left", "⇧⌘PgUp", { icon: "move-left" }), mi("Move tab right", "⇧⌘PgDn", { icon: "move-right" })], { w: 248 });
const help = sub("Help", [mi("Keyboard shortcuts", "?", { icon: "keyboard" }), mi("Guide: design to code", "", { icon: "code" }), mi("Guide: import from Figma", "", { icon: "file-input" }), mi("Install the lemon CLI…", "", { icon: "terminal" }), gSep(), mi("Check for updates", "", { icon: "refresh-cw" }), mi("About Lemon", "", { icon: "info" })]);
const tip = (t) => H({ name: "Tooltip", padding: [5, 8], cornerRadius: 6, fill: "$ink" }, [T(t, { fontSize: 11.5, fill: "$canvas" })]);
const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
// Rebuild the dark sheet where the old one was.
Delete("zFrZW"); Delete("LFKA0");
const sh = sheet("App menu — dark", 0, 22749);
const FX = 16 + W + 4;
row(sh, "Main menu", [
  cell("in a file · file open", stage(16 + W + 4 + FW + 16, 16 + 305 + 16, [at(mainMenu({ hover: "File" }), 16, 16), at(fileMenu(), FX, 16), ptr(16 + 120, 16 + 12)]),
    "Opens from Lemon ⌄ in the file island (Alt on Windows and Linux). Five submenus, then Settings and Quit. Everything about files lives under File.", 420),
  cell("on Home · nothing to save", stage(FX + FW + 8 + 150 + 16, 16 + 305 + 16, [at(mainMenu({ name: "App menu (Home)", hover: "File" }), 16, 16), at(fileMenu({ home: true, hover: "Save" }), FX, 16), at(tip("Open a file to save it"), FX + FW + 8, 16 + FY["Save"] + 1)]),
    "With no file open, Save, Export and Close tab grey out; hovering one says why.", 360),
  cell("keyboard", V({ name: "Key list", gap: 6 }, [["↑ ↓", "move"], ["→  ←", "open / close a submenu"], ["↵", "run"], ["esc", "close"]].map(([k, v]) => H({ name: "Key " + v, gap: 10 }, [Fr({ name: "K", width: 44 }, [M(k, { fontSize: 11, fill: "$ink" })]), T(v, { fontSize: 12, fill: "$ink2" })]))), "", 240),
]);
row(sh, "Submenus", [cell("file › open recent", recent), cell("file › export selection", exp), cell("edit", edit), cell("view · text size open", H({ name: "View cascade", gap: 4, alignItems: "start" }, [view, Fr({ name: "Offset", layout: "vertical", padding: [29, 0, 0, 0] }, [size])])), cell("window", win), cell("help", help)], { gap: 24 });
// Section subtitle.
{ const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) if (c.type === "text" && c.y > 22680 && c.y < 22720) Update(c.id, { content: "The Lemon ⌄ menu: File, Edit, View, Window and Help, then Settings and Quit. Every submenu is shown open." }); }
Print(sh);
