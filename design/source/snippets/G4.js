const idle = gScreen({ name: "Agent — idle, composing", x: 0, y: 1100, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers", "Inspector"] });
stripAgents(idle.win);
const sug = (icon, t, hint, on) => H({ name: "Suggestion " + t, width: "fill_container", height: 34, padding: [0, 10], gap: 10, cornerRadius: 6, fill: on ? "$island3" : undefined }, [Ic(icon, { width: 14, height: 14, fill: on ? "$accent" : "$ink3" }), T(t, { fontSize: 13, fill: on ? "$ink" : "$ink2" }), Sp(), ...(hint ? [M(hint, { fontSize: 10.5, fill: "$ink3" })] : [])]);
N(idle.win, gIsl({ name: "Suggestions", x: 465, y: 560, width: 560, layout: "vertical", padding: [8, 6], gap: 2 }, [
  H({ name: "Cap", padding: [4, 10] }, [gCap("FOR ORDER · FROM RITA'S NOTE")]),
  sug("sparkles", "Make the pay bar bigger and say “Pay with MB Way”", "⏎", true),
  sug("wand-sparkles", "Fix the 2 issues the check found", ""),
  sug("moon", "Add a dark version of this flow", ""),
  sug("code-xml", "Turn Order into React + Tailwind", ""),
  HLine({ fill: "$line2" }),
  H({ name: "Cap 2", padding: [6, 10, 2, 10] }, [gCap("ADD CONTEXT")]),
  H({ name: "Context row", padding: [2, 10, 6, 10], gap: 6 }, [gChip("+ image"), gChip("+ file"), gChip("@ layer"), gChip("◐ style"), gChip("/ skill"), gChip("⌕ web page")]),
  H({ name: "Foot", width: "fill_container", padding: [6, 10, 2, 10], gap: 14, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [M("↑↓ move", { fontSize: 10.5, fill: "$ink3" }), M("⏎ send", { fontSize: 10.5, fill: "$ink3" }), M("⇥ commands", { fontSize: 10.5, fill: "$ink3" }), Sp(), M("2 agents ready", { fontSize: 10.5, fill: "$ok" })]),
]));
N(idle.win, gBar());
const fin = gScreen({ name: "Agent — finished", x: 1540, y: 1100, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers", "Inspector", "Command bar"] });
stripAgents(fin.win);
for (const [x, y] of [[346, 104], [550, 104], [754, 104]]) N(fin.win, H({ name: "Edited badge", x: x + 130, y: y - 20, padding: [1, 5], gap: 4, cornerRadius: 3, fill: "$accentSoft" }, [E({ name: "Dot", width: 5, height: 5, fill: "$ok" }), M("edited", { fontSize: 9.5, fill: "$ok" })]));
const stat = (t, color) => H({ name: "Stat " + t, height: 22, padding: [0, 7], cornerRadius: 4, fill: "$island2" }, [M(t, { fontSize: 11, fill: color ?? "$ink2" })]);
N(fin.win, gIsl({ name: "Run summary", x: 465, y: 650, width: 560, layout: "vertical", padding: [12, 12], gap: 10 }, [
  H({ name: "Head", width: "fill_container", gap: 8 }, [Ic("circle-check", { width: 15, height: 15, fill: "$ok" }), T("Claude finished", { fontSize: 13, fontWeight: "600" }), M("opus-5.5 · 1m 48s", { fontSize: 10.5, fill: "$ink3" }), Sp(), M("41k tokens", { fontSize: 10.5, fill: "$ink3" }), gBtn("x", { width: 24, height: 24 }, { width: 13, height: 13 })]),
  H({ name: "Progress", width: "fill_container", gap: 3 }, [1, 2, 3, 4, 5].map((i) => R({ name: "P" + i, width: "fill_container", height: 3, cornerRadius: 2, fill: "$ok" }))),
  Wrap("Built the order screen and fixed both check issues. The pay bar now reads “Pay with MB Way” at 52px tall, and the milk toggle has a 44px tap area.", 536, { fontSize: 13, fill: "$ink" }),
  H({ name: "Stats", gap: 6 }, [stat("+3 frames", "$ok"), stat("~14 layers"), stat("2 issues fixed", "$ok"), stat("0 open")]),
  H({ name: "Actions", width: "fill_container", gap: 6, padding: [2, 0, 0, 0] }, [gPrimary("Review changes", "git-compare"), gGhost("Undo all", "undo-2"), Sp(), gGhost("Open thread", "message-square")]),
]));
TakeScreenshot([idle.win, fin.win]);
