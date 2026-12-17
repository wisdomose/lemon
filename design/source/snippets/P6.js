globalThis.MODE = "dark";
const t = Get(document, { depth: 1 }); const kids = Array.isArray(t) ? t : t.children;
const byN = {}, mode = {}, nm = {}; for (const c of kids) { byN[c.name] = c.id; mode[c.id] = c.theme ? c.theme.mode : ""; nm[c.id] = c.name; }
const LN = (n) => (n === "Editor — dark" ? "Editor — light" : n === "Home — dark" ? "Home — light" : n.endsWith(" — dark") ? n.replace(/ — dark$/, " — light") : n + " · light");
const CHM = { "Modes": ["qm1pQ", "lCkms", "fPiDi"], "Tool rail": ["cwpzE", "RyGeE", "V9rpM"], "Top right": ["inB8D"], "Top left": ["KD4UY", "5BC59", "GDmJo"] };
const CH0 = ["qm1pQ", "PXenJ", "ERPBp", "lCkms", "J27TU", "M8LDV", "fPiDi", "nW0HU", "eXzFF", "cwpzE", "Rjj8H", "Mf3AK", "N4cAf", "RyGeE", "2rjxf", "V9rpM", "l5mOA", "64HHr", "LeTKM", "inB8D", "KD4UY", "5BC59", "GDmJo"];
let fixed = 0, bad = 0, checked = 0;
for (const c of kids) {
  if (c.type !== "frame" || !c.theme || c.theme.mode !== (globalThis.MODE ?? "light")) continue;
  const refs = Get(c.id, (n, ctx) => (n.type === "ref" && ctx.depth === 1 && CHM[n.name] ? [n.id, n.name] : undefined), { depth: 1 });
  for (const [r, rn] of refs) for (const ch of CHM[rn]) {
    let n; try { n = Get(r + "/" + ch, { depth: 0 }); } catch (e) { continue; }
    if (!n || !n.interactions) continue; checked++;
    const wrong = n.interactions.some((i) => i.destination && mode[i.destination] && mode[i.destination] !== c.theme.mode);
    if (!wrong) continue;
    if (c.theme.mode !== "light") { bad++; continue; }
    Update(r + "/" + ch, { interactions: n.interactions.map((i) => (mode[i.destination] === "dark" && byN[LN(nm[i.destination])] ? { ...i, destination: byN[LN(nm[i.destination])] } : i)) }); fixed++;
  }
}
Print("checked " + checked + " overrides; fixed " + fixed + "; dark boards pointing at light " + bad);
