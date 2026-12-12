// What every CLI command that designs or draws needs, made once per process: the engine (CanvasKit and
// the fonts), the QuickJS sandbox, where scripts run, and the agents' MCP servers with their sign-ins.
// Scripts run in this process (there is no window to keep answering).
import { execFile } from "node:child_process";
import type * as Y from "yjs";
import { createEngine, type Engine } from "../engine.js";
import { GoogleFonts } from "../text/google-fonts.js";
import { Sandbox } from "../sandbox/sandbox.js";
import { inProcess, type ScriptRuns } from "../agent/runs.js";
import { makePictures, type Generation } from "../agent/image-gen.js";
import { setImagesReady } from "../agent/script-api.js";
import type { ExecuteResult } from "../agent/execute.js";
import type { AgentChange } from "../doc/live.js";
import type { ServerSignIns } from "../agent/mcp-servers.js";
import { McpAuth } from "../main/mcp-auth.js";
import { homePath, imageModel, personServers } from "./config.js";

export interface Runtime {
  engine: Engine;
  sandbox: Sandbox;
  runs: ScriptRuns;
  signIns: ServerSignIns;
  auth: McpAuth;
  log: (msg: string) => void;
  /** Resolves once the pictures scripts asked the image model for have landed. */
  pictures(): Promise<void>;
}

/** Opens a web page in the person's browser, if there is one; the address is printed either way. */
export function openInBrowser(url: string, log: (msg: string) => void = (m) => process.stderr.write(`${m}\n`)): void {
  log(`Open this address to sign in: ${url}`);
  if (process.env.LEMON_NO_BROWSER) return;
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  execFile(cmd as string, args as string[], () => {});
}

/** The MCP sign-ins, kept in the CLI's folder (plain text, readable by you only: there is no keychain). */
export function mcpAuth(log: (msg: string) => void): McpAuth {
  return new McpAuth(homePath("mcp-sign-ins"), { available: () => false, encrypt: (t) => Buffer.from(t), decrypt: (b) => b.toString("utf8") }, (url) => openInBrowser(url), log);
}

/** Script runs here, with the pictures a script asks of the image model made once it has returned. */
const making = new Set<Promise<void>>();

function withPictures(runs: ScriptRuns, log: (msg: string) => void): ScriptRuns {
  const after = (d: Y.Doc, origin: AgentChange | string) => (r: ExecuteResult) => {
    if (r.ok && r.generations?.length) {
      const p = makePictures(d, r.generations as Generation[], origin, imageModel, log).finally(() => making.delete(p));
      making.add(p);
    }
    return r;
  };
  return {
    execute: (d, script, origin, protect, globals) => runs.execute(d, script, origin, protect, globals).then(after(d, origin)),
    live(d, origin, protect, globals, onProgress) {
      const live = runs.live(d, origin, protect, globals, onProgress);
      return {
        get started() {
          return live.started;
        },
        writes: (s) => live.writes(s),
        feed: (t) => live.feed(t),
        finish: (s) => live.finish(s).then(after(d, origin)),
        cancel: () => live.cancel(),
      };
    },
  };
}

let made: Promise<Runtime> | undefined;

export function runtime(log: (msg: string) => void): Promise<Runtime> {
  made ??= (async () => {
    const fonts = await GoogleFonts.open(homePath("fonts"));
    const [engine, sandbox] = await Promise.all([createEngine(fonts), Sandbox.create()]);
    setImagesReady(!!imageModel());
    const auth = mcpAuth(log);
    return {
      engine,
      sandbox,
      runs: withPictures(inProcess(engine, sandbox), log),
      auth,
      log,
      pictures: async () => {
        while (making.size) await Promise.all(making);
      },
      signIns: {
        wanted: () => auth.wanted(personServers()),
        signIn: (url) => auth.signInForAgent(url),
        servers: () => auth.forAgents(personServers()),
      },
    };
  })();
  return made;
}
