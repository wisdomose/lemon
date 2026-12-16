boardA = byName("A · Citrus warm"); winA = byName("A · Window", boardA);
fixCursors(winA);
for (const id of Get(boardA, (n) => (n.name && n.name.startsWith("Swatch ") ? n.id : undefined), { depth: 4 })) { const lab = Get(id, { depth: 1 }).children[1].id; Update(lab, { fill: "$ink2" }); }
const sh = { type: "shadow", shadowType: "outer", offset: { x: 0, y: 12 }, blur: 32, color: "$shadow" };
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 18, stroke: "$line", strokeWidth: 1, effect: sh, ...o }, kids);
const btn = (icon, o = {}, io = {}) => H({ name: "Btn " + icon, width: 32, height: 32, cornerRadius: 10, justifyContent: "center", ...o }, [Ic(icon, io)]);
N(winA, isl({ name: "Top left", x: 12, y: 12, height: 48, layout: "horizontal", alignItems: "center", padding: [0, 8, 0, 10], gap: 6, cornerRadius: 16 }, [
  H({ name: "Logo", gap: 8, padding: [0, 6, 0, 0] }, [Fr({ name: "Mark", width: 26, height: 26, cornerRadius: 8, fill: "$accent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("citrus", { width: 16, height: 16, fill: "$onAccent" })]), T("lemon", { fontSize: 16, fontWeight: "700", letterSpacing: -0.4 })]),
  Div(),
  btn("house"),
  H({ name: "Tab active", height: 34, padding: [0, 10, 0, 12], gap: 8, cornerRadius: 10, fill: "$island3" }, [T("Torra — coffee app", { fontSize: 13, fontWeight: "600" }), E({ name: "Edited", width: 6, height: 6, fill: "$accent" })]),
  H({ name: "Tab", height: 34, padding: [0, 12], cornerRadius: 10 }, [T("Pitch deck", { fontSize: 13, fill: "$ink2" })]),
  btn("plus"),
]));
N(winA, isl({ name: "Top right", x: 1078, y: 12, width: 350, height: 48, layout: "horizontal", alignItems: "center", padding: [0, 7, 0, 10], gap: 8, cornerRadius: 16 }, [
  H({ name: "Presence", gap: -6 }, [
    Fr({ name: "Claude", width: 28, height: 28, cornerRadius: 14, fill: "$agent", stroke: "$island", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("sparkles", { width: 14, height: 14, fill: "$onAccent" })]),
    Fr({ name: "Codex", width: 28, height: 28, cornerRadius: 14, fill: "$agent2", stroke: "$island", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("terminal", { width: 13, height: 13, fill: "$onAccent" })]),
    Fr({ name: "You", width: 28, height: 28, cornerRadius: 14, fill: "$island3", stroke: "$island", strokeWidth: 2, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [T("MA", { fontSize: 10.5, fontWeight: "700" })]),
  ]),
  T("2 agents working", { fontSize: 12.5, fill: "$ink2" }),
  Sp(),
  btn("play", {}, { fill: "$ink" }),
  H({ name: "Share", height: 34, padding: [0, 14], gap: 6, cornerRadius: 11, fill: "$accent" }, [Ic("arrow-up-right", { width: 14, height: 14, fill: "$onAccent" }), T("Share", { fontSize: 13, fontWeight: "700", fill: "$onAccent" })]),
]));
const step = (state, label, time) => H({ name: "Step " + label, width: "fill_container", padding: [8, 12], gap: 10 }, [
  state === "done" ? Ic("circle-check", { width: 15, height: 15, fill: "$ok" }) : state === "run" ? Ic("loader-circle", { width: 15, height: 15, fill: "$accent" }) : Ic("circle-dashed", { width: 15, height: 15, fill: "$ink3" }),
  T(label, { fontSize: 12.5, fill: state === "todo" ? "$ink3" : "$ink", fontWeight: state === "run" ? "600" : "400" }),
  Sp(),
  M(time, { fontSize: 10.5, fill: state === "run" ? "$accent" : "$ink3" }),
]);
N(winA, isl({ name: "Left panel", x: 12, y: 72, width: 336, height: 816, layout: "vertical", clip: true }, [
  H({ name: "Panel head", width: "fill_container", padding: [10, 10, 10, 10], gap: 4 }, [
    H({ name: "Tabs", padding: 3, gap: 2, cornerRadius: 11, fill: "$island2" }, [
      H({ name: "Agent tab", height: 28, padding: [0, 10], gap: 6, cornerRadius: 8, fill: "$island3" }, [Ic("sparkles", { width: 14, height: 14, fill: "$accent" }), T("Agent", { fontSize: 12.5, fontWeight: "600" })]),
      H({ name: "Layers tab", height: 28, padding: [0, 10], gap: 6, cornerRadius: 8 }, [Ic("layers", { width: 14, height: 14 }), T("Layers", { fontSize: 12.5, fill: "$ink2" })]),
      H({ name: "Assets tab", height: 28, padding: [0, 10], gap: 6, cornerRadius: 8 }, [Ic("shapes", { width: 14, height: 14 }), T("Assets", { fontSize: 12.5, fill: "$ink2" })]),
    ]),
    Sp(), btn("history"), btn("square-pen"),
  ]),
  HLine(),
  V({ name: "Conversation", width: "fill_container", height: "fill_container", padding: [16, 14], gap: 16 }, [
    H({ name: "You said", width: "fill_container", justifyContent: "end" }, [
      V({ name: "Bubble", padding: [10, 13], gap: 8, cornerRadius: [16, 16, 4, 16], fill: "$island3", width: 256 }, [
        Wrap("A coffee ordering app for Torra, a roaster in Lisbon. Warm, confident, quick to order from.", 230, { fontSize: 13 }),
        H({ name: "Attachment", padding: [3, 8], gap: 5, cornerRadius: 7, fill: "$island2" }, [Ic("file-text", { width: 12, height: 12 }), T("torra-brand.pdf", { fontSize: 11.5, fill: "$ink2" })]),
      ]),
    ]),
    H({ name: "Agent head", gap: 9 }, [
      Fr({ name: "Avatar", width: 24, height: 24, cornerRadius: 8, fill: "$agent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("sparkles", { width: 13, height: 13, fill: "$onAccent" })]),
      T("Claude", { fontSize: 13, fontWeight: "700" }), M("Opus 5.5 · 1m 12s", { fontSize: 10.5, fill: "$ink3" }),
    ]),
    Wrap("Going with Lisbon light: azulejo blue, a sunny yellow, and a serif for the big moments. Menu first, then ordering.", 300, { fontSize: 13, fill: "$ink2" }),
    V({ name: "Steps", width: "fill_container", padding: [4, 0], cornerRadius: 14, fill: "$island2" }, [
      step("done", "Set up colours and type", "0:08"),
      step("done", "Build the menu screen", "0:31"),
      step("run", "Build the order screen", "running"),
      step("todo", "Check contrast and spacing", ""),
    ]),
    H({ name: "Live", gap: 8, padding: [0, 2] }, [E({ name: "Pulse", width: 7, height: 7, fill: "$agent" }), T("Placing the pay bar…", { fontSize: 12.5, fill: "$ink2", fontStyle: "italic" })]),
  ]),
  V({ name: "Composer", width: "fill_container", padding: 10 }, [
    V({ name: "Prompt", width: "fill_container", padding: [10, 10, 8, 12], gap: 10, cornerRadius: 16, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [
      H({ name: "Context", gap: 6 }, [H({ name: "Chip", padding: [3, 8], gap: 5, cornerRadius: 8, fill: "$accentSoft" }, [Ic("smartphone", { width: 12, height: 12, fill: "$accent" }), T("Order", { fontSize: 11.5, fontWeight: "600", fill: "$accent" })]), T("selected", { fontSize: 11.5, fill: "$ink3" })]),
      T("Ask for a change, or @ a layer…", { fontSize: 13.5, fill: "$ink3" }),
      H({ name: "Footer", width: "fill_container", gap: 2 }, [
        btn("plus", { width: 28, height: 28, cornerRadius: 9 }), btn("palette", { width: 28, height: 28, cornerRadius: 9 }),
        Sp(),
        H({ name: "Agents", height: 28, padding: [0, 8], gap: 5, cornerRadius: 9 }, [Ic("users", { width: 13, height: 13 }), M("×2", { fontSize: 11 })]),
        H({ name: "Model", height: 28, padding: [0, 8], gap: 4, cornerRadius: 9 }, [T("Opus 5.5", { fontSize: 12, fill: "$ink2" }), Ic("chevron-down", { width: 12, height: 12, fill: "$ink3" })]),
        Fr({ name: "Send", width: 30, height: 30, cornerRadius: 15, fill: "$accent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("arrow-up", { width: 15, height: 15, fill: "$onAccent" })]),
      ]),
    ]),
  ]),
]));
TakeScreenshot([winA]);
