// The presentation (present.ts): one frame at a time over the whole screen, fitted or at 100%, with a
// bar of controls that shows while the pointer moves. Keys: ← → ↑ ↓ PageUp PageDown move through the
// slides, Space and Enter go on, Home and End jump to the ends, Backspace goes back (closing the top
// overlay first), R to the first frame, F switches fit / 100%, Escape leaves.
//
// As a prototype (doc/prototype.ts): nodes with links can be pressed or pointed at and do what the
// link says, with its transition; a press on nothing flashes what can be pressed; a frame's "after a
// delay" link fires on its own. A frame with a viewport scrolls, its fixed layers staying put; overlays
// open over the screen, dimming it. Frames are drawn by the same engine as the canvas, sharp at the
// screen's pixel density, and redrawn when the document changes. A browser in a screen shows its live
// page and can be used (its keys go to it until Escape); a shader that reads the time moves.
import { Check, ChevronDown, ChevronLeft, ChevronRight, Maximize, Scaling, Smartphone, Waypoints, X } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Interaction, Transition, TreeNode } from "../../doc/schema.js";
import type { Box } from "../../layout/layout.js";
import { findNode, picture, without } from "../../render/screenshot.js";
import { drawNode, varsAt } from "../../render/draw.js";
import { moves, presentShaders } from "../present-shaders.js";
import { closeOverlay, follow, isScreen, mayRun, presentedKey, presentScene, restart, slides, startPresenting, stepSlide, stopPresenting, type Overlay, type Presenting } from "../present.js";
import { flowsOf, lookCss, plainLook, smartParts, type PlainLook } from "../../doc/prototype.js";
import { contentBox, delayed, fixedLayers, fixedTop, hotspots, overlaySpot, scrollAreas, scrollOf, viewportOf, type Hotspot } from "../prototype.js";
import { assets, doc, edit, engine } from "../scene.js";
import { DEVICES, getDevice, setDevice, type Device } from "../../doc/store.js";
import { DEVICE_LABELS, deviceRoom, SHAPES, type DeviceShape } from "../device.js";
import { store, useEditor } from "../store.js";
import { cx } from "../ui/kit.js";
import { pageKey } from "../canvas/live-pages.js";
import { focusedPage, LivePage } from "./LivePage.js";

export function Presentation() {
  const presenting = useEditor((s) => s.presenting);
  useEffect(() => (presenting ? undefined : clearPictures()), [presenting]);
  return presenting ? <Shown p={presenting} /> : null;
}

interface Screen {
  w: number;
  h: number;
  dpr: number;
}

// ---- Pictures ----------------------------------------------------------------------------------------
/** Pictures of nodes, by node, document version, pixel density and what they leave out. */
const pictures = new Map<string, string | null>();
const MOST_PICTURES = 48;

/** A node's picture (its box). */
function pictureOf(id: string, version: string, pixels: number, options: { transparent?: boolean; hide?: string[] } = {}): string | null {
  const b = presentScene()?.boxes.get(id);
  return b ? pieceOf([id], b, version, pixels, options) : null;
}

/** A picture of some nodes over a region (page coordinates): a screen, a fixed layer, a scroll area's content. */
function pieceOf(ids: string[], region: Box, version: string, pixels: number, options: { transparent?: boolean; hide?: string[] } = {}): string | null {
  const where = `${region.x},${region.y},${region.w},${region.h}`;
  const key = `${ids.join(",")}|${where}|${version}|${pixels.toFixed(3)}|${options.transparent ? 1 : 0}|${options.hide?.join(",") ?? ""}`;
  let url = pictures.get(key);
  if (url !== undefined) return url;
  const s = presentScene();
  const nodes = s ? ids.map((id) => findNode(s.tree, id)).filter((n): n is TreeNode => !!n) : [];
  if (!s || !nodes.length) return null;
  try {
    const shaders = presentShaders(pixels);
    const pic = picture(engine.ck, nodes, region, { boxes: s.boxes, vars: s.vars, text: engine.text, assets }, pixels, {
      transparent: options.transparent,
      hide: options.hide && new Set(options.hide),
      shaders,
    });
    shaders.flush();
    url = URL.createObjectURL(new Blob([pic.png as BlobPart], { type: "image/png" }));
  } catch {
    url = null;
  }
  pictures.set(key, url);
  // The oldest go first (a picture on screen stays shown when its address is let go).
  for (const [k, u] of pictures) {
    if (pictures.size <= MOST_PICTURES) break;
    if (u) URL.revokeObjectURL(u);
    pictures.delete(k);
  }
  return url;
}

/** Where each scrolling frame and scroll area was left, so going back to it finds the same place (until the presentation ends). */
const scrolled = new Map<string, { left: number; top: number }>();

/**
 * A scrolling element's handlers: it starts where it was left (else at `start`), remembers where it is
 * left, and scrolls by dragging too, as on a phone (a drag is then no press on what it began on).
 */
function scrolling(id: string, start = { left: 0, top: 0 }) {
  return {
    ref: (el: HTMLDivElement | null) => {
      if (!el || el.dataset.restored === id) return;
      const at = scrolled.get(id) ?? start;
      el.scrollLeft = at.left;
      el.scrollTop = at.top;
      el.dataset.restored = id;
    },
    onScroll: (e: React.UIEvent<HTMLDivElement>) => scrolled.set(id, { left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop }),
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const el = e.currentTarget;
      const from = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
      let dragged = false;
      const move = (m: PointerEvent) => {
        const dx = m.clientX - from.x;
        const dy = m.clientY - from.y;
        if (!dragged && Math.hypot(dx, dy) < 4) return;
        dragged = true;
        el.scrollLeft = from.left - dx;
        el.scrollTop = from.top - dy;
      };
      const up = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        // The click that ends a drag presses nothing (it comes at once, if at all).
        if (!dragged) return;
        const swallow = (c: MouseEvent) => (c.stopPropagation(), c.preventDefault());
        addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => removeEventListener("click", swallow, { capture: true }));
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
    },
  };
}

