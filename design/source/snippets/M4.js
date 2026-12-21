const t = Get(document, { depth: 1 }), kids = Array.isArray(t) ? t : t.children;
const fr = kids.find((c) => c.name === "Home — first run").id;
Update(byName("Samples", fr), { alignItems: "start" });
Print("ok");
