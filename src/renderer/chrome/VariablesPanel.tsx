// The Variables panel, as in Pen (opened from the tool rail's Variables button or the command palette):
// a variable per row and a theme value per column, the theme axes as tabs above (Theme, and others
// such as Device). "Add variable" asks its type first; a row's menu renames, duplicates or deletes it;
// a column's renames or removes it, and "+" beside the columns adds one (Light and Dark when there are
// none yet). A value can be a colour, number, text or true/false, or "$name" to follow another variable.
// Edits are undoable and other windows see them, like any edit.
import { Baseline, ChevronDown, Ellipsis, Hash, Palette, Plus, ToggleLeft, X, type LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { VariableType, VariableValue } from "../../doc/schema.js";
import * as docStore from "../../doc/store.js";
import { varsFor } from "../../doc/values.js";
import { doc, edit } from "../scene.js";
import { store, useEditor } from "../store.js";
import { Island, cx } from "../ui/kit.js";
import { MenuContent, MenuItem, MenuSeparator } from "../ui/menu.js";

const TYPES: { type: VariableType; label: string; icon: LucideIcon }[] = [
  { type: "color", label: "Color", icon: Palette },
  { type: "number", label: "Number", icon: Hash },
  { type: "string", label: "String", icon: Baseline },
  { type: "boolean", label: "Boolean", icon: ToggleLeft },
];
const iconOf = (t: VariableType) => TYPES.find((x) => x.type === t)!.icon;

/** Runs an edit, saying why when the document refuses it (a name taken, say). */
function tryEdit(fn: () => void): boolean {
  try {
    edit(fn);
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** What is being renamed in place. */
type Renaming = { kind: "variable" | "column" | "axis"; key: string } | null;

export function VariablesPanel({ left }: { left: number }) {
  const open = useEditor((s) => s.variablesOpen);
  useEditor((s) => s.docVersion);
  const [axis, setAxis] = useState<string | undefined>();
  const [renaming, setRenaming] = useState<Renaming>(null);

  // Escape closes it (unless a field inside is taking the key).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement).tagName === "INPUT") return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      store.set({ variablesOpen: false });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;
  const variables = docStore.getVariables(doc);
  const themes = docStore.getThemes(doc);
  const axes = Object.keys(themes);
  const shownAxis = axis && themes[axis] ? axis : axes[0];
  const columns = shownAxis ? themes[shownAxis]! : [undefined];
  const names = Object.keys(variables);

  const addVariable = (type: VariableType) => {
    let name = "";
    if (tryEdit(() => (name = docStore.addVariable(doc, type))) && name) setRenaming({ kind: "variable", key: name });
  };
  const addColumn = () => {
    let to = shownAxis;
    tryEdit(() => (to = docStore.addThemeValue(doc, shownAxis)));
    setAxis(to);
  };
  const addAxis = () => {
    let name = "";
    if (tryEdit(() => (name = docStore.addThemeAxis(doc))) && name) (setAxis(name), setRenaming({ kind: "axis", key: name }));
  };
  const rename = (to: string) => {
    const r = renaming;
    setRenaming(null);
    if (!r || !to.trim() || to === r.key) return;
    if (r.kind === "variable") tryEdit(() => docStore.renameVariable(doc, r.key, to.trim()));
    else if (r.kind === "column" && shownAxis) tryEdit(() => docStore.renameThemeValue(doc, shownAxis, r.key, to.trim()));
    else if (r.kind === "axis" && tryEdit(() => docStore.renameThemeAxis(doc, r.key, to.trim()))) setAxis(to.trim());
  };
  const grid = { gridTemplateColumns: `minmax(170px, 1.2fr) repeat(${columns.length}, minmax(150px, 1fr)) 32px` };

  return (
    <Island
      data-variables-panel
      className="absolute top-[58px] z-30 flex max-h-[calc(100vh-120px)] min-w-[440px] flex-col rounded-[12px] text-[12px] text-foreground"
      style={{ left, maxWidth: `calc(100vw - ${left + 300}px)` }}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
        <span className="mr-3 text-[13px] font-semibold">Variables</span>
        {axes.map((a) =>
          renaming?.kind === "axis" && renaming.key === a ? (
            <NameInput key={a} value={a} label="Axis name" onDone={rename} className="w-[110px]" />
          ) : (
            <span key={a} className={cx("flex h-7 items-center rounded-[8px] pr-0.5 pl-2.5", a === shownAxis ? "bg-tab-active font-semibold" : "text-muted-foreground hover:bg-foreground/5")}>
              <button type="button" data-axis={a} onClick={() => setAxis(a)} onDoubleClick={() => setRenaming({ kind: "axis", key: a })}>
                {a}
              </button>
              <Menu label={`${a} options`}>
                <MenuItem label="Rename" onSelect={() => setRenaming({ kind: "axis", key: a })} />
                <MenuItem label="Remove axis" danger onSelect={() => tryEdit(() => docStore.removeThemeAxis(doc, a))} />
              </Menu>
            </span>
          ),
        )}
        {axes.length > 0 && (
          <button type="button" aria-label="Add axis" title="Add axis (such as Device)" onClick={addAxis} className="flex h-6 w-6 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-foreground/5 hover:text-foreground">
            <Plus size={14} strokeWidth={1.5} />
          </button>
        )}
        <span className="flex-1" />
        <button type="button" aria-label="Close variables" onClick={() => store.set({ variablesOpen: false })} className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/5 hover:text-foreground">
          <X size={15} strokeWidth={1.5} />
        </button>
      </div>

      <div className="min-h-0 overflow-auto">
        <div className="grid items-center" style={grid}>
          <div className="sticky top-0 z-10 flex h-9 items-center bg-popover pl-4 text-[11px] text-muted-foreground">Name</div>
          {columns.map((c) => (
            <div key={c ?? "value"} data-column={c ?? "value"} className="sticky top-0 z-10 flex h-9 min-w-0 items-center gap-0.5 bg-popover pl-2 text-[11px] text-muted-foreground">
              {!c ? (
                "Value"
              ) : renaming?.kind === "column" && renaming.key === c ? (
                <NameInput value={c} label="Column name" onDone={rename} className="w-full" />
              ) : (
                <>
                  <span className="truncate" onDoubleClick={() => setRenaming({ kind: "column", key: c })}>
                    {c}
                    {c === columns[0] && <span className="ml-1 text-muted-foreground/60">(default)</span>}
                  </span>
                  <Menu label={`${c} options`}>
                    <MenuItem label="Rename" onSelect={() => setRenaming({ kind: "column", key: c })} />
                    <MenuItem label="Remove" danger onSelect={() => tryEdit(() => docStore.removeThemeValue(doc, shownAxis!, c))} />
                  </Menu>
                </>
              )}
            </div>
          ))}
          <div className="sticky top-0 z-10 flex h-9 items-center bg-popover">
            <button type="button" aria-label="Add theme value" title={shownAxis ? `Add a value to ${shownAxis}` : "Add Light and Dark"} onClick={addColumn} className="flex h-6 w-6 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-foreground/5 hover:text-foreground">
              <Plus size={14} strokeWidth={1.5} />
            </button>
          </div>

          {names.map((name) => {
            const def = variables[name]!;
            const Icon = iconOf(def.type);
            return (
              <Row key={name}>
                <div data-variable={name} className="group flex h-9 min-w-0 items-center gap-2 border-t border-line pr-1 pl-4">
                  <Icon size={13} strokeWidth={1.5} className="shrink-0 text-muted-foreground" />
                  {renaming?.kind === "variable" && renaming.key === name ? (
                    <NameInput value={name} label="Variable name" onDone={rename} className="min-w-0 flex-1" />
                  ) : (
                    <span className="min-w-0 flex-1 truncate" onDoubleClick={() => setRenaming({ kind: "variable", key: name })}>
                      {name}
                    </span>
                  )}
                  <Menu label={`${name} options`} icon={<Ellipsis size={14} strokeWidth={1.5} />} hover>
                    <MenuItem label="Rename" onSelect={() => setRenaming({ kind: "variable", key: name })} />
                    <MenuItem label="Duplicate" onSelect={() => tryEdit(() => void docStore.duplicateVariable(doc, name))} />
                    <MenuSeparator />
                    <MenuItem label="Delete" danger onSelect={() => tryEdit(() => docStore.deleteVariable(doc, name))} />
                  </Menu>
                </div>
                {columns.map((c) => (
                  <div key={c ?? "value"} data-cell={`${name}|${c ?? ""}`} className="flex h-9 min-w-0 items-center border-t border-line px-1.5">
                    <Cell name={name} type={def.type} axis={shownAxis} column={c} />
                  </div>
                ))}
                <div className="h-9 border-t border-line" />
              </Row>
            );
          })}
        </div>
        {!names.length && <p className="px-4 py-5 text-[12px] text-muted-foreground">No variables yet. Add one, then use it for colours, sizes, text and visibility, or in prototype links.</p>}
      </div>

      <div className="flex h-11 shrink-0 items-center border-t border-line px-3">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-semibold hover:bg-foreground/5">
              <Plus size={14} strokeWidth={1.5} /> Add variable <ChevronDown size={12} strokeWidth={1.5} className="text-muted-foreground" />
            </button>
          </DropdownMenu.Trigger>
          <MenuContent side="top" align="start">
            {TYPES.map((t) => (
              <MenuItem key={t.type} label={t.label} icon={<t.icon size={13} strokeWidth={1.5} />} onSelect={() => addVariable(t.type)} />
            ))}
          </MenuContent>
        </DropdownMenu.Root>
      </div>
    </Island>
  );
}

const Row = ({ children }: { children: ReactNode }) => <>{children}</>;

/** A small menu button (shown on hover in a row when `hover`). */
function Menu({ label, icon, hover, children }: { label: string; icon?: ReactNode; hover?: boolean; children: ReactNode }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cx(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-foreground/5 hover:text-foreground data-[state=open]:opacity-100",
            hover && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
          )}
        >
          {icon ?? <ChevronDown size={12} strokeWidth={1.5} />}
        </button>
      </DropdownMenu.Trigger>
      <MenuContent align="start">{children}</MenuContent>
    </DropdownMenu.Root>
  );
}

/** A name typed in place: Enter or leaving keeps it, Escape keeps the old one. */
function NameInput({ value, label, onDone, className }: { value: string; label: string; onDone: (v: string) => void; className?: string }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const finish = (v: string) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      autoFocus
      aria-label={label}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(text);
        if (e.key === "Escape") (e.stopPropagation(), finish(value));
      }}
      className={cx("h-6 rounded-[5px] bg-input px-1.5 text-[12px] text-foreground outline-none ring-1 ring-[#3b82f6]", className)}
    />
  );
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** A variable's value in one column, edited by its type. "$name" follows another variable. */
function Cell({ name, type, axis, column }: { name: string; type: VariableType; axis?: string; column?: string }) {
  const value = docStore.variableCell(doc, name, axis, column);
  const set = (v: VariableValue) => v !== value && tryEdit(() => docStore.setVariableCell(doc, name, v, axis, column));
  const isRef = typeof value === "string" && value.startsWith("$");
  if (type === "boolean" && !isRef) {
    const on = value === true;
    return (
      <label className="flex h-7 cursor-default items-center gap-2 px-1.5">
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} aria-label={`${name}${column ? ` (${column})` : ""}`} className="h-3.5 w-3.5 accent-[#3b82f6]" />
        <span className="text-muted-foreground">{on ? "True" : "False"}</span>
      </label>
    );
  }
  // What it shows as, followed through other variables (for a colour's swatch).
  const shown = isRef ? varsFor(docStore.getVariables(doc), docStore.getThemes(doc), axis && column ? { [axis]: column } : {})[name] : value;
  const parse = (text: string): VariableValue | null => {
    const t = text.trim();
    if (t.startsWith("$")) {
      const target = docStore.getVariables(doc)[t.slice(1)];
      if (!target) return (toast.error(`No variable named "${t.slice(1)}".`), null);
      if (target.type !== type) return (toast.error(`"${t.slice(1)}" is a ${target.type}, not a ${type}.`), null);
      if (t.slice(1) === name) return (toast.error("A variable can't follow itself."), null);
      return t;
    }
    if (type === "number") return Number.isFinite(Number(t)) && t !== "" ? Number(t) : (toast.error(`"${t}" isn't a number.`), null);
    if (type === "color") return HEX.test(t) ? t.toLowerCase() : HEX.test(`#${t}`) ? `#${t.toLowerCase()}` : (toast.error(`"${t}" isn't a colour like #3366ff.`), null);
    if (type === "boolean") return t === "true" ? true : t === "false" ? false : (toast.error("Type true, false or $name."), null);
    return text;
  };
  return (
    <div className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-[6px] px-1.5 hover:bg-foreground/5 focus-within:bg-foreground/5">
      {type === "color" && (
        <label className="relative h-4 w-4 shrink-0 overflow-hidden rounded-[4px] border border-input" style={{ background: typeof shown === "string" ? shown : "transparent" }}>
          <input
            type="color"
            aria-label={`${name} colour${column ? ` (${column})` : ""}`}
            value={typeof shown === "string" && /^#[0-9a-f]{6}/i.test(shown) ? shown.slice(0, 7) : "#000000"}
            onChange={(e) => set(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>
      )}
      <TextValue value={value === undefined ? "" : String(value)} label={`${name}${column ? ` (${column})` : ""}`} onCommit={(t) => {
        const v = parse(t);
        return v !== null && set(v) !== false;
      }} />
    </div>
  );
}

/** Text kept on Enter or leaving; a value the document refuses goes back to the one it has. */
function TextValue({ value, label, onCommit }: { value: string; label: string; onCommit: (t: string) => boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      aria-label={label}
      value={text}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && !onCommit(text) && setText(value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") (e.stopPropagation(), setText(value), requestAnimationFrame(() => e.currentTarget?.blur()));
      }}
      className="h-full min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none"
    />
  );
}
