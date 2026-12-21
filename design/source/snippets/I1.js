// Make room: the explorations move to the end of the file.
const top = Get(document, { depth: 1 }), kids = Array.isArray(top) ? top : top.children;
for (const c of kids) if (c.y >= 6300) Update(c.id, { y: c.y + 9000 });
const gv = (d, l) => ({ type: "color", value: [{ value: d, theme: { dir: "graphite", mode: "dark" } }, { value: l, theme: { dir: "graphite", mode: "light" } }] });
SetVariables({ primaryHover: gv("#FFFFFF", "#2A2D35"), primaryPress: gv("#C9CCD2", "#000000"), hover: gv("#212328", "#EEF0F3"), press: gv("#2B2E34", "#E2E5EA") });
Print("moved");
