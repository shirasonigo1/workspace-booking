# ADR-0004: Supabase Auth for identity, app-owned authorisation

**Status:** Proposed · 2026-12-03 (product decision D22 pending)

## Context
We need secure login without building password handling. Authorisation (roles, groups, grants) is core business logic and must be testable and portable.

## Decision
- Supabase Auth handles sign-in (magic link, Google) in the web app and issues JWTs.
- The API verifies tokens **locally** with `jose` against the project's JWKS. Supabase's docs recommend asymmetric signing keys for local verification. The API pins issuer, audience and the allowed algorithms.
- The JWKS URL comes from config, because Supabase docs and pages show two forms. Check the project's signing-keys page.
- The `sub` claim maps to `users.auth_subject`. Roles, groups and grants live **only** in our database. Supabase metadata isn't used for authorisation.
- Supabase Postgres and RLS aren't required. Our Postgres can live anywhere.

## Consequences
- Swapping the identity provider later (e.g. to an enterprise IdP) only changes the token verifier and the login page.
- User provisioning: an admin invites a user (our DB). On first login the subject is linked by verified email.
- Local development needs a Supabase project or the Supabase CLI. Tests use a local key pair and JWKS.

## Alternatives
- Self-built sessions with passwords: more security surface for no product value.
- Auth0/Clerk/Entra ID: fine, but paid tiers or heavier setup for the MVP. They remain possible later via the same verifier pattern.
