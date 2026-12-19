const out = [];
for (const m of ["P3R0L", "kDaWb"]) {
  const n = Get(m, { depth: 0 });
  out.push(m + " x" + n.x + " y" + n.y + " w" + n.width);
  Get(m, (c, ctx) => { if (ctx.depth === 1) out.push("  " + c.name + " " + JSON.stringify(ctx.bounds)); }, { depth: 1 });
}
// siblings near it: labels at same parent
const p = Get("QV6Ej", (n, ctx) => (ctx.depth === 1 ? n.name + " " + n.id + " " + JSON.stringify(ctx.bounds) : undefined), { depth: 1 });
out.push(...p);
Print(out.join("\n"));
