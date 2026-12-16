const t = Get(document, { depth: 1 }); const kids = Array.isArray(t) ? t : t.children;
const mode = {}; for (const c of kids) mode[c.id] = c.theme ? c.theme.mode : "";
const bad = [], cnt = { light: 0, dark: 0 };
for (const c of kids) {
  if (c.type !== "frame" || !c.theme) continue;
  Get(c.id, (n) => { for (const it of n.interactions ?? []) { if (!it.destination) continue; cnt[c.theme.mode]++; if (mode[it.destination] && mode[it.destination] !== c.theme.mode) bad.push(c.name + " > " + (n.name ?? n.id) + " -> " + it.destination); } }, { depth: 99 });
}
Print(JSON.stringify(cnt) + "\n" + bad.slice(0, 30).join("\n") + "\nbad=" + bad.length);
