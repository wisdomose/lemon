for (const n of ["Home — dark", "Home — light"]) {
  const w = byName(n), files = byName("Files", w);
  const crop = (ref, dx, dy, bg) => Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, clip: true, layout: "none", fill: bg ?? "$island2", stroke: "$line", strokeWidth: 1 }, [{ type: "ref", ref: byName(ref), name: "Preview", x: dx, y: dy }]);
  const card = (t, meta, thumb) => V({ name: "File " + t, width: "fill_container", gap: 8 }, [thumb, V({ name: "Meta", gap: 2, padding: [0, 2] }, [T(t, { fontSize: 12.5, fontWeight: "600" }), M(meta, { fontSize: 10.5, fill: "$ink3" })])]);
  N(files, H({ name: "Grid 2", width: "fill_container", gap: 14 }, [
    card("Surf school — Ericeira", "Drafts · agent working", Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, layout: "vertical", justifyContent: "center", alignItems: "center", gap: 6, fill: [{ type: "gradient", gradientType: "linear", rotation: 90, colors: [{ color: "$island2", position: 0 }, { color: "$accentSoft", position: 0.5 }, { color: "$island2", position: 1 }] }], stroke: "$line", strokeWidth: 1 }, [Ic("loader-circle", { width: 18, height: 18, fill: "$agent" }), M("claude · 2 of 6", { fontSize: 10.5, fill: "$ink2" })])),
    card("Torra — order flow", "~/Design · 3 days ago", crop("Sample · Torra Order", 40, -60, "$t-blue2")),
    card("Torra — roasts", "~/Design · last week", crop("Sample · Torra Home", -10, -238)),
    card("Harbor", "Design system · 71 tokens", Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, layout: "vertical", padding: 16, gap: 10, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [M("HARBOR", { fontSize: 10, fill: "$ink3", letterSpacing: 1.2 }), T("Aa", { fontSize: 30, fontWeight: "600" })])),
    card("Untitled", "Drafts · 2 weeks ago", Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, fill: "$island2", stroke: "$line", strokeWidth: 1 })),
  ]));
}
board = N(document, Fr({ name: "Popovers & menus — dark", x: 0, y: 3300, width: 1540, height: 900, layout: "none", clip: true, fill: "$canvas", cornerRadius: 16, stroke: "$line2", strokeWidth: 1, theme: { dir: "graphite", mode: "dark" } }));
const lab = (t, x, y) => N(board, M(t, { x, y, fontSize: 10.5, fill: "$ink3", letterSpacing: 1.2 }));
lab("COMMAND PALETTE  ⌘K", 40, 28);
N(board, gIsl({ name: "Command palette", x: 40, y: 48, width: 560, layout: "vertical", clip: true, cornerRadius: 12 }, [
  H({ name: "Input", width: "fill_container", height: 48, padding: [0, 14], gap: 10, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [Ic("search", { width: 16, height: 16, fill: "$ink3" }), T("exp", { fontSize: 14.5 }), R({ name: "Caret", width: 1.5, height: 18, fill: "$accent" }), Sp(), gKbd("esc")]),
  V({ name: "Results", width: "fill_container", padding: [4, 6, 6, 6], gap: 1 }, [
    gGroup("COMMANDS"),
    H({ name: "Item Export PNG", width: "fill_container", height: 32, padding: [0, 8], gap: 9, cornerRadius: 6, fill: "$island3" }, [Ic("image-down", { width: 14, height: 14, fill: "$ink" }), H({ name: "Label", gap: 0 }, [T("Exp", { fontSize: 13, fontWeight: "700", underline: true }), T("ort selection as PNG", { fontSize: 13 })]), Sp(), M("⇧⌘E", { fontSize: 10.5, fill: "$ink3" })]),
    gItem("Export as SVG", "", { icon: "file-code" }), gItem("Export as PDF", "", { icon: "file-text" }), gItem("Export HTML for this frame", "", { icon: "code-xml" }),
    gItem("Expand all layers", "", { icon: "chevrons-up-down", dim: true, right: [M("nothing selected", { fontSize: 10.5, fill: "$ink3" })] }),
    gGroup("ASK THE AGENT"),
    gItem("Ask: “exp…”", "⇥", { icon: "sparkles", accent: true }),
    gGroup("SETTINGS"),
    gItem("Show pixel grid", "", { icon: "grid-3x3", right: [gSwitch(true)] }),
  ]),
  H({ name: "Foot", width: "fill_container", height: 32, padding: [0, 14], gap: 14, fill: "$island2", stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [M("↑↓ move", { fontSize: 10.5, fill: "$ink3" }), M("⏎ run", { fontSize: 10.5, fill: "$ink3" }), M("⇥ ask the agent", { fontSize: 10.5, fill: "$ink3" }), Sp(), M("142 commands", { fontSize: 10.5, fill: "$ink3" })]),
]));
lab("MODEL PICKER", 640, 28);
N(board, gMenu({ name: "Model picker", x: 640, y: 48, width: 300 }, [
  H({ name: "Search", width: "fill_container", height: 30, padding: [0, 8], gap: 7, cornerRadius: 6, fill: "$island2" }, [Ic("search", { width: 13, height: 13, fill: "$ink3" }), T("Search models", { fontSize: 12.5, fill: "$ink3" })]),
  gGroup("CLAUDE · SUBSCRIPTION"),
  gItem("opus-5.5", "", { check: true, on: true, right: [M("high", { fontSize: 10.5, fill: "$ink2" })], sub: true }),
  gItem("sonnet-5.5", "", { check: false, sub: true }), gItem("haiku-5.5", "", { check: false }), gItem("fable-5.2", "", { check: false, sub: true }),
  gGroup("CODEX · SIGN IN TO LIST"),
  gItem("Codex (default)", "", { check: false, dim: true, right: [M("setup", { fontSize: 10.5, fill: "$accent" })] }),
  gGroup("DEEPSEEK · API KEY"),
  gItem("deepseek-chat", "", { check: false }), gItem("deepseek-reasoner", "", { check: false, sub: true }),
  gSep(),
  gItem("Manage agents and keys…", "⌘,", { icon: "settings" }),
]));
N(board, gMenu({ name: "Effort", x: 950, y: 118, width: 160 }, [gGroup("REASONING EFFORT"), gItem("Low", "", { check: false }), gItem("Medium", "", { check: false }), gItem("High", "", { check: true, on: true }), gItem("Max", "", { check: false })]));
lab("TOOL MENU", 1150, 28);
N(board, gMenu({ name: "Shape tools", x: 1150, y: 48, width: 220 }, [gItem("Rectangle", "R", { check: true, icon: "square", on: true }), gItem("Ellipse", "O", { check: false, icon: "circle" }), gItem("Polygon", "", { check: false, icon: "triangle" }), gItem("Icon", "", { check: false, icon: "diamond" }), gItem("Script", "", { check: false, icon: "code" }), gSep(), gItem("Import image or SVG…", "⇧⌘K", { check: false, icon: "file-image" }), gItem("Import from Figma", "", { check: false, icon: "file-input" })]));
lab("CONTEXT MENU", 1150, 318);
N(board, gMenu({ name: "Context menu", x: 1150, y: 338, width: 240 }, [
  gItem("Ask the agent about this…", "", { icon: "sparkles", accent: true }), gSep(),
  gItem("Copy", "⌘C"), gItem("Paste here", "⌘V"), gItem("Paste to replace", "⇧⌘R"), gItem("Duplicate", "⌘D"), gSep(),
  gItem("Group", "⌘G"), gItem("Frame selection", "⌥⌘G"), gItem("Create component", "⌥⌘K"), gSep(),
  gItem("Bring forward", "]"), gItem("Send backward", "["), gSep(),
  gItem("Copy as PNG", "⇧⌘C"), gItem("Copy as code", "", { sub: true }), gSep(),
  gItem("Delete", "⌫", { danger: true }),
]));
TakeScreenshot([board]);
