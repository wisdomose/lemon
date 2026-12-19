sectionTitle("Interaction states", 5500, "Every control in every state: rest, hover, pressed, keyboard focus, disabled, busy, error.");
const sh = sheet("States — dark", 0, 5590);
const P = (s, t = "Export") => {
  const b = H({ name: "Primary " + s, height: 28, padding: [0, 12], gap: 6, cornerRadius: 6, fill: s === "hover" ? "$primaryHover" : s === "pressed" ? "$primaryPress" : "$primary", opacity: s === "disabled" ? 0.35 : undefined }, [
    s === "busy" ? Ic("loader-circle", { width: 14, height: 14, fill: "$onPrimary" }) : null,
    T(s === "busy" ? "Exporting…" : t, { fontSize: 12.5, fontWeight: "600", fill: "$onPrimary" })]);
  return s === "focus" ? ring(b) : b;
};
const Gh = (s, t = "Share") => {
  const b = H({ name: "Ghost " + s, height: 28, padding: [0, 12], gap: 6, cornerRadius: 6, stroke: "$line", strokeWidth: 1, fill: s === "hover" ? "$hover" : s === "pressed" ? "$press" : "$island2", opacity: s === "disabled" ? 0.35 : undefined }, [T(t, { fontSize: 12.5, fontWeight: "600" })]);
  return s === "focus" ? ring(b) : b;
};
const IB = (s, icon = "play") => {
  const b = H({ name: "Icon " + s, width: 28, height: 28, cornerRadius: 6, justifyContent: "center", fill: s === "hover" ? "$hover" : s === "pressed" || s === "on" ? "$press" : undefined, opacity: s === "disabled" ? 0.35 : undefined }, [Ic(icon, { width: 15, height: 15, fill: s === "rest" || s === "disabled" ? "$ink2" : "$ink" })]);
  return s === "focus" ? ring(b) : b;
};
const D = (s) => H({ name: "Danger " + s, height: 28, padding: [0, 12], gap: 6, cornerRadius: 6, fill: s === "hover" ? "$danger" : "$island2", stroke: s === "hover" ? undefined : "$line", strokeWidth: s === "hover" ? undefined : 1 }, [T("Delete file", { fontSize: 12.5, fontWeight: "600", fill: s === "hover" ? "#FFFFFF" : "$danger" })]);
const S = ["rest", "hover", "pressed", "focus", "disabled"];
row(sh, "Buttons", [
  cell("primary", H({ gap: 10 }, [...S, "busy"].map((s) => V({ gap: 6, alignItems: "center" }, [P(s), M(s, { fontSize: 10, fill: "$ink3" })]))), "White in dark mode, black in light. One per surface.", 420),
  cell("secondary", H({ gap: 10 }, S.map((s) => V({ gap: 6, alignItems: "center" }, [Gh(s), M(s, { fontSize: 10, fill: "$ink3" })])))),
  cell("icon", H({ gap: 10 }, [...S, "on"].map((s) => V({ gap: 6, alignItems: "center" }, [IB(s), M(s, { fontSize: 10, fill: "$ink3" })])))),
  cell("danger", H({ gap: 10 }, ["rest", "hover"].map((s) => V({ gap: 6, alignItems: "center" }, [D(s), M(s, { fontSize: 10, fill: "$ink3" })]))), "Red only on hover and in the confirm step.", 180),
]);
const F = (s) => {
  const focus = s === "focus" || s === "typing", err = s === "error";
  const f = H({ name: "Field " + s, width: 200, height: 30, padding: [0, 10], gap: 6, cornerRadius: 6, fill: s === "hover" ? "$hover" : "$island2", stroke: focus ? "$accent" : err ? "$danger" : "$line", strokeWidth: focus || err ? 1.5 : 1, opacity: s === "disabled" ? 0.4 : undefined }, [
    T(s === "rest" || s === "hover" || s === "disabled" ? "Paste your key" : s === "error" ? "sk-ant-1234" : s === "typing" ? "sk-ant-api03" : "", { fontSize: 12.5, fill: s === "rest" || s === "hover" || s === "disabled" ? "$ink3" : "$ink" }),
    focus ? R({ name: "Caret", width: 1.5, height: 16, fill: "$accent" }) : null, Sp(), err ? Ic("circle-alert", { width: 14, height: 14, fill: "$danger" }) : null]);
  return V({ gap: 6 }, [f, err ? T("That key doesn't look right.", { fontSize: 11, fill: "$danger" }) : null]);
};
const NF = (s) => {
  const focus = s === "editing";
  return H({ name: "Number " + s, width: 118, height: 28, padding: [0, 8], gap: 8, cornerRadius: 6, fill: s === "hover" || s === "scrubbing" ? "$hover" : "$island2", stroke: focus ? "$accent" : s === "scrubbing" ? "$line" : undefined, strokeWidth: focus ? 1.5 : 1 }, [
    M("W", { fontSize: 10.5, fill: s === "scrubbing" ? "$ink" : "$ink3" }),
    M(s === "mixed" ? "Mixed" : s === "scrubbing" ? "412" : "390", { fontSize: 11.5, fill: s === "mixed" ? "$ink3" : "$ink" }),
    focus ? R({ name: "Caret", width: 1.5, height: 14, fill: "$accent" }) : null, Sp(),
    s === "scrubbing" ? Ic("move-horizontal", { width: 14, height: 14, fill: "$ink" }) : null]);
};
row(sh, "Fields", [
  cell("text field", H({ gap: 14, alignItems: "start" }, ["rest", "hover", "typing", "error", "disabled"].map((s) => V({ gap: 6 }, [F(s), M(s, { fontSize: 10, fill: "$ink3" })])))),
  cell("number field", H({ gap: 10, alignItems: "start" }, ["rest", "hover", "scrubbing", "editing", "mixed"].map((s) => V({ gap: 6 }, [NF(s), M(s, { fontSize: 10, fill: "$ink3" })]))), "Drag the letter to scrub; Shift = ×10. Click the number to type. Mixed when the selection differs.", 600),
]);
const Sel = (s) => V({ gap: 4 }, [
  H({ name: "Select " + s, width: 150, height: 28, padding: [0, 8, 0, 10], gap: 6, cornerRadius: 6, fill: s === "hover" ? "$hover" : "$island2", stroke: s === "open" ? "$accent" : "$line", strokeWidth: s === "open" ? 1.5 : 1 }, [M("opus-5.5", { fontSize: 11.5, fill: "$ink" }), Sp(), Ic(s === "open" ? "chevron-up" : "chevron-down", { width: 12, height: 12, fill: "$ink3" })]),
  s === "open" ? gMenu({ width: 150 }, [gItem("opus-5.5", null, { check: true, on: true }), gItem("sonnet-5.5", null, { check: false }), gItem("haiku-5.5", null, { check: false })]) : null]);
