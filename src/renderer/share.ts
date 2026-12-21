// Share a prototype: one HTML file that plays it in any browser, with no Lemon and no server (Lemon has
// none to host it on). Every screen, fixed layer, scroll area and swapped-in piece is drawn here as a
// picture, with where its hotspots are and what their links do; the file's player (share-player.ts)
// does the rest: links that set variables show and fade what follows them, browsers load their
// page and moving shaders run in the browser. Anything else that hangs on a variable stays as drawn.
import { toast } from "sonner";
import { contentBox, delayed, fixedLayers, fixedTop, hotspots, interactionsOf, overlayFrames, scrollAreas, scrollOf, smartParts, viewportOf, flowsOf, plainLook } from "../doc/prototype.js";
import type { ShaderFill, TreeNode, VariableValue, Vars } from "../doc/schema.js";
import { getThemes, getVariables } from "../doc/store.js";
import { varsFor } from "../doc/values.js";
import { layout } from "../layout/layout.js";
import { shaderUniforms, uniformNumbers, webglSource } from "../render/shader-source.js";
import type { Box } from "../layout/layout.js";
import { varsAt } from "../render/draw.js";
import { findNode, picture } from "../render/screenshot.js";
import { wholePictures } from "./export.js";
import { jpegOf } from "./pdf.js";
import { presentShaders, readShaders } from "./present-shaders.js";
import { slides } from "./present.js";
import { bridge, currentScene, doc, engine, type Scene } from "./scene.js";
import { getDevice } from "../doc/store.js";
import { SHAPES } from "./device.js";
import { player, type ShareData, type SharedFloat, type SharedLayer, type SharedScreen, type SharedShader } from "./share-player.js";
import { store } from "./store.js";

/** Pixels per unit in the pictures: sharp on high-density screens. */
const PIXELS = 2;

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * A shader the file runs itself, as Present does: a fill reading the time on a node holding nothing
 * else (a rectangle, an ellipse, an empty frame) that samples no pictures. Its source made ready for
 * WebGL 1.0, its uniforms' values, its corners.
 */
function movingShader(n: TreeNode): Omit<SharedShader, "id" | "x" | "y" | "w" | "h"> | null {
  if (n.children.length || n.props.enabled === false) return null;
  if (!(n.type === "rectangle" || n.type === "ellipse" || n.type === "frame")) return null;
  const fills = Array.isArray(n.props.fill) ? n.props.fill : n.props.fill ? [n.props.fill] : [];
  const f = fills.length === 1 && typeof fills[0] === "object" && fills[0].type === "shader" ? (fills[0] as ShaderFill) : null;
  if (!f?.url) return null;
  const source = presentShaders(1).source(f.url);
  if (!source) return null;
  const uniforms = shaderUniforms(source);
  if (!uniforms.some((u) => u.bound === "time") || uniforms.some((u) => u.type === "sampler2D")) return null;
  const count = (t: string) => (/4$/.test(t) ? 4 : /3$/.test(t) ? 3 : /2$/.test(t) ? 2 : 1);
  const r = n.props.cornerRadius;
  return {
    source: webglSource(source).source,
    uniforms: uniforms.map((u) => ({ name: u.name, type: u.type, ...(u.bound ? { bound: u.bound } : { value: uniformNumbers(f.uniforms?.[u.name] ?? u.default, count(u.type)) }) })),
    radius: n.type === "ellipse" ? "round" : typeof r === "number" ? [r, r, r, r] : Array.isArray(r) && r.every((x) => typeof x === "number") ? (r as number[]) : [0, 0, 0, 0],
  };
}

