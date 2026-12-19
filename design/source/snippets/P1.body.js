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
