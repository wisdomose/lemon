for (const n of ["Home — dark", "Home — light"]) { const w = byName(n); Update(byName("Starter", w), { y: 132 }); Update(byName("Files", w), { y: 470, height: 420 }); }
const st = gScreen({ name: "Settings — agents", x: 3080, y: 2200, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers", "Inspector", "Command bar"] });
stripAgents(st.win);
N(st.win, R({ name: "Scrim", x: 0, y: 0, width: 1440, height: 900, fill: "$shadow", opacity: 1 }));
const nav = (icon, t, on) => H({ name: "Nav " + t, width: "fill_container", height: 30, padding: [0, 10], gap: 9, cornerRadius: 6, fill: on ? "$island3" : undefined }, [Ic(icon, { width: 14, height: 14, fill: on ? "$ink" : "$ink3" }), T(t, { fontSize: 12.5, fill: on ? "$ink" : "$ink2", fontWeight: on ? "600" : "400" })]);
const av = (fill, icon) => Fr({ name: "Logo", width: 34, height: 34, cornerRadius: 8, fill, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic(icon, { width: 17, height: 17, fill: "$onAccent" })]);
const pill = (t, c) => H({ name: "Status " + t, height: 20, padding: [0, 7], gap: 5, cornerRadius: 4, fill: "$island2" }, [E({ name: "Dot", width: 6, height: 6, fill: c }), M(t, { fontSize: 10.5, fill: c })]);
const sub = (fill, icon, name, meta, right) => H({ name: "Agent " + name, width: "fill_container", padding: [12, 14], gap: 12, cornerRadius: 8, stroke: "$line", strokeWidth: 1, fill: "$island2" }, [av(fill, icon), V({ name: "Text", gap: 2 }, [T(name, { fontSize: 13.5, fontWeight: "600" }), M(meta, { fontSize: 10.5, fill: "$ink3" })]), Sp(), ...right]);
const prov = (name, meta, action, dim) => H({ name: "Provider " + name, width: "fill_container", height: 42, padding: [0, 12], gap: 10, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [Ic("key-round", { width: 14, height: 14, fill: dim ? "$ink3" : "$ok" }), T(name, { fontSize: 13 }), M(meta, { fontSize: 10.5, fill: "$ink3" }), Sp(), action]);
const sel = (t) => H({ name: "Select " + t, height: 28, padding: [0, 10], gap: 8, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [M(t, { fontSize: 11.5, fill: "$ink" }), Ic("chevron-down", { width: 12, height: 12, fill: "$ink3" })]);
const seg = (opts, on) => H({ name: "Seg", padding: 2, gap: 1, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, opts.map((o, i) => H({ name: "Opt " + o, height: 24, padding: [0, 10], cornerRadius: 4, fill: i === on ? "$island3" : undefined }, [T(o, { fontSize: 12, fill: i === on ? "$ink" : "$ink2", fontWeight: i === on ? "600" : "400" })])));
N(st.win, gIsl({ name: "Settings", x: 220, y: 110, width: 1000, height: 680, layout: "horizontal", clip: true, alignItems: "start", cornerRadius: 12 }, [
  V({ name: "Sidebar", width: 220, height: "fill_container", padding: [12, 8], gap: 2, fill: "$island2", stroke: "$line2", strokeWidth: { top: 0, right: 1, bottom: 0, left: 0 } }, [
    H({ name: "Search", width: "fill_container", height: 30, padding: [0, 9], gap: 7, cornerRadius: 6, fill: "$island", stroke: "$line", strokeWidth: 1 }, [Ic("search", { width: 13, height: 13, fill: "$ink3" }), T("Search settings", { fontSize: 12.5, fill: "$ink3" })]),
    Fr({ name: "Gap", width: 1, height: 8 }),
    nav("settings", "General"), nav("palette", "Appearance"), nav("sparkles", "Agents", true), nav("image", "Images"), nav("plug", "MCP servers"), nav("library", "Skills"), nav("keyboard", "Shortcuts"),
    Fr({ name: "Grow", width: 1, height: "fill_container" }),
    nav("info", "About Lemon"),
  ]),
  V({ name: "Content", width: "fill_container", height: "fill_container", padding: [20, 28, 24, 28], gap: 14 }, [
    H({ name: "Title row", width: "fill_container" }, [V({ name: "Title", gap: 4 }, [T("Agents", { fontSize: 20, fontWeight: "600", letterSpacing: -0.5 }), T("Agents run on your computer with your own subscription. Nothing runs on our servers.", { fontSize: 12.5, fill: "$ink2" })]), Sp(), gBtn("x")]),
    gCap("SUBSCRIPTIONS"),
    sub("$agent", "sparkles", "Claude Code", "signed in · 13 models · uses the claude on this computer", [pill("connected", "$ok"), gGhost("Manage")]),
    sub("$agent2", "terminal", "Codex", "ChatGPT account · comes with Lemon, nothing to install", [pill("not signed in", "$ink3"), gPrimary("Sign in with ChatGPT")]),
    Fr({ name: "Gap", width: 1, height: 4 }),
    gCap("API PROVIDERS"),
    V({ name: "Providers", width: "fill_container", cornerRadius: 8, stroke: "$line", strokeWidth: 1, clip: true }, [
      prov("DeepSeek", "1 key · 4 models", gGhost("Edit")), prov("Kimi", "no key", gGhost("Add key"), true), prov("Together", "no key", gGhost("Add key"), true),
      H({ name: "Add custom", width: "fill_container", height: 42, padding: [0, 12], gap: 10 }, [Ic("plus", { width: 14, height: 14, fill: "$accent" }), T("Add an OpenAI- or Anthropic-compatible provider", { fontSize: 13, fill: "$accent" })]),
    ]),
    Fr({ name: "Gap 2", width: 1, height: 4 }),
    gCap("DEFAULTS FOR NEW PROMPTS"),
    H({ name: "Defaults", width: "fill_container", gap: 24 }, [
      V({ name: "Model", gap: 6 }, [T("Model", { fontSize: 12, fill: "$ink2" }), sel("opus-5.5")]),
      V({ name: "Effort", gap: 6 }, [T("Reasoning effort", { fontSize: 12, fill: "$ink2" }), seg(["Low", "Medium", "High"], 2)]),
      V({ name: "Team", gap: 6 }, [T("Team", { fontSize: 12, fill: "$ink2" }), seg(["Solo", "Split", "Side by side"], 0)]),
    ]),
  ]),
]));
TakeScreenshot([st.win, byName("Home — light")]);
