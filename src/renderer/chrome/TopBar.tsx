// The top bar: three islands over the canvas, and no title bar or menu strip. The empty strip between
// them drags the window.
//   Left, the file island: the mark (→ Home), Lemon ⌄ (the whole app menu), then on a file the folder,
//   the file's name (→ the open tabs) and whether it is saved; on Home, the tabs and "+".
//   Centre (a file): Design / Prototype / Code.
//   Right: who is here, the zoom, present, Share and Export on a file; the account and Settings on
//   Home; then the window buttons (macOS keeps its traffic lights, in the file island).
import { useEffect, useState, type ReactNode } from "react";
import { DropdownMenu as M } from "radix-ui";
import { ChevronDown, ChevronUp, ChevronsUpDown, CodeXml, Copy, Globe, Minus, PenTool, Play, Plus, Settings, Sparkles, Square, X } from "lucide-react";
import { PRODUCT } from "../../product.js";
import logoUrl from "../../../assets/icon.png?url";
import type { TabInfo, Tabs } from "../../main/shell.js";
import { Divider, IconButton, Island, Tip, cx } from "../ui/kit.js";
import { MENU_PANEL, MenuItem, MenuSeparator } from "../ui/menu.js";
import type { Bridge } from "../bridge.js";
import { store, useEditor, type Mode } from "../store.js";
import { AppMenu } from "./AppMenu.js";
import { MAC, keys, pageCommand } from "./commands.js";

/** The window's tabs, kept current. */
function useTabs(bridge: Bridge): Tabs {
  const [tabs, setTabs] = useState<Tabs>({ tabs: [], active: "home" });
  useEffect(() => {
    void bridge.tabs.get().then(setTabs);
    bridge.tabs.onChange(setTabs);
  }, [bridge]);
  return tabs;
}

/** The islands' look: 40px tall, 10px from the window's edges. */
const BAR = "absolute top-[10px] flex h-10 items-center [-webkit-app-region:no-drag]";

/** `onPresent` is the editor's (Home has no slides to present). */
export function TopBar({ bridge, initial, onPresent, presentMenu }: { bridge: Bridge; initial: string; onPresent?: () => void; presentMenu?: ReactNode }) {
  const tabs = useTabs(bridge);
  const home = tabs.active === "home";
  const shown = tabs.tabs.find((t) => t.id === tabs.active);
  return (
    <>
      {/* The strip the window is dragged by; the islands sit on it. */}
      <div aria-hidden className="absolute inset-x-0 top-0 h-[60px] [-webkit-app-region:drag]" />
      <FileIsland bridge={bridge} tabs={tabs} home={home} shown={shown} />
      {!home && <ModeSwitch />}
      <Island data-topbar-right className={cx(BAR, "right-[10px] gap-2 pr-1.5 pl-2")}>
        {home ? <Account bridge={bridge} initial={initial} /> : <FileActions initial={initial} onPresent={onPresent} presentMenu={presentMenu} bridge={bridge} />}
        {!MAC && (
          <>
            <Divider />
            <WindowButtons bridge={bridge} maximized={!!tabs.maximized} />
          </>
        )}
      </Island>
    </>
  );
}

/** The file island: mark, Lemon ⌄, then the file (or, on Home, the tabs). */
function FileIsland({ bridge, tabs, home, shown }: { bridge: Bridge; tabs: Tabs; home: boolean; shown: TabInfo | undefined }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const Chevron = menuOpen ? ChevronUp : ChevronDown;
  return (
    // macOS's traffic lights sit at its left end (12px in, 52px wide).
    <Island data-topbar className={cx(BAR, "left-[10px] gap-2 pr-3", MAC ? "pl-[72px]" : "pl-2", home && "gap-1 pr-1.5")}>
      <Tip label="Home" keys={keys("Mod+N")}>
        <button type="button" aria-label="Home" onClick={() => void bridge.tabs.show("home")} className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-[6px] outline-none focus-visible:ring-1 focus-visible:ring-select">
          <img src={logoUrl} alt="" className="h-6 w-6" />
        </button>
      </Tip>
      <AppMenu home={home} onOpenChange={setMenuOpen}>
        <button
          type="button"
          aria-label={`${PRODUCT.name} menu`}
          className={cx("flex h-7 items-center gap-1.5 rounded-[6px] pr-1.5 pl-1 text-[13.5px] font-semibold text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-select data-[state=open]:bg-island3", home && "mr-1")}
        >
          {PRODUCT.name}
          <Chevron size={12} strokeWidth={1.75} className={menuOpen ? "text-foreground" : "text-ink3"} />
        </button>
      </AppMenu>
      <Divider />
      {home ? <TabStrip bridge={bridge} tabs={tabs} /> : shown && <FileName bridge={bridge} tab={shown} tabs={tabs} />}
    </Island>
  );
}

