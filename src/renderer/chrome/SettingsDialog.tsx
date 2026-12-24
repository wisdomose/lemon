// The Settings window: a 1100 × 696 dialog with a section list on the left, as in the reference.
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Dialog as D, Switch as S } from "radix-ui";
import { Bot, Check, Copy, Image as ImageIcon, MessageSquare, Minus, Monitor, Moon, Plus, Settings as Cog, Sun, Tag, Terminal, X, type LucideIcon } from "lucide-react";
import { PRODUCT } from "../../product.js";
import { MODELS } from "../../agent/models.js";
import type { ProviderStatus } from "../../agent/codex.js";
import { bridge } from "../bridge.js";
import { setSetting, useSettings, type Settings } from "../settings.js";
import { DIALOG_OVERLAY, Tip, cx } from "../ui/kit.js";
import { EMPTY_SERVERS, MCP_CLIENTS, POPULAR_SERVERS, parseServers, type McpPage, type ServerStatus } from "../../mcp/settings.js";
import { store } from "../store.js";
import { AgentsPage, Field, GHOST, INPUT, PRIMARY, StatusPill } from "./providers.js";
import type { ImageSettings } from "../../agent/image-gen.js";

type Page = "general" | "agents" | "images" | "names" | "chat" | "mcp";
const PAGES: { page: Page; icon: LucideIcon; label: string }[] = [
  { page: "general", icon: Cog, label: "General" },
  { page: "agents", icon: Bot, label: "Agents" },
  { page: "images", icon: ImageIcon, label: "Images" },
  { page: "names", icon: Tag, label: "Agent Names" },
  { page: "chat", icon: MessageSquare, label: "Chat" },
  { page: "mcp", icon: Terminal, label: "MCP" },
];

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [page, setPage] = useState<Page>("general");
  const [claude, setClaude] = useState<{ loggedIn: boolean; email?: string; plan?: string }>();
  const [codex, setCodex] = useState<ProviderStatus>();
  // A provider page a deep link asked for, opened once by the Agents page.
  const [provider, setProvider] = useState<string>();
  useEffect(() => {
    if (!open) return;
    // A deep link (the model picker's provider rows) opens a specific page once.
    const wanted = store.get().settingsPage;
    setProvider(wanted?.provider);
    if (wanted) {
      setPage(wanted.page);
      store.set({ settingsPage: null });
    }
    // Refresh both providers independently so one missing CLI cannot hide the other account.
    let active = true;
    setClaude(undefined);
    setCodex(undefined);
    void bridge.claudeStatus().catch(() => ({ loggedIn: false })).then((s) => { if (active) setClaude(s); });
    void bridge.codexStatus().catch(() => ({ loggedIn: false })).then((s) => { if (active) setCodex(s); });
    return () => { active = false; };
  }, [open]);
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={DIALOG_OVERLAY} />
        <D.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="fixed top-1/2 left-1/2 z-50 flex h-[680px] max-h-[calc(100vh-40px)] w-[1000px] max-w-[calc(100vw-40px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[12px] bg-island text-foreground shadow-island outline-none"
        >
          <nav className="flex w-[220px] shrink-0 flex-col gap-0.5 border-r border-hairline2 bg-island2 px-2 pt-3 pb-4">
            <D.Title className="px-2.5 pt-1 pb-2 font-mono text-[10px] font-normal tracking-[0.12em] text-ink3 uppercase">Settings</D.Title>
            {PAGES.map((p) => (
              <button
                key={p.page}
                type="button"
                onClick={() => setPage(p.page)}
                className={cx(
                  "group flex h-[30px] items-center gap-[9px] rounded-[6px] px-2.5 text-[12.5px] outline-none focus-visible:ring-1 focus-visible:ring-select",
                  p.page === page ? "bg-island3 font-semibold text-foreground" : "text-ink2 hover:bg-hover hover:text-foreground",
                )}
              >
                <p.icon size={14} strokeWidth={1.5} className={p.page === page ? "text-foreground" : "text-ink3 group-hover:text-foreground"} /> {p.label}
              </button>
            ))}
            <div className="mt-auto px-2.5 text-[12px]">
              {claude?.loggedIn ? (
                <>
                  <div className="font-semibold text-foreground">Claude{claude.plan ? ` · ${claude.plan}` : ""}</div>
                  <div className="mt-0.5 truncate font-mono text-[10.5px] text-ink3">{claude.email}</div>
                </>
              ) : (
                <div className="text-ink3">Claude: not signed in</div>
              )}
            </div>
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto px-7 pt-5 pb-6">
            <D.Close className="absolute top-4 right-4 flex h-7 w-7 items-center justify-center rounded-[6px] text-ink2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-select" aria-label="Close">
              <X size={15} strokeWidth={1.5} />
            </D.Close>
            {page === "general" && <General />}
            {page === "agents" && <AgentsPage key={provider} claude={claude} codex={codex} onCodex={setCodex} provider={provider} />}
            {page === "images" && <ImagesPage />}
            {page === "names" && <Placeholder title="Agent Names" text="Choose the names agents show on their cursors. Coming with parallel agents." />}
            {page === "chat" && <ChatPage />}
            {page === "mcp" && <Mcp />}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

