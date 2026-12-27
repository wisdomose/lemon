// Home's files, in an island: Recents, Drafts and Design systems as tabs, a search field, and grid and
// list views. A card shows its picture, its name and where it is and when it was used; a click selects
// it, a double-click (or Enter) opens it, and its "…" menu opens, shows, renames, and removes or deletes it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog as D, DropdownMenu as M } from "radix-ui";
import { ChevronDown, ChevronUp, Ellipsis, File as FileIcon, LayoutGrid, List, Search, X } from "lucide-react";
import type { FileCard } from "../../main/files.js";
import type { Bridge, DashboardFiles } from "../bridge.js";
import { BUTTON_GHOST, BUTTON_PRIMARY, DIALOG_OVERLAY, DIALOG_PANEL, TEXT_INPUT, Tip, cx } from "../ui/kit.js";
import { MenuContent, MenuItem, MenuSeparator } from "../ui/menu.js";
import logoUrl from "../../../assets/icon.png?url";

type Shelf = "recents" | "drafts" | "systems";
type View = "grid" | "list";
const VIEW_KEY = "dashboard-view";

/** When the file was last used: opened or edited, whichever is later. */
const lastUsed = (f: FileCard) => Math.max(f.openedAt ?? 0, f.editedAt);

/** "Edited 1m ago", "Opened 17h ago". */
function usedLabel(f: FileCard): string {
  return f.openedAt && f.openedAt >= f.editedAt ? `Opened ${ago(f.openedAt)}` : `Edited ${ago(f.editedAt)}`;
}

/** "~/Design · edited 2m ago", "Drafts · opened 1h ago": where the file is and when it was used. */
const whereLabel = (f: FileCard) => `${f.draft ? "Drafts" : (f.folder ?? "")}${f.draft || f.folder ? " · " : ""}${usedLabel(f).toLowerCase()}`;

export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return dateLabel(at);
}

/** "10/28/2026", as Pen writes dates. */
const dateLabel = (at: number) => new Date(at).toLocaleDateString("en-US");

/** Windows calls it Explorer, macOS Finder. */
const SHOW_IN = /Mac/i.test(navigator.userAgent) ? "Show in Finder" : /Win/i.test(navigator.userAgent) ? "Show in Explorer" : "Show in Folder";

