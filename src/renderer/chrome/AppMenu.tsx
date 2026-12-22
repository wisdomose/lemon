// The Lemon ⌄ menu: the app's whole menu, opened from the file island (the window has no menu strip).
// The top level is File, Edit, View, Window and Help, then Settings and Quit; every file command is
// under File, as in the menu bar (main/menu.ts). On Home, what needs an open file is greyed.
import { useState, type ReactNode } from "react";
import { DropdownMenu as M } from "radix-ui";
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronRight,
  CircleHelp,
  Clipboard,
  Code,
  Copy,
  CopyPlus,
  Download,
  Eraser,
  Eye,
  File,
  FileImage,
  FileInput,
  FilePlus,
  FileText,
  FolderOpen,
  Fullscreen,
  History,
  Import,
  Info,
  Keyboard,
  Maximize,
  Minus,
  Moon,
  MoveLeft,
  MoveRight,
  PanelsTopLeft,
  PenTool,
  Power,
  Redo2,
  RefreshCw,
  Save,
  SaveAll,
  Frame,
  Scan,
  Scissors,
  Settings,
  Square,
  SquareDashed,
  SquarePen,
  Terminal,
  Trash2,
  Type,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { AppCommand } from "../../main/menu.js";
import { bridge } from "../bridge.js";
import { setSetting, toggleTheme, useEffectiveTheme, useSettings } from "../settings.js";
import { MENU_PANEL, MENU_ROW, MenuItem, MenuSeparator } from "../ui/menu.js";
import { cx } from "../ui/kit.js";
import { keys, pageCommand, type PageCommand } from "./commands.js";

const icon = (I: LucideIcon) => <I size={14} strokeWidth={1.5} />;
const app = (c: AppCommand) => () => void bridge.appCommand(c);
const page = (c: PageCommand) => () => pageCommand(c);

/** A submenu row and its panel. */
function Sub({ label, ic, disabled, width = 232, children }: { label: string; ic: LucideIcon; disabled?: boolean; width?: number; children: ReactNode }) {
  return (
    <M.Sub>
      <M.SubTrigger className={cx(MENU_ROW, "group")} disabled={disabled}>
        {icon(ic)}
        <span className="flex-1">{label}</span>
        <ChevronRight size={12} strokeWidth={1.5} className="!text-ink3" />
      </M.SubTrigger>
      <M.Portal>
        <M.SubContent sideOffset={8} alignOffset={-5} className={MENU_PANEL} style={{ width }}>
          {children}
        </M.SubContent>
      </M.Portal>
    </M.Sub>
  );
}

/** The menu's switch (Window › Dark mode). */
function Switch({ on }: { on: boolean }) {
  return (
    <span className={cx("flex h-[15px] w-[26px] items-center rounded-full p-[2px]", on ? "justify-end bg-primary" : "justify-start bg-island3")}>
      <span className={cx("h-[11px] w-[11px] rounded-full", on ? "bg-primary-foreground" : "bg-ink2")} />
    </span>
  );
}

