const lt = Copy("TgDFx", document, { name: "App menu — light", x: 1878, y: 22749, theme: { dir: "graphite", mode: "light" } });
const dmRow = byName("Item Dark mode", lt);
const sw = byName("Switch", dmRow);
Update(sw, { fill: "$island3", justifyContent: "start" });
Update(byName("Knob", sw), { fill: "$ink2" });
Print(lt);
