const ag = byName("Agent flows — dark");
for (const id of Get(ag, (n) => (n.name === "Logo claude" ? n.id : undefined), { depth: 99 })) Update(id, { geometry: LOGOS.claude[0].d, fill: "#D97757" });
const r = gScreen({ name: "Agent — reviewing changes", x: 9240, y: 10710, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers"] });
stripAgents(r.win);
for (const id of Get(r.win, (n) => (["Selection", "Handle", "Size badge"].includes(n.name) ? n.id : undefined), { depth: 1 })) Delete(id);
const mark = (x, y, w, h, kind, label) => { const c = kind === "+" ? "$ok" : "$warn"; N(r.win, R({ name: "Change " + label, x, y, width: w, height: h, stroke: c, strokeWidth: 1.5, cornerRadius: 3 })); N(r.win, H({ name: "Change tag " + label, x, y: y - 18, padding: [1, 5], gap: 4, cornerRadius: 3, fill: c }, [M(kind + " " + label, { fontSize: 9.5, fill: "$onAgent" })])); };
mark(556, 494, 168, 28, "~", "Pay bar"); mark(556, 372, 168, 18, "+", "Oat milk"); mark(556, 340, 168, 24, "~", "Sizes");
N(r.win, H({ name: "Before after", x: 566, y: 74, padding: 2, gap: 2, cornerRadius: 6, fill: "$island", stroke: "$line", strokeWidth: 1 }, [H({ height: 22, padding: [0, 8], cornerRadius: 4 }, [T("Before", { fontSize: 11.5, fill: "$ink2" })]), H({ height: 22, padding: [0, 8], cornerRadius: 4, fill: "$island3" }, [T("After", { fontSize: 11.5, fontWeight: "600" })])]));
const ch = (k, t, d, on) => H({ name: "Change " + t, width: "fill_container", padding: [8, 12], gap: 8, alignItems: "start", fill: on ? "$island3" : undefined, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [H({ width: 16, height: 16, cornerRadius: 4, fill: k === "+" ? "$ok" : "$warn", justifyContent: "center" }, [M(k, { fontSize: 10, fill: "$onAgent" })]), V({ gap: 2, width: "fill_container" }, [T(t, { fontSize: 12.5, fontWeight: on ? "600" : "400" }), M(d, { fontSize: 10.5, fill: "$ink3" }), on ? H({ gap: 6, padding: [4, 0, 0, 0] }, [gGhost("Undo this"), gGhost("Keep")]) : null])]);
N(r.win, iPanel("Changes", [H({ name: "Head", width: "fill_container", padding: [8, 6, 8, 12], gap: 7 }, [T("Changes", { fontSize: 13, fontWeight: "600" }), M("Claude · 6", { fontSize: 10.5, fill: "$ink3" }), Sp(), gBtn("x")]),
  ch("~", "Pay bar", "label, height 44 → 52", true), ch("+", "Oat milk toggle", "new · 44px tap area"), ch("~", "Sizes", "S / M / L segmented"), ch("+", "Cup", "new · from Menu"), ch("~", "Flat white", "font → t-serif"), ch("+", "Grow", "new spacer"),
  H({ width: "fill_container", padding: 12, gap: 6 }, [gGhost("Undo all"), Sp(), gPrimary("Keep all")])], { x: 1176, y: 60 }));
N(r.win, gIsl({ name: "Review bar", x: 465, y: 834, width: 560, height: 52, layout: "horizontal", alignItems: "center", padding: [0, 8, 0, 14], gap: 8 }, [Ic("git-compare", { width: 15, height: 15, fill: "$ink2" }), T("Reviewing Claude's changes", { fontSize: 13 }), Sp(), gBtn("chevron-left"), M("1 of 6", { fontSize: 11.5, fill: "$ink" }), gBtn("chevron-right"), Div({ height: 18 }), gGhost("Undo all"), gPrimary("Keep all")]));
for (const [nm, k] of [["Pay bar", "~"], ["Sizes", "~"], ["Grow", "+"]]) {
  const L = r.ids["Layers"]; const row = Get(L, (n) => (n.type === "text" && n.content === nm ? n.id : undefined), { depth: 99 })[0];
  if (row) N(r.win, H({ name: "Layer mark " + nm, x: 306, y: 0, width: 16, height: 16, cornerRadius: 4, fill: k === "+" ? "$ok" : "$warn", justifyContent: "center" }, [M(k, { fontSize: 10, fill: "$onAgent" })]));
}
Print("ok");
TakeScreenshot([r.win]);
