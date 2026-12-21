const hits = Get(document, (n, ctx) => (/^(App menu|Submenu )/.test(n.name ?? "") ? n.name + " " + n.id + " d" + ctx.depth : undefined), { depth: 6 });
Print(hits.join("\n"));
