const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const Y = 24000;
// Editor with the menu open, Export selection's submenu showing.
const ed = Copy(TOP["Editor — dark"], document, { name: "Editor — app menu open", x: 0, y: Y });
const tl = Get(ed, (n, ctx) => (ctx.depth === 1 && n.name === "Top left" ? n.id : undefined), { depth: 1 })[0];
Update(tl + "/5BC59", { icon: "chevron-up", fill: "$ink" });
N(ed, at(mainMenu({ name: "App menu", hover: "Export selection" }), 10, 56));
N(ed, at(exp, 10 + W + 4, 56 + 288));
N(ed, ptr(10 + 204, 56 + 290));
// Home with the menu open, Open recent's submenu showing.
const ho = Copy(TOP["Home — dark"], document, { name: "Home — app menu open", x: 3080, y: Y });
const htl = Get(ho, (n, ctx) => (ctx.depth === 1 && n.name === "Top left" ? n.id : undefined), { depth: 1 })[0];
const chev = byName("Menu chevron", htl);
Update(chev, { icon: "chevron-up", fill: "$ink" });
N(ho, at(mainMenu({ name: "App menu", home: true, hover: "Open recent" }), 10, 56));
N(ho, at(recent, 10 + W + 4, 56 + 170));
N(ho, ptr(10 + 196, 56 + 182));
Print(ed + " " + ho);
