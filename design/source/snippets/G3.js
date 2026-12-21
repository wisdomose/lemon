const mv = { "A · Citrus warm": [0, 6400], "B · Graphite pro": [1640, 6400], "C · Soft glass": [3280, 6400], "D · Bold playful": [4920, 6400], "Parts — shared": [6560, 6400] };
for (const [n, [x, y]] of Object.entries(mv)) Update(byName(n), { x, y });
N(document, T("Explorations — the four directions (B was picked)", { x: 0, y: 6300, fontFamily: "Geist", fontSize: 36, fontWeight: "600", letterSpacing: -1, fill: "$boardInk" }));
const sect = (t, y) => N(document, T(t, { x: 0, y, fontFamily: "Geist", fontSize: 28, fontWeight: "600", letterSpacing: -0.8, fill: "$boardInk" }));
sect("Agent states", 1030); sect("Home & settings", 2130); sect("Popovers & menus", 3230); sect("Components & tokens", 4330);
Print("ok");
