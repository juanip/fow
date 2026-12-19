import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import type { TestProject } from "vitest/node";
import { migrate } from "../src/server/migrate.ts";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    /** A database with every migration applied, which tests copy instead of migrating their own. */
    migratedTemplate: string;
  }
}

// Keep in step with the db image in compose.yaml.
export const POSTGIS_IMAGE = "postgis/postgis:17-3.5";

let container: StartedPostgreSqlContainer | undefined;

const MIGRATED_TEMPLATE = "migrated_template";

// One ephemeral PostGIS per test run, thrown away at the end.
export async function setup(project: TestProject) {
  container = await new PostgreSqlContainer(POSTGIS_IMAGE).start();
  const url = new URL(container.getConnectionUri());
  project.provide("databaseUrl", url.href);
  project.provide("migratedTemplate", MIGRATED_TEMPLATE);

  // Migrated once, and closed: a database is copied only while nobody is connected to it.
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${MIGRATED_TEMPLATE}`);
  } finally {
    await admin.end();
  }
  url.pathname = `/${MIGRATED_TEMPLATE}`;
  const pool = new pg.Pool({ connectionString: url.href });
  try {
    await migrate(pool);
  } finally {
    await pool.end();
  }
}

export async function teardown() {
  await container?.stop();
}
