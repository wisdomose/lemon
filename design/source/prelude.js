const N = (parent, spec) => {
  const { children, ...props } = spec;
  if (!props.name) props.name = props.type === "text" ? String(props.content).slice(0, 28) : props.type === "icon" ? props.icon : props.type;
  const id = Insert(parent, props);
  if (children) for (const c of children) if (c) N(id, c);
  return id;
};
const T = (content, o = {}) => ({ type: "text", content, fontFamily: "$ui", fontSize: 13, fill: "$ink", ...o });
const M = (content, o = {}) => T(content, { fontFamily: "$mono", fontSize: 11, fill: "$ink2", ...o });
const Ic = (icon, o = {}) => ({ type: "icon", library: "lucide", icon, width: 16, height: 16, fill: "$ink2", ...o });
const Fr = (o = {}, children) => ({ type: "frame", ...o, children });
const H = (o, children) => Fr({ layout: "horizontal", alignItems: "center", ...o }, children);
const V = (o, children) => Fr({ layout: "vertical", ...o }, children);
const R = (o = {}) => ({ type: "rectangle", ...o });
const E = (o = {}) => ({ type: "ellipse", ...o });
const Sp = (name = "spacer") => Fr({ name, width: "fill_container", height: 1 });
const Wrap = (content, width, o = {}) => T(content, { textGrowth: "fixed-width", width, lineHeight: 1.45, ...o });
const byName = (name, root) => Get(root ?? document, (n) => (n.name === name ? n.id : undefined), { depth: 99 })[0];
const Cur = (o = {}) => ({ type: "path", name: "Arrow", geometry: "M1 1 L1 17 L5.5 13 L8.6 20 L11.4 18.8 L8.4 12 L14 12 Z", viewBox: [0, 0, 15, 21], width: 15, height: 21, stroke: "$canvas", strokeWidth: 1.2, ...o });
const fixCursors = (root) => { for (const id of Get(root, (n) => (n.type === "icon" && n.icon === "mouse-pointer-2" && n.width === 20 ? n.id : undefined), { depth: 99 })) { const n = Get(id, { depth: 0 }); Replace(id, Cur({ x: n.x, y: n.y, fill: n.fill })); } };
const Div = (o = {}) => R({ name: "Divider", width: 1, height: 20, fill: "$line", ...o });
const HLine = (o = {}) => R({ name: "Rule", width: "fill_container", height: 1, fill: "$line2", ...o });
const scaffold = (c) => {
  const sw = (v, label) => V({ name: "Swatch " + label, gap: 6, alignItems: "center" }, [E({ name: "Dot", width: 30, height: 30, fill: v, stroke: "$line", strokeWidth: 1 }), M(label, { fontSize: 10, fill: "$ink2" })]);
  const board = N(document, V({ name: c.name, x: c.x, y: c.y ?? 0, padding: 48, gap: 32, fill: "$board", theme: { dir: c.dir, mode: "dark" }, placeholder: true }, [
    H({ name: "Header", width: 1440, justifyContent: "space_between", alignItems: "end" }, [
      V({ name: "Intro", gap: 10 }, [
        M(c.kicker, { fill: "$accent", letterSpacing: 1.5, fontSize: 12 }),
        T(c.title, { fontFamily: "$display", fontSize: c.titleSize ?? 52, fontWeight: c.titleWeight ?? "700", letterSpacing: c.titleTrack ?? -1.5, lineHeight: 1 }),
        Wrap(c.desc, 560, { fontSize: 16, fill: "$ink2" }),
      ]),
      H({ name: "System", gap: 40, alignItems: "end" }, [
        H({ name: "Palette", gap: 12 }, [sw("$canvas", "canvas"), sw("$island", "island"), sw("$island3", "raised"), sw("$ink", "ink"), sw("$ink2", "ink 2"), sw("$accent", c.accentName), sw("$agent", "agent"), sw("$agent2", "agent 2")]),
        V({ name: "Type", gap: 4 }, [T("Aa", { fontFamily: "$display", fontSize: 44, fontWeight: c.titleWeight ?? "600", lineHeight: 1 }), M(c.fonts[0], { fontSize: 11 }), M(c.fonts[1], { fontSize: 11 })]),
      ]),
    ]),
    Fr({ name: c.win, width: 1440, height: 900, layout: "none", clip: true, fill: c.canvasFill ?? "$canvas", cornerRadius: 16, stroke: "$line2", strokeWidth: 1 }),
  ]));
  const win = byName(c.win, board);
  return { board, win };
};
const canvasContent = (win, p, o = {}) => {
  const home = byName("Sample · Torra Home"), menu = byName("Sample · Torra Menu"), order = byName("Sample · Torra Order");
  const [x, y] = p;
  const lab = (t, lx, ly, lo = {}) => N(win, T(t, { x: lx, y: ly, fontSize: 11, fill: "$frameLabel", ...lo }));
  lab("Menu", x, y - 18); N(win, { type: "ref", ref: menu, name: "Menu screen", x, y });
  lab("Order", x + 204, y - 18, { fill: "$select", fontWeight: "600" }); N(win, { type: "ref", ref: order, name: "Order screen", x: x + 204, y });
  lab("Torra — Home", x + 408, y - 18); N(win, { type: "ref", ref: home, name: "Home page", x: x + 408, y });
  N(win, R({ name: "Agent shimmer", x: x + 204, y: y + 190, width: 180, height: 200, cornerRadius: [0, 0, 14, 14], fill: [{ type: "gradient", gradientType: "linear", rotation: 180, colors: [{ color: "$glowB", position: 0 }, { color: "$agent", position: 1 }] }], opacity: 0.22 }));
  const sx = x + 203, sy = y - 1, hs = o.handle ?? 7;
  N(win, R({ name: "Selection", x: sx, y: sy, width: 182, height: 392, stroke: "$select", strokeWidth: o.selW ?? 1.5, cornerRadius: 1 }));
  for (const [hx, hy] of [[sx - 3, sy - 3], [sx + 179, sy - 3], [sx - 3, sy + 389], [sx + 179, sy + 389]]) N(win, R({ name: "Handle", x: hx, y: hy, width: hs, height: hs, fill: o.handleFill ?? "$canvas", stroke: "$select", strokeWidth: 1.5, cornerRadius: o.handleR ?? 1 }));
  N(win, H({ name: "Size badge", x: sx + 57, y: sy + 399, padding: [3, 7], cornerRadius: o.badgeR ?? 6, fill: "$select" }, [M("390 × 844", { fontSize: 10, fill: "$onAccent" })]));
  const cursor = (cx, cy, color, who, what) => N(win, Fr({ name: "Cursor " + who, x: cx, y: cy, layout: "none", width: 260, height: 50 }, [
    Cur({ x: 0, y: 0, fill: color }),
    H({ name: "Tag", x: 14, y: 18, padding: [4, 9], gap: 6, cornerRadius: o.tagR ?? 10, fill: color, stroke: o.tagStroke, strokeWidth: o.tagStroke ? 2 : undefined }, [T(who, { fontSize: 11.5, fontWeight: "700", fill: "$onAccent" }), T(what, { fontSize: 11.5, fill: "$onAccent" })]),
  ]));
  cursor(x + 328, y + 342, "$agent", "Claude", "placing the pay bar");
  cursor(x + 630, y + 208, "$agent2", "Codex", "roasts grid");
};
const G = { "Top left": [10, 10], "Modes": [586, 10], "Top right": [1112, 10], "Tool rail": [10, 60], "Layers": [58, 60], "Inspector": [1176, 60], "Agent run": [465, 700], "Command bar": [465, 834] };
const gComp = (name) => byName("G/" + name, byName("Graphite · Components"));
const gScreen = (c) => {
  const win = N(document, Fr({ name: c.name, x: c.x, y: c.y, width: c.width ?? 1440, height: c.height ?? 900, layout: "none", clip: true, fill: "$canvas", cornerRadius: 16, stroke: "$line2", strokeWidth: 1, theme: { dir: "graphite", mode: c.mode ?? "dark" } }));
  if (c.canvas !== false) canvasContent(win, c.at ?? [346, 104], { handle: 6, handleFill: "$ink", handleR: 0, badgeR: 3, tagR: 3, selW: 1 });
  const ids = {};
  for (const name of c.islands ?? Object.keys(G)) { const [x, y] = (c.pos ?? {})[name] ?? G[name]; ids[name] = N(win, { type: "ref", ref: gComp(name), name, x, y }); }
  return { win, ids };
};
const stripAgents = (win) => { for (const n of ["Agent shimmer", "Cursor Claude", "Cursor Codex"]) { const id = byName(n, win); if (id) Delete(id); } };
const gsh = { type: "shadow", shadowType: "outer", offset: { x: 0, y: 8 }, blur: 24, color: "$shadow" };
const gIsl = (o, kids) => Fr({ fill: "$island", cornerRadius: 10, stroke: "$line", strokeWidth: 1, effect: gsh, ...o }, kids);
const gBtn = (icon, o = {}, io = {}) => H({ name: "Btn " + icon, width: 28, height: 28, cornerRadius: 6, justifyContent: "center", ...o }, [Ic(icon, { width: 15, height: 15, ...io })]);
const gCap = (t, o = {}) => M(t, { fontSize: 10, fill: "$ink3", letterSpacing: 1.2, ...o });
const gKbd = (t) => H({ name: "Kbd " + t, height: 20, padding: [0, 6], cornerRadius: 4, stroke: "$line", strokeWidth: 1, fill: "$island2" }, [M(t, { fontSize: 10.5, fill: "$ink2" })]);
const gChip = (t, o = {}) => H({ name: "Chip " + t, height: 22, padding: [0, 7], gap: 5, cornerRadius: 4, stroke: "$line", strokeWidth: 1, ...o }, [M(t, { fontSize: 11, fill: o.ink ?? "$ink2" })]);
const gPrimary = (t, icon) => H({ name: "Primary " + t, height: 28, padding: [0, 12], gap: 6, cornerRadius: 6, fill: "$primary" }, [...(icon ? [Ic(icon, { width: 14, height: 14, fill: "$onPrimary" })] : []), T(t, { fontSize: 12.5, fontWeight: "600", fill: "$onPrimary" })]);
const gGhost = (t, icon) => H({ name: "Ghost " + t, height: 28, padding: [0, 12], gap: 6, cornerRadius: 6, stroke: "$line", strokeWidth: 1, fill: "$island2" }, [...(icon ? [Ic(icon, { width: 14, height: 14, fill: "$ink2" })] : []), T(t, { fontSize: 12.5, fontWeight: "600" })]);
const gCursor = (win, x, y, color, who, what) => N(win, Fr({ name: "Cursor " + who, x, y, layout: "none", width: 260, height: 50 }, [Cur({ x: 0, y: 0, fill: color }), H({ name: "Tag", x: 14, y: 18, padding: [4, 9], gap: 6, cornerRadius: 3, fill: color }, [T(who, { fontSize: 11.5, fontWeight: "700", fill: "$onAccent" }), T(what, { fontSize: 11.5, fill: "$onAccent" })])]));
const gBar = (o = {}) => gIsl({ name: "Command bar (focused)", x: 465, y: 834, width: 560, height: 52, layout: "horizontal", alignItems: "center", padding: [0, 8, 0, 14], gap: 8, stroke: "$accent", ...o }, [
  Ic("sparkles", { width: 16, height: 16, fill: "$accent" }), T(o.typed ?? "Make the pay bar", { fontSize: 13.5, fill: "$ink" }), R({ name: "Caret", width: 1.5, height: 18, fill: "$accent" }), Sp(),
  H({ name: "Ctx", padding: [2, 6], cornerRadius: 4, fill: "$accentSoft" }, [M("@Order", { fontSize: 11, fill: "$accent" })]),
  H({ name: "Model", padding: [2, 6], gap: 3, cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M("opus-5.5", { fontSize: 11, fill: "$ink2" }), Ic("chevron-down", { width: 11, height: 11, fill: "$ink3" })]),
  H({ name: "Agents", padding: [2, 6], cornerRadius: 4, stroke: "$line", strokeWidth: 1 }, [M(o.agents ?? "×1", { fontSize: 11, fill: "$ink2" })]),
  Fr({ name: "Send", width: 32, height: 32, cornerRadius: 7, fill: "$primary", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("arrow-up", { width: 15, height: 15, fill: "$onPrimary" })]),
]);
const childId = (compName, childName) => byName(childName, gComp(compName));
const inst = (win, name) => byName(name, win);
const gMenu = (o, kids) => gIsl({ layout: "vertical", padding: [5, 5], gap: 1, cornerRadius: 9, ...o }, kids);
const gItem = (label, keys, o = {}) => H({ name: "Item " + label, width: "fill_container", height: 28, padding: [0, 8], gap: 8, cornerRadius: 5, fill: o.on ? "$island3" : undefined }, [
  ...(o.check !== undefined ? [Fr({ name: "Tick", width: 12, height: 12, layout: "horizontal", justifyContent: "center", alignItems: "center" }, o.check ? [Ic("check", { width: 12, height: 12, fill: "$ink" })] : [])] : []),
  ...(o.icon ? [Ic(o.icon, { width: 14, height: 14, fill: o.danger ? "$danger" : o.accent ? "$ink" : "$ink2" })] : []),
  T(label, { fontSize: 12.5, fill: o.danger ? "$danger" : o.accent ? "$ink" : o.dim ? "$ink3" : "$ink" }), Sp(),
  ...(o.right ?? []), ...(keys ? [M(keys, { fontSize: 10.5, fill: "$ink3" })] : []), ...(o.sub ? [Ic("chevron-right", { width: 12, height: 12, fill: "$ink3" })] : []),
]);
const gSep = () => R({ name: "Sep", width: "fill_container", height: 1, fill: "$line2" });
const gGroup = (t) => H({ name: "Group " + t, padding: [6, 8, 3, 8] }, [gCap(t)]);
const gSwitch = (on) => Fr({ name: "Switch", width: 26, height: 15, cornerRadius: 8, fill: on ? "$primary" : "$island3", layout: "horizontal", justifyContent: on ? "end" : "start", alignItems: "center", padding: 2 }, [E({ name: "Knob", width: 11, height: 11, fill: on ? "$onPrimary" : "$ink2" })]);
