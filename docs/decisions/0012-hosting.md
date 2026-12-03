# ADR-0012: Netlify frontend, containerised API, managed Postgres

**Status:** Superseded by [ADR-0014](0014-hosting-vercel-supabase-netlify.md) · 2026-12-03

## Context
Netlify is required for the frontend. The API needs a long-running process for background workers, which rules out serverless functions for the core API. Deployment must be portable.

## Decision
- **Web:** Netlify static build of `apps/web`. A `/api/*` proxy redirect to the API origin keeps the browser same-origin.
- **API:** one Docker image (multi-stage, non-root), deployable to any container host. Single replica in MVP. Workers are safe with more replicas.
- **Database:** managed PostgreSQL 16+ with `btree_gist`, point-in-time recovery and daily backups.
- **Local:** Docker Compose runs Postgres and the API with the same image.
- **Release:** CI builds and tests. `prisma migrate deploy` runs as a release step before traffic shifts.

## Consequences
- Nothing in the code depends on a specific host.
- The host choice (D23) is needed before the first staging deploy at the end of M2.

## Alternatives
- Netlify Functions for the API: no long-running workers, and cold starts. Rejected for the core API.
- Kubernetes: unnecessary for MVP.
