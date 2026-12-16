sectionTitle("Settings", 13420, "Every settings tab, the custom-provider form and the shortcuts sheet.");
const Y = 13510, src = byName("Settings — agents");
const sRow = (label, desc, ctl) => H({ name: "Setting " + label, width: "fill_container", padding: [10, 14], gap: 12, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [V({ gap: 2, width: "fill_container" }, [T(label, { fontSize: 13 }), desc ? T(desc, { fontSize: 11.5, fill: "$ink3" }) : null]), ctl]);
const box = (kids) => V({ name: "Group", width: "fill_container", cornerRadius: 8, stroke: "$line", strokeWidth: 1, clip: true }, kids);
const title = (t, d) => H({ name: "Title row", width: "fill_container" }, [V({ name: "Title", gap: 4 }, [T(t, { fontSize: 20, fontWeight: "600", letterSpacing: -0.5 }), d ? T(d, { fontSize: 12.5, fill: "$ink2" }) : null]), Sp(), gBtn("x")]);
const seg = (opts, on) => H({ name: "Seg", padding: 2, gap: 1, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, opts.map((o, i) => H({ name: "Opt " + o, height: 24, padding: [0, 10], cornerRadius: 4, fill: i === on ? "$island3" : undefined }, [T(o, { fontSize: 12, fill: i === on ? "$ink" : "$ink2", fontWeight: i === on ? "600" : "400" })])));
const sel = (t) => H({ name: "Select " + t, height: 28, padding: [0, 10], gap: 8, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [M(t, { fontSize: 11.5, fill: "$ink" }), Ic("chevron-down", { width: 12, height: 12, fill: "$ink3" })]);
const num = (v) => H({ name: "Num " + v, width: 70, height: 28, padding: [0, 8], gap: 4, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [M(v, { fontSize: 11.5, fill: "$ink" }), Sp(), M("px", { fontSize: 10.5, fill: "$ink3" })]);
const make = (name, x, tab, content) => {
  const w = Copy(src, document, { name, x, y: Y });
  const side = byName("Sidebar", w);
  for (const t of ["General", "Appearance", "Agents", "Images", "MCP servers", "Skills", "Shortcuts"]) {
    const nav = byName("Nav " + t, side); if (!nav) continue; const on = t === tab;
    const kids = Get(nav, { depth: 1 }).children;
    Update(nav, { fill: on ? "$island3" : "$clear" }); Update(kids[0].id, { fill: on ? "$ink" : "$ink3" }); Update(kids[1].id, { fill: on ? "$ink" : "$ink2", fontWeight: on ? "600" : "400" });
  }
  const c = byName("Content", w);
  for (const k of Get(c, { depth: 1 }).children) Delete(k.id);
  for (const k of content) if (k) N(c, k);
  return w;
};
make("Settings — general", 0, "General", [title("General"),
  gCap("HOME"), box([sRow("Show the agent box on Home", "The big prompt at the top of Home.", gSwitch(true)), sRow("Tell me when agents finish", "A system notification when a run ends and Lemon isn't in front.", gSwitch(true))]),
  gCap("CANVAS"), box([sRow("Scroll wheel zooms", "Off: the wheel pans, ⌘ + wheel zooms.", gSwitch(false)), sRow("Invert zoom direction", null, gSwitch(false)), sRow("Snap to objects", null, gSwitch(true)), sRow("Snap to pixel grid", null, gSwitch(true))]),
  gCap("NUDGE"), box([sRow("Arrow keys move by", null, num("1")), sRow("Shift + arrow keys move by", null, num("10"))]),
]);
const themeCard = (t, bg, isl, on) => V({ name: "Theme " + t, gap: 8 }, [Fr({ name: "Preview", width: 150, height: 92, cornerRadius: 8, fill: bg, stroke: on ? "$select" : "$line", strokeWidth: on ? 2 : 1, layout: "none", clip: true }, [R({ x: 8, y: 8, width: 54, height: 12, cornerRadius: 3, fill: isl }), R({ x: 8, y: 26, width: 30, height: 58, cornerRadius: 3, fill: isl }), R({ x: 112, y: 26, width: 30, height: 58, cornerRadius: 3, fill: isl }), R({ x: 46, y: 70, width: 58, height: 14, cornerRadius: 3, fill: isl })]), H({ gap: 6 }, [on ? Ic("circle-check", { width: 13, height: 13, fill: "$ink" }) : Ic("circle", { width: 13, height: 13, fill: "$ink3" }), T(t, { fontSize: 12.5, fontWeight: on ? "600" : "400" })])]);
make("Settings — appearance", 1540, "Appearance", [title("Appearance"),
  gCap("THEME"), H({ name: "Themes", gap: 16 }, [themeCard("Dark", "#0C0D0F", "#1B1D21", true), themeCard("Light", "#ECEDF0", "#FFFFFF", false), V({ name: "Theme System", gap: 8 }, [H({ name: "Preview", width: 150, height: 92, cornerRadius: 8, stroke: "$line", strokeWidth: 1, clip: true }, [Fr({ width: 75, height: 92, fill: "#0C0D0F" }), Fr({ width: 75, height: 92, fill: "#ECEDF0" })]), H({ gap: 6 }, [Ic("circle", { width: 13, height: 13, fill: "$ink3" }), T("Match system", { fontSize: 12.5 })])])]),
  gCap("CURSORS & MOTION"), box([sRow("Cursor size", null, seg(["Small", "Medium", "Large"], 1)), sRow("Show names on agent cursors", "“Claude · placing the pay bar”", gSwitch(true)), sRow("Animations & effects", "Off: no shimmer, no slides, instant panels.", gSwitch(true))]),
  gCap("CHAT"), box([sRow("Agent text size", null, seg(["S", "M", "L"], 1))]),
]);
const imgProv = (n, m, on) => H({ name: "Image " + n, width: "fill_container", height: 46, padding: [0, 14], gap: 10, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [Fr({ name: "Radio", width: 14, height: 14, cornerRadius: 7, stroke: on ? "$ink" : "$line", strokeWidth: on ? 4 : 1.5 }), V({ gap: 2 }, [T(n, { fontSize: 13, fontWeight: on ? "600" : "400" }), M(m, { fontSize: 10.5, fill: "$ink3" })]), Sp(), on ? gGhost("Edit key") : gGhost("Add key")]);
make("Settings — images", 3080, "Images", [title("Images", "Pictures agents make or fetch while they design."),
  gCap("GENERATION"), box([imgProv("OpenAI · gpt-image-1", "uses your ChatGPT sign-in", true), imgProv("Google · Imagen 4", "API key", false), imgProv("FLUX via Together", "API key", false)]),
  gCap("STOCK & IMPORT"), box([sRow("Search stock photos", "Unsplash results when an agent needs a real photo.", gSwitch(true)), sRow("Keep imported images in the file", "Off: link to them on disk.", gSwitch(true)), sRow("Largest side on import", null, num("2400"))]),
]);
const client = (n, st, act) => H({ name: "Client " + n, width: "fill_container", height: 46, padding: [0, 14], gap: 10, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [Ic("app-window", { width: 14, height: 14, fill: "$ink2" }), T(n, { fontSize: 13 }), st ? H({ gap: 5 }, [E({ width: 6, height: 6, fill: "$ok" }), M(st, { fontSize: 10.5, fill: "$ok" })]) : null, Sp(), act]);
make("Settings — MCP", 4620, "MCP servers", [title("MCP", "Let other apps' agents read and edit your Lemon files."),
  gCap("SERVER"), box([sRow("Lemon MCP server", "Running · 3 tools · lemon-mcp.sock", gSwitch(true)), H({ name: "Command", width: "fill_container", padding: [10, 14], gap: 10 }, [H({ name: "Cmd", width: "fill_container", height: 30, padding: [0, 10], cornerRadius: 6, fill: "$island2" }, [M("lemon mcp --app", { fontSize: 11.5, fill: "$ink" })]), gGhost("Copy", "copy")])]),
  gCap("OTHER MCP CLIENTS"), box([client("Claude Desktop", "connected", gGhost("Remove")), client("Claude Code", "connected", gGhost("Remove")), client("Cursor", null, gGhost("Add to config")), client("VS Code", null, gGhost("Add to config"))]),
]);
const skill = (n, src2, on) => H({ name: "Skill " + n, width: "fill_container", height: 46, padding: [0, 14], gap: 10, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [Ic("book-open", { width: 14, height: 14, fill: on ? "$ink2" : "$ink3" }), V({ gap: 2 }, [T(n, { fontSize: 13, fill: on ? "$ink" : "$ink2" }), M(src2, { fontSize: 10.5, fill: "$ink3" })]), Sp(), gSwitch(on)]);
make("Settings — skills", 6160, "Skills", [title("Skills", "Instructions agents load when a task calls for them."),
  H({ name: "Bar", width: "fill_container", gap: 8 }, [H({ name: "Search", width: "fill_container", height: 30, padding: [0, 9], gap: 7, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [Ic("search", { width: 13, height: 13, fill: "$ink3" }), T("Search skills", { fontSize: 12.5, fill: "$ink3" })]), gGhost("Add a folder", "folder-plus"), gPrimary("New skill", "plus")]),
  box([skill("Mobile app patterns", "built in", true), skill("Accessible colour", "built in", true), skill("Slides that land", "built in", true), skill("Torra brand voice", "~/Design/torra/skills", true), skill("Old pitch rules", "~/Design/skills", false)]),
]);
const scut = (label, k) => H({ name: "Key " + label, width: "fill_container", height: 26, gap: 8 }, [T(label, { fontSize: 12.5, fill: "$ink2" }), Sp(), ...k.map(gKbd)]);
const kgroup = (t, rows) => V({ name: "Keys " + t, width: "fill_container", gap: 4 }, [gCap(t), ...rows.map(([l, k]) => scut(l, k))]);
make("Settings — shortcuts", 7700, "Shortcuts", [title("Keyboard shortcuts", "Every shortcut, by what it is for."),
  H({ name: "Columns", width: "fill_container", gap: 28, alignItems: "start" }, [
    V({ width: "fill_container", gap: 16 }, [kgroup("TOOLS", [["Move", ["V"]], ["Frame", ["F"]], ["Rectangle", ["R"]], ["Pen", ["P"]], ["Text", ["T"]], ["Comment", ["C"]]]), kgroup("VIEW", [["Zoom to fit", ["⇧", "1"]], ["Zoom to selection", ["⇧", "2"]], ["Show/hide UI", ["⌘", "\\"]]])]),
    V({ width: "fill_container", gap: 16 }, [kgroup("EDITING", [["Duplicate", ["⌘", "D"]], ["Group", ["⌘", "G"]], ["Frame selection", ["⌥", "⌘", "G"]], ["Create component", ["⌥", "⌘", "K"]], ["Flex layout", ["⇧", "A"]]]), kgroup("AGENT", [["Ask the agent", ["⌘", "K"]], ["Stop the run", ["⌘", "."]], ["Review changes", ["⌘", "⇧", "R"]]])]),
    V({ width: "fill_container", gap: 16 }, [kgroup("FILE", [["New file", ["⌘", "⇧", "N"]], ["Save", ["⌘", "S"]], ["Present", ["⌘", "↵"]], ["Settings", ["⌘", ","]]]), kgroup("MOUSE", [["Pan", ["space", "drag"]], ["Zoom", ["⌘", "wheel"]], ["Select inside", ["⌘", "click"]]])])]),
]);
const fl = (label, ctl, o = {}) => V({ name: "Form " + label, width: o.width ?? "fill_container", gap: 6 }, [H({ gap: 6 }, [T(label, { fontSize: 12, fill: "$ink2" }), o.opt ? M("optional", { fontSize: 10, fill: "$ink3" }) : null]), ctl, o.err ? T(o.err, { fontSize: 11, fill: "$danger" }) : null]);
const inp = (v, o = {}) => H({ name: "Input", width: "fill_container", height: 30, padding: [0, 10], cornerRadius: 6, fill: "$island2", stroke: o.err ? "$danger" : o.focus ? "$accent" : "$line", strokeWidth: o.err || o.focus ? 1.5 : 1 }, [M(v, { fontSize: 11.5, fill: o.ph ? "$ink3" : "$ink" }), o.focus ? R({ name: "Caret", width: 1.5, height: 15, fill: "$accent" }) : null]);
make("Settings — custom provider", 9240, "Agents", [H({ name: "Title row", width: "fill_container", gap: 8 }, [gBtn("arrow-left"), T("Add custom provider", { fontSize: 20, fontWeight: "600", letterSpacing: -0.5 }), Sp(), gBtn("x")]),
  H({ width: "fill_container", gap: 14 }, [fl("Name", inp("My provider", { focus: true })), fl("API type", sel("OpenAI-compatible"), { width: 220 })]),
  fl("Base URL", inp("https://api.example.com/v1")), fl("API key", inp("Paste your key", { ph: true })), fl("Extra headers (JSON)", inp("{ x-team: 12 }", { err: true }), { opt: true, err: "That isn't a JSON object of strings." }),
  gCap("MODELS"), box([H({ name: "Model row", width: "fill_container", padding: [10, 14], gap: 10 }, [fl("Model ID", inp("my-model-large")), fl("Context window", inp("200000"), { width: 130 }), fl("Max tokens", inp("8192"), { width: 110 }), V({ gap: 6 }, [T(" ", { fontSize: 12 }), H({ height: 30, gap: 7 }, [Fr({ width: 15, height: 15, cornerRadius: 4, fill: "$primary", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("check", { width: 11, height: 11, fill: "$onPrimary", strokeWidth: 3 })]), T("Reads pictures", { fontSize: 12 }), gBtn("trash-2", { width: 24, height: 24 }, { width: 13, height: 13 })])])]), H({ name: "Add model", width: "fill_container", height: 38, padding: [0, 14], gap: 8 }, [Ic("plus", { width: 13, height: 13, fill: "$ink2" }), T("Add model", { fontSize: 12.5, fill: "$ink2" })])]),
  H({ name: "Actions", width: "fill_container", gap: 8 }, [Sp(), gGhost("Cancel"), gPrimary("Save provider")]),
]);
Print("ok");
TakeScreenshot([byName("Settings — general"), byName("Settings — custom provider")]);
