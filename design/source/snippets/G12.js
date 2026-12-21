const kit = byName("Graphite · Tokens & UI kit");
for (const row of Get(byName("Colour tokens", kit), { depth: 1 }).children.filter((c) => c.name.startsWith("Token "))) {
  const kids = Get(row.id, { depth: 1 }).children;
  Update(kids[0].id, { content: row.name.slice(6) });
  Update(kids[1].id, { width: 160 });
}
Update(byName("Graphite · Components"), { height: 1000 });
TakeScreenshot([byName("Colour tokens", kit)]);
