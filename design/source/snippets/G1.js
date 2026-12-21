const gv = GetVariables().variables;
const light = { canvas: "#ECEDF0", dot: "#D8DADF", island: "#FFFFFF", island2: "#F3F4F6", island3: "#E8EAEE", line: "#DCDFE4", line2: "#ECEEF1", ink: "#14161B", ink2: "#565B66", ink3: "#6B707B", accent: "#4B5BE6", onAccent: "#FFFFFF", accentSoft: "#4B5BE61A", select: "#4B5BE6", agent: "#0A7F66", agent2: "#B45309", ok: "#0A7F66", warn: "#A86A06", danger: "#C93A3A", shadow: "#1A1D2414", glowA: "#4B5BE600", glowB: "#0A7F6600", frameLabel: "#6B707B" };
const upd = {};
for (const [k, val] of Object.entries(light)) upd[k] = { type: "color", value: [...gv[k].value.filter((e) => !(e.theme && e.theme.dir === "graphite" && e.theme.mode === "light")), { value: val, theme: { dir: "graphite", mode: "light" } }] };
upd.onAgent = { type: "color", value: [{ value: "#0B0F2A", theme: { dir: "graphite", mode: "dark" } }, { value: "#FFFFFF", theme: { dir: "graphite", mode: "light" } }] };
SetVariables(upd);
const winB = byName("B · Window");
sheet = N(document, Fr({ name: "Graphite · Components", x: 0, y: 4400, width: 1640, height: 1000, layout: "none", fill: "$canvas", cornerRadius: 16, theme: { dir: "graphite", mode: "dark" } }));
const place = { "Top left": [40, 64], "Modes": [440, 64], "Top right": [760, 64], "Tool rail": [40, 160], "Layers": [110, 160], "Inspector": [400, 160], "Agent run": [700, 160], "Command bar": [700, 330] };
for (const [name, [x, y]] of Object.entries(place)) {
  const src = byName(name, winB);
  const id = Copy(src, sheet, { x, y, name: "G/" + name, reusable: true });
}
N(sheet, T("Graphite · Components", { x: 40, y: 22, fontSize: 14, fontWeight: "600", fill: "$ink2" }));
TakeScreenshot([sheet]);
