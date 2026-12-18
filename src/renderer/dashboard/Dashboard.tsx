// Home: the Home tab of the window, under the same top bar as a file. The prompt starter (a heading,
// the kinds of design, the prompt, the import tiles) sits in the middle, the files below it in an
// island (Recents, Drafts and Design systems, as a grid or a list).
import { useEffect, useRef, useState } from "react";
import { Dialog as D } from "radix-ui";
import {
  AppWindow,
  ArrowUp,
  Globe,
  ImagePlus,
  LayoutDashboard,
  Monitor,
  PenTool,
  Plus,
  Presentation,
  Shapes,
  Smartphone,
  X,
  type LucideIcon,
} from "lucide-react";
import { bridge, type DashboardFiles } from "../bridge.js";
import { SettingsDialog } from "../chrome/SettingsDialog.js";
import { setSetting, sharedCommand, useSettings } from "../settings.js";
import { store, useEditor } from "../store.js";
import { BUTTON_GHOST, BUTTON_PRIMARY, DIALOG_OVERLAY, DIALOG_PANEL, cx } from "../ui/kit.js";
import { PromptEditor, type PromptEditorHandle } from "../agent/PromptEditor.js";
import { ParallelAgents, Variants } from "../agent/RunOptions.js";
import { ModelPicker } from "../agent/ModelPicker.js";
import { FileBrowser } from "./FileBrowser.js";
import { TopBar } from "../chrome/TopBar.js";
import { onPageCommand } from "../chrome/commands.js";

/** The account's initial in the top bar (as the editor's page reads it). */
const initial = new URLSearchParams(location.search).get("initial") ?? "Y";

