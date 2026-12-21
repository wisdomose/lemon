const CP=[["bhR7V","Comments mode · light",4620,14091],["CZEct","Browser — pick an element · light",6160,14091],["aMXTN","Code mode · light",7700,14091],["xnmqy","Agent — reviewing changes · light",9240,14091]];
const out=[];
for (const [id,name,x,y] of CP) { const n=Copy(id, document, { name, x, y, theme: { dir: "graphite", mode: "light" } }); out.push(name+"="+n); }
Print(out.join("\n"));
