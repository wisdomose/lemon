const { board, win } = scaffold({ name: "D · Bold playful", win: "D · Window", dir: "bold", x: 4920, kicker: "DIRECTION D", title: "Bold playful", titleSize: 44, titleWeight: "800", titleTrack: -1, accentName: "tomato",
  desc: "Chunky outlines, hard shadows, sticker colours. Every state has its own colour, tools feel like keys you press, and the agent's steps read like a to-do list.", fonts: ["Gabarito · Unbounded", "Space Mono"] });
Update(win, { theme: { dir: "bold", mode: "dark" } });
canvasContent(win, [372, 112], { handle: 8, handleFill: "$select", handleR: 2, badgeR: 6, tagR: 8, tagStroke: "$line", selW: 2.5 });
const hard = (d = 4) => ({ type: "shadow", shadowType: "outer", offset: { x: d, y: d }, blur: 0, color: "$shadow" });
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 14, stroke: "$line", strokeWidth: 2, effect: hard(), ...o }, kids);
const key = (icon, o = {}, io = {}) => H({ name: "Key " + icon, width: 36, height: 36, cornerRadius: 10, justifyContent: "center", stroke: "$line2", strokeWidth: 2, ...o }, [Ic(icon, { width: 17, height: 17, fill: "$ink", ...io })]);
const D = (c, o = {}) => T(c, { fontFamily: "$display", fontWeight: "700", ...o });
N(win, isl({ name: "Top bar", x: 14, y: 14, height: 56, layout: "horizontal", alignItems: "center", padding: [0, 10, 0, 10], gap: 8 }, [
  Fr({ name: "Mark", width: 36, height: 36, cornerRadius: 10, fill: "$agent", stroke: "$line", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("citrus", { width: 20, height: 20, fill: "$onAccent" })]),
  D("lemon", { fontSize: 17, fontWeight: "800", letterSpacing: -0.6 }),
  Fr({ name: "Gap", width: 6, height: 1 }),
  H({ name: "Tab active", height: 36, padding: [0, 14], gap: 8, cornerRadius: 10, fill: "$ink", stroke: "$line", strokeWidth: 2 }, [T("Torra — coffee app", { fontSize: 14, fontWeight: "700", fill: "$onAccent" }), E({ name: "Edited", width: 8, height: 8, fill: "$accent" })]),
  H({ name: "Tab", height: 36, padding: [0, 14], cornerRadius: 10, stroke: "$line2", strokeWidth: 2 }, [T("Pitch deck", { fontSize: 14, fontWeight: "600", fill: "$ink2" })]),
  key("plus"),
]));
const sq = (name, fill, kid) => Fr({ name, width: 34, height: 34, cornerRadius: 9, fill, stroke: "$line", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [kid]);
N(win, isl({ name: "Top right", x: 1078, y: 14, width: 348, height: 56, layout: "horizontal", alignItems: "center", padding: [0, 10], gap: 6 }, [
  sq("Claude", "$agent", Ic("sparkles", { width: 16, height: 16, fill: "$onAccent" })), sq("Codex", "$agent2", Ic("terminal", { width: 15, height: 15, fill: "$onAccent" })), sq("You", "$select", T("MA", { fontSize: 11, fontWeight: "800", fill: "$onAccent" })),
  Sp(), key("play"),
  H({ name: "Share", height: 38, padding: [0, 16], gap: 7, cornerRadius: 10, fill: "$accent", stroke: "$line", strokeWidth: 2, effect: hard(3) }, [D("Share", { fontSize: 13, fill: "$onAccent" }), Ic("arrow-up-right", { width: 15, height: 15, fill: "$onAccent" })]),
]));
const tabp = (label, on) => H({ name: label + " tab", height: 34, padding: [0, 14], cornerRadius: 99, fill: on ? "$agent" : undefined, stroke: on ? "$line" : "$line2", strokeWidth: 2 }, [T(label, { fontSize: 13.5, fontWeight: "700", fill: on ? "$onAccent" : "$ink2" })]);
const step = (state, label) => H({ name: "Step " + label, width: "fill_container", height: 38, padding: [0, 12], gap: 10, cornerRadius: 10, stroke: state === "todo" ? "$line2" : "$line", strokeWidth: 2, fill: state === "done" ? "$ok" : state === "run" ? "$agent" : undefined }, [
  Ic(state === "done" ? "check" : state === "run" ? "loader" : "circle", { width: 16, height: 16, fill: state === "todo" ? "$ink3" : "$onAccent" }),
  T(label, { fontSize: 13.5, fontWeight: "700", fill: state === "todo" ? "$ink2" : "$onAccent", strikethrough: state === "done" }),
  Sp(), ...(state === "run" ? [M("NOW", { fontSize: 10, fill: "$onAccent" })] : []),
]);
N(win, isl({ name: "Agent panel", x: 14, y: 84, width: 336, height: 800, layout: "vertical", clip: true }, [
  H({ name: "Head", width: "fill_container", padding: [12, 12], gap: 6 }, [tabp("Agent", true), tabp("Layers"), tabp("Assets"), Sp(), key("history", { width: 34, height: 34 })]),
  R({ name: "Rule", width: "fill_container", height: 2, fill: "$line2" }),
  V({ name: "Chat", width: "fill_container", height: "fill_container", padding: [16, 14], gap: 14 }, [
    H({ name: "You", width: "fill_container", justifyContent: "end" }, [V({ name: "Bubble", padding: [11, 14], cornerRadius: [16, 16, 4, 16], fill: "$ink", stroke: "$line", strokeWidth: 2, width: 258 }, [Wrap("Coffee ordering app for Torra in Lisbon. Warm, confident, quick to order!", 226, { fontSize: 14, fill: "$onAccent", fontWeight: "600" })])]),
    H({ name: "Agent head", gap: 9 }, [sq("Avatar", "$agent", Ic("sparkles", { width: 15, height: 15, fill: "$onAccent" })), D("Claude", { fontSize: 13 }), M("opus 5.5", { fontSize: 10.5, fill: "$ink3" })]),
    Wrap("On it. Lisbon light: azulejo blue, sunny yellow, a serif for the big moments. Here's the plan:", 300, { fontSize: 14, fill: "$ink2", fontWeight: "500" }),
    step("done", "Colours and type"), step("done", "Menu screen"), step("run", "Order screen"), step("todo", "Check contrast"),
  ]),
  V({ name: "Composer", width: "fill_container", padding: 12 }, [
    V({ name: "Box", width: "fill_container", padding: [12, 10, 10, 12], gap: 12, cornerRadius: 14, fill: "$island2", stroke: "$line", strokeWidth: 2 }, [
      H({ name: "Ctx", gap: 6 }, [H({ name: "Chip", height: 26, padding: [0, 9], gap: 5, cornerRadius: 8, fill: "$select", stroke: "$line", strokeWidth: 2 }, [Ic("smartphone", { width: 13, height: 13, fill: "$onAccent" }), T("Order", { fontSize: 12.5, fontWeight: "800", fill: "$onAccent" })])]),
      T("Tell Lemon what to make…", { fontSize: 14.5, fill: "$ink3", fontWeight: "500" }),
      H({ name: "Foot", width: "fill_container", gap: 6 }, [key("plus", { width: 32, height: 32 }), key("palette", { width: 32, height: 32 }), Sp(), H({ name: "Model", height: 32, padding: [0, 10], gap: 5, cornerRadius: 9, stroke: "$line2", strokeWidth: 2 }, [M("OPUS 5.5", { fontSize: 11, fill: "$ink" }), Ic("chevron-down", { width: 13, height: 13, fill: "$ink2" })]),
        Fr({ name: "Send", width: 40, height: 40, cornerRadius: 11, fill: "$accent", stroke: "$line", strokeWidth: 2, effect: hard(3), layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("arrow-up", { width: 19, height: 19, fill: "$onAccent" })])]),
    ]),
  ]),
]));
TakeScreenshot([win]);
