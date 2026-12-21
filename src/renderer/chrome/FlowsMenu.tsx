// Beside the top bar's Present button, when the prototype has flows: a menu to present from one of
// them (or from the selection, as the button does).
import { ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { flowsOf } from "../../doc/prototype.js";
import { startPresenting } from "../present.js";
import { currentScene } from "../scene.js";
import { useEditor } from "../store.js";
import { MenuContent, MenuItem, MenuLabel, MenuSeparator } from "../ui/menu.js";

export function FlowsMenu() {
  useEditor((s) => s.docVersion);
  const s = currentScene();
  const flows = s ? flowsOf(s.tree) : [];
  if (!flows.length) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" aria-label="Present a flow" title="Present a flow" className="-ml-1 flex h-7 w-4 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground">
          <ChevronDown size={12} strokeWidth={1.5} />
        </button>
      </DropdownMenu.Trigger>
      <MenuContent align="end">
        <MenuItem label="From the selection" keys="Ctrl ↵" onSelect={() => startPresenting()} />
        <MenuSeparator />
        <MenuLabel>Flows</MenuLabel>
        {flows.map((f) => (
          <MenuItem key={f.id} label={f.name} onSelect={() => startPresenting(f.id)} />
        ))}
      </MenuContent>
    </DropdownMenu.Root>
  );
}
