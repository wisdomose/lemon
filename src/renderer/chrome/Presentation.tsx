// The presentation (present.ts): one frame at a time over the whole screen, fitted or at 100%, with a
// bar of controls that shows while the pointer moves. Keys: ← → ↑ ↓ PageUp PageDown move through the
// slides, Space and Enter go on, Home and End jump to the ends, Backspace goes back to the frame shown
// before, R to the first, F switches fit / 100%, Escape leaves.
//
// As a prototype (prototype.ts): nodes with an "on click" link can be pressed and go where it says,
// with its transition; a press anywhere else flashes what can be pressed; a frame's "after a delay"
// link fires on its own. Frames are drawn by the same engine as the canvas, sharp at the screen's
// pixel density, and redrawn when the document changes.
import { ChevronLeft, ChevronRight, Maximize, Scaling, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Transition } from "../../doc/schema.js";
import { screenshot } from "../../render/screenshot.js";
import { follow, isScreen, restart, slides, stepSlide, stopPresenting, type Presenting } from "../present.js";
import { delayed, hotspots } from "../prototype.js";
import { assets, currentScene, engine } from "../scene.js";
import { store, useEditor } from "../store.js";
import { cx } from "../ui/kit.js";

export function Presentation() {
  const presenting = useEditor((s) => s.presenting);
  return presenting ? <Shown p={presenting} /> : null;
}

interface Screen {
  w: number;
  h: number;
  dpr: number;
}

/** A frame as shown: its picture and its size on screen. */
interface Shot {
  id: string;
  url: string | null;
  w: number;
  h: number;
  scale: number;
}

/** Pictures of frames, by frame, document version and pixel density (the last dozen kept). */
function usePictures() {
  const cache = useRef(new Map<string, string | null>());
  useEffect(() => () => cache.current.forEach((url) => url && URL.revokeObjectURL(url)), []);
  return (id: string, version: number, fit: boolean, screen: Screen, keep: string[]): Shot | null => {
    const s = currentScene();
    const b = s?.boxes.get(id);
    if (!s || !b) return null;
    const scale = fit ? Math.min(screen.w / b.w, screen.h / b.h) : 1;
    const pixels = Math.min(2, scale * screen.dpr);
    const key = `${id}|${version}|${pixels.toFixed(3)}`;
    let url = cache.current.get(key);
    if (url === undefined) {
      try {
        const pic = screenshot(engine.ck, s.tree, s.boxes, s.vars, engine.text, assets, id, Math.max(b.w, b.h, 1) * pixels);
        url = URL.createObjectURL(new Blob([pic.png as BlobPart], { type: "image/png" }));
      } catch {
        url = null;
      }
      cache.current.set(key, url);
      for (const [k, u] of cache.current) {
        if (cache.current.size <= 12) break;
        if (k === key || keep.some((id) => k.startsWith(`${id}|`))) continue;
        if (u) URL.revokeObjectURL(u);
        cache.current.delete(k);
      }
    }
    return { id, url, w: b.w * scale, h: b.h * scale, scale };
  };
}

