const CP=[["0GSxF","Agent — idle, composing · light",0,2100],["xcd8S","Agent — finished · light",1540,2100],["4Uvi1","Agent — thread open · light",3080,2100],["YBhHN","Agent — team of 3 · light",4620,2100],["vYJKt","Settings — agents · light",4620,3200]];
const out=[];
for (const [id,name,x,y] of CP) { const n=Copy(id, document, { name, x, y, theme: { dir: "graphite", mode: "light" } }); out.push(name+"="+n); }
Print(out.join("\n"));
