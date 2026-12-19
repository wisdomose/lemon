const dark = { canvas: "#0C0D0F", island: "#141518", island2: "#1B1D21", island3: "#25282D", line: "#25282D", line2: "#1F2125", ink: "#E8E9EC", ink2: "#9A9EA7", ink3: "#7F848D", accent: "#8B9DFF", accentSoft: "#8B9DFF24", select: "#8B9DFF", agent: "#5EE0C1", agent2: "#F59E5B", ok: "#5EE0C1", warn: "#F5B85B", danger: "#F2685E" };
const light = { canvas: "#ECEDF0", island: "#FFFFFF", island2: "#F3F4F6", island3: "#E8EAEE", line: "#DCDFE4", line2: "#ECEEF1", ink: "#14161B", ink2: "#565B66", ink3: "#6B707B", accent: "#4B5BE6", accentSoft: "#4B5BE61A", select: "#4B5BE6", agent: "#0A7F66", agent2: "#B45309", ok: "#0A7F66", warn: "#A86A06", danger: "#C93A3A" };
const use = { canvas: "Canvas behind everything", island: "Island surface", island2: "Fields, rows, wells", island3: "Selected, pressed", line: "Island edge, outlines", line2: "Dividers inside", ink: "Primary text, icons", ink2: "Secondary text", ink3: "Captions, placeholders", accent: "The one action, focus", accentSoft: "Accent tint behind", select: "Canvas selection", agent: "Agent 1, live work", agent2: "Agent 2", ok: "Done, passed", warn: "Check issues", danger: "Stop, delete" };
const kit = N(document, Fr({ name: "Graphite · Tokens & UI kit", x: 1740, y: 4400, width: 1640, layout: "horizontal", gap: 24, padding: 32, alignItems: "start", fill: "$canvas", cornerRadius: 16, theme: { dir: "graphite", mode: "dark" } }));
const tokRow = (k) => H({ name: "Token " + k, width: "fill_container", height: 34, gap: 12, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [
  M("$" + k, { fontSize: 11.5, fill: "$ink", width: 110, textGrowth: "fixed-width" }), T(use[k], { fontSize: 12.5, fill: "$ink2", width: 170, textGrowth: "fixed-width" }), Sp(),
  Fr({ name: "Dark", theme: { dir: "graphite", mode: "dark" }, layout: "horizontal", alignItems: "center", gap: 8, padding: [4, 8], cornerRadius: 6, fill: "$canvas", width: 140 }, [R({ name: "Sw", width: 18, height: 18, cornerRadius: 4, fill: "$" + k, stroke: "$line", strokeWidth: 1 }), M(dark[k], { fontSize: 10.5, fill: "$ink2" })]),
  Fr({ name: "Light", theme: { dir: "graphite", mode: "light" }, layout: "horizontal", alignItems: "center", gap: 8, padding: [4, 8], cornerRadius: 6, fill: "$canvas", width: 140 }, [R({ name: "Sw", width: 18, height: 18, cornerRadius: 4, fill: "$" + k, stroke: "$line", strokeWidth: 1 }), M(light[k], { fontSize: 10.5, fill: "$ink2" })]),
]);
N(kit, gIsl({ name: "Colour tokens", width: 640, layout: "vertical", padding: [16, 18], gap: 0 }, [
  H({ name: "Head", width: "fill_container", padding: [0, 0, 10, 0] }, [T("Colour", { fontSize: 16, fontWeight: "600" }), Sp(), M("dark", { fontSize: 10.5, fill: "$ink3", width: 140, textGrowth: "fixed-width" }), Fr({ name: "g", width: 12, height: 1 }), M("light", { fontSize: 10.5, fill: "$ink3", width: 140, textGrowth: "fixed-width" })]),
  ...Object.keys(dark).map(tokRow),
]));
const ts = (spec, label, sample, o) => H({ name: "Type " + label, width: "fill_container", gap: 16, padding: [8, 0], stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [M(spec, { fontSize: 10.5, fill: "$ink3", width: 150, textGrowth: "fixed-width" }), T(sample, { ...o })]);
N(kit, V({ name: "Right column", width: "fill_container", gap: 24 }, [
  gIsl({ name: "Type", width: "fill_container", layout: "vertical", padding: [16, 18], gap: 0 }, [
    H({ name: "Head", width: "fill_container", padding: [0, 0, 8, 0] }, [T("Type — Geist + Geist Mono", { fontSize: 16, fontWeight: "600" })]),
    ts("Geist 34 / 600 / -1.2", "display", "What are we designing?", { fontSize: 34, fontWeight: "600", letterSpacing: -1.2 }),
    ts("Geist 20 / 600 / -0.5", "title", "Agents", { fontSize: 20, fontWeight: "600", letterSpacing: -0.5 }),
    ts("Geist 13.5 / 600", "island", "Claude finished", { fontSize: 13.5, fontWeight: "600" }),
    ts("Geist 12.5 / 400", "ui", "Build the order screen", { fontSize: 12.5 }),
    ts("Mono 11.5 / 400", "number", "584   110   390 × 844", { fontFamily: "$mono", fontSize: 11.5 }),
    ts("Mono 10 / caps / +1.2", "caption", "POSITION   LAYOUT   FILL", { fontFamily: "$mono", fontSize: 10, letterSpacing: 1.2, fill: "$ink3" }),
  ]),
  H({ name: "Row", width: "fill_container", gap: 24, alignItems: "start" }, [
    gIsl({ name: "Shape", width: "fill_container", layout: "vertical", padding: [16, 18], gap: 12 }, [
      T("Shape & space", { fontSize: 16, fontWeight: "600" }),
      H({ name: "Radii", gap: 14, alignItems: "end" }, [[10, "island"], [6, "control"], [4, "chip"], [3, "tag"]].map(([r, n]) => V({ name: "R " + n, gap: 6, alignItems: "center" }, [R({ name: "Box", width: 48, height: 48, cornerRadius: r, fill: "$island2", stroke: "$line", strokeWidth: 1 }), M(n + " " + r, { fontSize: 10.5, fill: "$ink2" })]))),
      Wrap("Islands float 10px from the window edge and 8px apart. Rows 26–30px, fields 26px, buttons 28px, command bar 52px. Spacing steps: 2 4 6 8 10 12 14.", 340, { fontSize: 12.5, fill: "$ink2" }),
      Wrap("Shadow: 0 8 24 at 60% black (dark) / 8% ink (light). Edge: 1px $line inside every island.", 340, { fontSize: 12.5, fill: "$ink2" }),
    ]),
    gIsl({ name: "Controls", width: "fill_container", layout: "vertical", padding: [16, 18], gap: 12 }, [
      T("Controls", { fontSize: 16, fontWeight: "600" }),
      H({ name: "Buttons", gap: 6 }, [gPrimary("Export"), gGhost("Share"), gBtn("play", { fill: "$island2" }), gBtn("ellipsis")]),
      H({ name: "Fields", width: "fill_container", gap: 6 }, [H({ name: "F1", width: "fill_container", height: 26, padding: [0, 8], gap: 7, cornerRadius: 5, fill: "$island2" }, [M("W", { fontSize: 10.5, fill: "$ink3" }), M("390", { fontSize: 11.5, fill: "$ink" })]), H({ name: "F2", width: "fill_container", height: 26, padding: [0, 8], gap: 7, cornerRadius: 5, fill: "$island2", stroke: "$accent", strokeWidth: 1 }, [M("H", { fontSize: 10.5, fill: "$ink3" }), M("844", { fontSize: 11.5, fill: "$ink" }), R({ name: "Caret", width: 1, height: 13, fill: "$accent" })])]),
      H({ name: "Bits", gap: 8 }, [gSwitch(true), gSwitch(false), gKbd("⌘K"), gChip("@Order", { fill: "$accentSoft", stroke: undefined, ink: "$accent" }), gChip("opus-5.5"), H({ name: "Tag", padding: [1, 5], cornerRadius: 3, fill: "$agent" }, [M("claude", { fontSize: 9.5, fill: "$onAccent" })])]),
      V({ name: "Rows", width: "fill_container", gap: 2 }, [gItem("Default row", "⌘D", { icon: "frame" }), gItem("Hover row", "⌘D", { icon: "frame", on: true }), H({ name: "Selected row", width: "fill_container", height: 28, padding: [0, 8], gap: 8, cornerRadius: 5, fill: "$accentSoft" }, [Ic("component", { width: 14, height: 14, fill: "$accent" }), T("Selected row", { fontSize: 12.5, fill: "$accent", fontWeight: "600" })]), gItem("Dangerous row", "del", { icon: "trash-2", danger: true })]),
    ]),
  ]),
]));
const comps = byName("Graphite · Components"); Update(comps, { height: 980 });
TakeScreenshot([kit]);
