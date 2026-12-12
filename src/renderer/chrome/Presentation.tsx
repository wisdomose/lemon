// The presentation (present.ts): one slide at a time over the whole screen, fitted or at 100%, with a
// bar of controls that shows while the pointer moves. Keys: ← → ↑ ↓ PageUp PageDown move, Space and
// Enter go on, Home and End jump to the ends, Escape leaves. The slide is drawn by the same engine as
// the canvas, sharp at the screen's pixel density, and redrawn when the document changes.
import { ChevronLeft, ChevronRight, Maximize, Scaling, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { screenshot } from "../../render/screenshot.js";
import { slides, stepSlide, stopPresenting } from "../present.js";
import { assets, currentScene, engine } from "../scene.js";
import { store, useEditor } from "../store.js";
import { cx } from "../ui/kit.js";

export function Presentation() {
  const presenting = useEditor((s) => s.presenting);
  return presenting ? <Shown slide={presenting.slide} fit={presenting.fit} /> : null;
}

function Shown({ slide, fit }: { slide: string; fit: boolean }) {
  const version = useEditor((s) => s.docVersion);
  const root = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 }));
  const [controls, setControls] = useState(true);

  const s = currentScene();
  const all = s ? slides(s.tree) : [];
  const index = all.findIndex((f) => f.id === slide);
  const box = s?.boxes.get(slide);

  // The slide went away (deleted, hidden, no longer top-level): back to the canvas.
  useEffect(() => {
    if (index < 0) stopPresenting();
  }, [index]);

  const scale = box ? (fit ? Math.min(screen.w / box.w, screen.h / box.h) : 1) : 1;
  const picture = useMemo(() => {
    const scene = currentScene();
    const b = scene?.boxes.get(slide);
    if (!scene || !b) return null;
    try {
      const pixels = Math.min(2, scale * screen.dpr);
      const pic = screenshot(engine.ck, scene.tree, scene.boxes, scene.vars, engine.text, assets, slide, Math.max(b.w, b.h, 1) * pixels);
      return URL.createObjectURL(new Blob([pic.png as BlobPart], { type: "image/png" }));
    } catch {
      return null;
    }
  }, [slide, version, scale, screen.dpr]);
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture)), [picture]);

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
      const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"];
      const back = ["ArrowLeft", "ArrowUp", "PageUp"];
      if (e.key === "Escape") stopPresenting();
      else if (next.includes(e.key)) stepSlide(1);
      else if (back.includes(e.key)) stepSlide(-1);
      else if (e.key === "Home") stepSlide(-Infinity);
      else if (e.key === "End") stepSlide(Infinity);
      else if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey) toggleFit();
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

  const w = box ? box.w * scale : 0;
  const h = box ? box.h * scale : 0;
  return (
    <div
      ref={root}
      tabIndex={-1}
      data-presentation
      className={cx("fixed inset-0 z-50 bg-black outline-none", fit ? "overflow-hidden" : "overflow-auto", !controls && "cursor-none")}
    >
      <div className="flex min-h-full min-w-full items-center justify-center" style={{ width: fit ? undefined : Math.max(w, screen.w), height: fit ? undefined : Math.max(h, screen.h) }}>
        {picture && <img src={picture} alt={all[index]?.props.name ?? "Slide"} draggable={false} style={{ width: w, height: h }} className="block max-w-none select-none" />}
      </div>
      <div
        className={cx(
          "fixed bottom-6 left-1/2 flex h-10 -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-[#1e1f22]/90 px-1.5 text-[13px] text-white/90 shadow-lg backdrop-blur transition-opacity duration-300",
          controls ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <BarButton label="Previous slide (←)" disabled={index <= 0} onClick={() => stepSlide(-1)}>
          <ChevronLeft size={18} strokeWidth={1.5} />
        </BarButton>
        <span className="min-w-[52px] text-center tabular-nums">
          {index + 1} / {all.length}
        </span>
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

function toggleFit() {
  store.set((s) => (s.presenting ? { presenting: { ...s.presenting, fit: !s.presenting.fit } } : {}));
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
