# ADR-0001: Monorepo with npm workspaces

**Status:** Proposed · 2026-12-03

## Context
The frontend and backend share data contracts and are built by a small team. The brief requires a monorepo.

## Decision
One GitHub repository with npm workspaces: `apps/web`, `apps/api`, `packages/shared`. There's no Turborepo or Nx. Root scripts run each workspace's script with `--workspaces --if-present`. Node 24 LTS, pinned via `.nvmrc` and `engines`.

TypeScript: npm `latest` was 7.0.x on 2026-12-03. At M0 we confirm ESLint, Vite and Prisma tooling work with it, and otherwise pin the previous major. The outcome is recorded here.

## Consequences
- One install, one lockfile, atomic cross-package changes.
- With 3 packages, build caching isn't needed. Revisit if CI exceeds ~10 minutes.

## Alternatives
- pnpm workspaces: stricter and faster, but npm was requested and is sufficient.
- Turborepo/Nx: caching and graph tooling we don't need yet.
