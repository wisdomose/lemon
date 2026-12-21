const board = byName("C · Soft glass"), win = byName("C · Window", board);
const fx = [{ type: "background_blur", radius: 28 }, { type: "shadow", shadowType: "outer", offset: { x: 0, y: 18 }, blur: 48, color: "$shadow" }];
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 24, stroke: "$line", strokeWidth: 1, effect: fx, ...o }, kids);
const btn = (icon, o = {}, io = {}) => H({ name: "Btn " + icon, width: 34, height: 34, cornerRadius: 17, justifyContent: "center", ...o }, [Ic(icon, { width: 16, height: 16, ...io })]);
const round = (name, fill, kid) => Fr({ name, width: 30, height: 30, cornerRadius: 15, fill, stroke: "$canvas", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [kid]);
N(win, isl({ name: "File pill", x: 16, y: 16, height: 48, layout: "horizontal", alignItems: "center", padding: [0, 14, 0, 9], gap: 10, cornerRadius: 24 }, [
  Fr({ name: "Mark", width: 30, height: 30, cornerRadius: 15, fill: "$accent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("citrus", { width: 17, height: 17, fill: "$onAccent" })]),
  T("Torra — coffee app", { fontSize: 14, fontWeight: "700" }), Ic("chevron-down", { width: 14, height: 14, fill: "$ink3" }),
  H({ name: "Page", height: 28, padding: [0, 10], gap: 6, cornerRadius: 14, fill: "$island2" }, [Ic("smartphone", { width: 13, height: 13 }), T("Mobile", { fontSize: 12.5, fill: "$ink2", fontWeight: "600" })]),
]));
N(win, isl({ name: "Share pill", x: 1150, y: 16, width: 274, height: 48, layout: "horizontal", alignItems: "center", padding: [0, 7, 0, 9], gap: 8, cornerRadius: 24 }, [
  H({ name: "Presence", gap: -8 }, [round("Claude", "$agent", Ic("sparkles", { width: 14, height: 14, fill: "$onAccent" })), round("Codex", "$agent2", Ic("terminal", { width: 13, height: 13, fill: "$onAccent" })), round("You", "$island3", T("MA", { fontSize: 10.5, fontWeight: "700" }))]),
  Sp(), btn("play", {}, { fill: "$ink" }),
  H({ name: "Share", height: 34, padding: [0, 16], cornerRadius: 17, fill: "$accent" }, [T("Share", { fontSize: 13.5, fontWeight: "700", fill: "$onAccent" })]),
]));
const lr = (d, icon, label, on, o = {}) => H({ name: "Layer " + label, width: "fill_container", height: 32, padding: [0, 10, 0, 10 + d * 16], gap: 9, cornerRadius: 12, fill: on ? "$accentSoft" : undefined }, [Ic(icon, { width: 14, height: 14, fill: on ? "$accent" : "$ink3" }), T(label, { fontSize: 13, fill: on ? "$accent" : o.dim ? "$ink2" : "$ink", fontWeight: on ? "700" : "500" }), Sp(), ...(o.agent ? [E({ name: "Agent dot", width: 8, height: 8, fill: "$agent" })] : [])]);
N(win, isl({ name: "Layers card", x: 16, y: 76, width: 252, layout: "vertical", padding: [12, 8, 10, 8], gap: 2 }, [
  H({ name: "Head", width: "fill_container", padding: [0, 6, 6, 10] }, [T("Layers", { fontSize: 14, fontWeight: "700" }), Sp(), btn("search", { width: 28, height: 28 }, { width: 14, height: 14 }), btn("chevrons-down-up", { width: 28, height: 28 }, { width: 14, height: 14 })]),
  lr(0, "smartphone", "Menu", false), lr(0, "smartphone", "Order", true), lr(1, "rectangle-horizontal", "Cup", false, { dim: true }), lr(1, "rows-3", "Details", false, { dim: true }), lr(1, "rectangle-horizontal", "Pay bar", false, { agent: true }), lr(0, "monitor", "Torra — Home", false), lr(0, "sticky-note", "Note from Rita", false, { dim: true }),
]));
const tool = (icon, on) => H({ name: "Tool " + icon, width: 38, height: 38, cornerRadius: 19, justifyContent: "center", fill: on ? "$accent" : undefined }, [Ic(icon, { width: 17, height: 17, fill: on ? "$onAccent" : "$ink2" })]);
N(win, isl({ name: "Tool pill", x: 16, y: 392, width: 50, layout: "vertical", alignItems: "center", padding: [6, 0], gap: 3, cornerRadius: 25 }, [tool("mouse-pointer-2", true), tool("hand"), tool("frame"), tool("square"), tool("pen-tool"), tool("type"), tool("image"), tool("sticky-note"), tool("message-circle"), tool("globe")]));
const fld = (k, v) => H({ name: "Field " + k, width: "fill_container", height: 34, padding: [0, 12], gap: 8, cornerRadius: 12, fill: "$island2" }, [T(k, { fontSize: 12, fill: "$ink3", fontWeight: "600" }), T(v, { fontSize: 13, fill: "$ink", fontWeight: "600" })]);
const row2 = (a, b) => H({ name: "Row", width: "fill_container", gap: 8 }, [a, b]);
const sec = (t, kids, right) => V({ name: "Section " + t, width: "fill_container", padding: [6, 4], gap: 8 }, [H({ name: "Title", width: "fill_container", padding: [0, 4] }, [T(t, { fontSize: 13, fontWeight: "700" }), Sp(), ...(right ?? [])]), ...kids]);
N(win, isl({ name: "Properties card", x: 1172, y: 76, width: 252, layout: "vertical", padding: [12, 10], gap: 8 }, [
  H({ name: "Selected", width: "fill_container", padding: [2, 4, 6, 4], gap: 10 }, [Fr({ name: "Thumb", width: 36, height: 36, cornerRadius: 12, fill: "$accentSoft", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("smartphone", { width: 17, height: 17, fill: "$accent" })]), V({ name: "Name", gap: 1 }, [T("Order", { fontSize: 14, fontWeight: "800" }), T("390 × 844 · component", { fontSize: 11.5, fill: "$ink3", fontWeight: "500" })])]),
  sec("Size & place", [row2(fld("W", "390"), fld("H", "844")), row2(fld("X", "584"), fld("Y", "110"))]),
  sec("Layout", [H({ name: "Dir", width: "fill_container", padding: 3, gap: 3, cornerRadius: 14, fill: "$island2" }, [H({ name: "Stack", width: "fill_container", height: 30, cornerRadius: 11, justifyContent: "center", gap: 6, fill: "$island3" }, [Ic("arrow-down", { width: 13, height: 13, fill: "$ink" }), T("Stack", { fontSize: 12.5, fontWeight: "700" })]), H({ name: "Row", width: "fill_container", height: 30, cornerRadius: 11, justifyContent: "center", gap: 6 }, [Ic("arrow-right", { width: 13, height: 13, fill: "$ink3" }), T("Row", { fontSize: 12.5, fill: "$ink2", fontWeight: "600" })])]), row2(fld("Gap", "16"), fld("Pad", "24"))]),
  sec("Colour", [H({ name: "Paint", width: "fill_container", height: 40, padding: [0, 6], gap: 10, cornerRadius: 14, fill: "$island2" }, [R({ name: "Swatch", width: 28, height: 28, cornerRadius: 10, fill: "$t-paper" }), V({ name: "Paint text", gap: 0 }, [T("Paper", { fontSize: 12.5, fontWeight: "700" }), M("t-paper · 100%", { fontSize: 10.5, fill: "$ink3" })])])], [btn("plus", { width: 26, height: 26 }, { width: 13, height: 13 })]),
  H({ name: "Ask about it", width: "fill_container", height: 38, padding: [0, 12], gap: 8, cornerRadius: 14, stroke: "$line", strokeWidth: 1 }, [Ic("sparkles", { width: 14, height: 14, fill: "$accent" }), T("Ask about this frame…", { fontSize: 12.5, fill: "$ink3", fontWeight: "500" })]),
]));
const chip = (state, label) => H({ name: "Step " + label, height: 28, padding: [0, 11, 0, 8], gap: 6, cornerRadius: 14, fill: state === "run" ? "$accentSoft" : "$island2" }, [state === "done" ? Ic("check", { width: 13, height: 13, fill: "$ok" }) : state === "run" ? Ic("loader-circle", { width: 13, height: 13, fill: "$accent" }) : Ic("circle", { width: 13, height: 13, fill: "$ink3" }), T(label, { fontSize: 12, fontWeight: "600", fill: state === "run" ? "$accent" : state === "todo" ? "$ink3" : "$ink2" })]);
N(win, isl({ name: "Composer", x: 420, y: 662, width: 620, layout: "vertical", padding: [16, 16, 12, 16], gap: 12, cornerRadius: 30 }, [
  H({ name: "Agent says", width: "fill_container", gap: 10, alignItems: "start" }, [
    Fr({ name: "Avatar", width: 28, height: 28, cornerRadius: 14, fill: "$agent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("sparkles", { width: 14, height: 14, fill: "$onAccent" })]),
    V({ name: "Say", gap: 8, width: "fill_container" }, [
      Wrap("Menu's done. Building the order screen now: size picker, oat-milk switch, then a big MB Way pay bar like Rita asked.", "fill_container", { fontSize: 13.5, fill: "$ink", fontWeight: "500" }),
      H({ name: "Steps", gap: 6 }, [chip("done", "Colours & type"), chip("done", "Menu"), chip("run", "Order"), chip("todo", "Check")]),
    ]),
    btn("maximize-2", { width: 28, height: 28 }, { width: 14, height: 14, fill: "$ink3" }),
  ]),
  V({ name: "Input", width: "fill_container", padding: [12, 12, 8, 14], gap: 12, cornerRadius: 20, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [
    H({ name: "Typed", gap: 8 }, [H({ name: "Ctx", height: 24, padding: [0, 9], gap: 5, cornerRadius: 12, fill: "$accentSoft" }, [Ic("smartphone", { width: 12, height: 12, fill: "$accent" }), T("Order", { fontSize: 12, fontWeight: "700", fill: "$accent" })]), T("What should we make next?", { fontSize: 15, fill: "$ink3", fontWeight: "500" })]),
    H({ name: "Controls", width: "fill_container", gap: 4 }, [
      btn("plus", { width: 30, height: 30, fill: "$island3" }, { width: 15, height: 15 }),
      H({ name: "Style", height: 30, padding: [0, 11], gap: 6, cornerRadius: 15 }, [Ic("palette", { width: 14, height: 14 }), T("Style", { fontSize: 12.5, fill: "$ink2", fontWeight: "600" })]),
      H({ name: "Agents", height: 30, padding: [0, 11], gap: 6, cornerRadius: 15 }, [Ic("users", { width: 14, height: 14 }), T("2 agents", { fontSize: 12.5, fill: "$ink2", fontWeight: "600" })]),
      Sp(),
      H({ name: "Model", height: 30, padding: [0, 11], gap: 5, cornerRadius: 15 }, [T("Opus 5.5", { fontSize: 12.5, fill: "$ink2", fontWeight: "600" }), Ic("chevron-down", { width: 13, height: 13, fill: "$ink3" })]),
      Fr({ name: "Send", width: 36, height: 36, cornerRadius: 18, fill: "$accent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("arrow-up", { width: 17, height: 17, fill: "$onAccent" })]),
    ]),
  ]),
]));
N(win, isl({ name: "Zoom pill", x: 1288, y: 844, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 5], gap: 2, cornerRadius: 20 }, [btn("minus", { width: 30, height: 30 }, { width: 14, height: 14 }), T("52%", { fontSize: 12.5, fontWeight: "700" }), btn("plus", { width: 30, height: 30 }, { width: 14, height: 14 }), btn("map", { width: 30, height: 30 }, { width: 14, height: 14 })]));
Update(board, { placeholder: false });
TakeScreenshot([win]);
