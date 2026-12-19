const sw = (v, label) => V({ name: "Swatch " + label, gap: 6, alignItems: "center" }, [E({ name: "Dot", width: 30, height: 30, fill: v, stroke: "$line", strokeWidth: 1 }), M(label, { fontSize: 10, fill: "$ink3" })]);
boardA = N(document, V({ name: "A · Citrus warm", x: 0, y: 0, padding: 48, gap: 32, fill: "$board", theme: { dir: "citrus", mode: "dark" }, placeholder: true }, [
  H({ name: "Header", width: 1440, justifyContent: "space_between", alignItems: "end" }, [
    V({ name: "Intro", gap: 10 }, [
      M("DIRECTION A", { fill: "$accent", letterSpacing: 1.5, fontSize: 12 }),
      T("Citrus warm", { fontFamily: "$display", fontSize: 52, fontWeight: "700", letterSpacing: -1.5, lineHeight: 1 }),
      Wrap("Warm off-blacks and ivory type. Lemon shows up only where something is alive: your selection, the agent at work, and the one button that matters.", 560, { fontSize: 16, fill: "$ink2" }),
    ]),
    H({ name: "System", gap: 40, alignItems: "end" }, [
      H({ name: "Palette", gap: 12 }, [sw("$canvas", "canvas"), sw("$island", "island"), sw("$island3", "raised"), sw("$ink", "ink"), sw("$ink2", "ink 2"), sw("$accent", "lemon"), sw("$agent", "agent"), sw("$agent2", "agent 2")]),
      V({ name: "Type", gap: 4 }, [T("Aa", { fontFamily: "$display", fontSize: 44, fontWeight: "600", lineHeight: 1 }), M("Schibsted Grotesk", { fontSize: 11 }), M("Fragment Mono", { fontSize: 11 })]),
    ]),
  ]),
  Fr({ name: "A · Window", width: 1440, height: 900, layout: "none", clip: true, fill: "$canvas", cornerRadius: 16, stroke: "$line2", strokeWidth: 1 }),
]));
winA = byName("A · Window", boardA);
const home = byName("Sample · Torra Home"), menu = byName("Sample · Torra Menu"), order = byName("Sample · Torra Order");
const lab = (t, x, y, o = {}) => N(winA, T(t, { x, y, fontSize: 11, fill: "$frameLabel", ...o }));
lab("Menu", 380, 92); N(winA, { type: "ref", ref: menu, name: "Menu screen", x: 380, y: 110 });
lab("Order", 584, 92, { fill: "$select", fontWeight: "600" }); N(winA, { type: "ref", ref: order, name: "Order screen", x: 584, y: 110 });
lab("Torra — Home", 788, 92); N(winA, { type: "ref", ref: home, name: "Home page", x: 788, y: 110 });
N(winA, R({ name: "Agent shimmer", x: 584, y: 300, width: 180, height: 200, cornerRadius: [0, 0, 14, 14], fill: [{ type: "gradient", gradientType: "linear", rotation: 180, colors: [{ color: "$glowB", position: 0 }, { color: "$agent", position: 1 }] }], opacity: 0.22 }));
N(winA, R({ name: "Selection", x: 583, y: 109, width: 182, height: 392, stroke: "$select", strokeWidth: 1.5, cornerRadius: 1 }));
for (const [x, y] of [[580, 106], [762, 106], [580, 498], [762, 498]]) N(winA, R({ name: "Handle", x, y, width: 7, height: 7, fill: "$canvas", stroke: "$select", strokeWidth: 1.5, cornerRadius: 1 }));
N(winA, H({ name: "Size badge", x: 640, y: 508, padding: [3, 7], cornerRadius: 6, fill: "$select" }, [M("390 × 844", { fontSize: 10, fill: "$onAccent" })]));
const cursor = (x, y, color, ink, who, what) => N(winA, Fr({ name: "Cursor " + who, x, y, layout: "none", width: 260, height: 50 }, [
  Ic("mouse-pointer-2", { x: 0, y: 0, width: 20, height: 20, fill: color }),
  H({ name: "Tag", x: 16, y: 18, padding: [4, 9], gap: 6, cornerRadius: 10, fill: color }, [T(who, { fontSize: 11.5, fontWeight: "700", fill: ink }), T(what, { fontSize: 11.5, fill: ink })]),
]));
cursor(708, 452, "$agent", "$onAccent", "Claude", "placing the pay bar");
cursor(1010, 318, "$agent2", "$onAccent", "Codex", "roasts grid");
N(winA, Fr({ name: "Sticky", x: 380, y: 560, width: 200, padding: 14, cornerRadius: 4, fill: "$warn", layout: "vertical", gap: 6, rotation: 1.5 }, [
  M("NOTE · RITA", { fontSize: 9.5, fill: "$onAccent", letterSpacing: 1 }),
  Wrap("Pay button should say MB Way, everyone here uses it.", 172, { fontSize: 13, fill: "$onAccent", fontWeight: "500" }),
]));
N(winA, H({ name: "Comment pin", x: 760, y: 590, gap: 8, alignItems: "start" }, [
  Fr({ name: "Pin", width: 28, height: 28, cornerRadius: [14, 14, 14, 2], fill: "$ink", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [T("R", { fontSize: 12, fontWeight: "700", fill: "$canvas" })]),
]));
TakeScreenshot([boardA]);
