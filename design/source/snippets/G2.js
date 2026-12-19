N(document, T("Lemon · Graphite — screens", { x: 0, y: -120, fontFamily: "Geist", fontSize: 48, fontWeight: "600", letterSpacing: -1.5, fill: "$boardInk" }));
N(document, T("Designed in Lemon, by Lemon's own MCP tools. Dark first; light alongside.", { x: 0, y: -56, fontFamily: "Geist", fontSize: 18, fill: "$boardInk2" }));
const d = gScreen({ name: "Editor — dark", x: 0, y: 0 });
const l = gScreen({ name: "Editor — light", x: 1540, y: 0, mode: "light" });
TakeScreenshot([d.win, l.win]);
