const { board, win } = scaffold({ name: "B · Graphite pro", win: "B · Window", dir: "graphite", x: 1640, kicker: "DIRECTION B", title: "Graphite pro", titleWeight: "600", titleTrack: -2, accentName: "accent",
  desc: "A quiet instrument. Near-monochrome, hairlines, mono numerals, dense rows. The agent lives in a command bar and reports like a build log.", fonts: ["Geist", "Geist Mono"] });
canvasContent(win, [346, 104], { handle: 6, handleFill: "$ink", handleR: 0, badgeR: 3, tagR: 3, selW: 1 });
TakeScreenshot([board]);
