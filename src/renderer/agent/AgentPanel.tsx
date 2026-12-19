// The agent's thread: an island above the command bar with the conversation's title and buttons, then
// the conversation with step cards (or, empty, example prompts and tips).
import { useEffect, useRef, useState } from "react";
import { Box, Check, ChevronDown, ChevronRight, Code, ChevronsUpDown, Circle, CircleCheck, Copy, CircleX, FileText, Frame, Globe, History, Image as ImageIcon, Layers, LoaderCircle, Minimize2, Palette, Paperclip, Sparkles, Square, SquarePen, Type } from "lucide-react";
import { AGENTS } from "../../agent/models.js";
import { store, useEditor, type ChatItem, type SentAttachment } from "../store.js";
import { CHAT_ZOOM, useSettings } from "../settings.js";
import { markdown } from "../markdown.js";
import { cx, IconButton, Island, Tip } from "../ui/kit.js";
import { ProviderLogo } from "./logos.js";
import { shortModel } from "./ModelPicker.js";
import { clearHistory, formatDuration, newSession, openSession, sendPrompt } from "./chat.js";
import { DropdownMenu as M } from "radix-ui";
import { MenuContent, MenuItem, MenuLabel, MenuSeparator } from "../ui/menu.js";
import { MessageText } from "./links.js";
import type { PromptPart } from "./prompt-doc.js";
import { CHIP_LOOK, CHIP_PLAIN } from "./PromptEditor.js";

// Our own example prompts and tips, laid out as Pen lays out its empty state.
export const EXAMPLES = [
  "Calm meditation app with a daily streak and breathing timer",
  "Analytics dashboard for a small online plant shop",
  "Booking page for a boutique bike repair workshop",
  "Editorial homepage for an independent food magazine",
  "Dark-mode control room for a wind farm operator",
  "Playful landing page for a children's coding club",
];
const TIPS = [
  { title: "Save your design", text: ["Use “Save As…” to keep the file in a folder you choose."] },
  {
    title: "Turn it into code",
    text: [
      "Ask the agent to build the design in React, Tailwind or the stack you use.",
      "For one HTML file, select a frame and click “Export HTML” in the properties panel.",
    ],
  },
  { title: "Give it context", text: ["Drop in a screenshot, a brief or any text file, or attach one with +"] },
];

/** An agent's colour: the theme's three agent colours first, then the agents' own. */
export const agentColor = (i = 0) => [`var(--g-agent)`, `var(--g-agent2)`, `var(--g-agent3)`][i] ?? AGENTS[i]?.color ?? "var(--g-agent)";

/** The last agent that spoke in the conversation (its name and model), for the thread's head and the run card. */
export function lastAgent(chat: ChatItem[]) {
  for (let i = chat.length - 1; i >= 0; i--) {
    const c = chat[i]!;
    if (c.kind === "agent-head") return c;
  }
  return undefined;
}

export function AgentThread() {
  const chat = useEditor((s) => s.chat);
  const session = useEditor((s) => s.session);
  const status = useEditor((s) => s.agentStatus);
  const { chatTextSize } = useSettings();
  const head = lastAgent(chat);
  return (
    <Island data-thread className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline2 pr-1.5 pl-3">
        {status && <span className="h-[7px] w-[7px] shrink-0 animate-pulse rounded-full bg-agent" />}
        <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">{session ?? "New chat"}</span>
        {head && <span className="shrink-0 font-mono text-[10.5px] text-ink3">{`${(head.backend ?? "claude") === "provider" ? "model" : (head.backend ?? "claude")} · ${shortModel(head.model)}`}</span>}
        <span className="flex-1" />
        <HistoryMenu session={session} />
        <Tip label="New chat">
          <IconButton icon={SquarePen} aria-label="New chat" onClick={newSession} />
        </Tip>
        <Tip label="Hide thread">
          <IconButton icon={Minimize2} aria-label="Hide thread" onClick={() => store.set({ threadOpen: false })} />
        </Tip>
      </div>
      {/* View › Agent chat text size. */}
      <div className="flex min-h-0 flex-1 flex-col" style={{ zoom: CHAT_ZOOM[chatTextSize] }}>
        {chat.length ? <Thread chat={chat} status={status} /> : <EmptyState />}
      </div>
    </Island>
  );
}

