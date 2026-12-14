// Builds the `lemon` CLI's engine host (src/cli/host.ts) for Node into out/cli/host.mjs. The CLI itself is
// Rust (cli/); it starts this file with Node. Packages stay in node_modules (they aren't bundled), and the
// files that come with Lemon (design systems, library scripts and shaders) are built in.
import { defineConfig } from "vite";
import { join } from "node:path";

export default defineConfig({
  build: {
    ssr: join(import.meta.dirname, "src/cli/host.ts"),
    outDir: join(import.meta.dirname, "out/cli"),
    emptyOutDir: true,
    target: "node22",
    sourcemap: true,
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "host.mjs" } },
  },
});
