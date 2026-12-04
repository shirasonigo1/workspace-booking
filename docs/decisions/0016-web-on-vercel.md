# ADR-0016: Web app on Vercel too (replaces Netlify)

**Status:** Accepted · 2026-12-03 · Supersedes the web part of [ADR-0014](0014-hosting-vercel-supabase-netlify.md) (product decision D28). The API, database, plan and region parts of ADR-0014 still stand.

## Context
The owner wants the frontend and the backend both on Vercel, with no Netlify account. We checked Vercel's docs on 2026-12-03:
- The documented monorepo model is **one Vercel project per directory**, chosen with the project's Root Directory setting ([Monorepos](https://vercel.com/docs/monorepos)).
- A Vite single-page app needs a rewrite of every path to `/index.html` in `vercel.json` ([Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)). Files on disk win over rewrites, so built assets are still served directly ([vercel.json](https://vercel.com/docs/project-configuration/vercel-json)).
- `vercel.json` rewrites can point at an external URL, which Vercel proxies. Hobby's proxied request timeout is 120 s ([Limits](https://vercel.com/docs/limits)).
- An Express app on Vercel runs as one function. `express.static()` is ignored ([Express on Vercel](https://vercel.com/docs/frameworks/backend/express)). That's fine here: the API serves no static files.
- Serving the Vite build and the Express API from **one** project isn't a documented setup, so we don't rely on it.

## Decision
- **Two Vercel projects, one account, one repository:**
  - `workspace-booking-api`: Root Directory `apps/api`, the Express app as one function (as in ADR-0014).
  - `workspace-booking-web`: Root Directory `apps/web`, static Vite build (`apps/web/dist`).
- The web project's `apps/web/vercel.json` has two rewrites, in this order:
  1. `/api/:path*` → `https://<api project domain>/api/:path*` (proxy, so the browser stays same-origin and the API needs no CORS);
  2. `/(.*)` → `/index.html` (SPA fallback).
- Both projects build from the npm workspace root, so `@wb/shared` is built first. The exact install and build commands are set and checked during T2.11.
- `apps/web/netlify.toml` is no longer used and is removed in T2.11.

## Consequences
- One hosting account (Vercel) plus Supabase, instead of two plus Supabase.
- Each request to `/api` goes through two Vercel hops (web project proxy → API function). The added latency is small, but we will measure it after the first deploy.
- A proxied API call is cut off after 120 s on Hobby. Booking calls take well under a second, so this doesn't matter today. The assistant (M5) must stay within it.
- The web project must know the API project's production domain. Preview deployments of the web project call the production API unless that is changed; we revisit this when staging exists.

## Alternatives
- **One Vercel project for both** (Vite output plus an `api/` function at the repo root): fewer moving parts and no proxy hop, but not documented for this layout. We may try it later if the proxy hop turns out to matter.
- **Call the API domain directly from the browser with CORS:** removes the hop, but adds CORS configuration and a second origin to every request. Not needed.
- **Keep Netlify for the web app:** works, but the owner doesn't want the second account.