/** The unsaved-changes dot, before a file's name. */
const EditedDot = ({ edited }: { edited: boolean }) => <span aria-hidden className={cx("h-[6px] w-[6px] shrink-0 rounded-full", edited && "bg-ink2")} />;

/** A file's folder for the switcher: "~/Desktop/design", or "Draft, not saved yet". */
function whereLabel(path: string | null): string {
  if (!path) return "Draft, not saved yet";
  const dir = path.replace(/[\\/][^\\/]*$/, "");
  return dir.replace(/^(\/home\/[^/]+|\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[\\/]|$)/, "~");
}

/** The file shown: its folder, its name (a button for the open tabs, ⇅) and its saved state. */
function FileName({ bridge, tab, tabs }: { bridge: Bridge; tab: TabInfo; tabs: Tabs }) {
  const [open, setOpen] = useState(false);
  const folder = tab.path?.split(/[\\/]/).slice(-2, -1)[0];
  const state = !tab.path ? "draft" : tab.edited ? "edited" : "saved";
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px]">
      {folder && (
        <>
          <span className="max-w-[140px] truncate text-ink2">{folder}</span>
          <span className="text-ink3">/</span>
        </>
      )}
      <M.Root open={open} onOpenChange={setOpen}>
        <M.Trigger asChild>
          <button
            type="button"
            aria-label={`${tab.name}, switch file`}
            title={tab.path ?? tab.name}
            className="-mx-1 flex h-[26px] min-w-0 items-center gap-[5px] rounded-[6px] pr-1 pl-[7px] font-semibold text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-select data-[state=open]:bg-island3"
          >
            {tab.edited && <EditedDot edited />}
            <span className="max-w-[220px] truncate">{tab.name}</span>
            <ChevronsUpDown size={14} strokeWidth={1.75} className={cx("shrink-0", open ? "text-foreground" : "text-ink3")} />
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="start" sideOffset={10} className={MENU_PANEL} style={{ minWidth: 240, maxWidth: 360 }}>
            {tabs.tabs.map((t) => (
              <OpenFile key={t.id} tab={t} current={t.id === tab.id} bridge={bridge} />
            ))}
          </M.Content>
        </M.Portal>
      </M.Root>
      <span className="font-mono text-[10.5px] text-ink3">{state}</span>
    </div>
  );
}

/**
 * An open file in the switcher: the unsaved dot, its name over its folder, and × on hover to close it
 * (Delete or Backspace closes the highlighted one). The menu stays open after a close, to close more.
 */
function OpenFile({ tab, current, bridge }: { tab: TabInfo; current: boolean; bridge: Bridge }) {
  const close = () => void bridge.tabs.close(tab.id);
  return (
    <M.Item
      title={tab.path ?? tab.name}
      onSelect={() => void bridge.tabs.show(tab.id)}
      onKeyDown={(e) => (e.key === "Delete" || e.key === "Backspace") && (e.preventDefault(), close())}
      className={cx(
        "group relative flex min-h-[34px] cursor-default select-none items-center gap-2 rounded-[5px] py-[5px] pr-2 pl-2 outline-none data-[highlighted]:bg-hover",
        current && "!bg-island3",
      )}
    >
      <EditedDot edited={tab.edited} />
      <span className="flex min-w-0 flex-1 flex-col leading-[1.3]">
        <span className={cx("truncate", current && "font-semibold")}>{tab.name}</span>
        <span className="truncate text-[11px] text-ink3">{whereLabel(tab.path)}</span>
      </span>
      <button
        type="button"
        aria-label={`Close ${tab.name}`}
        tabIndex={-1}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => (e.stopPropagation(), e.preventDefault(), close())}
        className="ml-2 hidden shrink-0 text-ink3 group-hover:flex group-data-[highlighted]:flex hover:text-foreground"
      >
        <X size={12} strokeWidth={1.75} />
      </button>
    </M.Item>
  );
}

