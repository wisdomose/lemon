const out = [];
for (const top of ["Popovers — dark", "Popovers — light"]) {
  const t = Get(document, { depth: 1 }); const kids = Array.isArray(t) ? t : t.children;
  const b = kids.find((c) => c.name === top) ?? kids.find((c) => /Popovers/.test(c.name) && (top.includes("light") ? /light/.test(c.name) : !/light/.test(c.name)));
  out.push(b.name + " " + b.id);
  Get(b.id, (n, ctx) => { if (ctx.depth <= 2) out.push("  ".repeat(ctx.depth) + n.name + " " + n.id + " " + n.type + " " + JSON.stringify(ctx.bounds)); }, { depth: 2 });
}
Print(out.join("\n"));
