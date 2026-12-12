// Shader fills and effects where there is no editor (the CLI's pictures, the preview): the editor's way
// (CanvasKit RuntimeEffects, render/shader-effect.ts), run by CanvasKit on the CPU. Shader files are
// read when first drawn. A shader SkSL can't run (the editor draws it with WebGL) isn't drawn here.
import type { CanvasKit, Image, Shader } from "canvaskit-wasm";
import type { Box } from "../layout/layout.js";
import type { ShaderFill, TreeNode } from "../doc/schema.js";
import type { Assets } from "../doc/assets.js";
import { picture, type ShaderHost, type ShaderInputs, type ShaderResult } from "./draw.js";
import { ShaderEffects } from "./shader-effect.js";
import { encodeSdf, sdf, type Pixels } from "./sdf.js";

export class HeadlessShaders implements ShaderHost {
  /** Device pixels per node unit for the pictures shaders sample. */
  scale = 1;
  private effects: ShaderEffects;
  private sources = new Map<string, string | null>();
  /** What drawing made; let go by `flush`. */
  private made: (Image | Shader)[] = [];
  /** Why shaders couldn't be drawn, said once each. */
  readonly problems = new Set<string>();

  constructor(
    private ck: CanvasKit,
    /** A shader file's text (its url as the .pen file has it), or null. */
    private read: (url: string) => string | null,
    private assets: Assets,
  ) {
    this.effects = new ShaderEffects(ck);
  }

  flush(): void {
    for (const m of this.made) m.delete();
    this.made = [];
  }

  draw(node: TreeNode, url: string, uniforms: ShaderFill["uniforms"], box: Box, inputs: ShaderInputs): ShaderResult | null {
    if (!this.sources.has(url)) this.sources.set(url, this.read(url));
    const source = this.sources.get(url);
    if (!source) return (this.problems.add(`${url} not found`), null);
    if (box.w <= 0 || box.h <= 0) return null;
    const made = this.effects.make(source, {
      width: box.w,
      height: box.h,
      at: box,
      pixel: 1 / this.scale,
      ...(uniforms ? { values: uniforms } : {}),
      // Drawn still, as the editor draws a shader that isn't selected.
      time: 0,
      image: (name) => (name === "pencil:object" ? inputs.object() : name === "pencil:background" ? inputs.background() : (picture(this.ck, this.assets, name)?.image ?? null)),
      sdf: () => {
        const pixels = sdf(readPixels(this.ck, inputs.shape()), box);
        const images = pixels ? encodeSdf(this.ck, pixels) : null;
        if (images) this.made.push(images.distance, images.direction);
        return images;
      },
    });
    if ("error" in made) return (this.problems.add(`${url}: ${made.error}`), null);
    this.made.push(made);
    return { shader: made };
  }
}

function readPixels(ck: CanvasKit, i: Image | null): Pixels | null {
  if (!i) return null;
  const data = i.readPixels(0, 0, { width: i.width(), height: i.height(), colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB });
  return data ? { width: i.width(), height: i.height(), data: data as Uint8Array } : null;
}

/** Whether a node draws with shaders (a shader fill or effect), so a vector export shows it as a picture. */
export function usesShaders(node: TreeNode): boolean {
  const list = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []);
  return [...list(node.props.fill), ...list(node.props.effect)].some((f) => !!f && typeof f === "object" && (f as { type?: string }).type === "shader" && (f as { enabled?: unknown }).enabled !== false);
}
