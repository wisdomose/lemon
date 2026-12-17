// Indexes a huge .pen file (doc/pen-index.ts) in a thread of its own: tens of gigabytes take minutes
// to scan, and the main process goes on meanwhile. Posts { progress } now and then, then { index }
// (a PackedIndex, its buffers moved over), or { error }.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { PenScanner, packIndex } from "../doc/pen-index.js";

const path = workerData as string;
try {
  const fd = openSync(path, "r");
  const size = fstatSync(fd).size;
  const buf = new Uint8Array(8 << 20);
  const scanner = new PenScanner();
  let done = 0;
  let told = 0;
  for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) {
    scanner.feed(buf.subarray(0, n));
    done += n;
    if (done - told >= 256 << 20) {
      told = done;
      parentPort!.postMessage({ progress: done / size });
    }
  }
  closeSync(fd);
  const packed = packIndex(scanner.done());
  parentPort!.postMessage({ index: packed }, packed.buffers);
} catch (e) {
  parentPort!.postMessage({
    error: e instanceof Error ? e.message : String(e),
  });
}
