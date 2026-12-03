# ADR-0001: Monorepo with npm workspaces

**Status:** Proposed · 2026-12-03

## Context
The frontend and backend share data contracts and are built by a small team. The brief requires a monorepo.

## Decision
One GitHub repository with npm workspaces: `apps/web`, `apps/api`, `packages/shared`. There's no Turborepo or Nx. Root scripts run each workspace's script with `--workspaces --if-present`. Node 24 LTS, pinned via `.nvmrc` and `engines`.

TypeScript: npm `latest` was 7.0.x on 2026-12-03. **Outcome (M0, 2026-12-03): pinned to 6.0.3**, because `typescript-eslint` 8.74 declares `typescript >=4.8.4 <6.1.0`. Revisit when typescript-eslint supports 7.

Internal packages: `@wb/shared` ships TypeScript source (no build step). Vite and Vitest compile it, `tsx` runs it in development, and the API's production bundle (esbuild, `apps/api/build.mjs`) inlines it.

## Consequences
- One install, one lockfile, atomic cross-package changes.
- With 3 packages, build caching isn't needed. Revisit if CI exceeds ~10 minutes.

## Alternatives
- pnpm workspaces: stricter and faster, but npm was requested and is sufficient.
- Turborepo/Nx: caching and graph tooling we don't need yet.
