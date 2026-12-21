
const TOP = {}; { const t = Get(document, { depth: 1 }); for (const c of (Array.isArray(t) ? t : t.children)) TOP[c.name] = c.id; }
const LN = (n) => (n === "Editor — dark" ? "Editor — light" : n === "Home — dark" ? "Home — light" : n.endsWith(" — dark") ? n.replace(/ — dark$/, " — light") : n + " · light"); const S = (n) => TOP[LN(n)];
const go = (id, dest, o = {}) => { if (!id) return "miss"; Update(id, { interactions: [{ trigger: o.trigger ?? "click", action: "navigate", destination: S(dest), transition: o.t ?? "dissolve", duration: o.d ?? 200, ...(o.delay ? { delay: o.delay } : {}) }] }); return "ok"; };
const inW = (win, name) => byName(name, S(win));
const ref = (win, name) => Get(S(win), (n) => (n.type === "ref" && n.name === name ? n.id : undefined), { depth: 1 })[0];
const txtBtn = (win, label) => Get(S(win), (n) => (n.type === "frame" && (n.children ?? []).some((c) => c.type === "text" && c.content === label) ? n.id : undefined), { depth: 99 })[0];
const log = [];
const L = (k, r) => log.push(k + ":" + r);
const editors = ["Editor — dark", "Prototype mode", "Code mode", "Comments mode", "Browser — pick an element", "Agent — finished", "Agent — thread open", "Agent — team of 3", "Agent — reviewing changes", "Agent — idle, composing"];
for (const w of editors) {
  const m = ref(w, "Modes"), t = ref(w, "Tool rail"), tr = ref(w, "Top right"), tl = ref(w, "Top left");
  if (m) { L(w + " design", go(m + "/qm1pQ", "Editor — dark")); L(w + " proto", go(m + "/lCkms", "Prototype mode")); L(w + " code", go(m + "/fPiDi", "Code mode")); }
  if (t) { L(w + " sel", go(t + "/cwpzE", "Editor — dark")); go(t + "/RyGeE", "Comments mode"); go(t + "/V9rpM", "Browser — pick an element"); }
  if (tr) go(tr + "/inB8D", "Present — prototype", { t: "instant" });
  if (tl) go(tl + "/KD4UY", "Home — dark");
}
L("bar", go(ref("Editor — dark", "Command bar"), "Agent — idle, composing"));
L("send", go(inW("Agent — idle, composing", "Send"), "Agent — finished"));
L("review", go(txtBtn("Agent — finished", "Review changes"), "Agent — reviewing changes"));
L("thread", go(txtBtn("Agent — finished", "Open thread"), "Agent — thread open"));
for (const id of Get(S("Agent — reviewing changes"), (n) => (n.name === "Primary Keep all" || n.name === "Ghost Undo all" ? n.id : undefined), { depth: 99 })) go(id, "Editor — dark");
L("exit p", go(inW("Present — prototype", "Exit"), "Prototype mode", { t: "instant" }));
L("exit s", go(inW("Present — slides", "Exit"), "Editor — dark", { t: "instant" }));
L("browser x", go(byName("Btn x", inW("Browser — pick an element", "Toolbar")), "Editor — dark"));
Print(log.join("  "));
