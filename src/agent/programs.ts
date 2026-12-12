// The agents' programs (Claude Code, Codex): the copies that come with Lemon where they are there (the
// app), else the person's own on PATH. The CLI's releases leave the bundled copies out (they are most of
// its size) and use the Claude Code and Codex already installed, signed in, on the computer.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";

/** A program on PATH, by its name (with Windows' extensions). */
export function onPath(name: string): string | undefined {
  const exts = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase()) : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = join(dir, name + ext);
      if (existsSync(file)) return file;
    }
  }
  return undefined;
}

/** Whether the Agent SDK's own Claude Code (its package for this computer) is installed beside it. */
function bundledClaude(): boolean {
  try {
    const sdk = dirname(createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk"));
    const plat = `${process.platform}-${process.arch}`;
    return [plat, `${plat}-musl`].some((p) => existsSync(join(sdk, "..", `claude-agent-sdk-${p}`)));
  } catch {
    return false;
  }
}

/**
 * The Claude Code the Agent SDK should run, when not its own: LEMON_CLAUDE, else `claude` on PATH.
 * Undefined means the SDK's own (or, with neither, the SDK's error).
 */
export function claudeExecutable(): string | undefined {
  if (process.env.LEMON_CLAUDE) return process.env.LEMON_CLAUDE;
  if (bundledClaude()) return undefined;
  return onPath("claude");
}

export const NO_CLAUDE = "Claude Code isn't installed: install it (npm install -g @anthropic-ai/claude-code) and sign in with `claude`.";

/** The Claude Code option for the Agent SDK's query(), when it isn't the SDK's own. */
export function claudeOption(): { pathToClaudeCodeExecutable?: string } {
  const path = claudeExecutable();
  return path ? { pathToClaudeCodeExecutable: path } : {};
}

/** An error of the Agent SDK in plain words: its "native binary not found" means Claude Code isn't installed. */
export function claudeError(e: unknown): Error {
  const message = e instanceof Error ? e.message : String(e);
  return /native cli binary .*not found/i.test(message) ? new Error(NO_CLAUDE) : e instanceof Error ? e : new Error(message);
}
