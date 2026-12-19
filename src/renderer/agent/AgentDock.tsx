// The agent's place on the canvas: the command bar at the bottom, centred between the side panels, with
// the thread above it when open, or else a run card while the agent works and once it has finished.
import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, MessageSquare, Square, X } from "lucide-react";
import { AGENTS } from "../../agent/models.js";
import { useEditor, store, type ChatItem } from "../store.js";
import { IconButton, Island, Tip, cx } from "../ui/kit.js";
import { useRightInset } from "../chrome/BrowserSidebar.js";
import { COMMENTS_PANEL_WIDTH } from "../chrome/Comments.js";
import { CODE_PANEL_WIDTH } from "../chrome/CodePanel.js";
import { AgentThread, agentColor, lastAgent } from "./AgentPanel.js";
import { ChatInput } from "./ChatInput.js";
import { formatDuration, stopAgent } from "./chat.js";
import { shortModel } from "./ModelPicker.js";
import { ProviderLogo } from "./logos.js";

/** The rail's right edge, and the layers panel's (both from the left of the window). */
const RAIL_RIGHT = 50;
const PANEL_RIGHT = 58 + 256;
const INSPECTOR_WIDTH = 254;
/** Room kept between the dock and the panels either side. */
const GAP = 12;

export function AgentDock() {
  const panelOpen = useEditor((s) => s.panelOpen);
  const threadOpen = useEditor((s) => s.threadOpen);
  const commenting = useEditor((s) => s.tool === "comment");
  const inspector = useEditor((s) => s.selection.length > 0);
  const code = useEditor((s) => s.mode === "code");
  const inset = useRightInset();
  const left = (panelOpen ? PANEL_RIGHT : RAIL_RIGHT) + GAP;
  const right = inset + (commenting ? COMMENTS_PANEL_WIDTH : code ? CODE_PANEL_WIDTH : inspector ? INSPECTOR_WIDTH : 0) + GAP;
  return (
    <div data-agent-dock className="!pointer-events-none absolute top-[60px] bottom-[10px] flex flex-col items-center justify-end gap-3" style={{ left, right }}>
      <div className="flex min-h-0 w-full max-w-[560px] flex-1 flex-col justify-end gap-3">
        {threadOpen ? <AgentThread /> : <RunCard />}
        <ChatInput />
      </div>
    </div>
  );
}

/** The items of the latest request: everything after the last prompt sent. */
function latestRun(chat: ChatItem[]): ChatItem[] {
  for (let i = chat.length - 1; i >= 0; i--) if (chat[i]!.kind === "user") return chat.slice(i + 1);
  return chat;
}

type Step = Extract<ChatItem, { kind: "step" }>;

/** The agent's progress over the canvas while the thread is hidden: who is working, on what, and how far. */
function RunCard() {
  const chat = useEditor((s) => s.chat);
  const status = useEditor((s) => s.agentStatus);
  const [dismissed, setDismissed] = useState(-1);
  const elapsed = useElapsed(!!status);
  const run = latestRun(chat);
  const done = run.find((c) => c.kind === "designed");
  const stopped = run.some((c) => c.kind === "stopped");
  const error = run.find((c) => c.kind === "error");
  const working = !!status;
  if (!run.length || (!working && !done && !stopped && !error) || (!working && dismissed === chat.length)) return null;
  const team = run.find((c) => c.kind === "team");
  const head = lastAgent(run) ?? lastAgent(chat);
  const steps = run.filter((c): c is Step => c.kind === "step");
  const current = [...steps].reverse().find((s) => s.state === "running");
  const said = [...run].reverse().find((c) => c.kind === "text");
  const name = team ? "Team run" : (head?.name ?? "Agent");
  const model = head ? shortModel(head.model) : "";
  const icon = working ? (
    <span className="h-[7px] w-[7px] shrink-0 animate-pulse rounded-full bg-agent" />
  ) : error ? (
    <CircleX size={15} strokeWidth={1.75} className="shrink-0 text-danger" />
  ) : (
    <CircleCheck size={15} strokeWidth={1.75} className={cx("shrink-0", stopped ? "text-ink3" : "text-ok")} />
  );
  const title = working ? (team ? "Team run" : `${name} is working`) : error ? `${name} stopped with an error` : stopped ? `${name} was stopped` : `${name} finished`;
  const time = working ? clock(elapsed) : done && done.kind === "designed" ? formatDuration(done.seconds) : "";
  return (
    <Island data-run-card className="flex w-full shrink-0 flex-col gap-2.5 p-3">
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-[13px] font-semibold text-foreground">{title}</span>
        {team && team.kind === "team" && (
          <span className="rounded-[3px] bg-island3 px-1.5 py-px font-mono text-[9.5px] tracking-[0.1em] text-foreground uppercase">{team.mode === "split" ? "split" : "side by side"}</span>
        )}
        <span className="truncate font-mono text-[10.5px] text-ink3">{[!team && model, time].filter(Boolean).join(" · ")}</span>
        <span className="flex-1" />
        {working ? (
          <Tip label="Stop" side="top">
            <IconButton icon={Square} aria-label="Stop" size={24} className="text-danger" onClick={stopAgent} />
          </Tip>
        ) : (
          <Tip label="Dismiss" side="top">
            <IconButton icon={X} aria-label="Dismiss" size={24} onClick={() => setDismissed(chat.length)} />
          </Tip>
        )}
      </div>
      {team && team.kind === "team" ? <Lanes run={run} count={team.count} /> : <Progress steps={steps} color={agentColor(0)} />}
      {!team && (working ? current : said) && (
        <p className="line-clamp-3 text-[13px] leading-5 text-ink2">{working ? current!.title : error && error.kind === "error" ? error.text : said && said.kind === "text" ? plain(said.text) : ""}</p>
      )}
      {!team && working && !current && <p className="font-mono text-[11px] text-ink3">{status === "planning" ? "planning next moves…" : "thinking…"}</p>}
      <div className="flex items-center gap-1.5">
        {!working && <Stat good>{`${steps.filter((s) => s.state === "ok").length} steps`}</Stat>}
        {!working && steps.some((s) => s.state === "failed") && <Stat>{`${steps.filter((s) => s.state === "failed").length} failed`}</Stat>}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => store.set({ threadOpen: true })}
          className="flex h-7 items-center gap-1.5 rounded-[6px] border border-hairline bg-island2 px-3 text-[12.5px] font-semibold text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-select"
        >
          <MessageSquare size={14} strokeWidth={1.5} className="text-ink2" /> Open thread
        </button>
      </div>
    </Island>
  );
}