export function FileBrowser({ files, bridge }: { files: DashboardFiles; bridge: Bridge }) {
  const [shelf, setShelf] = useState<Shelf>("recents");
  const [view, setViewState] = useState<View>(() => {
    try {
      return (localStorage.getItem(VIEW_KEY) as View | null) ?? "grid";
    } catch {
      return "grid";
    }
  });
  const setView = (v: View) => {
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // The view just isn't remembered.
    }
    setViewState(v);
  };
  const [picked, setPicked] = useState<string | null>(null);
  const [newestFirst, setNewestFirst] = useState(true);
  const [renaming, setRenaming] = useState<FileCard | null>(null);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // "/" goes to the search field, as its key hint says.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "/" || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      e.preventDefault();
      search.current?.focus();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const all = shelf === "recents" ? files.recents : shelf === "drafts" ? files.drafts : [];
  const q = query.trim().toLowerCase();
  const list = q ? all.filter((f) => `${f.folder ?? ""} ${f.name}`.toLowerCase().includes(q)) : all;
  const sorted = [...list].sort((a, b) => (newestFirst ? lastUsed(b) - lastUsed(a) : lastUsed(a) - lastUsed(b)));
  const d = bridge.dashboard;

  const menu = (f: FileCard) => (
    <MoreMenu onOpen={() => setPicked(f.path)}>
      <MenuItem label="Open" onSelect={() => void d.open(f.path)} />
      <MenuItem label={SHOW_IN} onSelect={() => void d.reveal(f.path)} />
      <MenuItem label="Rename" onSelect={() => setRenaming(f)} />
      <MenuSeparator />
      {f.draft && shelf === "drafts" ? (
        <MenuItem label="Delete draft" danger onSelect={() => void d.deleteDraft(f.path)} />
      ) : (
        <MenuItem label="Remove from recents" onSelect={() => void d.forget(f.path)} />
      )}
    </MoreMenu>
  );
  const name = (f: FileCard) => (
    <span className="truncate text-[12.5px] font-semibold text-foreground" title={f.path}>
      {f.name.replace(/\.pen$/i, "")}
    </span>
  );
  const pickProps = (f: FileCard) => ({
    tabIndex: 0,
    "data-file": f.name,
    onClick: () => setPicked(f.path),
    onDoubleClick: () => void d.open(f.path),
    onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && void d.open(f.path),
  });

  return (
    <section data-files className="island flex min-h-[320px] shrink-0 grow flex-col px-4 pt-3 pb-4">
      <div className="flex h-8 shrink-0 items-center gap-1">
        <div role="tablist" className="flex gap-0.5 rounded-[7px] bg-island2 p-[3px]">
          {(
            [
              ["recents", "Recents"],
              ["drafts", "Drafts"],
              ["systems", "Design systems"],
            ] as const
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={shelf === s}
              onClick={() => setShelf(s)}
              className={cx(
                "flex h-[26px] items-center rounded-[5px] px-2.5 text-[12.5px] outline-none focus-visible:ring-1 focus-visible:ring-select",
                shelf === s ? "bg-island3 font-semibold text-foreground" : "text-ink2 hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <label className="flex h-7 w-[220px] items-center gap-[7px] rounded-[6px] bg-island2 px-[9px] focus-within:ring-1 focus-within:ring-select">
          <Search size={13} strokeWidth={1.5} className="shrink-0 text-ink3" />
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
            placeholder="Search files"
            aria-label="Search files"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-ink3"
          />
          {!query && <kbd className="flex h-5 items-center rounded-[4px] border border-hairline bg-island px-1.5 font-mono text-[10.5px] text-ink2">/</kbd>}
        </label>
        {(["grid", "list"] as const).map((v) => {
          const Icon = v === "grid" ? LayoutGrid : List;
          return (
            <Tip key={v} label={v === "grid" ? "Grid" : "List"}>
              <button
                type="button"
                aria-label={v === "grid" ? "Grid" : "List"}
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cx("flex h-7 w-7 items-center justify-center rounded-[6px] outline-none focus-visible:ring-1 focus-visible:ring-select", view === v ? "bg-island3 text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground")}
              >
                <Icon size={15} strokeWidth={1.5} />
              </button>
            </Tip>
          );
        })}
      </div>

      {shelf === "systems" ? (
        <Empty>Design systems you add show up here.</Empty>
      ) : !all.length ? (
        <Empty>{shelf === "recents" ? "Files you open show up here." : "New files are kept here until you save them somewhere else."}</Empty>
      ) : !list.length ? (
        <Empty>No files match “{query.trim()}”.</Empty>
      ) : view === "grid" ? (
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-x-[14px] gap-y-5">
          {sorted.map((f) => (
            <div key={f.path} {...pickProps(f)} className="group relative flex cursor-default flex-col gap-2 rounded-[8px] outline-none">
              <div
                className={cx(
                  "relative flex h-[150px] items-center justify-center overflow-hidden rounded-[8px] border bg-island2",
                  picked === f.path ? "border-select ring-1 ring-select" : "border-hairline group-hover:border-ink3/40 group-focus-visible:ring-1 group-focus-visible:ring-select",
                )}
              >
                {f.thumb ? <img src={f.thumb} alt="" className="h-full w-full object-contain" draggable={false} /> : <Placeholder />}
                <div className={cx("absolute top-2 right-2", picked === f.path ? "flex" : "hidden group-hover:flex has-[[data-state=open]]:flex")}>{menu(f)}</div>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5 px-0.5">
                {name(f)}
                <span className="truncate font-mono text-[10.5px] text-ink3">{whereLabel(f)}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 text-[12.5px]">
          <div className="flex h-8 items-center gap-3 px-2 font-mono text-[10px] tracking-[0.12em] text-ink3 uppercase">
            <span className="w-[47px]" />
            <span className="flex-1">Name</span>
            <button type="button" onClick={() => setNewestFirst(!newestFirst)} className="flex w-[200px] items-center gap-1 uppercase hover:text-foreground">
              Last used {newestFirst ? <ChevronDown size={11} strokeWidth={2} /> : <ChevronUp size={11} strokeWidth={2} />}
            </button>
            <span className="w-[150px]">Created</span>
            <span className="w-8" />
          </div>
          {sorted.map((f) => (
            <div
              key={f.path}
              {...pickProps(f)}
              className={cx(
                "group flex h-11 cursor-default items-center gap-3 rounded-[6px] px-2 outline-none focus-visible:ring-1 focus-visible:ring-select",
                picked === f.path ? "bg-select-soft" : "hover:bg-hover",
              )}
            >
              <span className="flex h-[30px] w-[47px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-hairline bg-island2">
                {f.thumb ? <img src={f.thumb} alt="" className="h-full w-full object-contain" draggable={false} /> : <FileIcon size={12} strokeWidth={1.5} className="text-ink3" />}
              </span>
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                {name(f)}
                <span className="truncate font-mono text-[10.5px] text-ink3">{f.draft ? "Drafts" : f.folder}</span>
              </span>
              <span className="w-[200px] font-mono text-[11px] text-ink2">{usedLabel(f)}</span>
              <span className="w-[150px] font-mono text-[11px] text-ink2">{dateLabel(f.createdAt)}</span>
              <span className={cx("w-8 justify-end", picked === f.path ? "flex" : "hidden group-hover:flex has-[[data-state=open]]:flex")}>{menu(f)}</span>
            </div>
          ))}
        </div>
      )}
      <RenameDialog file={renaming} onClose={() => setRenaming(null)} bridge={bridge} />
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="mt-6 px-0.5 text-[12.5px] text-ink3">{children}</p>;
}

/** A file with no picture yet: the product's mark, greyed out (Pen shows its own). */
function Placeholder() {
  return <img src={logoUrl} alt="" className="h-9 w-9 opacity-20 grayscale" draggable={false} />;
}

/** A card's "…" button and its menu. */
function MoreMenu({ children, onOpen }: { children: ReactNode; onOpen: () => void }) {
  return (
    <M.Root onOpenChange={(open) => open && onOpen()}>
      <M.Trigger asChild>
        <button
          type="button"
          aria-label="More"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-island text-ink2 shadow-island hover:text-foreground"
        >
          <Ellipsis size={14} strokeWidth={1.5} />
        </button>
      </M.Trigger>
      {/* Not back to the "…" button: Rename's dialog has the focus by then. */}
      <MenuContent align="start" className="min-w-[140px]" onCloseAutoFocus={(e) => e.preventDefault()}>
        {children}
      </MenuContent>
    </M.Root>
  );
}

/** Pen's Rename dialog: the name without its extension selected; Save renames the file on disk. */
function RenameDialog({ file, onClose, bridge }: { file: FileCard | null; onClose: () => void; bridge: Bridge }) {
  return (
    <D.Root open={!!file} onOpenChange={(open) => !open && onClose()}>
      <D.Portal>
        <D.Overlay className={DIALOG_OVERLAY} />
        {/* A fresh form for each file, so its field starts with the file's name. */}
        {file && <RenameForm key={file.path} file={file} onClose={onClose} bridge={bridge} />}
      </D.Portal>
    </D.Root>
  );
}

function RenameForm({ file, onClose, bridge }: { file: FileCard; onClose: () => void; bridge: Bridge }) {
  const [name, setName] = useState(file.name);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The dialog would select the whole name; Pen selects the name before the extension.
  const focusName = (e: Event) => {
    e.preventDefault();
    input.current?.focus();
    input.current?.setSelectionRange(0, file.name.replace(/\.[^.]+$/, "").length);
  };
  const changed = name.trim() !== "" && name.trim() !== file.name;
  const save = async () => {
    if (!changed) return;
    const why = await bridge.dashboard.rename(file.path, name);
    if (why) setProblem(why);
    else onClose();
  };
  return (
    <D.Content onOpenAutoFocus={focusName} className={cx(DIALOG_PANEL, "w-[340px]")}>
      <D.Title className="text-[15px] font-semibold">Rename</D.Title>
      <D.Description className="mt-1 text-[12.5px] text-ink2">This also renames the file on your disk.</D.Description>
      <input
        ref={input}
        value={name}
        onChange={(e) => (setName(e.target.value), setProblem(null))}
        onKeyDown={(e) => e.key === "Enter" && void save()}
        className={cx(TEXT_INPUT, "mt-3")}
      />
      {problem && <p className="mt-2 text-[12px] text-danger">{problem}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <D.Close asChild>
          <button type="button" className={BUTTON_GHOST}>
            Cancel
          </button>
        </D.Close>
        <button
          type="button"
          disabled={!changed}
          onClick={() => void save()}
          className={BUTTON_PRIMARY}
        >
          Save
        </button>
      </div>
      <D.Close aria-label="Close" className="absolute top-4 right-4 flex h-6 w-6 items-center justify-center rounded-[6px] text-ink3 hover:bg-hover hover:text-foreground">
        <X size={14} strokeWidth={1.5} />
      </D.Close>
    </D.Content>
  );
}