row(sh, "Pickers", [
  cell("select", H({ gap: 14, alignItems: "start" }, ["rest", "hover", "open"].map((s) => V({ gap: 6 }, [M(s, { fontSize: 10, fill: "$ink3" }), Sel(s)])))),
  cell("search", H({ gap: 14, alignItems: "start" }, [
    H({ name: "Search rest", width: 200, height: 30, padding: [0, 10], gap: 8, cornerRadius: 6, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [Ic("search", { width: 14, height: 14, fill: "$ink3" }), T("Search files", { fontSize: 12.5, fill: "$ink3" }), Sp(), gKbd("/")]),
    H({ name: "Search typing", width: 200, height: 30, padding: [0, 10], gap: 8, cornerRadius: 6, fill: "$island2", stroke: "$accent", strokeWidth: 1.5 }, [Ic("search", { width: 14, height: 14, fill: "$ink2" }), T("torra", { fontSize: 12.5 }), R({ name: "Caret", width: 1.5, height: 16, fill: "$accent" }), Sp(), M("4", { fontSize: 10.5, fill: "$ink3" }), Ic("x", { width: 13, height: 13, fill: "$ink3" })]),
    H({ name: "Search none", width: 200, height: 30, padding: [0, 10], gap: 8, cornerRadius: 6, fill: "$island2", stroke: "$accent", strokeWidth: 1.5 }, [Ic("search", { width: 14, height: 14, fill: "$ink2" }), T("zzz", { fontSize: 12.5 }), Sp(), M("no match", { fontSize: 10.5, fill: "$ink3" })]),
  ])),
]);
const Sw = (on, s) => H({ gap: 8 }, [Fr({ name: "Switch", width: 26, height: 15, cornerRadius: 8, fill: on ? (s === "hover" ? "$primaryHover" : "$primary") : s === "hover" ? "$press" : "$island3", layout: "horizontal", justifyContent: on ? "end" : "start", alignItems: "center", padding: 2, opacity: s === "disabled" ? 0.35 : undefined }, [E({ name: "Knob", width: 11, height: 11, fill: on ? "$onPrimary" : "$ink2" })])]);
const Cb = (st, dis) => Fr({ name: "Check " + st, width: 15, height: 15, cornerRadius: 4, fill: st === "off" ? "$island2" : "$primary", stroke: st === "off" ? "$line" : undefined, strokeWidth: 1, layout: "horizontal", justifyContent: "center", alignItems: "center", opacity: dis ? 0.35 : undefined }, st === "off" ? [] : [Ic(st === "on" ? "check" : "minus", { width: 11, height: 11, fill: "$onPrimary", strokeWidth: 3 })]);
const Seg = (hov) => H({ name: "Segmented", padding: 2, gap: 2, cornerRadius: 7, fill: "$island2", stroke: "$line", strokeWidth: 1 }, ["Low", "Medium", "High"].map((t, i) => H({ name: "Seg " + t, height: 24, padding: [0, 10], cornerRadius: 5, fill: i === 2 ? "$island3" : i === 1 && hov ? "$hover" : undefined }, [T(t, { fontSize: 12, fontWeight: i === 2 ? "600" : "400", fill: i === 2 || (i === 1 && hov) ? "$ink" : "$ink2" })])));
const Tabs = (hov) => H({ name: "Tabs", padding: 3, gap: 2, cornerRadius: 8, fill: "$island2" }, ["Recents", "Drafts", "Design systems"].map((t, i) => H({ name: "Tab " + t, height: 26, padding: [0, 10], cornerRadius: 6, fill: i === 0 ? "$island3" : i === 1 && hov ? "$hover" : undefined }, [T(t, { fontSize: 12.5, fontWeight: i === 0 ? "600" : "400", fill: i === 0 || (i === 1 && hov) ? "$ink" : "$ink2" })])));
row(sh, "Toggles & choices", [
  cell("switch", H({ gap: 16 }, [["off", false, "rest"], ["off hover", false, "hover"], ["on", true, "rest"], ["on hover", true, "hover"], ["disabled", true, "disabled"]].map(([l, on, s]) => V({ gap: 6, alignItems: "center" }, [Sw(on, s), M(l, { fontSize: 10, fill: "$ink3" })])))),
  cell("checkbox", H({ gap: 16 }, [["off", "off"], ["on", "on"], ["some", "some"], ["disabled", "on", true]].map(([l, st, d]) => V({ gap: 6, alignItems: "center" }, [Cb(st, d), M(l, { fontSize: 10, fill: "$ink3" })])))),
  cell("segmented · rest / hover", H({ gap: 12 }, [Seg(false), Seg(true)])),
  cell("tabs · rest / hover", H({ gap: 12 }, [Tabs(false), Tabs(true)])),
]);
const MI = (s) => H({ name: "Item " + s, width: 220, height: 28, padding: [0, 8], gap: 8, cornerRadius: 5, fill: s === "hover" || s === "keyboard" || s === "sub open" ? "$island3" : s === "danger hover" ? "$danger" : undefined, stroke: s === "keyboard" ? "$accent" : undefined, strokeWidth: s === "keyboard" ? 1 : undefined, opacity: s === "disabled" ? 0.4 : undefined }, [
  Ic(s.startsWith("danger") ? "trash-2" : "copy", { width: 14, height: 14, fill: s === "danger" ? "$danger" : s === "danger hover" ? "#FFFFFF" : "$ink2" }),
  T(s.startsWith("danger") ? "Delete" : s === "sub open" ? "Copy as" : "Duplicate", { fontSize: 12.5, fill: s === "danger" ? "$danger" : s === "danger hover" ? "#FFFFFF" : "$ink" }), Sp(),
  s === "sub open" ? Ic("chevron-right", { width: 12, height: 12, fill: "$ink" }) : M(s.startsWith("danger") ? "del" : "⌘D", { fontSize: 10.5, fill: s === "danger hover" ? "#FFFFFF" : "$ink3" })]);
row(sh, "Menu rows", [
  cell("menu item", H({ gap: 12, alignItems: "start" }, ["rest", "hover", "keyboard", "sub open", "disabled", "danger", "danger hover"].map((s) => V({ gap: 6 }, [MI(s), M(s, { fontSize: 10, fill: "$ink3" })]))), "Keyboard focus adds an accent outline so it reads apart from the mouse hover.", 400),
]);
const LR = (s) => {
  const sel = s.startsWith("selected"), dim = s === "hidden";
  const r = H({ name: "Layer " + s, width: 240, height: 28, padding: [0, 8, 0, 22], gap: 6, cornerRadius: 5, fill: sel ? "$accentSoft" : s === "hover" ? "$hover" : undefined, stroke: s === "drop inside" ? "$accent" : undefined, strokeWidth: s === "drop inside" ? 1.5 : undefined }, [
    Ic("chevron-right", { width: 11, height: 11, fill: "$ink3" }), Ic("hash", { width: 13, height: 13, fill: sel ? "$accent" : dim ? "$ink3" : "$ink2" }),
    s === "renaming" ? H({ name: "Rename", width: 120, height: 22, padding: [0, 6], cornerRadius: 4, fill: "$island2", stroke: "$accent", strokeWidth: 1.5 }, [T("Pay bar", { fontSize: 12.5 }), R({ name: "Caret", width: 1.5, height: 14, fill: "$accent" })]) : T("Pay bar", { fontSize: 12.5, fill: sel ? "$accent" : dim ? "$ink3" : "$ink", fontWeight: sel ? "600" : "400" }),
    Sp(),
    s === "hover" || s === "selected hover" ? H({ gap: 6 }, [Ic("eye", { width: 13, height: 13, fill: "$ink2" }), Ic("lock-open", { width: 13, height: 13, fill: "$ink2" })]) : null,
    s === "hidden" ? Ic("eye-off", { width: 13, height: 13, fill: "$ink3" }) : null,
    s === "locked" ? Ic("lock", { width: 13, height: 13, fill: "$ink2" }) : null,
    s === "agent editing" ? H({ name: "Badge", padding: [1, 6], cornerRadius: 3, fill: "$agent" }, [M("claude", { fontSize: 10, fill: "$onAgent" })]) : null]);
  if (s === "drop above") return V({ name: "Drop above", gap: 0 }, [Fr({ name: "Insert line", width: 240, height: 2, cornerRadius: 1, fill: "$accent" }), { ...r, name: "Layer drop above" }]);
  return r;
};
row(sh, "Layer rows", [
  cell("layer row", H({ gap: 12, alignItems: "start" }, ["rest", "hover", "selected", "selected hover", "renaming", "hidden", "locked", "agent editing", "drop above", "drop inside"].slice(0, 5).map((s) => V({ gap: 6 }, [LR(s), M(s, { fontSize: 10, fill: "$ink3" })])))),
]);
row(sh, "Layer rows (cont.)", [
  cell("layer row", H({ gap: 12, alignItems: "start" }, ["hidden", "locked", "agent editing", "drop above", "drop inside"].map((s) => V({ gap: 6 }, [LR(s), M(s, { fontSize: 10, fill: "$ink3" })]))), "Dragging a layer: a line shows where it lands; an outline means it goes inside that frame. Double-click a name to rename; Enter saves, Esc cancels.", 700),
]);
const Tab = (s) => H({ name: "File tab " + s, height: 28, padding: [0, 8, 0, 10], gap: 7, cornerRadius: 6, fill: s === "active" ? "$island3" : s === "hover" ? "$hover" : s === "dragging" ? "$island3" : undefined, effect: s === "dragging" ? gsh : undefined, stroke: s === "dragging" ? "$line" : undefined, strokeWidth: 1, opacity: undefined }, [
  T("Torra — coffee app", { fontSize: 12.5, fill: s === "rest" ? "$ink2" : "$ink", fontWeight: s === "active" ? "600" : "400" }),
  s === "dirty" ? E({ name: "Unsaved", width: 6, height: 6, fill: "$ink3" }) : s === "hover" || s === "active" ? Ic("x", { width: 12, height: 12, fill: "$ink3" }) : s === "close hover" ? H({ name: "Close", width: 16, height: 16, cornerRadius: 4, fill: "$press", justifyContent: "center" }, [Ic("x", { width: 12, height: 12, fill: "$ink" })]) : null]);
row(sh, "File tabs", [
  cell("tab", H({ gap: 12, alignItems: "start" }, ["rest", "hover", "active", "dirty", "close hover", "dragging"].map((s) => V({ gap: 6 }, [Tab(s), M(s, { fontSize: 10, fill: "$ink3" })]))), "Unsaved shows a dot; hovering swaps it for the close button. Middle-click closes. Drag to reorder.", 640),
]);
const Chip = (s) => H({ name: "Ctx " + s, height: 22, padding: [0, 6], gap: 4, cornerRadius: 4, fill: s === "hover" ? "$accent" : "$accentSoft" }, [M("@Order", { fontSize: 11, fill: s === "hover" ? "$onAccent" : "$accent" }), s === "hover" ? Ic("x", { width: 11, height: 11, fill: "$onAccent" }) : null]);
const Pill = (t, c) => H({ name: "Status " + t, gap: 5, height: 20, padding: [0, 7], cornerRadius: 10, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [E({ name: "Dot", width: 6, height: 6, fill: c }), M(t, { fontSize: 10.5, fill: "$ink2" })]);
row(sh, "Chips, status, keys", [
  cell("context chip · rest / hover", H({ gap: 10 }, [Chip("rest"), Chip("hover")]), "Hover shows remove.", 160),
  cell("status", H({ gap: 8 }, [Pill("connected", "$ok"), Pill("not signed in", "$ink3"), Pill("working", "$agent"), Pill("check failed", "$warn"), Pill("error", "$danger")])),
  cell("keys", H({ gap: 6 }, ["⌘K", "⇧⌘S", "esc", "↵", "tab"].map(gKbd))),
  cell("agent badge", H({ gap: 6 }, [H({ name: "Badge", padding: [1, 6], cornerRadius: 3, fill: "$agent" }, [M("claude", { fontSize: 10, fill: "$onAgent" })]), H({ name: "Badge", padding: [1, 6], cornerRadius: 3, fill: "$agent2" }, [M("codex", { fontSize: 10, fill: "$onAgent" })]), H({ name: "Badge", padding: [1, 6], cornerRadius: 3, fill: "$agent3" }, [M("claude 2", { fontSize: 10, fill: "$onAgent" })])])),
]);
const Tip = (t, k, below) => V({ name: "Tooltip " + t, gap: 0, alignItems: "center" }, [
  below ? R({ name: "Nub", width: 8, height: 8, fill: "$ink", rotation: 45 }) : null,
  H({ name: "Tip", height: 24, padding: [0, 8], gap: 8, cornerRadius: 5, fill: "$ink" }, [T(t, { fontSize: 11.5, fill: "$canvas", fontWeight: "500" }), k ? M(k, { fontSize: 10.5, fill: "$ink3" }) : null])]);
row(sh, "Feedback", [
  cell("tooltip", H({ gap: 16, alignItems: "center" }, [Tip("Frame", "F"), Tip("Present", "⌘↵"), Tip("Claude is editing this layer")]), "Shows after 500 ms, instantly when moving between tools.", 330),
  cell("busy", H({ gap: 18, alignItems: "center" }, [Ic("loader-circle", { width: 16, height: 16, fill: "$ink2" }),
    V({ gap: 4, width: 160 }, [Fr({ name: "Track", width: 160, height: 4, cornerRadius: 2, fill: "$island3", layout: "none" }, [R({ name: "Fill", x: 0, y: 0, width: 96, height: 4, cornerRadius: 2, fill: "$ink" })]), M("Exporting 3 of 5", { fontSize: 10.5, fill: "$ink3" })]),
    V({ name: "Skeleton", gap: 6 }, [R({ width: 140, height: 10, cornerRadius: 3, fill: "$island3" }), R({ width: 100, height: 10, cornerRadius: 3, fill: "$island3" })])])),
  cell("focus order", H({ gap: 10, alignItems: "center" }, [ring(Gh("rest", "Cancel")), P("rest", "Save")]), "Tab moves the accent ring; Enter presses, Esc closes.", 200),
]);
Print("ok");
TakeScreenshot([sh]);