export function Dashboard() {
  const [files, setFiles] = useState<DashboardFiles>({ recents: [], drafts: [] });
  const settings = useSettings();
  // In the shared store, so the model picker's provider rows can open it here as in the editor.
  const settingsOpen = useEditor((s) => s.settingsOpen);
  const setSettingsOpen = (open: boolean) => store.set({ settingsOpen: open });
  useEffect(() => {
    void bridge.dashboard.files().then(setFiles);
    bridge.dashboard.onFiles(setFiles);
    // Settings opens here too: File › Settings… and Ctrl+, (as in the editor).
    onPageCommand((command) => (command === "settings" ? setSettingsOpen(true) : sharedCommand(command)));
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ",") (e.preventDefault(), setSettingsOpen(true));
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="relative h-full bg-canvas text-foreground">
      {/* The page scrolls under the top bar, which floats over it as over a file. */}
      <div className="flex h-full flex-col overflow-y-auto px-[10px] pt-[60px] pb-[10px]">
        {settings.dashboardPrompt && <PromptStarter onHide={() => setSetting("dashboardPrompt", false)} />}
        <FileBrowser files={files} bridge={bridge} />
      </div>
      <TopBar bridge={bridge} initial={initial} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

/** The kinds of design the prompt starter offers; the agent is told which one was picked. */
const KINDS = [
  { label: "Mobile app", noun: "mobile app screens", icon: Smartphone },
  { label: "Landing page", noun: "a landing page", icon: Monitor },
  { label: "Web app", noun: "web app screens", icon: AppWindow },
  { label: "Slides", noun: "a slide deck", icon: Presentation },
  { label: "Dashboard", noun: "a dashboard", icon: LayoutDashboard },
  { label: "Something else", noun: null, icon: Shapes },
] as const;

function PromptStarter({ onHide }: { onHide: () => void }) {
  const [kind, setKind] = useState(0);
  const [asking, setAsking] = useState(false);
  const [canSend, setCanSend] = useState(false);
  const editor = useRef<PromptEditorHandle>(null);
  const footer = useRef<HTMLDivElement>(null);
  useEffect(() => editor.current?.focus(), []);
  const send = () => {
    const p = editor.current?.read();
    if (!p || !p.hasText || !bridge.canRunAgent) return;
    const noun = KINDS[kind]!.noun;
    const forAgent = noun ? `${p.forAgent}\n\n(What to design: ${noun}.)` : p.forAgent;
    const { model, team, effort, cook } = store.get();
    void bridge.dashboard.newFile({ text: p.shown, forAgent, model, team, effort, ...(cook.count > 1 ? { cook } : {}) });
    // "Let it cook" is for one request (as in Pen).
    if (cook.count > 1) store.set({ cook: { ...cook, count: 1 } });
  };
  return (
    <section className="relative shrink-0">
      <button
        type="button"
        aria-label="Hide"
        onClick={() => setAsking(true)}
        className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-[6px] text-ink3 hover:bg-hover hover:text-foreground"
      >
        <X size={14} strokeWidth={1.5} />
      </button>
      <div className="mx-auto flex w-[760px] max-w-full flex-col items-center gap-4 pt-[62px] pb-10">
        <h1 className="text-[34px] leading-[42px] font-semibold tracking-[-0.035em] text-foreground">What are we designing?</h1>
        <div role="radiogroup" aria-label="What to design" className="flex flex-wrap justify-center gap-1">
          {KINDS.map((k, i) => {
            const Icon = k.icon;
            return (
              <button
                key={k.label}
                type="button"
                role="radio"
                aria-checked={i === kind}
                onClick={() => (setKind(i), editor.current?.focus())}
                className={cx(
                  "flex h-[30px] items-center gap-[7px] rounded-[6px] border px-[11px] text-[12.5px] outline-none focus-visible:ring-1 focus-visible:ring-select",
                  i === kind ? "border-hairline bg-island3 font-semibold text-foreground" : "border-transparent text-ink2 hover:bg-hover hover:text-foreground",
                )}
              >
                <Icon size={14} strokeWidth={1.5} className={i === kind ? "text-foreground" : "text-ink3"} /> {k.label}
              </button>
            );
          })}
        </div>
        <div className="island flex w-full flex-col gap-2.5 pt-[14px] pr-2.5 pb-2.5 pl-4 focus-within:!shadow-[inset_0_0_0_1px_var(--g-select),0_8px_24px_var(--g-shadow)]">
          <div className="flex max-h-[200px] min-h-[52px] overflow-y-auto">
            <PromptEditor ref={editor} large selection={null} placeholder="Describe what you want to make…" onSubmit={send} onChange={setCanSend} />
          </div>
          <div ref={footer} className="flex h-8 shrink-0 items-center gap-1.5">
            <button type="button" aria-label="Add to context" className="-ml-1.5 flex h-7 w-7 items-center justify-center rounded-[6px] text-ink2 hover:bg-hover hover:text-foreground">
              <Plus size={15} strokeWidth={1.5} />
            </button>
            <span className="flex-1" />
            <ModelPicker />
            <ParallelAgents anchor={footer} />
            <Variants anchor={footer} />
            <button
              type="button"
              aria-label="Send"
              onClick={send}
              disabled={!canSend || !bridge.canRunAgent}
              title={bridge.canRunAgent ? undefined : "The agent runs only in the desktop app."}
              className="ml-0.5 flex h-8 w-8 items-center justify-center rounded-[7px] bg-primary text-primary-foreground outline-none enabled:hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-select disabled:bg-island3 disabled:text-ink3"
            >
              <ArrowUp size={15} strokeWidth={2} />
            </button>
          </div>
        </div>
        <div className="grid w-full grid-cols-3 gap-2">
          <Tile icon={PenTool} label="Import from Figma" />
          <Tile icon={Globe} label="Reproduce a web page" />
          <Tile icon={ImagePlus} label="Recreate a screenshot" />
        </div>
      </div>
      <HideDialog open={asking} onOpenChange={setAsking} onHide={onHide} />
    </section>
  );
}

/** The × asks first (as in Pen); the setting brings the prompt back. Measured from Pen's dialog. */
function HideDialog({ open, onOpenChange, onHide }: { open: boolean; onOpenChange: (o: boolean) => void; onHide: () => void }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={DIALOG_OVERLAY} />
        <D.Content className={cx(DIALOG_PANEL, "w-[420px]")}>
          <D.Title className="text-[15px] leading-6 font-semibold">Hide the prompt?</D.Title>
          <D.Description className="mt-1.5 text-[13px] leading-5 text-ink2">
            This removes the prompt box from the dashboard. You can turn it back on later in Settings → General.
          </D.Description>
          <div className="mt-5 flex justify-end gap-2">
            <D.Close asChild>
              <button type="button" className={BUTTON_GHOST}>
                Cancel
              </button>
            </D.Close>
            <button
              type="button"
              onClick={() => (onOpenChange(false), onHide())}
              className={BUTTON_PRIMARY}
            >
              Hide it
            </button>
          </div>
          <D.Close aria-label="Close" className="absolute top-4 right-4 flex h-6 w-6 items-center justify-center rounded-[6px] text-ink3 hover:bg-hover hover:text-foreground">
            <X size={14} strokeWidth={1.5} />
          </D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** An import tile. None is built yet, so they are shown but can't be used. */
function Tile({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button"
      disabled
      title="Not available yet"
      className="flex h-10 items-center gap-[9px] rounded-[8px] border border-hairline px-3 text-left text-[12.5px] text-ink2 opacity-60"
    >
      <Icon size={15} strokeWidth={1.5} className="shrink-0" />
      {label}
    </button>
  );
}
