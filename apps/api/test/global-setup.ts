import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { testDatabaseUrls } from './helpers/env';

/** Recreate the test schema from scratch and apply every migration, as a deploy would. */
export default async function setup() {
  const { owner } = testDatabaseUrls();
  const client = new pg.Client({ connectionString: owner });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, MIGRATION_DATABASE_URL: owner },
    stdio: 'pipe',
  });
}
