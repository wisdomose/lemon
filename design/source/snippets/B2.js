const board = byName("B · Graphite pro"), win = byName("B · Window", board);
const sh = { type: "shadow", shadowType: "outer", offset: { x: 0, y: 8 }, blur: 24, color: "$shadow" };
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 10, stroke: "$line", strokeWidth: 1, effect: sh, ...o }, kids);
const btn = (icon, o = {}, io = {}) => H({ name: "Btn " + icon, width: 28, height: 28, cornerRadius: 6, justifyContent: "center", ...o }, [Ic(icon, { width: 15, height: 15, ...io })]);
const cap = (t) => M(t, { fontSize: 10, fill: "$ink3", letterSpacing: 1.2 });
N(win, isl({ name: "Top left", x: 10, y: 10, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 12, 0, 8], gap: 8 }, [
  Fr({ name: "Mark", width: 24, height: 24, cornerRadius: 6, fill: "$ink", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("citrus", { width: 15, height: 15, fill: "$canvas" })]),
  T("Lemon", { fontSize: 13.5, fontWeight: "600" }), Ic("chevron-down", { width: 12, height: 12, fill: "$ink3" }),
  Div({ height: 18 }),
  T("Torra", { fontSize: 13, fill: "$ink2" }), T("/", { fontSize: 13, fill: "$ink3" }), T("Coffee app", { fontSize: 13, fontWeight: "600" }), M("saved", { fontSize: 10.5, fill: "$ink3" }),
]));
const mode = (icon, label, on) => H({ name: "Mode " + label, height: 30, padding: [0, 12], gap: 7, cornerRadius: 6, fill: on ? "$island3" : undefined }, [Ic(icon, { width: 14, height: 14, fill: on ? "$ink" : "$ink3" }), T(label, { fontSize: 12.5, fontWeight: on ? "600" : "400", fill: on ? "$ink" : "$ink2" })]);
N(win, isl({ name: "Modes", x: 586, y: 10, height: 40, layout: "horizontal", alignItems: "center", padding: 5, gap: 2 }, [mode("pen-tool", "Design", true), mode("play", "Prototype"), mode("code-xml", "Code")]));
const av = (name, fill, k) => Fr({ name, width: 24, height: 24, cornerRadius: 6, fill, stroke: "$island", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [k]);
N(win, isl({ name: "Top right", x: 1140, y: 10, width: 290, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 6, 0, 10], gap: 8 }, [
  H({ name: "Presence", gap: -4 }, [av("Claude", "$agent", Ic("sparkles", { width: 12, height: 12, fill: "$onAccent" })), av("Codex", "$agent2", Ic("terminal", { width: 12, height: 12, fill: "$onAccent" })), av("You", "$island3", T("MA", { fontSize: 9.5, fontWeight: "700" }))]),
  M("52%", { fontSize: 11.5, fill: "$ink2" }), Sp(),
  btn("play", {}, { fill: "$ink" }),
  H({ name: "Share", height: 28, padding: [0, 12], cornerRadius: 6, stroke: "$line", strokeWidth: 1, fill: "$island2" }, [T("Share", { fontSize: 12.5, fontWeight: "600" })]),
  H({ name: "Export", height: 28, padding: [0, 12], cornerRadius: 6, fill: "$accent" }, [T("Export", { fontSize: 12.5, fontWeight: "600", fill: "$onAccent" })]),
]));
const tool = (icon, on) => H({ name: "Tool " + icon, width: 32, height: 32, cornerRadius: 6, justifyContent: "center", fill: on ? "$accentSoft" : undefined }, [Ic(icon, { width: 16, height: 16, fill: on ? "$accent" : "$ink2" })]);
const sep = () => R({ name: "Sep", width: 20, height: 1, fill: "$line" });
N(win, isl({ name: "Tool rail", x: 10, y: 60, width: 40, layout: "vertical", alignItems: "center", padding: [4, 0], gap: 2 }, [tool("mouse-pointer-2", true), tool("hand"), sep(), tool("frame"), tool("square"), tool("pen-tool"), tool("type"), tool("image"), sep(), tool("sticky-note"), tool("message-circle"), tool("globe"), sep(), tool("command")]));
const lrow = (depth, kind, label, o = {}) => H({ name: "Row " + label, width: "fill_container", height: 26, padding: [0, 8, 0, 8 + depth * 14], gap: 6, cornerRadius: 5, fill: o.on ? "$accentSoft" : undefined }, [
  Ic(o.open === undefined ? "dot" : o.open ? "chevron-down" : "chevron-right", { width: 11, height: 11, fill: o.open === undefined ? "$canvas" : "$ink3" }),
  Ic(kind, { width: 13, height: 13, fill: o.on ? "$accent" : kind === "component" ? "$accent" : "$ink3" }),
  T(label, { fontSize: 12.5, fill: o.on ? "$accent" : o.dim ? "$ink2" : "$ink", fontWeight: o.on ? "600" : "400" }),
  Sp(),
  ...(o.agent ? [H({ name: "Agent here", padding: [1, 5], gap: 4, cornerRadius: 3, fill: "$agent" }, [M("claude", { fontSize: 9.5, fill: "$onAccent" })])] : []),
  ...(o.eye ? [Ic("eye", { width: 12, height: 12, fill: "$ink3" })] : []),
]);
N(win, isl({ name: "Layers", x: 58, y: 60, width: 256, height: 830, layout: "vertical", clip: true }, [
  H({ name: "Layers head", width: "fill_container", padding: [6, 6, 6, 12], gap: 2 }, [T("Layers", { fontSize: 12.5, fontWeight: "600" }), Sp(), btn("search"), btn("list-filter")]),
  V({ name: "Pages", width: "fill_container", padding: [2, 6, 8, 6], gap: 0 }, [
    H({ name: "Pages cap", padding: [4, 6] }, [cap("PAGES")]),
    H({ name: "Page Mobile", width: "fill_container", height: 26, padding: [0, 8], gap: 7, cornerRadius: 5, fill: "$island2" }, [Ic("file", { width: 13, height: 13, fill: "$ink2" }), T("Mobile", { fontSize: 12.5, fontWeight: "600" }), Sp(), M("3", { fontSize: 10.5, fill: "$ink3" })]),
    H({ name: "Page Web", width: "fill_container", height: 26, padding: [0, 8], gap: 7, cornerRadius: 5 }, [Ic("file", { width: 13, height: 13, fill: "$ink3" }), T("Web", { fontSize: 12.5, fill: "$ink2" }), Sp(), M("1", { fontSize: 10.5, fill: "$ink3" })]),
  ]),
  HLine(),
  V({ name: "Tree", width: "fill_container", padding: [4, 6], gap: 0 }, [
    H({ name: "Layers cap", padding: [4, 6] }, [cap("LAYERS")]),
    lrow(0, "frame", "Menu", { open: false }),
    lrow(0, "component", "Order", { open: true, on: true }),
    lrow(1, "frame", "Status bar", { open: false, dim: true }),
    lrow(1, "frame", "Cup", { open: false, dim: true }),
    lrow(1, "frame", "Details", { open: true }),
    lrow(2, "type", "Flat white", {}),
    lrow(2, "type", "Double ristretto, silky…", { dim: true }),
    lrow(2, "frame", "Sizes", { open: false, dim: true }),
    lrow(2, "frame", "Milk", { open: false, dim: true, eye: true }),
    lrow(1, "frame", "Grow", { open: undefined, dim: true }),
    lrow(1, "frame", "Pay bar", { open: false, agent: true }),
    lrow(0, "frame", "Torra — Home", { open: false }),
    lrow(0, "sticky-note", "Note · Rita", { dim: true }),
  ]),
  Fr({ name: "Grow", width: "fill_container", height: "fill_container" }),
  H({ name: "Tokens foot", width: "fill_container", padding: [10, 12], gap: 8, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [Ic("braces", { width: 13, height: 13, fill: "$ink3" }), M("38 variables · 2 themes", { fontSize: 11, fill: "$ink2" }), Sp(), Ic("chevron-right", { width: 12, height: 12, fill: "$ink3" })]),
]));
TakeScreenshot([win]);
