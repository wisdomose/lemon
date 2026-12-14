// Shader fills drawn without the editor: CanvasKit runs them on the CPU, as the editor does on its GPU.
// A file it can't find draws nothing (and says so).
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { drawNode } from "../src/render/draw.js";
import { HeadlessShaders, usesShaders } from "../src/render/headless-shaders.js";
import { getVars, toTree } from "../src/doc/store.js";
import { layout } from "../src/layout/layout.js";
import { assetLookup } from "../src/doc/assets.js";
import { put, setup } from "./helpers.js";

const RED = `
/** @resolution */
uniform vec2 u_resolution;
void main() {
  gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0);
}`;

async function pixel(url: string, files: Record<string, string>) {
  const { engine } = await setup();
  const { ck } = engine;
  const doc = new Y.Doc();
  put(doc, { id: "f", type: "frame", x: 0, y: 0, width: 20, height: 20, fill: ["#0000ff", { type: "shader", url }] } as Parameters<typeof put>[1]);
  const page = toTree(doc);
  const vars = getVars(doc);
  const boxes = layout(page, vars, engine.text);
  const shaders = new HeadlessShaders(ck, (u) => files[u] ?? null, assetLookup(doc));
  const surface = ck.MakeSurface(20, 20)!;
  drawNode({ ck, text: engine.text, vars, boxes, assets: assetLookup(doc), shaders }, surface.getCanvas(), page.children[0]!);
  shaders.flush();
  const img = surface.makeImageSnapshot();
  const px = img.readPixels(10, 10, { width: 1, height: 1, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB })!;
  img.delete();
  surface.delete();
  return { rgba: Array.from(px), problems: [...shaders.problems], node: page.children[0]! };
}

describe("shaders without the editor", () => {
  it("draws a shader fill over the fills below it", async () => {
    const { rgba, problems, node } = await pixel("red.glsl", { "red.glsl": RED });
    expect(problems).toEqual([]);
    expect(rgba).toEqual([255, 0, 0, 255]);
    expect(usesShaders(node)).toBe(true);
  });

  it("leaves a shader it can't find undrawn, and says why", async () => {
    const { rgba, problems } = await pixel("missing.glsl", {});
    expect(rgba).toEqual([0, 0, 255, 255]);
    expect(problems).toEqual(["missing.glsl not found"]);
  });
});
