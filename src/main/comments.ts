// The app's comments folder: Comments/ in its data folder (the store itself is comment-files.ts).
import { join } from "node:path";
import { app } from "electron";
import type * as Y from "yjs";
import { Comments as CommentFiles } from "./comment-files.js";

export class Comments extends CommentFiles {
  constructor(doc: Y.Doc) {
    super(doc, join(app.getPath("userData"), "Comments"));
  }
}
