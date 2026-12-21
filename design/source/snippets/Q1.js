const out = [];
// Drop Home from every File submenu: Home is already the first tab in the top bar.
const files = Get(document, (n) => (n.name === "Submenu File" ? n.id : undefined), { depth: 8 });
for (const f of files) { const h = byName("Item Home", f); if (h) Delete(h); }
out.push("file menus " + files.length);
// Sheets: shorten the two stages, lift the tooltip.
for (const sh of ["TgDFx", "wuyDy"]) {
  for (const st of Get(sh, (n) => (n.name === "Stage" ? n.id : undefined), { depth: 6 })) { const s = Get(st, { depth: 0 }); Update(st, { height: s.height - 29 }); }
  const tp = byName("Tooltip", sh); if (tp) { const t = Get(tp, { depth: 0 }); Update(tp, { y: t.y - 29 }); }
}
// Home screens: lift the recent submenu and the pointer to follow Open recent.
for (const b of ["Qaw64", "Nnp94"]) {
  const ids = Get(b, (n, ctx) => (ctx.depth === 1 && (n.name === "Submenu Open recent" || (n.name === "Arrow" && n.width === 12)) ? n.id : undefined), { depth: 1 });
  for (const id of ids) { const n = Get(id, { depth: 0 }); Update(id, { y: n.y - 29 }); }
  out.push(b + " moved " + ids.length);
}
Print(out.join("\n"));
