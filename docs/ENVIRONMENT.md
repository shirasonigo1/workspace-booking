# Environment variables

Create a file named `.env` in the repository root with the block below, then fill in the empty values. `.env` is gitignored. Never commit it.

(Claude's permission settings block it from reading or writing any `.env*` file, so this template lives here rather than in `.env.example`.)

```dotenv
NODE_ENV=development
PORT=3000
LOG_LEVEL=info

# --- Database ---
# The local values match docker-compose.yml and are for development only.
# The app connects as the restricted role wb_app (DML only).
DATABASE_URL=postgresql://wb_app:wb_app_dev@localhost:5432/wb
# Migrations run as the schema owner.
MIGRATION_DATABASE_URL=postgresql://wb:wb_dev@localhost:5432/wb
# Integration tests use a separate database that is wiped on every test run.
TEST_DATABASE_URL=postgresql://wb_app:wb_app_dev@localhost:5432/wb_test
TEST_MIGRATION_DATABASE_URL=postgresql://wb:wb_dev@localhost:5432/wb_test

# --- Supabase Auth (Supabase dashboard → Project Settings) ---
# e.g. https://abcdefghijklmnop.supabase.co
SUPABASE_URL=
# Optional. Defaults to ${SUPABASE_URL}/auth/v1/.well-known/jwks.json.
SUPABASE_JWKS_URL=
# Supabase user access tokens use the audience "authenticated".
AUTH_AUDIENCE=authenticated

# --- Assistant (M5). Both set → on; either missing → off (the API still starts, with a warning) ---
# Server-side only. Never put it in a VITE_ variable.
OPENAI_API_KEY=
# No default: the model is chosen with the eval set (T5.8). Set one to try the assistant.
OPENAI_MODEL=
# Optional: none | minimal | low | medium | high | xhigh | max (what the model supports).
OPENAI_REASONING_EFFORT=

# --- Web app (sent to the browser: publishable values only) ---
VITE_SUPABASE_URL=
# The publishable (anon) key. NEVER put the secret / service_role key here.
VITE_SUPABASE_PUBLISHABLE_KEY=

# --- Seed ---
# The email you will sign in with. The seed makes this user org_admin of the demo organisation.
SEED_ADMIN_EMAIL=
```

## Variable reference

| Variable | Used by | Required | Notes |
|---|---|---|---|
| `NODE_ENV` | api | yes | `development` \| `test` \| `production` |
| `PORT` | api | no (3000) | |
| `LOG_LEVEL` | api | no (`info`) | pino level |
| `DATABASE_URL` | api runtime, seed | yes | restricted role `wb_app` |
| `MIGRATION_DATABASE_URL` | `prisma migrate` | for migrations | schema owner role |
| `TEST_DATABASE_URL` / `TEST_MIGRATION_DATABASE_URL` | api tests | for integration tests | must point at a database whose name ends in `_test` (the test setup refuses anything else, because it wipes the schema) |
| `SUPABASE_URL` | api | yes | issuer is `${SUPABASE_URL}/auth/v1` |
| `SUPABASE_JWKS_URL` | api | no | override if your project shows a different JWKS URL |
| `AUTH_AUDIENCE` | api | no (`authenticated`) | |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | web | yes | browser-visible |
| `SEED_ADMIN_EMAIL` | seed | yes for seed | your login email |
| `E2E_AUTH_JWKS` | api | **never set it yourself** | Test-only sign-in for the Playwright smoke test, set by `apps/web/playwright.config.ts` for its own API process. A public JWK set; tokens signed by the run's private key are accepted **instead of** Supabase tokens. The API refuses to start with it unless `NODE_ENV` isn't `production`, `VERCEL` is unset, and `DATABASE_URL` is a local database (`localhost`, `127.0.0.1`, `[::1]` or compose `db`) whose name ends in `_e2e`. |
| `VERCEL` | api | set by Vercel | used only to refuse `E2E_AUTH_JWKS` on Vercel |
| `OPENAI_API_KEY` | api | for the assistant | Secret. Set it on the **API** Vercel project only, never the web project. Calls cost money. |
| `OPENAI_MODEL` | api | for the assistant | A Responses API model with function calling and structured outputs. No default until T5.8 records the choice in an ADR. |
| `OPENAI_REASONING_EFFORT` | api | no | Passed as `reasoning.effort`; leave empty for the model's default. Some models refuse some values (e.g. `none`). |
| `CRON_SECRET` | api | no | At least 32 characters. Enables `GET /api/v1/internal/cron/daily` (T3.5), which must be called with `Authorization: Bearer <CRON_SECRET>`; Vercel Cron sends this header itself when the variable is set on the project. Unset or empty → the endpoint answers 404. Generate one with `openssl rand -hex 32`; never commit it. |

## Supabase setup checklist
1. Create a project, ideally in an EU region (D25 working assumption).
2. **Project Settings → JWT Keys**: make sure the project signs user tokens with an **asymmetric** key (ES256 or RS256). The API verifies tokens locally against the public JWKS and doesn't accept the legacy shared-secret (HS256) tokens.
3. **Authentication → Sign In / Providers**: Email is enabled by default and used for magic links. Google sign-in is optional.
   - **Keep "Confirm email" turned on.** On first sign-in the API links the Supabase user to an invited account **by email**. If unconfirmed sign-ups were allowed, someone could register a colleague's invited email and take over the invite.
4. **Authentication → URL Configuration**: add `http://localhost:5173` to the redirect URLs.
5. Copy the Project URL into `SUPABASE_URL` and `VITE_SUPABASE_URL`, and the **publishable** key into `VITE_SUPABASE_PUBLISHABLE_KEY`.
