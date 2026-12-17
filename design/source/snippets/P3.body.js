const out = [];
for (const nm of ["Editor — app menu open", "Editor — app menu open · light", "Home — app menu open", "Home — app menu open · light"]) {
  const b = TOP[nm];
  const old = Get(b, (n, ctx) => (ctx.depth === 1 && (/^(App menu|Submenu )/.test(n.name ?? "") || (n.name === "Arrow" && n.width === 12)) ? n.id : undefined), { depth: 1 });
  for (const id of old) Delete(id);
  const home = nm.startsWith("Home");
  N(b, at(mainMenu({ hover: "File" }), 10, 56));
  N(b, at(fileMenu({ home, hover: home ? "Open recent" : undefined }), 10 + W + 4, 56));
  if (home) { N(b, at(recent, 10 + W + 4 + FW + 4, 56 + FY["Open recent"] - 5)); N(b, ptr(10 + W + 4 + 150, 56 + FY["Open recent"] + 8)); }
  else N(b, ptr(10 + 120, 56 + 12));
  out.push(nm + " -" + old.length);
}
Print(out.join("\n"));
