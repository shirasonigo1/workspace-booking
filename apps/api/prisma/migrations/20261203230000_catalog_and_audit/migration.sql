-- CreateEnum
CREATE TYPE "booking_mode" AS ENUM ('exclusive', 'pooled', 'order');

-- CreateEnum
CREATE TYPE "price_model" AS ENUM ('free', 'per_booking', 'per_hour', 'per_unit');

-- CreateEnum
CREATE TYPE "resource_status" AS ENUM ('active', 'inactive');

-- CreateEnum
CREATE TYPE "actor_kind" AS ENUM ('user', 'assistant', 'system');

-- AlterEnum (D6: no separate approver role). Hand-written: drop existing approver grants first.
BEGIN;
DELETE FROM "user_roles" WHERE "role" = 'approver';
CREATE TYPE "role_new" AS ENUM ('employee', 'resource_admin', 'org_admin');
ALTER TABLE "user_roles" ALTER COLUMN "role" TYPE "role_new" USING ("role"::text::"role_new");
ALTER TYPE "role" RENAME TO "role_old";
ALTER TYPE "role_new" RENAME TO "role";
DROP TYPE "public"."role_old";
COMMIT;

-- CreateTable
CREATE TABLE "locations" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "timezone" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resource_types" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "booking_mode" "booking_mode" NOT NULL,
    "attribute_schema" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "resource_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resources" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "resource_type_id" UUID NOT NULL,
    "location_id" UUID,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "capacity" INTEGER,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "timezone" TEXT,
    "price_model" "price_model" NOT NULL DEFAULT 'free',
    "unit_price_minor" BIGINT NOT NULL DEFAULT 0,
    "status" "resource_status" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_grants" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "resource_type_id" UUID,
    "location_id" UUID,
    "resource_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_kind" "actor_kind" NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "data" JSONB NOT NULL DEFAULT '{}',
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "locations_org_id_id_key" ON "locations"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "locations_org_id_name_key" ON "locations"("org_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "resource_types_org_id_id_key" ON "resource_types"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "resource_types_org_id_key_key" ON "resource_types"("org_id", "key");

-- CreateIndex
CREATE INDEX "resources_org_id_resource_type_id_location_id_idx" ON "resources"("org_id", "resource_type_id", "location_id");

-- CreateIndex
CREATE UNIQUE INDEX "resources_org_id_id_key" ON "resources"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "resources_org_id_name_key" ON "resources"("org_id", "name");

-- CreateIndex
CREATE INDEX "access_grants_org_id_group_id_idx" ON "access_grants"("org_id", "group_id");

-- CreateIndex
CREATE UNIQUE INDEX "access_grants_org_id_id_key" ON "access_grants"("org_id", "id");

-- CreateIndex
CREATE INDEX "audit_log_org_id_created_at_idx" ON "audit_log"("org_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_org_id_entity_type_entity_id_idx" ON "audit_log"("org_id", "entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "resource_types" ADD CONSTRAINT "resource_types_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "resources" ADD CONSTRAINT "resources_org_id_resource_type_id_fkey" FOREIGN KEY ("org_id", "resource_type_id") REFERENCES "resource_types"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "resources" ADD CONSTRAINT "resources_org_id_location_id_fkey" FOREIGN KEY ("org_id", "location_id") REFERENCES "locations"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_org_id_group_id_fkey" FOREIGN KEY ("org_id", "group_id") REFERENCES "groups"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_org_id_resource_type_id_fkey" FOREIGN KEY ("org_id", "resource_type_id") REFERENCES "resource_types"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_org_id_location_id_fkey" FOREIGN KEY ("org_id", "location_id") REFERENCES "locations"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_org_id_resource_id_fkey" FOREIGN KEY ("org_id", "resource_id") REFERENCES "resources"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_org_id_actor_user_id_fkey" FOREIGN KEY ("org_id", "actor_user_id") REFERENCES "users"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------------------------------------------------------------------------
-- Hand-written constraints (ADR-0003). Tested in apps/api/test/db-constraints.test.ts.
-- ---------------------------------------------------------------------------
ALTER TABLE "locations" ADD CONSTRAINT "locations_name_not_blank" CHECK (btrim("name") <> '');

ALTER TABLE "resource_types" ADD CONSTRAINT "resource_types_key_format" CHECK ("key" ~ '^[a-z][a-z0-9_]{1,39}$');
ALTER TABLE "resource_types" ADD CONSTRAINT "resource_types_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "resource_types" ADD CONSTRAINT "resource_types_schema_is_array" CHECK (jsonb_typeof("attribute_schema") = 'array');

ALTER TABLE "resources" ADD CONSTRAINT "resources_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "resources" ADD CONSTRAINT "resources_quantity_positive" CHECK ("quantity" >= 1);
ALTER TABLE "resources" ADD CONSTRAINT "resources_capacity_positive" CHECK ("capacity" IS NULL OR "capacity" >= 1);
ALTER TABLE "resources" ADD CONSTRAINT "resources_price_non_negative" CHECK ("unit_price_minor" >= 0);
ALTER TABLE "resources" ADD CONSTRAINT "resources_free_has_no_price" CHECK ("price_model" <> 'free' OR "unit_price_minor" = 0);
ALTER TABLE "resources" ADD CONSTRAINT "resources_attributes_is_object" CHECK (jsonb_typeof("attributes") = 'object');

-- D19: a grant targets exactly one scope, and the same grant cannot exist twice.
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_one_scope"
  CHECK (num_nonnulls("resource_type_id", "location_id", "resource_id") = 1);
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_unique_scope"
  UNIQUE NULLS NOT DISTINCT ("org_id", "group_id", "resource_type_id", "location_id", "resource_id");

-- The audit log is append-only for the runtime role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wb_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "audit_log" FROM wb_app;
  END IF;
END $$;
