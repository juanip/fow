import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { settingsFromEnv } from "./settings.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set");
}
const port = Number(process.env.PORT ?? 3000);

const app = await buildApp({
  databaseUrl,
  settings: settingsFromEnv(process.env),
  webRoot: fileURLToPath(new URL("../../dist/web/", import.meta.url)),
  logger: true,
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

// All interfaces, so that other devices on the Tailscale network can reach it.
await app.listen({ host: "0.0.0.0", port });
