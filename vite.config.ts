import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const apiPort = process.env.PORT ?? "3000";

/** The service worker's file: at the root, so that its scope is the whole app. */
const SERVICE_WORKER = "sw.js";

/**
 * Writes the app shell into the service worker, in place of its `__APP_SHELL__`: the files this build made for the page,
 * and a version that changes with their contents, so a changed build installs a new service worker, which keeps the
 * new files.
 */
function appShell(): Plugin {
  return {
    name: "fow:app-shell",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const worker = bundle[SERVICE_WORKER];
        if (worker?.type !== "chunk" || !worker.code.includes("__APP_SHELL__")) {
          throw new Error(`The build has no ${SERVICE_WORKER} to write the app shell into`);
        }
        const outputs = Object.values(bundle)
          .filter((output) => output.fileName !== SERVICE_WORKER && !output.fileName.endsWith(".map"))
          .sort((a, b) => a.fileName.localeCompare(b.fileName));
        const hash = createHash("sha256");
        for (const output of outputs) {
          hash.update(output.fileName).update(output.type === "chunk" ? output.code : output.source);
        }
        const shell = { version: hash.digest("hex").slice(0, 12), files: outputs.map((output) => `/${output.fileName}`) };
        // A JSON object is a JavaScript expression: it takes the place of the global the worker reads.
        worker.code = worker.code.replace("__APP_SHELL__", JSON.stringify(shell));
      },
    },
  };
}

export default defineConfig({
  root: "src/web",
  plugins: [appShell()],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    // MapLibre alone is ~1 MB minified; the app is served over the local network, so one chunk is fine.
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL("src/web/index.html", import.meta.url)),
        sw: fileURLToPath(new URL("src/web/service-worker.ts", import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === "sw" ? SERVICE_WORKER : "assets/[name]-[hash].js"),
      },
    },
  },
  server: { proxy: { "/api": `http://localhost:${apiPort}` } },
});
