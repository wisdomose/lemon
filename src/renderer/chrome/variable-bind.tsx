// Apply variable (as in Pen): a property can follow a variable of its type instead of holding a value.
// Hovering a field shows the variable button; its menu lists the variables that fit, with their values
// as the node sees them (its frame's theme). A field following a variable shows the variable's name;
// detaching it keeps the value it had.
import { Hexagon, Unlink } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import type { VariableType, VariableValue } from "../../doc/schema.js";
import * as docStore from "../../doc/store.js";
import { varsAt } from "../../render/draw.js";
import { currentScene, doc } from "../scene.js";
import { store } from "../store.js";
import { cx } from "../ui/kit.js";
import { MenuContent, MenuItem, MenuLabel, MenuSeparator } from "../ui/menu.js";

/** A property that can follow a variable: its value in the file, the node it is on, and how to set it. */
export interface Bind {
  raw: unknown;
  node: string;
  type: VariableType;
  /** Sets the property ("$name" to follow a variable). */
  apply: (v: VariableValue) => void;
}

/** The variable a value follows ("$brand" → "brand"), if any. */
export const refName = (v: unknown): string | null => (typeof v === "string" && v.startsWith("$") ? v.slice(1) : null);

/** A variable's value as `node` sees it (inside its frames' themes). */
export function valueAt(node: string, name: string): VariableValue | undefined {
  const s = currentScene();
  return s ? varsAt(s.tree, node, s.vars)[name] : undefined;
}

const START: Record<VariableType, VariableValue> = { color: "#000000", number: 0, string: "", boolean: true };

const Swatch = ({ colour }: { colour: unknown }) => (
  <span className="h-3 w-3 shrink-0 rounded-[3px] border border-input" style={{ background: typeof colour === "string" ? colour : "transparent" }} />
);

const show = (v: VariableValue | undefined) => {
  const s = v === undefined ? "" : typeof v === "number" ? String(Math.round(v * 100) / 100) : String(v);
  return s.length > 18 ? `${s.slice(0, 17)}…` : s;
};

/** The variables a property can follow, the one it follows ticked; detaching keeps its value. */
function Menu({ bind, children }: { bind: Bind; children: ReactNode }) {
  const now = refName(bind.raw);
  const names = Object.entries(docStore.getVariables(doc))
    // A name starting with a digit reads as text ("$4"), not a variable, in a text's content.
    .filter(([name, def]) => def.type === bind.type && !(bind.type === "string" && /^\d/.test(name)))
    .map(([name]) => name);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <MenuContent align="end" className="max-h-[320px] overflow-y-auto">
        <MenuLabel>{bind.type === "color" ? "Colour" : bind.type === "boolean" ? "Boolean" : bind.type === "number" ? "Number" : "String"} variables</MenuLabel>
        {names.map((name) => {
          const v = valueAt(bind.node, name);
          return (
            <MenuItem
              key={name}
              label={name}
              checked={name === now}
              icon={bind.type === "color" ? <Swatch colour={v} /> : undefined}
              hint={bind.type === "color" ? undefined : show(v)}
              onSelect={() => bind.apply(`$${name}`)}
            />
          );
        })}
        {!names.length && <MenuItem label={`No ${bind.type === "color" ? "colour" : bind.type} variables yet`} disabled />}
        <MenuSeparator />
        {now && <MenuItem label="Detach variable" onSelect={() => bind.apply(valueAt(bind.node, now) ?? START[bind.type])} />}
        <MenuItem label="Open Variables" onSelect={() => store.set({ variablesOpen: true })} />
      </MenuContent>
    </DropdownMenu.Root>
  );
}

/** The button beside a field (shown while its row is hovered) that opens the variables menu. */
export function ApplyVariable({ bind, className, label = "Apply variable" }: { bind: Bind; className?: string; label?: string }) {
  return (
    <Menu bind={bind}>
      <button
        type="button"
        aria-label={label}
        title={label}
        className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-foreground/10 hover:text-foreground data-[state=open]:opacity-100", className)}
      >
        <Hexagon size={12} strokeWidth={1.5} />
      </button>
    </Menu>
  );
}

/** What a field shows while it follows a variable: its name (a press changes it), and Detach while hovered (also in the menu). */
export function VariableChip({ bind, lead, className, title, swatch = true }: { bind: Bind; lead?: ReactNode; className?: string; title?: string; swatch?: boolean }) {
  const name = refName(bind.raw)!;
  const known = !!docStore.getVariables(doc)[name];
  const value = valueAt(bind.node, name);
  return (
    <div title={title} data-variable-chip={name} className={cx("group/chip flex h-6 min-w-0 items-center gap-1 rounded-md bg-field pr-0.5 pl-2 text-[11px] text-foreground", className)}>
      {lead !== undefined && <span className="flex w-3 shrink-0 justify-center text-[11px] font-semibold text-muted-foreground">{lead}</span>}
      <Menu bind={bind}>
        <button
          type="button"
          aria-label={`Variable ${name}`}
          className={cx("flex h-[18px] min-w-0 flex-1 items-center gap-1.5 rounded-[4px] px-1.5 text-left hover:bg-foreground/10", known ? "bg-foreground/[0.07]" : "text-destructive")}
        >
          {bind.type === "color" && swatch && <Swatch colour={value} />}
          <span className="truncate">{name}</span>
        </button>
      </Menu>
      <button
        type="button"
        aria-label="Detach variable"
        title="Detach variable"
        onClick={() => bind.apply(value ?? START[bind.type])}
        className="hidden h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground group-hover/chip:flex hover:bg-foreground/10 hover:text-foreground"
      >
        <Unlink size={12} strokeWidth={1.5} />
      </button>
    </div>
  );
}
