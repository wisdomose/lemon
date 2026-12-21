const CP=[["Roqsm","Home — list view · light",0,20358],["NqAcP","Home — rename · light",1540,20358],["xojYC","Home — design systems empty · light",3080,20358],["FbOO6","Home — first run · light",4620,20358],["XFw8l","Home — drop to open · light",6160,20358],["9F6T2","Dialogs & feedback — light",1772,21478]];
const out=[];
for (const [id,name,x,y] of CP) { const n=Copy(id, document, { name, x, y, theme: { dir: "graphite", mode: "light" } }); out.push(name+"="+n); }
Print(out.join("\n"));
