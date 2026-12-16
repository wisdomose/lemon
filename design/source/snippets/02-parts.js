partsId = N(document, V({ name: "Parts — shared", x: 0, y: 1500, padding: 40, gap: 40, fill: "#1A1A1A", layout: "horizontal", alignItems: "start" }));
const st = (c, o = {}) => T(c, { fontFamily: "$t-font", fill: "$t-ink", fontSize: 7, ...o });
const coffee = (name, notes, price, tint) => V({ name: "Coffee " + name, width: "fill_container", fill: "#FFFFFF", cornerRadius: 6, stroke: "$t-line", strokeWidth: 0.5, clip: true }, [
  Fr({ name: "Bag", width: "fill_container", height: 64, fill: tint, layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("bean", { width: 22, height: 22, fill: "#FFFFFF" })]),
  V({ name: "Info", padding: [7, 8], gap: 2, width: "fill_container" }, [
    st(name, { fontSize: 8, fontWeight: "700" }),
    st(notes, { fontSize: 5.5, fill: "$t-ink2" }),
    H({ name: "Price row", width: "fill_container", justifyContent: "space_between", padding: [4, 0, 0, 0] }, [st(price, { fontSize: 7, fontWeight: "600" }), Ic("plus", { width: 9, height: 9, fill: "$t-blue" })]),
  ]),
]);
homeId = N(partsId, V({ name: "Sample · Torra Home", reusable: true, width: 600, height: 420, fill: "$t-paper", clip: true }, [
  H({ name: "Nav", width: "fill_container", padding: [10, 20], justifyContent: "space_between" }, [
    H({ name: "Brand", gap: 4 }, [E({ name: "Sun", width: 9, height: 9, fill: "$t-sun" }), st("torra", { fontSize: 11, fontWeight: "700", letterSpacing: -0.3 })]),
    H({ name: "Links", gap: 14 }, [st("Coffee", { fontSize: 6.5, fill: "$t-ink2" }), st("Cafés", { fontSize: 6.5, fill: "$t-ink2" }), st("Subscribe", { fontSize: 6.5, fill: "$t-ink2" })]),
    H({ name: "Order button", padding: [4, 9], cornerRadius: 99, fill: "$t-blue" }, [st("Order ahead", { fontSize: 6, fill: "#FFFFFF", fontWeight: "600" })]),
  ]),
  H({ name: "Hero", width: "fill_container", padding: [22, 20, 18, 20], gap: 18, alignItems: "center" }, [
    V({ name: "Copy", gap: 8, width: "fill_container" }, [
      st("ROASTED IN MARVILA SINCE 2016", { fontSize: 5, letterSpacing: 0.8, fill: "$t-blue", fontWeight: "600" }),
      T("Coffee that tastes like a Lisbon morning.", { fontFamily: "$t-serif", fontSize: 31, lineHeight: 1.02, fill: "$t-ink", textGrowth: "fixed-width", width: "fill_container" }),
      Wrap("Small-batch beans from three farms we know by name, roasted every Tuesday and on your counter by Thursday.", "fill_container", { fontFamily: "$t-font", fontSize: 7, fill: "$t-ink2" }),
      H({ name: "Buttons", gap: 6, padding: [4, 0, 0, 0] }, [
        H({ name: "Primary", padding: [5, 10], cornerRadius: 99, fill: "$t-ink" }, [st("Shop the roasts", { fontSize: 6.5, fill: "#FFFFFF", fontWeight: "600" })]),
        H({ name: "Secondary", padding: [5, 10], cornerRadius: 99, stroke: "$t-line", strokeWidth: 0.75 }, [st("Find a café", { fontSize: 6.5, fontWeight: "600" })]),
      ]),
    ]),
    Fr({ name: "Poster", width: 230, height: 196, cornerRadius: 8, clip: true, layout: "none", fill: [{ type: "gradient", gradientType: "linear", rotation: 180, colors: [{ color: "$t-blue", position: 0 }, { color: "$t-night", position: 1 }] }] }, [
      E({ name: "Sun disc", x: 128, y: 22, width: 78, height: 78, fill: "$t-sun" }),
      R({ name: "Tile row", x: 0, y: 150, width: 230, height: 46, fill: "$t-blue2", opacity: 0.18 }),
      Ic("coffee", { x: 30, y: 74, width: 86, height: 86, fill: "#FFFFFF" }),
    ]),
  ]),
  H({ name: "Roasts", width: "fill_container", padding: [4, 20], gap: 10 }, [
    coffee("Alfama", "Cacao · fig · orange peel", "€14", "$t-blue"),
    coffee("Graça", "Red apple · caramel", "€16", "$t-night"),
    coffee("Belém", "Hazelnut · brown sugar", "€13", "$t-ink2"),
    coffee("Marvila", "Jasmine · peach · bright", "€18", "$t-sun"),
  ]),
]));
const phone = (name, children) => V({ name, reusable: true, width: 180, height: 390, fill: "$t-paper", cornerRadius: 14, clip: true, stroke: "$t-line", strokeWidth: 0.5 }, [
  H({ name: "Status bar", width: "fill_container", padding: [7, 12, 4, 12], justifyContent: "space_between" }, [st("9:41", { fontSize: 6, fontWeight: "600" }), H({ name: "Indicators", gap: 3 }, [Ic("signal", { width: 7, height: 7, fill: "$t-ink" }), Ic("battery-full", { width: 8, height: 8, fill: "$t-ink" })])]),
  ...children,
]);
const row = (n, d, p) => H({ name: "Item " + n, width: "fill_container", padding: [6, 0], gap: 7, stroke: "$t-line", strokeWidth: { top: 0, right: 0, bottom: 0.5, left: 0 } }, [
  Fr({ name: "Thumb", width: 26, height: 26, cornerRadius: 6, fill: "$t-blue2", layout: "horizontal", justifyContent: "center", alignItems: "center" }, [Ic("coffee", { width: 12, height: 12, fill: "$t-blue" })]),
  V({ name: "Text", gap: 1, width: "fill_container" }, [st(n, { fontSize: 7, fontWeight: "600" }), st(d, { fontSize: 5.5, fill: "$t-ink2" })]),
  st(p, { fontSize: 7, fontWeight: "600" }),
]);
menuId = N(partsId, phone("Sample · Torra Menu", [
  V({ name: "Header", padding: [8, 12, 6, 12], gap: 2, width: "fill_container" }, [st("Bom dia, Rita", { fontSize: 6, fill: "$t-ink2" }), T("What are we brewing?", { fontFamily: "$t-serif", fontSize: 17, fill: "$t-ink", lineHeight: 1 })]),
  H({ name: "Chips", padding: [4, 12], gap: 4 }, [
    H({ name: "Chip on", padding: [3, 7], cornerRadius: 99, fill: "$t-ink" }, [st("Espresso", { fontSize: 5.5, fill: "#FFFFFF" })]),
    H({ name: "Chip", padding: [3, 7], cornerRadius: 99, stroke: "$t-line", strokeWidth: 0.5 }, [st("Filter", { fontSize: 5.5 })]),
    H({ name: "Chip 2", padding: [3, 7], cornerRadius: 99, stroke: "$t-line", strokeWidth: 0.5 }, [st("Pastry", { fontSize: 5.5 })]),
  ]),
  V({ name: "List", padding: [4, 12], width: "fill_container" }, [row("Galão", "Espresso, lots of milk", "€2.40"), row("Bica", "Short and strong", "€1.10"), row("Pingado", "A drop of milk", "€1.30"), row("Pastel de nata", "Still warm", "€1.50"), row("Flat white", "Alfama blend", "€3.20")]),
  Fr({ name: "Grow", width: "fill_container", height: "fill_container" }),
  H({ name: "Tab bar", width: "fill_container", padding: [8, 20, 12, 20], justifyContent: "space_between", stroke: "$t-line", strokeWidth: { top: 0.5, right: 0, bottom: 0, left: 0 } }, [Ic("house", { width: 10, height: 10, fill: "$t-blue" }), Ic("search", { width: 10, height: 10, fill: "$t-ink2" }), Ic("shopping-bag", { width: 10, height: 10, fill: "$t-ink2" }), Ic("user", { width: 10, height: 10, fill: "$t-ink2" })]),
]));
const seg = (l, on) => H({ name: "Size " + l, width: "fill_container", padding: [4, 0], justifyContent: "center", cornerRadius: 99, fill: on ? "#FFFFFF" : undefined }, [st(l, { fontSize: 6, fontWeight: on ? "700" : "400" })]);
orderId = N(partsId, phone("Sample · Torra Order", [
  Fr({ name: "Cup", width: "fill_container", height: 150, layout: "horizontal", justifyContent: "center", alignItems: "center", fill: [{ type: "gradient", gradientType: "radial", colors: [{ color: "$t-blue2", position: 0 }, { color: "$t-paper", position: 1 }] }] }, [Ic("cup-soda", { width: 64, height: 64, fill: "$t-blue" })]),
  V({ name: "Details", padding: [6, 12], gap: 6, width: "fill_container" }, [
    T("Flat white", { fontFamily: "$t-serif", fontSize: 18, fill: "$t-ink", lineHeight: 1 }),
    Wrap("Double ristretto, silky milk, Alfama blend.", "fill_container", { fontFamily: "$t-font", fontSize: 6, fill: "$t-ink2" }),
    H({ name: "Sizes", width: "fill_container", padding: 2, cornerRadius: 99, fill: "$t-line" }, [seg("S", false), seg("M", true), seg("L", false)]),
    H({ name: "Milk", width: "fill_container", justifyContent: "space_between", padding: [4, 0] }, [st("Oat milk", { fontSize: 6.5 }), Fr({ name: "Toggle", width: 18, height: 10, cornerRadius: 99, fill: "$t-blue" })]),
  ]),
  Fr({ name: "Grow", width: "fill_container", height: "fill_container" }),
  H({ name: "Pay bar", width: "fill_container", padding: [10, 12, 14, 12] }, [
    H({ name: "Pay button", width: "fill_container", padding: [7, 10], cornerRadius: 99, fill: "$t-blue", justifyContent: "space_between" }, [st("Pay with MB Way", { fontSize: 6.5, fill: "#FFFFFF", fontWeight: "600" }), st("€3.20", { fontSize: 6.5, fill: "#FFFFFF", fontWeight: "700" })]),
  ]),
]));
TakeScreenshot([partsId]);
