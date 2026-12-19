const idle = byName("Agent — idle, composing");
for (const [a, b] of [["Chip ◐ style", "style"], ["Chip ⌕ web page", "web page"]]) { const c = byName(a, idle); const t = Get(c, { depth: 1 }).children[0].id; Update(t, { content: b === "style" ? "~ style" : "↗ web page" }); }
const fin = byName("Agent — finished");
const L = inst(fin, "Layers"), I = inst(fin, "Inspector");
Update(L + "/" + childId("Layers", "Agent here"), { enabled: false });
Update(I + "/" + childId("Inspector", "Issue 1"), { enabled: false });
Update(I + "/" + childId("Inspector", "Issue 2"), { enabled: false });
const capRow = Get(childId("Inspector", "Section CHECK"), { depth: 2 }).children[0];
Update(I + "/" + capRow.children[2].id, { content: "all clear", fill: "$ok" });
const th = gScreen({ name: "Agent — thread open", x: 3080, y: 1100, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers", "Inspector"] });
const you = (t) => H({ name: "You", width: "fill_container", justifyContent: "end" }, [V({ name: "Bubble", width: 400, padding: [9, 12], gap: 8, cornerRadius: 8, fill: "$island3" }, [Wrap(t, 376, { fontSize: 13 }), H({ name: "Att", padding: [2, 7], gap: 5, cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [Ic("file-text", { width: 12, height: 12 }), M("torra-brand.pdf", { fontSize: 10.5, fill: "$ink2" })])])]);
const stepHead = (state, t, time, open) => H({ name: "Step head " + t, width: "fill_container", height: 30, padding: [0, 10], gap: 8 }, [
  state === "done" ? Ic("circle-check", { width: 14, height: 14, fill: "$ok" }) : Ic("loader-circle", { width: 14, height: 14, fill: "$agent" }),
  M("execute", { fontSize: 11, fill: "$ink3" }), T(t, { fontSize: 12.5, fontWeight: state === "run" ? "600" : "400" }), Sp(), M(time, { fontSize: 10.5, fill: "$ink3" }), Ic(open ? "chevron-down" : "chevron-right", { width: 13, height: 13, fill: "$ink3" })]);
const code = (lines, live) => V({ name: "Code", width: "fill_container", padding: [8, 12], gap: 3, fill: "$canvas", stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, lines.map((l, i) => H({ name: "Line " + i, gap: 10 }, [M(String(i + 1).padStart(2, " "), { fontSize: 10.5, fill: "$ink3" }), M(l, { fontSize: 11, fill: i === lines.length - 1 && live ? "$agent" : l.startsWith("…") ? "$ink3" : "$ink2" }), ...(i === lines.length - 1 && live ? [R({ name: "Caret", width: 6, height: 13, fill: "$agent" })] : [])])));
const step = (state, t, time, lines, extra) => V({ name: "Step " + t, width: "fill_container", cornerRadius: 6, stroke: "$line", strokeWidth: 1, fill: "$island2", clip: true }, [stepHead(state, t, time, !!lines), ...(lines ? [code(lines, state === "run")] : []), ...(extra ?? [])]);
N(th.win, gIsl({ name: "Thread", x: 465, y: 60, width: 560, height: 762, layout: "vertical", clip: true }, [
  H({ name: "Thread head", width: "fill_container", padding: [8, 6, 8, 12], gap: 8, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [E({ name: "Pulse", width: 7, height: 7, fill: "$agent" }), T("Coffee app for Torra", { fontSize: 13, fontWeight: "600" }), M("claude · opus-5.5", { fontSize: 10.5, fill: "$ink3" }), Sp(), gBtn("history"), gBtn("square-pen"), gBtn("minimize-2")]),
  V({ name: "Messages", width: "fill_container", height: "fill_container", padding: [14, 14], gap: 12 }, [
    you("A coffee ordering app for Torra, a roaster in Lisbon. Warm, confident, quick to order from."),
    H({ name: "Agent head", gap: 8 }, [Fr({ name: "Av", width: 20, height: 20, cornerRadius: 5, fill: "$agent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("sparkles", { width: 11, height: 11, fill: "$onAccent" })]), T("Claude", { fontSize: 12.5, fontWeight: "600" }), M("thought for 6s", { fontSize: 10.5, fill: "$ink3" })]),
    Wrap("Going with Lisbon light: azulejo blue, a sunny yellow for prices, and Instrument Serif for the big moments. Menu first, then ordering, then the home page.", 532, { fontSize: 13, fill: "$ink2" }),
    step("done", "Set up colours and type", "0:08"),
    step("done", "Build the menu screen", "0:31", ["Insert(menu, { type: \"frame\", name: \"Header\", layout: \"vertical\" })", "Insert(header, { type: \"text\", content: \"Bom dia, Rita\" })", "… 41 more statements"], [H({ name: "Result", width: "fill_container", padding: [6, 10], gap: 8, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [Ic("scan-eye", { width: 13, height: 13, fill: "$ok" }), M("check: no problems", { fontSize: 10.5, fill: "$ok" }), Sp(), H({ name: "Shot", padding: [2, 6], gap: 5, cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [Ic("image", { width: 12, height: 12 }), M("menu.png", { fontSize: 10.5, fill: "$ink2" })])])]),
    step("run", "Build the order screen", "0:42", ["Insert(order, { type: \"frame\", name: \"Sizes\", cornerRadius: 99 })", "Insert(order, { type: \"frame\", name: \"Pay bar\", padding: [10, 12]"]),
  ]),
]));
N(th.win, gBar({ typed: "", stroke: "$line", agents: "×1" }));
const bar = byName("Command bar (focused)", th.win); Update(bar, { name: "Command bar" }); const kids = Get(bar, { depth: 1 }).children; Update(kids[1].id, { content: "Reply, or ask for a change…", fill: "$ink3" }); Delete(kids[2].id);
TakeScreenshot([th.win]);
