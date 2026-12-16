const dmRow = byName("Item Dark mode", "LFKA0");
const sw = byName("Switch", dmRow);
Update(sw, { fill: "$island3", justifyContent: "start" });
Update(byName("Knob", sw), { fill: "$ink2" });
Print("ok");
