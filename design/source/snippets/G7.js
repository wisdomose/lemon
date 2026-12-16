const tm = byName("Agent — team of 3"); Update(byName("Team run", tm), { y: 584 });
const cx = Get(byName("Lane Codex", tm), (n) => (n.content === "gpt-5.5-codex" ? n.id : undefined), { depth: 9 })[0]; Update(cx, { content: "codex · default" });
const home = (name, x, y, mode) => {
  const win = N(document, Fr({ name, x, y, width: 1440, height: 900, layout: "none", clip: true, fill: "$canvas", cornerRadius: 16, stroke: "$line2", strokeWidth: 1, theme: { dir: "graphite", mode } }));
  N(win, gIsl({ name: "Top left", x: 10, y: 10, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 6, 0, 8], gap: 4 }, [
    Fr({ name: "Mark", width: 24, height: 24, cornerRadius: 6, fill: "$ink", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("citrus", { width: 15, height: 15, fill: "$canvas" })]),
    T("Lemon", { fontSize: 13.5, fontWeight: "600" }), Fr({ name: "Gap", width: 6, height: 1 }), Div({ height: 18 }), Fr({ name: "Gap2", width: 4, height: 1 }),
    H({ name: "Tab Home", height: 28, padding: [0, 10], gap: 6, cornerRadius: 6, fill: "$island3" }, [Ic("house", { width: 13, height: 13, fill: "$ink" }), T("Home", { fontSize: 12.5, fontWeight: "600" })]),
    H({ name: "Tab Torra", height: 28, padding: [0, 10], gap: 6, cornerRadius: 6 }, [T("Torra — coffee app", { fontSize: 12.5, fill: "$ink2" }), E({ name: "Edited", width: 5, height: 5, fill: "$ink3" })]),
    H({ name: "Tab Deck", height: 28, padding: [0, 10], cornerRadius: 6 }, [T("Pitch deck", { fontSize: 12.5, fill: "$ink2" })]),
    gBtn("plus"),
  ]));
  N(win, gIsl({ name: "Account", x: 1250, y: 10, width: 180, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 6, 0, 8], gap: 8 }, [Fr({ name: "Av", width: 24, height: 24, cornerRadius: 6, fill: "$island3", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [T("MA", { fontSize: 9.5, fontWeight: "700" })]), T("Personal", { fontSize: 12.5 }), Sp(), gBtn("settings")]));
  const kind = (icon, t, on) => H({ name: "Kind " + t, height: 30, padding: [0, 11], gap: 7, cornerRadius: 6, fill: on ? "$island3" : undefined, stroke: on ? "$line" : undefined, strokeWidth: on ? 1 : undefined }, [Ic(icon, { width: 14, height: 14, fill: on ? "$ink" : "$ink3" }), T(t, { fontSize: 12.5, fill: on ? "$ink" : "$ink2", fontWeight: on ? "600" : "400" })]);
  N(win, V({ name: "Starter", x: 340, y: 112, width: 760, gap: 16, alignItems: "center" }, [
    T("What are we designing?", { fontSize: 34, fontWeight: "600", letterSpacing: -1.2 }),
    H({ name: "Kinds", gap: 4 }, [kind("smartphone", "Mobile app", true), kind("monitor", "Landing page"), kind("app-window", "Web app"), kind("presentation", "Slides"), kind("layout-dashboard", "Dashboard"), kind("shapes", "Something else")]),
    gIsl({ name: "Composer", width: "fill_container", layout: "vertical", padding: [14, 10, 10, 16], gap: 18 }, [
      Wrap("A booking app for a surf school in Ericeira: lessons, board rental, and a tide-aware schedule|", 720, { fontSize: 15, fill: "$ink", lineHeight: 1.5 }),
      H({ name: "Foot", width: "fill_container", gap: 6 }, [gBtn("plus"), gChip("~ style"), gChip("+ screenshot"), Sp(), H({ name: "Agents", padding: [2, 6], cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M("×1 agent", { fontSize: 11, fill: "$ink2" })]), H({ name: "Variants", padding: [2, 6], cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M("1 variant", { fontSize: 11, fill: "$ink2" })]), H({ name: "Model", padding: [2, 6], gap: 3, cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M("opus-5.5", { fontSize: 11, fill: "$ink2" }), Ic("chevron-down", { width: 11, height: 11, fill: "$ink3" })]), Fr({ name: "Send", width: 32, height: 32, cornerRadius: 7, fill: "$accent", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("arrow-up", { width: 15, height: 15, fill: "$onAccent" })])]),
    ]),
    H({ name: "Imports", width: "fill_container", gap: 8 }, [["pen-tool", "Import from Figma", "⌘I"], ["globe", "Reproduce a web page", "⌘L"], ["image-plus", "Recreate a screenshot", "⌘V"]].map(([ic, t, k]) => H({ name: "Import " + t, width: "fill_container", height: 40, padding: [0, 12], gap: 9, cornerRadius: 8, stroke: "$line", strokeWidth: 1 }, [Ic(ic, { width: 15, height: 15, fill: "$ink2" }), T(t, { fontSize: 12.5, fill: "$ink2" }), Sp(), gKbd(k)]))),
  ]));
  const card = (t, meta, thumb) => V({ name: "File " + t, width: "fill_container", gap: 8 }, [thumb, V({ name: "Meta", gap: 2, padding: [0, 2] }, [T(t, { fontSize: 12.5, fontWeight: "600" }), M(meta, { fontSize: 10.5, fill: "$ink3" })])]);
  const crop = (ref, dx, dy, bg) => Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, clip: true, layout: "none", fill: bg ?? "$island2", stroke: "$line", strokeWidth: 1 }, [{ type: "ref", ref: byName(ref), name: "Preview", x: dx, y: dy }]);
  const sys = (name, cols) => Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, clip: true, layout: "vertical", padding: 16, gap: 10, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [M(name.toUpperCase(), { fontSize: 10, fill: "$ink3", letterSpacing: 1.2 }), H({ name: "Swatches", gap: 6 }, cols.map((c, i) => E({ name: "S" + i, width: 26, height: 26, fill: c, stroke: "$line", strokeWidth: 1 }))), T("Aa", { fontSize: 30, fontWeight: "600" })]);
  N(win, gIsl({ name: "Files", x: 10, y: 548, width: 1420, height: 342, layout: "vertical", padding: [10, 14, 14, 14], gap: 12 }, [
    H({ name: "Files head", width: "fill_container", gap: 4 }, [
      H({ name: "Tabs", padding: 3, gap: 2, cornerRadius: 7, fill: "$island2" }, [H({ name: "Recents", height: 26, padding: [0, 10], cornerRadius: 5, fill: "$island3" }, [T("Recents", { fontSize: 12.5, fontWeight: "600" })]), H({ name: "Drafts", height: 26, padding: [0, 10], cornerRadius: 5 }, [T("Drafts", { fontSize: 12.5, fill: "$ink2" })]), H({ name: "Systems", height: 26, padding: [0, 10], cornerRadius: 5 }, [T("Design systems", { fontSize: 12.5, fill: "$ink2" })])]),
      Sp(), H({ name: "Search", width: 220, height: 28, padding: [0, 9], gap: 7, cornerRadius: 6, fill: "$island2" }, [Ic("search", { width: 13, height: 13, fill: "$ink3" }), T("Search files", { fontSize: 12.5, fill: "$ink3" }), Sp(), gKbd("/")]),
      gBtn("layout-grid", { fill: "$island3" }), gBtn("list"),
    ]),
    H({ name: "Grid", width: "fill_container", gap: 14 }, [
      card("Torra — coffee app", "~/Design · edited 2m ago", crop("Sample · Torra Menu", 40, 12, "$t-blue2")),
      card("Torra — website", "~/Design · edited 1h ago", crop("Sample · Torra Home", -8, -6)),
      card("Pitch deck", "Drafts · yesterday", Fr({ name: "Thumb", width: "fill_container", height: 150, cornerRadius: 8, clip: true, layout: "vertical", padding: 18, gap: 8, fill: "$t-night", stroke: "$line", strokeWidth: 1 }, [T("Series A", { fontFamily: "$t-serif", fontSize: 30, fill: "$t-white" }), T("Torra Coffee Roasters · 2027", { fontFamily: "$t-font", fontSize: 11, fill: "$t-blue2" })])),
      card("Graphite", "Design system · 64 tokens", sys("Graphite", ["$canvas", "$island3", "$ink", "$accent", "$agent"])),
      card("Citrus", "Design system · 52 tokens", sys("Citrus", ["$t-sun", "$t-paper", "$t-ink", "$t-blue", "$t-line"])),
    ]),
  ]));
  return win;
};
const d = home("Home — dark", 0, 2200, "dark");
const l = home("Home — light", 1540, 2200, "light");
TakeScreenshot([d, l]);