/** What the file shows, drawn from scene `s`, starting at frame `start`. */
export async function shareData(s: Scene, start: string, title: string): Promise<ShareData> {
  const frames = s.tree.children.filter((f) => f.type === "frame" && f.props.enabled !== false);
  const overlays = overlayFrames(s.tree);
  // Swaps show other nodes (a component, a frame), each drawn on its own; so is the node they replace
  // (out of its screen's picture, as Present does), unless it is a whole screen. Smart animate moves
  // their shared layers, both ways.
  const swapped = new Set<string>();
  const sources = new Set<string>();
  const smartPairs: [string, string][] = [];
  const top = new Set(frames.map((f) => f.id));
  // Variables links change: what shows or fades by one is drawn on its own (a float), and the file
  // shows, hides or fades it as they change.
  const settable = new Set<string>();
  const walk = (n: TreeNode, screen: string) => {
    for (const l of interactionsOf(n)) {
      if (l.action === "set" && l.variable) settable.add(l.variable);
      // Screens that smart-animate into each other (and back).
      if (l.action === "navigate" && l.destination && l.transition === "smart-animate") smartPairs.push([screen, l.destination], [l.destination, screen]);
      if (l.action !== "swap" || !l.destination) continue;
      swapped.add(l.destination);
      if (!top.has(n.id)) sources.add(n.id);
      if (l.transition === "smart-animate") smartPairs.push([n.id, l.destination], [l.destination, n.id]);
    }
    n.children.forEach((c) => walk(c, screen));
  };
  frames.forEach((f) => walk(f, f.id));
  const ref = (v: unknown) => (typeof v === "string" && v.startsWith("$") && settable.has(v.slice(1)) ? v.slice(1) : undefined);
  const follows = new Map<string, { show?: string; fade?: string }>();
  const findFollowers = (n: TreeNode) => {
    const show = ref(n.props.enabled);
    const fade = ref(n.props.opacity);
    if (show || fade) follows.set(n.id, { ...(show ? { show } : {}), ...(fade ? { fade } : {}) });
    n.children.forEach(findFollowers);
  };
  frames.forEach(findFollowers);
  /** The variables with some changed (their themes kept), as Present lays out what links set. */
  const cache = new Map<string, Vars>();
  const varsWith = (over: Record<string, VariableValue>): Vars => {
    const key = JSON.stringify(over);
    if (!cache.has(key)) {
      const variables = { ...getVariables(doc) };
      for (const [name, value] of Object.entries(over)) if (variables[name]) variables[name] = { type: variables[name]!.type, value };
      cache.set(key, varsFor(variables, getThemes(doc)));
    }
    return cache.get(key)!;
  };
  // Laid out with what they show switched on, so each has a place to show in.
  const shownOver = Object.fromEntries([...follows.values()].flatMap((f) => (f.show ? [[f.show, true] as const] : [])));
  const boxesOn = follows.size ? layout(s.tree, varsWith(shownOver), engine.text) : s.boxes;
  const ids = [...frames.map((f) => f.id), ...swapped];
  const assets = await wholePictures(s.tree, ids);
  await readShaders(ids.map((id) => findNode(s.tree, id)).filter((n): n is TreeNode => !!n));

  /** A picture of `nodes` over `region` as a data URL: a JPEG where nothing shows through, else a PNG. */
  const draw = async (nodes: TreeNode[], region: Box, transparent: boolean, hide: string[] = [], over?: { vars: Vars; boxes: typeof s.boxes }): Promise<string | null> => {
    if (region.w <= 0 || region.h <= 0) return null;
    const shaders = presentShaders(PIXELS);
    const base = over?.vars ?? s.vars;
    const vars = nodes[0] ? varsAt(s.tree, nodes[0].id, base) : base;
    const pic = picture(engine.ck, nodes, region, { boxes: over?.boxes ?? s.boxes, vars, text: engine.text, assets }, PIXELS, { transparent, ...(hide.length ? { hide: new Set(hide) } : {}), shaders });
    shaders.flush();
    if (transparent) return `data:image/png;base64,${base64(pic.png)}`;
    return `data:image/jpeg;base64,${base64(await jpegOf(pic.png, pic.width, pic.height))}`;
  };

  /** As Present's Layer: the picture without what is drawn elsewhere, its hotspots and its scroll areas. */
  const layer = async (nodes: TreeNode[], region: Box, transparent: boolean, cut: string[] = []): Promise<SharedLayer> => {
    const areas = scrollAreas(nodes, s.boxes);
    const held = areas.flatMap((a) => a.children.map((c) => c.id));
    const skip = new Set([...cut, ...held]);
    // What is in this layer (not in its scroll areas or what it cuts): floats, live pages, moving shaders.
    const inside: TreeNode[] = [];
    const gather = (n: TreeNode) => {
      if (skip.has(n.id)) return;
      inside.push(n);
      n.children.forEach(gather);
    };
    nodes.forEach(gather);
    const floats: SharedFloat[] = [];
    const floating = inside.filter((n) => follows.has(n.id)).map((n) => n.id);
    for (const id of floating) {
      const n = findNode(s.tree, id)!;
      const b = boxesOn.get(id);
      const f = follows.get(id)!;
      if (!b) continue;
      // Drawn shown and opaque: the file shows and fades it.
      const vars = varsWith({ ...shownOver, ...(f.fade ? { [f.fade]: 1 } : {}) });
      const image = await draw([n], b, true, floating.filter((o) => o !== id), { vars, boxes: boxesOn });
      if (image) floats.push({ id, x: b.x - region.x, y: b.y - region.y, w: b.w, h: b.h, image, ...f });
    }
    const pages = inside.flatMap((n) => {
      const b = s.boxes.get(n.id);
      return n.type === "browser" && n.props.enabled !== false && typeof n.props.url === "string" && n.props.url && b ? [{ id: n.id, url: n.props.url, x: b.x - region.x, y: b.y - region.y, w: b.w, h: b.h }] : [];
    });
    const moving: SharedShader[] = [];
    for (const n of inside) {
      const shader = movingShader(n);
      const b = s.boxes.get(n.id);
      if (shader && b) moving.push({ id: n.id, x: b.x - region.x, y: b.y - region.y, w: b.w, h: b.h, ...shader });
    }
    const out: SharedLayer = {
      image: await draw(nodes, region, transparent, [...cut, ...held, ...sources, ...floating]),
      w: region.w,
      h: region.h,
      spots: nodes.flatMap((n) => hotspots(n, s.boxes, skip, region)).map((h) => ({ id: h.id, ...h.box, links: h.links })),
      areas: [],
      ...(floats.length ? { floats } : {}),
      ...(pages.length ? { pages } : {}),
      ...(moving.length ? { shaders: moving } : {}),
    };
    for (const a of areas) {
      const box = s.boxes.get(a.id);
      const way = scrollOf(a, s.boxes);
      if (!box || !way) continue;
      const content = contentBox(a, s.boxes);
      out.areas.push({
        id: a.id,
        x: box.x - region.x,
        y: box.y - region.y,
        w: box.w,
        h: box.h,
        way,
        start: { left: box.x - content.x, top: box.y - content.y },
        layer: await layer(a.children, content, true),
      });
    }
    return out;
  };

  const screens: Record<string, SharedScreen> = {};
  for (const f of frames) {
    const box = s.boxes.get(f.id);
    if (!box) continue;
    const viewport = viewportOf(f, box);
    const fixed = viewport ? fixedLayers(f, box) : [];
    const transparent = overlays.has(f.id);
    const delay = delayed(f);
    screens[f.id] = {
      id: f.id,
      name: String(f.props.name ?? "Frame"),
      w: box.w,
      h: box.h,
      ...(viewport ? { viewport } : {}),
      layer: await layer([f], box, transparent, fixed.map((l) => l.id)),
      fixed: [],
      ...(delay ? { delay } : {}),
    };
    for (const l of fixed) {
      const b = s.boxes.get(l.id);
      if (b) screens[f.id]!.fixed.push({ id: l.id, x: b.x - box.x, top: fixedTop({ ...b, y: b.y - box.y }, box.h, viewport!), layer: await layer([l], b, true) });
    }
  }
  const pieces: ShareData["pieces"] = {};
  for (const id of new Set([...swapped, ...sources])) {
    const node = findNode(s.tree, id);
    const b = s.boxes.get(id);
    const image = node && b ? await draw([node], b, true) : null;
    if (image && b) pieces[id] = { image, w: b.w, h: b.h };
  }
  // Smart animate: each part's picture (a pair holding matched layers without them) and its place in its node.
  const smart: ShareData["smart"] = {};
  const parts = new Map<string, string | null>();
  const partPicture = async (id: string, own?: boolean) => {
    const key = `${id}|${own ? 1 : 0}`;
    if (!parts.has(key)) {
      const node = findNode(s.tree, id);
      const b = s.boxes.get(id);
      parts.set(key, node && b ? await draw([node], b, true, own ? node.children.map((c) => c.id) : []) : null);
    }
    return parts.get(key)!;
  };
  const place = async (id: string, root: string, own?: boolean) => {
    const b = s.boxes.get(id);
    const r = s.boxes.get(root);
    return b && r ? { image: await partPicture(id, own), x: b.x - r.x, y: b.y - r.y, w: b.w, h: b.h } : undefined;
  };
  for (const [a, b] of smartPairs) {
    const na = findNode(s.tree, a);
    const nb = findNode(s.tree, b);
    if (!na || !nb || smart[`${a}>${b}`]) continue;
    const list: NonNullable<ShareData["smart"]>[string] = [];
    for (const part of smartParts(na, nb)) {
      const look = (id: string) => {
        const n = findNode(s.tree, id);
        const l = n && plainLook(n, varsAt(s.tree, id, s.vars), part.own);
        if (!l) return null;
        const [r, g, bl, al] = l.color;
        return { color: `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(bl * 255)}, ${al})`, radius: l.radius, opacity: l.opacity };
      };
      const looks = part.from && part.to ? ([look(part.from), look(part.to)] as const) : null;
      list.push({
        ...(part.from ? { from: await place(part.from, a, part.own) } : {}),
        ...(part.to ? { to: await place(part.to, b, part.own) } : {}),
        ...(looks?.[0] && looks[1] ? { look: { from: looks[0], to: looks[1] } } : {}),
      });
    }
    smart[`${a}>${b}`] = list;
  }
  const flows = flowsOf(s.tree).filter((f) => screens[f.id]);
  const kind = getDevice(doc);
  const device = kind === "none" ? undefined : { kind, ...SHAPES[kind] };
  return { title, start, slides: slides(s.tree).map((f) => f.id), ...(flows.length ? { flows } : {}), ...(device ? { device } : {}), screens, pieces, ...(smartPairs.length ? { smart } : {}), vars: { ...s.vars } };
}

