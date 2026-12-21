const CP=[["Yrsmn","Inspector & panels — light",1546,10597],["u4wy7","Prototype mode · light",0,14091],["XjJqa","Present — prototype · light",1540,14091],["ZbWIq","Present — slides · light",3080,14091]];
const out=[];
for (const [id,name,x,y] of CP) { const n=Copy(id, document, { name, x, y, theme: { dir: "graphite", mode: "light" } }); out.push(name+"="+n); }
Print(out.join("\n"));
