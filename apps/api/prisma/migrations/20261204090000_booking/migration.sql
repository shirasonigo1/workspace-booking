-- CreateEnum
CREATE TYPE "booking_item_status" AS ENUM ('pending_approval', 'confirmed', 'rejected', 'expired', 'cancelled');

-- CreateEnum
CREATE TYPE "booking_source" AS ENUM ('manual', 'assistant');

-- CreateEnum
CREATE TYPE "rule_enforcement" AS ENUM ('hard', 'soft');

-- CreateEnum
CREATE TYPE "outbox_status" AS ENUM ('pending', 'done', 'dead');

-- CreateTable
CREATE TABLE "booking_rules" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "resource_type_id" UUID,
    "location_id" UUID,
    "resource_id" UUID,
    "min_lead_minutes" INTEGER,
    "max_lead_days" INTEGER,
    "min_duration_min" INTEGER,
    "max_duration_min" INTEGER,
    "opening_hours" JSONB,
    "max_active_per_user" INTEGER,
    "enforcement" "rule_enforcement" NOT NULL DEFAULT 'hard',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "booking_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_requests" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "source" "booking_source" NOT NULL DEFAULT 'manual',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_items" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "booking_mode" "booking_mode" NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "status" "booking_item_status" NOT NULL,
    "price_minor" BIGINT NOT NULL DEFAULT 0,
    "hold_expires_at" TIMESTAMPTZ(6),
    "replaces_item_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "cancelled_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "booking_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_busy_blocks" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "source" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_busy_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status_code" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("org_id","user_id","key")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "dedupe_key" TEXT,
    "status" "outbox_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_rules_org_id_id_key" ON "booking_rules"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_rules_org_id_name_key" ON "booking_rules"("org_id", "name");

-- CreateIndex
CREATE INDEX "booking_requests_org_id_requester_id_created_at_idx" ON "booking_requests"("org_id", "requester_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "booking_requests_org_id_id_key" ON "booking_requests"("org_id", "id");

-- CreateIndex
CREATE INDEX "booking_items_org_id_resource_id_starts_at_idx" ON "booking_items"("org_id", "resource_id", "starts_at");

-- CreateIndex
CREATE INDEX "booking_items_org_id_request_id_idx" ON "booking_items"("org_id", "request_id");

-- CreateIndex
CREATE INDEX "booking_items_org_id_status_hold_expires_at_idx" ON "booking_items"("org_id", "status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "booking_items_org_id_id_key" ON "booking_items"("org_id", "id");

-- CreateIndex
CREATE INDEX "external_busy_blocks_org_id_resource_id_starts_at_idx" ON "external_busy_blocks"("org_id", "resource_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "external_busy_blocks_org_id_resource_id_source_external_id_key" ON "external_busy_blocks"("org_id", "resource_id", "source", "external_id");

-- CreateIndex
CREATE INDEX "notifications_org_id_user_id_created_at_idx" ON "notifications"("org_id", "user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_org_id_id_key" ON "notifications"("org_id", "id");

-- CreateIndex
CREATE INDEX "outbox_events_status_next_attempt_at_idx" ON "outbox_events"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_org_id_dedupe_key_key" ON "outbox_events"("org_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_org_id_resource_type_id_fkey" FOREIGN KEY ("org_id", "resource_type_id") REFERENCES "resource_types"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_org_id_location_id_fkey" FOREIGN KEY ("org_id", "location_id") REFERENCES "locations"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_org_id_resource_id_fkey" FOREIGN KEY ("org_id", "resource_id") REFERENCES "resources"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_org_id_requester_id_fkey" FOREIGN KEY ("org_id", "requester_id") REFERENCES "users"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_org_id_request_id_fkey" FOREIGN KEY ("org_id", "request_id") REFERENCES "booking_requests"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_org_id_resource_id_fkey" FOREIGN KEY ("org_id", "resource_id") REFERENCES "resources"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_org_id_replaces_item_id_fkey" FOREIGN KEY ("org_id", "replaces_item_id") REFERENCES "booking_items"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_org_id_cancelled_by_id_fkey" FOREIGN KEY ("org_id", "cancelled_by_id") REFERENCES "users"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "external_busy_blocks" ADD CONSTRAINT "external_busy_blocks_org_id_resource_id_fkey" FOREIGN KEY ("org_id", "resource_id") REFERENCES "resources"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_org_id_user_id_fkey" FOREIGN KEY ("org_id", "user_id") REFERENCES "users"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_org_id_user_id_fkey" FOREIGN KEY ("org_id", "user_id") REFERENCES "users"("org_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------------------
-- Hand-written constraints (ADR-0003, ADR-0007). Tested in apps/api/test/db-booking.test.ts.
-- ---------------------------------------------------------------------------

-- booking_rules: at most one scope target (none = whole organisation); sane numbers.
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_one_scope"
  CHECK (num_nonnulls("resource_type_id", "location_id", "resource_id") <= 1);
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_numbers_non_negative" CHECK (
  coalesce("min_lead_minutes", 0) >= 0 AND coalesce("max_lead_days", 0) >= 0
  AND coalesce("min_duration_min", 0) >= 0 AND coalesce("max_duration_min", 1) >= 1
  AND coalesce("max_active_per_user", 1) >= 1);
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_duration_order"
  CHECK ("min_duration_min" IS NULL OR "max_duration_min" IS NULL OR "min_duration_min" <= "max_duration_min");
ALTER TABLE "booking_rules" ADD CONSTRAINT "booking_rules_opening_hours_is_object"
  CHECK ("opening_hours" IS NULL OR jsonb_typeof("opening_hours") = 'object');

ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_title_not_blank" CHECK (btrim("title") <> '');

-- booking_items
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_time_order" CHECK ("ends_at" > "starts_at");
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_quantity_positive" CHECK ("quantity" >= 1);
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_price_non_negative" CHECK ("price_minor" >= 0);
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_version_positive" CHECK ("version" >= 1);
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_pending_has_hold"
  CHECK ("status" <> 'pending_approval' OR "hold_expires_at" IS NOT NULL);
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_cancelled_has_time"
  CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL));
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_exclusive_quantity_one"
  CHECK ("booking_mode" <> 'exclusive' OR "quantity" = 1);

-- ADR-0007: no two holding items of one exclusive resource overlap. [start, end) so back-to-back is fine (D3).
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_no_overlap"
  EXCLUDE USING gist (
    "org_id" WITH =,
    "resource_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("booking_mode" = 'exclusive' AND "status" IN ('pending_approval', 'confirmed'));

ALTER TABLE "external_busy_blocks" ADD CONSTRAINT "external_busy_blocks_time_order" CHECK ("ends_at" > "starts_at");

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_not_blank" CHECK (btrim("kind") <> '');
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_payload_is_object" CHECK (jsonb_typeof("payload") = 'object');

ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_attempts_non_negative" CHECK ("attempts" >= 0);

ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_key_length" CHECK (length("key") BETWEEN 8 AND 200);
