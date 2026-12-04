/**
 * Test-only sign-in for the Playwright smoke test (TASKS T2.10). On only in a build made with
 * VITE_E2E_AUTH=1 and only when served from this machine. The API accepts these tokens only when
 * it was started for the smoke test (apps/api/src/platform/config.ts).
 */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
export const E2E_TOKEN_KEY = 'wb.e2e.token';

export const e2eAuth =
  import.meta.env.VITE_E2E_AUTH === '1' &&
  typeof window !== 'undefined' &&
  LOCAL_HOSTS.includes(window.location.hostname);

export const e2eToken = (): string | null => (e2eAuth ? localStorage.getItem(E2E_TOKEN_KEY) : null);
