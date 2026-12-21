SetVariables({ "t-white": { type: "color", value: "#FFFFFF" }, board: { type: "color", value: "#0B0B0C" }, boardInk: { type: "color", value: "#EDEDED" }, boardInk2: { type: "color", value: "#8A8A8A" } });
partsId = byName("Parts — shared"); orderId = byName("Sample · Torra Order");
const ids = Get(partsId, (n) => (n.fill === "#FFFFFF" ? n.id : undefined), { depth: 99 });
for (const id of ids) Update(id, { fill: "$t-white" });
Update(partsId, { fill: "$board" });
const cup = Get(orderId, (n) => (n.icon === "cup-soda" ? n.id : undefined), { depth: 99 })[0];
Update(cup, { icon: "coffee" });
Print(ids.length);
