// The comment tools, for outside agents (main/mcp.ts) and the app's own (agent.ts): read the comments
// people pin on the canvas, reply to them and resolve them. Their names, descriptions and inputs are in
// mcp/tools.ts; this is what they do to a document.
import type * as Y from "yjs";
import { z } from "zod";
import { TOOLS } from "../mcp/tools.js";
import { nodesOf } from "../doc/store.js";
import { commentsOf, reply, setResolved, threads, type CommentThread } from "../doc/comments.js";

export const getCommentsSchema = z.object({ status: TOOLS.get_comments.inputSchema.status });
export const replyCommentSchema = z.object({
  threadId: TOOLS.reply_comment.inputSchema.threadId,
  text: TOOLS.reply_comment.inputSchema.text,
  resolve: TOOLS.reply_comment.inputSchema.resolve,
});
export const resolveCommentSchema = z.object({ threadIds: TOOLS.resolve_comment.inputSchema.threadIds, reopen: TOOLS.resolve_comment.inputSchema.reopen });

/** What a comment tool answers: Markdown, and whether it worked. */
export interface CommentAnswer {
  ok: boolean;
  text: string;
}

/** When a comment was written, to the minute (UTC). */
const when = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/** get_comments: each thread, where its pin is and its messages. */
export function getComments(doc: Y.Doc, { status = "open" }: z.infer<typeof getCommentsSchema>): CommentAnswer {
  const all = threads(doc);
  const open = all.filter((t) => !t.resolved).length;
  const list = all.filter((t) => status === "all" || t.resolved === (status === "resolved"));
  const head = `# Comments (${open} open, ${all.length - open} resolved)`;
  if (!list.length) return { ok: true, text: `${head}\n\nNo ${status === "all" ? "" : `${status} `}comments in this file.` };
  const nodes = nodesOf(doc);
  const where = (t: CommentThread) => {
    if (!t.node) return `on the page at (${Math.round(t.x)}, ${Math.round(t.y)})`;
    const n = nodes.get(t.node);
    return n ? `on \`${t.node}\` (${n.get("type")}) "${n.get("name") ?? n.get("type")}"` : `on \`${t.node}\`, which is no longer in the file`;
  };
  const blocks = list.map((t) =>
    [`## Thread \`${t.id}\` (${t.resolved ? "resolved" : "open"}), ${where(t)}`, ...t.messages.map((m) => `- ${m.author}, ${when(m.at)}: ${m.text.replace(/\n/g, "\n  ")}`)].join("\n"),
  );
  return { ok: true, text: [head, ...blocks].join("\n\n") };
}

/** reply_comment: the reply goes in under `author`, and the thread is resolved too if asked. */
export function replyComment(doc: Y.Doc, { threadId, text, resolve }: z.infer<typeof replyCommentSchema>, author: string, origin: unknown): CommentAnswer {
  const message = text.trim();
  if (!message) return { ok: false, text: "The reply is empty." };
  if (!commentsOf(doc).has(threadId)) return { ok: false, text: `There is no comment thread "${threadId}" in this file. get_comments lists the ids.` };
  doc.transact(() => {
    reply(doc, threadId, { author, at: Date.now(), text: message });
    if (resolve) setResolved(doc, threadId, true);
  }, origin);
  return { ok: true, text: resolve ? "Replied and resolved the thread." : "Replied." };
}

/** resolve_comment: resolves (or reopens) the threads that are there, and names the ones that aren't. */
export function resolveComments(doc: Y.Doc, { threadIds, reopen }: z.infer<typeof resolveCommentSchema>, origin: unknown): CommentAnswer {
  const map = commentsOf(doc);
  const found = threadIds.filter((id) => map.has(id));
  const missing = threadIds.filter((id) => !map.has(id));
  if (!found.length) return { ok: false, text: `None of these threads are in the file: ${missing.join(", ")}. get_comments lists the ids.` };
  doc.transact(() => {
    for (const id of found) setResolved(doc, id, !reopen);
  }, origin);
  const n = `${found.length} thread${found.length === 1 ? "" : "s"}`;
  return { ok: true, text: `${reopen ? "Reopened" : "Resolved"} ${n}.${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}` };
}

/** get_app_state's line about the comments. */
export function commentsLine(doc: Y.Doc): string {
  const all = [...commentsOf(doc).values()];
  const open = all.filter((t) => !t.resolved).length;
  return `- Comments: ${all.length ? `${open} open, ${all.length - open} resolved (read them with get_comments)` : "none"}`;
}

/** A comment tool's card in the chat, from its input. */
export function commentCardTitle(tool: "get_comments" | "reply_comment" | "resolve_comment", input: Record<string, unknown>): string {
  if (tool === "get_comments") return "Read the comments";
  if (tool === "reply_comment") return input.resolve ? "Replied and resolved a comment" : "Replied to a comment";
  const n = Array.isArray(input.threadIds) ? input.threadIds.length : 1;
  return `${input.reopen ? "Reopened" : "Resolved"} ${n === 1 ? "a comment" : `${n} comments`}`;
}
