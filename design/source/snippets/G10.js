const swap = { "⌫": "del", "⇥": "tab", "⏎": "↵", "⇥ ask the agent": "tab  ask the agent", "⏎ run": "↵ run", "⏎ send": "↵ send", "⇥ commands": "tab  commands" };
for (const id of Get(document, (n) => (n.type === "text" && typeof n.content === "string" && /[⌫⇥⏎]/.test(n.content) ? n.id : undefined), { depth: 99 })) { const n = Get(id, { depth: 0 }); Update(id, { content: swap[n.content] ?? n.content.replace("⌫", "del").replace("⇥", "tab").replace("⏎", "↵") }); }
board = byName("Popovers & menus — dark");
const lab = (t, x, y) => N(board, M(t, { x, y, fontSize: 10.5, fill: "$ink3", letterSpacing: 1.2 }));
lab("COLOUR PICKER", 40, 458);
const hue = ["#FF0000", "#FFFF00", "#00FF00", "#00FFFF", "#0000FF", "#FF00FF", "#FF0000"];
SetVariables(Object.fromEntries(hue.map((c, i) => ["hue" + i, { type: "color", value: c }]).concat([["black", { type: "color", value: "#000000" }], ["black0", { type: "color", value: "#00000000" }], ["sv-hue", { type: "color", value: "#0047FF" }]])));
N(board, gIsl({ name: "Colour picker", x: 40, y: 478, width: 260, layout: "vertical", padding: 10, gap: 10, cornerRadius: 10 }, [
  H({ name: "Kinds", width: "fill_container", padding: 2, gap: 1, cornerRadius: 6, fill: "$island2" }, ["Solid", "Gradient", "Image"].map((k, i) => H({ name: k, width: "fill_container", height: 24, cornerRadius: 4, justifyContent: "center", fill: i === 0 ? "$island3" : undefined }, [T(k, { fontSize: 12, fill: i === 0 ? "$ink" : "$ink2", fontWeight: i === 0 ? "600" : "400" })]))),
  Fr({ name: "SV", width: "fill_container", height: 150, cornerRadius: 6, clip: true, layout: "none", fill: [{ type: "gradient", gradientType: "linear", rotation: 90, colors: [{ color: "$t-white", position: 0 }, { color: "$sv-hue", position: 1 }] }] }, [
    R({ name: "Dark", x: 0, y: 0, width: 240, height: 150, fill: [{ type: "gradient", gradientType: "linear", rotation: 180, colors: [{ color: "$black0", position: 0 }, { color: "$black", position: 1 }] }] }),
    E({ name: "Picker", x: 196, y: 22, width: 14, height: 14, stroke: "$t-white", strokeWidth: 2 }),
  ]),
  Fr({ name: "Hue", width: "fill_container", height: 10, cornerRadius: 5, layout: "none", fill: [{ type: "gradient", gradientType: "linear", rotation: 270, colors: hue.map((c, i) => ({ color: "$hue" + i, position: i / 6 })) }] }, [E({ name: "Knob", x: 150, y: -2, width: 14, height: 14, stroke: "$t-white", strokeWidth: 2, fill: "$sv-hue" })]),
  H({ name: "Values", width: "fill_container", gap: 6 }, [H({ name: "Hex", width: "fill_container", height: 28, padding: [0, 8], gap: 7, cornerRadius: 6, fill: "$island2" }, [R({ name: "Sw", width: 14, height: 14, cornerRadius: 3, fill: "$t-blue" }), M("1E4FD8", { fontSize: 11.5, fill: "$ink" })]), H({ name: "Alpha", width: 64, height: 28, padding: [0, 8], cornerRadius: 6, fill: "$island2" }, [M("100%", { fontSize: 11.5, fill: "$ink" })]), gBtn("pipette", { width: 28, height: 28, fill: "$island2" }, { width: 13, height: 13 })]),
  gSep(),
  H({ name: "Vars head", width: "fill_container" }, [gCap("VARIABLES"), Sp(), M("t-", { fontSize: 10.5, fill: "$ink3" })]),
  H({ name: "Var swatches", gap: 6 }, ["$t-blue", "$t-night", "$t-sun", "$t-paper", "$t-ink", "$t-line", "$t-blue2"].map((c, i) => R({ name: "V" + i, width: 24, height: 24, cornerRadius: 5, fill: c, stroke: i === 0 ? "$accent" : "$line", strokeWidth: i === 0 ? 2 : 1 }))),
]));
lab("APP MENU", 330, 458);
N(board, gMenu({ name: "App menu", x: 330, y: 478, width: 260 }, [gGroup("OPEN"), gItem("Home", "", { icon: "house" }), gItem("Torra — coffee app", "", { icon: "file", on: true, right: [E({ name: "Edited", width: 6, height: 6, fill: "$ink3" })] }), gItem("Pitch deck", "", { icon: "file" }), gSep(), gItem("New file", "⌘N", { icon: "file-plus" }), gItem("Open…", "⌘O", { icon: "folder-open" }), gItem("Save as…", "⇧⌘S", { icon: "save" }), gSep(), gItem("Settings", "⌘,", { icon: "settings" }), gItem("Keyboard shortcuts", "?", { icon: "keyboard" })]));
lab("COMMENT", 620, 458);
N(board, H({ name: "Comment", x: 620, y: 478, gap: 8, alignItems: "start" }, [
  Fr({ name: "Pin", width: 26, height: 26, cornerRadius: [13, 13, 13, 2], fill: "$agent2", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [T("R", { fontSize: 11, fontWeight: "700", fill: "$onAccent" })]),
  gIsl({ name: "Thread card", width: 300, layout: "vertical", padding: [10, 12], gap: 10, cornerRadius: 10 }, [
    H({ name: "Head", width: "fill_container", gap: 7 }, [T("Rita Alves", { fontSize: 12.5, fontWeight: "600" }), M("2h", { fontSize: 10.5, fill: "$ink3" }), Sp(), gBtn("check", { width: 22, height: 22 }, { width: 13, height: 13 }), gBtn("ellipsis", { width: 22, height: 22 }, { width: 13, height: 13 })]),
    Wrap("Pay button should say MB Way, everyone here uses it. And make it bigger?", 276, { fontSize: 13 }),
    H({ name: "Reply", width: "fill_container", gap: 7, padding: [8, 0, 0, 0], stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [Fr({ name: "Av", width: 18, height: 18, cornerRadius: 5, fill: "$agent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("sparkles", { width: 10, height: 10, fill: "$onAccent" })]), T("Done: “Pay with MB Way”, 52px.", { fontSize: 12.5, fill: "$ink2" })]),
    H({ name: "Actions", width: "fill_container", gap: 6 }, [H({ name: "Input", width: "fill_container", height: 28, padding: [0, 8], cornerRadius: 6, fill: "$island2" }, [T("Reply…", { fontSize: 12.5, fill: "$ink3" })]), gPrimary("Apply", "sparkles")]),
  ]),
]));
lab("EXPORT", 980, 458);
N(board, gIsl({ name: "Export", x: 980, y: 478, width: 140, layout: "vertical", padding: 10, gap: 8, cornerRadius: 10 }, [T("Order", { fontSize: 12.5, fontWeight: "600" }), H({ name: "Fmt", width: "fill_container", padding: 2, gap: 1, cornerRadius: 6, fill: "$island2" }, ["PNG", "SVG", "PDF"].map((k, i) => H({ name: k, width: "fill_container", height: 22, cornerRadius: 4, justifyContent: "center", fill: i === 0 ? "$island3" : undefined }, [M(k, { fontSize: 10.5, fill: i === 0 ? "$ink" : "$ink2" })]))), H({ name: "Scale", width: "fill_container", padding: 2, gap: 1, cornerRadius: 6, fill: "$island2" }, ["1×", "2×", "3×"].map((k, i) => H({ name: k, width: "fill_container", height: 22, cornerRadius: 4, justifyContent: "center", fill: i === 1 ? "$island3" : undefined }, [M(k, { fontSize: 10.5, fill: i === 1 ? "$ink" : "$ink2" })]))), H({ name: "Go", width: "fill_container", height: 28, cornerRadius: 6, fill: "$accent", justifyContent: "center" }, [T("Export", { fontSize: 12.5, fontWeight: "600", fill: "$onAccent" })])]));
lab("TOAST", 620, 718);
N(board, gIsl({ name: "Toast", x: 620, y: 738, width: 360, height: 44, layout: "horizontal", alignItems: "center", padding: [0, 6, 0, 12], gap: 9, cornerRadius: 10 }, [Ic("circle-check", { width: 15, height: 15, fill: "$ok" }), T("Exported Order@2x.png", { fontSize: 12.5 }), Sp(), H({ name: "Reveal", height: 28, padding: [0, 10], cornerRadius: 6 }, [T("Show in folder", { fontSize: 12.5, fill: "$accent", fontWeight: "600" })])]));
lab("TOOLTIP", 1000, 718);
N(board, H({ name: "Tooltip", x: 1000, y: 742, gap: 8, padding: [5, 8], cornerRadius: 6, fill: "$ink" }, [T("Frame", { fontSize: 12, fill: "$canvas", fontWeight: "600" }), M("F", { fontSize: 10.5, fill: "$ink3" })]));
const lb = Copy(board, document, { name: "Popovers & menus — light", x: 1640, y: 3300, theme: { dir: "graphite", mode: "light" } });
TakeScreenshot([board, lb]);
