import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/postgis.global-setup.ts"],
    // Starting PostGIS (and pulling its image on a cold machine) is slow.
    hookTimeout: 120_000,
  },
});
