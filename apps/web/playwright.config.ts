import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Smoke test (TASKS T2.10) against a local stack of its own: API on :3100 with the test-only
 * sign-in, using the `wb_e2e` database; web on :5174 proxying /api there. Your dev servers on
 * :3000 / :5173 and the dev database are not touched. Run with `npm run e2e` from apps/web.
 */
const repo = path.resolve(import.meta.dirname, '../..');
const keys = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'e2e/.auth/keys.json'), 'utf8'),
) as {
  jwks: unknown;
};

export default defineConfig({
  testDir: 'e2e',
  // *.e2e.ts, so Vitest (which runs *.test.ts / *.spec.ts) never picks these up.
  testMatch: '*.e2e.ts',
  timeout: 60_000,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:5174',
    // The installed Google Chrome, so no browser download is needed locally.
    channel: 'chrome',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run e2e:api -w @wb/api',
      cwd: repo,
      url: 'http://localhost:3100/healthz',
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        PORT: '3100',
        LOG_LEVEL: 'warn',
        // Development-only credentials (docker-compose.yml); the API refuses test sign-in elsewhere.
        DATABASE_URL: 'postgresql://wb_app:wb_app_dev@localhost:5432/wb_e2e',
        SUPABASE_URL: 'https://e2e.invalid',
        E2E_AUTH_JWKS: JSON.stringify(keys.jwks),
      },
    },
    {
      // A production build served by `vite preview` (same proxy settings as dev). Built into
      // e2e/.dist so the normal dist/ is never a test-mode build.
      command:
        'npx vite build --outDir e2e/.dist --emptyOutDir && npx vite preview --outDir e2e/.dist --port 5174 --strictPort',
      cwd: import.meta.dirname,
      url: 'http://localhost:5174',
      timeout: 180_000,
      reuseExistingServer: false,
      env: { VITE_E2E_AUTH: '1', WB_API_PROXY: 'http://localhost:3100' },
    },
  ],
});