// ---- Pieces ---------------------------------------------------------------------------------------
const H1 = ({ children }: { children: ReactNode }) => <h1 className="mb-4 text-[20px] leading-7 font-semibold tracking-[-0.025em] text-foreground">{children}</h1>;
const H2 = ({ children }: { children: ReactNode }) => <h2 className="mt-5 mb-2 font-mono text-[10px] font-normal tracking-[0.12em] text-ink3 uppercase first:mt-0">{children}</h2>;

function Row({ label, note, tall, children }: { label: string; note?: string; tall?: boolean; children: ReactNode }) {
  return (
    // Rows next to each other form one bordered group (theme.css, .settings-row).
    <div className={cx("settings-row flex items-center gap-3 px-[14px] py-[10px]", tall ? "min-h-[52px]" : "min-h-[44px]")}>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-foreground">{label}</div>
        {note && <div className="mt-0.5 text-[12px] text-ink3">{note}</div>}
      </div>
      {children}
    </div>
  );
}

function Toggle<K extends keyof Settings>({ k }: { k: K }) {
  const s = useSettings();
  return <Switch checked={s[k] as boolean} onChange={(v) => setSetting(k, v as Settings[K])} />;
}

function Switch({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <S.Root
      checked={checked}
      onCheckedChange={onChange}
      className="relative h-[15px] w-[26px] shrink-0 rounded-full bg-island3 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-select data-[state=checked]:bg-primary"
    >
      <S.Thumb className="block h-[11px] w-[11px] translate-x-0.5 rounded-full bg-ink2 transition-transform duration-150 data-[state=checked]:translate-x-[13px] data-[state=checked]:bg-primary-foreground" />
    </S.Root>
  );
}

function NumberBox<K extends "nudgeSmall" | "nudgeBig">({ k }: { k: K }) {
  const s = useSettings();
  return (
    <label className="flex h-7 w-[70px] items-center justify-end gap-1 rounded-[6px] bg-island2 px-2 font-mono text-[11.5px] focus-within:ring-1 focus-within:ring-select">
      <input
        value={s[k]}
        onChange={(e) => {
          const n = parseInt(e.target.value, 10);
          if (n > 0 && n < 1000) setSetting(k, n);
        }}
        className="w-8 bg-transparent text-right text-foreground outline-none"
      />
      <span className="text-ink3">px</span>
    </label>
  );
}

