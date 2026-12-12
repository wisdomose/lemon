// Present browser (present.ts): a browser node's live page over the whole screen, used as a browser,
// as in Pen. A bar on top goes back, forward and reloads, shows the address (and takes a new one),
// switches fit / 100% and leaves; Escape leaves too, with the browser selected on the canvas. The page
// is the node's own (laid out at the node's size): following a link changes the node's address.
import { ArrowLeft, ArrowRight, Maximize, RotateCw, Scaling, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as docStore from "../../doc/store.js";
import { pageKey } from "../canvas/live-pages.js";
import { presentableBrowser, stopPresentingBrowser } from "../present.js";
import { bridge, currentScene, doc, edit } from "../scene.js";
import { store, useEditor } from "../store.js";
import { cx } from "../ui/kit.js";
import { LivePage } from "./LivePage.js";

/** The bar's height: the page fits under it. */
const BAR = 44;

export function BrowserPresentation() {
  const p = useEditor((s) => s.presentingBrowser);
  return p ? <BrowserShown id={p.id} fit={p.fit} /> : null;
}

function toggleFit() {
  store.set((s) => (s.presentingBrowser ? { presentingBrowser: { ...s.presentingBrowser, fit: !s.presentingBrowser.fit } } : {}));
}

function BrowserShown({ id, fit }: { id: string; fit: boolean }) {
  useEditor((s) => s.docVersion);
  const root = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const [screen, setScreen] = useState(() => ({ w: innerWidth, h: innerHeight }));
  const box = currentScene()?.boxes.get(id);
  const url = docStore.exists(doc, id) ? String(docStore.propsOf(doc, id).url ?? "") : "";
  const [typed, setTyped] = useState<string | null>(null);

  // The node went away or lost its address: back to the canvas.
  const gone = !box || !presentableBrowser(id);
  useEffect(() => {
    if (gone) stopPresentingBrowser();
  }, [gone]);

  // Full screen; leaving it (the system's way) leaves Present browser. Escape is kept for leaving.
  useEffect(() => {
    const el = root.current;
    const keyboard = (navigator as Navigator & { keyboard?: { lock(keys: string[]): Promise<void>; unlock(): void } }).keyboard;
    if (el && !document.fullscreenElement) void el.requestFullscreen?.().then(() => keyboard?.lock(["Escape"])).catch(() => {});
    const onChange = () => !document.fullscreenElement && stopPresentingBrowser();
    const onResize = () => setScreen({ w: innerWidth, h: innerHeight });
    document.addEventListener("fullscreenchange", onChange);
    addEventListener("resize", onResize);
    root.current?.querySelector<HTMLElement>("[data-live-page]")?.focus();
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      removeEventListener("resize", onResize);
      keyboard?.unlock();
    };
  }, []);

  // Every key goes to the page (the editor's shortcuts see none), but Escape and the address bar's.
  useEffect(() => {
    const onKey = (type: "keyDown" | "keyUp") => (e: KeyboardEvent) => {
      if (e.target === address.current) {
        if (e.key === "Escape" && type === "keyDown") (e.preventDefault(), setTyped(null), address.current?.blur(), root.current?.querySelector<HTMLElement>("[data-live-page]")?.focus());
        return;
      }
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.key === "Escape") return void (type === "keyDown" && stopPresentingBrowser());
      if (type === "keyDown" && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") return address.current?.select();
      pageKey(id, e, type);
    };
    const down = onKey("keyDown");
    const up = onKey("keyUp");
    addEventListener("keydown", down, true);
    addEventListener("keyup", up, true);
    return () => (removeEventListener("keydown", down, true), removeEventListener("keyup", up, true));
  }, [id]);

  if (!box) return null;
  const area = { w: screen.w, h: screen.h - BAR };
  const k = fit ? Math.min(area.w / box.w, area.h / box.h) : 1;
  const go = () => {
    const next = (typed ?? "").trim();
    setTyped(null);
    if (next && next !== url) edit(() => docStore.update(doc, id, { url: next } as never));
    root.current?.querySelector<HTMLElement>("[data-live-page]")?.focus();
  };
  return (
    <div ref={root} data-present-browser={id} className="fixed inset-0 z-50 flex flex-col bg-[#101418] text-white/90">
      <div className="flex h-[44px] shrink-0 items-center gap-1 border-b border-white/10 bg-[#1e1f22] px-2 text-[13px]">
        <BarButton label="Back" onClick={() => void bridge.browser.command(id, "back")}>
          <ArrowLeft size={16} strokeWidth={1.5} />
        </BarButton>
        <BarButton label="Forward" onClick={() => void bridge.browser.command(id, "forward")}>
          <ArrowRight size={16} strokeWidth={1.5} />
        </BarButton>
        <BarButton label="Reload" onClick={() => void bridge.browser.command(id, "reload")}>
          <RotateCw size={15} strokeWidth={1.5} />
        </BarButton>
        <input
          ref={address}
          aria-label="Address"
          spellCheck={false}
          value={typed ?? url}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => setTyped(null)}
          onKeyDown={(e) => e.key === "Enter" && go()}
          className="mx-1 h-[30px] min-w-0 flex-1 rounded-full bg-white/[0.07] px-4 text-[13px] text-white/90 outline-none focus:bg-white/[0.12]"
        />
        <BarButton label={fit ? "Show at 100%" : "Fit to screen"} onClick={toggleFit}>
          {fit ? <Scaling size={16} strokeWidth={1.5} /> : <Maximize size={16} strokeWidth={1.5} />}
        </BarButton>
        <BarButton label="Stop presenting (Esc)" onClick={stopPresentingBrowser}>
          <X size={16} strokeWidth={1.5} />
        </BarButton>
      </div>
      <div className={cx("relative min-h-0 flex-1", fit ? "overflow-hidden" : "overflow-auto")}>
        <div className="flex min-h-full min-w-full items-center justify-center" style={{ width: fit ? undefined : Math.max(box.w, area.w), height: fit ? undefined : Math.max(box.h, area.h) }}>
          <LivePage id={id} width={box.w} height={box.h} scale={k} className="block bg-white" />
        </div>
      </div>
    </div>
  );
}

function BarButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-white/10">
      {children}
    </button>
  );
}
