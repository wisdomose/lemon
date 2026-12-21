// The tool rail: a slim island of tools in groups (move and hand; frame, shapes, pen and text; notes,
// comments and the browser; the command palette). The shape tool's menu opens from its corner mark.
import { Check, Circle, Code, Command, Component, FileImage, FileInput, Frame, Globe, Hand, Diamond as IconShape, MessageCircle, MousePointer2, PenTool, Square, StickyNote, Triangle, Type, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { DropdownMenu as M } from "radix-ui";
import { store, useEditor, type Tool } from "../store.js";
import { Island, Tip, cx } from "../ui/kit.js";
import { MenuContent, MenuItem } from "../ui/menu.js";
import { keys } from "./commands.js";

interface Item {
  tool?: Tool;
  /** A button that opens something instead of picking a tool. */
  open?: () => void;
  icon: LucideIcon;
  label: string;
  keys?: string;
}

/** Under the shape tool's corner (the tool menu); the imports don't work yet. */
const SHAPES: Item[] = [
  { tool: "rect", icon: Square, label: "Rectangle", keys: "R" },
  { tool: "ellipse", icon: Circle, label: "Ellipse", keys: "O" },
  { tool: "polygon", icon: Triangle, label: "Polygon" },
  { tool: "icon", icon: IconShape, label: "Icon" },
  { tool: "script", icon: Code, label: "Script" },
  { icon: FileImage, label: "Import image or SVG…" },
  { icon: FileInput, label: "Import from Figma" },
];

/** The rail's groups, top to bottom: moving round, drawing, notes and review, then variables and palette. */
const GROUPS: (Item & { menu?: Item[] })[][] = [
  [
    { tool: "move", icon: MousePointer2, label: "Move", keys: "V" },
    { tool: "hand", icon: Hand, label: "Hand", keys: "H" },
  ],
  [
    { tool: "frame", icon: Frame, label: "Frame", keys: "F" },
    { tool: "rect", icon: Square, label: "Rectangle", keys: "R", menu: SHAPES },
    { tool: "pen", icon: PenTool, label: "Pen", keys: "P" },
    { tool: "text", icon: Type, label: "Text", keys: "T" },
  ],
  [
    { tool: "note", icon: StickyNote, label: "Sticky note", keys: "N" },
    { tool: "comment", icon: MessageCircle, label: "Comment", keys: "C" },
    { tool: "browser", icon: Globe, label: "Browser" },
  ],
  [
    { icon: Component, label: "Variables", open: () => store.set((s) => ({ variablesOpen: !s.variablesOpen })) },
    { icon: Command, label: "Command palette", keys: keys("Mod+P"), open: () => store.set({ paletteOpen: true }) },
  ],
];

/** The tool rail: one slim island at the left edge, under the file island. */
export function ToolRail() {
  const active = useEditor((s) => s.tool);
  const variablesOpen = useEditor((s) => s.variablesOpen);
  // The shape button shows the shape last chosen.
  const [shape, setShape] = useState<Tool>("rect");
  const shapeTool = SHAPES.some((x) => x.tool === active) ? active : shape;
  return (
    <Island data-rail className="absolute top-[60px] left-[10px] flex w-10 flex-col items-center gap-0.5 py-1">
      {GROUPS.map((group, g) => (
        <div key={g} className="contents">
          {g > 0 && <span className="my-0.5 h-px w-5 bg-hairline" />}
          {group.map((tool) => {
            const t = tool.menu ? { ...tool, ...SHAPES.find((x) => x.tool === shapeTool)! } : tool;
            const isActive = (!!t.tool && t.tool === active) || (t.label === "Variables" && variablesOpen);
            return (
              <div key={tool.label} className="relative">
                <Tip label={t.label} keys={t.keys} side="right">
                  <button
                    type="button"
                    aria-label={t.label}
                    aria-pressed={isActive}
                    onClick={() => (t.open ? t.open() : t.tool && store.set({ tool: t.tool }))}
                    className={cx(
                      "flex h-8 w-8 items-center justify-center rounded-[6px] outline-none focus-visible:ring-1 focus-visible:ring-select",
                      isActive ? "bg-island3 text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground",
                    )}
                  >
                    <t.icon size={16} strokeWidth={1.5} />
                  </button>
                </Tip>
                {tool.menu && (
                  <M.Root>
                    <M.Trigger asChild>
                      {/* The corner mark opens the tool's menu. */}
                      <button type="button" aria-label={`${tool.label} tools`} className="absolute right-0 bottom-0 flex h-3 w-3 items-end justify-end rounded-br-[6px] p-[2px] text-ink3 outline-none hover:text-foreground">
                        <svg width="5" height="5" viewBox="0 0 5 5" aria-hidden>
                          <path d="M5 0V5H0Z" fill="currentColor" />
                        </svg>
                      </button>
                    </M.Trigger>
                    <MenuContent side="right" align="start" sideOffset={10}>
                      {tool.menu.map((x) => (
                        <MenuItem
                          key={x.label}
                          label={x.label}
                          keys={x.keys}
                          icon={
                            <>
                              <span className="flex w-3 shrink-0 justify-center">{x.tool === shapeTool && <Check size={12} strokeWidth={1.75} className="!text-foreground" />}</span>
                              <x.icon size={14} strokeWidth={1.5} />
                            </>
                          }
                          disabled={!x.tool}
                          onSelect={() => {
                            if (!x.tool) return;
                            setShape(x.tool);
                            store.set({ tool: x.tool });
                          }}
                        />
                      ))}
                    </MenuContent>
                  </M.Root>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </Island>
  );
}