function Choice<K extends "chatTextSize" | "cursorSize">({ k }: { k: K }) {
  const s = useSettings();
  return (
    <div className="flex h-7 gap-px rounded-[6px] bg-island2 p-[2px] text-[12px]">
      {(["small", "medium", "large"] as const).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => setSetting(k, v)}
          className={cx("rounded-[4px] px-2 capitalize", s[k] === v ? "bg-island3 font-semibold text-foreground" : "text-ink2 hover:text-foreground")}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

// ---- Pages ----------------------------------------------------------------------------------------
function General() {
  const s = useSettings();
  return (
    <>
      <H1>General</H1>
      <H2>Interface</H2>
      <Row label="Appearance">
        <div className="flex h-7 gap-px rounded-[6px] bg-island2 p-[2px] text-[12px]">
          {(["system", "light", "dark"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSetting("theme", t)}
              className={cx(
                "flex items-center gap-1.5 rounded-[4px] px-2 capitalize",
                s.theme === t ? "bg-island3 font-semibold text-foreground" : "text-ink2 hover:text-foreground",
              )}
            >
              {t === "system" ? <Monitor size={12} strokeWidth={1.5} /> : t === "light" ? <Sun size={12} strokeWidth={1.5} /> : <Moon size={12} strokeWidth={1.5} />} {t}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Animations & effects" note="Turn off to save GPU/CPU.">
        <Toggle k="animations" />
      </Row>
      <H2>Canvas</H2>
      <Row label="Show pixel grid"><Toggle k="pixelGrid" /></Row>
      <Row label="Snap to pixel grid"><Toggle k="snapToPixels" /></Row>
      <Row label="Snap to objects"><Toggle k="snapToObjects" /></Row>
      <Row label="Use scroll wheel to zoom"><Toggle k="wheelZooms" /></Row>
      <Row label="Invert zoom direction"><Toggle k="invertZoom" /></Row>
      <H2>Custom nudge amount</H2>
      <p className="mb-2 text-[12.5px] text-ink2">How far selected objects move with the arrow keys</p>
      <Row label="Small nudge"><NumberBox k="nudgeSmall" /></Row>
      <Row label="Big nudge"><NumberBox k="nudgeBig" /></Row>
      <H2>Import & generation</H2>
      <Row label="Include HTML metadata" note="Keep layer names and ids when exporting HTML."><Toggle k="htmlMetadata" /></Row>
      <H2>Agents</H2>
      <Row label="Chat text size"><Choice k="chatTextSize" /></Row>
      <Row label="Cursor size"><Choice k="cursorSize" /></Row>
      <Row label="Show name on cursor"><Toggle k="cursorLabel" /></Row>
      <Row label="Show agent input on dashboard"><Toggle k="dashboardPrompt" /></Row>
    </>
  );
}

/** Settings → Images: the image model agents' Generate("ai", …) asks, and its key. */
function ImagesPage() {
  const [saved, setSaved] = useState<ImageSettings>();
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void bridge.imageSettings().then(setSaved).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  const change = (draft: { baseUrl?: string; key?: string }) => {
    setBusy(true);
    setError(undefined);
    void bridge
      .setImageSettings(draft)
      .then((s) => (setSaved(s), setBaseUrl(null), setKey(null)))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  const dirty = (baseUrl !== null && baseUrl.trim() !== saved?.baseUrl) || !!key?.trim();
  return (
    <>
      <div className="mb-[33px] flex items-center gap-4">
        <h1 className="flex-1 text-[24px] leading-8 font-semibold text-foreground">Images</h1>
        <StatusPill set={!!saved?.keyMasked} />
      </div>
      <p className="mb-5 text-[13px] text-foreground">
        Agents make pictures for image fills with this model. It is asked at its OpenAI-style <code className="font-mono text-[12.5px]">/v1/images/generations</code> address, with the key below.
      </p>
      <div className="flex flex-col gap-4">
        <Field label="Server">
          <input
            value={baseUrl ?? saved?.baseUrl ?? ""}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://images.example.com"
            spellCheck={false}
            className={cx(INPUT, "font-mono text-[12.5px]")}
          />
        </Field>
        <Field label="API key">
          <input
            value={key ?? saved?.keyMasked ?? ""}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Paste your key"
            spellCheck={false}
            autoComplete="off"
            className={cx(INPUT, "font-mono text-[12.5px]")}
          />
        </Field>
      </div>
      {saved?.keyMasked && <p className="mt-2.5 text-[13px] text-muted-foreground">A key is already saved — enter a new one to replace it.</p>}
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          disabled={!dirty || busy}
          onClick={() => change({ ...(baseUrl !== null ? { baseUrl: baseUrl.trim() } : {}), ...(key?.trim() ? { key: key.trim() } : {}) })}
          className={PRIMARY}
        >
          Save
        </button>
        <button type="button" disabled={!saved?.keyMasked || busy} onClick={() => change({ key: "" })} className={GHOST}>
          Clear key
        </button>
      </div>
      {error && <p role="alert" className="mt-2.5 text-[12px] text-danger">{error}</p>}
    </>
  );
}

function ChatPage() {
  return (
    <>
      <H1>Chat</H1>
      <Row label="Notify when agents finish"><Toggle k="notifyWhenDone" /></Row>
    </>
  );
}

/** The servers' text laid out as Pen saves it (two-space JSON); left as typed when it isn't JSON. */
function formatted(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** How long Reset waits for its confirmation. */
const CONFIRM_MS = 3000;

/** Settings → MCP, as Pen's: servers for the app's own agents, and outside agents allowed to design here. */
function Mcp() {
  const [page, setPage] = useState<McpPage>();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  // Reset asks once more ("Confirm reset"), as in Pen, and stops asking after a moment.
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [confirming]);
  useEffect(() => {
    void bridge.mcp.page().then((p) => {
      if (!p) return;
      setPage(p);
      setText(p.servers);
    });
  }, []);
  // Each saved server's sign-in, asked again whenever the saved list changes.
  const [signIns, setSignIns] = useState<Record<string, ServerStatus>>();
  const [signingIn, setSigningIn] = useState<string>();
  useEffect(() => {
    if (page === undefined) return;
    let active = true;
    setSignIns(undefined);
    void bridge.mcp.signInStatus().then((s) => active && setSignIns(s));
    return () => {
      active = false;
    };
  }, [page?.servers]);
  if (!page) return <H1>MCP</H1>;
  const saved = page.servers;
  const save = async (next: string) => {
    const r = await bridge.mcp.setServers(next);
    if (typeof r === "string") return (setProblem(r), false);
    setProblem(undefined);
    setPage(r);
    setText(r.servers);
    return true;
  };
  // A popular server is added (or taken out) and saved at once, as in Pen.
  const servers = (() => {
    try {
      return parseServers(saved);
    } catch {
      return {};
    }
  })();
  const togglePopular = async (name: string) => {
    const { label, config } = POPULAR_SERVERS[name]!;
    const next = { ...servers };
    const adding = !(name in next);
    if (adding) next[name] = config;
    else delete next[name];
    if (await save(JSON.stringify({ mcpServers: next }, null, 2))) toast.success(`${adding ? "Added" : "Removed"} ${label}`);
  };
  const setClient = async (id: string, on: boolean) => setPage(await bridge.mcp.setClient(id, on));
  const labelOf = (name: string) => POPULAR_SERVERS[name]?.label ?? name;
  const signIn = async (name: string) => {
    setSigningIn(name);
    const s = await bridge.mcp.signIn(name);
    setSigningIn(undefined);
    setSignIns(s);
    if (s[name]?.state === "signed-in") toast.success(`Signed in to ${labelOf(name)}`);
  };
  const signOut = async (name: string) => setSignIns(await bridge.mcp.signOut(name));
  return (
    <>
      <H1>MCP</H1>
      <H2>Add MCP servers to {PRODUCT.name}</H2>
      <p className="-mt-1 mb-[13px] text-[12px] text-muted-foreground">Give the agents on the canvas tools from your own MCP servers.</p>
      <div className="rounded-[8px] border border-hairline bg-island2">
        <textarea
          value={text}
          spellCheck={false}
          onChange={(e) => (setText(e.target.value), setProblem(undefined))}
          className="block h-[160px] min-h-[80px] w-full resize-y bg-transparent px-4 py-3 font-mono text-[12px] leading-[19px] text-foreground outline-none"
        />
        <div className="flex h-11 items-center gap-1 px-[13px] text-[12px]">
          <span className="mr-1 text-muted-foreground">Popular</span>
          {Object.entries(POPULAR_SERVERS).map(([name, p]) => {
            const added = name in servers;
            const button = (
              <button
                key={name}
                type="button"
                onClick={() => void togglePopular(name)}
                className="group flex h-7 items-center gap-1.5 rounded-[6px] px-2 font-semibold text-foreground hover:bg-hover"
              >
                {added ? (
                  <>
                    <Check size={12} strokeWidth={1.5} className="text-muted-foreground group-hover:hidden" />
                    <Minus size={12} strokeWidth={1.5} className="hidden text-muted-foreground group-hover:block" />
                  </>
                ) : (
                  <Plus size={12} strokeWidth={1.5} className="text-muted-foreground" />
                )}
                {p.label}
              </button>
            );
            return added ? <Tip key={name} label={`Remove ${p.label}`}>{button}</Tip> : button;
          })}
          {/* Reset puts back the empty list and saves it, as Pen's. */}
          <button
            type="button"
            onClick={() => {
              if (!confirming) return setConfirming(true);
              setConfirming(false);
              void save(EMPTY_SERVERS).then((ok) => ok && toast.success("MCP servers reset"));
            }}
            className={cx(
              "ml-auto h-7 rounded-[6px] px-2",
              confirming ? "border border-danger/60 text-danger hover:bg-danger/10" : "text-foreground hover:bg-hover",
            )}
          >
            {confirming ? "Confirm reset" : "Reset"}
          </button>
          <button
            type="button"
            disabled={text === saved}
            onClick={() => void save(formatted(text)).then((ok) => ok && toast.success("MCP servers saved"))}
            className="h-7 rounded-[6px] bg-primary px-2.5 font-semibold text-primary-foreground hover:bg-primary-hover disabled:bg-island3 disabled:text-ink3"
          >
            Save
          </button>
        </div>
      </div>
      {problem && <p className="mt-2 text-[12px] text-danger">{problem}</p>}
      {Object.keys(servers).length > 0 && (
        <div className="mt-2">
          {Object.keys(servers).map((name) => (
            <ServerRow key={name} label={labelOf(name)} status={signIns?.[name]} signingIn={signingIn === name} onSignIn={() => void signIn(name)} onSignOut={() => void signOut(name)} />
          ))}
        </div>
      )}
      <div className="mt-[33px]" />
      <H2>Use {PRODUCT.name} from other agents</H2>
      <p className="-mt-1 mb-[15px] text-[12px] text-muted-foreground">
        Let external agents like Claude Code design in {PRODUCT.name} through its MCP server. Turned-on tools are configured each time {PRODUCT.name} starts.
      </p>
      {MCP_CLIENTS.map((c) => (
        <Row key={c.id} tall label={c.label} {...(page.problems[c.id] ? { note: page.problems[c.id] } : {})}>
          <Switch checked={!!page.clients[c.id]} onChange={(on) => void setClient(c.id, on)} />
        </Row>
      ))}
      <Row tall label="Other MCP clients">
        <button
          type="button"
          onClick={() => void bridge.mcp.copyConfig().then(() => toast.success("Copied MCP config to clipboard"))}
          className="flex h-7 items-center gap-1.5 rounded-[6px] border border-hairline px-2.5 text-[12px] font-semibold text-foreground hover:bg-hover"
        >
          <Copy size={12} strokeWidth={1.5} /> Copy MCP config
        </button>
      </Row>
    </>
  );
}

/** What a server's row says of its sign-in. */
const SIGN_IN_NOTES: Record<ServerStatus["state"], string> = {
  "signed-in": "Signed in",
  "needs-sign-in": "Sign in to give the agents its tools",
  open: "No sign-in needed",
  "api-key": "Uses the key in its headers",
  "key-rejected": "Its server didn't accept the key in its headers",
  local: "Runs on this computer",
  unreachable: "Couldn't reach it",
};

/** One added server: whether the agents can use it, and its sign-in. */
function ServerRow({ label, status, signingIn, onSignIn, onSignOut }: { label: string; status?: ServerStatus; signingIn: boolean; onSignIn: () => void; onSignOut: () => void }) {
  const pill = "flex h-6 items-center rounded-full border border-hairline px-2.5 text-[12px] text-foreground hover:bg-hover disabled:opacity-60";
  return (
    <Row label={label} note={status ? (status.error ?? SIGN_IN_NOTES[status.state]) : "Checking…"}>
      {status?.state === "signed-in" ? (
        <button type="button" onClick={onSignOut} className={pill}>
          Sign out
        </button>
      ) : status?.state === "needs-sign-in" ? (
        <button type="button" disabled={signingIn} onClick={onSignIn} className={pill}>
          {signingIn ? "Waiting for the browser…" : "Sign in"}
        </button>
      ) : null}
    </Row>
  );
}

function Placeholder({ title, text }: { title: string; text: string }) {
  return (
    <>
      <H1>{title}</H1>
      <p className="text-[13px] text-muted-foreground">{text}</p>
    </>
  );
}
