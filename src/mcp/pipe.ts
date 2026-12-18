// Where the running app listens for outside agents (its MCP server, main/mcp.ts) and where the
// connector they start (mcp/connector.ts) reaches it: a named pipe on Windows, a socket elsewhere.
// One per user, so two people on one computer each reach their own app. The CLI (cli/src/app.rs) works
// out the same name: change one, change both.
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export function pipePath(slug: string): string {
  // A developer switch (.env.example): run a build from source beside the installed app.
  if (process.env.LEMON_MCP_PIPE) return process.env.LEMON_MCP_PIPE;
  const user = userName().replace(/[^\w.-]/g, "_");
  return process.platform === "win32" ? `\\\\.\\pipe\\${slug}-mcp-${user}` : join(tmpdir(), `${slug}-mcp-${user}.sock`);
}

/** The system's name for the user, else $USER, $LOGNAME or $USERNAME (a container may have no entry for it). */
function userName(): string {
  try {
    const name = userInfo().username;
    if (name) return name;
  } catch {
    /* no account entry for this user id */
  }
  const env = process.env;
  return env.USER || env.LOGNAME || env.USERNAME || "user";
}

/** The connector's first line on the pipe, before the MCP messages: which agent it serves. */
export interface Hello {
  agent: string;
}