function EmptyState() {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-3">
      <Cap>Try</Cap>
      {EXAMPLES.map((e) => (
        <Suggestion key={e} text={e} onPick={() => sendPrompt(e)} />
      ))}
      <div className="mx-2 my-2 h-px bg-hairline2" />
      {TIPS.map((t) => (
        <div key={t.title} className="px-2.5 py-1.5">
          <div className="text-[12.5px] font-semibold text-foreground">{t.title}</div>
          {t.text.map((line) => (
            <p key={line} className="mt-0.5 text-[12px] leading-4 text-ink3">
              {line}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A small caps heading in mono, as the design's section labels. */
export function Cap({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pt-1 pb-1 font-mono text-[10px] tracking-[0.12em] text-ink3 uppercase">{children}</div>;
}

/** A suggested prompt: a 34px row that sends it. */
export function Suggestion({ text, onPick, active }: { text: string; onPick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      className={cx(
        "group flex h-[34px] w-full shrink-0 items-center gap-2.5 rounded-[6px] px-2.5 text-left text-[13px] outline-none hover:bg-island3 hover:text-foreground focus-visible:bg-island3",
        active ? "bg-island3 text-foreground" : "text-ink2",
      )}
    >
      <Sparkles size={14} strokeWidth={1.5} className={cx("shrink-0", active ? "text-foreground" : "text-ink3 group-hover:text-foreground")} />
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <span className={cx("font-mono text-[10.5px] text-ink3", !active && "invisible group-hover:visible")}>↵</span>
    </button>
  );
}

function Thread({ chat, status }: { chat: ChatItem[]; status: "planning" | "thinking" | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [chat, status, atBottom]);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
        className="chat-select h-full overflow-y-auto px-[14px] pt-[14px] pb-6"
      >
        <div className="flex flex-col gap-3">
          {arrange(chat).map((unit, i) =>
            Array.isArray(unit) ? <TeamGroups key={i} groups={unit} /> : <Item key={i} item={unit} />,
          )}
          {status && <Working text={status === "planning" ? "Planning next moves" : "Thinking"} />}
        </div>
      </div>
      {!atBottom && (
        <button
          type="button"
          aria-label="Scroll to the latest"
          onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" })}
          className="absolute bottom-2 left-1/2 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-island3 text-foreground shadow-island"
        >
          <ChevronDown size={14} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}

/**
 * The chat in display order: a team's building (items tagged with an agent, other than proposals) is
 * gathered at the place it began into one group per agent, in team order; everything else stays in
 * the order it came.
 */
function arrange(chat: ChatItem[]): (ChatItem | ChatItem[][])[] {
  const out: (ChatItem | ChatItem[][])[] = [];
  let groups: ChatItem[][] | null = null;
  for (const item of chat) {
    if (item.kind === "team") groups = null;
    if (item.agent === undefined || item.kind === "proposal") {
      out.push(item);
      continue;
    }
    if (!groups) out.push((groups = []));
    (groups[item.agent] ??= []).push(item);
  }
  return out.map((u) => (Array.isArray(u) ? u.filter(Boolean) : u));
}

/** A team's agents, each with its own items under its name. */
function TeamGroups({ groups }: { groups: ChatItem[][] }) {
  return (
    <>
      {groups.map((items, i) => (
        <div key={i} className="flex flex-col gap-3 border-l-2 pl-3" style={{ borderColor: `color-mix(in srgb, ${agentColor(items[0]!.agent ?? 0)} 35%, transparent)` }}>
          {items.map((item, j) => (
            <Item key={j} item={item} />
          ))}
        </div>
      ))}
    </>
  );
}

/** "Planning next moves…" with dots that step every 0.5s, as in the recordings. */
function Working({ text }: { text: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((v) => (v + 1) % 4), 500);
    return () => clearInterval(t);
  }, []);
  return <div className="font-mono text-[11px] text-ink3">{text + ".".repeat(n)}</div>;
}

function Item({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case "user":
      return (
        <>
          {item.attachments && <Attachments files={item.attachments} />}
          {/* Pen: hovering the message shows a copy button under its bottom-right corner. */}
          <div className="group/msg -mb-1 ml-[72px] flex flex-col items-end">
            <div className="w-full rounded-[8px] bg-island3 px-3 py-[9px] text-[13px] leading-5 whitespace-pre-wrap text-foreground">
              {item.parts ? item.parts.map((p, i) => (typeof p === "string" ? <MessageText key={i} text={p} /> : <SentChip key={i} part={p} />)) : <MessageText text={item.text} />}
            </div>
            <CopyButton text={item.parts ? item.parts.map((p) => (typeof p === "string" ? p : p.chip)).join("") : item.text} />
          </div>
        </>
      );
    case "agent-head":
      return (
        <div className="-mb-1 flex items-center gap-2">
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-island3"
            style={{ boxShadow: `inset 0 0 0 1.5px ${agentColor(item.agent ?? 0)}` }}
          >
            <ProviderLogo backend={item.backend ?? "claude"} size={12} />
          </span>
          <span className="text-[12.5px] font-semibold text-foreground">{item.name}</span>
          <span className="font-mono text-[10.5px] text-ink3">{shortModel(item.model)}</span>
        </div>
      );
    case "thought":
      return <div className="font-mono text-[10.5px] text-ink3">thought for {item.seconds}s</div>;
    case "team":
      return (
        <div className="font-mono text-[11px] text-ink3">
          {item.count} agents · {item.mode === "split" ? "Split Work: planning together" : "Side by Side: a version each"}
        </div>
      );
    case "proposal": {
      const a = AGENTS[item.agent ?? 0]!;
      return (
        <div className="text-[13px] leading-5">
          <div className="mb-0.5 flex items-center gap-1.5 text-[12px]">
            <span className="h-[7px] w-[7px] rounded-full" style={{ background: agentColor(item.agent ?? 0) }} />
            <span className="font-semibold text-foreground">{a.name}</span>
            <span className="font-mono text-[10.5px] text-ink3">proposes</span>
          </div>
          <div className="whitespace-pre-wrap text-ink2">{item.text}</div>
        </div>
      );
    }
    case "plan":
      return (
        <div className="rounded-[6px] border border-hairline bg-island2 px-3 py-2.5 text-[13px] leading-5">
          <div className="mb-1 font-mono text-[10px] tracking-[0.12em] text-ink3 uppercase">Agreed plan</div>
          <div className="text-foreground">{item.text}</div>
          <div className="mt-2 flex flex-col gap-1">
            {item.parts.map((p) => (
              <div key={p.agent} className="flex items-center gap-1.5 text-[12px]">
                <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: agentColor(p.agent) }} />
                <span className="font-semibold text-foreground">{AGENTS[p.agent]!.name}</span>
                <span className="truncate text-ink2">{p.name}</span>
              </div>
            ))}
          </div>
        </div>
      );
    case "step":
      return <StepCard step={item} />;
    case "text":
      return <div className="chat-md text-[13px] leading-5 text-foreground" dangerouslySetInnerHTML={{ __html: markdown(item.text) }} />;
    case "designed":
      return <div className="font-mono text-[10.5px] text-ink3">designed in {formatDuration(item.seconds)}</div>;
    case "stopped":
      // Pen's words and look: small, dim, slanted, in the middle.
      return <div className="text-center font-mono text-[10.5px] text-ink3">stopped</div>;
    case "error":
      return <div className="text-[13px] text-danger">{item.text}</div>;
  }
}

/** The copy button under a sent message: shows while the message is hovered, ticks once copied. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <Tip label={copied ? "Copied" : "Copy"} side="top">
      <button
        type="button"
        aria-label="Copy"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => setCopied(true));
        }}
        className={cx(
          "relative -mt-2.5 mr-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-island3 text-ink2 opacity-0 shadow-island transition-opacity group-hover/msg:opacity-100 hover:text-foreground focus-visible:opacity-100",
          copied && "opacity-100",
        )}
      >
        <Icon size={11} strokeWidth={1.75} />
      </button>
    </Tip>
  );
}

const CHIP_ICONS = { frame: Frame, text: Type, rect: Square, ellipse: Circle, image: ImageIcon, nodes: Layers, browser: Globe, skill: Box, style: Palette, script: Code, file: FileText } as const;

/** A chip in a sent message, as it looked in the prompt (PromptEditor's ChipView). */
function SentChip({ part }: { part: Exclude<PromptPart, string> }) {
  const Icon = CHIP_ICONS[part.kind as keyof typeof CHIP_ICONS] ?? Frame;
  return (
    <span
      className={cx(
        "mx-px inline-flex h-[20px] items-center gap-[3px] rounded-[4px] px-[6px] align-top font-mono text-[11px] leading-none",
        CHIP_LOOK[part.kind] ?? CHIP_PLAIN,
      )}
    >
      <Icon size={11} strokeWidth={1.5} className="shrink-0" />
      <span className="truncate">{part.chip}</span>
    </span>
  );
}

/**
 * The files sent with a message, above it (Pen, 3 Nov 2026): pictures at full width under their name,
 * other files as rows whose text opens beneath them.
 */
function Attachments({ files }: { files: SentAttachment[] }) {
  return (
    <div className="-mb-1 ml-[72px] rounded-[8px] border border-hairline px-2 pt-1.5 pb-1">
      <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
        <Paperclip size={12} strokeWidth={1.75} /> Attachments
      </div>
      {files.map((f, i) => (f.kind === "image" ? <AttachedPicture key={i} file={f} /> : <AttachedFile key={i} file={f} />))}
    </div>
  );
}

function AttachedPicture({ file }: { file: SentAttachment }) {
  return (
    <div className="mb-1.5">
      <div className="mb-1 truncate text-[10px] text-muted-foreground">{file.name}</div>
      {/* Past conversations keep no pictures (chat.ts); the name stays. */}
      {file.url && <img src={file.url} alt={file.name} className="w-full rounded-[4px]" />}
    </div>
  );
}

function AttachedFile({ file }: { file: SentAttachment }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-1">
      <button
        type="button"
        disabled={file.text === undefined}
        onClick={() => setOpen((o) => !o)}
        className="flex h-6 w-full items-center gap-1.5 text-left text-[10px] text-muted-foreground"
      >
        <FileText size={12} strokeWidth={1.5} className="shrink-0" />
        <span className="flex-1 truncate">{file.name}</span>
        {file.text !== undefined && <ChevronsUpDown size={10} strokeWidth={1.5} className="shrink-0" />}
      </button>
      {open && <pre className="mb-1 max-h-[240px] overflow-auto rounded-[4px] px-2 py-1.5 font-mono text-[10px] leading-[14px] whitespace-pre-wrap text-foreground/80">{file.text}</pre>}
    </div>
  );
}

function StepCard({ step }: { step: Extract<ChatItem, { kind: "step" }> }) {
  const [open, setOpen] = useState(false);
  const picture = step.pictures?.[0];
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="overflow-hidden rounded-[6px] border border-hairline bg-island2">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex h-[30px] w-full items-center gap-2 px-2.5 text-left outline-none focus-visible:bg-hover">
        {step.state === "ok" && <CircleCheck size={14} strokeWidth={1.75} className="shrink-0 text-ok" />}
        {step.state === "failed" && <CircleX size={14} strokeWidth={1.75} className="shrink-0 text-danger" />}
        {step.state === "running" && <LoaderCircle size={14} strokeWidth={1.75} className="shrink-0 animate-spin text-agent" />}
        <span className={cx("min-w-0 flex-1 truncate text-[12.5px] text-foreground", step.state === "running" && "font-semibold")}>{step.title}</span>
        <Chevron size={13} strokeWidth={1.5} className="shrink-0 text-ink3" />
      </button>
      {picture && !open && (
        <div className="border-t border-hairline2 bg-canvas px-[9px] pt-[7px] pb-[9px]">
          <img src={picture.url} alt="" className="max-h-[300px] w-full rounded-[4px] object-cover object-top" />
        </div>
      )}
      {open && (
        <div className="border-t border-hairline2 bg-canvas text-[12px] leading-[18px]">
          {step.pictures?.map((p) => (
            <div key={p.url} className="px-3 pt-3">
              <img src={p.url} alt="" className="w-full rounded-[4px] border border-hairline" />
            </div>
          ))}
          {step.output &&
            (step.markdown ? (
              <div className="chat-md max-h-[220px] overflow-auto px-3 py-3 text-foreground" dangerouslySetInnerHTML={{ __html: markdown(step.output) }} />
            ) : (
              <pre className="max-h-[220px] overflow-auto px-3 py-3 font-sans whitespace-pre-wrap text-ink2">{step.output}</pre>
            ))}
          {(step.script || step.input) && (
            <div className="border-t border-hairline2 px-3 py-2.5 first:border-t-0">
              <div className="mb-1 font-mono text-[10px] tracking-[0.12em] text-ink3 uppercase">{step.input ? "Input" : "Script"}</div>
              <pre className="max-h-[260px] overflow-auto font-mono text-[11px] leading-[17px] whitespace-pre text-ink2">{step.input ?? step.script}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Earlier conversations, grouped by day, from the thread's history button. */
function HistoryMenu({ session }: { session: string | null }) {
  const history = useEditor((s) => s.history);
  const live = useEditor((s) => s.liveSessions);
  const groups = groupByDay(history);
  return (
    <M.Root>
      <Tip label="History">
        <M.Trigger asChild>
          <IconButton icon={History} aria-label="History" />
        </M.Trigger>
      </Tip>
      <MenuContent align="end" sideOffset={4} className="w-[280px]">
        {groups.length === 0 && <div className="px-2 py-1.5 text-ink3">No earlier conversations</div>}
        {groups.map(([label, items]) => (
          <div key={label}>
            <MenuLabel>{label}</MenuLabel>
            {items.map((h) => (
              <MenuItem
                key={h.id}
                label={
                  <span className="flex max-w-[240px] items-center gap-2">
                    <span className="truncate">{h.title}</span>
                    {/* A conversation whose agent is still working, left running when a new one was started. */}
                    {live.includes(h.id) && <span className="h-[6px] w-[6px] shrink-0 rounded-full bg-agent" />}
                  </span>
                }
                current={h.title === session}
                plain
                onSelect={() => openSession(h.id)}
              />
            ))}
          </div>
        ))}
        {groups.length > 0 && (
          <>
            <MenuSeparator />
            <MenuItem label="Clear history" danger onSelect={clearHistory} />
          </>
        )}
      </MenuContent>
    </M.Root>
  );
}

function groupByDay(history: { id: string; title: string; at: number }[]): [string, typeof history][] {
  const day = 86_400_000;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const t = start.getTime();
  const label = (at: number) => (at >= t ? "Today" : at >= t - day ? "Yesterday" : at >= t - 7 * day ? "Previous 7 days" : "Older");
  const out = new Map<string, typeof history>();
  for (const h of history) {
    const l = label(h.at);
    out.set(l, [...(out.get(l) ?? []), h]);
  }
  return [...out];
}
