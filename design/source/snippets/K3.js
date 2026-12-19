const r = byName("Agent — reviewing changes");
const pos = { "Pay bar": [559, 454, 162, 28], "Oat milk": [559, 343, 162, 18], "Sizes": [559, 316, 162, 23] };
for (const [k, [x, y, w, h]] of Object.entries(pos)) { Update(byName("Change " + k, r), { x, y, width: w, height: h }); Update(byName("Change tag " + k, r), { x: k === "Oat milk" ? x + w + 6 : x, y: k === "Oat milk" ? y + 1 : y - 17 }); }
Update(byName("Before after", r), { x: 592, y: 78 });
TakeScreenshot([r]);
