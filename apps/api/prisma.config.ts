import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Local development reads the repo-root .env; in CI/production the variables are already set.
loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Migrations run as the schema owner. The app connects as a less privileged role (DATABASE_URL).
  // `prisma generate` needs no database, so a missing URL is allowed here; migrate commands then
  // fail with Prisma's own "empty url" error rather than running against a guessed database.
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? '' },
});
