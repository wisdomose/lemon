const board = byName("B · Graphite pro"), win = byName("B · Window", board);
Update(win, { theme: { dir: "graphite", mode: "dark" } });
Update(byName("A · Window"), { theme: { dir: "citrus", mode: "dark" } });
const sh = { type: "shadow", shadowType: "outer", offset: { x: 0, y: 8 }, blur: 24, color: "$shadow" };
const isl = (o, kids) => Fr({ fill: "$island", cornerRadius: 10, stroke: "$line", strokeWidth: 1, effect: sh, ...o }, kids);
const btn = (icon, o = {}, io = {}) => H({ name: "Btn " + icon, width: 28, height: 28, cornerRadius: 6, justifyContent: "center", ...o }, [Ic(icon, { width: 15, height: 15, ...io })]);
const cap = (t) => M(t, { fontSize: 10, fill: "$ink3", letterSpacing: 1.2 });
const field = (k, v) => H({ name: "Field " + k, width: "fill_container", height: 26, padding: [0, 8], gap: 7, cornerRadius: 5, fill: "$island2" }, [M(k, { fontSize: 10.5, fill: "$ink3" }), M(v, { fontSize: 11.5, fill: "$ink" })]);
const row2 = (a, b) => H({ name: "Row", width: "fill_container", gap: 6 }, [a, b]);
const sec = (t, right, kids) => V({ name: "Section " + t, width: "fill_container", padding: [10, 12], gap: 8, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [H({ name: "Cap row", width: "fill_container" }, [cap(t), Sp(), ...(right ?? [])]), ...kids]);
const paint = (sw, name, pct) => H({ name: "Paint " + name, width: "fill_container", height: 26, padding: [0, 6], gap: 7, cornerRadius: 5, fill: "$island2" }, [R({ name: "Swatch", width: 14, height: 14, cornerRadius: 3, fill: sw, stroke: "$line", strokeWidth: 1 }), M(name, { fontSize: 11.5, fill: "$ink" }), Sp(), M(pct, { fontSize: 10.5, fill: "$ink3" })]);
const al = (icons, on) => H({ name: "Icon row", width: "fill_container", padding: 2, gap: 1, cornerRadius: 6, fill: "$island2" }, icons.map((ic, i) => H({ name: "Opt " + ic, width: "fill_container", height: 22, cornerRadius: 4, justifyContent: "center", fill: i === on ? "$island3" : undefined }, [Ic(ic, { width: 13, height: 13, fill: i === on ? "$ink" : "$ink3" })])));
const tok = (t) => H({ name: "Token " + t, padding: [2, 6], cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M(t, { fontSize: 10.5, fill: "$ink2" })]);
N(win, isl({ name: "Inspector", x: 1176, y: 60, width: 254, layout: "vertical", clip: true }, [
  H({ name: "Inspector head", width: "fill_container", padding: [8, 6, 8, 12], gap: 7 }, [Ic("component", { width: 14, height: 14, fill: "$accent" }), T("Order", { fontSize: 13, fontWeight: "600" }), H({ name: "Kind pill", padding: [1, 5], cornerRadius: 3, fill: "$accentSoft" }, [M("MAIN", { fontSize: 9.5, fill: "$accent", letterSpacing: 1 })]), Sp(), btn("ellipsis")]),
  sec("ALIGN", [], [al(["align-start-vertical", "align-center-vertical", "align-end-vertical", "align-start-horizontal", "align-center-horizontal", "align-end-horizontal"], -1)]),
  sec("POSITION", [M("px", { fontSize: 10, fill: "$ink3" })], [row2(field("X", "584"), field("Y", "110")), row2(field("W", "390"), field("H", "844")), row2(field("R", "0°"), field("◯", "32"))]),
  sec("LAYOUT", [btn("minus", { width: 20, height: 20 }, { width: 12, height: 12 })], [al(["arrow-down", "arrow-right", "layout-grid"], 0), row2(field("GAP", "16"), field("PAD", "24 20"))]),
  sec("FILL", [btn("plus", { width: 20, height: 20 }, { width: 12, height: 12 })], [paint("$t-paper", "t-paper", "100")]),
  sec("STROKE", [btn("plus", { width: 20, height: 20 }, { width: 12, height: 12 })], [paint("$t-line", "t-line", "0.5 in")]),
  sec("EFFECTS", [btn("plus", { width: 20, height: 20 }, { width: 12, height: 12 })], [H({ name: "Effect", width: "fill_container", height: 26, padding: [0, 6], gap: 7, cornerRadius: 5, fill: "$island2" }, [Ic("sun-dim", { width: 13, height: 13, fill: "$ink2" }), T("Drop shadow", { fontSize: 12, fill: "$ink" }), Sp(), M("0 12 32", { fontSize: 10.5, fill: "$ink3" })])]),
  sec("TOKENS USED", [], [H({ name: "Token row 1", gap: 4 }, [tok("t-paper"), tok("t-line"), tok("t-blue")]), H({ name: "Token row 2", gap: 4 }, [tok("t-font"), tok("t-serif")])]),
  sec("CHECK", [M("2", { fontSize: 10.5, fill: "$warn" })], [
    H({ name: "Issue 1", width: "fill_container", gap: 7 }, [Ic("triangle-alert", { width: 13, height: 13, fill: "$warn" }), T("Pay text 3.9:1 on blue", { fontSize: 12, fill: "$ink" }), Sp(), M("fix", { fontSize: 10.5, fill: "$accent" })]),
    H({ name: "Issue 2", width: "fill_container", gap: 7 }, [Ic("triangle-alert", { width: 13, height: 13, fill: "$warn" }), T("Toggle 18px tap area", { fontSize: 12, fill: "$ink" }), Sp(), M("fix", { fontSize: 10.5, fill: "$accent" })]),
  ]),
]));
const log = (mark, color, a, b, t) => H({ name: "Log " + a, width: "fill_container", gap: 10 }, [M(mark, { fontSize: 11.5, fill: color }), M(a, { fontSize: 11.5, fill: "$ink", width: 64, textGrowth: "fixed-width" }), M(b, { fontSize: 11.5, fill: "$ink2" }), Sp(), M(t, { fontSize: 11, fill: "$ink3" })]);
N(win, isl({ name: "Agent run", x: 465, y: 700, width: 560, layout: "vertical", padding: [10, 12], gap: 9 }, [
  H({ name: "Run head", width: "fill_container", gap: 8 }, [E({ name: "Pulse", width: 7, height: 7, fill: "$agent" }), T("Claude", { fontSize: 12.5, fontWeight: "600" }), M("opus-5.5", { fontSize: 10.5, fill: "$ink3" }), T("Build the order screen", { fontSize: 12.5, fill: "$ink2" }), Sp(), M("00:42", { fontSize: 11, fill: "$ink2" }), btn("square", { width: 24, height: 24 }, { width: 12, height: 12, fill: "$danger" }), btn("chevron-up", { width: 24, height: 24 }, { width: 13, height: 13 })]),
  H({ name: "Progress", width: "fill_container", gap: 3 }, [R({ name: "P1", width: "fill_container", height: 3, cornerRadius: 2, fill: "$ok" }), R({ name: "P2", width: "fill_container", height: 3, cornerRadius: 2, fill: "$ok" }), R({ name: "P3", width: "fill_container", height: 3, cornerRadius: 2, fill: "$agent", opacity: 0.6 }), R({ name: "P4", width: "fill_container", height: 3, cornerRadius: 2, fill: "$island3" }), R({ name: "P5", width: "fill_container", height: 3, cornerRadius: 2, fill: "$island3" })]),
  log("✓", "$ok", "tokens", "12 colours, 2 fonts, 3 radii", "0:08"),
  log("✓", "$ok", "menu", "header, chips, 5 rows, tab bar", "0:31"),
  log("›", "$agent", "order", "Insert Pay bar → Order", "0:42"),
]));
N(win, isl({ name: "Command bar", x: 465, y: 834, width: 560, height: 52, layout: "horizontal", alignItems: "center", padding: [0, 8, 0, 14], gap: 8 }, [
  Ic("sparkles", { width: 16, height: 16, fill: "$accent" }),
  T("Ask the agent, or type a command…", { fontSize: 13.5, fill: "$ink3" }), Sp(),
  H({ name: "Ctx", padding: [2, 6], cornerRadius: 4, fill: "$accentSoft" }, [M("@Order", { fontSize: 11, fill: "$accent" })]),
  H({ name: "Model", padding: [2, 6], gap: 3, cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M("opus-5.5", { fontSize: 11, fill: "$ink2" }), Ic("chevron-down", { width: 11, height: 11, fill: "$ink3" })]),
  H({ name: "Agents", padding: [2, 6], cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M("×2", { fontSize: 11, fill: "$ink2" })]),
  Fr({ name: "Send", width: 32, height: 32, cornerRadius: 7, fill: "$accent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("arrow-up", { width: 15, height: 15, fill: "$onAccent" })]),
]));
Update(board, { placeholder: false });
TakeScreenshot([win]);
