import { defineConfig } from "vite";

const apiPort = process.env.PORT ?? "3000";

export default defineConfig({
  root: "src/web",
  // MapLibre alone is ~1 MB minified; the app is served over the local network, so one chunk is fine.
  build: { outDir: "../../dist/web", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api": `http://localhost:${apiPort}` } },
});