const HIDE_SCROLLBARS = "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

function clearPictures() {
  scrolled.clear();
  pictures.forEach((u) => u && URL.revokeObjectURL(u));
  pictures.clear();
}

// ---- The presentation ----------------------------------------------------------------------------------
/** What frames inside the presentation share: the scale, the pixel density, the flash, and the screen's box. */
interface Stage {
  scale: number;
  pixels: number;
  /** The document's version and the variables as presented: pictures drawn for others are drawn again. */
  version: string;
  flash: boolean;
  /** The screen as shown (overlays open over it; "below" anchors are measured from it). */
  screen: RefObject<HTMLDivElement | null>;
}
const StageContext = createContext<Stage | null>(null);

function Shown({ p }: { p: Presenting }) {
  const { slide, fit } = p;
  const version = useEditor((s) => s.docVersion);
  const root = useRef<HTMLDivElement>(null);
  const device = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<Screen>(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }));
  const [controls, setControls] = useState(true);
  const [flash, setFlash] = useState(0);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [smart, setSmart] = useState<{ from: string; to: string; duration: number } | null>(null);

  const s = presentScene();
  const frame = s?.tree.children.find((f) => f.id === slide);
  const box = s?.boxes.get(slide);
  const all = s ? slides(s.tree) : [];
  const flows = s ? flowsOf(s.tree) : [];
  const index = all.findIndex((f) => f.id === slide);
  const shownHeight = frame && box ? (viewportOf(frame, box) ?? box.h) : 0;
  const kind = getDevice(doc);
  const shape = kind === "none" ? null : SHAPES[kind];
  const room = deviceRoom(kind);
  const scale = box ? (fit ? Math.min((screen.w - room.w) / box.w, (screen.h - room.h) / shownHeight) : 1) : 1;
  const stage: Stage = { scale, pixels: Math.min(2, scale * screen.dpr), version: `${version}|${presentedKey()}`, flash: flash > 0, screen: device };

  // The frame went away (deleted, no longer top-level): back to the canvas.
  const gone = !s || !isScreen(s.tree, slide);
  useEffect(() => {
    if (gone) stopPresenting();
  }, [gone]);

  // A move between frames: the frame left stays under the new one while the transition runs.
  const last = useRef(slide);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = slide;
    if (before === slide) return;
    const t = p.transition;
    if (!t || !device.current) return setLeaving(null);
    // Smart animate moves the layers the two screens share, over the screen shown.
    if (t.kind === "smart-animate") return void (setLeaving(null), setSmart({ from: before, to: slide, duration: t.duration }));
    setSmart(null);
    setLeaving(before);
    const anim = animateScreen(t.kind, t.back, t.duration, device.current, () => previous.current, !!shape);
    const done = () => setLeaving(null);
    anim.finished.then(done, done);
    return () => anim.cancel();
  }, [slide]); // eslint-disable-line react-hooks/exhaustive-deps

  // Full screen while presenting; leaving full screen (Escape, the system) ends the presentation.
  useEffect(() => {
    const el = root.current;
    el?.focus();
    // Full screen keeps Escape for itself; the keyboard lock lets it close an overlay first (holding it still leaves).
    const keyboard = (navigator as Navigator & { keyboard?: { lock(keys: string[]): Promise<void>; unlock(): void } }).keyboard;
    if (el && !document.fullscreenElement) void el.requestFullscreen?.().then(() => keyboard?.lock(["Escape"])).catch(() => {});
    const onChange = () => !document.fullscreenElement && stopPresenting();
    const onResize = () => setScreen({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 });
    document.addEventListener("fullscreenchange", onChange);
    addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      removeEventListener("resize", onResize);
      keyboard?.unlock();
    };
  }, []);

  // The presentation takes every key before the editor's shortcuts see it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      // A menu in the bar (flow, device) takes its own keys.
      if ((e.target as Element | null)?.closest?.("[role=menu]")) return;
      // A page in the screen that was pressed takes the keys; Escape gives them back.
      const page = focusedPage();
      if (page) {
        e.preventDefault();
        if (e.key === "Escape") (document.activeElement as HTMLElement).blur(), root.current?.focus();
        else pageKey(page, e, "keyDown");
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"];
      const back = ["ArrowLeft", "ArrowUp", "PageUp"];
      const key = e.key.toLowerCase();
      if (e.key === "Escape") {
        const top = store.get().presenting?.overlays.at(-1);
        if (top) closeOverlay(top.key);
        else stopPresenting();
      }
      else if (next.includes(e.key)) stepSlide(1);
      else if (back.includes(e.key)) stepSlide(-1);
      else if (e.key === "Home") stepSlide(-Infinity);
      else if (e.key === "End") stepSlide(Infinity);
      else if (e.key === "Backspace") follow({ trigger: "click", action: "back" });
      else if (key === "r") restart();
      else if (key === "f") toggleFit();
      else return;
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      const page = focusedPage();
      if (page) pageKey(page, e, "keyUp");
    };
    addEventListener("keydown", onKey, true);
    addEventListener("keyup", onKeyUp, true);
    return () => (removeEventListener("keydown", onKey, true), removeEventListener("keyup", onKeyUp, true));
  }, []);

  // The controls show while the pointer moves, and fade two seconds after it stops.
  useEffect(() => {
    let timer = setTimeout(() => setControls(false), 2000);
    const onMove = () => {
      setControls(true);
      clearTimeout(timer);
      timer = setTimeout(() => setControls(false), 2000);
    };
    addEventListener("pointermove", onMove);
    return () => (clearTimeout(timer), removeEventListener("pointermove", onMove));
  }, []);

  // A press on nothing that can be pressed shows, for a moment, what can.
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(0), 700);
    return () => clearTimeout(timer);
  }, [flash]);

  const w = box ? box.w * scale : 0;
  const h = shownHeight * scale;
  return (
    <StageContext.Provider value={stage}>
      <div
        ref={root}
        tabIndex={-1}
        data-presentation
        onClick={() => {
          // Outside the screen: an overlay that closes on an outside press closes, else what can be pressed flashes.
          const top = p.overlays.at(-1);
          if (top && top.closeOutside && !top.hover) closeOverlay(top.key);
          else setFlash((n) => n + 1);
        }}
        className={cx("fixed inset-0 z-50 bg-black outline-none", fit ? "overflow-hidden" : "overflow-auto", !controls && "cursor-none")}
      >
        {leaving && !shape && (
          <div ref={previous} data-leaving className="pointer-events-none fixed inset-0 flex items-center justify-center">
            <Still id={leaving} />
          </div>
        )}
        <div className="relative flex min-h-full min-w-full items-center justify-center" style={{ width: fit ? undefined : Math.max(w + room.w, screen.w), height: fit ? undefined : Math.max(h + room.h, screen.h) }}>
          {(() => {
            const shown = (
              <div ref={device} data-frame={slide} className="relative overflow-hidden bg-black" style={{ width: w, height: h }}>
                <div data-screen style={{ visibility: smart?.to === slide ? "hidden" : undefined }}>{frame && <FrameView key={slide} node={frame} />}</div>
                {smart?.to === slide && <Smart key={`${smart.from}>${smart.to}`} {...smart} done={() => setSmart(null)} />}
                {p.overlays.map((o) => (
                  <OverlayView key={o.key} overlay={o} />
                ))}
              </div>
            );
            if (!shape) return shown;
            // In a device, screens move inside its glass.
            return (
              <DeviceBody kind={kind as Exclude<Device, "none">} shape={shape} w={w} h={h}>
                <div data-glass className="absolute inset-0 overflow-hidden" style={{ borderRadius: shape.screen }}>
                  {leaving && (
                    <div ref={previous} data-leaving className="pointer-events-none absolute inset-0">
                      <Still id={leaving} />
                    </div>
                  )}
                  {shown}
                </div>
              </DeviceBody>
            );
          })()}
        </div>
        <div
          onClick={(e) => e.stopPropagation()}
          className={cx(
            "fixed bottom-6 left-1/2 z-10 flex h-10 -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-[#1e1f22]/90 px-1.5 text-[13px] text-white/90 shadow-lg backdrop-blur transition-opacity duration-300",
            controls ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        >
          <BarButton label="Previous slide (←)" disabled={index === 0 || !all.length} onClick={() => stepSlide(-1)}>
            <ChevronLeft size={18} strokeWidth={1.5} />
          </BarButton>
          <span className="max-w-[160px] min-w-[52px] truncate text-center tabular-nums">{index >= 0 ? `${index + 1} / ${all.length}` : (frame?.props.name ?? "Frame")}</span>
          <BarButton label="Next slide (→)" disabled={index >= all.length - 1} onClick={() => stepSlide(1)}>
            <ChevronRight size={18} strokeWidth={1.5} />
          </BarButton>
          {flows.length > 0 && (
            <>
              <span className="mx-1 h-5 w-px bg-white/15" />
              <BarMenu
                label="Flow"
                icon={<Waypoints size={15} strokeWidth={1.5} />}
                text={flows.find((f) => f.id === p.start)?.name ?? "Flows"}
                value={p.start}
                options={flows.map((f) => ({ value: f.id, label: f.name }))}
                onChange={(id) => startPresenting(id)}
                container={root}
              />
            </>
          )}
          <span className="mx-1 h-5 w-px bg-white/15" />
          <BarMenu
            label="Device"
            icon={<Smartphone size={15} strokeWidth={1.5} />}
            text={kind === "none" ? "Device" : DEVICE_LABELS[kind]}
            value={kind}
            options={DEVICES.map((d) => ({ value: d, label: DEVICE_LABELS[d] }))}
            onChange={(d) => edit(() => setDevice(doc, d))}
            container={root}
          />
          <BarButton label={fit ? "Show at 100% (F)" : "Fit to screen (F)"} onClick={toggleFit}>
            {fit ? <Scaling size={16} strokeWidth={1.5} /> : <Maximize size={16} strokeWidth={1.5} />}
          </BarButton>
          <BarButton label="Stop presenting (Esc)" onClick={stopPresenting}>
            <X size={16} strokeWidth={1.5} />
          </BarButton>
        </div>
      </div>
    </StageContext.Provider>
  );
}

// ---- Frames --------------------------------------------------------------------------------------------
/** A frame left behind during a transition: its picture, at the top, not pressable. */
function Still({ id }: { id: string }) {
  const stage = useContext(StageContext)!;
  const s = presentScene();
  const frame = s?.tree.children.find((f) => f.id === id);
  const box = s?.boxes.get(id);
  if (!frame || !box) return null;
  const shown = viewportOf(frame, box) ?? box.h;
  const url = pictureOf(id, stage.version, stage.pixels);
  return (
    <div className="overflow-hidden" style={{ width: box.w * stage.scale, height: shown * stage.scale }}>
      {url && <img src={url} alt="" draggable={false} style={{ width: box.w * stage.scale, height: box.h * stage.scale }} className="block max-w-none select-none" />}
    </div>
  );
}

/** A swap on its way from one node to another (either may be the node itself, swapped back). */
type SwapMove = { from: string; to: string; kind: Transition; duration: number; n: number };
/**
 * Nodes swapped for others (by node), and the swaps still moving, shared by the layers of one frame.
 * A swapped or moving node is left out of its layer's picture: its hotspot shows what stands in.
 */
const SwapContext = createContext<{
  swaps: Record<string, string>;
  moves: Record<string, SwapMove>;
  swap: (id: string, to: string | null, link?: Interaction) => void;
  /** A move has finished (unless another took its place). */
  moved: (id: string, n: number) => void;
}>({ swaps: {}, moves: {}, swap: () => {}, moved: () => {} });
const replaced = (c: { swaps: Record<string, string>; moves: Record<string, SwapMove> }) => [...new Set([...Object.keys(c.swaps), ...Object.keys(c.moves)])];
let swapMoves = 0;

/**
 * A frame as a prototype screen (or overlay): its layer; when it has a viewport, its layer scrolling
 * under its fixed layers. Swaps (a node shown in another's place) live here.
 */
function FrameView({ node, transparent }: { node: TreeNode; transparent?: boolean }) {
  const stage = useContext(StageContext)!;
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [moves, setMoves] = useState<Record<string, SwapMove>>({});
  const s = presentScene();
  const box = s?.boxes.get(node.id);

  // The frame's "after a delay" link fires once it has shown that long.
  useEffect(() => {
    const link = delayed(node);
    if (!link) return;
    const timer = setTimeout(() => mayRun(link) && follow(link), Math.max(0, link.delay ?? 800));
    return () => clearTimeout(timer);
  }, [node.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s || !box) return null;
  const { scale } = stage;
  const viewport = viewportOf(node, box);
  const fixed = fixedLayers(node, box);
  const swap = (id: string, to: string | null, link?: Interaction) => {
    const from = swaps[id] ?? id;
    const next = to ?? id;
    if (from === next) return;
    setSwaps((all) => (to ? { ...all, [id]: to } : Object.fromEntries(Object.entries(all).filter(([k]) => k !== id))));
    // Swapping back runs the link's transition the other way.
    const kind = link?.transition ?? "instant";
    const duration = link?.duration ?? 300;
    setMoves((all) => {
      const { [id]: _, ...rest } = all;
      return kind === "instant" || duration <= 0 ? rest : { ...rest, [id]: { from, to: next, kind, duration, n: ++swapMoves } };
    });
  };
  const moved = (id: string, n: number) => setMoves((all) => (all[id]?.n === n ? Object.fromEntries(Object.entries(all).filter(([k]) => k !== id)) : all));
  return (
    <SwapContext.Provider value={{ swaps, moves, swap, moved }}>
      {!viewport ? (
        <Layer nodes={[node]} region={box} transparent={transparent} />
      ) : (
        <div className="relative overflow-hidden" style={{ width: box.w * scale, height: viewport * scale }}>
          <div data-scroll {...scrolling(node.id)} className={cx("absolute inset-0 overflow-x-hidden overflow-y-auto", HIDE_SCROLLBARS)}>
            <Layer nodes={[node]} region={box} transparent={transparent} cut={fixed.map((f) => f.id)} />
          </div>
          {fixed.map((layer) => {
            const b = s.boxes.get(layer.id);
            if (!b) return null;
            const top = fixedTop({ ...b, y: b.y - box.y }, box.h, viewport);
            return (
              <div key={layer.id} data-fixed={layer.id} className="absolute" style={{ left: (b.x - box.x) * scale, top: top * scale }}>
                <Layer nodes={[layer]} region={b} transparent />
              </div>
            );
          })}
        </div>
      )}
    </SwapContext.Provider>
  );
}

/**
 * Nodes drawn over a region (page coordinates) with their hotspots, and a scrolling layer for each
 * scroll area inside them. What `cut` names, what scroll areas hold and swapped nodes are left out of
 * the picture (drawn elsewhere, or replaced).
 */
function Layer({ nodes, region, transparent, cut = [] }: { nodes: TreeNode[]; region: Box; transparent?: boolean; cut?: string[] }) {
  const stage = useContext(StageContext)!;
  const swapping = useContext(SwapContext);
  const s = presentScene();
  if (!s) return null;
  const { scale } = stage;
  const swapped = replaced(swapping);
  const areas = scrollAreas(nodes, s.boxes);
  const held = areas.flatMap((a) => a.children.map((c) => c.id));
  const hidden = [...cut, ...held, ...swapped];
  const url = pieceOf(
    nodes.map((n) => n.id),
    region,
    stage.version,
    stage.pixels,
    { transparent, hide: hidden.length ? hidden : undefined },
  );
  const skip = new Set([...cut, ...held]);
  const spots = nodes.flatMap((n) => hotspots(n, s.boxes, skip, region));
  // A shader that reads the time moves: the layer is drawn every frame instead.
  const moving = moves(nodes, new Set(hidden));
  return (
    <div className="relative" style={{ width: region.w * scale, height: region.h * scale }}>
      {moving && <Moving nodes={nodes} region={region} hide={hidden} transparent={transparent} />}
      {url && !moving && <img src={url} alt={nodes[0]?.props.name ?? ""} draggable={false} style={{ width: region.w * scale, height: region.h * scale }} className="block max-w-none select-none" />}
      <Spots spots={spots} />
      {areas.map((area) => (
        <ScrollArea key={area.id} node={area} region={region} />
      ))}
      {livePages(nodes, new Set([...skip, ...swapped])).map((n) => {
        const b = s.boxes.get(n.id)!;
        return <LivePage key={n.id} id={n.id} width={b.w} height={b.h} scale={scale} className="absolute" style={{ left: (b.x - region.x) * scale, top: (b.y - region.y) * scale }} />;
      })}
    </div>
  );
}

/**
 * Nodes drawn every frame (a shader in them moves), on a canvas of their own: the shaders' time runs
 * from when it shows.
 */
function Moving({ nodes, region, hide, transparent }: { nodes: TreeNode[]; region: Box; hide: string[]; transparent?: boolean }) {
  const stage = useContext(StageContext)!;
  const canvas = useRef<HTMLCanvasElement>(null);
  const { scale, pixels, version } = stage;
  useEffect(() => {
    const el = canvas.current!;
    const s = presentScene();
    if (!s) return;
    const { ck } = engine;
    el.width = Math.max(1, Math.round(region.w * pixels));
    el.height = Math.max(1, Math.round(region.h * pixels));
    let surface: ReturnType<typeof ck.MakeSWCanvasSurface> = null;
    try {
      surface = ck.MakeWebGLCanvasSurface(el);
    } catch {}
    surface ??= ck.MakeSWCanvasSurface(el);
    if (!surface) return;
    const shown = hide.length ? nodes.map((n) => without(n, new Set(hide))) : nodes;
    const start = performance.now();
    let frame = 0;
    const draw = () => {
      const c = surface!.getCanvas();
      const shaders = presentShaders(pixels, (performance.now() - start) / 1000);
      c.clear(transparent ? ck.TRANSPARENT : ck.WHITE);
      c.save();
      c.scale(pixels, pixels);
      c.translate(-region.x, -region.y);
      for (const n of shown) drawNode({ ck, text: engine.text, vars: s.vars, boxes: s.boxes, assets, scale: pixels, shaders }, c, n);
      c.restore();
      surface!.flush();
      shaders.flush();
      el.dataset.frames = String(Number(el.dataset.frames ?? 0) + 1);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => (cancelAnimationFrame(frame), surface!.delete());
  }, [nodes.map((n) => n.id).join(","), region.x, region.y, region.w, region.h, hide.join(","), transparent, pixels, version]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} data-moving className="block" style={{ width: region.w * scale, height: region.h * scale }} />;
}

/** The browser nodes showing a page among `nodes` (and in them), but for what `skip` leaves out: used live. */
function livePages(nodes: TreeNode[], skip: ReadonlySet<string>): TreeNode[] {
  const s = presentScene();
  const out: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    if (skip.has(n.id) || n.props.enabled === false) return;
    if (n.type === "browser" && n.props.url && s?.boxes.get(n.id)) out.push(n);
    n.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

/** A frame whose content reaches past it, scrolling that content inside its box. */
function ScrollArea({ node, region }: { node: TreeNode; region: Box }) {
  const stage = useContext(StageContext)!;
  const s = presentScene();
  const box = s?.boxes.get(node.id);
  const way = s && scrollOf(node, s.boxes);
  if (!s || !box || !way) return null;
  const { scale } = stage;
  const content = contentBox(node, s.boxes);
  // It opens showing its own box (content can start above or left of it).
  const start = { left: (box.x - content.x) * scale, top: (box.y - content.y) * scale };
  return (
    <div
      data-scroll-area={node.id}
      {...scrolling(node.id, start)}
      className={cx("absolute", way.x ? "overflow-x-auto" : "overflow-x-hidden", way.y ? "overflow-y-auto" : "overflow-y-hidden", HIDE_SCROLLBARS)}
      style={{ left: (box.x - region.x) * scale, top: (box.y - region.y) * scale, width: box.w * scale, height: box.h * scale }}
    >
      <Layer nodes={node.children} region={content} transparent />
    </div>
  );
}

/** Where the pointer leaving a node closes the overlay it opened: a moment later, unless it went into the overlay. */
const hoverClosing = new Map<number, ReturnType<typeof setTimeout>>();
function closeSoon(key: number) {
  clearTimeout(hoverClosing.get(key));
  hoverClosing.set(key, setTimeout(() => (hoverClosing.delete(key), closeOverlay(key)), 120));
}
function keepOpen(key: number) {
  clearTimeout(hoverClosing.get(key));
  hoverClosing.delete(key);
}

/** The pressable parts of a frame (and what is swapped in for them). */
function Spots({ spots }: { spots: Hotspot[] }) {
  const stage = useContext(StageContext)!;
  const { swaps, moves, swap: onSwap, moved } = useContext(SwapContext);
  const { scale } = stage;
  const s = presentScene();
  /** The node's box in the screen's pixels (for overlays that open under it). */
  const anchorOf = (el: HTMLElement): Box | undefined => {
    const screen = stage.screen.current?.getBoundingClientRect();
    if (!screen) return undefined;
    const r = el.getBoundingClientRect();
    return { x: (r.left - screen.left) / scale, y: (r.top - screen.top) / scale, w: r.width / scale, h: r.height / scale };
  };
  const run = (spot: Hotspot, link: Interaction, el: HTMLElement, hover: boolean) => {
    if (link.action === "swap") return link.destination && onSwap(spot.id, hover || !swaps[spot.id] ? link.destination : null, link);
    follow(link, { anchor: anchorOf(el), hover: hover && link.action === "overlay" ? spot.id : undefined });
  };
  return (
    <>
      {spots.map((spot) => {
        const clicks = spot.links.filter((l) => l.trigger === "click");
        const hovers = spot.links.filter((l) => l.trigger === "hover");
        const swapped = swaps[spot.id];
        const move = moves[spot.id];
        const swapBox = swapped && !move ? s?.boxes.get(swapped) : undefined;
        const swapUrl = swapped && !move ? pictureOf(swapped, stage.version, stage.pixels, { transparent: true }) : null;
        return (
          <div
            key={spot.id}
            data-hotspot={spot.id}
            data-flash={stage.flash && clicks.length > 0 ? "" : undefined}
            onClick={(e) => {
              if (!clicks.length) return;
              e.stopPropagation();
              // Conditions are read as the press finds them (a link that sets a variable doesn't change what the others see).
              const now = clicks.filter(mayRun);
              now.forEach((l) => run(spot, l, e.currentTarget, false));
            }}
            onMouseEnter={(e) => hovers.filter(mayRun).forEach((l) => run(spot, l, e.currentTarget, true))}
            onMouseLeave={() => {
              for (const l of hovers) {
                if (l.action === "swap") onSwap(spot.id, null, l);
                if (l.action === "overlay") {
                  const open = store.get().presenting?.overlays.find((o) => o.hover === spot.id);
                  if (open) closeSoon(open.key);
                }
              }
            }}
            className={cx(
              "absolute rounded-[2px] transition-[background-color,box-shadow] duration-300",
              clicks.length > 0 && "cursor-pointer",
              stage.flash && clicks.length > 0 ? "bg-select/25 shadow-[inset_0_0_0_2px_var(--g-select)]" : "bg-transparent",
            )}
            style={{ left: spot.box.x * scale, top: spot.box.y * scale, width: spot.box.w * scale, height: spot.box.h * scale }}
          >
            {swapUrl && swapBox && (
              <img src={swapUrl} alt="" draggable={false} style={{ width: swapBox.w * scale, height: swapBox.h * scale }} className="pointer-events-none absolute top-0 left-0 block max-w-none select-none" />
            )}
            {move && <SwapMoving key={move.n} move={move} done={() => moved(spot.id, move.n)} />}
          </div>
        );
      })}
    </>
  );
}

/**
 * A swap moving, in its node's place (both pinned at its top left): Dissolve fades the new node in over
 * the old, which goes once it is halfway; Smart animate moves and resizes the layers they share.
 */
function SwapMoving({ move, done }: { move: SwapMove; done: () => void }) {
  const stage = useContext(StageContext)!;
  const { scale, version, pixels } = stage;
  const old = useRef<HTMLImageElement>(null);
  const next = useRef<HTMLImageElement>(null);
  const finish = useRef(done);
  finish.current = done;
  const smart = move.kind === "smart-animate";
  useLayoutEffect(() => {
    if (smart) return;
    const options: KeyframeAnimationOptions = { duration: move.duration, easing: EASE, fill: "both" };
    const anims = [
      old.current?.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], options),
      next.current?.animate([{ opacity: 0 }, { opacity: 1 }], options),
    ].filter((a): a is Animation => !!a);
    let live = true;
    Promise.all(anims.map((a) => a.finished)).then(
      () => live && finish.current(),
      () => {},
    );
    return () => ((live = false), anims.forEach((a) => a.cancel()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (smart) return <Smart from={move.from} to={move.to} duration={move.duration} done={done} clip={false} />;
  const s = presentScene();
  const img = (id: string, ref: RefObject<HTMLImageElement | null>, which: string) => {
    const box = s?.boxes.get(id);
    const url = box && pictureOf(id, version, pixels, { transparent: true });
    return url && box ? (
      <img ref={ref} data-swap-picture={which} src={url} alt="" draggable={false} style={{ width: box.w * scale, height: box.h * scale }} className="pointer-events-none absolute top-0 left-0 block max-w-none select-none" />
    ) : null;
  };
  return (
    <div data-swap-moving={move.kind} className="pointer-events-none absolute inset-0">
      {img(move.from, old, "from")}
      {img(move.to, next, "to")}
    </div>
  );
}

/** A frame open over the screen: the dimmed screen behind (a press there closes it), the frame where its position says. */
function OverlayView({ overlay }: { overlay: Overlay }) {
  const stage = useContext(StageContext)!;
  const panel = useRef<HTMLDivElement>(null);
  const s = presentScene();
  const node = s?.tree.children.find((f) => f.id === overlay.frame);
  const box = s?.boxes.get(overlay.frame);
  const device = stage.screen.current;
  useLayoutEffect(() => {
    const t = overlay.transition;
    if (t && panel.current) animateOverlay(t.kind, t.duration, panel.current);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!node || !box || !device) return null;
  const { scale } = stage;
  const screen = { w: device.clientWidth / scale, h: device.clientHeight / scale };
  const size = { w: box.w, h: viewportOf(node, box) ?? box.h };
  const at = overlaySpot(overlay.position, screen, size, overlay.anchor);
  return (
    <>
      {!overlay.hover && (
        <div
          data-backdrop
          onClick={(e) => (e.stopPropagation(), overlay.closeOutside && closeOverlay(overlay.key))}
          className={cx("absolute inset-0", overlay.dim && "bg-black/40")}
        />
      )}
      <div
        ref={panel}
        data-overlay={overlay.frame}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => overlay.hover && keepOpen(overlay.key)}
        onMouseLeave={() => overlay.hover && closeSoon(overlay.key)}
        className="absolute"
        style={{ left: at.x * scale, top: at.y * scale }}
      >
        <FrameView node={node} transparent />
      </div>
    </>
  );
}

// ---- Transitions -----------------------------------------------------------------------------------------
const EASE = "cubic-bezier(0.3, 0, 0.2, 1)";
type Way = "left" | "right" | "up" | "down";
/** Where something coming in "towards `way`" starts from, as a share of a size: "left" comes in from the right. */
const FROM: Record<Way, [number, number]> = { left: [1, 0], right: [-1, 0], up: [0, 1], down: [0, -1] };

/**
 * A screen transition: the new screen (`into`) comes in over the one left (`from`, mounted by the next
 * render). "slide" moves only the new screen, "push" both; going back runs it the other way.
 */
function animateScreen(kind: Transition, back: boolean, duration: number, into: HTMLElement, from: () => HTMLElement | null, inDevice = false): Animation {
  const options: KeyframeAnimationOptions = { duration, easing: EASE };
  if (kind === "dissolve" || kind === "instant" || kind === "smart-animate") return into.animate([{ opacity: 0 }, { opacity: 1 }], { ...options, duration: kind === "instant" ? 0 : duration });
  const [type, way] = kind.split("-") as ["slide" | "push", Way];
  let [dx, dy] = FROM[way];
  if (back) [dx, dy] = [-dx, -dy];
  // Across the window, or across the device's glass (the screen's own size).
  const at = (x: number, y: number) => ({ transform: inDevice ? `translate(${x * 100}%, ${y * 100}%)` : `translate(${x * 100}vw, ${y * 100}vh)` });
  const anim = into.animate([at(dx, dy), at(0, 0)], options);
  if (type === "push") requestAnimationFrame(() => from()?.animate([at(0, 0), at(-dx, -dy)], { ...options, fill: "forwards" }));
  return anim;
}

/**
 * Smart animate from screen `from` to screen `to` (smartParts): each layer they share moves and
 * resizes from where it was to where it is, its old picture giving way to its new one; layers only in
 * the screen left fade out, new ones fade in. The screen shown is under it, hidden until it is done.
 */
function Smart({ from, to, duration, done, clip = true }: { from: string; to: string; duration: number; done: () => void; clip?: boolean }) {
  const stage = useContext(StageContext)!;
  const { scale, version, pixels } = stage;
  const s = presentScene();
  const a = s && findNode(s.tree, from);
  const b = s && findNode(s.tree, to);
  const parts = a && b ? smartParts(a, b) : [];
  // Plain shapes on both sides change colour, corners and opacity smoothly (no pictures to fade).
  const lookOf = (id: string, own?: boolean): PlainLook | null => {
    const n = s && findNode(s.tree, id);
    return n && s ? plainLook(n, varsAt(s.tree, id, s.vars), own) : null;
  };
  const looks = parts.map((part) => {
    if (!part.from || !part.to) return null;
    const [x, y] = [lookOf(part.from, part.own), lookOf(part.to, part.own)];
    return x && y ? ([x, y] as const) : null;
  });
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const finish = useRef(done);
  finish.current = done;
  useLayoutEffect(() => {
    if (!a || !b) return void finish.current();
    const options: KeyframeAnimationOptions = { duration, easing: EASE, fill: "both" };
    const anims: Animation[] = [];
    parts.forEach((part, i) => {
      const el = els.current[i];
      if (!el) return;
      const [was, now] = [part.from && place(part.from, from), part.to && place(part.to, to)];
      const look = looks[i];
      if (was && now && look) anims.push(el.animate([{ ...was, ...lookCss(look[0], scale) }, { ...now, ...lookCss(look[1], scale) }], options));
      else if (was && now) {
        anims.push(el.animate([was, now], options));
        const [old, next] = el.children as unknown as [HTMLElement, HTMLElement];
        // The old picture stays until halfway, under the new one fading in: no dip as they cross.
        anims.push(old.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], options));
        anims.push(next.animate([{ opacity: 0 }, { opacity: 1 }], options));
      } else anims.push(el.animate([{ opacity: was ? 1 : 0 }, { opacity: was ? 0 : 1 }], options));
    });
    const all = Promise.all(anims.map((x) => x.finished));
    let live = true;
    all.then(
      () => live && finish.current(),
      () => {},
    );
    if (!anims.length) finish.current();
    return () => ((live = false), anims.forEach((x) => x.cancel()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s || !a || !b) return null;
  /** A layer's box in its screen, on screen. */
  function place(id: string, screen: string) {
    const box = s!.boxes.get(id);
    const frame = s!.boxes.get(screen);
    if (!box || !frame) return { left: "0px", top: "0px", width: "0px", height: "0px" };
    return { left: `${(box.x - frame.x) * scale}px`, top: `${(box.y - frame.y) * scale}px`, width: `${box.w * scale}px`, height: `${box.h * scale}px` };
  }
  const pic = (id: string, own?: boolean) => {
    const box = s.boxes.get(id);
    const node = findNode(s.tree, id);
    if (!box || !node) return null;
    const hide = own ? node.children.map((c) => c.id) : undefined;
    return pieceOf([id], box, version, pixels, { transparent: true, ...(hide?.length ? { hide } : {}) });
  };
  const img = (url: string | null, which: string) =>
    url ? <img data-smart-picture={which} src={url} alt="" draggable={false} className="absolute inset-0 block h-full w-full max-w-none select-none" /> : <span className="absolute inset-0" />;
  return (
    <div data-smart className={cx("pointer-events-none absolute inset-0", clip && "overflow-hidden")}>
      {parts.map((part, i) => (
        <div
          key={`${part.from ?? ""}>${part.to ?? ""}`}
          ref={(el) => void (els.current[i] = el)}
          data-smart-part={`${part.from ?? ""}>${part.to ?? ""}`}
          data-smart-look={looks[i] ? "" : undefined}
          className="absolute"
          style={looks[i] ? { ...place(part.from!, from), ...lookCss(looks[i]![0], scale) } : part.to ? place(part.to, to) : place(part.from!, from)}
        >
          {looks[i] ? null : part.from && part.to ? (
            <>
              {img(pic(part.from, part.own), "from")}
              {img(pic(part.to, part.own), "to")}
            </>
          ) : (
            img(pic((part.to ?? part.from)!, part.own), part.to ? "to" : "from")
          )}
        </div>
      ))}
    </div>
  );
}

/** An overlay coming in: fading, or moving in from its own size away. */
function animateOverlay(kind: Transition, duration: number, el: HTMLElement): void {
  if (kind === "instant") return;
  // An overlay has nothing to match: Smart animate fades it in.
  if (kind === "dissolve" || kind === "smart-animate") return void el.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: EASE });
  const [dx, dy] = FROM[kind.split("-")[1] as Way];
  el.animate([{ transform: `translate(${dx * 100}%, ${dy * 100}%)`, opacity: 0 }, { transform: "translate(0, 0)", opacity: 1 }], { duration, easing: EASE });
}

function toggleFit() {
  store.set((s) => (s.presenting ? { presenting: { ...s.presenting, fit: !s.presenting.fit, transition: undefined } } : {}));
}

/** The device around the screen (w × h on screen): its body behind, its marks (a phone's island, a laptop's base, a window's buttons). */
function DeviceBody({ kind, shape, w, h, children }: { kind: Exclude<Device, "none">; shape: DeviceShape; w: number; h: number; children: ReactNode }) {
  const base = 14;
  return (
    <div data-device={kind} className="relative shrink-0" style={{ width: w, height: h }}>
      <div
        className="pointer-events-none absolute"
        style={{
          left: -shape.side,
          right: -shape.side,
          top: -shape.top,
          bottom: -(kind === "laptop" ? shape.bottom - base : shape.bottom),
          borderRadius: kind === "browser" ? `${shape.body}px ${shape.body}px 0 0` : shape.body,
          background: kind === "browser" ? "#2b2c30" : "#0b0b0c",
          boxShadow: "0 0 0 1px rgba(255,255,255,0.14), 0 24px 80px rgba(0,0,0,0.55)",
        }}
      />
      {kind === "browser" && (
        <div className="pointer-events-none absolute flex items-center gap-2" style={{ left: 14, top: -shape.top, height: shape.top }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
            <span key={c} className="h-3 w-3 rounded-full" style={{ background: c }} />
          ))}
        </div>
      )}
      {kind === "laptop" && (
        <div
          className="pointer-events-none absolute"
          style={{ left: -shape.side - 56, right: -shape.side - 56, top: h + shape.bottom - base, height: base, borderRadius: "2px 2px 14px 14px", background: "linear-gradient(#d4d6db, #8f9299)" }}
        >
          <span className="absolute top-0 left-1/2 h-[5px] w-[96px] -translate-x-1/2 rounded-b-[6px] bg-[#a3a6ad]" />
        </div>
      )}
      {children}
      {kind === "phone" && <span className="pointer-events-none absolute top-[10px] left-1/2 z-10 h-[28px] w-[96px] -translate-x-1/2 rounded-full bg-black" />}
    </div>
  );
}

/** A choice in the bar (the flow, the device), its menu inside the presentation (which may be full screen). */
function BarMenu<T extends string>({
  label,
  icon,
  text,
  value,
  options,
  onChange,
  container,
}: {
  label: string;
  icon: ReactNode;
  text: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  container: RefObject<HTMLElement | null>;
}) {
  // Controlled, so opening renders again and finds the presentation (there on the first render only after it).
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <button type="button" title={label} aria-label={label} className="flex h-8 max-w-[180px] items-center gap-1.5 rounded-full px-2.5 hover:bg-white/10 data-[state=open]:bg-white/10">
          {icon}
          <span className="truncate">{text}</span>
          <ChevronDown size={12} strokeWidth={1.5} className="shrink-0 text-white/60" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container.current}>
        <DropdownMenu.Content side="top" sideOffset={8} onClick={(e) => e.stopPropagation()} className="z-[60] min-w-[160px] rounded-[10px] border border-white/10 bg-[#1e1f22] p-1 text-[13px] text-white/90 shadow-lg">
          {options.map((o) => (
            <DropdownMenu.Item key={o.value} onSelect={() => onChange(o.value)} className="flex h-8 cursor-default items-center gap-2 rounded-[6px] px-2.5 outline-none data-[highlighted]:bg-white/10">
              <span className="flex-1 truncate">{o.label}</span>
              {o.value === value && <Check size={14} strokeWidth={1.5} />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function BarButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
