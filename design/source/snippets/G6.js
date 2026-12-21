const tm = gScreen({ name: "Agent — team of 3", x: 4620, y: 1100, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers", "Inspector"] });
stripAgents(tm.win);
gCursor(tm.win, 480, 300, "$agent", "Claude", "menu rows");
gCursor(tm.win, 678, 446, "$agent2", "Codex", "pay bar");
gCursor(tm.win, 1000, 420, "$accent", "Claude 2", "roasts grid");
const lane = (color, icon, who, model, task, done, total, status, statusColor) => H({ name: "Lane " + who, width: "fill_container", height: 44, padding: [0, 10], gap: 10, cornerRadius: 6, fill: "$island2" }, [
  Fr({ name: "Av", width: 24, height: 24, cornerRadius: 6, fill: color, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic(icon, { width: 13, height: 13, fill: "$onAccent" })]),
  V({ name: "Who", gap: 1, width: 118 }, [T(who, { fontSize: 12.5, fontWeight: "600" }), M(model, { fontSize: 10, fill: "$ink3" })]),
  T(task, { fontSize: 12.5, fill: "$ink2", width: 120, textGrowth: "fixed-width" }),
  H({ name: "Bar", width: "fill_container", gap: 2 }, Array.from({ length: total }, (_, i) => R({ name: "Seg" + i, width: "fill_container", height: 3, cornerRadius: 2, fill: i < done ? color : "$island3" }))),
  M(status, { fontSize: 10.5, fill: statusColor ?? "$ink2", width: 54, textGrowth: "fixed-width", textAlign: "right" }),
]);
N(tm.win, gIsl({ name: "Team run", x: 465, y: 616, width: 560, layout: "vertical", padding: [10, 10, 10, 10], gap: 6 }, [
  H({ name: "Head", width: "fill_container", padding: [2, 2, 4, 4], gap: 8 }, [Ic("users", { width: 15, height: 15, fill: "$ink" }), T("Team run", { fontSize: 13, fontWeight: "600" }), H({ name: "Mode", padding: [1, 6], cornerRadius: 3, fill: "$accentSoft" }, [M("SPLIT", { fontSize: 9.5, fill: "$accent", letterSpacing: 1 })]), M("one design, three parts", { fontSize: 10.5, fill: "$ink3" }), Sp(), M("01:12", { fontSize: 11, fill: "$ink2" }), gBtn("square", { width: 24, height: 24 }, { width: 12, height: 12, fill: "$danger" })]),
  lane("$agent", "sparkles", "Claude", "opus-5.5 · lead", "Menu screen", 4, 4, "done", "$ok"),
  lane("$agent2", "terminal", "Codex", "gpt-5.5-codex", "Order screen", 3, 5, "3 / 5"),
  lane("$accent", "sparkles", "Claude 2", "sonnet-5.5", "Home page", 2, 6, "2 / 6"),
  H({ name: "Foot", width: "fill_container", padding: [4, 4, 0, 4], gap: 8 }, [Ic("git-merge", { width: 13, height: 13, fill: "$ink3" }), T("The lead checks and merges when all three are done.", { fontSize: 12, fill: "$ink3" }), Sp(), gGhost("Follow all", "eye")]),
]));
N(tm.win, gBar({ typed: "", stroke: "$line", agents: "×3 split" }));
const bar = byName("Command bar (focused)", tm.win); Update(bar, { name: "Command bar" }); const kids = Get(bar, { depth: 1 }).children; Update(kids[1].id, { content: "Ask the team, or type a command…", fill: "$ink3" }); Delete(kids[2].id);
TakeScreenshot([tm.win]);
