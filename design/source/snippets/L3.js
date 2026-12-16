sectionTitle("Dialogs & feedback", 15620, "Confirmations, toasts, save states, loading and errors.");
const sh = sheet("Dialogs & feedback — dark", 0, 15710);
const dlg = (name, title, body, actions, o = {}) => gIsl({ name, width: o.w ?? 380, layout: "vertical", padding: 20, gap: 12, cornerRadius: 12 }, [o.icon ? Fr({ width: 32, height: 32, cornerRadius: 8, fill: o.iconBg ?? "$island3", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic(o.icon, { width: 16, height: 16, fill: o.iconInk ?? "$ink2" })]) : null, T(title, { fontSize: 15, fontWeight: "600" }), Wrap(body, (o.w ?? 380) - 40, { fontSize: 12.5, fill: "$ink2" }), H({ name: "Actions", width: "fill_container", gap: 8 }, [o.left ?? null, Sp(), ...actions])]);
const dangerBtn = (t) => H({ name: "Danger " + t, height: 28, padding: [0, 12], cornerRadius: 6, fill: "$danger" }, [T(t, { fontSize: 12.5, fontWeight: "600", fill: "#FFFFFF" })]);
row(sh, "Confirmations", [
  cell("delete", dlg("Delete", "Delete “Pitch deck”?", "Drafts live only in Lemon, so this can't be undone.", [gGhost("Cancel"), dangerBtn("Delete")], { icon: "trash-2", iconInk: "$danger" }), "Danger fill only in the confirm step. Enter = Cancel here.", 380),
  cell("unsaved changes", dlg("Unsaved", "Save changes to “Coffee app”?", "You'll lose what changed since 10:42 if you don't save.", [gGhost("Cancel"), gPrimary("Save")], { left: gGhost("Don't save") })),
  cell("hide the agent box", dlg("Hide agent", "Hide the agent box on Home?", "You can bring it back in Settings → General.", [gGhost("Cancel"), gPrimary("Hide")])),
  cell("can't open", dlg("Cant open", "This file needs a newer Lemon", "“brand.pen” was saved by Lemon 1.2. You have 0.9.", [gGhost("Show in folder"), gPrimary("Update Lemon")], { icon: "file-warning", iconInk: "$warn" })),
], { gap: 24 });
const toast = (name, icon, ic, text, acts, o = {}) => H({ name: "Toast " + name, height: 44, padding: [0, 8, 0, 14], gap: 10, cornerRadius: 10, fill: "$island", stroke: "$line", strokeWidth: 1, effect: gsh }, [o.avatar ?? Ic(icon, { width: 15, height: 15, fill: ic }), T(text, { fontSize: 12.5 }), ...acts, gBtn("x", { width: 24, height: 24 }, { width: 12, height: 12, fill: "$ink3" })]);
const tAct = (t) => H({ name: "Act " + t, height: 28, padding: [0, 10], cornerRadius: 6, fill: "$island3" }, [T(t, { fontSize: 12, fontWeight: "600" })]);
row(sh, "Toasts (bottom centre, 4 s; hover keeps them)", [
  V({ gap: 12 }, [toast("done", "circle-check", "$ok", "Exported Order@2x.png", [tAct("Show in folder")]), toast("undo", "trash-2", "$ink2", "Deleted 3 layers", [tAct("Undo")]), toast("copied", "clipboard-check", "$ink2", "Copied as HTML + Tailwind", [])]),
  V({ gap: 12 }, [toast("error", "circle-alert", "$danger", "Couldn't save “Coffee app”: the disk is full", [tAct("Retry"), tAct("Save as…")]), toast("agent", "", "", "Claude finished the order screen", [tAct("Review")], { avatar: Fr({ width: 22, height: 22, cornerRadius: 6, fill: "$island3", stroke: "$agent", strokeWidth: 1.5 }) }), toast("update", "download", "$ink2", "Lemon 0.9 is ready", [tAct("Restart")])]),
], { gap: 40 });
const fileIsl = (state, right) => gIsl({ name: "File " + state, height: 40, layout: "horizontal", alignItems: "center", padding: [0, 12, 0, 8], gap: 8 }, [Fr({ width: 24, height: 24, cornerRadius: 6, fill: "$ink" }), T("Lemon", { fontSize: 13.5, fontWeight: "600" }), Div({ height: 18 }), T("Torra", { fontSize: 13, fill: "$ink2" }), M("/", { fontSize: 13, fill: "$ink3" }), T("Coffee app", { fontSize: 13, fontWeight: "600" }), right]);
row(sh, "Save state (in the file island)", [
  cell("saved", fileIsl("saved", M("saved", { fontSize: 10.5, fill: "$ink3" }))),
  cell("unsaved", fileIsl("unsaved", E({ width: 6, height: 6, fill: "$ink2" }))),
  cell("saving", fileIsl("saving", H({ gap: 5 }, [Ic("loader-circle", { width: 11, height: 11, fill: "$ink3" }), M("saving", { fontSize: 10.5, fill: "$ink3" })]))),
  cell("failed", fileIsl("failed", H({ gap: 5 }, [Ic("circle-alert", { width: 11, height: 11, fill: "$danger" }), M("not saved", { fontSize: 10.5, fill: "$danger" })])), "Click for the reason and Retry.", 300),
  cell("agent working", fileIsl("agent", H({ gap: 5 }, [E({ width: 6, height: 6, fill: "$agent" }), M("claude editing", { fontSize: 10.5, fill: "$agent" })]))),
], { gap: 20 });
const W = 360, Hh = 220;
row(sh, "Loading & empty", [
  cell("opening a file", stage(W, Hh, [V({ name: "Opening", x: 90, y: 70, width: 180, gap: 10, alignItems: "center" }, [Ic("loader-circle", { width: 20, height: 20, fill: "$ink2" }), T("Opening Coffee app", { fontSize: 13, fontWeight: "600" }), Fr({ name: "Track", width: 160, height: 4, cornerRadius: 2, fill: "$island3", layout: "none" }, [R({ x: 0, y: 0, width: 110, height: 4, cornerRadius: 2, fill: "$ink" })]), M("fonts 3 of 5", { fontSize: 10.5, fill: "$ink3" })])]), "After 300 ms only; fast opens show nothing.", W),
  cell("font missing", stage(W, Hh, [V({ name: "Missing", x: 40, y: 50, width: 280, padding: 14, gap: 8, cornerRadius: 10, fill: "$island", stroke: "$line", strokeWidth: 1 }, [H({ gap: 8 }, [Ic("type", { width: 14, height: 14, fill: "$warn" }), T("2 fonts aren't installed", { fontSize: 12.5, fontWeight: "600" })]), M("Söhne · GT Sectra", { fontSize: 11, fill: "$ink2" }), H({ gap: 6 }, [gGhost("Use Geist for now"), gGhost("Find them")])])]), "Shown once per file, as a card under the top bar.", W),
  cell("empty canvas", stage(W, Hh, [V({ name: "Empty", x: 50, y: 50, width: 260, gap: 8, alignItems: "center" }, [T("An empty page", { fontSize: 14, fontWeight: "600" }), Wrap("Press F to draw a frame, ⌘K to ask an agent, or drop an image.", 240, { fontSize: 12, fill: "$ink3", textAlign: "center" }), H({ gap: 6 }, [gKbd("F"), gKbd("⌘K")])])]), null, W),
  cell("offline", stage(W, Hh, [V({ name: "Offline", x: 40, y: 64, width: 280, padding: 14, gap: 6, cornerRadius: 10, fill: "$island", stroke: "$line", strokeWidth: 1 }, [H({ gap: 8 }, [Ic("wifi-off", { width: 14, height: 14, fill: "$ink2" }), T("You're offline", { fontSize: 12.5, fontWeight: "600" })]), Wrap("Editing works. Agents and web imports wait until you're back.", 250, { fontSize: 12, fill: "$ink3" })])]), null, W),
], { gap: 24 });
Print("ok");
TakeScreenshot([sh]);
