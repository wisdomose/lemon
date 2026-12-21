boardA = byName("A · Citrus warm"); winA = byName("A · Window", boardA);
for (const id of Get(winA, (n) => (n.type === "text" && n.content === "" ? n.id : undefined), { depth: 99 })) Delete(id);
const sh = { type: "shadow", shadowType: "outer", offset: { x: 0, y: 12 }, blur: 32, color: "$shadow" };
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 18, stroke: "$line", strokeWidth: 1, effect: sh, ...o }, kids);
const btn = (icon, o = {}, io = {}) => H({ name: "Btn " + icon, width: 32, height: 32, cornerRadius: 10, justifyContent: "center", ...o }, [Ic(icon, io)]);
const field = (k, v, o = {}) => H({ name: "Field " + k, width: "fill_container", height: 30, padding: [0, 9], gap: 8, cornerRadius: 9, fill: "$island2", ...o }, [M(k, { fontSize: 11, fill: "$ink3" }), M(v, { fontSize: 12, fill: "$ink" })]);
const section = (title, right, kids) => V({ name: "Section " + title, width: "fill_container", padding: [14, 14], gap: 10, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [
  H({ name: "Title row", width: "fill_container" }, [T(title, { fontSize: 12.5, fontWeight: "700" }), Sp(), ...(right ?? [])]),
  ...kids,
]);
const row2 = (a, b) => H({ name: "Row", width: "fill_container", gap: 8 }, [a, b]);
const seg = (icons, on) => H({ name: "Segmented", width: "fill_container", padding: 3, gap: 2, cornerRadius: 10, fill: "$island2" }, icons.map((ic, i) => H({ name: "Seg " + ic, width: "fill_container", height: 26, cornerRadius: 7, justifyContent: "center", fill: i === on ? "$island3" : undefined }, [Ic(ic, { width: 14, height: 14, fill: i === on ? "$ink" : "$ink3" })])));
const paint = (sw, name, pct) => H({ name: "Paint " + name, width: "fill_container", height: 30, padding: [0, 6, 0, 6], gap: 8, cornerRadius: 9, fill: "$island2" }, [R({ name: "Swatch", width: 18, height: 18, cornerRadius: 5, fill: sw, stroke: "$line", strokeWidth: 1 }), M(name, { fontSize: 12, fill: "$ink" }), Sp(), M(pct, { fontSize: 11, fill: "$ink3" }), Ic("eye", { width: 13, height: 13, fill: "$ink3" })]);
N(winA, isl({ name: "Properties", x: 1148, y: 72, width: 280, layout: "vertical", clip: true }, [
  H({ name: "Selection head", width: "fill_container", padding: [12, 12, 12, 14], gap: 10 }, [
    Fr({ name: "Kind", width: 30, height: 30, cornerRadius: 9, fill: "$accentSoft", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("smartphone", { width: 15, height: 15, fill: "$accent" })]),
    V({ name: "Names", gap: 1 }, [T("Order", { fontSize: 13.5, fontWeight: "700" }), M("Frame · component", { fontSize: 10.5, fill: "$ink3" })]),
    Sp(), btn("code-xml"), btn("ellipsis"),
  ]),
  H({ name: "Panel tabs", width: "fill_container", padding: [0, 12, 12, 12] }, [
    H({ name: "Tabs", width: "fill_container", padding: 3, gap: 2, cornerRadius: 11, fill: "$island2" }, [
      H({ name: "Design", width: "fill_container", height: 28, cornerRadius: 8, justifyContent: "center", fill: "$island3" }, [T("Design", { fontSize: 12.5, fontWeight: "600" })]),
      H({ name: "Prototype", width: "fill_container", height: 28, cornerRadius: 8, justifyContent: "center" }, [T("Prototype", { fontSize: 12.5, fill: "$ink2" })]),
      H({ name: "Export", width: "fill_container", height: 28, cornerRadius: 8, justifyContent: "center" }, [T("Export", { fontSize: 12.5, fill: "$ink2" })]),
    ]),
  ]),
  section("Frame", [M("iPhone 16", { fontSize: 11, fill: "$ink3" })], [row2(field("X", "584"), field("Y", "110")), row2(field("W", "390"), field("H", "844")), row2(field("↻", "0°"), field("◜", "32"))]),
  section("Auto layout", [btn("minus", { width: 22, height: 22, cornerRadius: 6 }, { width: 13, height: 13 })], [seg(["arrow-down", "arrow-right", "layout-grid"], 0), row2(field("Gap", "16"), field("Pad", "24 · 20"))]),
  section("Fill", [btn("plus", { width: 22, height: 22, cornerRadius: 6 }, { width: 13, height: 13 })], [paint("$t-paper", "t-paper", "100%")]),
  section("Stroke", [btn("plus", { width: 22, height: 22, cornerRadius: 6 }, { width: 13, height: 13 })], [paint("$t-line", "t-line", "0.5")]),
  V({ name: "Check", width: "fill_container", padding: [0, 12, 12, 12] }, [
    V({ name: "Check card", width: "fill_container", padding: 12, gap: 8, cornerRadius: 14, fill: "$accentSoft" }, [
      H({ name: "Check head", gap: 7 }, [Ic("scan-eye", { width: 14, height: 14, fill: "$accent" }), T("Lemon found 2 things", { fontSize: 12.5, fontWeight: "700", fill: "$accent" })]),
      Wrap("Pay text is 3.9:1 on blue. The milk toggle is 18px, under a thumb's reach.", 230, { fontSize: 12, fill: "$ink" }),
      H({ name: "Fix", height: 28, padding: [0, 10], gap: 6, cornerRadius: 9, fill: "$accent" }, [Ic("wand-sparkles", { width: 13, height: 13, fill: "$onAccent" }), T("Fix with agent", { fontSize: 12, fontWeight: "700", fill: "$onAccent" })]),
    ]),
  ]),
]));
const tool = (icon, on, key) => H({ name: "Tool " + icon, width: 40, height: 40, cornerRadius: 12, justifyContent: "center", fill: on ? "$accentSoft" : undefined }, [Ic(icon, { width: 18, height: 18, fill: on ? "$accent" : "$ink2" })]);
N(winA, isl({ name: "Tool dock", x: 512, y: 832, height: 56, layout: "horizontal", alignItems: "center", padding: [0, 8], gap: 2 }, [
  tool("mouse-pointer-2", true), tool("hand"), Div({ height: 24, fill: "$line2" }), tool("frame"), tool("square"), tool("pen-tool"), tool("type"), tool("image"), Div({ height: 24, fill: "$line2" }), tool("sticky-note"), tool("message-circle"), tool("globe"),
  Div({ height: 24, fill: "$line2" }),
  H({ name: "Command", height: 40, padding: [0, 10], gap: 6, cornerRadius: 12 }, [Ic("command", { width: 15, height: 15 }), M("K", { fontSize: 12, fill: "$ink2" })]),
]));
N(winA, isl({ name: "Zoom", x: 1290, y: 840, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 4], gap: 2, cornerRadius: 14 }, [btn("minus", { width: 30, height: 30 }, { width: 14, height: 14 }), M("52%", { fontSize: 12, fill: "$ink" }), btn("plus", { width: 30, height: 30 }, { width: 14, height: 14 }), Div({ height: 18 }), btn("map", { width: 30, height: 30 }, { width: 14, height: 14 })]));
Update(boardA, { placeholder: false });
TakeScreenshot([winA]);