/** `home`: the menu of the Home tab, where there is no file. `children` is the trigger. */
export function AppMenu({ home, onOpenChange, children }: { home: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  const [recent, setRecent] = useState<string[]>([]);
  const settings = useSettings();
  const dark = useEffectiveTheme() === "dark";
  const open = (o: boolean) => {
    if (o) void bridge.recents().then(setRecent);
    onOpenChange?.(o);
  };
  const name = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
  const folder = (path: string) => path.split(/[\\/]/).slice(0, -1).join("/").replace(/^\/(Users|home)\/[^/]+/, "~");
  const size = settings.chatTextSize;
  return (
    <M.Root onOpenChange={open}>
      <M.Trigger asChild>{children}</M.Trigger>
      <M.Portal>
        <M.Content align="start" sideOffset={6} className={MENU_PANEL} style={{ width: 200 }} data-app-menu>
          <Sub label="File" ic={File} width={240}>
            <MenuItem icon={icon(FilePlus)} label="New file" keys={keys("Mod+Shift+N")} onSelect={app("new-file")} />
            <MenuItem icon={icon(FolderOpen)} label="Open…" keys={keys("Mod+O")} onSelect={app("open")} />
            <Sub label="Open recent" ic={History} width={248}>
              {recent.map((p) => (
                <M.Item key={p} className={cx(MENU_ROW, "h-[38px]")} onSelect={() => void bridge.openPath(p)}>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate">{name(p)}</span>
                    <span className="truncate font-mono text-[10px] text-ink3">{folder(p)}</span>
                  </span>
                </M.Item>
              ))}
              {recent.length > 0 && <MenuSeparator />}
              <MenuItem icon={icon(Eraser)} label="Clear recent files" disabled={!recent.length} onSelect={app("clear-recents")} />
            </Sub>
            <MenuSeparator />
            <MenuItem icon={icon(Save)} label="Save" keys={keys("Mod+S")} disabled={home} onSelect={app("save")} />
            <MenuItem icon={icon(SaveAll)} label="Save as…" keys={keys("Mod+Shift+S")} disabled={home} onSelect={app("save-as")} />
            <MenuSeparator />
            <MenuItem icon={icon(Import)} label="Import…" disabled />
            <Sub label="Export selection" ic={Download} disabled={home}>
              <MenuItem icon={icon(FileImage)} label="PNG" onSelect={page("export-png")} />
              <MenuItem icon={icon(FileImage)} label="JPEG" onSelect={page("export-jpeg")} />
              <MenuItem icon={icon(FileImage)} label="WebP" onSelect={page("export-webp")} />
              <MenuItem icon={icon(PenTool)} label="SVG" onSelect={page("export-svg")} />
              <MenuItem icon={icon(FileText)} label="PDF" onSelect={page("export-pdf")} />
            </Sub>
            <MenuItem icon={icon(Camera)} label="Export snapshot…" disabled />
            <MenuSeparator />
            <MenuItem icon={icon(X)} label="Close tab" keys={keys("Mod+W")} disabled={home} onSelect={app("close-tab")} />
          </Sub>
          <Sub label="Edit" ic={SquarePen}>
            <MenuItem icon={icon(Undo2)} label="Undo" keys={keys("Mod+Z")} disabled={home} onSelect={page("undo")} />
            <MenuItem icon={icon(Redo2)} label="Redo" keys={keys("Mod+Shift+Z")} disabled={home} onSelect={page("redo")} />
            <MenuSeparator />
            <MenuItem icon={icon(Scissors)} label="Cut" keys={keys("Mod+X")} onSelect={app("cut")} />
            <MenuItem icon={icon(Copy)} label="Copy" keys={keys("Mod+C")} onSelect={app("copy")} />
            <MenuItem icon={icon(Clipboard)} label="Paste" keys={keys("Mod+V")} onSelect={app("paste")} />
            <MenuItem icon={icon(CopyPlus)} label="Duplicate" keys={keys("Mod+D")} disabled={home} onSelect={page("duplicate")} />
            <MenuItem icon={icon(Trash2)} label="Delete" keys="Del" disabled={home} onSelect={page("delete")} />
            <MenuSeparator />
            <MenuItem icon={icon(SquareDashed)} label="Select all" keys={keys("Mod+A")} disabled={home} onSelect={page("select-all")} />
          </Sub>
          <Sub label="View" ic={Eye}>
            <MenuItem icon={icon(PanelsTopLeft)} label="Show / hide UI" keys={keys("Mod+\\")} disabled={home} onSelect={page("toggle-ui")} />
            <Sub label="Agent chat text size" ic={Type} width={150}>
              {(["small", "medium", "large"] as const).map((s) => (
                <MenuItem key={s} label={s[0]!.toUpperCase() + s.slice(1)} checked={size === s} onSelect={() => setSetting("chatTextSize", s)} />
              ))}
            </Sub>
            <MenuSeparator />
            <MenuItem icon={icon(Maximize)} label="Zoom to fit" keys={keys("Shift+1")} disabled={home} onSelect={page("zoom-fit")} />
            <MenuItem icon={icon(Scan)} label="Zoom to selection" keys={keys("Shift+2")} disabled={home} onSelect={page("zoom-selection")} />
            <MenuItem icon={icon(Frame)} label="Zoom to design" keys={keys("Shift+3")} disabled={home} onSelect={page("zoom-design")} />
            <MenuSeparator />
            <MenuItem icon={icon(Fullscreen)} label="Full screen" keys="F11" onSelect={app("full-screen")} />
          </Sub>
          <Sub label="Window" ic={AppWindow} width={248}>
            <MenuItem icon={icon(Minus)} label="Minimise" keys={keys("Mod+M")} onSelect={app("minimize")} />
            <MenuItem icon={icon(Square)} label="Zoom" onSelect={app("maximize")} />
            <MenuSeparator />
            <M.Item className={cx(MENU_ROW, "group")} onSelect={(e) => (e.preventDefault(), toggleTheme())}>
              {icon(Moon)}
              <span className="flex-1">Dark mode</span>
              <Switch on={dark} />
            </M.Item>
            <MenuSeparator />
            <MenuItem icon={icon(ArrowLeft)} label="Previous tab" keys={keys("Mod+PgUp")} onSelect={app("previous-tab")} />
            <MenuItem icon={icon(ArrowRight)} label="Next tab" keys={keys("Mod+PgDn")} onSelect={app("next-tab")} />
            <MenuItem icon={icon(MoveLeft)} label="Move tab left" keys={keys("Mod+Shift+PgUp")} disabled={home} onSelect={app("move-tab-left")} />
            <MenuItem icon={icon(MoveRight)} label="Move tab right" keys={keys("Mod+Shift+PgDn")} disabled={home} onSelect={app("move-tab-right")} />
          </Sub>
          <Sub label="Help" ic={CircleHelp}>
            <MenuItem icon={icon(Keyboard)} label="Keyboard shortcuts" keys="?" disabled={home} onSelect={page("shortcuts")} />
            <MenuItem icon={icon(Code)} label="Guide: design to code" disabled />
            <MenuItem icon={icon(FileInput)} label="Guide: import from Figma" disabled />
            <MenuItem icon={icon(Terminal)} label="Install the lemon CLI…" disabled />
            <MenuSeparator />
            <MenuItem icon={icon(RefreshCw)} label="Check for updates" disabled />
            <MenuItem icon={icon(Info)} label="About Lemon" onSelect={app("about")} />
          </Sub>
          <MenuSeparator />
          <MenuItem icon={icon(Settings)} label="Settings…" keys={keys("Mod+,")} onSelect={page("settings")} />
          <MenuItem icon={icon(Power)} label="Quit Lemon" onSelect={app("quit")} />
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