/** One bar per step: done in green (or the agent's colour), the one running in the agent's colour, then grey. */
function Progress({ steps, color, total }: { steps: Step[]; color: string; total?: number }) {
  const n = Math.max(total ?? steps.length, steps.length, 1);
  return (
    <div className="flex items-center gap-[3px]">
      {Array.from({ length: n }, (_, i) => {
        const s = steps[i];
        const fill = !s ? "var(--g-island3)" : s.state === "failed" ? "var(--g-danger)" : s.state === "running" ? color : total === undefined ? "var(--g-ok)" : color;
        return <span key={i} className={cx("h-[3px] flex-1 rounded-[2px]", s?.state === "running" && "animate-pulse")} style={{ background: fill }} />;
      })}
    </div>
  );
}

/** A team's lanes: each agent with its part, its steps so far, and whether it is done. */
function Lanes({ run, count }: { run: ChatItem[]; count: number }) {
  const plan = run.find((c) => c.kind === "plan");
  return (
    <div className="flex flex-col gap-1.5">
      {Array.from({ length: count }, (_, i) => {
        const mine = run.filter((c) => c.agent === i);
        const head = lastAgent(mine);
        const steps = mine.filter((c): c is Step => c.kind === "step");
        const finished = mine.some((c) => c.kind === "designed");
        const part = plan && plan.kind === "plan" ? plan.parts.find((p) => p.agent === i)?.name : undefined;
        const color = agentColor(i);
        return (
          <div key={i} className="flex h-11 items-center gap-2.5 rounded-[6px] bg-island2 px-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-island3" style={{ boxShadow: `inset 0 0 0 1.5px ${color}` }}>
              <ProviderLogo backend={head?.backend ?? "claude"} size={14} />
            </span>
            <span className="flex w-[110px] shrink-0 flex-col gap-px">
              <span className="truncate text-[12.5px] font-semibold text-foreground">{head?.name ?? AGENTS[i]?.name}</span>
              <span className="truncate font-mono text-[10px] text-ink3">{head ? shortModel(head.model) : "waiting"}</span>
            </span>
            <span className="w-[110px] shrink-0 truncate text-[12.5px] text-ink2">{part ?? [...steps].reverse().find((s) => s.state === "running")?.title ?? ""}</span>
            <span className="min-w-0 flex-1">
              <Progress steps={steps} color={color} total={steps.length + (finished ? 0 : 1)} />
            </span>
            <span className={cx("w-[48px] shrink-0 text-right font-mono text-[10.5px]", finished ? "text-ok" : "text-ink2")}>{finished ? "done" : `${steps.filter((s) => s.state === "ok").length} / ${steps.length + 1}`}</span>
          </div>
        );
      })}
    </div>
  );
}

function Stat({ children, good }: { children: string; good?: boolean }) {
  return <span className={cx("flex h-[22px] items-center rounded-[4px] bg-island2 px-[7px] font-mono text-[11px]", good ? "text-ok" : "text-ink2")}>{children}</span>;
}

/** Seconds since `on` became true, ticking each second while it stays true. */
function useElapsed(on: boolean): number {
  const since = useRef<number | null>(null);
  const [, tick] = useState(0);
  if (on && since.current === null) since.current = Date.now();
  if (!on) since.current = null;
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
  return since.current === null ? 0 : Math.floor((Date.now() - since.current) / 1000);
}

/** "01:12" for 72 seconds. */
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

/** Markdown as plain text, for the card's one-paragraph summary. */
const plain = (md: string) => md.replace(/[#*_`>[\]]/g, "").replace(/\(([^)]*)\)/g, "").replace(/\s+/g, " ").trim();