/** Home's tabs: each open file (a dot while it has unsaved changes), and "+". */
function TabStrip({ bridge, tabs }: { bridge: Bridge; tabs: Tabs }) {
  return (
    <div role="tablist" className="ml-1 flex items-center gap-0.5">
      {tabs.tabs.map((t) => (
        <FileTab key={t.id} tab={t} shown={t.id === tabs.active} bridge={bridge} />
      ))}
      <Tip label="New file" keys={keys("Mod+Shift+N")}>
        <IconButton icon={Plus} aria-label="New file" onClick={() => void bridge.tabs.newFile()} />
      </Tip>
    </div>
  );
}

/** An open file on Home's strip: its name, and a dot for unsaved changes that turns into × on hover. */
function FileTab({ tab, shown, bridge }: { tab: TabInfo; shown: boolean; bridge: Bridge }) {
  const title = [tab.name, tab.edited && "Edited", tab.path].filter(Boolean).join("\n");
  return (
    <div
      role="tab"
      aria-selected={shown}
      title={title}
      onClick={() => void bridge.tabs.show(tab.id)}
      onAuxClick={(e) => e.button === 1 && void bridge.tabs.close(tab.id)}
      className={cx("group flex h-7 cursor-default items-center gap-1.5 rounded-[6px] pr-1.5 pl-2.5 text-[12.5px]", shown ? "bg-island3 text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground")}
    >
      <span className="max-w-[160px] truncate">{tab.name}</span>
      <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
        {tab.edited && <span className="h-[5px] w-[5px] rounded-full bg-ink3 group-hover:hidden" />}
        <button
          type="button"
          aria-label={`Close ${tab.name}`}
          title=""
          onClick={(e) => (e.stopPropagation(), void bridge.tabs.close(tab.id))}
          className="absolute inset-0 hidden items-center justify-center rounded-[4px] text-ink3 group-hover:flex hover:bg-press hover:text-foreground"
        >
          <X size={11} strokeWidth={1.75} />
        </button>
      </span>
    </div>
  );
}

const MODES: { mode: Mode; label: string; Icon: typeof PenTool }[] = [
  { mode: "design", label: "Design", Icon: PenTool },
  { mode: "prototype", label: "Prototype", Icon: Play },
  { mode: "code", label: "Code", Icon: CodeXml },
];

/** Design / Prototype / Code: what the right panel is for. */
function ModeSwitch() {
  const mode = useEditor((s) => s.mode);
  return (
    <Island role="radiogroup" aria-label="Mode" className={cx(BAR, "left-1/2 -translate-x-1/2 gap-0.5 p-[5px]")}>
      {MODES.map(({ mode: m, label, Icon }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          onClick={() => store.set({ mode: m })}
          className={cx(
            "flex h-[30px] items-center gap-[7px] rounded-[6px] px-3 text-[12.5px] outline-none focus-visible:ring-1 focus-visible:ring-select",
            mode === m ? "bg-island3 font-semibold text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground",
          )}
        >
          <Icon size={14} strokeWidth={1.5} className={mode === m ? "text-foreground" : "text-ink3"} />
          {label}
        </button>
      ))}
    </Island>
  );
}

