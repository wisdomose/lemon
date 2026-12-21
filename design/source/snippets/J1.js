// Tidy: drop the zero-height guides from the measure cell.
for (const id of Get(byName("Canvas interactions — dark"), (n) => (n.name === "Guide" && n.height === 0 ? n.id : undefined), { depth: 99 })) Delete(id);
for (const id of Get(byName("Canvas interactions — light"), (n) => (n.name === "Guide" && n.height === 0 ? n.id : undefined), { depth: 99 })) Delete(id);
sectionTitle("Modes & surfaces", 10620, "Prototype, Present, comments, the browser and code: the screens the editor turns into.");
const Y = 10710;
// 1. Prototype mode.
const p = gScreen({ name: "Prototype mode", x: 0, y: Y, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers"] });
stripAgents(p.win); setMode(p.ids, "Prototype");
link(p.win, 516, 209, 552, 150); link(p.win, 640, 476, 772, 598); link(p.win, 552, 180, 520, 120, { c: "$ink3", w: 1 });
N(p.win, R({ name: "Source", x: 356, y: 196, width: 160, height: 28, stroke: "$select", strokeWidth: 1.5, cornerRadius: 4 }));
N(p.win, T("Paid", { x: 776, y: 564, fontSize: 11, fill: "$frameLabel" }));
N(p.win, V({ name: "Paid sheet", x: 776, y: 580, width: 180, height: 150, cornerRadius: 14, fill: "$t-paper", padding: 14, gap: 8, alignItems: "center", justifyContent: "center", effect: gsh }, [Fr({ width: 34, height: 34, cornerRadius: 17, fill: "$t-blue", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("check", { width: 18, height: 18, fill: "$t-white" })]), T("Paid with MB Way", { fontFamily: "$t-serif", fontSize: 16, fill: "$t-ink" }), T("€3.20 · Flat white", { fontSize: 10, fill: "$t-ink2" })]));
N(p.win, H({ name: "Flow chip", x: 346, y: 74, gap: 5, padding: [2, 7], cornerRadius: 4, fill: "$select" }, [Ic("play", { width: 10, height: 10, fill: "$onAccent" }), M("Start · Menu", { fontSize: 10, fill: "$onAccent" })]));
const card = (trig, act, dest, anim) => V({ name: "Interaction", width: "fill_container", padding: 8, gap: 6, cornerRadius: 7, fill: "$island2", stroke: "$line", strokeWidth: 1 }, [H({ width: "fill_container", gap: 6 }, [iSel(trig), gBtn("x", { width: 22, height: 22 }, { width: 12, height: 12 })]), iSel(act), H({ name: "Dest", width: "fill_container", height: 26, padding: [0, 6, 0, 8], gap: 6, cornerRadius: 5, fill: "$island" }, [Ic("frame", { width: 12, height: 12, fill: "$ink2" }), T(dest, { fontSize: 12 }), Sp(), Ic("chevron-down", { width: 11, height: 11, fill: "$ink3" })]), anim ? iRow2(iSel(anim), iField("", "300 ms")) : null, T("Only if a variable is…", { fontSize: 11.5, fill: "$ink3" })]);
N(p.win, iPanel("Interactions", [
  iHead("rows-3", "Row Galão", "LAYER"),
  iSec("INTERACTIONS", [iPlus()], [card("On click", "Navigate to", "Order", "Smart animate"), card("On hover", "Open overlay", "Price tip", null)]),
  iSec("SCROLL", [], [iSel("No scrolling"), H({ width: "fill_container" }, [T("Fixed while scrolling", { fontSize: 12, fill: "$ink2" }), Sp(), gSwitch(false)])]),
  iSec("FLOW", [], [H({ width: "fill_container", gap: 6 }, [M("start", { fontSize: 10.5, fill: "$ink3" }), iSel("Menu")]), iSel("iPhone 16 · 393 × 852"), gPrimary("Present  ⌘↵", "play")]),
], { x: 1176, y: 60 }));
N(p.win, gMenu({ name: "Action menu", x: 952, y: 196, width: 210 }, [gItem("Navigate to", null, { check: true, on: true }), gItem("Open overlay", null, { check: false }), gItem("Swap with", null, { check: false }), gItem("Close overlay", null, { check: false }), gItem("Back", null, { check: false }), gSep(), gItem("Open link", null, { check: false }), gItem("Set variable", null, { check: false }), gItem("Scroll to", null, { check: false })]));
// 2. Present — prototype.
const pp = N(document, Fr({ name: "Present — prototype", x: 1540, y: Y, width: 1440, height: 900, layout: "none", clip: true, fill: "$black", cornerRadius: 16, theme: { dir: "graphite", mode: "dark" } }));
N(pp, Fr({ name: "Device", x: 610, y: 120, width: 220, height: 430, cornerRadius: 34, fill: "#1B1C20", stroke: "#2A2C31", strokeWidth: 1, layout: "none" }));
N(pp, { type: "ref", ref: byName("Sample · Torra Order"), name: "Order screen", x: 630, y: 140 });
N(pp, R({ name: "Hotspot", x: 640, y: 452, width: 160, height: 26, cornerRadius: 13, fill: "#4B5BE633", stroke: "$select", strokeWidth: 1.5 }));
N(pp, H({ name: "Hint", x: 560, y: 590, gap: 8, padding: [6, 12], cornerRadius: 8, fill: "#FFFFFF14" }, [Ic("mouse-pointer-click", { width: 13, height: 13, fill: "#C9CCD2" }), T("Clicking empty space flashes what you can press", { fontSize: 12, fill: "#C9CCD2" })]));
N(pp, gIsl({ name: "Player bar", x: 520, y: 820, height: 44, layout: "horizontal", alignItems: "center", padding: [0, 8], gap: 4, theme: { dir: "graphite", mode: "dark" } }, [gBtn("arrow-left"), M("Order", { fontSize: 11.5, fill: "$ink" }), M("· 2 of 4 screens", { fontSize: 11, fill: "$ink3" }), Div({ height: 18 }), gBtn("rotate-ccw"), gBtn("smartphone"), gBtn("message-circle"), Div({ height: 18 }), H({ name: "Exit", height: 28, padding: [0, 10], gap: 6, cornerRadius: 6, fill: "$island3" }, [T("Exit", { fontSize: 12.5, fontWeight: "600" }), gKbd("esc")])]));
// 3. Present — slides.
const ps = N(document, Fr({ name: "Present — slides", x: 3080, y: Y, width: 1440, height: 900, layout: "none", clip: true, fill: "$black", cornerRadius: 16, theme: { dir: "graphite", mode: "dark" } }));
N(ps, V({ name: "Slide", x: 120, y: 60, width: 1200, height: 675, fill: "$t-night", padding: 80, gap: 22, justifyContent: "end" }, [M("SERIES A · 2027", { fontSize: 14, fill: "$t-sun", letterSpacing: 2 }), T("Torra Coffee Roasters", { fontFamily: "$t-serif", fontSize: 88, fill: "$t-white", lineHeight: 1 }), T("Small-batch beans, roasted every Tuesday, on 40 counters across Lisbon.", { fontFamily: "$t-font", fontSize: 22, fill: "#C8CCDA", width: 640, textGrowth: "fixed-width", lineHeight: 1.4 })]));
N(ps, gIsl({ name: "Slide bar", x: 560, y: 800, height: 44, layout: "horizontal", alignItems: "center", padding: [0, 8], gap: 4, theme: { dir: "graphite", mode: "dark" } }, [gBtn("chevron-left"), M("2 / 12", { fontSize: 11.5, fill: "$ink" }), gBtn("chevron-right"), Div({ height: 18 }), gBtn("grid-2x2"), gBtn("maximize"), Div({ height: 18 }), H({ name: "Exit", height: 28, padding: [0, 10], gap: 6, cornerRadius: 6, fill: "$island3" }, [T("Exit", { fontSize: 12.5, fontWeight: "600" }), gKbd("esc")])]));
N(ps, M("← → or space to move · the bar hides after 2 s", { x: 560, y: 860, fontSize: 11, fill: "#6B707B" }));
// 4. Comments mode.
const c = gScreen({ name: "Comments mode", x: 4620, y: Y, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers"] });
stripAgents(c.win); setTool(c.ids, "comment");
const pin = (x, y, ini, col, o = {}) => N(c.win, H({ name: "Pin " + ini, x, y, width: 28, height: 28, cornerRadius: [14, 14, 14, 3], fill: col, justifyContent: "center", stroke: o.on ? "$ink" : "$canvas", strokeWidth: 2, effect: gsh }, [T(ini, { fontSize: 11, fontWeight: "700", fill: "$onAccent" })]));
pin(690, 470, "R", "$t-sun", { on: true }); pin(900, 230, "M", "$agent2"); pin(450, 160, "2", "$island3");
N(c.win, gIsl({ name: "Thread", x: 724, y: 380, width: 300, layout: "vertical", padding: 12, gap: 10 }, [
  H({ width: "fill_container", gap: 8 }, [M("ORDER · PAY BAR", { fontSize: 10, fill: "$ink3", letterSpacing: 1.2 }), Sp(), gBtn("check", { width: 22, height: 22 }, { width: 13, height: 13 }), gBtn("ellipsis", { width: 22, height: 22 }, { width: 13, height: 13 })]),
  H({ gap: 8, alignItems: "start", width: "fill_container" }, [E({ width: 22, height: 22, fill: "$t-sun" }), V({ gap: 3, width: "fill_container" }, [H({ gap: 6 }, [T("Rita Alves", { fontSize: 12.5, fontWeight: "600" }), M("2h", { fontSize: 10.5, fill: "$ink3" })]), Wrap("Pay button should say MB Way, everyone here uses it. And make it bigger?", 240, { fontSize: 12.5 })])]),
  H({ width: "fill_container", gap: 6 }, [H({ name: "Apply", height: 26, padding: [0, 9], gap: 6, cornerRadius: 6, fill: "$primary" }, [Ic("sparkles", { width: 12, height: 12, fill: "$onPrimary" }), T("Apply with Claude", { fontSize: 12, fontWeight: "600", fill: "$onPrimary" })]), iSel("on a copy", { width: 100 })]),
  H({ name: "Reply", width: "fill_container", height: 30, padding: [0, 6, 0, 10], gap: 6, cornerRadius: 6, fill: "$island2", stroke: "$accent", strokeWidth: 1.5 }, [T("Reply…", { fontSize: 12.5, fill: "$ink3" }), Sp(), H({ name: "Send", width: 22, height: 22, cornerRadius: 5, fill: "$island3", justifyContent: "center" }, [Ic("arrow-up", { width: 12, height: 12, fill: "$ink3" })])])]));
N(c.win, Cur({ name: "Comment cursor", x: 1000, y: 140, fill: "$ink", width: 12, height: 17 }));
N(c.win, H({ name: "New pin", x: 1012, y: 150, width: 24, height: 24, cornerRadius: [12, 12, 12, 3], fill: "$island3", stroke: "$ink", strokeWidth: 1.5, justifyContent: "center" }, [Ic("plus", { width: 12, height: 12, fill: "$ink" })]));
const ci = (ini, col, who, when, txt, where, o = {}) => V({ name: "Comment " + who, width: "fill_container", padding: [10, 12], gap: 6, fill: o.on ? "$island3" : undefined, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [H({ gap: 7, width: "fill_container" }, [E({ width: 18, height: 18, fill: col }), T(who, { fontSize: 12, fontWeight: "600" }), M(when, { fontSize: 10, fill: "$ink3" }), Sp(), M(where, { fontSize: 10, fill: "$ink3" })]), Wrap(txt, 220, { fontSize: 12, fill: o.done ? "$ink3" : "$ink" }), o.replies ? M(o.replies, { fontSize: 10.5, fill: "$ink2" }) : null]);
N(c.win, iPanel("Comments", [H({ name: "Head", width: "fill_container", padding: [8, 6, 8, 12], gap: 7 }, [T("Comments", { fontSize: 13, fontWeight: "600" }), M("3 open", { fontSize: 10.5, fill: "$ink3" }), Sp(), gBtn("refresh-cw"), gBtn("ellipsis")]),
  H({ width: "fill_container", padding: [0, 12, 8, 12] }, [iSeg(["Open", "Resolved"], 0)]),
  ci("R", "$t-sun", "Rita Alves", "2h", "Pay button should say MB Way, everyone here uses it. And make it bigger?", "Order", { on: true, replies: "1 reply · Claude" }),
  ci("M", "$agent2", "Miguel", "5h", "Hero type feels small on phones.", "Home"),
  ci("2", "$island3", "You", "1d", "Try the menu with photos instead of icons.", "Menu", { replies: "2 replies" }),
  H({ width: "fill_container", padding: 12, gap: 6 }, [gGhost("Resolve all"), Sp(), gGhost("Apply all", "sparkles")])], { x: 1176, y: 60 }));
N(c.win, H({ name: "Mode hint", x: 560, y: 840, height: 32, padding: [0, 12], gap: 8, cornerRadius: 8, fill: "$island", stroke: "$line", strokeWidth: 1 }, [Ic("message-circle", { width: 13, height: 13, fill: "$ink2" }), T("Click anywhere to comment", { fontSize: 12 }), gKbd("C"), M("esc to leave", { fontSize: 10.5, fill: "$ink3" })]));
// 5. Browser — pick an element.
const b = gScreen({ name: "Browser — pick an element", x: 6160, y: Y, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers"] });
stripAgents(b.win); setTool(b.ids, "globe");
N(b.win, gIsl({ name: "Browser", x: 640, y: 60, width: 790, height: 830, layout: "vertical", clip: true }, [
  H({ name: "Toolbar", width: "fill_container", height: 44, padding: [0, 8], gap: 4, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [gBtn("arrow-left"), gBtn("arrow-right", {}, { fill: "$ink3" }), gBtn("rotate-cw"), H({ name: "Address", width: "fill_container", height: 28, padding: [0, 10], gap: 6, cornerRadius: 6, fill: "$island2" }, [Ic("lock", { width: 12, height: 12, fill: "$ink3" }), M("torra.pt", { fontSize: 11.5, fill: "$ink" }), M("/", { fontSize: 11.5, fill: "$ink3" })]), iSel("Desktop", { width: 96 }), gBtn("history"), gBtn("ellipsis"), gBtn("x")]),
  Fr({ name: "Page", width: "fill_container", height: "fill_container", layout: "none", fill: "$t-paper", clip: true }),
  H({ name: "Pick bar", width: "fill_container", height: 52, padding: [0, 10], gap: 8, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [H({ name: "Picking", height: 28, padding: [0, 10], gap: 6, cornerRadius: 6, fill: "$accentSoft" }, [Ic("square-dashed-mouse-pointer", { width: 13, height: 13, fill: "$accent" }), T("Picking an element", { fontSize: 12, fontWeight: "600", fill: "$accent" })]), M("click to import · esc to stop", { fontSize: 10.5, fill: "$ink3" }), Sp(), gGhost("Screenshot", "camera"), gGhost("Full page", "file-down"), gPrimary("Import element", "download")]),
]));
const page = byName("Page", byName("Browser", b.win));
N(page, { type: "ref", ref: byName("Sample · Torra Home"), name: "Torra live", x: 115, y: 40 });
N(page, R({ name: "Pick hover", x: 115 + 20, y: 40 + 92, width: 300, height: 70, fill: "#4B5BE61F", stroke: "$select", strokeWidth: 1.5 }));
N(page, H({ name: "Pick tag", x: 135, y: 112, padding: [2, 6], gap: 6, cornerRadius: 3, fill: "$select" }, [M("h1.hero-title", { fontSize: 10, fill: "$onAccent" }), M("300 × 70", { fontSize: 10, fill: "$onAccent" })]));
N(b.win, H({ name: "Import landing", x: 360, y: 560, width: 240, padding: [8, 10], gap: 8, cornerRadius: 8, fill: "$island", stroke: "$line", strokeWidth: 1, effect: gsh }, [Ic("loader-circle", { width: 13, height: 13, fill: "$agent" }), V({ gap: 2 }, [T("Importing the nav", { fontSize: 12, fontWeight: "600" }), M("layers, fonts, colours as tokens", { fontSize: 10, fill: "$ink3" })])]));
// 6. Code mode.
const k = gScreen({ name: "Code mode", x: 7700, y: Y, islands: ["Top left", "Modes", "Top right", "Tool rail", "Layers"] });
stripAgents(k.win); setMode(k.ids, "Code");
const tag = (t) => M(t, { fontSize: 11.5, fill: "$ink" }), at2 = (t) => M(t, { fontSize: 11.5, fill: "$ink3" }), str = (t) => M(t, { fontSize: 11.5, fill: "$ok" });
const ln = (n, kids, o = {}) => H({ name: "Line " + n, width: "fill_container", height: 20, padding: [0, 12], gap: 0, fill: o.on ? "$accentSoft" : undefined }, [M(String(n).padStart(2, " "), { fontSize: 11, fill: "$ink3", width: 28, textGrowth: "fixed-width" }), M("  ".repeat(o.i ?? 0), { fontSize: 11.5 }), ...kids]);
N(k.win, gIsl({ name: "Code", x: 890, y: 60, width: 540, height: 830, layout: "vertical", clip: true }, [
  H({ name: "Code head", width: "fill_container", height: 44, padding: [0, 8, 0, 12], gap: 8, stroke: "$line2", strokeWidth: { top: 0, right: 0, bottom: 1, left: 0 } }, [Ic("component", { width: 14, height: 14, fill: "$ink2" }), T("Order", { fontSize: 13, fontWeight: "600" }), Sp(), H({ name: "Lang", padding: 2, gap: 2, cornerRadius: 6, fill: "$island2" }, [H({ height: 22, padding: [0, 8], cornerRadius: 4, fill: "$island3" }, [T("Tailwind", { fontSize: 11.5, fontWeight: "600" })]), H({ height: 22, padding: [0, 8] }, [T("CSS", { fontSize: 11.5, fill: "$ink2" })]), H({ height: 22, padding: [0, 8] }, [T("JSON", { fontSize: 11.5, fill: "$ink2" })])]), gBtn("copy")]),
  V({ name: "Source", width: "fill_container", height: "fill_container", padding: [10, 0] }, [
    ln(1, [tag("<div "), at2("class="), str('"flex flex-col gap-4 bg-[#FBF8F1]"'), tag(">")]),
    ln(2, [tag("<header "), at2("class="), str('"flex justify-between px-5"'), tag(">")], { i: 1 }),
    ln(3, [tag("<span>"), M("9:41", { fontSize: 11.5 }), tag("</span>")], { i: 2 }),
    ln(4, [tag("</header>")], { i: 1 }),
    ln(5, [tag("<img "), at2("src="), str('"cup.svg"'), at2(" class="), str('"mx-auto w-24"'), tag(" />")], { i: 1 }),
    ln(6, [tag("<h1 "), at2("class="), str('"font-serif text-2xl"'), tag(">"), M("Flat white", { fontSize: 11.5 }), tag("</h1>")], { i: 1 }),
    ln(7, [tag("<p "), at2("class="), str('"text-xs text-[#6B6457]"'), tag(">")], { i: 1 }),
    ln(8, [M("Double ristretto, silky milk.", { fontSize: 11.5 })], { i: 2 }),
    ln(9, [tag("</p>")], { i: 1 }),
    ln(10, [tag("<SizePicker "), at2("value="), str('"M"'), tag(" />")], { i: 1 }),
    ln(11, [tag("<button "), at2("class="), str('"h-[52px] rounded-full bg-[#1E4FD8]"'), tag(">")], { i: 1, on: true }),
    ln(12, [M("Pay with MB Way", { fontSize: 11.5 })], { i: 2, on: true }),
    ln(13, [tag("</button>")], { i: 1, on: true }),
    ln(14, [tag("</div>")]),
  ]),
  V({ name: "Code foot", width: "fill_container", padding: 12, gap: 8, stroke: "$line2", strokeWidth: { top: 1, right: 0, bottom: 0, left: 0 } }, [T("Click a layer to jump to its line. Read-only: edits happen on the canvas.", { fontSize: 11.5, fill: "$ink3" }), H({ gap: 6 }, [gGhost("Download .zip", "download"), gPrimary("Turn it into an app", "sparkles")])]),
]));
N(k.win, R({ name: "Code link", x: 562, y: 452, width: 156, height: 30, stroke: "$select", strokeWidth: 1.5, cornerRadius: 15 }));
Print("ok");
TakeScreenshot([p.win, c.win]);
