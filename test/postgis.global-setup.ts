import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

// Keep in step with the db image in compose.yaml.
export const POSTGIS_IMAGE = "postgis/postgis:17-3.5";

let container: StartedPostgreSqlContainer | undefined;

// One ephemeral PostGIS per test run, thrown away at the end.
export async function setup(project: TestProject) {
  container = await new PostgreSqlContainer(POSTGIS_IMAGE).start();
  project.provide("databaseUrl", container.getConnectionUri());
}

export async function teardown() {
  await container?.stop();
}
