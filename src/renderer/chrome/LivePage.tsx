// A browser node's live page (canvas/live-pages.ts) as an element: its picture, kept up as the host
// sends what changed, taking the pointer and the wheel, and the keys while it has the focus (its owner
// passes them on with `pageKey`). Present shows one over each browser node of a screen, and Present
// browser shows one over the whole screen.
import { useEffect, useRef, type CSSProperties } from "react";
import { bridge } from "../scene.js";
import { heldPage, onPageFrame, pageCursor } from "../canvas/live-pages.js";
import type { PageInput } from "../../main/browser-pages.js";

const BUTTONS = ["left", "middle", "right"] as const;

/** The live page element that has the focus, if one has: the keys go to it. */
export function focusedPage(): string | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.dataset.livePage ? el.dataset.livePage : null;
}

export function LivePage({ id, width, height, scale, className, style }: { id: string; width: number; height: number; scale: number; className?: string; style?: CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const k = useRef(scale);
  k.current = scale;

  // The whole picture, then each changed part as it comes; the pointer as the page wants it.
  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    const put = (pixels: Uint8Array, w: number, h: number, x: number, y: number) => {
      // A page that is still opening can paint before it has a size.
      if (w <= 0 || h <= 0 || pixels.length < w * h * 4) return;
      const img = ctx.createImageData(w, h);
      const d = img.data;
      // BGRA → RGBA.
      for (let i = 0; i < d.length; i += 4) (d[i] = pixels[i + 2]!), (d[i + 1] = pixels[i + 1]!), (d[i + 2] = pixels[i]!), (d[i + 3] = pixels[i + 3]!);
      ctx.putImageData(img, x, y);
    };
    const whole = () => {
      const h = heldPage(id);
      if (!h) return;
      if (c.width !== h.width || c.height !== h.height) (c.width = h.width), (c.height = h.height);
      put(h.pixels, h.width, h.height, 0, 0);
      c.dataset.painted = "1";
    };
    whole();
    const off = onPageFrame((from, f) => {
      if (from !== id) return;
      if (c.width !== f.width || c.height !== f.height) return whole();
      put(f.pixels, f.w, f.h, f.x, f.y);
      c.dataset.painted = "1";
    });
    let raf = 0;
    const cursor = () => ((c.style.cursor = pageCursor(id)), (raf = requestAnimationFrame(cursor)));
    raf = requestAnimationFrame(cursor);
    // The wheel scrolls the page, not what holds it (a listener that can stop that is not passive).
    const at = (e: MouseEvent) => {
      const r = c.getBoundingClientRect();
      return { x: Math.round((e.clientX - r.left) / k.current), y: Math.round((e.clientY - r.top) / k.current) };
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      bridge.browser.input(id, { type: "mouseWheel", ...at(e), deltaX: -e.deltaX, deltaY: -e.deltaY });
    };
    const send = (type: "mouseDown" | "mouseUp" | "mouseMove") => (e: MouseEvent) => {
      const ev: PageInput = type === "mouseMove" ? { type, ...at(e) } : { type, ...at(e), button: BUTTONS[e.button] ?? "left", clickCount: e.detail || 1 };
      bridge.browser.input(id, ev);
    };
    const down = send("mouseDown");
    const onDown = (e: MouseEvent) => (c.focus(), down(e));
    const onUp = send("mouseUp");
    const onMove = send("mouseMove");
    c.addEventListener("wheel", onWheel, { passive: false });
    c.addEventListener("mousedown", onDown);
    c.addEventListener("mouseup", onUp);
    c.addEventListener("mousemove", onMove);
    bridge.browser.repaint();
    return () => {
      off();
      cancelAnimationFrame(raf);
      c.removeEventListener("wheel", onWheel);
      c.removeEventListener("mousedown", onDown);
      c.removeEventListener("mouseup", onUp);
      c.removeEventListener("mousemove", onMove);
    };
  }, [id]);

  return (
    <canvas
      ref={canvas}
      tabIndex={0}
      data-live-page={id}
      className={className}
      style={{ width: width * scale, height: height * scale, outline: "none", ...style }}
      // What holds it (a screen's presses, drag-to-scroll) leaves the page's own presses alone.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}
