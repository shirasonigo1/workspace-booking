/**
 * Prepares the throwaway database for the Playwright smoke test (TASKS T2.10):
 * create it if missing, apply migrations, wipe every table, seed the demo data.
 * Refuses anything but a local database whose name ends in `_e2e`.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { e2eAuthProblems } from '../src/platform/config';

// Development-only credentials, the same ones docker-compose.yml uses.
const ownerUrl =
  process.env.E2E_MIGRATION_DATABASE_URL ?? 'postgresql://wb:wb_dev@localhost:5432/wb_e2e';
const problems = e2eAuthProblems({ DATABASE_URL: ownerUrl });
if (problems.length > 0) {
  console.error(
    `Refusing to prepare ${ownerUrl.replace(/\/\/[^@]*@/, '//***@')}: ${problems.join('; ')}`,
  );
  process.exit(1);
}
const url = new URL(ownerUrl);
const dbName = url.pathname.slice(1);
const apiDir = path.resolve(import.meta.dirname, '..');

async function main() {
  // 1. Create the database (connect to the default one to do that).
  const admin = new pg.Client({
    connectionString: Object.assign(new URL(ownerUrl), { pathname: '/postgres' }).toString(),
  });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) {
    await admin.query(`CREATE DATABASE "${dbName}" OWNER "${url.username}"`);
    console.log(`created database ${dbName}`);
  }
  await admin.query(`GRANT CONNECT ON DATABASE "${dbName}" TO wb_app`);
  await admin.end();

  // 2. Migrations (the same command as a real release).
  const env = { ...process.env, MIGRATION_DATABASE_URL: ownerUrl };
  const migrate = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: apiDir,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (migrate.status !== 0) throw new Error('prisma migrate deploy failed');

  // 3. Wipe every application table, so each run starts from the same state.
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  const tables = await owner.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  if (tables.rowCount) {
    await owner.query(
      `TRUNCATE ${tables.rows.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
  await owner.end();

  // 4. Seed. The e2e admin signs in with the test-only token for this email.
  const seed = spawnSync('node', ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: ownerUrl, SEED_ADMIN_EMAIL: 'e2e-admin@example.test' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (seed.status !== 0) throw new Error('seed failed');
  console.log(`${dbName} is ready`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
