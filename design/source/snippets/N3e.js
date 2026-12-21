const CP=[["2yY4b","Settings — MCP · light",4620,18238],["54mBs","Settings — skills · light",6160,18238],["pvtql","Settings — shortcuts · light",7700,18238],["1wbJC","Settings — custom provider · light",9240,18238]];
const out=[];
for (const [id,name,x,y] of CP) { const n=Copy(id, document, { name, x, y, theme: { dir: "graphite", mode: "light" } }); out.push(name+"="+n); }
Print(out.join("\n"));
