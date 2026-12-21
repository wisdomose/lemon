// Dropdown and context menus, Graphite style: an island with a hairline, neutral grey highlight (never
// the select colour), shortcuts in mono on the right, small-caps mono section labels, danger in red.
import { createContext, useContext, type ReactNode } from "react";
import { ContextMenu as C, DropdownMenu as M } from "radix-ui";
import { Check, ChevronRight } from "lucide-react";
import { cx } from "./kit.js";

// 28px rows, 12.5px text, 5px padding inside a 9px-round island, 1px gap between rows.
// The panel and row styles are shared with menus built from Radix parts directly (the model picker).
export const MENU_PANEL = "z-50 flex min-w-[180px] flex-col gap-px rounded-[9px] bg-popover p-[5px] text-[12.5px] whitespace-nowrap text-foreground shadow-island";
const ROW_BASE = "relative flex h-[28px] cursor-default select-none items-center gap-2 rounded-[5px] px-2 outline-none data-[disabled]:text-ink3 [&_svg]:text-ink2 data-[disabled]:[&_svg]:text-ink3";
export const MENU_ROW = `${ROW_BASE} data-[highlighted]:bg-island3 data-[state=open]:bg-island3`;
/** Kept for the pickers: the same neutral highlight. */
export const MENU_ROW_SUBTLE = MENU_ROW;

/** Which highlight the menu items inside take: "subtle" for the model picker, else the blue one. */
export const MenuTone = createContext<"accent" | "subtle">("accent");

/**
 * A shortcut, muted and in mono. Written with spaces ("Ctrl Shift R") it is compacted ("Ctrl⇧R"); one
 * already formatted for this computer (commands.ts keys(): "⇧⌘S", "Ctrl+Shift+S") is shown as it is.
 */
function Keys({ keys }: { keys: string }) {
  const text = keys.includes("+") && keys.length > 1 ? keys : keys.replace(/Shift\s?/g, "⇧").replace(/\s+/g, "");
  return <span className="ml-4 font-mono text-[10.5px] text-ink3">{text}</span>;
}

export function MenuContent({ children, className, ...rest }: M.DropdownMenuContentProps) {
  return (
    <M.Portal>
      <M.Content sideOffset={6} className={cx(MENU_PANEL, className)} {...rest}>
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function MenuItem({
  label,
  keys,
  checked,
  selected,
  current,
  plain,
  hint,
  danger,
  icon,
  onSelect,
  disabled,
  grey,
}: {
  label: ReactNode;
  keys?: string;
  checked?: boolean;
  /** The picked choice in a picker (Pen's effort levels): a lighter fill than the hover, kept while hovered. */
  selected?: boolean;
  /** The active choice: a grey row, with a chevron unless `plain` (as in the reference's history list). */
  current?: boolean;
  plain?: boolean;
  /** Muted text on the right, e.g. the current value of a submenu. */
  hint?: ReactNode;
  danger?: boolean;
  icon?: ReactNode;
  onSelect?: () => void;
  disabled?: boolean;
  /** Highlighted grey rather than blue (the prompt's "+" menu, as in Pen). */
  grey?: boolean;
}) {
  // Preserve picker selection fills alongside grey highlights used by other menus.
  const subtle = useContext(MenuTone) === "subtle";
  return (
    <M.Item
      className={cx(selected ? `${ROW_BASE} bg-menu-selected` : subtle ? MENU_ROW_SUBTLE : MENU_ROW, "group", current && "bg-island3", danger && "text-destructive [&_svg]:!text-destructive", grey && "")}
      onSelect={onSelect}
      disabled={disabled}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {checked && <Check size={14} strokeWidth={1.5} className="!text-foreground" />}
      {current && !plain && <ChevronRight size={12} strokeWidth={1.5} className="!text-ink3" />}
      {hint && <span className="flex items-center gap-1 text-ink3">{hint}</span>}
      {keys && <Keys keys={keys} />}
    </M.Item>
  );
}

/** A group label: small caps in pickers (model list), sentence case in lists (history). */
export function MenuLabel({ children, caps = true }: { children: ReactNode; caps?: boolean }) {
  return (
    <M.Label className={cx("px-2 text-ink3", caps ? "pt-1.5 pb-[3px] font-mono text-[10px] tracking-[0.12em] uppercase" : "pt-1 pb-0 text-[11px] font-semibold")}>
      {children}
    </M.Label>
  );
}

export const MenuSeparator = () => <M.Separator className="my-[3px] h-px bg-hairline2" />;

export function SubMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <M.Sub>
      <M.SubTrigger className={MENU_ROW}>
        <span className="flex-1">{label}</span>
        <ChevronRight size={12} strokeWidth={1.5} className="!text-ink3" />
      </M.SubTrigger>
      <M.Portal>
        <M.SubContent sideOffset={4} className={MENU_PANEL}>
          {children}
        </M.SubContent>
      </M.Portal>
    </M.Sub>
  );
}

// ---- Context menu (same look) ----
export const ContextRoot = C.Root;
export const ContextTrigger = C.Trigger;

export function ContextContent({ children }: { children: ReactNode }) {
  return (
    <C.Portal>
      <C.Content className={cx(MENU_PANEL, "w-[186px]")}>{children}</C.Content>
    </C.Portal>
  );
}

export function ContextItem({ label, keys, danger, onSelect }: { label: string; keys?: string; danger?: boolean; onSelect?: () => void }) {
  return (
    <C.Item className={cx(MENU_ROW, "group", danger && "text-destructive")} onSelect={onSelect}>
      <span className="flex-1">{label}</span>
      {keys && <Keys keys={keys} />}
    </C.Item>
  );
}

export const ContextSeparator = () => <C.Separator className="my-[3px] h-px bg-hairline2" />;

export function ContextSub({ label, children }: { label: string; children: ReactNode }) {
  return (
    <C.Sub>
      <C.SubTrigger className={MENU_ROW}>
        <span className="flex-1">{label}</span>
        <ChevronRight size={12} strokeWidth={1.5} className="!text-ink3" />
      </C.SubTrigger>
      <C.Portal>
        <C.SubContent sideOffset={8} className={MENU_PANEL}>
          {children}
        </C.SubContent>
      </C.Portal>
    </C.Sub>
  );
}
