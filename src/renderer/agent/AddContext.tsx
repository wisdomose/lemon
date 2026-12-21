// The prompt's "+" menu, "Add to context", and the tray of attached files above the prompt. As in Pen
// (3 Nov 2026): images show as 48px squares whose × shows while the pointer is over the chat box,
// other files as named pills that always show theirs; the tray is one row tall and scrolls.
import { useState } from "react";
import { DropdownMenu as M } from "radix-ui";
import { Box, FileText, Globe, HardDrive, Palette, Paperclip, Plus, X } from "lucide-react";
import { MenuContent, MenuItem, MenuLabel } from "../ui/menu.js";
import { toggleSidebar } from "../chrome/BrowserSidebar.js";
import { useEditor } from "../store.js";
import { FOOTER_BUTTON, Tip, cx } from "../ui/kit.js";
import { dataUrl, detach, pickFiles } from "./attach.js";
import { WorkspaceDialog } from "./WorkspaceDialog.js";
import { StyleGallery } from "./StyleGallery.js";
import type { Direction } from "../../agent/directions.js";

const ICON = { size: 14, strokeWidth: 1.5 } as const;

/**
 * `focusPrompt`: where the caret goes once the menu closes (the prompt, as in Pen). `pickSkill` types
 * the "/" that opens the list of skills.
 */
export function AddContext({ focusPrompt, pickSkill, pickStyle }: { focusPrompt: () => void; pickSkill: () => void; pickStyle: (style: Direction) => void }) {
  const [workspace, setWorkspace] = useState(false);
  const [styles, setStyles] = useState(false);
  return (
    <>
      <M.Root>
        {/* Pen's "+": round, lit while hovered or open, named by a tooltip, and left out of the Tab order. */}
        <Tip label="Add to context" side="top" hoverOnly>
          <M.Trigger asChild>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Add to context"
              className={cx(FOOTER_BUTTON, "flex h-7 w-7 items-center justify-center rounded-[6px] text-ink2 hover:bg-hover hover:text-foreground data-[state=open]:bg-island3 data-[state=open]:text-foreground")}
            >
              <Plus size={15} strokeWidth={1.5} />
            </button>
          </M.Trigger>
        </Tip>
        <MenuContent
          side="top"
          align="start"
          sideOffset={8}
          alignOffset={1}
          className="w-[207px]"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusPrompt();
          }}
        >
          <MenuLabel>Add to context</MenuLabel>
          <MenuItem grey icon={<Paperclip {...ICON} />} label="Add image or file" onSelect={pickFiles} />
          <MenuItem grey icon={<HardDrive {...ICON} />} label="Add from workspace" onSelect={() => setWorkspace(true)} />
          <MenuItem grey icon={<Globe {...ICON} />} label="Import from browser" onSelect={() => toggleSidebar(true)} />
          <MenuItem grey icon={<Palette {...ICON} />} label="Choose a style" onSelect={() => setStyles(true)} />
          <MenuItem grey icon={<Box {...ICON} />} label="Pick a skill" onSelect={pickSkill} />
        </MenuContent>
      </M.Root>
      <WorkspaceDialog open={workspace} onOpenChange={setWorkspace} focusPrompt={focusPrompt} />
      <StyleGallery open={styles} onOpenChange={setStyles} onStyle={pickStyle} focusPrompt={focusPrompt} />
    </>
  );
}

/** The attached files, above the prompt; nothing while there are none. */
export function AttachmentTray() {
  const attachments = useEditor((s) => s.attachments);
  if (!attachments.length) return null;
  return (
    // One row shows (and a sliver of the next); the × of the top row overhangs into the padding.
    <div className="scroll-quiet flex max-h-[63px] shrink-0 flex-wrap items-start gap-1.5 overflow-y-auto pt-[5px] pr-1">
      {attachments.map((a) =>
        a.kind === "image" ? (
          <div key={a.id} className="relative h-12 w-12 shrink-0">
            <img src={dataUrl(a)} alt={a.name} title={a.name} className="h-12 w-12 rounded-[6px] object-cover" />
            <button
              type="button"
              aria-label={`Remove ${a.name}`}
              onClick={() => detach(a.id)}
              className="absolute -top-[5px] -right-[5px] hidden h-[14px] w-[14px] items-center justify-center rounded-full bg-ink2 text-island group-hover/box:flex"
            >
              <X size={9} strokeWidth={2.5} />
            </button>
          </div>
        ) : (
          <div
            key={a.id}
            className="flex h-[24px] max-w-[180px] shrink-0 items-center gap-1 rounded-[4px] border border-hairline pr-1.5 pl-2 font-mono text-[10.5px] text-ink2"
          >
            <FileText size={12} strokeWidth={1.5} className="shrink-0" />
            <span className="truncate">{a.name}</span>
            <button
              type="button"
              aria-label={`Remove ${a.name}`}
              onClick={() => detach(a.id)}
              className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm hover:text-foreground"
            >
              <X size={10} strokeWidth={2} />
            </button>
          </div>
        ),
      )}
    </div>
  );
}
