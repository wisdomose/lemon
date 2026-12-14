// Shaders outside the canvas: Present's screens and Export PDF draw shader fills and effects with the
// editor's own shader engine (canvas/shaders.ts), one kept for them. Pictures show each shader at its
// start (time 0); in Present, a screen with a shader that reads the time is drawn every frame, so it
// moves, from 0 when the screen opens.
import type { TreeNode } from "../doc/schema.js";
import { EditorShaders } from "./canvas/shaders.js";
import { assets, bridge, engine } from "./scene.js";
import { store } from "./store.js";

let host: EditorShaders | undefined;

/** The shader engine for pictures and Present, set for `pixels` per unit at `time` seconds (let go with `flush`). */
export function presentShaders(pixels: number, time = 0): EditorShaders {
  // A shader file read (or a picture it samples decoded) draws again what showed it.
  host ??= new EditorShaders(engine.ck, (url) => bridge.shaderSource(url), assets, () => store.set((s) => ({ docVersion: s.docVersion + 1 })));
  host.scale = pixels;
  host.pixel = 1 / pixels;
  host.time = () => time;
  return host;
}

/** The shader files `nodes` (and what is in them) use, but for nodes in `skip`. */
export function shaderUrls(nodes: readonly TreeNode[], skip: ReadonlySet<string> = new Set()): string[] {
  const urls = new Set<string>();
  const walk = (n: TreeNode) => {
    if (skip.has(n.id) || n.props.enabled === false) return;
    const { fill, effect } = n.props;
    for (const f of [fill, effect].flat()) if (f && typeof f === "object" && "type" in f && f.type === "shader" && f.url) urls.add(f.url);
    n.children.forEach(walk);
  };
  nodes.forEach(walk);
  return [...urls];
}

/** Whether any shader of `nodes` reads the time (it moves); false until its file has been read. */
export function moves(nodes: readonly TreeNode[], skip?: ReadonlySet<string>): boolean {
  const urls = shaderUrls(nodes, skip);
  if (!urls.length) return false;
  const h = presentShaders(1);
  return urls.some((url) => h.readsTime(url));
}

/** Reads the shader files of `nodes` first, for a picture made at once (Export PDF). */
export async function readShaders(nodes: readonly TreeNode[]): Promise<void> {
  const h = presentShaders(1);
  const urls = shaderUrls(nodes);
  for (const url of urls) h.source(url);
  // Each is read once: wait until every one has an answer.
  for (let tries = 0; tries < 100 && urls.some((url) => h.pending(url)); tries++) await new Promise((r) => setTimeout(r, 20));
}
