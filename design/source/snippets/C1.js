const dirs = ["citrus", "graphite", "glass", "bold"];
const th = (vals) => vals.map((value, i) => ({ value, theme: { dir: dirs[i], mode: "dark" } }));
SetVariables({ ink3: { type: "color", value: th(["#958D7D", "#7F848D", "#8A90A6", "#A39D91"]) }, frameLabel: { type: "color", value: th(["#9A9282", "#8A8F98", "#9298AE", "#CFC8BA"]) }, clear: { type: "color", value: "#FFFFFF00" } });
const tr = byName("Top right", byName("B · Window")); Update(tr, { x: 1112, width: 318 });
const { board, win } = scaffold({ name: "C · Soft glass", win: "C · Window", dir: "glass", x: 3280, kicker: "DIRECTION C", title: "Soft glass", titleWeight: "700", titleTrack: -1.5, accentName: "lilac",
  desc: "Prompt first. Frosted, rounded islands that let the work glow through; the conversation sits right where you type, and panels stay out of the way until needed.", fonts: ["Manrope", "JetBrains Mono"] });
Update(win, { theme: { dir: "glass", mode: "dark" } });
N(win, E({ name: "Glow A", x: -160, y: -220, width: 900, height: 760, fill: [{ type: "gradient", gradientType: "radial", colors: [{ color: "$glowA", position: 0 }, { color: "$clear", position: 1 }] }] }));
N(win, E({ name: "Glow B", x: 760, y: 380, width: 900, height: 760, fill: [{ type: "gradient", gradientType: "radial", colors: [{ color: "$glowB", position: 0 }, { color: "$clear", position: 1 }] }] }));
canvasContent(win, [300, 112], { handle: 9, handleFill: "$ink", handleR: 99, badgeR: 99, tagR: 99 });
TakeScreenshot([win]);
