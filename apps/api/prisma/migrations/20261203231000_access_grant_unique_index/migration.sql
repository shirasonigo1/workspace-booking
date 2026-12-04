-- Hand-written. Replaces the UNIQUE NULLS NOT DISTINCT constraint from the previous migration with an
-- expression index. Prisma tracks plain unique constraints and would drop the hand-written one on the next
-- `migrate dev`; it does not track expression indexes. With access_grants_one_scope, COALESCE(...)
-- is exactly the one scope id, so uniqueness is unchanged.
ALTER TABLE "access_grants" DROP CONSTRAINT IF EXISTS "access_grants_unique_scope";
CREATE UNIQUE INDEX IF NOT EXISTS "access_grants_unique_scope"
  ON "access_grants" ("org_id", "group_id", (COALESCE("resource_type_id", "location_id", "resource_id")));
