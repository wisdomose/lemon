// Keeps a file's comments in a folder of their own (the app's is Comments/ in its data folder), as
// Pen keeps them outside the .pen file, one <file token>.json each. The file gets a token (Pen's
// `fileToken`) the first time it has a comment.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import * as Y from "yjs";
import { commentsOf, type CommentThread } from "../doc/comments.js";
import { metaOf } from "../doc/store.js";

/** The origin of comments read from disk (they aren't written straight back). */
const LOADED = Symbol("comments loaded");
const SAVE_AFTER_MS = 500;

export class Comments {
  private timer: NodeJS.Timeout | undefined;

  /** `dir` is the folder the comments files are kept in (the app's is in its data folder, main/comments.ts). */
  constructor(
    private readonly doc: Y.Doc,
    private readonly dir: string,
  ) {
    this.load();
    commentsOf(doc).observe((e) => {
      if (e.transaction.origin === LOADED) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.save(), SAVE_AFTER_MS);
    });
  }

  private token(create: boolean): string | undefined {
    const meta = metaOf(this.doc);
    let token = meta.get("fileToken") as string | undefined;
    if (!token && create) {
      token = randomUUID();
      meta.set("fileToken", token);
    }
    return token;
  }

  private folder(): string {
    mkdirSync(this.dir, { recursive: true });
    return this.dir;
  }

  /** The file's comments, read again (the panel's refresh). */
  load(): void {
    const token = this.token(false);
    const path = token && join(this.folder(), `${token}.json`);
    if (!path || !existsSync(path)) return;
    try {
      const list = JSON.parse(readFileSync(path, "utf8")) as CommentThread[];
      this.doc.transact(() => {
        const map = commentsOf(this.doc);
        map.clear();
        for (const t of list) map.set(t.id, t);
      }, LOADED);
    } catch {
      // A damaged comments file leaves the comments as they are.
    }
  }

  save(): void {
    clearTimeout(this.timer);
    const list = [...commentsOf(this.doc).values()];
    const token = this.token(list.length > 0);
    if (!token) return;
    writeFileSync(join(this.folder(), `${token}.json`), JSON.stringify(list, null, 2));
  }

  dispose(): void {
    if (this.timer) this.save();
  }
}
