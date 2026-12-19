// The player inside a shared prototype (share.ts): a page of its own, with no Lemon around it. It is
// written into the file as text (`player.toString()`), so it uses nothing from outside itself: only the
// data it is given and the browser. It shows the pictures Lemon drew and does what their links say,
// as Present does: go to screens with their transitions, open and close overlays, swap in pieces, go
// back, follow delays, scroll frames and areas (fixed layers staying put). Keys: ← → move through the
// slides (Home and End to the ends), Backspace goes back, Escape closes the top overlay, R starts again.
import type { Interaction, OverlayPosition, Transition, VariableValue } from "../doc/schema.js";

export interface SharedSpot {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  links: Interaction[];
}
/** A picture of nodes over a region, its hotspots and its scroll areas (in the region's units). */
export interface SharedLayer {
  image: string | null;
  w: number;
  h: number;
  spots: SharedSpot[];
  areas: SharedArea[];
  /** Nodes shown or faded by variables links set, each drawn on its own. */
  floats?: SharedFloat[];
  /** Browsers showing a page: the page itself, live. */
  pages?: { id: string; url: string; x: number; y: number; w: number; h: number }[];
  /** Shader fills that read the time, run here. */
  shaders?: SharedShader[];
}
export interface SharedFloat {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  image: string;
  /** Shown while this variable is true. */
  show?: string;
  /** As opaque as this variable. */
  fade?: string;
}
export interface SharedShader {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Ready for WebGL 1.0 (render/shader-source's webglSource). */
  source: string;
  uniforms: { name: string; type: string; bound?: string; value?: number[] }[];
  radius: number[] | "round";
}
export interface SharedArea {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  way: { x: boolean; y: boolean };
  /** Where it opens scrolled to (its own box in its content). */
  start: { left: number; top: number };
  layer: SharedLayer;
}
export interface SharedScreen {
  id: string;
  name: string;
  w: number;
  h: number;
  /** Shown this tall at a time, the rest scrolling. */
  viewport?: number;
  layer: SharedLayer;
  fixed: { id: string; x: number; top: number; layer: SharedLayer }[];
  delay?: Interaction;
}
export interface SharedPlace {
  image: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A plain shape's look, changed smoothly by Smart animate: its colour (CSS), corners (or round) and opacity. */
export interface SharedLook {
  color: string;
  radius: number[] | "round";
  opacity: number;
}
export interface ShareData {
  title: string;
  start: string;
  slides: string[];
  screens: Record<string, SharedScreen>;
  /** What swaps show, and the nodes they replace, by node. */
  pieces: Record<string, { image: string; w: number; h: number }>;
  /** Smart-animated swaps ("from>to"): the layers moving, bottom first, each where it starts and ends (in its node). */
  smart?: Record<string, { from?: SharedPlace; to?: SharedPlace; look?: { from: SharedLook; to: SharedLook } }[]>;
  /** The device it is shown in (as Present shows it): its kind and the room it takes around the screen, in the window's pixels. */
  device?: { kind: string; side: number; top: number; bottom: number; body: number; screen: number };
  /** Where the prototype's flows start, by name (a menu offers them when there are any). */
  flows?: { id: string; name: string }[];
  /** The variables' values, for links that run only when one has a value. */
  vars: Record<string, VariableValue>;
}

export function player(data: ShareData, app: HTMLElement): void {
  const EASE = "cubic-bezier(0.3, 0, 0.2, 1)";
  const FROM: Record<string, [number, number]> = { left: [1, 0], right: [-1, 0], up: [0, 1], down: [0, -1] };
  type Open = { key: number; frame: string; els: HTMLElement[]; hover?: string; closeOutside: boolean; timer?: ReturnType<typeof setTimeout> };
  let slide = data.start;
  /** Where R goes back to: the start, or the flow chosen. */
  let begin = data.start;
  let history: string[] = [];
  let overlays: Open[] = [];
  let keys = 0;
  let k = 1;
  let device: HTMLElement | null = null;
  /** The screen on show (a move from it can smart-animate). */
  let shownSlide: string | null = null;
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  const scrolled: Record<string, { left: number; top: number }> = {};

  const holds = (l: Interaction) => !l.when || String(data.vars[l.when.variable]) === String(l.when.equals);
  const div = (style: Partial<CSSStyleDeclaration>, attrs: Record<string, string> = {}) => {
    const d = document.createElement("div");
    Object.assign(d.style, style);
    for (const [a, v] of Object.entries(attrs)) d.setAttribute(a, v);
    return d;
  };
  const px = (n: number) => `${n * k}px`;
  const shownHeight = (s: SharedScreen) => s.viewport ?? s.h;

  // Variables as links set them (as Present keeps them): what follows them shows, hides or fades.
  const startVars = { ...data.vars };
  const followers = new Set<{ el: HTMLElement; show?: string; fade?: string }>();
  function refresh() {
    for (const f of followers) {
      if (f.show) f.el.style.display = data.vars[f.show] === true || data.vars[f.show] === "true" ? "" : "none";
      if (f.fade) f.el.style.opacity = String(Math.max(0, Math.min(1, Number(data.vars[f.fade]) || 0)));
    }
  }
  function setVariable(l: Interaction) {
    if (!l.variable) return;
    const now = data.vars[l.variable];
    const next = typeof l.add === "number" ? (typeof now === "number" ? now : Number(now) || 0) + l.add : l.value !== undefined ? l.value : typeof now === "boolean" ? !now : undefined;
    if (next === undefined) return;
    data.vars[l.variable] = next;
    // What left the page is let go.
    for (const f of followers) if (!f.el.isConnected) followers.delete(f);
    refresh();
  }
  function resetVariables() {
    data.vars = { ...startVars };
    followers.clear();
  }

  /** Runs a shader that reads the time on `canvas`, every frame while it is on the page. */
  function runShader(canvas: HTMLCanvasElement, sh: SharedShader) {
    const dpr = devicePixelRatio || 1;
    const W = Math.max(1, Math.round(sh.w * k * dpr));
    const H = Math.max(1, Math.round(sh.h * k * dpr));
    canvas.width = W;
    canvas.height = H;
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true });
    if (!gl) return;
    const compile = (type: number, text: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, text);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }");
    const fs = compile(gl.FRAGMENT_SHADER, sh.source);
    // One that doesn't compile here leaves its still picture showing.
    if (!vs || !fs) return void (canvas.style.display = "none");
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return void (canvas.style.display = "none");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const start = performance.now();
    const frame = () => {
      if (!canvas.isConnected) return;
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform2f(at("_pen_scale"), W / sh.w, H / sh.h);
      gl.uniform2f(at("_pen_origin"), 0, 0);
      for (const u of sh.uniforms) {
        const loc = at(u.name);
        if (!loc) continue;
        const v = u.bound === "resolution" ? [sh.w, sh.h] : u.bound === "time" ? [(performance.now() - start) / 1000] : u.bound === "mouse" ? [sh.w / 2, sh.h / 2] : (u.value ?? [0]);
        if (u.type === "int" || u.type === "bool") gl.uniform1i(loc, Math.round(v[0] ?? 0));
        else if (u.type === "ivec2") gl.uniform2iv(loc, v.map(Math.round));
        else if (u.type === "ivec3") gl.uniform3iv(loc, v.map(Math.round));
        else if (u.type === "ivec4") gl.uniform4iv(loc, v.map(Math.round));
        else if (u.type === "vec2") gl.uniform2fv(loc, v);
        else if (u.type === "vec3") gl.uniform3fv(loc, v);
        else if (u.type === "vec4") gl.uniform4fv(loc, v);
        else gl.uniform1f(loc, v[0] ?? 0);
      }
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      canvas.dataset.frames = String(Number(canvas.dataset.frames ?? 0) + 1);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** Remembers and restores where a scroller was; drags it with the mouse, swallowing the click that ends a drag. */
  function scroller(el: HTMLElement, key: string, start: { left: number; top: number }) {
    requestAnimationFrame(() => {
      const at = scrolled[key];
      el.scrollLeft = at ? at.left : start.left * k;
      el.scrollTop = at ? at.top : start.top * k;
    });
    el.addEventListener("scroll", () => (scrolled[key] = { left: el.scrollLeft, top: el.scrollTop }));
    el.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      e.stopPropagation();
      const from = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
      let dragging = false;
      const move = (m: PointerEvent) => {
        const dx = m.clientX - from.x;
        const dy = m.clientY - from.y;
        if (!dragging && Math.hypot(dx, dy) < 4) return;
        dragging = true;
        el.scrollLeft = from.left - dx;
        el.scrollTop = from.top - dy;
      };
      const up = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        if (!dragging) return;
        const swallow = (c: Event) => (c.stopPropagation(), c.preventDefault());
        addEventListener("click", swallow, true);
        setTimeout(() => removeEventListener("click", swallow, true), 0);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
    });
  }

  function layerEl(layer: SharedLayer): HTMLElement {
    const box = div({ position: "relative", width: px(layer.w), height: px(layer.h) });
    if (layer.image) {
      const img = document.createElement("img");
      img.src = layer.image;
      img.draggable = false;
      Object.assign(img.style, { display: "block", width: px(layer.w), height: px(layer.h) });
      box.append(img);
    }
    for (const sh of layer.shaders ?? []) {
      const canvas = document.createElement("canvas");
      canvas.dataset.shader = sh.id;
      Object.assign(canvas.style, {
        position: "absolute", left: px(sh.x), top: px(sh.y), width: px(sh.w), height: px(sh.h), pointerEvents: "none",
        borderRadius: sh.radius === "round" ? "50%" : sh.radius.map(px).join(" "),
      });
      box.append(canvas);
      runShader(canvas, sh);
    }
    for (const f of layer.floats ?? []) {
      const img = document.createElement("img");
      img.src = f.image;
      img.draggable = false;
      img.dataset.follows = f.id;
      Object.assign(img.style, { position: "absolute", left: px(f.x), top: px(f.y), width: px(f.w), height: px(f.h), pointerEvents: "none" });
      followers.add({ el: img, show: f.show, fade: f.fade });
      box.append(img);
    }
    refresh();
    for (const pg of layer.pages ?? []) {
      // The page at the browser's own size, scaled to the screen's.
      const holder = div({ position: "absolute", left: px(pg.x), top: px(pg.y), width: px(pg.w), height: px(pg.h), overflow: "hidden" }, { "data-page": pg.id });
      const frame = document.createElement("iframe");
      frame.src = /^[a-z][a-z0-9+.-]*:/i.test(pg.url) ? pg.url : `https://${pg.url}`;
      frame.title = pg.url;
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups");
      Object.assign(frame.style, { position: "absolute", left: "0", top: "0", width: `${pg.w}px`, height: `${pg.h}px`, border: "0", background: "#fff", transform: `scale(${k})`, transformOrigin: "0 0" });
      holder.append(frame);
      box.append(holder);
    }
    for (const spot of layer.spots) box.append(spotEl(spot));
    for (const a of layer.areas) {
      const area = div(
        { position: "absolute", left: px(a.x), top: px(a.y), width: px(a.w), height: px(a.h), overflowX: a.way.x ? "auto" : "hidden", overflowY: a.way.y ? "auto" : "hidden" },
        { "data-scroll-area": a.id, class: "scroll" },
      );
      area.append(layerEl(a.layer));
      scroller(area, a.id, a.start);
      box.append(area);
    }
    return box;
  }

  /**
   * Smart animate's layers into `into` (a swap's place, or a screen): each shared layer moves and resizes
   * from its place to its new one, its old picture giving way to its new one; a plain shape changes its
   * colour, corners and opacity instead. Layers on one side only fade.
   */
  function smartInto(into: HTMLElement, parts: NonNullable<ShareData["smart"]>[string], options: KeyframeAnimationOptions): Animation[] {
    const anims: Animation[] = [];
    const at = (p: SharedPlace) => ({ left: px(p.x), top: px(p.y), width: px(p.w), height: px(p.h) });
    const css = (l: SharedLook) => ({ backgroundColor: l.color, borderRadius: l.radius === "round" ? "50%" : l.radius.map(px).join(" "), opacity: String(l.opacity) });
    for (const part of parts) {
      if (part.look && part.from && part.to) {
        const box = div({ position: "absolute", ...at(part.from), ...css(part.look.from) }, { "data-smart-look": "" });
        anims.push(box.animate([{ ...at(part.from), ...css(part.look.from) }, { ...at(part.to), ...css(part.look.to) }], options));
        into.append(box);
        continue;
      }
      const box = div({ position: "absolute", ...at((part.to ?? part.from)!) });
      const img = (p: SharedPlace) => {
        const i = document.createElement("img");
        if (p.image) i.src = p.image;
        Object.assign(i.style, { position: "absolute", inset: "0", width: "100%", height: "100%", visibility: p.image ? "visible" : "hidden" });
        box.append(i);
        return i;
      };
      if (part.from && part.to) {
        anims.push(box.animate([at(part.from), at(part.to)], options));
        anims.push(img(part.from).animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], options));
        anims.push(img(part.to).animate([{ opacity: 0 }, { opacity: 1 }], options));
      } else anims.push(img((part.to ?? part.from)!).animate([{ opacity: part.to ? 0 : 1 }, { opacity: part.to ? 1 : 0 }], options));
      into.append(box);
    }
    return anims;
  }

  function spotEl(spot: SharedSpot): HTMLElement {
    const clicks = spot.links.filter((l) => l.trigger === "click");
    const hovers = spot.links.filter((l) => l.trigger === "hover");
    const el = div({ position: "absolute", left: px(spot.x), top: px(spot.y), width: px(spot.w), height: px(spot.h) }, { "data-hotspot": spot.id, class: clicks.length ? "spot click" : "spot" });
    // What shows in the node's place: the node itself (drawn on its own when a swap can replace it), or what a swap put there.
    let current = spot.id;
    let holder = div({ position: "absolute", left: "0", top: "0", pointerEvents: "none" });
    let running: Animation[] = [];
    const picture = (id: string, style: Partial<CSSStyleDeclaration> = {}) => {
      const piece = data.pieces[id];
      if (!piece) return null;
      const img = document.createElement("img");
      img.src = piece.image;
      img.draggable = false;
      img.dataset.swapPicture = id;
      Object.assign(img.style, { position: "absolute", left: "0", top: "0", width: px(piece.w), height: px(piece.h), pointerEvents: "none", ...style });
      return img;
    };
    const settle = (id: string) => {
      const next = div({ position: "absolute", left: "0", top: "0", pointerEvents: "none" });
      const img = picture(id);
      if (img) next.append(img);
      holder.replaceWith(next);
      holder = next;
    };
    el.append(holder);
    settle(current);
    const swap = (to: string | null, l: Interaction) => {
      const next = to ?? spot.id;
      if (next === current) return;
      const from = current;
      current = next;
      running.forEach((a) => a.cancel());
      running = [];
      const kind = l.transition ?? "instant";
      const options: KeyframeAnimationOptions = { duration: l.duration ?? 300, easing: EASE, fill: "both" };
      if (kind === "instant" || !options.duration) return settle(next);
      const moving = div({ position: "absolute", left: "0", top: "0", pointerEvents: "none" }, { "data-swap-moving": kind });
      const parts = kind === "smart-animate" ? data.smart?.[`${from}>${next}`] : undefined;
      if (parts) running.push(...smartInto(moving, parts, options));
      else {
        // Dissolve: the new node fades in over the old, which goes once it is halfway.
        const old = picture(from);
        const now = picture(next);
        if (old) (moving.append(old), running.push(old.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], options)));
        if (now) (moving.append(now), running.push(now.animate([{ opacity: 0 }, { opacity: 1 }], options)));
      }
      holder.replaceWith(moving);
      holder = moving;
      const mine = running;
      Promise.all(mine.map((a) => a.finished)).then(
        () => mine === running && settle(next),
        () => {},
      );
    };
    const run = (l: Interaction, hover: boolean) => {
      if (l.action === "swap") return swap(hover || current === spot.id ? (l.destination ?? null) : null, l);
      follow(l, el, hover ? spot.id : undefined);
    };
    el.addEventListener("click", (e) => {
      if (!clicks.length) return;
      e.stopPropagation();
      clicks.filter(holds).forEach((l) => run(l, false));
    });
    el.addEventListener("mouseenter", () => hovers.filter(holds).forEach((l) => run(l, true)));
    el.addEventListener("mouseleave", () => {
      for (const l of hovers) {
        if (l.action === "swap") swap(null, l);
        const open = overlays.find((o) => o.hover === spot.id);
        if (l.action === "overlay" && open) open.timer = setTimeout(() => close(open.key), 120);
      }
    });
    return el;
  }

  function screenEl(screen: SharedScreen): HTMLElement {
    if (!screen.viewport) return layerEl(screen.layer);
    const frame = div({ position: "relative", overflow: "hidden", width: px(screen.w), height: px(screen.viewport) });
    const scroll = div({ position: "absolute", inset: "0", overflowX: "hidden", overflowY: "auto" }, { "data-scroll": "", class: "scroll" });
    scroll.append(layerEl(screen.layer));
    scroller(scroll, screen.id, { left: 0, top: 0 });
    frame.append(scroll);
    for (const f of screen.fixed) {
      const layer = div({ position: "absolute", left: px(f.x), top: px(f.top) }, { "data-fixed": f.id });
      layer.append(layerEl(f.layer));
      frame.append(layer);
    }
    return frame;
  }

  // In a device, screens show (and move) inside its glass, its body around it.
  const dev = data.device;
  let glass: HTMLElement | null = null;
  let chrome: HTMLElement | null = null;
  let island: HTMLElement | null = null;
  function placeDevice(w: number, h: number) {
    if (!dev) return;
    const left = (innerWidth - w) / 2;
    const top = (innerHeight - h) / 2;
    const base = 14;
    if (!glass) {
      glass = div({ position: "absolute", overflow: "hidden", background: "#000" }, { "data-glass": "" });
      app.append(glass);
    }
    Object.assign(glass.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${dev.screen}px` });
    chrome?.remove();
    island?.remove();
    chrome = div({ position: "absolute", inset: "0", pointerEvents: "none" }, { "data-device": dev.kind });
    const at = (style: Partial<CSSStyleDeclaration>) => chrome!.appendChild(div({ position: "absolute", pointerEvents: "none", ...style }));
    const lid = dev.kind === "laptop" ? dev.bottom - base : dev.bottom;
    at({
      left: `${left - dev.side}px`, top: `${top - dev.top}px`, width: `${w + dev.side * 2}px`, height: `${h + dev.top + lid}px`,
      borderRadius: dev.kind === "browser" ? `${dev.body}px ${dev.body}px 0 0` : `${dev.body}px`,
      background: dev.kind === "browser" ? "#2b2c30" : "#0b0b0c", boxShadow: "0 0 0 1px rgba(255,255,255,0.14), 0 24px 80px rgba(0,0,0,0.55)",
    });
    if (dev.kind === "browser")
      ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => at({ left: `${left + 14 + i * 20}px`, top: `${top - dev.top + 12}px`, width: "12px", height: "12px", borderRadius: "50%", background: c }));
    if (dev.kind === "laptop") at({ left: `${left - dev.side - 56}px`, top: `${top + h + lid}px`, width: `${w + dev.side * 2 + 112}px`, height: `${base}px`, borderRadius: "2px 2px 14px 14px", background: "linear-gradient(#d4d6db, #8f9299)" });
    app.insertBefore(chrome, glass);
    // A phone's island is over the screen.
    if (dev.kind === "phone") {
      island = div({ position: "absolute", left: `${left + w / 2 - 48}px`, top: `${top + 10}px`, width: "96px", height: "28px", borderRadius: "999px", background: "#000", pointerEvents: "none" });
      app.append(island);
    }
  }

  function show(transition?: { kind: Transition; duration: number; back: boolean }) {
    const screen = data.screens[slide];
    if (!screen) return;
    const room = dev ? { w: dev.side * 2 + 48, h: dev.top + dev.bottom + 48 } : { w: 0, h: 0 };
    k = Math.min((innerWidth - room.w) / screen.w, (innerHeight - room.h) / shownHeight(screen));
    placeDevice(screen.w * k, shownHeight(screen) * k);
    const next = div(
      glass ? { position: "absolute", inset: "0", overflow: "hidden", background: "#000" } : { position: "absolute", inset: "0", margin: "auto", width: px(screen.w), height: px(shownHeight(screen)), overflow: "hidden", background: "#000" },
      { "data-frame": slide },
    );
    next.append(screenEl(screen));
    overlays = [];
    const before = device;
    const was = shownSlide;
    shownSlide = slide;
    device = next;
    (glass ?? app).append(next);
    if (before) {
      const kind = transition?.kind ?? "instant";
      const options: KeyframeAnimationOptions = { duration: transition?.duration ?? 0, easing: EASE };
      const parts = kind === "smart-animate" ? data.smart?.[`${was}>${slide}`] : undefined;
      if (kind === "instant") before.remove();
      else if (parts) {
        // The layers both screens share move to their places over the new screen, shown once they are there.
        before.remove();
        // Where the new screen is, as it is placed.
        const layer = div({}, { "data-smart": "" });
        layer.style.cssText = next.style.cssText;
        Object.assign(layer.style, { pointerEvents: "none", background: "transparent" });
        next.style.visibility = "hidden";
        (glass ?? app).append(layer);
        const anims = smartInto(layer, parts, { ...options, fill: "both" });
        const done = () => (layer.remove(), (next.style.visibility = ""));
        Promise.all(anims.map((a) => a.finished)).then(done, done);
      } else if (kind === "dissolve" || kind === "smart-animate") next.animate([{ opacity: 0 }, { opacity: 1 }], options).finished.then(() => before.remove(), () => before.remove());
      else {
        const [type, way] = kind.split("-") as [string, string];
        let [dx, dy] = FROM[way]!;
        if (transition!.back) [dx, dy] = [-dx, -dy];
        const at = (x: number, y: number) => ({ transform: glass ? `translate(${x * 100}%, ${y * 100}%)` : `translate(${x * 100}vw, ${y * 100}vh)` });
        if (type === "push") before.animate([at(0, 0), at(-dx, -dy)], { ...options, fill: "forwards" });
        next.animate([at(dx, dy), at(0, 0)], options).finished.then(() => before.remove(), () => before.remove());
      }
    }
    clearTimeout(delayTimer);
    const delay = screen.delay;
    if (delay && holds(delay)) delayTimer = setTimeout(() => follow(delay), Math.max(0, delay.delay ?? 800));
  }

  /** Where an overlay opens (as Present's overlaySpot). */
  function spotFor(position: OverlayPosition, screen: { w: number; h: number }, o: { w: number; h: number }, anchor?: { x: number; y: number; w: number; h: number }) {
    const cx = (screen.w - o.w) / 2;
    const cy = (screen.h - o.h) / 2;
    if (position === "top") return { x: cx, y: 0 };
    if (position === "bottom") return { x: cx, y: screen.h - o.h };
    if (position === "left") return { x: 0, y: cy };
    if (position === "right") return { x: screen.w - o.w, y: cy };
    if (position === "below" && anchor) {
      const below = anchor.y + anchor.h;
      return { x: Math.max(0, Math.min(anchor.x, screen.w - o.w)), y: below + o.h <= screen.h || anchor.y < o.h ? below : anchor.y - o.h };
    }
    return { x: cx, y: cy };
  }

  function open(l: Interaction, from?: HTMLElement, hover?: string) {
    const frame = l.destination && data.screens[l.destination];
    const top = overlays.at(-1);
    if (!frame || !device || top?.frame === frame.id) return;
    const screen = data.screens[slide]!;
    const size = { w: frame.w, h: shownHeight(frame) };
    const d = device.getBoundingClientRect();
    const r = from?.getBoundingClientRect();
    const anchor = r && { x: (r.left - d.left) / k, y: (r.top - d.top) / k, w: r.width / k, h: r.height / k };
    const at = spotFor(l.position ?? "center", { w: screen.w, h: shownHeight(screen) }, size, anchor);
    const key = ++keys;
    const els: HTMLElement[] = [];
    if (!hover) {
      const backdrop = div({ position: "absolute", inset: "0", background: l.dim === false ? "transparent" : "rgba(0,0,0,0.4)" }, { "data-backdrop": "" });
      backdrop.addEventListener("click", (e) => (e.stopPropagation(), l.closeOutside !== false && close(key)));
      els.push(backdrop);
    }
    const panel = div({ position: "absolute", left: px(at.x), top: px(at.y) }, { "data-overlay": frame.id });
    panel.addEventListener("click", (e) => e.stopPropagation());
    panel.append(screenEl(frame));
    els.push(panel);
    const o: Open = { key, frame: frame.id, els, closeOutside: l.closeOutside !== false, ...(hover ? { hover } : {}) };
    panel.addEventListener("mouseenter", () => clearTimeout(o.timer));
    panel.addEventListener("mouseleave", () => hover && (o.timer = setTimeout(() => close(key), 120)));
    overlays.push(o);
    device.append(...els);
    const t = l.transition ?? "instant";
    const options = { duration: l.duration ?? 300, easing: EASE };
    if (t === "dissolve" || t === "smart-animate") panel.animate([{ opacity: 0 }, { opacity: 1 }], options);
    else if (t !== "instant") {
      const [dx, dy] = FROM[t.split("-")[1]!]!;
      panel.animate([{ transform: `translate(${dx * 100}%, ${dy * 100}%)`, opacity: 0 }, { transform: "translate(0, 0)", opacity: 1 }], options);
    }
  }

  function close(key: number) {
    const o = overlays.find((x) => x.key === key);
    if (!o) return;
    o.els.forEach((e) => e.remove());
    overlays = overlays.filter((x) => x !== o);
  }

  function go(to: string, transition?: { kind: Transition; duration: number; back: boolean }) {
    if (!data.screens[to] || to === slide) return;
    history.push(slide);
    slide = to;
    show(transition);
  }

  function follow(l: Interaction, from?: HTMLElement, hover?: string) {
    const moving = l.transition && l.transition !== "instant" ? { kind: l.transition, duration: Math.max(0, l.duration ?? 300) } : undefined;
    const top = overlays.at(-1);
    if (l.action === "url") {
      if (l.url) window.open(/^[a-z][a-z0-9+.-]*:/i.test(l.url) ? l.url : `https://${l.url}`, "_blank", "noopener");
    } else if (l.action === "close" || (l.action === "back" && top)) {
      if (top) close(top.key);
    } else if (l.action === "back") {
      const to = history.pop();
      if (to) (slide = to), show(moving && { ...moving, back: true });
    } else if (l.action === "overlay") open(l, from, hover);
    else if (l.action === "navigate" && l.destination) go(l.destination, moving && { ...moving, back: false });
    else if (l.action === "set") setVariable(l);
  }

  // A press on nothing shows, for a moment, what can be pressed; one outside an overlay closes it.
  app.addEventListener("click", () => {
    const top = overlays.at(-1);
    if (top && top.closeOutside && !top.hover) return close(top.key);
    app.classList.add("flash");
    setTimeout(() => app.classList.remove("flash"), 700);
  });
  addEventListener("keydown", (e) => {
    const i = data.slides.indexOf(slide);
    if (e.key === "Escape") overlays.at(-1) && close(overlays.at(-1)!.key);
    else if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) data.slides[i + 1] && go(data.slides[i + 1]!);
    else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) i > 0 && go(data.slides[i - 1]!);
    else if (e.key === "Home") data.slides[0] && go(data.slides[0]);
    else if (e.key === "End") data.slides.at(-1) && go(data.slides.at(-1)!);
    else if (e.key === "Backspace") follow({ trigger: "click", action: "back" });
    else if (e.key.toLowerCase() === "r") (slide = begin), (history = []), resetVariables(), show();
    else return;
    e.preventDefault();
  });
  // A new window size fits the screen again (overlays close).
  let resizing: ReturnType<typeof setTimeout> | undefined;
  addEventListener("resize", () => {
    clearTimeout(resizing);
    resizing = setTimeout(() => show(), 100);
  });
  // The flows, as a menu in the corner (as Present's bar offers them).
  if (data.flows?.length) {
    const pick = document.createElement("select");
    pick.setAttribute("aria-label", "Flow");
    pick.dataset.flows = "";
    Object.assign(pick.style, {
      position: "fixed", left: "12px", bottom: "12px", zIndex: "10", font: "13px system-ui, sans-serif", color: "#eee",
      background: "rgba(30,31,34,0.9)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "999px", padding: "6px 10px", outline: "none",
    });
    for (const f of data.flows) pick.add(new Option(f.name, f.id, false, f.id === begin));
    if (!data.flows.some((f) => f.id === begin)) pick.add(new Option("Flows", "", true, true), 0);
    pick.addEventListener("click", (e) => e.stopPropagation());
    pick.addEventListener("keydown", (e) => e.stopPropagation());
    pick.addEventListener("change", () => {
      if (!pick.value) return;
      begin = slide = pick.value;
      history = [];
      resetVariables();
      show();
    });
    document.body.append(pick);
  }
  show();
}