/** The file: the data and its player, on a black page that fits the screen. */
export function shareHtml(data: ShareData): string {
  // Safe inside a script: no "</script>" can end it early.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const title = data.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Lemon">
<title>${title}</title>
<style>
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
#app { position: fixed; inset: 0; user-select: none; -webkit-user-select: none; }
#app img { display: block; max-width: none; -webkit-user-drag: none; }
.scroll { scrollbar-width: none; }
.scroll::-webkit-scrollbar { display: none; }
.spot.click { cursor: pointer; }
.spot { border-radius: 2px; transition: background-color 0.3s, box-shadow 0.3s; }
#app.flash .spot.click { background: rgba(61, 153, 255, 0.25); box-shadow: 0 0 0 2px rgba(61, 153, 255, 0.6); }
</style>
</head>
<body>
<div id="app"></div>
<script>
(${player.toString()})(${json}, document.getElementById("app"));
</script>
</body>
</html>
`;
}

/** Saves the prototype as one HTML file, starting at the selected frame (else the first slide). */
export async function sharePrototype(): Promise<void> {
  const s = currentScene();
  if (!s) return;
  const frames = s.tree.children.filter((f) => f.type === "frame" && f.props.enabled !== false);
  const picked = store.get().selection.at(-1);
  const start = (picked && frames.find((f) => f.id === picked || !!findNode(f, picked))) || slides(s.tree)[0];
  if (!start) return void toast("Draw a frame first: each top-level frame is a screen.");
  const name = store.get().file.name.replace(/\.[^.]+$/, "") || "Prototype";
  const id = toast.loading("Making the prototype file…");
  try {
    const html = shareHtml(await shareData(s, start.id, name));
    toast.dismiss(id);
    if (await bridge.saveExport(new TextEncoder().encode(html), name.replace(/[\\/:*?"<>|]/g, "-"), "html")) toast.success("Saved the prototype: open it in any browser.");
  } catch (e) {
    toast.error(`Couldn't make the prototype file: ${e instanceof Error ? e.message : String(e)}`, { id });
  }
}