/** A file's right island: who is here, the zoom, present, the browser, Share and Export. */
function FileActions({ initial, onPresent, presentMenu, bridge }: { initial: string; onPresent?: () => void; presentMenu?: ReactNode; bridge: Bridge }) {
  const working = useEditor((s) => s.agentStatus !== null || s.liveSessions.length > 0);
  const sidebarOpen = useEditor((s) => !!s.sidebar?.open);
  const zoom = useEditor((s) => s.zoom);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  return (
    <>
      <div className="flex items-center">
        {working && (
          <Tip label="The agent is working">
            <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-island3 ring-1 ring-agent ring-inset">
              <Sparkles size={13} strokeWidth={1.75} className="text-agent" />
            </span>
          </Tip>
        )}
        <span className={cx("flex h-6 w-6 items-center justify-center rounded-[6px] bg-island3 text-[9.5px] font-bold text-foreground ring-2 ring-island", working && "-ml-1")}>{initial}</span>
      </div>
      <M.Root>
        <M.Trigger asChild>
          <button type="button" aria-label="Zoom" className="h-7 rounded-[6px] px-1.5 font-mono text-[11.5px] text-ink2 tabular-nums outline-none hover:bg-hover hover:text-foreground data-[state=open]:bg-island3">
            {Math.round(zoom * 100)}%
          </button>
        </M.Trigger>
        <ZoomMenu />
      </M.Root>
      <span className="w-6" />
      <Tip label="Present" keys={keys("Mod+Enter")}>
        <IconButton icon={Play} aria-label="Present" className="text-foreground" onClick={onPresent} />
      </Tip>
      {presentMenu}
      <Tip label="Open a webpage and reproduce it on the canvas">
        <IconButton icon={Globe} aria-label="Browser" active={sidebarOpen} onClick={() => void bridge.browser.sidebar(sidebarOpen ? "hide" : "show")} />
      </Tip>
      <button type="button" className="h-7 rounded-[6px] bg-island2 px-3 text-[12.5px] font-semibold text-foreground ring-1 ring-hairline ring-inset hover:bg-hover">
        Share
      </button>
      <M.Root>
        <M.Trigger asChild>
          <button type="button" className="h-7 rounded-[6px] bg-primary px-3 text-[12.5px] font-semibold text-primary-foreground outline-none hover:bg-primary-hover active:bg-primary-press focus-visible:ring-2 focus-visible:ring-select">
            Export
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={10} className={MENU_PANEL} style={{ width: 200 }}>
            {(["png", "jpeg", "webp", "svg", "pdf"] as const).map((f) => (
              <MenuItem key={f} label={`Selection as ${f.toUpperCase()}`} disabled={!hasSelection} onSelect={() => pageCommand(`export-${f}`)} />
            ))}
          </M.Content>
        </M.Portal>
      </M.Root>
    </>
  );
}

/** The zoom level's menu. */
function ZoomMenu() {
  return (
    <M.Portal>
      <M.Content align="end" sideOffset={10} className={MENU_PANEL} style={{ width: 200 }}>
        <MenuItem label="Zoom in" keys={keys("Mod+=")} onSelect={() => pageCommand("zoom-in")} />
        <MenuItem label="Zoom out" keys={keys("Mod+-")} onSelect={() => pageCommand("zoom-out")} />
        <MenuSeparator />
        <MenuItem label="Zoom to fit" keys={keys("Shift+1")} onSelect={() => pageCommand("zoom-fit")} />
        <MenuItem label="Zoom to selection" keys={keys("Shift+2")} onSelect={() => pageCommand("zoom-selection")} />
        <MenuItem label="Zoom to design" keys={keys("Shift+3")} onSelect={() => pageCommand("zoom-design")} />
        <MenuSeparator />
        <MenuItem label="50%" onSelect={() => pageCommand("zoom-50")} />
        <MenuItem label="100%" keys={keys("Mod+0")} onSelect={() => pageCommand("zoom-100")} />
        <MenuItem label="200%" onSelect={() => pageCommand("zoom-200")} />
      </M.Content>
    </M.Portal>
  );
}

/** Home's right island: who is signed in, and Settings. */
function Account({ bridge, initial }: { bridge: Bridge; initial: string }) {
  const [who, setWho] = useState("");
  useEffect(() => void bridge.who().then(setWho), [bridge]);
  return (
    <>
      <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-island3 text-[9.5px] font-bold text-foreground">{initial}</span>
      <span className="max-w-[160px] truncate text-[12.5px] text-foreground">{who}</span>
      <span className="w-16" />
      <Tip label="Settings" keys={keys("Mod+,")}>
        <IconButton icon={Settings} aria-label="Settings" onClick={() => store.set({ settingsOpen: true })} />
      </Tip>
    </>
  );
}

/** Minimise, maximise (restore while maximised) and close, where the system doesn't draw them. */
function WindowButtons({ bridge, maximized }: { bridge: Bridge; maximized: boolean }) {
  const button = "flex h-7 w-7 items-center justify-center rounded-[6px] text-ink2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-select";
  return (
    <div className="flex items-center gap-0.5">
      <button type="button" aria-label="Minimise" className={button} onClick={() => void bridge.appCommand("minimize")}>
        <Minus size={14} strokeWidth={1.5} />
      </button>
      <button type="button" aria-label={maximized ? "Restore" : "Maximise"} className={button} onClick={() => void bridge.appCommand("maximize")}>
        {maximized ? <Copy size={11} strokeWidth={1.75} className="-scale-x-100" /> : <Square size={11} strokeWidth={1.75} />}
      </button>
      <button type="button" aria-label="Close" className={cx(button, "hover:!bg-danger hover:!text-white")} onClick={() => void bridge.appCommand("close-window")}>
        <X size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}
