# ADR-0014: API on Vercel, Postgres on Supabase, web on Netlify

**Status:** Accepted · 2026-12-03 · Supersedes ADR-0012 (product decision D23). **The web part (Netlify) is superseded by [ADR-0016](0016-web-on-vercel.md)**: the web app is on Vercel too.

## Context
The owner chose Supabase Postgres for the database and Vercel for the API. Netlify remains the frontend host from the original brief. We checked the hosts' docs on 2026-12-03:
- **Vercel** deploys an Express app with no extra configuration and runs it as one Vercel Function on Fluid compute ([Express on Vercel](https://vercel.com/docs/frameworks/backend/express)).
- **Vercel Hobby** functions run up to 300 s. Cron jobs are **at most once per day**, with ±59 min precision. Pro allows every-minute cron ([cron usage & pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing), [duration](https://vercel.com/docs/functions/configuring-functions/duration)). Vercel calls Cron Jobs legacy, moving to "Schedules" (beta), so re-check at deploy time.
- **Supabase** recommends its pooler in **transaction mode** for serverless clients, and Prisma needs `pgbouncer=true` there ([Supabase + Prisma troubleshooting](https://supabase.com/docs/guides/database/prisma/prisma-troubleshooting)).

## Decision
- **Web:** Netlify static build. `/api/*` is proxied to the Vercel API URL, so the browser stays same-origin (no CORS).
- **API:** the existing Express app, exported for Vercel as one function. `createApp()` is already host-independent. A thin `api/index.ts` entry for Vercel builds it with config from env. The Docker image stays for local runs and as a portable fallback.
- **Plan:** Vercel **Hobby**. Nothing may depend on frequent cron (see ADR-0015).
- **Database:** Supabase Postgres (`btree_gist` and `citext` are available as extensions). `DATABASE_URL` points at the **transaction-mode pooler** with `pgbouncer=true`, using the restricted `wb_app` role. Migrations use the **direct/session** connection with the owner role (`MIGRATION_DATABASE_URL`).
- **Migrations** run as a release step (`npm run db:deploy`) from the developer machine or CI before deploying a new API version.
- **Region:** put the Vercel function region next to the Supabase region to keep DB round-trips short.

## Consequences
- **No in-process background worker.** Work after a request runs via `waitUntil` plus the daily job (ADR-0015).
- **Rate limits and idempotency keys must live in Postgres**, because serverless instances don't share memory. That was already the design for idempotency, and the assistant rate limit moves to the DB.
- Interactive transactions and row locks work over transaction-mode pooling, because each transaction stays on one server connection. Session state (`SET`, advisory session locks, `LISTEN`) must not be used.
- Two hosting accounts (Netlify and Vercel) plus Supabase.

## Alternatives
- Netlify Functions for the API: viable (60 s sync limit, 30 s scheduled functions), but the owner preferred Vercel.
- Netlify Server (long-lived): Early Access in Dec 2026.
- Container host (Render, Fly, Cloud Run): simplest model for workers, but not chosen.
