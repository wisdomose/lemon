const CP=[["TFLWT","Agent flows — light",1992,15211],["FsPGx","Settings — general · light",0,18238],["IdZPv","Settings — appearance · light",1540,18238],["s9xa3","Settings — images · light",3080,18238]];
const out=[];
for (const [id,name,x,y] of CP) { const n=Copy(id, document, { name, x, y, theme: { dir: "graphite", mode: "light" } }); out.push(name+"="+n); }
Print(out.join("\n"));
