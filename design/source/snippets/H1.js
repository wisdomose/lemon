const roots = ["Agent — thread open", "Agent — team of 3", "Settings — agents", "Popovers & menus — dark", "Graphite · Components"];
const want = new Set(["3wWoY", "zqF6x", "0VUlk", "SuVBt", "d7P1j", "IINGu", "e80Eu"]);
const out = [];
const sum = (p) => { const { children, ...rest } = p; return { ...rest, children: (children || []).map((c) => c.id + ":" + c.type + ":" + c.name + (c.content ? ":" + c.content : "")) }; };
const walk = (n, parent) => {
  if (want.has(n.id) || (n.type === "text" && /^(CLAUDE|CODEX|DEEPSEEK|Sign in with ChatGPT)/.test(n.content))) out.push(JSON.stringify({ me: n.id + " " + (n.content ?? n.name), w: n.width, fill: n.fill, parent: sum(parent) }));
  for (const c of n.children ?? []) walk(c, n);
};
for (const r of roots) walk(Get(byName(r), { depth: 99 }), null);
Print(out.join("\n"));
