const board = byName("D · Bold playful"), win = byName("D · Window", board);
const hard = (d = 4) => ({ type: "shadow", shadowType: "outer", offset: { x: d, y: d }, blur: 0, color: "$shadow" });
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 14, stroke: "$line", strokeWidth: 2, effect: hard(), ...o }, kids);
const D = (c, o = {}) => T(c, { fontFamily: "$display", fontWeight: "700", ...o });
const tool = (icon, k, on) => Fr({ name: "Key " + icon, width: 46, height: 46, cornerRadius: 10, layout: "none", fill: on ? "$agent" : "$island2", stroke: on ? "$line" : "$line2", strokeWidth: 2, effect: on ? hard(3) : undefined }, [Ic(icon, { x: 13, y: 13, width: 18, height: 18, fill: on ? "$onAccent" : "$ink" }), M(k, { x: 5, y: 2, fontSize: 9, fill: on ? "$onAccent" : "$ink3" })]);
N(win, isl({ name: "Tool dock", x: 480, y: 822, height: 64, layout: "horizontal", alignItems: "center", padding: [0, 9], gap: 6 }, [
  tool("mouse-pointer-2", "V", true), tool("hand", "H"), tool("frame", "F"), tool("square", "R"), tool("pen-tool", "P"), tool("type", "T"), tool("image", "I"), tool("sticky-note", "N"), tool("message-circle", "C"), tool("globe", "B"),
]));
const pill = (t, fill) => H({ name: "Label " + t, height: 22, padding: [0, 9], cornerRadius: 99, fill, stroke: "$line", strokeWidth: 2 }, [M(t, { fontSize: 10.5, fill: "$onAccent", fontWeight: "700" })]);
const fld = (k, v) => H({ name: "Field " + k, width: "fill_container", height: 34, padding: [0, 10], gap: 8, cornerRadius: 9, fill: "$island2", stroke: "$line2", strokeWidth: 2 }, [M(k, { fontSize: 11, fill: "$ink3" }), M(v, { fontSize: 12.5, fill: "$ink" })]);
const row2 = (a, b) => H({ name: "Row", width: "fill_container", gap: 8 }, [a, b]);
const sec = (label, fill, kids, right) => V({ name: "Section " + label, width: "fill_container", padding: [12, 12], gap: 10, stroke: "$line2", strokeWidth: { top: 2, right: 0, bottom: 0, left: 0 } }, [H({ name: "Head", width: "fill_container" }, [pill(label, fill), Sp(), ...(right ?? [])]), ...kids]);
N(win, isl({ name: "Inspector", x: 1150, y: 84, width: 276, layout: "vertical", clip: true }, [
  H({ name: "Selected", width: "fill_container", padding: [12, 12], gap: 10 }, [Fr({ name: "Kind", width: 36, height: 36, cornerRadius: 10, fill: "$select", stroke: "$line", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("smartphone", { width: 17, height: 17, fill: "$onAccent" })]), V({ name: "Name", gap: 2 }, [D("Order", { fontSize: 15 }), M("FRAME · 390 × 844", { fontSize: 10, fill: "$ink3" })])]),
  sec("FRAME", "$agent", [row2(fld("X", "584"), fld("Y", "110")), row2(fld("W", "390"), fld("H", "844"))]),
  sec("LAYOUT", "$ok", [H({ name: "Dir", width: "fill_container", gap: 6 }, [H({ name: "Down", width: "fill_container", height: 34, cornerRadius: 9, justifyContent: "center", fill: "$ink", stroke: "$line", strokeWidth: 2 }, [Ic("arrow-down", { width: 15, height: 15, fill: "$onAccent" })]), H({ name: "Right", width: "fill_container", height: 34, cornerRadius: 9, justifyContent: "center", stroke: "$line2", strokeWidth: 2 }, [Ic("arrow-right", { width: 15, height: 15, fill: "$ink2" })]), H({ name: "Grid", width: "fill_container", height: 34, cornerRadius: 9, justifyContent: "center", stroke: "$line2", strokeWidth: 2 }, [Ic("layout-grid", { width: 15, height: 15, fill: "$ink2" })])]), row2(fld("GAP", "16"), fld("PAD", "24"))]),
  sec("FILL", "$agent2", [H({ name: "Paint", width: "fill_container", height: 38, padding: [0, 6], gap: 9, cornerRadius: 9, fill: "$island2", stroke: "$line2", strokeWidth: 2 }, [R({ name: "Swatch", width: 26, height: 26, cornerRadius: 7, fill: "$t-paper", stroke: "$line", strokeWidth: 2 }), M("t-paper", { fontSize: 12.5, fill: "$ink" }), Sp(), M("100%", { fontSize: 11, fill: "$ink3" })])], [Ic("plus", { width: 16, height: 16, fill: "$ink" })]),
  V({ name: "Check wrap", width: "fill_container", padding: [0, 12, 12, 12] }, [
    V({ name: "Check", width: "fill_container", padding: 12, gap: 8, cornerRadius: 12, fill: "$accent", stroke: "$line", strokeWidth: 2, effect: hard(3) }, [
      D("2 things to fix", { fontSize: 14, fill: "$onAccent" }),
      Wrap("Pay text is 3.9:1 on blue, and the milk toggle is a tiny 18px tap.", 224, { fontSize: 13, fill: "$onAccent", fontWeight: "600" }),
      H({ name: "Fix it", height: 32, padding: [0, 12], gap: 6, cornerRadius: 9, fill: "$ink", stroke: "$line", strokeWidth: 2 }, [Ic("wand-sparkles", { width: 14, height: 14, fill: "$onAccent" }), T("Fix it for me", { fontSize: 13, fontWeight: "800", fill: "$onAccent" })]),
    ]),
  ]),
]));
N(win, isl({ name: "Zoom", x: 1290, y: 830, height: 48, layout: "horizontal", alignItems: "center", padding: [0, 6], gap: 4 }, [
  H({ name: "Minus", width: 32, height: 32, cornerRadius: 9, justifyContent: "center", stroke: "$line2", strokeWidth: 2 }, [Ic("minus", { width: 15, height: 15, fill: "$ink" })]),
  M("52%", { fontSize: 12.5, fill: "$ink" }),
  H({ name: "Plus", width: 32, height: 32, cornerRadius: 9, justifyContent: "center", stroke: "$line2", strokeWidth: 2 }, [Ic("plus", { width: 15, height: 15, fill: "$ink" })]),
  H({ name: "Map", width: 32, height: 32, cornerRadius: 9, justifyContent: "center", stroke: "$line2", strokeWidth: 2 }, [Ic("map", { width: 15, height: 15, fill: "$ink" })]),
]));
N(win, Fr({ name: "Sticky", x: 404, y: 590, width: 196, padding: 14, cornerRadius: 10, fill: "$warn", stroke: "$line", strokeWidth: 2, effect: hard(4), layout: "vertical", gap: 6, rotation: -2 }, [M("NOTE · RITA", { fontSize: 10, fill: "$onAccent" }), Wrap("Pay button should say MB Way, everyone here uses it.", 166, { fontSize: 13.5, fill: "$onAccent", fontWeight: "700" })]));
Update(board, { placeholder: false });
TakeScreenshot([win]);