function Shown({ p }: { p: Presenting }) {
  const { slide, fit } = p;
  const version = useEditor((s) => s.docVersion);
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<Screen>(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }));
  const [controls, setControls] = useState(true);
  const [flash, setFlash] = useState(0);
  const [leaving, setLeaving] = useState<Shot | null>(null);
  const picture = usePictures();

  const s = currentScene();
  const frame = s?.tree.children.find((f) => f.id === slide);
  const all = s ? slides(s.tree) : [];
  const index = all.findIndex((f) => f.id === slide);
  const shot = picture(slide, version, fit, screen, [slide, leaving?.id ?? ""]);
  const spots = frame && s ? hotspots(frame, s.boxes) : [];

  // The frame went away (deleted, no longer top-level): back to the canvas.
  const gone = !s || !isScreen(s.tree, slide);
  useEffect(() => {
    if (gone) stopPresenting();
  }, [gone]);

  // A move between frames: the frame left stays under the new one while the transition runs.
  const shown = useRef<{ id: string; shot: Shot | null }>({ id: slide, shot });
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { id: slide, shot };
    if (before.id === slide) return;
    const t = p.transition;
    if (!t || !before.shot || !current.current) return setLeaving(null);
    setLeaving(before.shot);
    const anim = animate(t.kind, t.back, t.duration, current.current, () => previous.current);
    const done = () => setLeaving(null);
    anim.finished.then(done, done);
    return () => anim.cancel();
  }, [slide]); // eslint-disable-line react-hooks/exhaustive-deps
  if (shown.current.id === slide) shown.current.shot = shot;

  // A frame's "after a delay" link fires once it has shown that long.
  useEffect(() => {
    const link = frame && delayed(frame);
    if (!link) return;
    const timer = setTimeout(() => follow(link), Math.max(0, link.delay ?? 800));
    return () => clearTimeout(timer);
  }, [slide]); // eslint-disable-line react-hooks/exhaustive-deps

  // Full screen while presenting; leaving full screen (Escape, the system) ends the presentation.
  useEffect(() => {
    const el = root.current;
    el?.focus();
    if (el && !document.fullscreenElement) void el.requestFullscreen?.().catch(() => {});
    const onChange = () => !document.fullscreenElement && stopPresenting();
    const onResize = () => setScreen({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 });
    document.addEventListener("fullscreenchange", onChange);
    addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      removeEventListener("resize", onResize);
    };
  }, []);

  // The presentation takes every key before the editor's shortcuts see it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"];
      const back = ["ArrowLeft", "ArrowUp", "PageUp"];
      const key = e.key.toLowerCase();
      if (e.key === "Escape") stopPresenting();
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
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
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

  const w = shot?.w ?? 0;
  const h = shot?.h ?? 0;
  return (
    <div
      ref={root}
      tabIndex={-1}
      data-presentation
      onClick={() => setFlash((n) => n + 1)}
      className={cx("fixed inset-0 z-50 bg-black outline-none", fit ? "overflow-hidden" : "overflow-auto", !controls && "cursor-none")}
    >
      {leaving && (
        <div ref={previous} className="pointer-events-none fixed inset-0 flex items-center justify-center">
          {leaving.url && <img src={leaving.url} alt="" draggable={false} style={{ width: leaving.w, height: leaving.h }} className="block max-w-none select-none" />}
        </div>
      )}
      <div
        ref={current}
        className="relative flex min-h-full min-w-full items-center justify-center"
        style={{ width: fit ? undefined : Math.max(w, screen.w), height: fit ? undefined : Math.max(h, screen.h) }}
      >
        <div data-frame={slide} className="relative overflow-hidden bg-black" style={{ width: w, height: h }}>
          {shot?.url && <img src={shot.url} alt={frame?.props.name ?? "Frame"} draggable={false} style={{ width: w, height: h }} className="block max-w-none select-none" />}
          {shot &&
            spots.map((spot) => (
              <div
                key={spot.id}
                data-hotspot={spot.id}
                onClick={(e) => (e.stopPropagation(), follow(spot.link))}
                className={cx(
                  "absolute cursor-pointer rounded-[2px] transition-[background-color,box-shadow] duration-300",
                  flash ? "bg-[#3d99ff]/25 shadow-[inset_0_0_0_2px_#3d99ff]" : "bg-transparent",
                )}
                style={{ left: spot.box.x * shot.scale, top: spot.box.y * shot.scale, width: spot.box.w * shot.scale, height: spot.box.h * shot.scale }}
              />
            ))}
        </div>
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
        <span className="mx-1 h-5 w-px bg-white/15" />
        <BarButton label={fit ? "Show at 100% (F)" : "Fit to screen (F)"} onClick={toggleFit}>
          {fit ? <Scaling size={16} strokeWidth={1.5} /> : <Maximize size={16} strokeWidth={1.5} />}
        </BarButton>
        <BarButton label="Stop presenting (Esc)" onClick={stopPresenting}>
          <X size={16} strokeWidth={1.5} />
        </BarButton>
      </div>
    </div>
  );
}

/**
 * Runs a transition: the new frame (`into`) comes in over the one left (`from`, mounted by the next
 * render). "slide" moves only the new frame, "push" both; going back runs it the other way.
 */
function animate(kind: Transition, back: boolean, duration: number, into: HTMLElement, from: () => HTMLElement | null): Animation {
  const options: KeyframeAnimationOptions = { duration, easing: "cubic-bezier(0.3, 0, 0.2, 1)" };
  if (kind === "dissolve") return into.animate([{ opacity: 0 }, { opacity: 1 }], options);
  const [type, way] = kind.split("-") as ["slide" | "push", "left" | "right" | "up" | "down"];
  // Where the new frame starts, as a share of the screen: "left" comes in from the right.
  const ways: Record<typeof way, [number, number]> = { left: [1, 0], right: [-1, 0], up: [0, 1], down: [0, -1] };
  let [dx, dy] = ways[way];
  if (back) [dx, dy] = [-dx, -dy];
  const at = (x: number, y: number) => ({ transform: `translate(${x * 100}vw, ${y * 100}vh)` });
  const anim = into.animate([at(dx, dy), at(0, 0)], options);
  if (type === "push") requestAnimationFrame(() => from()?.animate([at(0, 0), at(-dx, -dy)], { ...options, fill: "forwards" }));
  return anim;
}

function toggleFit() {
  store.set((s) => (s.presenting ? { presenting: { ...s.presenting, fit: !s.presenting.fit, transition: undefined } } : {}));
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
